// Opening a book, phase 1: Part 8, section 9, steps 1 to 4.
//
// 1. Take what the store gives, read-only: its whole commits and the tails it reports
//    dropped. The latest *opening* record names the release the store last ran under;
//    the checks of step 2 run under that release's checks and schemas (A74), or under
//    the bundle's current release if the store was never opened. A bundle that doesn't
//    carry that release refuses to open, writing nothing.
// 2. Check the store whole, writing nothing: the genesis (a JSON object here; a play
//    campaign's record is admitted whole by the platform's entry points), the commits
//    against the store's reported head (none missing, a ledger-only commit included),
//    every entry against its schema, the chain, the sequence and every batch's shape
//    (the book's chain reader), the ledger by its fold (P8-I5), every batch whole by its
//    kind, and every receipt naming only entries its sender may read. The last two are
//    the release's own checks (`PhaseOneChecks`), which the bundle must give with the
//    release: phase 1 can't run, let alone write, without them. Any failure refuses the
//    store `book-damaged`, naming the check, and writes nothing at all (R2).
// 3. Only on a whole store, commit the administrative opening in one commit: the
//    *opening* record (generation, new life, release, every pending tail report not
//    already recorded), a *notice raised* for each of those tails, and a *run ended
//    interrupted* for every run of an earlier life still running.
// 4. Views are rebuilt: `cacheUsable` says when a cache may stand.
//
// Built on M0's checks, not repeating them: the restore journal's generation, witness
// and anchor checks and the installed prefix are the platform's (adapters/node,
// generations.ts and journal.ts), run before this on the store they present. What is
// begun (section 9's table, phases 2 and 3) is M1.18's: the caller says it through
// `begun`, so the opening names the release A74 requires.
import { canReadEntry, extractNarrowings, type BookEntry, type ReadOptions, type Reader as BookReader } from './audience.ts';
import { ChainReader, type ChainReport } from './book.ts';
import { batchProblems, type CheckProblem } from './checks.ts';
import type { Json } from './canonical.ts';
import type { Admission, Opening as OpeningRecord, Receipt, RecordDraft, Sender } from './ledger.ts';
import { LedgerFold, type Fault, type LedgerState } from './ledger-fold.ts';
import type { Store, StoredCommit, StoredEntry } from './ports/store.ts';
import type { SchemaSet } from './schema.ts';
import { readJson } from './strict-json.ts';
import type { BookWriter, Written } from './writer.ts';

/**
 * Which check a store failed (`book-damaged`'s `failed`), as far as this phase checks it: members of
 * `crash:notice`'s closed `failed` list only (Part 8, section 9). A receipt naming what its sender may not
 * read fails the ledger check; the receipt and why stand in the refusal's `at` and message.
 */
export type OpeningCheck = 'genesis' | 'schema' | 'chain' | 'gap' | 'batch' | 'ledger';

