// M0.10a's bridge to M0.10's generations and restore journal. The oracle
// (test/oracles/journal-anchors.test.ts) uses only what this file exposes; this
// file alone knows the adapter's function names and its directory layout (one
// directory per generation, `g<N>/store.sqlite`), which it needs to stand in for a
// point-in-time recovery: putting an earlier image of a store back by hand, from
// outside the journal (Part 8, R3; Part 11, section 9).
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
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

export interface JournalProbe {
  /** Creates the campaign (generation 1, witnessed at creation) with no commits. */
  create(): Promise<void>;
  /** Commits to the active generation: each item is one commit's records, as JSON values. */
  commit(...commits: readonly unknown[][]): Promise<number>;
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
}

const adapter = new URL('../../src/adapters/node/generations.ts', import.meta.url);
const store = new URL('../../src/adapters/node/store.ts', import.meta.url);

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
    store: { close(): void; head(): Promise<{ commit: number; seq: number }>; commit(plan: unknown): Promise<unknown> };
    journal: { close(): void };
  }>;
  takeCheckedCopy(root: string, genesis: string, at: number): Promise<{ identity: string; file: string; at: number }>;
  restoreFromCopy(root: string, genesis: string, copy: { identity: string; file: string; at: number }): Promise<unknown>;
  anchorSession(root: string, genesis: string, generation: number, commit: number): Promise<unknown>;
};

export async function journalProbe(root: string, genesis: string): Promise<JournalProbe> {
  const a = (await import(adapter.href)) as Adapter;
  const { NodeStore } = (await import(store.href)) as {
    NodeStore: { open(file: string, genesis: string): { close(): void; head(): Promise<{ commit: number; seq: number }>; commit(plan: unknown): Promise<unknown> } };
  };
  const generationDir = (g: number): string => join(root, `g${g}`);
  const images = join(root, '..', `${root.split(/[\\/]/).pop()}-images`);
  let active = 1;

  const opened = async (): Promise<Opened> => {
    const o = await a.openActive(root, genesis);
    try {
      active = o.generation;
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
        for (const records of commits) {
          const n = head.commit + 1;
          await s.commit({
            commit: n,
            row: { text: JSON.stringify({ commit: n }) },
            entries: [],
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
  };
}

/** Removes a probe's root and its images. */
export function removeProbe(root: string): void {
  rmSync(root, { recursive: true, force: true });
  rmSync(join(root, '..', `${root.split(/[\\/]/).pop()}-images`), { recursive: true, force: true });
}
