// M1.20: M1.18oc's release-opening oracle, as M1.20o revised it for ruling #93 (`test/oracles/release-opening-vectors.ts`),
// bound to `openEngine` on real stores (Part 8, section 9 and its sections 35 and 45; A74; B15; Part 11, pin 3).
//
// Each scenario's store is built as a real store by the engine itself: one opening per release its summary names, under a
// bundle whose current release is that one, writing the corrections it names. Each step is then an opening by
// `openEngine` under the step's bundle. `killAfterOpening` is a kill once the opening commit is durable (the store dies
// with it written, A72). `finish` lets phases 2 and 3 finish what is begun; without it, a begun step is not finished in
// that run, so the engine stops in phase 2. What the oracle's `check` is told is read from the engine and the durable
// store, never from the reference: the release step 2 checked under is the first the opening asked the bundle for; the
// opening's release and the correction are read back from the store; and so is the summary of what is begun.
//
// The oracle's `open` is synchronous, so each scenario is driven through the engine first, and `check` is answered from
// those results, in order, each step's given store compared with the store the engine actually had.
//
// Each row of section 9's table is a real fact of the store the engine reads:
// - a fight's step and the opening's turn: M3 reads them from the book by verbs this build doesn't have, so the release's
//   own reader (`BegunReader`) and stages (`BegunStages`) stand in, over a marker entry the step writes when begun and
//   another when finished. A `next` is M3's too (`next` is a request this build's fold can't yet admit), so it stands in
//   as such a begun step (the brief's *Second scope split*).
// - an owed occasion (a finding, an answer, the pass, a ruling): owed with its first run started, in the ledger; finished
//   by an accepted submission, committed with its receipt and the occasion's close.
// - a notice to send: a torn tail the store reports, which the opening records, raising *tail-dropped* (A71), not
//   acknowledged.
import { deepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { BookEntry } from '../../src/core/audience.ts';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { openEngine, type EngineOpening, type Life, type ReleaseMissingNotice } from '../../src/core/engine-opening.ts';
import { requestDigest, submissionToken, type OccasionKind, type RecordDraft } from '../../src/core/ledger.ts';
import { buildRelease, ReleaseMissing, type Bundle, type ReleaseChecks } from '../../src/core/opening.ts';
import { Occasions } from '../../src/core/occasions.ts';
import type { Item } from '../../src/core/order.ts';
import type { Begun as EngineBegun, BegunReader } from '../../src/core/owed.ts';
import type { WakeUps } from '../../src/core/ports/clock.ts';
import { WriteFailed, type CommitPlan, type Head, type StoredCommit, type TailReport } from '../../src/core/ports/store.ts';
import { EngineFault } from '../../src/core/writer.ts';
import { Harness, type Fault, type Ports, type Schedule } from '../support/harness.ts';
import { boundaries, continuation, coverageTable, faultsAt, reached } from '../oracles/m1-crash-matrix.ts';
import { commitRow } from '../../src/core/row.ts';
import type { BegunStages } from '../../src/core/recovery.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import {
  check,
  reference as releaseReference,
  scenarios,
  type Begun,
  type Bundle as OracleBundle,
  type Opened,
  type ReleaseOpeningUnderTest,
  type Step,
  type Store as Summary,
} from '../oracles/release-opening-vectors.ts';
import { InvariantFailure } from '../oracles/book-invariants.ts';
import { canonical } from '../oracles/written-ack-vectors.ts';
import { heldBy } from '../support/held-state.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const knowledge = { characterOf: () => undefined, readerOf: () => ({ role: 'narrator' }) as const, readOptions: () => ({}) };
const base = buildRelease(schemas, knowledge);

/**
 * What an opening did, in order (M1.20-r0-F1, F3): each use of a release's check boundaries (its chain reader, ledger
 * fold, batch and receipt checks), named by the release whose object it was, and each write the store was asked for.
 */
type Event = { readonly use: string; readonly under: string } | { readonly write: number };
let trace: Event[] = [];
const BOUNDARIES = ['batches', 'chain', 'fold', 'receipts'];

/**
 * Each release the bundle carries is its own object, its check boundaries traced under its name: which release step 2's
 * checks actually ran under is observed, not inferred from the id the opening asked for (M1.20-r0-F3). The releases'
 * rules are this build's, so the trace, not their verdicts, tells them apart.
 */
function instrumented(name: string | (() => string)): ReleaseChecks {
  const use = (at: string): void => void trace.push({ use: at, under: typeof name === 'string' ? name : name() });
  return {
    schemas: base.schemas,
    chain: (genesis) => { use('chain'); return base.chain(genesis); },
    fold: () => { use('fold'); return base.fold(); },
    checks: {
      batches: (reading) => { use('batches'); return base.checks.batches(reading); },
      receipts: (reading) => { use('receipts'); return base.checks.receipts(reading); },
    },
  };
}

/**
 * The release step 2 checked under, from the trace: every check boundary ran, all of one release's, before the store
 * was asked for any write. A trace with checks of two releases, a check missing, or a write first is refused.
 */