/** A store refused at opening: nothing was written (R2). The steward is told from outside the store. */
export class StoreDamaged extends Error {
  readonly status = 'book-damaged' as const;
  readonly failed: OpeningCheck;
  /** The entry, commit or token the failed check names. */
  readonly at: string;
  /** The commit holding the first failing record (0 for the genesis record), whose report identity the notice names. */
  readonly commit: number;
  readonly faults: readonly Fault[];
  constructor(failed: OpeningCheck, commit: number, at: string, detail: string, faults: readonly Fault[] = []) {
    super(`book-damaged: ${failed} at ${at} (commit ${commit}): ${detail}`);
    this.name = 'StoreDamaged';
    this.failed = failed;
    this.commit = commit;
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

/** A store read whole, the book's entries decoded, its ledger folded. What a release's checks read. */
export interface StoreReading {
  readonly genesis: string;
  readonly commits: readonly StoredCommit[];
  /** Every entry of the book, decoded, in order. */
  readonly entries: readonly BookEntry[];
  /** The release's ledger fold: empty while the batches are checked (the book comes first), whole when the receipts are. */
  readonly fold: ReleaseFold;
}

/** A problem a release's own check found: the entry or token it names, and why. */
export interface CheckFinding {
  /** The commit holding what failed. */
  readonly commit: number;
  readonly at: string;
  readonly reason: string;
}

/**
 * The checks of step 2 that are a release's code: every batch whole by its kind, and
 * every receipt naming only entries its sender may read (Part 8, section 9, step 2).
 */
export interface PhaseOneChecks {
  batches(reading: StoreReading): readonly CheckFinding[];
  receipts(reading: StoreReading): readonly CheckFinding[];
}

/** A release's ledger fold (P8-I5): takes the store's commits in order, faulting what its rules refuse. */
export interface ReleaseFold {
  take(commit: StoredCommit): readonly Fault[];
  readonly state: LedgerState;
}

/** A release's chain reader: the book's chain, sequence and batch shapes, against the genesis record. */
export interface ReleaseChain {
  read(entries: Iterable<StoredEntry>): ChainReport;
}

/**
 * What a release gives for checking a store (A74: its code, schemas and data): its schemas, its chain reader,
 * its ledger fold and its other checks. Step 2 runs every one of them as that release's, never this build's.
 */
export interface ReleaseChecks {
  readonly schemas: SchemaSet;
  /** The release's chain reader over a genesis record. */
  chain(genesis: string): ReleaseChain;
  /** A fresh ledger fold of the release. */
  fold(): ReleaseFold;
  readonly checks: PhaseOneChecks;
}

/** This build's release: its chain reader, ledger fold and checks over its schemas. */
export function buildRelease(schemas: SchemaSet, knowledge: BookKnowledge): ReleaseChecks {
  return {
    schemas,
    chain: (genesis) => new ChainReader(genesis, schemas),
    fold: () => new LedgerFold(schemas),
    checks: phaseOneChecks(schemas, knowledge),
  };
}

export interface Bundle {
  /** The release this bundle runs new openings under. */
  readonly current: string;
  /** A release's schemas and checks, if the bundle carries it. */
  release(id: string): ReleaseChecks | undefined;
}

/** A store checked whole, before anything is written. */
export interface CheckedStore extends StoreReading {
  /** The latest opening record, if the store has one. */
  readonly latest?: OpeningRecord;
  /** The release whose schemas and checks judged the store. */
  readonly checkedUnder: string;
}

const RELEASE = /^[0-9a-f]{64}$/;

/** The latest opening record; a record that isn't a JSON object, or an opening without a lawful release, is damage. */
function latestOpening(commits: readonly StoredCommit[]): OpeningRecord | undefined {
  let latest: OpeningRecord | undefined;
  for (const c of commits) {
    for (const [n, r] of c.records.entries()) {
      let value: Json;
      try {
        value = readJson(r.text);
      } catch (e) {
        throw new StoreDamaged('ledger', c.commit, `commit ${c.commit} record ${n}`, `not strict JSON: ${(e as Error).message}`);
      }
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new StoreDamaged('ledger', c.commit, `commit ${c.commit} record ${n}`, 'a record that is not a JSON object');
      }
      const record = value as { readonly [field: string]: Json };
      if (record.kind !== 'opening') continue;
      if (typeof record.release !== 'string' || !RELEASE.test(record.release)) {
        throw new StoreDamaged('ledger', c.commit, `commit ${c.commit} record ${n}`, 'an opening naming no lawful release');
      }
      latest = value as unknown as OpeningRecord;
    }
  }
  return latest;
}

export interface CheckOptions {
  /** The platform's admission of the genesis record (a play campaign's, genesis.ts), refusing one it won't admit. */
  readonly admitGenesis?: (record: string) => void;
}

/** Steps 1 and 2: reads and checks the whole store, writing nothing. */
export async function checkStore(store: Store, bundle: Bundle, options: CheckOptions = {}): Promise<CheckedStore> {
  const genesis = await store.genesis();
  try {
    const value = readJson(genesis);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
    options.admitGenesis?.(genesis);
  } catch (e) {
    throw new StoreDamaged('genesis', 0, 'genesis', (e as Error).message);
  }
  const head = await store.head();
  const commits = head.commit === 0 ? [] : await store.commits(1, head.commit);
  // The store must give every commit its head names: a missing suffix, even of records alone, is damage.
  if (commits.length !== head.commit || commits.some((c, i) => c.commit !== i + 1)) {
    throw new StoreDamaged('gap', commits.length + 1, `commit ${commits.length + 1}`, `the store's head names commit ${head.commit}, and it gave ${commits.length}`);
  }

  // The release comes first: step 2's checks run under it.
  const latest = latestOpening(commits);
  const checkedUnder = latest?.release ?? bundle.current;
  const release = bundle.release(checkedUnder);
  if (release === undefined) throw new ReleaseMissing(checkedUnder);
  const { checks } = release;

  const chain = release.chain(genesis).read(commits.flatMap((c) => c.entries));
  if (!chain.match) {
    const failed: OpeningCheck = chain.fault === 'gap' ? 'gap' : chain.fault === 'prev' ? 'chain' : chain.fault === 'batch' || chain.fault === 'request' ? 'batch' : 'schema';
    const holder = commits.find((c) => c.entries.some((e) => e.seq >= chain.seq)) ?? commits.at(-1);
    throw new StoreDamaged(failed, holder?.commit ?? 0, `entry ${chain.seq}`, chain.fault);
  }
  if (chain.head.seq !== head.seq) throw new StoreDamaged('gap', commits.length, `entry ${chain.head.seq}`, `the store's head names entry ${head.seq}`);

  // The book before the ledger (section 9, step 2): every batch whole by its kind.
  const entries = commits.flatMap((c) => c.entries.map((e) => readJson(e.text) as unknown as BookEntry));
  const fold = release.fold();
  const reading: StoreReading = { genesis, commits, entries, fold };
  const batch = checks.batches(reading)[0];
  if (batch !== undefined) throw new StoreDamaged('batch', batch.commit, batch.at, batch.reason);

  for (const c of commits) {
    const faults = fold.take(c);
    if (faults.length > 0) throw new StoreDamaged('ledger', c.commit, `commit ${c.commit}`, faults.map((f) => `${f.rule} (${f.what})`).join('; '), faults);
  }
  if (fold.state.commit !== head.commit) throw new StoreDamaged('ledger', fold.state.commit + 1, `commit ${fold.state.commit + 1}`, `the store's head names commit ${head.commit}`);

  const receipt = checks.receipts(reading)[0];
  if (receipt !== undefined) throw new StoreDamaged('ledger', receipt.commit, receipt.at, receipt.reason);
  return { ...reading, checkedUnder, ...(latest === undefined ? {} : { latest }) };
}

export interface OpenOptions {
  readonly store: Store;
  readonly writer: BookWriter;
  readonly bundle: Bundle;
  /** Whether the store holds anything begun (section 9's table); then the opening keeps the release before it. */
  readonly begun: (state: LedgerState, checked: CheckedStore) => boolean;
  /** The campaign's name, as the platform knows it (`crash:notice`'s `campaign`). */
  readonly campaign: string;
  /** Real time, UTC, RFC 3339. */
  readonly written: string;
  readonly admitGenesis?: CheckOptions['admitGenesis'];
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
  const { store, writer, bundle } = options;
  const checked = await checkStore(store, bundle, options.admitGenesis === undefined ? {} : { admitGenesis: options.admitGenesis });
  const state = checked.fold.state;
  // A74: one release for the opening's whole life.
  const release = checked.latest !== undefined && options.begun(state, checked) ? checked.latest.release : bundle.current;
  if (bundle.release(release) === undefined) throw new ReleaseMissing(release);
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

// The checks a release runs, built on the writer's checks and the book's reading rules.

/** What the engine knows outside the book that the checks need: who plays whom, and how each sender reads. */
export interface BookKnowledge {
  /** The character a player plays, by the registry; undefined if he plays none. */
  characterOf(player: string): string | undefined;
  /** The reader a sender reads the book as (Part 1, section 6). */
  readerOf(sender: Sender): BookReader;
  /** What else decides whether that reader reads an entry: openings, the confessional seal, the preparer's surface. */
  readOptions(entry: BookEntry, reader: BookReader): Omit<ReadOptions, 'narrowings' | 'asOf' | 'lookupEntry'>;
}

/**
 * The checks of step 2 as this build runs them: each batch by the writer's checks
 * (checks.ts), against the book before it; and each receipt's named entries (its
 * batches' first entries and the entries it refers to) by `canReadEntry` for its
 * sender, at the receipt's own place in the book, with narrowings in force then.
 */
export function phaseOneChecks(schemas: SchemaSet, knowledge: BookKnowledge): PhaseOneChecks {
  return {
    batches(reading) {
      const bySeq = new Map(reading.entries.map((e) => [e.seq, e] as const));
      const commitOf = (seq: number): number => reading.commits.find((c) => c.entries.some((e) => e.seq === seq))?.commit ?? 0;
      const found: CheckFinding[] = [];
      const batches = new Map<number, BookEntry[]>();
      for (const e of reading.entries) {
        const b = (e as BookEntry & { batch: number }).batch;
        batches.set(b, [...(batches.get(b) ?? []), e]);
      }
      for (const [first, entries] of batches) {
        const before = reading.entries.filter((e) => e.seq < first);
        const problems: readonly CheckProblem[] = batchProblems(entries, {
          schemas,
          book: {
            entry: (seq) => (seq < first ? bySeq.get(seq) : undefined),
            characterOf: (p) => knowledge.characterOf(p),
            narrowings: extractNarrowings(before),
          },
        });
        for (const p of problems) found.push({ commit: commitOf(first), at: `entry ${entries[p.index]!.seq}`, reason: `${p.check}: ${p.reason}` });
        // A call and its return are one batch, except `next`, whose accepted head may stand alone as its
        // first stage; a refused head is answered in its own commit, so a lone `next` call whose request is
        // answered in that commit is a torn batch (Part 1, section 3, A9; Part 4, section 4).
        // Speech may head a call batch (Part 1, sections 3 and 5): the call is the batch's first call, wherever
        // it stands, and the request the receipt answers is the batch head's.
        const [head] = entries;
        const call = entries.find((e) => e.kind === 'call');
        if (head !== undefined && call !== undefined && !entries.some((e) => e.kind === 'return')) {
          const commit = commitOf(first);
          const answered = (reading.commits.find((c) => c.commit === commit)?.records ?? []).some((r) => {
            const record = readJson(r.text) as { readonly kind?: Json; readonly token?: Json };
            return record.kind === 'receipt' && record.token === (head as BookEntry & { request?: string }).request;
          });
          const staged = (call.payload as { readonly verb?: Json }).verb === 'next' && !answered;
          if (!staged) found.push({ commit, at: `entry ${call.seq}`, reason: 'a call without its return in its batch' });
        }
      }
      return found;
    },
    receipts(reading) {
      const bySeq = new Map(reading.entries.map((e) => [e.seq, e] as const));
      const found: CheckFinding[] = [];
      for (const [token, request] of reading.fold.state.requests) {
        const receipt: Receipt | undefined = request.receipt;
        if (receipt === undefined) continue;
        const admission: Admission = request.admission;
        const reader = knowledge.readerOf(admission.sender);
        const narrowings = extractNarrowings(reading.entries.filter((e) => e.seq <= receipt.as_of));
        for (const seq of [...(receipt.batches ?? []), ...(receipt.refers ?? [])]) {
          const entry = bySeq.get(seq);
          const readable = entry !== undefined && canReadEntry(entry, reader, {
            ...knowledge.readOptions(entry, reader),
            narrowings,
            asOf: receipt.as_of,
            lookupEntry: (s: number) => bySeq.get(s),
          } as ReadOptions);
          if (!readable) found.push({ commit: receipt.position.commit, at: `receipt ${token}`, reason: `names entry ${seq}, which its sender may not read` });
        }
      }
      return found;
    },
  };
}
