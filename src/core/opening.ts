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
// begun (section 9's table) is read by owed.ts (`begunAtOpening`), which the caller
// gives as `begun`, so the opening names the release A74 requires; phases 2 and 3 are
// recovery.ts's (`recover`, `openBook`), reading what is owed after this commit.
import { canReadEntry, extractNarrowings, type BookEntry, type ReadOptions, type Reader as BookReader } from './audience.ts';
import { ChainReader, type ChainReport } from './book.ts';
import { batchProblems, requestFieldsProblem, type CheckProblem, type RequestFields } from './checks.ts';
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

/**
 * The store last ran under a release this bundle doesn't carry: nothing is written. `commit` is the commit holding the
 * store's latest *opening* record, the one naming the release, when the store has one: the steward's *release-missing*
 * notice names the store's report of it (section 44).
 */
export class ReleaseMissing extends Error {
  readonly status = 'release-missing' as const;
  readonly release: string;
  readonly commit: number | undefined;
  constructor(release: string, commit?: number) {
    super(`release-missing: the store's latest opening names release ${release}, which this bundle doesn't carry`);
    this.name = 'ReleaseMissing';
    this.release = release;
    this.commit = commit;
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
function latestOpening(commits: readonly StoredCommit[]): { readonly record: OpeningRecord; readonly commit: number } | undefined {
  let latest: { readonly record: OpeningRecord; readonly commit: number } | undefined;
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
      latest = { record: value as unknown as OpeningRecord, commit: c.commit };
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
  const found = latestOpening(commits);
  const latest = found?.record;
  const checkedUnder = latest?.release ?? bundle.current;
  const release = bundle.release(checkedUnder);
  if (release === undefined) throw new ReleaseMissing(checkedUnder, found?.commit);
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
  /** Writes what the platform's journal is owed, once every check has passed and before the opening's record. */
  readonly reconcile?: () => void;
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
  // The end of step 2: the owed anchor is written only now, so a refused opening leaves the journal as it was (R2).
  options.reconcile?.();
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
  /** The player a character is registered to, if any; left out, a player has only the character `characterOf` gives. */
  playerOf?(character: string): string | undefined;
  /** The reader a sender reads the book as (Part 1, section 6). */
  readerOf(sender: Sender): BookReader;
  /** What else decides whether that reader reads an entry: openings, the confessional seal, the preparer's surface. */
  readOptions(entry: BookEntry, reader: BookReader): Omit<ReadOptions, 'narrowings' | 'asOf' | 'lookupEntry'>;
}

const DRAFT_FIELDS = ['releases', 'offers', 'accepts', 'carries', 'declines'] as const;
const POST_PART_KINDS: ReadonlySet<string> = new Set(['shown', 'whispered', 'aside']);

/**
 * Whether a batch holding a call holds that call's whole return, by its typed verb (Part 1, sections 3
 * and 5; Part 2, sections 3 and 11). `answered` says whether the batch head's request is answered in the
 * batch's commit. Returns the entry at fault and why, or undefined for a whole batch.
 *
 * - Speech may head the batch; the call is the batch's first call, and no return stands before it.
 * - Every return after the call, up to any later call, has the call's verb: a return of another verb is
 *   never its return, even beside one of its own (Part 1, section 3; Part 2, section 3).
 * - A refused call writes nothing but itself and its refusal (Part 1, section 5; Part 2, section 2): a
 *   batch holding the call's refusal is exactly the call and that one refusal, with no speech, part or
 *   other entry before or after.
 * - An ordinary call is followed by at least one part of its own return: a return entry with the call's
 *   verb. One before it is not its return.
 * - `next`, whose return is written in stages: an accepted head may stand alone as its first stage (no
 *   return in the batch), unless its request is answered in its commit, which only a refusal is (Part 4,
 *   section 4; A9).
 * - `post`, whose return is only ever its refusal: a refused post is its call and its `refused` part, and
 *   none of its parts reaches a player; a post that stands writes its call only where it carries a
 *   draft's fields (releases, offers, accepts, carries, declines), followed by its parts, one entry each,
 *   in the order the call gives them, a whisper as whispered and an aside part as an aside.
 *
 * How several calls in one batch would pair is not adopted; this checks the batch's first call, and
 * judges returns only up to a second call, if there is one.
 */
export function callBatchProblem(entries: readonly BookEntry[], answered: boolean): { readonly seq: number; readonly reason: string } | undefined {
  const at = entries.findIndex((e) => e.kind === 'call');
  if (at < 0) return undefined;
  const call = entries[at]!;
  const verb = (call.payload as { readonly verb?: Json }).verb;
  const early = entries.slice(0, at).find((e) => e.kind === 'return');
  if (early !== undefined) return { seq: early.seq, reason: 'a return before its call in its batch' };
  const verbOf = (e: BookEntry): Json | undefined => (e.payload as { readonly verb?: Json }).verb;
  const after = entries.slice(at + 1);
  const second = after.findIndex((e) => e.kind === 'call');
  const segment = second < 0 ? after : after.slice(0, second);
  const foreign = segment.find((e) => e.kind === 'return' && verbOf(e) !== verb);
  if (foreign !== undefined) return { seq: foreign.seq, reason: `a ${String(verbOf(foreign))} return in a ${String(verb)} call's batch` };
  const own = segment.filter((e) => e.kind === 'return' && verbOf(e) === verb);
  const refusal = own.find((e) => (e.payload as { readonly part?: Json }).part === 'refused');
  if (refusal !== undefined) {
    if (at > 0) return { seq: entries[0]!.seq, reason: 'an entry before a refused call in its batch' };
    if (entries.length !== 2 || entries[1] !== refusal) {
      const extra = entries.find((e) => e !== call && e !== refusal)!;
      return { seq: extra.seq, reason: "a refused call's batch holding more than the call and its one refusal" };
    }
    return undefined;
  }
  if (verb === 'post') {
    const parts = after.filter((e) => e.writer === 'narrator' && POST_PART_KINDS.has(e.kind));
    // A refused post was judged above; a post that stands has no return at all.
    if (own.length > 0) return { seq: own[0]!.seq, reason: 'a post return that is not its refusal' };
    const fields = ((call.payload as { readonly fields?: Json }).fields ?? {}) as Record<string, Json>;
    if (!DRAFT_FIELDS.some((k) => Object.hasOwn(fields, k))) {
      return { seq: call.seq, reason: "a post call with neither its refusal nor a draft's fields" };
    }
    const given = Array.isArray(fields.parts) ? (fields.parts as readonly Record<string, Json>[]) : [];
    const expected = given.map((p) => (Object.hasOwn(p, 'aside') ? 'aside' : Object.hasOwn(p, 'whisper') ? 'whispered' : 'shown'));
    const written = parts.map((e) => e.kind);
    if (expected.length !== written.length || expected.some((k, i) => k !== written[i])) {
      return { seq: call.seq, reason: `a standing post whose parts are not written as its call gives them (${expected.join(', ')}; written ${written.join(', ') || 'none'})` };
    }
    return undefined;
  }
  if (own.length > 0) return undefined;
  const anyReturn = entries.some((e) => e.kind === 'return');
  if (verb === 'next' && !anyReturn && !answered) return undefined;
  return { seq: call.seq, reason: anyReturn ? `a ${String(verb)} call without its own return after it in its batch` : 'a call without its return in its batch' };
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
            ...(knowledge.playerOf === undefined ? {} : { playerOf: (c: string) => knowledge.playerOf!(c) }),
            narrowings: extractNarrowings(before),
          },
        });
        for (const p of problems) found.push({ commit: commitOf(first), at: `entry ${entries[p.index]!.seq}`, reason: `${p.check}: ${p.reason}` });
        // A call's batch must hold its whole return, by the call's typed verb (callBatchProblem).
        const [head] = entries;
        // A desk request's entry against the request admitted beside it: compared, never run again (M1 round 1, S5).
        const token = (head as (BookEntry & { request?: string }) | undefined)?.request;
        if (head !== undefined && token !== undefined) {
          const commit = commitOf(first);
          const held = reading.commits.find((c) => c.commit === commit);
          // The commit's own batch; a second in it is the ledger's fault, named there.
          for (const r of held?.entries[0]?.seq === first ? held.records : []) {
            const record = readJson(r.text) as unknown as RequestFields & { readonly kind?: string; readonly token?: string };
            const problem = record.kind === 'admission' && record.token === token ? requestFieldsProblem(head, record) : undefined;
            if (problem !== undefined) found.push({ commit, at: `entry ${first}`, reason: `request-fields: ${problem}` });
          }
        }
        if (head !== undefined && entries.some((e) => e.kind === 'call')) {
          const commit = commitOf(first);
          const answered = (reading.commits.find((c) => c.commit === commit)?.records ?? []).some((r) => {
            const record = readJson(r.text) as { readonly kind?: Json; readonly token?: Json };
            return record.kind === 'receipt' && record.token === (head as BookEntry & { request?: string }).request;
          });
          const problem = callBatchProblem(entries, answered);
          if (problem !== undefined) found.push({ commit, at: `entry ${problem.seq}`, reason: problem.reason });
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
        // A receipt names every batch its request wrote, whatever their class: what bounds it is ownership, not its
        // sender's reading, since it is never sent (section 5, *Opening checks the receipts*; section 9, step 2). What is
        // sent from it names only what he may read. So its batches aren't read here: a session's opening, patent with no
        // audience, is the steward's own batch, which he may not read (M1.19).
        for (const seq of receipt.refers ?? []) {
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
