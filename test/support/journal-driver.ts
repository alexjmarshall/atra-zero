// M0.10a's bridge to M0.10's generations and restore journal. The oracle
// (test/oracles/journal-anchors.test.ts) uses only what this file exposes; this
// file alone knows the adapter's function names and its directory layout (one
// directory per generation, `g<N>/store.sqlite`), which it needs to stand in for a
// point-in-time recovery: putting an earlier image of a store back by hand, from
// outside the journal (Part 8, R3; Part 11, section 9).
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export interface Opened {
  readonly generation: number;
  readonly head: number;
  /** The journal's latest anchor of the opened generation, after opening wrote any owed. */
  readonly anchor: number | null;
}

export interface Refusal {
  readonly failed: string;
}

/** The restore journal as it stands, read without opening any store. */
export interface JournalView {
  readonly counter: number;
  readonly witness: number;
  readonly intent: number | null;
}

/** A checked copy, opaque to the oracle. */
export interface CopyHandle {
  readonly identity: string;
  readonly at: number;
}

/**
 * Where a restore is cut (Part 8, section 10's four steps): with its intent journaled
 * and nothing built; with its image built and not yet installed; installed and not yet
 * witnessed.
 */
export type Cut = 'intent' | 'built' | 'installed';

/** A field of a *generation* record (Part 8, section 10, step 2). */
export type GenerationField = 'generation' | 'copy' | 'counter' | 'intent';

/** A projected book entry plus its sequence, and the ledger records written with it. */
export interface ProbeCommit {
  readonly entries: readonly ({ readonly seq: number } & Readonly<Record<string, unknown>>)[];
  readonly records: readonly unknown[];
}

export interface JournalProbe {
  /** Creates the campaign (generation 1, witnessed at creation) with no commits. */
  create(): Promise<void>;
  /** Commits to the active generation: each item is one commit's records, or its entries and records, as JSON values. */
  commit(...commits: readonly (readonly unknown[] | ProbeCommit)[]): Promise<number>;
  /** Opens the active generation as opening does, checking it against the journal, and closes it. */
  open(): Promise<Opened>;
  /** Records the anchor for `commit` of the active generation, as a session's opening does once durable. */
  anchor(commit: number): Promise<void>;
  /** A checked copy of the active generation's prefix through `at`, restored into a new generation and witnessed. */
  restore(at: number): Promise<void>;
  /** Saves the active generation's store files under `name`. The store must be closed. */
  image(name: string): Promise<void>;
  /** Puts an image back over generation `generation`'s directory, from outside the journal. */
  putBack(name: string, generation: number): Promise<void>;
  /** Removes generation `generation`'s directory, as a rollback to before its installation would. */
  removeGeneration(generation: number): Promise<void>;
  /** The journal's counter, latest witnessed generation and latest intent's generation. */
  journal(): Promise<JournalView>;
  /** Takes a checked copy of the active generation through `at`, without restoring it. */
  copy(at: number): Promise<CopyHandle>;
  /** Restores `copy`, the run killed at `cut`. */
  restoreCut(copy: CopyHandle, cut: Cut): Promise<void>;
  /** Opens as `open` does, killed after its checks and before it writes a witness. Never returns normally. */
  openKilledBeforeWitness(): Promise<void>;
  /** Changes one field of the *generation* record in generation `generation`'s store, from outside the engine. */
  alterGenerationRecord(generation: number, field: GenerationField): Promise<void>;
  /** Finishes the installation a `built` cut left half done, late, by putting its image in place. */
  installLate(generation: number): Promise<void>;
}

/** Thrown to stand in for a kill at a chosen point; nothing after it runs. */
export class Killed extends Error {}

const adapter = new URL('../../src/adapters/node/generations.ts', import.meta.url);
const store = new URL('../../src/adapters/node/store.ts', import.meta.url);
const journalModule = new URL('../../src/adapters/node/journal.ts', import.meta.url);

export function journalAdapterAvailable(): boolean {
  return existsSync(fileURLToPath(adapter));
}

/** The `failed` of a `book-damaged` refusal (Part 8, section 9), or null if `error` isn't one. */
export function refusal(error: unknown): Refusal | null {
  const failed = (error as { failed?: unknown } | null)?.failed;
  return typeof failed === 'string' ? { failed } : null;
}

type Adapter = {
  createCampaign(root: string, genesis: string): void;
  openActive(root: string, genesis: string): Promise<{
    generation: number;
    head: { commit: number; seq: number };
    anchor: { commit: number } | null;
    reconcile(): void;
    store: { close(): void; head(): Promise<{ commit: number; seq: number }>; commit(plan: unknown): Promise<unknown> };
    journal: { close(): void };
  }>;
  takeCheckedCopy(root: string, genesis: string, at: number): Promise<{ identity: string; file: string; at: number }>;
  restoreFromCopy(
    root: string,
    genesis: string,
    copy: { identity: string; file: string; at: number },
    onStep?: (step: string) => void,
  ): Promise<unknown>;
  anchorSession(root: string, genesis: string, generation: number, commit: number): Promise<unknown>;
};

