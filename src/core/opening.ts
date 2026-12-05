// Opening a book, phase 1: Part 8, section 9, steps 1 to 4.
//
// 1. Take what the store gives, read-only: its whole commits and the tails it reports
//    dropped. The latest *opening* record names the release the store last ran under;
//    a bundle that doesn't carry it refuses to open, writing nothing.
// 2. Check the store whole, writing nothing: the genesis (a JSON object here; a play
//    campaign's record is admitted whole by the platform's entry points), every entry against its
//    schema, the chain, the sequence without a gap and every batch's shape (the book's
//    chain reader), and the ledger by its fold (P8-I5). Any failure refuses the store
//    `book-damaged`, naming the check, and writes nothing at all (R2).
// 3. Only on a whole store, commit the administrative opening in one commit: the
//    *opening* record (generation, new life, release, every pending tail report not
//    already recorded), a *notice raised* for each of those tails, and a *run ended
//    interrupted* for every run of an earlier life still running.
// 4. Views are rebuilt: `cacheUsable` says when a cache may stand.
//
// Built on M0's checks, not repeating them: the restore journal's generation, witness
// and anchor checks and the installed prefix are the platform's (adapters/node,
// generations.ts and journal.ts), run before this on the store they present.
// Left to others: which batches are whole *by their kind* beyond the chain's shape (the
// writer's checks, checks.ts, need the registry and are run on the rebuilt views);
// whether a receipt names only entries its sender may read (views, M1.11); and what is
// begun (section 9's table, phases 2 and 3, M1.18), which the caller says through
// `begun` so the opening names the right release (A74).
import { ChainReader } from './book.ts';
import type { Opening as OpeningRecord, RecordDraft } from './ledger.ts';
import { LedgerFold, type Fault, type LedgerState } from './ledger-fold.ts';
import type { Store, StoredCommit } from './ports/store.ts';
import type { SchemaSet } from './schema.ts';
import { readJson } from './strict-json.ts';
import type { BookWriter, Written } from './writer.ts';

/** Which check a store failed (`book-damaged`'s `failed`), as far as this phase checks it. */
export type OpeningCheck = 'genesis' | 'schema' | 'chain' | 'gap' | 'batch' | 'ledger';

/** A store refused at opening: nothing was written (R2). The steward is told from outside the store. */
export class StoreDamaged extends Error {
  readonly status = 'book-damaged' as const;
  readonly failed: OpeningCheck;
  /** The entry, commit or token the failed check names. */
  readonly at: string;
  readonly faults: readonly Fault[];
  constructor(failed: OpeningCheck, at: string, detail: string, faults: readonly Fault[] = []) {
    super(`book-damaged: ${failed} at ${at}: ${detail}`);
    this.name = 'StoreDamaged';
    this.failed = failed;
    this.at = at;
    this.faults = faults;
  }
}

/** The store last ran under a release this bundle doesn't carry: nothing is written. */
export class ReleaseMissing extends Error {
  readonly release: string;
  constructor(release: string) {
    super(`the store's latest opening names release ${release}, which this bundle doesn't carry`);
    this.name = 'ReleaseMissing';
    this.release = release;
  }
}

/** A store checked whole, before anything is written. */
export interface CheckedStore {
  readonly genesis: string;
  readonly commits: readonly StoredCommit[];
  readonly fold: LedgerFold;
  /** The latest opening record, if the store has one. */
  readonly latest?: OpeningRecord;
}

export interface Bundle {
  /** The release this bundle runs new openings under. */
  readonly current: string;
  /** Whether the bundle carries a release's code, schemas and data. */
  carries(release: string): boolean;
}