function checkedIn(events: readonly Event[]): string {
  const first = events.findIndex((e) => 'write' in e);
  const before = (first < 0 ? events : events.slice(0, first)).filter((e) => 'use' in e);
  const under = [...new Set(before.map((e) => e.under))];
  ok(under.length === 1, `step 2's checks ran under one release, before any write: ${JSON.stringify(events)}`);
  deepStrictEqual([...new Set(before.map((e) => e.use))].sort(), BOUNDARIES, 'every check of step 2 ran before any write');
  return under[0]!;
}

/** The whole durable store, as bytes: its head and every commit's row, entries and records. */
async function durable(store: Campaign): Promise<{ head: Head; commits: readonly StoredCommit[] }> {
  const head = await store.head();
  return { head, commits: head.commit === 0 ? [] : await store.commits(1, head.commit) };
}

/**
 * A commit's place in the opening's phases: the opening's (phase 1, step 3), a begun step finished (phase 2), the
 * release's correction, or later. The opening's commit is step 3's alone (section 9): its opening record, the notices it
 * raises and the runs it ends interrupted, and no book entry; one holding anything else, a release's correction above
 * all (M1.20-r1-F1), is not an opening's commit.
 */
type Phase = 'opening' | 'opening holding more than step 3' | 'finished' | 'correction' | 'later';
const STEP_3 = new Set(['opening', 'notice raised', 'run ended']);
function phaseOf(c: StoredCommit): Phase {
  const records = c.records.map((r) => JSON.parse(r.text) as { kind: string });
  const entries = c.entries.map((e) => JSON.parse(e.text) as BookEntry);
  if (records.some((r) => r.kind === 'opening')) {
    return entries.length === 0 && records.every((r) => STEP_3.has(r.kind)) ? 'opening' : 'opening holding more than step 3';
  }
  if (entries.some((e) => e.kind === 'correction' && e.payload['does'] === 'release')) return 'correction';
  if (entries.length > 0 && records.length === 0 && entries.every((e) => STEPS.some((row) => textOf(e) === finishedMark(row)))) return 'finished';
  return 'later';
}

/**
 * The order of an opening's commits (M1.20-r0-F2, r1-F1): its opening first, step 3's alone; then phase 2's, the begun
 * steps finished; then phase 3, whose first commit is the release's correction, in a commit of its own, when one is
 * written, before any owed run starts or anything else is written. A run killed once its opening is durable wrote nothing after it; one that stops in phase 2 wrote
 * nothing of phase 3.
 */
function checkOrder(phases: readonly Phase[], o: { readonly killed: boolean; readonly stopsInPhase2: boolean }): void {
  strictEqual(phases[0], 'opening', `the opening's commit is its first, and holds step 3's records alone: ${phases.join(', ')}`);
  ok(phases.filter((p) => p === 'opening').length === 1, `one opening: ${phases.join(', ')}`);
  if (o.killed) deepStrictEqual(phases, ['opening'], 'killed once its opening is durable, it wrote nothing after it');
  const rest = phases.slice(1);
  const phase3 = rest.findIndex((p) => p !== 'finished');
  if (o.stopsInPhase2) strictEqual(phase3, -1, `stopped in phase 2, it wrote nothing of phase 3: ${phases.join(', ')}`);
  if (phases.includes('correction')) strictEqual(rest[phase3], 'correction', `the correction is phase 3's first commit: ${phases.join(', ')}`);
}

/** A tampered run, for the controls that show the binding refuses what it must (never set by the oracle's test). */
type Tamper = 'write-before-refusal' | 'checks-of-current' | 'correction-late' | 'correction-in-opening'
  | 'missing-phase-3-observation' | undefined;

/** The control's observed commits with the release's correction folded into the opening's commit, its own dropped. */
function foldCorrection(written: readonly StoredCommit[]): StoredCommit[] {
  const isCorrection = (text: string): boolean => {
    const e = JSON.parse(text) as BookEntry;
    return e.kind === 'correction' && e.payload['does'] === 'release';
  };
  const moved = written.flatMap((c) => c.entries.filter((e) => isCorrection(e.text)));
  if (moved.length === 0) return [...written];
  return written
    .map((c, i) => (i === 0 ? { ...c, entries: [...c.entries, ...moved] } : { ...c, entries: c.entries.filter((e) => !isCorrection(e.text)) }))
    .filter((c, i) => i === 0 || c.entries.length > 0 || c.records.length > 0);
}
const DAY = { day: '1495-09-16' };
const WRITTEN = '2026-12-08T18:00:00Z';
const CAMPAIGN = 'p05';

/** The oracle's release names, as the 64-hex identities the engine's opening records carry. */
const IDS: Readonly<Record<string, string>> = { r1: '11'.repeat(32), r2: '22'.repeat(32), r3: '33'.repeat(32) };
const idOf = (name: string): string => {
  const id = IDS[name];
  if (id === undefined) throw new RangeError(`no release ${name}`);
  return id;
};
const nameOf = (id: string): string => {
  const name = Object.keys(IDS).find((k) => IDS[k] === id);
  if (name === undefined) throw new RangeError(`no release named by ${id}`);
  return name;
};