export async function journalProbe(root: string, genesis: string): Promise<JournalProbe> {
  const a = (await import(adapter.href)) as Adapter;
  const { NodeStore } = (await import(store.href)) as {
    NodeStore: { open(file: string, genesis: string): { close(): void; head(): Promise<{ commit: number; seq: number }>; commit(plan: unknown): Promise<unknown> } };
  };
  const { NodeJournal } = (await import(journalModule.href)) as {
    NodeJournal: {
      open(file: string): {
        state(): { counter: number; latestIntent: { generation: number } | null; latestWitness: { generation: number } | null };
        close(): void;
      };
      prototype: { recordWitness(...args: unknown[]): unknown };
    };
  };
  const generationDir = (g: number): string => join(root, `g${g}`);
  const copies = new Map<string, { identity: string; file: string; at: number }>();
  // The adapter's restore steps at which each cut falls (its `RestoreStep`).
  const steps: Record<Cut, string> = { intent: 'after-intent', built: 'before-rename', installed: 'after-rename' };
  const images = join(root, '..', `${root.split(/[\\/]/).pop()}-images`);
  let active = 1;

  const opened = async (): Promise<Opened> => {
    const o = await a.openActive(root, genesis);
    try {
      active = o.generation;
      o.reconcile(); // what the engine does once the store is checked whole, before its own record
      return { generation: o.generation, head: o.head.commit, anchor: o.anchor?.commit ?? null };
    } finally {
      o.store.close();
      o.journal.close();
    }
  };

  return {
    async create() {
      a.createCampaign(root, genesis);
      active = 1;
    },
    async commit(...commits) {
      const s = NodeStore.open(join(generationDir(active), 'store.sqlite'), genesis);
      try {
        let head = await s.head();
        for (const c of commits) {
          const { entries, records } = 'records' in c ? c : { entries: [], records: c };
          const n = head.commit + 1;
          await s.commit({
            commit: n,
            row: { text: JSON.stringify({ commit: n }) },
            entries: entries.map((entry) => ({ seq: entry.seq, text: JSON.stringify(entry) })),
            records: records.map((r) => ({ text: JSON.stringify(r) })),
          });
          head = await s.head();
        }
        return head.commit;
      } finally {
        s.close();
      }
    },
    open: opened,
    async anchor(commit) {
      await a.anchorSession(root, genesis, active, commit);
    },
    async restore(at) {
      const copy = await a.takeCheckedCopy(root, genesis, at);
      await a.restoreFromCopy(root, genesis, copy);
      await opened();
    },
    async image(name) {
      const to = join(images, name);
      mkdirSync(to, { recursive: true });
      for (const file of readdirSync(generationDir(active))) copyFileSync(join(generationDir(active), file), join(to, file));
    },
    async putBack(name, generation) {
      const dir = generationDir(generation);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      for (const file of readdirSync(join(images, name))) copyFileSync(join(images, name, file), join(dir, file));
    },
    async removeGeneration(generation) {
      rmSync(generationDir(generation), { recursive: true, force: true });
    },
    async journal() {
      const j = NodeJournal.open(join(root, 'journal.sqlite'));
      try {
        const s = j.state();
        return { counter: s.counter, witness: s.latestWitness?.generation ?? 0, intent: s.latestIntent?.generation ?? null };
      } finally {
        j.close();
      }
    },
    async copy(at) {
      const c = await a.takeCheckedCopy(root, genesis, at);
      copies.set(c.identity, { identity: c.identity, file: c.file, at: c.at });
      return { identity: c.identity, at: c.at };
    },
    async restoreCut(copy, cut) {
      const c = copies.get(copy.identity);
      if (!c) throw new Error('journal driver: unknown copy');
      try {
        await a.restoreFromCopy(root, genesis, c, (step) => {
          if (step === steps[cut]) throw new Killed(step);
        });
      } catch (error) {
        if (error instanceof Killed) return;
        throw error;
      }
      throw new Error(`journal driver: the restore never reached ${steps[cut]}`);
    },
    async openKilledBeforeWitness() {
      const proto = NodeJournal.prototype;
      const recordWitness = proto.recordWitness;
      proto.recordWitness = () => {
        throw new Killed('before the witness');
      };
      try {
        await opened();
      } finally {
        proto.recordWitness = recordWitness;
      }
    },
    async alterGenerationRecord(generation, field) {
      const db = new DatabaseSync(join(generationDir(generation), 'store.sqlite'));
      try {
        const rows = db.prepare('SELECT rowid AS id, text FROM records').all() as { id: number; text: string }[];
        const row = rows.find((r) => (JSON.parse(r.text) as { kind?: unknown }).kind === 'generation');
        if (!row) throw new Error(`journal driver: generation ${generation} holds no generation record`);
        const record = JSON.parse(row.text) as Record<string, unknown>;
        if (typeof record[field] === 'number') record[field] = (record[field] as number) + 1;
        else record[field] = String(record[field]).replace(/^./, (ch) => (ch === 'f' ? 'e' : 'f'));
        const sorted = Object.fromEntries(Object.keys(record).sort().map((k) => [k, record[k]]));
        db.prepare('UPDATE records SET text = ? WHERE rowid = ?').run(JSON.stringify(sorted), row.id);
      } finally {
        db.close();
      }
    },
    async installLate(generation) {
      renameSync(join(root, `g${generation}.tmp`), generationDir(generation));
    },
  };
}

/** Removes a probe's root and its images. */
export function removeProbe(root: string): void {
  rmSync(root, { recursive: true, force: true });
  rmSync(join(root, '..', `${root.split(/[\\/]/).pop()}-images`), { recursive: true, force: true });
}