/** Steps 1 and 2: reads and checks the whole store, writing nothing. */
export async function checkStore(store: Store, schemas: SchemaSet, bundle: Bundle): Promise<CheckedStore> {
  const genesis = await store.genesis();
  try {
    const value = readJson(genesis);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
  } catch (e) {
    throw new StoreDamaged('genesis', 'genesis', (e as Error).message);
  }
  const head = await store.head();
  const commits = head.commit === 0 ? [] : await store.commits(1, head.commit);

  // The release comes first: step 2's checks run under it.
  let latest: OpeningRecord | undefined;
  for (const c of commits) {
    for (const r of c.records) {
      let value: unknown;
      try {
        value = readJson(r.text);
      } catch {
        continue; // the fold names it below
      }
      if ((value as { kind?: unknown }).kind === 'opening') latest = value as OpeningRecord;
    }
  }
  if (latest !== undefined && !bundle.carries(latest.release)) throw new ReleaseMissing(latest.release);

  const chain = new ChainReader(genesis, schemas).read(commits.flatMap((c) => c.entries));
  if (!chain.match) {
    const failed: OpeningCheck = chain.fault === 'gap' ? 'gap' : chain.fault === 'prev' ? 'chain' : chain.fault === 'batch' || chain.fault === 'request' ? 'batch' : 'schema';
    throw new StoreDamaged(failed, `entry ${chain.seq}`, chain.fault);
  }
  if (chain.head.seq !== head.seq) throw new StoreDamaged('gap', `entry ${chain.head.seq}`, `the store's head names entry ${head.seq}`);

  const fold = new LedgerFold(schemas);
  for (const c of commits) {
    const faults = fold.take(c);
    if (faults.length > 0) throw new StoreDamaged('ledger', `commit ${c.commit}`, faults.map((f) => `${f.rule} (${f.what})`).join('; '), faults);
  }
  return { genesis, commits, fold, ...(latest === undefined ? {} : { latest }) };
}

export interface OpenOptions {
  readonly store: Store;
  readonly schemas: SchemaSet;
  readonly writer: BookWriter;
  readonly bundle: Bundle;
  /** Whether the store holds anything begun (section 9's table); then the opening keeps the release before it. */
  readonly begun: (state: LedgerState, checked: CheckedStore) => boolean;
  /** The campaign's name, as the platform knows it (`crash:notice`'s `campaign`). */
  readonly campaign: string;
  /** Real time, UTC, RFC 3339. */
  readonly written: string;
}

export interface Opened {
  readonly checked: CheckedStore;
  readonly commit: Written;
  readonly life: number;
  readonly release: string;
  /** The tail reports this opening recorded; the store may now forget them. */
  readonly recorded: readonly string[];
}

/** Steps 1 to 3: checks the store whole and, only if it is whole, commits the administrative opening. */
export async function openPhase1(options: OpenOptions): Promise<Opened> {
  const { store, schemas, writer, bundle } = options;
  const checked = await checkStore(store, schemas, bundle);
  const state = checked.fold.state;
  // A13/A74: one release for the opening's whole life.
  const release = checked.latest !== undefined && options.begun(state, checked) ? checked.latest.release : bundle.current;
  if (!bundle.carries(release)) throw new ReleaseMissing(release);
  const life = state.life + 1;

  const pending = (await store.tails()).filter((t) => !state.tails.has(t.identity));
  const drafts: RecordDraft[] = [
    {
      kind: 'opening',
      generation: state.generation,
      life,
      release,
      ...(pending.length > 0 ? { tails: pending.map((t) => ({ report: t.identity, bytes: t.bytes })) } : {}),
    },
  ];
  const { campaign } = options;
  // A notice's cause is the record that raised it: here, its own record, at the place it
  // will have in this commit (the writer takes nothing before the opening).
  const next = { commit: writer.head.commit + 1, at: writer.head.chain.seq };
  for (const t of pending) {
    drafts.push({
      kind: 'notice raised',
      notice: { campaign, generation: state.generation, kind: 'tail-dropped', cause: { ...next, n: drafts.length }, bytes: t.bytes, report: t.identity },
    });
  }
  for (const occasion of state.occasions.values()) {
    if (occasion.running !== undefined) drafts.push({ kind: 'run ended', run: occasion.running.run, outcome: 'interrupted' });
  }
  const commit = await writer.write({ records: drafts, written: options.written });
  return { checked, commit, life, release, recorded: pending.map((t) => t.identity) };
}

/** Step 4: a view held from before stands only if it names the generation, the last entry and the release, all three matching. */
export function cacheUsable(cache: { readonly generation: number; readonly seq: number; readonly release: string }, now: { readonly generation: number; readonly seq: number; readonly release: string }): boolean {
  return cache.generation === now.generation && cache.seq === now.seq && cache.release === now.release;
}