/** The release's correction entry (Part 1, section 10): the steward's patent correction naming the release. */
const correction = (c: { readonly release: string }): EntryDraft => ({
  kind: 'correction', writer: 'steward', class: 'patent', audience: { none: true }, fiction: DAY,
  payload: { does: 'release', release: c.release, concerns: [], speaks_of: DAY, text: 'From this day, a shield held against a missile covers its bearer by one degree more than it did.' },
});
const shown = (text: string): EntryDraft => ({ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text } });

/** The table's rows in its order, as the summary lists them. */
const ROWS: readonly Begun[] = ['next', "fight's step", "opening's turn", 'finding', 'answer', 'pass', 'ruling', 'notice'];
/** The rows that stand in as a begun step or turn (M3's), and the occasion rows with their keys and kinds. */
const STEPS: readonly Begun[] = ['next', "fight's step", "opening's turn"];
const OCCASIONS: Readonly<Partial<Record<Begun, { readonly key: string; readonly kind: OccasionKind }>>> = {
  finding: { key: canonicalJson(['finding', 'well']), kind: 'a finding' },
  answer: { key: canonicalJson(['answer', 'letter']), kind: 'an answer' },
  pass: { key: canonicalJson(['pass', 'summer']), kind: 'the pass' },
  ruling: { key: canonicalJson(['ruling', 'toll']), kind: 'a ruling' },
};
/** The entry that made every occasion owed, and its packet's cutoff (the triggers are M3's): the builder's first two. */
const SOURCE = 2;
const CUTOFF = 1;
const begunMark = (row: Begun): string => `begun: ${row}`;
const finishedMark = (row: Begun): string => `finished: ${row}`;
const textOf = (e: BookEntry): string | undefined => (e.kind === 'shown' && typeof e.payload['text'] === 'string' ? e.payload['text'] : undefined);

/** The stand-in rows open in the book: begun and not yet finished. */
function openSteps(entries: readonly BookEntry[]): { row: Begun; entry: BookEntry }[] {
  const out: { row: Begun; entry: BookEntry }[] = [];
  for (const row of STEPS) {
    const begun = entries.findLast((e) => textOf(e) === begunMark(row));
    if (begun !== undefined && !entries.some((e) => e.seq > begun.seq && textOf(e) === finishedMark(row))) out.push({ row, entry: begun });
  }
  return out;
}

/** The release's reader of its book's steps and turns, standing in for M3's verbs. */
const reader: BegunReader = {
  begun: (entries) =>
    openSteps(entries).map(({ row, entry }): EngineBegun => ({
      kind: row === "opening's turn" ? 'turn' : 'step',
      token: `begun-${row.replace(/[^a-z]/g, '')}`,
      admission: { commit: entry.batch, at: entry.seq, n: 0 },
    })),
};

type OpeningBoundary = { readonly kind: 'handed-in' | 'physical'; readonly commit: StoredCommit }
  | { readonly kind: 'reported'; readonly head: Head }
  | { readonly kind: 'phase'; readonly phase: 2 | 3 };

/** A memory store that can die once its next commit is durable, and report a torn tail until an opening records it. */
class Campaign extends MemoryStore {
  observe: ((boundary: OpeningBoundary) => void) | undefined;
  #killNext = false;
  #tail: TailReport | null = null;
  killAfterNext(): void {
    this.#killNext = true;
  }
  tear(identity: string): void {
    this.#tail = { identity, bytes: 17 };
  }
  override async commit(plan: CommitPlan): Promise<Head> {
    trace.push({ write: plan.commit });
    this.observe?.({ kind: 'handed-in', commit: structuredClone(plan) });
    const head = await super.commit(plan);
    if (this.observe !== undefined) {
      const [physical] = await this.commits(head.commit, head.commit);
      this.observe({ kind: 'physical', commit: structuredClone(physical!) });
    }
    if (this.#tail !== null && plan.records.some((r) => r.text.includes(this.#tail!.identity))) this.#tail = null;
    if (this.#killNext) {
      this.#killNext = false;
      throw new Error('the engine was killed once its opening commit was durable');
    }
    this.observe?.({ kind: 'reported', head: structuredClone(head) });
    return head;
  }
  override async tails(): Promise<TailReport[]> {
    return this.#tail === null ? [] : [this.#tail];
  }
}

class Wake implements WakeUps {
  readonly #clock: FakeClock;
  constructor(clock: FakeClock) { this.#clock = clock; }
  arm(at: number): Promise<void> { return this.#clock.arm(at); }
  disarm(): Promise<void> { return this.#clock.disarm(); }
  onWake(): void {}
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

interface Run {
  readonly life?: Life<Item>;
  readonly error?: unknown;
  /** The releases the opening asked the bundle for, in order. */
  readonly asked: readonly string[];
  /** What the opening did, in order: its releases' check boundaries used, and its writes. */
  readonly events: readonly Event[];
  /** The steward's notices sent from outside the store (`damaged.send`): only *release-missing*, at a refusal (M1.20b). */
  readonly notices: readonly ReleaseMissingNotice[];
}

/** One opening by the engine of `store` under the oracle's bundle; `finish` says whether begun steps finish in it. */
async function open(store: Campaign, clock: FakeClock, b: OracleBundle, finish: boolean, tamper?: Tamper, head?: Head): Promise<Run> {
  const asked: string[] = [];
  const notices: ReleaseMissingNotice[] = [];
  trace = [];
  const events = trace;
  const carried = new Set(b.carries.map(idOf));
  // The control's broken engine runs step 2's checks as the current release's, whatever release it asked for, and is
  // honest after its first write (M1.20-r0-F3).
  const written = (): boolean => trace.some((e) => 'write' in e);
  const releases = new Map([...carried].map((id) => [id, instrumented(tamper === 'checks-of-current' ? () => (written() ? nameOf(id) : b.current) : nameOf(id))]));
  const bundle: Bundle = {
    current: idOf(b.current),
    release: (id) => {
      asked.push(id);
      const r = releases.get(id);
      // The control's broken engine writes a record no summary shows before it refuses (M1.20-r0-F1).
      if (r === undefined && tamper === 'write-before-refusal') {
        const records = [{ text: canonicalJson({ kind: 'run ended', note: 'written before the refusal' }) }];
        void store.commit({ commit: head!.commit + 1, row: commitRow(head!.commit + 1, [], records), entries: [], records });
      }
      return r;
    },
  };
  let life: Life<Item> | undefined;
  const stages: BegunStages = {
    dependencies: () => [],
    finish: async (begun, _hold, guard) => {
      const row = STEPS.find((r) => `begun-${r.replace(/[^a-z]/g, '')}` === begun.token)!;
      // Not finished in this run: the engine stops in phase 2, the step still begun (the oracle's step without `finish`).
      if (!finish) throw new Error(`the ${row} is not finished in this run`);
      await guard(() => life!.writer.write({ entries: [shown(finishedMark(row))], written: WRITTEN }));
    },
  };
  const options: EngineOpening<Item> = {
    store, schemas, secrets: conformanceSecrets(), clock, wakeUps: new Wake(clock), bundle,
    empty: () => shown('The empty commit.'),
    owed: { changesViews: (from, to) => b.changes.some(([f, t]) => idOf(f) === from && idOf(t) === to), reader },
    campaign: CAMPAIGN, written: () => WRITTEN, correction, source: () => SOURCE,
    onPhase: (phase) => {
      if (tamper !== 'missing-phase-3-observation' || phase !== 3) store.observe?.({ kind: 'phase', phase });
    },
    begun: (base) => {
      life = base as Life<Item>;
      return stages;
    },
    damaged: {
      generation: 1, report: (n) => `p05-log-1@${n}`,
      send: (n) => {
        if (n.kind !== 'release-missing') throw new Error(`a whole store reported damaged: ${JSON.stringify(n)}`);
        notices.push(n);
      },
    },
  };
  try {
    life = await openEngine(options);
    return { life, asked, events, notices };
  } catch (error) {
    return { error, asked, events, notices };
  }
}

/** What the durable store holds, as the oracle summarises a store. */
async function summarise(store: Campaign): Promise<Summary> {
  const head = await store.head();
  const commits = head.commit === 0 ? [] : await store.commits(1, head.commit);
  const records = commits.flatMap((c) => c.records.map((r) => JSON.parse(r.text) as { kind: string; release?: string; run?: { key: string }; key?: string }));
  const entries = commits.flatMap((c) => c.entries.map((e) => JSON.parse(e.text) as BookEntry));
  const openings = records.filter((r) => r.kind === 'opening').map((r) => nameOf(r.release!));
  const corrections = entries.filter((e) => e.kind === 'correction' && e.payload['does'] === 'release').map((e) => nameOf(String(e.payload['release'])));
  const steps = new Set(openSteps(entries).map((s) => s.row));
  const occasions = Occasions.from(commits);
  const raised = records.filter((r) => r.kind === 'notice raised').length;
  const acknowledged = records.filter((r) => r.kind === 'notice acknowledged').length;
  const begun = ROWS.filter((row) => {
    if (STEPS.includes(row)) return steps.has(row);
    const o = OCCASIONS[row];
    if (o !== undefined) { const s = occasions.state(o.key); return s !== undefined && s !== 'closed'; }
    return raised > acknowledged;
  });
  return { openings, corrections, begun };
}

/** Builds the scenario's store with the engine: its openings and corrections, then what it holds begun. */
async function build(summary: Summary): Promise<{ store: Campaign; clock: FakeClock }> {
  const store = new Campaign(canonicalJson({ campaign: 'a release opening, bound' }));
  const clock = new FakeClock(0);
  const openings = summary.openings;
  if (openings.length === 0) {
    ok(summary.begun.length === 0 && summary.corrections.length === 0, 'a store never opened holds nothing begun');
    return { store, clock };
  }
  for (let i = 0; i < openings.length; i++) {
    const r = openings[i]!;
    const before = openings.slice(0, i).findLast((x) => x !== r);
    const changes: [string, string][] = before !== undefined && summary.corrections.includes(r) && openings[i - 1] !== r ? [[before, r]] : [];
    const last = i === openings.length - 1;
    if (last && summary.begun.includes('notice')) store.tear(`p05-log-1@${(await store.head()).commit}-torn`);
    const run = await open(store, clock, { current: r, carries: Object.keys(IDS), changes }, true);
    ok(run.life !== undefined, `the builder's opening under ${r}: ${String(run.error)}`);
    const life = run.life;
    await life.loop.whenIdle();
    if (last) {
      // What the store holds begun, written in the last opening's life before the process ends.
      await life.writer.write({ entries: [shown('Summer comes.'), shown('The occasions fall due.')], written: WRITTEN });
      for (const row of summary.begun) {
        if (STEPS.includes(row)) await life.writer.write({ entries: [shown(begunMark(row))], written: WRITTEN });
        const o = OCCASIONS[row];
        if (o !== undefined) {
          life.occasions.owe(o.key, o.kind, CUTOFF);
          await life.writer.write({ records: life.occasions.starting(o.key, 1, life.opened.life, clock.now())!, written: WRITTEN });
        }
      }
    }
    life.loop.halt(new Error('the process ends'));
    await settle();
  }
  deepStrictEqual(await summarise(store), summary, 'the builder made the scenario\'s store');
  return { store, clock };
}

/** Finishes, in this life, each owed occasion still open: its running run's submission accepted (the preparer's). */
async function finishOccasions(life: Life<Item>, rows: readonly Begun[]): Promise<void> {
  for (const row of rows) {
    const o = OCCASIONS[row];
    if (o === undefined) continue;
    const run = life.occasions.running(o.key);
    ok(run !== undefined, `the ${row}'s run is started again in phase 3`);
    const token = submissionToken(run, 1);
    const request = { from: { run: { ...run }, ordinal: 1 }, items: [{ opaque: true }] };
    const admission: RecordDraft = { kind: 'admission', token, sender: { party: 'preparer', campaign: CAMPAIGN }, generation: 1, operation: 'submission', digest: requestDigest('submission', request), request };
    const batch = life.writer.head.chain.seq + 1;
    await life.write({
      entries: [shown(`The ${row} is prepared.`)], request: token, records: [admission, ...life.occasions.onAccepted(run, batch)],
      receipt: { token, generation: 1, answer: 'wrote', earlier: [] },
    });
  }
}

interface Played {
  readonly given: Summary;
  readonly bundle: OracleBundle;
  readonly opts: { readonly killAfterOpening?: boolean; readonly finish?: boolean };
  readonly opened: Opened;
}

const hash = (bytes: string): string => createHash('sha256').update(bytes).digest('hex');

/** Independent B15/administrative script for the fixtures with nothing
 * begun. It uses the scripted transition and the pre-existing physical
 * predecessor's bytes, never the ordered suffix returned by the engine. */
function expectQuiescentOpening(before: Head, previousText: string, life: number, step: Step) {
  const { expect } = step;
  if ('refused' in expect) throw new InvariantFailure('P8-I2', 'quiescent opening fixture has no write contract');
  function commit(no: number, entries: StoredCommit['entries'], records: StoredCommit['records']): StoredCommit {
    const row = { text: canonical({ commit: no,
      entries: entries.map(e => [e.seq, hash(e.text)]), records: records.map(r => hash(r.text)) }) };
    return { commit: no, row, entries, records };
  }
  const record = { kind: 'opening', position: { commit: before.commit + 1, at: before.seq, n: 0 },
    life, generation: 1, release: idOf(expect.opening) };
  const admin = commit(before.commit + 1, [], [{ text: canonical(record) }]);
  const boundaries: OpeningBoundary[] = [{ kind: 'handed-in', commit: admin }, { kind: 'physical', commit: admin }];
  const administrativeHead = { commit: admin.commit, seq: before.seq };
  if (!step.kill) boundaries.push({ kind: 'reported', head: administrativeHead }, { kind: 'phase', phase: 2 }, { kind: 'phase', phase: 3 });
  const writes = [admin];
  let after = administrativeHead;
  if (expect.correction !== null) {
    const seq = before.seq + 1;
    const entry = { seq, batch: seq, prev: hash(previousText), written: WRITTEN,
      ...correction({ release: idOf(expect.correction) }) };
    const corrected = commit(before.commit + 2, [{ seq, text: canonical(entry) }], []);
    after = { commit: corrected.commit, seq };
    boundaries.push({ kind: 'handed-in', commit: corrected }, { kind: 'physical', commit: corrected },
      { kind: 'reported', head: after });
    writes.push(corrected);
  }
  return { boundaries, writes, after };
}

/** Plays a scenario through the engine, step by step, on one real store. */
async function play(sc: (typeof scenarios)[number], tamper?: Tamper): Promise<Played[]> {
  const { store, clock } = await build(sc.store);
  const out: Played[] = [];
  let quiescentHead = sc.store.begun.length === 0 ? {
    commit: sc.store.openings.length + sc.store.corrections.length + Number(sc.store.openings.length > 0),
    seq: sc.store.corrections.length + 2 * Number(sc.store.openings.length > 0),
  } : undefined;
  for (const [index, st] of sc.steps.entries()) {
    const given = await summarise(store);
    const before = await store.head();
    const whole = await durable(store);
    const boundaries: OpeningBoundary[] = [];
    const expected = quiescentHead === undefined ? undefined : expectQuiescentOpening(quiescentHead,
      whole.commits.flatMap(c => c.entries).at(-1)?.text ?? await store.genesis(),
      sc.store.openings.length + index + 1, st);
    if (expected !== undefined) {
      deepStrictEqual(whole.head, quiescentHead, 'quiescent fixture begins at its independently planned head');
      store.observe = boundary => { boundaries.push(boundary); };
    }
    const opts = { ...(st.kill === true ? { killAfterOpening: true } : {}), ...(st.finish === true ? { finish: true } : {}) };
    if (st.kill === true) store.killAfterNext();
    const run = await open(store, clock, st.bundle, st.finish === true, tamper, before);
    if (!(run.error instanceof ReleaseMissing)) deepStrictEqual(run.notices, [], 'no notice from outside the store when no release is missing');
    if (run.error instanceof ReleaseMissing) {
      // Refused before checking, writing nothing (section 9, step 1; M1.20-r0-F1): no write asked of the store, no
      // check of any release run, and the whole durable store, every commit's row, entries and records, as it was.
      await settle();
      deepStrictEqual(run.events.filter((e) => 'write' in e), [], 'the refusal asked the store for no write');
      deepStrictEqual(run.events.filter((e) => 'use' in e), [], 'nor ran any release\'s checks');
      deepStrictEqual(await durable(store), whole, 'the durable store is as it was, whole');
      // The steward told once, from outside the store, of the release the store's latest opening names (M1.20b).
      const latest = whole.commits.findLast((c) => c.records.some((r) => (JSON.parse(r.text) as { kind: string }).kind === 'opening'))!;
      deepStrictEqual(run.notices, [{ campaign: CAMPAIGN, generation: 1, kind: 'release-missing', cause: { report: `p05-log-1@${latest.commit}` }, release: run.error.release }], 'the steward told of the missing release, once');
      out.push({ given, bundle: st.bundle, opts, opened: { refused: 'release-missing', release: nameOf(run.error.release), store: await summarise(store) } });
      continue;
    }
    if (run.life !== undefined) {
      await run.life.loop.whenIdle();
      if (st.finish === true) await finishOccasions(run.life, given.begun);
      await run.life.loop.whenIdle();
      run.life.loop.halt(new Error('the process ends'));
    }
    await settle();
    const head = await store.head();
    const durableWritten = head.commit > before.commit ? await store.commits(before.commit + 1, head.commit) : [];
    store.observe = undefined;
    if (expected !== undefined) {
      try {
        deepStrictEqual(boundaries, expected.boundaries);
        deepStrictEqual(await durable(store), { head: expected.after, commits: [...whole.commits, ...expected.writes] });
      } catch (cause) {
        throw new InvariantFailure('P8-I2', 'quiescent release opening differs from its boundary script: ' + String(cause));
      }
      quiescentHead = expected.after;
    }
    // The control moves the correction into the opening's commit, as an engine writing it in phase 1 would (M1.20-r1-F1).
    const written = tamper === 'correction-in-opening' ? foldCorrection(durableWritten) : durableWritten;
    // The commits in order, phase by phase (M1.20-r0-F2); the control moves the correction after the next commit.
    const phases = written.map(phaseOf);
    const at = phases.indexOf('correction');
    if (tamper === 'correction-late' && at >= 0 && at + 1 < phases.length) [phases[at], phases[at + 1]] = [phases[at + 1]!, phases[at]!];
    checkOrder(phases, { killed: st.kill === true, stopsInPhase2: st.finish !== true && given.begun.some((r) => STEPS.includes(r)) });
    const records = written.flatMap((c) => c.records.map((r) => JSON.parse(r.text) as { kind: string; release?: string }));
    const entries = written.flatMap((c) => c.entries.map((e) => JSON.parse(e.text) as BookEntry));
    const opening = records.filter((r) => r.kind === 'opening');
    ok(opening.length === 1, `one opening record written: ${opening.length} (${String(run.error)})`);
    const corrected = entries.filter((e) => e.kind === 'correction' && e.payload['does'] === 'release');
    ok(corrected.length <= 1, 'at most one correction');
    // The release's correction (Part 1, section 10) is the entry the release gives, written as it gives it: the
    // steward's, patent, naming the release it moves to, the fiction day it speaks of and what changed.
    for (const e of corrected) {
      const given = correction({ release: String(e.payload['release']) });
      deepStrictEqual({ kind: e.kind, writer: e.writer, class: e.class, audience: e.audience, fiction: e.fiction, payload: e.payload }, given, 'the correction is the release\'s, as it gave it');
    }
    ok(run.asked.length > 0, 'the opening asked the bundle for a release');
    // Any later check (a rebuild) runs under the release the opening names, never another's.
    const opened = nameOf(opening[0]!.release!);
    const first = run.events.findIndex((e) => 'write' in e);
    for (const e of run.events.slice(first)) if ('use' in e) strictEqual(e.under, opened, `a later check ran under ${e.under}, not the opening's ${opened}`);
    out.push({
      given,
      bundle: st.bundle,
      opts,
      opened: {
        checkedUnder: checkedIn(run.events),
        opening: opened,
        correction: corrected.length === 0 ? null : nameOf(String(corrected[0]!.payload['release'])),
        store: await summarise(store),
      },
    });
  }
  return out;
}

/** The oracle's system under test, answered from the engine's played openings, in order. */
function systemOf(played: readonly Played[]): { system: ReleaseOpeningUnderTest; asked: () => number } {
  let i = 0;
  const system: ReleaseOpeningUnderTest = {
    open(store, bundle, opts) {
      const p = played[i++];
      ok(p !== undefined, 'the oracle asked for more openings than the scenarios hold');
      // The oracle opens the store it expects; the engine opened the store it actually had.
      deepStrictEqual(store, p.given, `opening ${i}: the engine's store before this step is the one the oracle gives`);
      deepStrictEqual([bundle, opts ?? {}], [p.bundle, p.opts], `opening ${i}: the engine was opened under the step's bundle, as the step says`);
      return p.opened;
    },
  };
  return { system, asked: () => i };
}

test('M1.20: the release-opening oracle (M1.18oc as M1.20o revised it), every scenario, bound to openEngine on real stores', async () => {
  const played: Played[] = [];
  for (const sc of scenarios) played.push(...(await play(sc)));
  const { system, asked } = systemOf(played);
  check(system);
  ok(asked() === played.length, 'every opening the engine made was checked');
});

test('quiescent release changes require the actual phase-3 observation before B15', async () => {
  const scenario = scenarios.find(sc => sc.store.openings.length === 1 && sc.store.begun.length === 0 &&
    sc.steps.some(step => !('refused' in step.expect) && step.expect.correction !== null));
  ok(scenario);
  await rejects(play(scenario, 'missing-phase-3-observation'), /P8-I2: quiescent release opening differs from its boundary script/);
});

// The controls: each a broken run the binding must refuse (M1.20-r0-F1, F2, F3).

test('M1.20-r0-F1, control: an engine that writes a record no summary shows before refusing release-missing is caught', async () => {
  const refusing = scenarios.filter((sc) => sc.steps.some((st) => !st.bundle.carries.includes(sc.store.openings.at(-1) ?? st.bundle.current)));
  ok(refusing.length > 0, 'a scenario refuses release-missing');
  for (const sc of refusing) await rejects(play(sc, 'write-before-refusal'), /no write|as it was/, sc.name);
});

test('M1.20-r0-F2, control: a correction written after phase 3\'s other work is caught', async () => {
  let caught = 0;
  for (const sc of scenarios) {
    try {
      await play(sc, 'correction-late');
    } catch (error) {
      ok(/phase 3's first commit/.test(String(error)), String(error));
      caught++;
    }
  }
  ok(caught > 0, 'some scenario writes phase-3 work after its correction, and moving the correction after it is caught');
});

test("M1.20-r1-F1, control: a correction written inside the opening's commit, not phase 3's first, is caught", async () => {
  // Each scenario whose oracle expects a correction is refused for this reason; each other plays as before.
  const corrects = (sc: (typeof scenarios)[number]): boolean => sc.steps.some((st) => 'correction' in st.expect && st.expect.correction !== null);
  ok(scenarios.some(corrects) && !scenarios.every(corrects), 'scenarios with and without a correction');
  for (const sc of scenarios) {
    if (corrects(sc)) await rejects(play(sc, 'correction-in-opening'), /holds step 3's records alone/, sc.name);
    else await play(sc, 'correction-in-opening');
  }
});

test('M1.20-r0-F3, control: an engine that asks for the old release but runs the current release\'s checks is caught', async () => {
  // Every scenario plays through: only step 2's checks are swapped. The oracle, told the release whose checks ran,
  // refuses each step whose store is to be checked under a release other than the current one.
  const played: Played[] = [];
  for (const sc of scenarios) played.push(...(await play(sc, 'checks-of-current')));
  throws(() => check(systemOf(played).system), (e: unknown) => { const a = e as { actual?: { checkedUnder?: string }; expected?: { checkedUnder?: string } }; return a.actual?.checkedUnder !== undefined && a.actual.checkedUnder !== a.expected?.checkedUnder; }, 'the checks of the current release, where the old one is owed, are refused');
});

test('M1.20-r0-F3: the release whose checks ran is the one observed, not the one asked for', () => {
  trace = [];
  const r = instrumented('r1');
  r.chain('{}');
  r.fold();
  r.checks.batches({ genesis: '{}', commits: [], entries: [], fold: base.fold() });
  r.checks.receipts({ genesis: '{}', commits: [], entries: [], fold: base.fold() });
  strictEqual(checkedIn(trace), 'r1');
  trace = [{ use: 'chain', under: 'r1' }, { use: 'fold', under: 'r2' }, { use: 'batches', under: 'r2' }, { use: 'receipts', under: 'r2' }];
  throws(() => checkedIn(trace), /one release/, 'checks of two releases are refused');
  trace = [{ use: 'chain', under: 'r1' }, { write: 1 }, { use: 'fold', under: 'r1' }, { use: 'batches', under: 'r1' }, { use: 'receipts', under: 'r1' }];
  throws(() => checkedIn(trace), /every check/, 'a write before the checks are done is refused');
});

/** M1.25o: the existing quiescent release transition, using the shared fault
 * port instead of the fixture's one-off kill. R's transition and existing
 * independent B15 byte script are reused for every recovery. */
test('M1.25o B15: quiescent release correction, every recorded cut and its continuation', async t => {
  const scenario = scenarios.find(s => s.name === 'a store with nothing begun opened twice under one bundle names its release once changed, then the same');
  ok(scenario);
  const b = scenario.steps[0]!.bundle;
  const { store: seeded } = await build(scenario.store);
  const seed = await durable(seeded);
  const genesis = await seeded.genesis();
  const bundle: Bundle = {
    current: idOf(b.current),
    release: id => b.carries.some(name => idOf(name) === id) ? base : undefined,
  };

  async function run(faults: readonly Fault[], model: boolean) {
    const store = new MemoryStore(genesis);
    for (const c of seed.commits) await store.commit(c);
    const schedule: Schedule = {
      start: Date.parse(WRITTEN), until: 100, seed: '1',
      latency: Array.from({ length: 20 }, () => 1),
      ties: ['store', 'time', 'input'], inputs: [], faults,
    };
    const engine = async (ports: Ports) => {
      if (model) {
        for (;;) {
          const before = await ports.store.head();
          const prefix = await ports.store.commits(1, before.commit);
          const entries = prefix.flatMap(c => c.entries);
          const summary: Summary = {
            openings: prefix.flatMap(c => c.records).map(r => JSON.parse(r.text) as { kind: string; release: string })
              .filter(r => r.kind === 'opening').map(r => nameOf(r.release)),
            corrections: entries.map(e => JSON.parse(e.text) as BookEntry)
              .filter(e => e.kind === 'correction' && e.payload['does'] === 'release').map(e => nameOf(String(e.payload['release']))),
            begun: [],
          };
          const expected = releaseReference.open(summary, b);
          ok(!('refused' in expected));
          const p = expectQuiescentOpening(before, entries.at(-1)?.text ?? genesis, summary.openings.length + 1,
            { bundle: b, expect: { checkedUnder: expected.checkedUnder, opening: expected.opening, correction: expected.correction } });
          try {
            await ports.store.commit(p.writes[0]!);
            ports.opening('rebuilt'); ports.opening('phase 2 ended');
            if (p.writes[1] !== undefined) await ports.store.commit(p.writes[1]);
            ports.opening('open');
            return;
          } catch (error) {
            if (!(error instanceof WriteFailed)) throw error;
          }
        }
      }
      // A known failure before phase 2 is returned to the platform; it
      // reopens. In phase 2/3 openEngine itself retries on a new writer.
      for (;;) {
        try {
          const life = await openEngine<Item>({
            store: ports.store, schemas, secrets: conformanceSecrets(), clock: ports.clock, wakeUps: ports.clock,
            bundle, owed: { changesViews: (from, to) => b.changes.some(([f, t]) => idOf(f) === from && idOf(t) === to) },
            campaign: CAMPAIGN, written: () => WRITTEN, correction, source: () => SOURCE,
            onPhase: phase => {
              ports.opening(phase === 2 ? 'rebuilt' : 'phase 2 ended');
            },
            damaged: { generation: 1, report: n => 'p05-log-1@' + n, send: n => { throw Error(JSON.stringify(n)); } },
          });
          await life.loop.whenIdle();
          ok(!life.loop.stopped);
          ports.held(heldBy(() => life));
          ports.opening('open');
          return;
        } catch (error) {
          if (!(error instanceof EngineFault && error.cause instanceof WriteFailed)) throw error;
        }
      }
    };
    // The seeded book has begun nothing, so each opening names the bundle's current release.
    const harness = new Harness({ store, schedule, engine, openings: { release: () => idOf(b.current), ...(model ? { reference: true } : {}) } });
    await harness.run();
    reached(harness.events, harness.recorded, faults);
    const head = await store.head();
    return { events: harness.events, recorded: harness.recorded, store: await store.commits(1, head.commit), alive: harness.alive };
  }

  async function judged(faults: readonly Fault[]) {
    const expected = await run(faults, true);
    const got = await run(faults, false);
    deepStrictEqual(got, expected, canonical(faults));
    // G: not one old byte changed; exactly one release correction, however
    // often the administrative opening became durable without it.
    ok(got.alive);
    deepStrictEqual(got.store.slice(0, seed.commits.length), seed.commits);
    const corrections = got.store.flatMap(c => c.entries).map(e => JSON.parse(e.text) as BookEntry)
      .filter(e => e.kind === 'correction' && e.payload['does'] === 'release');
    strictEqual(corrections.length, 1);
    strictEqual(corrections[0]!.payload['release'], idOf(b.current));
    return got;
  }

  const clean = await judged([]);
  const report = coverageTable("B15", "quiescent release correction", line => t.diagnostic(line));
  let singles = 0, doubles = 0;
  for (const first of boundaries(clean.events).flatMap(e => faultsAt(e.boundary, false))) {
    const once = await judged([first]); singles++; report.count(once.recorded);
    for (const second of continuation(once.events, first, false)) {
      const twice = await judged([first, second]); doubles++; report.count(twice.recorded);
    }
  }
  ok(singles > 0 && doubles > 0);
  report.finish();
  t.diagnostic('B15 | quiescent release correction | ' + singles + ' singles, ' + doubles + ' second faults passed');
});
