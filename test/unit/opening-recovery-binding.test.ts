// M1.18i, M1.18j and M1.18k: the engine's whole opening (`openEngine`, phases 1 to 3), bound to M1.18og's opening
// recovery oracle (test/oracles/opening-recovery-vectors.ts, as M1.18oh leaves it) through the conformance harness's
// ports, for the fixtures M1 has what they need: P8-L5's idle opening and its running pass (I2), and ruling #27's
// glance settled by its timer and by its finding.
//
// Four observations of each run, none of them the engine's own account:
//
// 1. **M1.18og's checks, unchanged,** on a projection of the engine's actual records onto the oracle's labels.
//    The projection refuses any record kind it can't map, but it is lossy (the oracle's labels carry only what
//    they name), so it is never the only check.
// 2. **The raw records** (`recoveryProblems`), checked field by field against what Part 8 requires, derived here
//    from the fixture and the harness's own trace, never from the engine's output:
//    - the seeded prefix, byte for byte;
//    - each opening commit: no entries, and exactly *opening* (generation 1, the next life, the bundle's release,
//      at the book's head, no tails) and, if a run was live, its *run ended* `interrupted` naming that run;
//    - each run start: no entries, and exactly the pass's run 1 of that life, its cutoff, its kind and a deadline
//      five minutes after the harness's time at its own hand-in;
//    - the commit events exactly the store's commits after the prefix, both ways, each attributed to its engine;
//      each life's start written by the engine that opened it; the last engine's opening the last, and in the pass
//      its start the running run;
//    - one launch for each start whose report reached a living engine, after it, as that run; none for a start whose
//      report a kill took; no other launch;
//    - nothing else written, and no ledger-raised notice sent.
// 3. **The opening's milestones, read from what the engine does at the store port.** The engine carries no fault
//    hooks (section 13), so the binding names a milestone only once the engine has done the external part of it:
//    - *acquired*: the engine is given the store;
//    - *checked*: it has read the genesis record, every commit through the head it read, and the tails, which
//      every check of section 9's steps 1 and 2 needs; a write with no such read is a write before checking;
//    - *opened*: phase 1's commit is durable;
//    - *rebuilt*: it has read the genesis record and every commit again, through the head phase 1 left, which
//      rebuilding its views from the store as phase 1 left it needs (phase 2);
//    - *open*: `openEngine` has given its life, and that life's loop has gone idle, not stopped, with phase 3's
//      owed starts durable.
//    The checks themselves are read-only steps inside the engine. What can be seen of them from outside is that
//    reading, so that is what this binding observes, and what its controls break.
//
// 4. **The physical prefix at each acquisition, durable write and end.** Reconcile the backing bytes against
//    the initial acquisition and every append, including present kills and the restart that follows them.
//
// The sweep: every boundary of the first opening killed (in the store, both outcomes), then every boundary of the
// opening after it, each run observed by (2) and (3). M1.18og's two-opening count belongs to its one scenario (the
// first opening killed at *open*), which runs unchanged.
//
// **Ruling #27 (M1.18j).** The glance timer fixture's glance, admitted and waiting when the engine died, is due when
// the harness's engine opens; that opening settles it, the settlement and its receipt in one commit, and the engine's
// request desk (`RequestDesk`), seeded by the opening, answers M1.18og's resend over the harness's transport with the
// reply rendered from that receipt. The fixture runs the oracle's "ruling #27" kills (at the settlement's write) and
// the whole sweep above; the raw observer checks the settlement, the receipt and every reply field by field. The
// oracle's negative controls are the engine mutated at its store port: its settlement split, its refers wrong.
//
// **The glance's finding (M1.18k).** The finding fixture's glance waits on an occasion whose first run is running when
// the engine dies (its waiting step the occasion's source). The harness's engine interrupts it, starts the run again
// and sends its request; the preparer submits, and the engine's request desk accepts the submission (its operation a
// stand-in for M3's, as the glance's is for M2's), writing the prepared batch, the run ended committed and the occasion
// closed, in which commit the engine settles the glance found with its receipt. The raw observer checks that commit's
// records as a multiset, each at its own position (Part 8 fixes no order among them; M1.18oh-r0-F1), the submission's
// arrival before it, both replies, and the run's request. Its write comes after phase 3 opens, so its kills, each then
// with every boundary of the opening after it, are a test of their own.
//
// Left to M3: the long `next` (F4) and P8-L12's admissions (F1, F7), which need a `next`'s stages, and the actual
// operations (a submission's acceptance, a glance's reply).
import { deepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { canonical } from '../oracles/written-ack-vectors.ts';
import { boundaries, continuation, coverageTable, faultsAt, reached } from '../oracles/m1-crash-matrix.ts';
import { EngineFault } from '../../src/core/writer.ts';
import { test } from 'node:test';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { openEngine, type EngineOpening, type Life } from '../../src/core/engine-opening.ts';
import type { Raised } from '../../src/core/notices.ts';
import type { Item } from '../../src/core/order.ts';
import { buildRelease, type Bundle } from '../../src/core/opening.ts';
import { WriteFailed, type Head, type Store, type StoredCommit, type TailReport } from '../../src/core/ports/store.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { requestDigest, type RecordDraft } from '../../src/core/ledger.ts';
import { RequestDesk, type OperationHandler } from '../../src/core/requests.ts';
import type { Run } from '../../src/core/ports/supervisor.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { Harness, type Fault, type Observed, type Party, type Ports, type Schedule } from '../support/harness.ts';
import { InvariantFailure } from '../oracles/book-invariants.ts';
import { checkOpening as checkOpeningPhases, checkOpeningPrefix, type OpeningObservation } from '../oracles/durability-invariants.ts';
import { commitRow } from '../../src/core/row.ts';
import { checkOpening, glanceToken, isGlance, kills, occasion, openingBoundaries, prefix, receipt, submission, type Fixture, type OpeningOutcome } from '../oracles/opening-recovery-vectors.ts';
import { submissionToken } from '../support/harness-parties.ts';
import type { DurablePoint } from '../support/invariant-history.ts';
import { checkAppendOnlyHistory, durablePrefixObserver, type DurablePrefixContract } from '../oracles/m1-boundary-invariants.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const RELEASE = 'ab'.repeat(32);
const DAY = { day: '1495-09-16' };
const GENESIS = canonicalJson({ campaign: 'opening-test' });
const PASS = canonicalJson(['pass', 'summer']);
/** Section 7: a run's deadline is five minutes after its start. */
const RUN_MINUTES = 5;
const knowledge = { characterOf: () => undefined, readerOf: () => ({ role: 'narrator' }) as const, readOptions: () => ({}) };
const bundle: Bundle = { current: RELEASE, release: ((r) => (id: string) => (id === RELEASE ? r : undefined))(buildRelease(schemas, knowledge)) };

const shown = (text: string): EntryDraft => ({ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text } });
/** The finding's entry, as its writer is given it. */
const shownEntry = canonicalJson(shown('finding') as unknown as Json);

function options(store: Store, clock: EngineOpening<Item>['clock'], wakeUps: EngineOpening<Item>['wakeUps'], more: Partial<EngineOpening<Item>> = {}): EngineOpening<Item> {
  return {
    store, schemas, secrets: conformanceSecrets(), clock, wakeUps, bundle,
    owed: { changesViews: () => false }, campaign: 'opening-test', written: () => '2026-12-08T07:00:00Z',
    correction: () => { throw new RangeError('no release correction is owed here'); },
    // The pass is owed by the fixture's one entry, its cutoff (the triggers are M3's).
    source: () => 1,
    damaged: { generation: 1, report: (n) => `opening-test-log-1@${n}`, send: (n) => { throw new Error(`a whole store reported damaged: ${JSON.stringify(n)}`); } },
    ...more,
  };
}

/** The fixture's book before the fault, written by the engine itself outside the harness: its prefix, in real records. */
async function seed(f: Fixture): Promise<MemoryStore> {
  const store = new MemoryStore(GENESIS);
  // The finding fixture's glance is not yet due when the harness's engine opens: its finding settles it.
  const clock = new FakeClock(Date.parse(f === 'glance-finding' ? '2026-12-08T06:59:30Z' : '2026-12-08T06:00:00Z'));
  const wakeUps = { arm: (at: number) => clock.arm(at), disarm: () => clock.disarm(), onWake: () => {} };
  const life = await openEngine(options(store, clock, wakeUps));
  if (f === 'pass') {
    await life.write({ entries: [shown('owed-pass')] });
    // The pass falls due on that entry and its first run starts: running when the engine dies (the fixture's fault).
    life.occasions.owe(PASS, 'the pass', 1);
    await life.write({ records: life.occasions.starting(PASS, 1, life.opened.life, clock.now())! });
  }
  if (isGlance(f)) {
    // Ruling #27's glance, admitted and waiting on its own step when the engine dies. In the timer fixture its wait's
    // deadline (WAIT_MS) is long past when the harness's engine opens an hour later, so that opening settles it by
    // its timer. In the finding fixture it waits on the occasion whose finding settles it (M1.18oh): its step is that
    // occasion's source (cutoff 1), and the occasion's first run is running when the engine dies.
    const admission: RecordDraft = { kind: 'admission', token: glanceToken, sender: NARRATOR, generation: 1, operation: GLANCE_OPERATION, digest: requestDigest(GLANCE_OPERATION, {}), request: {} };
    await life.write({ entries: [shown('waiting-step')], request: glanceToken, records: [admission], wait: { token: glanceToken, occasion: f === 'glance-finding' ? FINDING : GLANCE_OCCASION } });
    if (f === 'glance-finding') {
      life.occasions.owe(FINDING, 'the pass', 1);
      await life.write({ records: life.occasions.starting(FINDING, 1, life.opened.life, clock.now())! });
    }
  }
  await life.loop.whenIdle();
  life.loop.halt(new Error('the seed is written'));
  return store;
}

/** The glance's sender, as M1.18og's resend names it, and its operation: Part 8's for a glance (the oracle's toy names it `glance`). */
const NARRATOR: Sender = { party: 'narrator', campaign: 'opening-test' };
const GLANCE_OPERATION = 'call';
/** What the timer fixture's glance waits on: an occasion that finds nothing here, so its timer settles it. */
const GLANCE_OCCASION = 'exam-1';
/** The finding fixture's occasion, keyed as M1.18og names it, so its runs' submission tokens are the oracle's own. */
const FINDING = occasion('glance-finding');
/** The preparer, as the harness authenticates it. */
const PREPARER: Sender = { party: 'preparer', campaign: 'opening-test' };
/** A submission token of the finding fixture's runs, in any life the sweeps reach. */
const isFindingSubmission = (token: unknown): boolean => Array.from({ length: 9 }, (_, l) => submission('glance-finding', l + 1)).includes(String(token));

/** Each entry's label, by its seq: a receipt's batches and refers, and a wait's step, name entries by their seq. */
const entryLabels = new Map<number, string>();
const entryLabel = (seq: unknown): string => entryLabels.get(Number(seq)) ?? `unknown entry ${String(seq)}`;

/** Each run's cutoff, from its start: an *interrupted* names the run, and the oracle's label carries its cutoff. */
const cutoffs = new Map<string, number>();

/** The oracle's label of one of the engine's records, or a refusal: no record kind unmapped may pass. */
function label(f: Fixture, record: Record<string, unknown>): string {
  const run = record['run'] as Run | undefined;
  const id = (r: Run, cutoff: number): string => {
    if (r.key !== PASS && !(f === 'glance-finding' && r.key === FINDING)) throw new Error(`a run of an occasion the fixture doesn't have: ${r.key}`);
    return `${f}|${r.n}|${r.life}|${cutoff}`;
  };
  switch (record['kind']) {
    case 'opening': return `opening|${String(record['life'])}`;
    case 'run started': return `start|${id(run!, Number(record['as_of']))}`;
    case 'run ended': if (record['outcome'] === 'interrupted') return `interrupted|${id(run!, cutoffs.get(canonicalJson(run! as never)) ?? -1)}`;
  }
  // The finding fixture's finding: its run's accepted submission, the run's end and the occasion's close.
  if (f === 'glance-finding') switch (record['kind']) {
    case 'admission': if (record['operation'] === 'submission' && isFindingSubmission(record['token'])) return `admit|${String(record['token'])}`; break;
    case 'run ended': if (record['outcome'] === 'committed') return `committed|${id(run!, cutoffs.get(canonicalJson(run! as never)) ?? -1)}`; break;
    case 'occasion closed': if (record['occasion'] === FINDING && record['outcome'] === 'committed') return `close|${f}`; break;
    case 'receipt': if (isFindingSubmission(record['token'])) return receipt(String(record['token']), String(record['answer']), ((record['batches'] ?? []) as number[]).map(entryLabel).join(), ((record['refers'] ?? []) as number[]).map(entryLabel).join()); break;
  }
  // Ruling #27's records, in the glance fixtures only, and only for their glance.
  if (isGlance(f) && record['token'] === glanceToken) switch (record['kind']) {
    case 'admission': return `admit|${glanceToken}`;
    case 'wait opened': return `wait|${glanceToken}|${entryLabel(record['step'])}`;
    case 'wait settled': return `settled|${glanceToken}|${String(record['settled'])}`;
    case 'receipt': return receipt(glanceToken, String(record['answer']), ((record['batches'] ?? []) as number[]).map(entryLabel).join(), ((record['refers'] ?? []) as number[]).map(entryLabel).join());
  }
  throw new Error(`an engine record the oracle's labels don't map: ${canonicalJson(record as never)}`);
}

function project(f: Fixture, c: StoredCommit): StoredCommit {
  const records = c.records.map((r) => JSON.parse(r.text) as Record<string, unknown>);
  for (const r of records) if (r['kind'] === 'run started') cutoffs.set(canonicalJson(r['run'] as never), Number(r['as_of']));
  const entries = c.entries.map((e) => ({ ...e, text: JSON.stringify(String((JSON.parse(e.text) as { payload: { text: string } }).payload.text)) }));
  for (const e of entries) entryLabels.set(e.seq, JSON.parse(e.text) as string);
  return {
    ...c,
    entries,
    records: records.map((r) => ({ text: JSON.stringify(label(f, r)) })),
  };
}
const projectEvent = (f: Fixture, e: Observed): Observed =>
  e.kind === 'commit' ? { ...e, commit: project(f, e.commit) }
  : e.kind === 'run' ? { ...e, run: { ...e.run, key: e.run.key === PASS || (f === 'glance-finding' && e.run.key === FINDING) ? occasion(f) : `unmapped ${e.run.key}` } }
  : (e.kind === 'delivery' || e.kind === 'lost') && typeof e.body === 'object' && e.body.kind === 'reply' ? { ...e, body: { kind: 'reply', body: projectReply(e.body.body) } }
  : e;
/** The glance's reply as `render` gives it, its steps by seq, onto the oracle's labels (`replyBody`). */
function projectReply(body: string): string {
  const r = JSON.parse(body) as { answer: string; batches: number[]; refers: number[] };
  return JSON.stringify({ answer: r.answer, batches: r.batches.map(entryLabel), refers: r.refers.map(entryLabel) });
}

/**
 * The glance's operation on the engine's request desk. Its reply is Part 2's (M2 and M3); this one renders the receipt's
 * answer and its batches and refers, by seq. Nothing serves it afresh: the fixture admitted it before the fault.
 */
const glanceOperation: OperationHandler = {
  serve: () => Promise.reject(new Error('the glance was admitted before the fault: nothing serves it afresh')),
  render: (r) => canonicalJson({ answer: r.answer, batches: [...(r.batches ?? [])], refers: [...(r.refers ?? [])] }),
};

/**
 * The finding's submission on the engine's request desk. Accepting a preparer's packet is M3's (Part 6); this stands
 * in for it as the glance's operation does: it writes the prepared batch with its run's acceptance (the run ended
 * committed and the occasion closed, `Occasions.onAccepted`), through the request's own context, which puts the
 * admission and the receipt on it. The engine settles the waits on the occasion in that commit (ruling #27).
 */
const submissionOperation = (life: () => Life<Item>): OperationHandler => ({
  parties: ['preparer'],
  serve: async (context) => {
    const { from } = context.request.payload as unknown as { from: { run: Run } };
    const l = life();
    await context.write({ entries: [shown('finding')], records: l.occasions.onAccepted(from.run, l.writer.head.chain.seq + 1), settle: { answer: 'wrote' }, written: '2026-12-08T07:00:00Z' });
  },
  render: (r) => canonicalJson({ answer: r.answer, batches: [...(r.batches ?? [])], refers: [...(r.refers ?? [])] }),
});

/**
 * The finding fixture's preparer: the conformance preparer's moves (Part 8, section 7), once its run's request reaches
 * it, but its submission names its run and ordinal (`from`), which the ledger reads a submission's run from. The
 * harness's own preparer sends its script's payload as it stands, which can't name the run of each life.
 */
function findingPreparer(sender: Sender): Party {
  return {
    party: 'preparer', sender,
    start: (desk) => {
      const run = desk.run!;
      let sent = false;
      return {
        receive: async (_message, body) => {
          if (sent || canonicalJson((JSON.parse(body) as { run: Json }).run) !== canonicalJson(run as unknown as Json)) return;
          sent = true;
          await desk.reached('request received');
          await desk.wait(20);
          const payload = canonicalJson({ from: { run, ordinal: 1 }, items: [{ opaque: true }] } as unknown as Json);
          await desk.send({ kind: 'request', sender, generation: run.generation, token: submissionToken(run, 1), operation: 'submission', payload }, 'submission sent');
        },
      };
    },
  };
}

/** Mutations of the engine at its store port, for the negative controls: what it hands in, changed before the store. */
type Mutant = 'split-settlement' | 'wrong-refers';
class Mutated implements Store {
  readonly #store: Store;
  readonly #mutant: Mutant;
  constructor(store: Store, mutant: Mutant) { this.#store = store; this.#mutant = mutant; }
  genesis(): Promise<string> { return this.#store.genesis(); }
  head(): Promise<Head> { return this.#store.head(); }
  commits(from: number, to: number): Promise<StoredCommit[]> { return this.#store.commits(from, to); }
  tails(): Promise<TailReport[]> { return this.#store.tails(); }
  async commit(plan: Parameters<Store['commit']>[0]): Promise<Head> {
    const kinds = plan.records.map((r) => (JSON.parse(r.text) as { kind: string }).kind);
    const at = kinds.indexOf('receipt');
    if (at < 0 || !kinds.includes('wait settled')) return this.#store.commit(plan);
    if (this.#mutant === 'wrong-refers') {
      const r = JSON.parse(plan.records[at]!.text) as Record<string, unknown>;
      const records = plan.records.map((x, i) => (i === at ? { text: canonicalJson({ ...r, refers: [Number((r['refers'] as number[])[0]) + 1] } as Json) } : x));
      return this.#store.commit({ ...plan, records });
    }
    // The receipt split into a commit of its own; the engine is told of the first, as if it had written two.
    const first = await this.#store.commit({ ...plan, records: plan.records.filter((_, i) => i !== at) });
    await this.#store.commit({ ...plan, commit: plan.commit + 1, entries: [], records: [plan.records[at]!] });
    return first;
  }
}

/** Never settles: a killed engine's call is never answered (the harness's rule). */
const never = <T>(): Promise<T> => new Promise<T>(() => {});

/** The store port as the engine sees it: the opening's milestones, named once the engine has done their external part. */
class Milestones implements Store {
  readonly #store: Store;
  readonly #at: (moment: string) => boolean;
  #head = -1;
  #genesis = false;
  #through = 0;
  #tails = false;
  #commits = 0;
  #opened = false;
  #checked = false;
  #rebuilt = false;
  constructor(store: Store, at: (moment: string) => boolean) { this.#store = store; this.#at = at; }
  get rebuilt(): boolean { return this.#rebuilt; }
  /** After each read: has the engine now read what this phase's milestone needs? A kill there is never answered. */
  #after<T>(value: T): Promise<T> {
    const whole = this.#genesis && this.#head >= 0 && this.#through >= this.#head;
    if (!this.#opened && !this.#checked && whole && this.#tails) {
      this.#checked = true;
      if (!this.#at('checked')) return never();
    }
    if (this.#opened && !this.#rebuilt && whole) {
      this.#rebuilt = true;
      if (!this.#at('rebuilt')) return never();
    }
    return Promise.resolve(value);
  }
  async genesis(): Promise<string> { const g = await this.#store.genesis(); this.#genesis = true; return this.#after(g); }
  async head(): Promise<Head> { const h = await this.#store.head(); this.#head = h.commit; return h; }
  async commits(from: number, to: number): Promise<StoredCommit[]> {
    const c = await this.#store.commits(from, to);
    if (from <= this.#through + 1) this.#through = Math.max(this.#through, to);
    return this.#after(c);
  }
  async tails(): Promise<TailReport[]> { const t = await this.#store.tails(); this.#tails = true; return this.#after(t); }
  async commit(plan: Parameters<Store['commit']>[0]): Promise<Head> {
    const n = ++this.#commits;
    const head = await this.#store.commit(plan);
    if (n === 1) {
      // Phase 1's commit is durable: what the engine reads from here is its rebuild.
      this.#opened = true;
      this.#genesis = false;
      this.#through = 0;
      this.#head = head.commit;
      if (!this.#at('opened')) return never();
    }
    return head;
  }
}

interface Outcome extends OpeningOutcome {
  /** A deliberately mutated, fault-free negative observation may retain the rejected output. */
  readonly hookFailure?: InvariantFailure;
  /** What the harness saw, unprojected. */
  readonly raw: { readonly events: readonly Observed[]; readonly store: readonly StoredCommit[] };
  readonly seeded: readonly StoredCommit[];
  readonly physical: readonly DurablePoint[];
  readonly phaseChanges: readonly { engine: number; phase: 2 | 3; events: number }[];
  /** Every ledger-raised notice any life sent. */
  readonly notices: readonly Raised[];
}

/** One of M1.18og's fixtures, the engine opened on it under the harness with these faults, each life to phase 3. */
async function observeOpeningRun(f: Fixture, faults: readonly Fault[], mutant?: Mutant,
    backingStore: (seeded: Store) => Store = seeded => seeded): Promise<Outcome> {
  const store = await seed(f);
  cutoffs.clear();
  entryLabels.clear();
  const seeded = await store.commits(1, (await store.head()).commit);
  const labels = seeded.map((c) => project(f, c));
  deepStrictEqual(labels.map((c) => ({ entries: c.entries.map((e) => JSON.parse(e.text) as string), records: c.records.map((r) => JSON.parse(r.text) as string) })), prefix(f), 'the seed is the fixture\'s prefix');
  // M1.18og's resend of the glance, at its time: the same request the fixture admitted (its operation Part 8's).
  const inputs: Schedule['inputs'] = isGlance(f) ? [{ at: 1001, kind: 'arrival', arrival: { kind: 'request', sender: NARRATOR, generation: 1, token: glanceToken, operation: GLANCE_OPERATION, payload: '{}' } }] : [];
  const schedule: Schedule = { start: Date.parse('2026-12-08T07:00:00Z'), until: 2000, latency: Array.from({ length: 100 }, () => 1), ties: ['store', 'time', 'input'], seed: '1', inputs, faults };
  const notices: Raised[] = [];
  const physical: DurablePoint[] = [];
  const phaseChanges: Outcome['phaseChanges'][number][] = [];
  let engineCount = 0;
  let harness!: Harness;
  const engine = async (ports: Ports): Promise<void> => {
    const engineNumber = ++engineCount;
    // These milestones belong to the test shim, not to the engine's
    // fenced ports. A dead life can still settle a local promise (e.g.
    // when a preparer request is killed at its send); do not manufacture
    // an opening boundary from that continuation, or from a stale life.
    const at = (moment: string): boolean => harness.alive && engineNumber === engineCount &&
      harness.boundary({ class: 'opening', moment }) === 'go';
    if (!at('acquired')) return never();
    const milestones = new Milestones(mutant === undefined ? ports.store : new Mutated(ports.store, mutant), at);
    // The engine's request desk, seeded by the opening and shown each commit it writes: a receipt a wait's settlement
    // writes answers its request (ruling #27). It writes through the life, which a fresh request would need.
    let life: Life<Item> | undefined;
    const desk = new RequestDesk({ writer: { write: ({ written: _written, ...order }) => life!.request(order) }, generation: () => 1, operations: new Map([[GLANCE_OPERATION, glanceOperation], ['submission', submissionOperation(() => life!)]]) });
    life = await openEngine(options(milestones, ports.clock, ports.clock, {
      // A run's start durable: its process launched, and in the finding fixture its request sent (section 7).
      onRunStarted: (run) => {
        ports.supervisor.start(run);
        if (f === 'glance-finding') ports.transport.send(PREPARER, canonicalJson({ run } as unknown as Json));
      },
      onPhase: phase => phaseChanges.push({ engine: engineNumber, phase, events: harness.events.length }),
      sendNotice: (r) => void notices.push(r),
      requests: desk,
    }));
    ports.supervisor.onReport((r) => life.report(r));
    // The desk on the harness's transport, once the opening is done (what arrives before waits for it, P8-L12): a
    // request or a status question to the desk. A catch-up is section 10's (M1.19, M2).
    ports.transport.serve({
      arrive: (a): Promise<Answer> => (a.kind === 'request' ? desk.request(a) : a.kind === 'status' ? desk.status(a) : Promise.resolve({ kind: 'status', status: 'engine-fault' })),
      connected: () => {},
    });
    await life.loop.whenIdle();
    if (life.loop.stopped) throw new Error(`the life stopped in phase 3: ${String(life.loop.stopReason)}`);
    if (!milestones.rebuilt) return; // never rebuilt: it never reaches *open*, which the checks refuse
    if (!at('open')) return never();
  };
  harness = new Harness({ schedule, store: backingStore(store), engine,
    ...(f === 'glance-finding' ? { parties: { preparer: findingPreparer(PREPARER) } } : {}),
    durableAudit: point => {
      physical.push(point);
      checkAppendOnlyHistory(harness.events, physical);
    },
  });
  let hookFailure: InvariantFailure | undefined;
  try { await harness.run(); }
  catch (error) {
    // Retain rejected output only for the existing explicit mutation controls,
    // never for an ordinary run or a run that needs to continue after restart.
    if (mutant === undefined || faults.length !== 0 || !(error instanceof InvariantFailure)) throw error;
    hookFailure = error;
  }
  const h = await store.head();
  const all = await store.commits(1, h.commit);
  const result: Outcome = {
    events: harness.events.map((e) => projectEvent(f, e)),
    store: all.map((c) => project(f, c)),
    recorded: harness.recorded, alive: harness.alive, devices: harness.devices,
    raw: { events: harness.events, store: all }, seeded, physical, phaseChanges, notices,
    ...(hookFailure === undefined ? {} : { hookFailure }),
  };
  return result;
}

/** The conformance entry point is fail-closed. Only explicitly named
 * negative-observation tests call observeOpeningRun directly, to examine
 * the independently rejected output of their deliberately broken store. */
async function engineUnderTest(f: Fixture, faults: readonly Fault[], mutant?: Mutant,
    backingStore: (seeded: Store) => Store = seeded => seeded): Promise<Outcome> {
  const result = await observeOpeningRun(f, faults, mutant, backingStore);
  if (result.hookFailure !== undefined) throw result.hookFailure;
  const plan = checkActualOpeningPrefixes(f, result, faults);
  const rawAudit = durablePrefixObserver(plan);
  for (const point of result.physical) await rawAudit(point);
  const problems = recoveryProblems(f, result);
  if (problems.length > 0) throw new InvariantFailure('P8-I2', 'actual recovery raw contract: ' + problems.join('; '));
  return result;
}

const parse = (c: StoredCommit): Record<string, unknown>[] => c.records.map((r) => JSON.parse(r.text) as Record<string, unknown>);
const same = (a: unknown, b: unknown): boolean => canonicalJson(a as Json) === canonicalJson(b as Json);

/**
 * What Part 8 requires of the durable records and the opening's trace, for any number of openings (sections 7 and 9,
 * I2): the expectations are built here from the fixture, the faults scheduled and the harness's own trace. Every
 * problem is named.
 *
 * - **The census.** The harness records a commit event for every write that becomes durable, including those a kill
 *   leaves present (it finishes them for the dead engine). So the commit events, in order, must be exactly the store's
 *   commits after the seeded prefix, numbered on without a gap, and each is attributed to the engine that handed it in.
 * - **Each commit's hand-in.** An engine's writes finish in the order it handed them in, so its k-th commit event is
 *   its k-th `before call`: a run start's deadline is five minutes after that hand-in, its own.
 * - **Each life's work is its own engine's.** A run start is written by the engine that wrote its life's opening. The
 *   last engine, which reached *open*, wrote the last opening; in the pass, the last start too, in that life.
 * - **Launches.** A start whose report reached a living engine is launched once, by that engine, after the start is
 *   durable, as exactly that run. A start whose report was lost to a kill (or never came) is not launched. No other
 *   launch, and no stop.
 */
function recoveryProblems(f: Fixture, o: Outcome): string[] {
  const problems: string[] = [];
  const { events, store } = o.raw;
  const killed = new Set((JSON.parse(o.recorded) as Schedule).faults.map((x) => x.boundary.ordinal));
  if (!o.alive) problems.push('the last engine is not alive');
  if (store.length < o.seeded.length || !same(store.slice(0, o.seeded.length), o.seeded)) problems.push('the seeded prefix changed');
  store.forEach((c, i) => { if (c.commit !== i + 1) problems.push(`commit ${i + 1} is numbered ${c.commit}`); });
  if (o.notices.length > 0) problems.push(`${o.notices.length} ledger-raised notices sent`);
  const observed = events.flatMap((e) => (e.kind === 'commit' ? [e] : []));
  if (!same(observed.map((e) => e.commit), store.slice(o.seeded.length))) problems.push(`the commit events (${observed.map((e) => e.commit.commit).join()}) are not the store's commits after the prefix`);
  const engines = [...new Set(events.map((e) => e.engine))];
  const last = engines.at(-1);
  // Each commit event's own hand-in and report.
  const handIn = new Map<number, number>();
  const reported = new Map<number, boolean>();
  for (const id of engines) {
    const es = events.filter((e) => e.engine === id);
    const calls = es.filter((e) => e.kind === 'boundary' && e.boundary.class === 'store' && e.boundary.moment === 'before call');
    const mine = es.filter((e) => e.kind === 'commit');
    mine.forEach((e, k) => {
      if (e.kind !== 'commit') return;
      if (calls[k] !== undefined) handIn.set(e.commit.commit, calls[k]!.at);
      const after = es.slice(es.indexOf(e) + 1).find((x) => x.kind === 'boundary' && x.boundary.class === 'store' && x.boundary.moment === 'reported');
      const next = mine[k + 1];
      const own = after !== undefined && (next === undefined || es.indexOf(after) < es.indexOf(next));
      reported.set(e.commit.commit, own && after!.kind === 'boundary' && !killed.has(after!.boundary.ordinal));
    });
  }
  const engineOf = new Map(observed.map((e) => [e.commit.commit, e.engine]));
  const at = o.seeded.flatMap((c) => c.entries).at(-1)?.seq ?? 0;
  let book = at;
  let life = 1;
  let lifeEngine: number | undefined;
  let lastOpeningEngine: number | undefined;
  let lastStartEngine: number | undefined;
  // The occasion whose run the fixture has running: the pass's, or the finding fixture's (M1.18oh).
  const key = f === 'glance-finding' ? FINDING : PASS;
  let active: Run | undefined = f === 'pass' || f === 'glance-finding' ? { generation: 1, key, life: 1, n: 1 } : undefined;
  /** The finding fixture's occasion, closed by its finding: no run starts after it. */
  let closed = false;
  /** Each request's reply, from its receipt: its party, its body, and the commit event it follows. */
  const answers = new Map<string, { readonly to: Sender; readonly body: string; readonly commit: number }>();
  const launches: { readonly run: Run; readonly engine: number; readonly after: number }[] = [];
  // Ruling #27: the glance's one settlement, by its timer, with its receipt in the same commit.
  let settlement: { readonly commit: number; readonly engine: number | undefined; readonly life: number } | undefined;
  for (const c of store.slice(o.seeded.length)) {
    const records = parse(c);
    const engine = engineOf.get(c.commit);
    // The book's last entry when this commit is durable: its own batch's last, or the book's before it.
    const head = c.entries.at(-1)?.seq ?? book;
    book = head;
    if (f === 'glance-finding' && records.some((r) => r['kind'] === 'occasion closed')) {
      // The finding: the running run's accepted submission (its admission and receipt), the run ended committed and
      // the occasion closed, its prepared batch, and the glance settled found with its receipt, all in one commit
      // (Part 8, sections 5 and 7; ruling #27). Part 8 fixes their membership and each record's position, not an
      // order among them (M1.18oh-r0-F1): compared as a multiset, each position its own place in the commit.
      const finding = c.entries[0]?.seq ?? -1;
      const run: Run = active ?? { generation: 1, key, life, n: 1 };
      const token = submissionToken(run, 1);
      const request = { from: { run, ordinal: 1 }, items: [{ opaque: true }] };
      const want = [
        { kind: 'admission', token, sender: PREPARER, generation: 1, operation: 'submission', digest: requestDigest('submission', request as never), request },
        { kind: 'run ended', run, outcome: 'committed', batch: finding },
        { kind: 'occasion closed', occasion: key, occasion_kind: 'the pass', outcome: 'committed', batch: finding },
        { kind: 'wait settled', token: glanceToken, settled: 'found', finding },
        { kind: 'receipt', token: glanceToken, generation: 1, as_of: finding, answer: 'found', batches: [at], refers: [finding] },
        { kind: 'receipt', token, generation: 1, as_of: finding, answer: 'wrote', batches: [finding] },
      ];
      const bare = records.map(({ position: _position, ...r }) => canonicalJson(r as Json)).sort();
      if (!same(bare, want.map((r) => canonicalJson(r as unknown as Json)).sort())) problems.push(`commit ${c.commit}: ${canonicalJson(records as Json)} is not the finding ${canonicalJson(want as unknown as Json)}`);
      records.forEach((r, n) => { if (!same(r['position'], { commit: c.commit, at: finding, n })) problems.push(`commit ${c.commit}: record ${n} at ${canonicalJson(r['position'] as Json)}`); });
      const entries = c.entries.map((e) => { const { prev: _prev, written: _written, ...rest } = JSON.parse(e.text) as Record<string, unknown>; return rest; });
      if (!same(entries, [{ ...(JSON.parse(shownEntry) as object), seq: at + 1, batch: at + 1, request: token }])) problems.push(`commit ${c.commit}: the finding's batch is ${canonicalJson(entries as Json)}`);
      if (active === undefined || active.life !== life) problems.push(`commit ${c.commit}: a finding with no run of life ${life} running`);
      if (settlement !== undefined) problems.push(`commit ${c.commit}: a second finding (the first at commit ${settlement.commit})`);
      if (engine === undefined || engine !== lifeEngine) problems.push(`commit ${c.commit}: the finding of life ${life} by engine ${String(engine)}, not ${String(lifeEngine)}, which opened it`);
      const arrived = events.findIndex((e) => e.kind === 'arrival' && e.arrival.kind === 'request' && e.arrival.token === token && same(e.arrival.sender, PREPARER) && e.engine === engine);
      if (arrived < 0 || arrived > events.findIndex((e) => e.kind === 'commit' && e.commit.commit === c.commit)) problems.push(`commit ${c.commit}: no submission ${token} arrived first`);
      answers.set(glanceToken, { to: NARRATOR, body: canonicalJson({ answer: 'found', batches: [at], refers: [finding] }), commit: c.commit });
      answers.set(token, { to: PREPARER, body: canonicalJson({ answer: 'wrote', batches: [finding], refers: [] }), commit: c.commit });
      settlement = { commit: c.commit, engine, life };
      active = undefined;
      closed = true;
      continue;
    }
    if (f === 'glance-timer' && records.some((r) => r['token'] === glanceToken)) {
      // By its timer: no entries; the receipt's batch and refers its waiting step, as of the book's last entry.
      const position = (n: number) => ({ commit: c.commit, at: head, n });
      const want = [
        { kind: 'wait settled', token: glanceToken, settled: 'waiting', position: position(0) },
        { kind: 'receipt', token: glanceToken, generation: 1, as_of: at, answer: 'waiting', batches: [at], refers: [at], position: position(1) },
      ];
      if (c.entries.length > 0) problems.push(`commit ${c.commit}: the settlement writes entries`);
      if (!same(records, want)) problems.push(`commit ${c.commit}: ${canonicalJson(records as Json)} is not the settlement ${canonicalJson(want as unknown as Json)}`);
      if (settlement !== undefined) problems.push(`commit ${c.commit}: a second settlement of the glance (the first at commit ${settlement.commit})`);
      if (engine === undefined || engine !== lifeEngine) problems.push(`commit ${c.commit}: the settlement of life ${life} by engine ${String(engine)}, not ${String(lifeEngine)}, which opened it`);
      settlement = { commit: c.commit, engine, life };
      answers.set(glanceToken, { to: NARRATOR, body: canonicalJson({ answer: 'waiting', batches: [at], refers: [at] }), commit: c.commit });
      continue;
    }
    if (c.entries.length > 0) problems.push(`commit ${c.commit} writes entries`);
    if (records.some((r) => r['kind'] === 'opening')) {
      life++;
      const want: Record<string, unknown>[] = [{ kind: 'opening', generation: 1, life, release: RELEASE, position: { commit: c.commit, at: head, n: 0 } }];
      if (active !== undefined) want.push({ kind: 'run ended', run: active, outcome: 'interrupted', position: { commit: c.commit, at: head, n: 1 } });
      if (!same(records, want)) problems.push(`commit ${c.commit}: ${canonicalJson(records as Json)} is not ${canonicalJson(want as unknown as Json)}`);
      if (engine !== undefined && engine === lifeEngine) problems.push(`commit ${c.commit}: engine ${engine} opened twice`);
      active = undefined;
      lifeEngine = engine;
      lastOpeningEngine = engine;
      continue;
    }
    if (records.length === 1 && records[0]!['kind'] === 'run started' && (f === 'pass' || (f === 'glance-finding' && !closed)) && active === undefined) {
      const run: Run = { generation: 1, key, life, n: 1 };
      const handed = handIn.get(c.commit);
      const deadline = handed === undefined ? 'no hand-in' : new Date(handed + RUN_MINUTES * 60_000).toISOString();
      const want = [{ kind: 'run started', run, occasion_kind: 'the pass', as_of: 1, deadline, position: { commit: c.commit, at: head, n: 0 } }];
      if (!same(records, want)) problems.push(`commit ${c.commit}: ${canonicalJson(records as Json)} is not ${canonicalJson(want as unknown as Json)}`);
      if (engine === undefined || engine !== lifeEngine) problems.push(`commit ${c.commit}: a start of life ${life} by engine ${String(engine)}, not ${String(lifeEngine)}, which opened it`);
      if (reported.get(c.commit) === true && engine !== undefined) launches.push({ run, engine, after: observed.findIndex((e) => e.commit.commit === c.commit) });
      active = run;
      lastStartEngine = engine;
      continue;
    }
    problems.push(`commit ${c.commit}: unexpected ${canonicalJson(records as Json)}`);
  }
  if (life === 1) problems.push('no opening is durable');
  if (lastOpeningEngine !== last) problems.push(`the last engine (${String(last)}) did not write the last opening (engine ${String(lastOpeningEngine)})`);
  if (f === 'pass' && (active === undefined || active.life !== life || lastStartEngine !== last)) problems.push(`the pass is not running in the last life (${life}), started by the last engine`);
  // No run in another book needs its own check: only the pass's start sets `active`, and a start in any other book is
  // refused above as unexpected (M1.18j-r0-F1).
  if (f === 'glance-finding' && (!closed || active !== undefined)) problems.push('the finding\'s occasion is not closed, its run ended');
  // Every reply the transport carried is the one its request's receipt gives, to its sender, after the receipt is
  // durable; M1.18og's resend of the glance answered at least once. Nothing else is sent but a run's request to the
  // preparer, in the finding fixture, for a run whose start is durable (section 7).
  const sent = events.flatMap((e) => (e.kind === 'delivery' || e.kind === 'lost' ? [e] : []));
  const replies = sent.filter((e) => typeof e.body === 'object' && e.body.kind === 'reply');
  if (isGlance(f)) {
    if (settlement === undefined) problems.push('the glance is not settled');
    for (const e of replies) {
      const want = answers.get(e.token ?? '');
      if (want === undefined || !same(e.to, want.to) || typeof e.body !== 'object' || e.body.kind !== 'reply' || e.body.body !== want.body) problems.push(`an answer other than its receipt's reply: ${canonicalJson(e as unknown as Json)}`);
      const durable = events.findIndex((x) => x.kind === 'commit' && x.commit.commit === want?.commit);
      if (durable < 0 || events.indexOf(e) < durable) problems.push('a reply before the receipt is durable');
    }
    if (!replies.some((e) => e.kind === 'delivery' && e.token === glanceToken)) problems.push('the resend of the glance is not answered');
  } else if (replies.length > 0) problems.push(`${replies.length} answers sent in the ${f} book`);
  const startedRuns = new Set(store.flatMap((c) => parse(c).flatMap((r) => (r['kind'] === 'run started' ? [canonicalJson(r['run'] as Json)] : []))));
  for (const e of sent.filter((x) => !replies.includes(x))) {
    const run = f === 'glance-finding' && e.message === 'preparer request' && same(e.to, PREPARER) && typeof e.body === 'string' ? (JSON.parse(e.body) as { run?: Json }).run : undefined;
    if (run === undefined || !startedRuns.has(canonicalJson(run))) problems.push(`a message sent other than a started run's request: ${canonicalJson(e as unknown as Json)}`);
  }
  // Launches: exactly those owed, each after its start's commit event, by its engine.
  const runs = events.flatMap((e) => (e.kind === 'run' ? [e] : []));
  if (runs.some((e) => e.change !== 'start')) problems.push('a run stopped');
  const started = runs.filter((e) => e.change === 'start');
  if (!same(started.map((e) => [e.engine, e.run]), launches.map((l) => [l.engine, l.run]))) problems.push(`launches ${canonicalJson(started.map((e) => [e.engine, e.run]) as unknown as Json)} are not ${canonicalJson(launches.map((l) => [l.engine, l.run]) as unknown as Json)}`);
  for (const [i, l] of launches.entries()) {
    const launch = started[i];
    const commit = observed[l.after];
    if (launch !== undefined && commit !== undefined && events.indexOf(launch) < events.indexOf(commit)) problems.push(`run ${canonicalJson(l.run as unknown as Json)} launched before its start was durable`);
  }
  // The milestones, per engine: in order, none skipped; no write before *checked*; the first write the opening
  // commit; any other write after *rebuilt*; the last engine reaches *open*.
  for (const id of engines) {
    const es = events.filter((e) => e.engine === id);
    const ms = es.flatMap((e) => (e.kind === 'boundary' && e.boundary.class === 'opening' ? [e.boundary.moment] : []));
    if (!same(ms, ['acquired', 'checked', 'opened', 'rebuilt', 'open'].slice(0, ms.length))) problems.push(`engine ${id}: milestones ${ms.join()}`);
    let checked = false, rebuilt = false, first = true;
    for (const e of es) {
      if (e.kind === 'boundary' && e.boundary.moment === 'checked') checked = true;
      if (e.kind === 'boundary' && e.boundary.moment === 'rebuilt') rebuilt = true;
      if (e.kind === 'boundary' && e.boundary.class === 'store' && e.boundary.moment === 'before call') {
        if (!checked) problems.push(`engine ${id}: a write before checks completed`);
        else if (!first && !rebuilt) problems.push(`engine ${id}: work before rebuild`);
        first = false;
      }
    }
    if (id === last && ms.at(-1) !== 'open') problems.push(`engine ${id}, the last, did not reach open`);
  }
  return problems;
}

/** P8-L5's I2 scenario as M1.18og runs it: the first opening killed at its *open* boundary, then the next life. */
async function openedTwice(f: Fixture): Promise<{ readonly o: Outcome; readonly faults: readonly Fault[] }> {
  const first = await engineUnderTest(f, []);
  ok(first.alive, 'the first opening finished');
  deepStrictEqual(recoveryProblems(f, first), [], `${f}: one opening`);
  const end = openingBoundaries(first, 1).find((b) => b.class === 'opening' && b.moment === 'open');
  ok(end, 'the first opening reached open');
  const faults = kills(end);
  return { o: await engineUnderTest(f, faults), faults };
}

/** Join the actual opening milestones and phase transitions to the backing
 * store. The transition callback reads the event position without adding a
 * harness fault boundary or changing the recorded schedule. */
function observeOpening(o: Outcome, engine: number): OpeningObservation {
  const { events } = o.raw;
  const milestone = (moment: string) => {
    const index = events.findIndex(event => event.engine === engine && event.kind === 'boundary' &&
      event.boundary.class === 'opening' && event.boundary.moment === moment);
    if (index < 0) throw new InvariantFailure('P8-I2', 'missing opening milestone ' + moment);
    return index;
  };
  const acquire = milestone('acquired');
  const checked = milestone('checked');
  const opened = milestone('opened');
  const complete = milestone('open');
  const phases = o.phaseChanges.filter(mark => mark.engine === engine);
  if (!(acquire < checked && checked < opened && opened < complete) ||
      phases.length !== 2 || phases[0]?.phase !== 2 || phases[1]?.phase !== 3 ||
      phases[0].events <= opened || phases[1].events < phases[0].events || phases[1].events > complete) {
    throw new InvariantFailure('P8-I2', 'opening milestones are out of order');
  }
  if (events.slice(acquire + 1, checked).some(event => event.engine === engine &&
    event.kind === 'boundary' && event.boundary.class === 'store' && event.boundary.moment === 'before call')) {
    throw new InvariantFailure('P8-I2', 'phase 1 attempted a write before check');
  }
  const snapshot = (index: number): readonly StoredCommit[] => {
    const point = o.physical.findLast(point => point.engine === engine && point.events <= index);
    if (point === undefined) throw new InvariantFailure('P8-I2', 'missing physical opening snapshot');
    return point.commits;
  };
  return { before: snapshot(acquire), beforeCheck: snapshot(checked), phase1: snapshot(opened),
    phase2: snapshot(phases[1].events), attemptedBeforeCheck: [] };
}

function administrativeCommit(commit: number, life: number, at: number, interrupted?: Run): StoredCommit {
  const records = [{ text: canonicalJson({ kind: 'opening', generation: 1, life, release: RELEASE,
    position: { commit, at, n: 0 } }) }];
  if (interrupted !== undefined) records.push({ text: canonicalJson({ kind: 'run ended', run: { ...interrupted },
    outcome: 'interrupted', position: { commit, at, n: 1 } }) });
  return { commit, row: commitRow(commit, [], records), entries: [], records };
}


/** Independent per-life schedule for the four real recovery fixtures in
 * engineUnderTest. None has begun next/fight/turn work; a glance's ordinary
 * timer/finding and a pass's run are phase 3, never phase 2. The first
 * seven boundary identities are fixed by this fixture, not by the clean
 * execution. The selected kill determines the surviving prefix. */
const firstOpeningBoundaries = [
  ['opening', 'acquired'], ['opening', 'checked'], ['store', 'before call'],
  ['store', 'in the store'], ['store', 'reported'], ['opening', 'opened'], ['opening', 'rebuilt'],
] as const;
function checkActualOpeningPrefixes(f: Fixture, o: Outcome, faults: readonly Fault[]): readonly DurablePrefixContract[] {
  const demand = (ok: unknown, why: string): void => {
    if (!ok) throw new InvariantFailure('P8-I2', why);
  };
  demand(['idle', 'pass', 'glance-timer', 'glance-finding'].includes(f), 'no independent actual opening script');
  const events = o.raw.events;
  const lives = faults.length + 1;
  const acquisitions = o.physical.filter(p => p.kind === 'acquire');
  demand(acquisitions.length === lives && o.alive, 'missing or extraneous actual opening life');
  demand(o.phaseChanges.every(p => Number.isSafeInteger(p.engine) && p.engine >= 1 && p.engine <= lives),
    'phase transition outside independent opening life census');
  let ledgerLife = 1;
  const key = f === 'glance-finding' ? FINDING : PASS;
  let active: Run | undefined = f === 'pass' || f === 'glance-finding' ? { generation: 1, n: 1, key, life: 1 } : undefined;
  let firstOrdinal = 1;
  let expectedHead = prefix(f).length;
  let seq = f === 'idle' ? 0 : 1;
  let settled = false;
  const batches: { commit: number; seq: number }[] = seq === 0 ? [] : [{ commit: 2, seq: 1 }];
  const readable: Record<string, readonly number[]> = {};
  const plan: DurablePrefixContract[] = [];
  const expectPoint = (kind: DurablePrefixContract['kind'], engine: number): void => {
    plan.push({ kind, engine, commit: expectedHead,
      book: { genesis: GENESIS, batches: batches.map(b => ({ commit: b.commit, entries: ['shown'], moment: { ...DAY, minute: 0 } })) },
      warrants: { players: {}, entries: batches.map(b => ({ seq: b.seq, signature: 'shown', acts: [] })) },
      audiences: { players: {}, written: batches.map(b => ({ seq: b.seq, audience: { none: true } })) },
      readable: { ...readable },
    });
  };
  for (let engine = 1; engine <= lives; engine++) {
    const fault = faults[engine - 1];
    const cut = fault === undefined ? Infinity : fault.boundary.ordinal - firstOrdinal + 1;
    if (fault !== undefined) {
      demand(typeof fault.verdict === 'object' && fault.verdict.killed === true && Number.isSafeInteger(cut) && cut >= 1,
        'no independent interrupted opening schedule');
    }
    const expectedCount = Math.min(cut, firstOpeningBoundaries.length);
    const boundaries = events.flatMap((e, index) => e.engine === engine && e.kind === 'boundary' ? [{ ...e.boundary, index }] : []);
    const want = firstOpeningBoundaries.slice(0, expectedCount).map(([cls, moment], i) => [firstOrdinal + i, cls, moment]);
    const seen = boundaries.slice(0, expectedCount).map(b => [b.ordinal, b.class, b.moment]);
    demand(same(seen, want) && seen.length === expectedCount, 'wrong or missing independent opening boundary prefix');
    if (fault !== undefined) {
      demand(boundaries.at(-1)?.ordinal === fault.boundary.ordinal &&
        boundaries.at(-1)?.class === fault.boundary.class && boundaries.at(-1)?.moment === fault.boundary.moment,
        'opening life did not stop at its selected fault: ' + JSON.stringify({ engine, fault, last: boundaries.at(-1) }));
    } else {
      demand(boundaries.filter(b => b.class === 'opening' && b.moment === 'open').length === 1,
        'final opening did not reach open exactly once');
    }
    // A kill at the in-store boundary independently decides durable
    // presence. Killing at reported/opened/rebuilt leaves the admin present.
    const adminPresent = cut >= 5 || (cut === 4 && typeof fault?.verdict === 'object' && fault.verdict.present === true);
    const complete = cut > 7;
    const points = o.physical.filter(p => p.engine === engine);
    const acquired = acquisitions[engine - 1];
    demand(acquired?.engine === engine && acquired.head.commit === expectedHead && acquired.commits.length === expectedHead,
      'wrong physical prefix at opening acquisition');
    demand(points[0] === acquired, 'physical acquisition is not first in opening life');
    expectPoint('acquire', engine);
    const before = acquired!.commits;
    const snapshot = (count: number): readonly StoredCommit[] => {
      const p = points.findLast(p => p.events <= count);
      if (p === undefined) throw new InvariantFailure('P8-I2', 'missing physical opening snapshot');
      return p.commits;
    };
    const checked = boundaries[1];
    // No completed check before the acquired kill. Even then, the entire
    // surviving physical prefix must remain unchanged.
    const beforeCheck = checked === undefined ? points.at(-1)!.commits : snapshot(checked.index);
    const checkPassed = cut > 2;
    demand(!boundaries.some(b => b.class === 'store' && b.moment === 'before call' &&
      (!checkPassed || checked === undefined || b.index <= checked.index)), 'phase 1 attempted a write before check');
    const marks = o.phaseChanges.filter(p => p.engine === engine);
    demand(marks.length === (complete ? 2 : 0) &&
      (!complete || (marks[0]?.phase === 2 && marks[1]?.phase === 3 &&
        marks[0]!.events > boundaries[6]!.index && marks[1]!.events >= marks[0]!.events &&
        marks[1]!.events <= events.length)), 'wrong or missing actual opening phase transitions');
    if (complete) {
      // No phase-3 write may be taken while phase 2 holds the writer.
      const firstWork = boundaries.slice(7).find(b => b.class === 'store' && b.moment === 'before call');
      demand(firstWork === undefined || firstWork.index >= marks[1]!.events, 'unrelated work attempted during empty phase 2');
    }
    const admin = administrativeCommit(expectedHead + 1, ledgerLife + 1, seq, active);
    const phase1 = boundaries[5] === undefined ? points.at(-1)!.commits : snapshot(boundaries[5]!.index);
    const phase2 = complete ? snapshot(marks[1]!.events) : points.at(-1)!.commits;
    checkOpeningPrefix({ before, beforeCheck, phase1, phase2, attemptedBeforeCheck: [] },
      { whole: true, administrative: admin, owed: [], administrativePresent: adminPresent,
        owedWritten: 0, phase2Complete: complete });
    if (adminPresent) {
      ledgerLife++; active = undefined; expectedHead++;
      expectPoint('durable', engine);
    }
    // The independent fixture has at most two phase-3 writes. Its first
    // is the restarted pass/finding run or the due timer settlement. The
    // three store boundaries immediately follow the seven opening ones.
    // A finding's acceptance is later (after the preparer request and
    // open milestone); the only scheduled post-open kills are its write.
    const hasWork = f === 'pass' || (isGlance(f) && !settled);
    const present = typeof fault?.verdict === 'object' && fault.verdict.present;
    if (complete && hasWork && (cut >= 10 || (cut === 9 && present))) {
      expectedHead++;
      if (f === 'glance-timer') { settled = true; readable[glanceToken] = [1]; }
      else active = { generation: 1, n: 1, key, life: ledgerLife };
      expectPoint('durable', engine);
      if (f === 'glance-finding') {
        if (fault !== undefined && cut > 14) {
          demand(fault.boundary.class === 'store' &&
            ['before call', 'in the store', 'reported'].includes(fault.boundary.moment),
            'no independent post-open finding fault script');
        }
        const accepted = fault === undefined || cut > 14 &&
          (fault.boundary.moment === 'reported' || fault.boundary.moment === 'in the store' && present);
        if (accepted) {
          expectedHead++;
          batches.push({ commit: expectedHead, seq: ++seq });
          settled = true;
          readable[glanceToken] = [2];
          readable[submission('glance-finding', ledgerLife)] = [];
          active = undefined;
          expectPoint('durable', engine);
        }
      }
    }
    demand(points.at(-1)!.head.commit === expectedHead, 'wrong independently scripted opening durable census');
    if (fault !== undefined) firstOrdinal = fault.boundary.ordinal + 1;
  }
  demand(o.physical.at(-1)?.kind === 'end' && o.physical.at(-1)?.head.commit === expectedHead,
    'missing final physical opening prefix');
  expectPoint('end', lives);
  demand(o.physical.length === plan.length, 'missing or extra independently scripted opening durable point');
  return plan;
}

test('P8-I2 actual recovery requires the independent interrupted opening prefix and phase census', async () => {
  const clean = await engineUnderTest('pass', []);
  const inStore = openingBoundaries(clean, 1).find(b => b.class === 'store' && b.moment === 'in the store')!;
  const [absent, present] = kills(inStore);
  ok(absent && present);
  const a = await engineUnderTest('pass', [absent]);
  const b = await engineUnderTest('pass', [present]);
  checkActualOpeningPrefixes('pass', a, [absent]);
  checkActualOpeningPrefixes('pass', b, [present]);
  throws(() => checkActualOpeningPrefixes('pass', b, [absent]), /P8-I2: wrong interrupted phase 1/);
  throws(() => checkActualOpeningPrefixes('pass', { ...clean, phaseChanges: clean.phaseChanges.slice(0, 1) }, []),
    /P8-I2: wrong or missing actual opening phase transitions/);
  const firstWork = clean.raw.events.findIndex(e => e.kind === 'boundary' && e.boundary.class === 'store' &&
    e.boundary.moment === 'before call' && e.boundary.ordinal > 7);
  ok(firstWork >= 0);
  throws(() => checkActualOpeningPrefixes('pass', { ...clean, phaseChanges: clean.phaseChanges.map(p => p.phase === 3 ?
    { ...p, events: firstWork + 1 } : p) }, []), /P8-I2: unrelated work attempted during empty phase 2/);
  throws(() => checkActualOpeningPrefixes('pass', { ...b, physical: b.physical.filter(p => p.kind !== 'acquire' || p.engine !== 2) }, [present]),
    /P8-I2: missing or extraneous actual opening life/);
});

test('P8-I2 a killed preparer send cannot manufacture a late opening milestone from the dead life', async () => {
  const clean = await engineUnderTest('glance-finding', []);
  const sends = openingBoundaries(clean, 1).filter(b => b.class === 'send' && b.message === 'preparer request');
  deepStrictEqual(sends.map(b => b.moment), ['before send', 'sent']);
  for (const boundary of sends) {
    const faults = kills(boundary);
    const o = await engineUnderTest('glance-finding', faults);
    const boundaries = o.raw.events.flatMap(e => e.engine === 1 && e.kind === 'boundary' ? [e.boundary] : []);
    deepStrictEqual(boundaries.at(-1), boundary, 'a dead shim cannot mark open');
    checkActualOpeningPrefixes('glance-finding', o, faults);
  }
});

test('the shared P8-I2 checker audits both actual quiescent openings', async () => {
  const { o } = await openedTwice('idle');
  const first = observeOpening(o, 1);
  const second = observeOpening(o, 2);
  const prefix = (kind: DurablePrefixContract['kind'], engine: number, commit: number): DurablePrefixContract => ({
    kind, engine, commit, book: { genesis: GENESIS, batches: [] }, warrants: { players: {}, entries: [] },
    audiences: { players: {}, written: [] }, readable: {},
  });
  const physicalPlan = [
    prefix('acquire', 1, 1), prefix('durable', 1, 2), prefix('acquire', 2, 2),
    prefix('durable', 2, 3), prefix('end', 2, 3),
  ];
  if (o.physical.length !== physicalPlan.length) {
    throw new InvariantFailure('P9-I1', 'incomplete quiescent opening observations');
  }
  const rawAudit = durablePrefixObserver(physicalPlan);
  for (const observation of o.physical) await rawAudit(observation);
  const firstCommit = administrativeCommit(2, 2, 0);
  const secondCommit = administrativeCommit(3, 3, 0);
  const firstPlan = { whole: true, administrative: firstCommit, owed: [] };
  const secondPlan = { whole: true, administrative: secondCommit, owed: [] };
  checkOpeningPhases(first, firstPlan);
  checkOpeningPhases(second, secondPlan);
  deepStrictEqual(second.before, first.phase2, 'the acquisition is the preceding life\'s final physical prefix');

  throws(() => checkOpeningPhases({ ...second, phase1: [...second.before, firstCommit] }, secondPlan),
    { name: 'InvariantFailure', message: 'P8-I2: wrong phase 1 administrative commit' });
  throws(() => checkOpeningPhases({ ...second, phase2: [...second.phase2, administrativeCommit(4, 4, 0)] }, secondPlan),
    { name: 'InvariantFailure', message: 'P8-I2: phase 2 writes other than exactly owed work' });
});

test('the shared P8-I2 checker excludes phase 3 work in both actual pass openings', async () => {
  const { o } = await openedTwice('pass');
  const first = observeOpening(o, 1);
  const second = observeOpening(o, 2);
  const run = (life: number): Run => ({ generation: 1, n: 1, key: PASS, life });
  const firstPlan = { whole: true, administrative: administrativeCommit(4, 2, 1, run(1)), owed: [] };
  const secondPlan = { whole: true, administrative: administrativeCommit(6, 3, 1, run(2)), owed: [] };
  checkOpeningPhases(first, firstPlan);
  checkOpeningPhases(second, secondPlan);
  const phase3Start = o.raw.store[4]!;
  strictEqual(phase3Start.commit, 5);
  deepStrictEqual(parse(phase3Start).map(record => record.kind), ['run started']);
  throws(() => checkOpeningPhases({ ...first, phase2: [...first.phase2, phase3Start] }, firstPlan),
    { name: 'InvariantFailure', message: 'P8-I2: phase 2 writes other than exactly owed work' });
});

for (const f of ['idle', 'pass'] as const) test(`M1.18i: P8-L5's ${f} fixture, opened twice through the engine's whole opening under the harness, passes M1.18og's checks and the raw records' own`, async () => {
  const { o, faults } = await openedTwice(f);
  checkOpening(f, o, faults);
  deepStrictEqual(recoveryProblems(f, o), [], f);
});

test('actual opening fails before its report if an earlier backing-store commit changes', async () => {
  class RewritingStore implements Store {
    #wrote = false;
    readonly #store: Store;
    constructor(store: Store) { this.#store = store; }
    genesis(): Promise<string> { return this.#store.genesis(); }
    head(): Promise<Head> { return this.#store.head(); }
    tails(): Promise<TailReport[]> { return this.#store.tails(); }
    async commit(plan: Parameters<Store['commit']>[0]): Promise<Head> {
      const head = await this.#store.commit(plan);
      this.#wrote = true;
      return head;
    }
    async commits(from: number, to: number): Promise<StoredCommit[]> {
      const commits = await this.#store.commits(from, to);
      if (!this.#wrote) return commits;
      return commits.map(commit => commit.commit !== 1 ? commit : {
        ...commit, records: commit.records.map(record => ({ text: record.text + ' ' })),
      });
    }
  }
  await rejects(engineUnderTest('idle', [], undefined, seeded => new RewritingStore(seeded)),
    { name: 'InvariantFailure', message: 'P8-I1: physical prefix changed without an observed append' });
});

for (const f of ['idle', 'pass', 'glance-timer', 'glance-finding'] as const) test(`M1.18i, M1.18j, M1.18k: P8-L5's ${f} fixture, killed at every boundary of its opening (both outcomes in the store), then at every boundary of the opening after it`, async (t) => {
  const first = await engineUnderTest(f, []);
  deepStrictEqual(recoveryProblems(f, first), [], `${f}: clean`);
  let singles = 0, doubles = 0;
  const moments = new Set<string>();
  for (const a of openingBoundaries(first, 1).flatMap(kills)) {
    const once = await engineUnderTest(f, [a]);
    deepStrictEqual(recoveryProblems(f, once), [], `${f}: killed at ${canonicalJson(a as never)}`);
    // M1.18og's checks need nothing of a glance's openings but one (the pass and idle fixtures count theirs).
    if (isGlance(f)) checkOpening(f, once, [a]);
    deepStrictEqual((JSON.parse(once.recorded) as Schedule).faults, [a], 'the fault was reached');
    moments.add(`${a.boundary.class}:${a.boundary.moment}`);
    singles++;
    const next = once.raw.events.find((e) => e.engine > 1)?.engine;
    ok(next !== undefined, 'a next opening');
    for (const b of openingBoundaries(once, next).flatMap(kills)) {
      const twice = await engineUnderTest(f, [a, b]);
      deepStrictEqual(recoveryProblems(f, twice), [], `${f}: killed at ${canonicalJson(a as never)}, then ${canonicalJson(b as never)}`);
      if (isGlance(f)) checkOpening(f, twice, [a, b]);
      deepStrictEqual((JSON.parse(twice.recorded) as Schedule).faults, [a, b], 'both faults were reached');
      doubles++;
    }
  }
  t.diagnostic(`${f}: ${singles} single kills, ${doubles} double`);
  for (const m of ['opening:acquired', 'opening:checked', 'opening:opened', 'opening:rebuilt', 'opening:open', 'store:before call', 'store:in the store', 'store:reported']) ok(moments.has(m), `${f}: no kill at ${m}`);
  ok(doubles > singles, `${f}: ${singles} single, ${doubles} double`);
});

test('M1.18i, M1.18j: the projection refuses an engine record the oracle has no label for', () => {
  const refused = (f: Fixture, record: Record<string, unknown>): boolean => {
    try { label(f, record); } catch (e) { return e instanceof Error && /don't map/.test(e.message); }
    return false;
  };
  ok(refused('idle', { kind: 'admission', token: glanceToken, position: { commit: 1, at: 0, n: 0 } }), 'an admission in the idle book');
  ok(refused('glance-timer', { kind: 'admission', token: 'another-glance', position: { commit: 1, at: 0, n: 0 } }), 'another token\'s admission');
  ok(refused('glance-timer', { kind: 'receipt', token: 'another-glance', answer: 'wrote', position: { commit: 1, at: 0, n: 0 } }), 'another token\'s receipt');
  ok(refused('glance-timer', { kind: 'occasion closed', token: glanceToken, position: { commit: 1, at: 0, n: 0 } }), 'a record kind with the glance\'s token');
});

test('M1.18i: the raw observer refuses what the projection cannot see', async () => {
  const { o } = await openedTwice('pass');
  deepStrictEqual(recoveryProblems('pass', o), []);
  const at = (c: StoredCommit, i: number, change: (r: Record<string, unknown>) => Record<string, unknown>): StoredCommit =>
    ({ ...c, records: c.records.map((r, k) => (k === i ? { text: canonicalJson(change(JSON.parse(r.text) as Record<string, unknown>) as Json) } : r)) });
  const store = o.raw.store;
  const n = store.length;
  const opening = store.findIndex((c, i) => i >= o.seeded.length && parse(c).some((r) => r['kind'] === 'opening'));
  const swap = (i: number, c: StoredCommit): Outcome => ({ ...o, raw: { events: o.raw.events.map((e) => (e.kind === 'commit' && e.commit.commit === c.commit ? { ...e, commit: c } : e)), store: store.map((x, k) => (k === i ? c : x)) } });
  const controls: [string, Outcome][] = [
    ['the last start\'s deadline a minute late', swap(n - 1, at(store[n - 1]!, 0, (r) => ({ ...r, deadline: new Date(Date.parse(String(r['deadline'])) + 60_000).toISOString() })))],
    ['the last start\'s occasion kind', swap(n - 1, at(store[n - 1]!, 0, (r) => ({ ...r, occasion_kind: 'a ruling' })))],
    ['the last start\'s run generation', swap(n - 1, at(store[n - 1]!, 0, (r) => ({ ...r, run: { ...(r['run'] as object), generation: 2 } })))],
    ['an opening\'s generation', swap(opening, at(store[opening]!, 0, (r) => ({ ...r, generation: 2 })))],
    ['an opening\'s release', swap(opening, at(store[opening]!, 0, (r) => ({ ...r, release: 'cd'.repeat(32) })))],
    ['an opening\'s tails', swap(opening, at(store[opening]!, 0, (r) => ({ ...r, tails: [{ report: 'opening-test-log-1@99', bytes: 3 }] })))],
    ['an opening\'s position', swap(opening, at(store[opening]!, 0, (r) => ({ ...r, position: { ...(r['position'] as object), at: 0 } })))],
    ['an interruption\'s position', swap(opening, at(store[opening]!, 1, (r) => ({ ...r, position: { ...(r['position'] as object), n: 2 } })))],
    ['the prefix\'s entry, its text kept', { ...o, raw: { ...o.raw, store: store.map((c, k) => (k === 1 ? { ...c, entries: c.entries.map((e) => ({ ...e, text: canonicalJson({ ...(JSON.parse(e.text) as object), kind: 'said' } as Json) })) } : c)) } }],
    ['an entry written by a start', swap(n - 1, { ...store[n - 1]!, entries: store[1]!.entries })],
    ['an extra write', { ...o, raw: { ...o.raw, store: [...store, { ...store[n - 1]!, commit: n + 1 }] } }],
    ['a ledger-raised notice sent', { ...o, notices: [{ notice: { campaign: 'opening-test', generation: 1, kind: 'committed-empty', cause: { commit: 1, at: 0, n: 0 } }, position: { commit: 1, at: 0, n: 0 } }] }],
  ];
  for (const [name, c] of controls) ok(recoveryProblems('pass', c).length > 0, `the observer passes ${name}`);
  // The projection alone can't tell these apart: the reason the raw observer exists.
  const lossy = controls.filter(([name]) => /deadline|kind|generation|release|tails|position|text kept/.test(name));
  ok(lossy.length >= 8);
  for (const [name, c] of lossy) {
    cutoffs.clear();
    const seen = c.raw.store.map((x) => project('pass', x));
    cutoffs.clear();
    ok(same(seen, store.map((x) => project('pass', x))), `the projection sees ${name}`);
  }
});

test('M1.18i: the milestone observer refuses a write before the store is read whole, and work or opening before it is read again', async () => {
  const { o } = await openedTwice('pass');
  const drop = (moment: string): Outcome => ({ ...o, raw: { ...o.raw, events: o.raw.events.filter((e) => !(e.engine === 2 && e.kind === 'boundary' && e.boundary.class === 'opening' && e.boundary.moment === moment)) } });
  ok(recoveryProblems('pass', drop('checked')).some((p) => /write before checks/.test(p)), 'a write with no whole read passes');
  ok(recoveryProblems('pass', drop('rebuilt')).some((p) => /work before rebuild/.test(p)), 'phase 3 work with no second read passes');
  ok(recoveryProblems('pass', drop('open')).some((p) => /did not reach open/.test(p)), 'an opening that never opens passes');
});

test('M1.18i: the census observer ties each start to its own hand-in, each life to its engine, and each launch to a reported start', async () => {
  const { o } = await openedTwice('pass');
  deepStrictEqual(recoveryProblems('pass', o), []);
  const { events, store } = o.raw;
  const n = store.length;
  const lastStart = store[n - 1]!;
  const startEvent = events.find((e) => e.kind === 'commit' && e.commit.commit === lastStart.commit)!;
  const engine = startEvent.engine;
  const calls = events.filter((e) => e.engine === engine && e.kind === 'boundary' && e.boundary.class === 'store' && e.boundary.moment === 'before call');
  ok(calls.length === 2 && calls[0]!.at !== calls[1]!.at, 'the opening and the start are handed in at different times');
  const withStart = (c: StoredCommit): Outcome => ({ ...o, raw: { events: events.map((e) => (e === startEvent ? { ...e, commit: c } : e)), store: store.map((x) => (x.commit === c.commit ? c : x)) } });
  const deadline = (t: number): StoredCommit => ({ ...lastStart, records: lastStart.records.map((r) => ({ text: canonicalJson({ ...(JSON.parse(r.text) as object), deadline: new Date(t + RUN_MINUTES * 60_000).toISOString() } as Json) })) });
  const launch = events.findLast((e) => e.kind === 'run')!;
  const lastEngine = events.at(-1)!.engine;
  const controls: [string, Outcome][] = [
    ['the deadline from its life\'s opening hand-in', withStart(deadline(calls[0]!.at))],
    ['the final launch missing', { ...o, raw: { ...o.raw, events: events.filter((e) => e !== launch) } }],
    ['the final launch doubled', { ...o, raw: { ...o.raw, events: [...events, launch] } }],
    ['a launch with no durable start', { ...o, raw: { ...o.raw, events: [...events, { ...launch, run: { ...(launch as { run: Run }).run, life: 99 } } as Observed] } }],
    ['the final start\'s commit event missing', { ...o, raw: { ...o.raw, events: events.filter((e) => e !== startEvent) } }],
    ['a commit event doubled', { ...o, raw: { ...o.raw, events: [...events, startEvent] } }],
    ['the final start attributed to the engine before', { ...o, raw: { ...o.raw, events: events.map((e) => (e === startEvent ? { ...e, engine: engine - 1 } : e)) } }],
    ['the last life\'s writes gone, its milestones kept', { ...o, raw: { events: events.filter((e) => !(e.kind === 'commit' && e.engine === lastEngine) && !(e.kind === 'run' && e.engine === lastEngine)), store: store.filter((c) => !events.some((e) => e.kind === 'commit' && e.engine === lastEngine && e.commit.commit === c.commit)) } }],
  ];
  for (const [name, c] of controls) ok(recoveryProblems('pass', c).length > 0, `the observer passes ${name}`);
});

test('M1.18i: a start made durable whose report is lost to a kill is not launched, and the next life starts and launches the pass again', async () => {
  const first = await engineUnderTest('pass', []);
  const reports = first.raw.events.filter((e) => e.engine === 1 && e.kind === 'boundary' && e.boundary.class === 'store' && e.boundary.moment === 'reported');
  ok(reports.length === 2, 'the opening\'s report and the start\'s');
  const fault = kills((reports[1] as Extract<Observed, { kind: 'boundary' }>).boundary)[0]!;
  const o = await engineUnderTest('pass', [fault]);
  deepStrictEqual(recoveryProblems('pass', o), []);
  const starts = o.raw.store.filter((c) => parse(c).some((r) => r['kind'] === 'run started')).map((c) => (parse(c)[0]!['run'] as Run).life);
  const launched = o.raw.events.flatMap((e) => (e.kind === 'run' ? [e.run.life] : []));
  deepStrictEqual([starts.slice(-2), launched], [[2, 3], [3]], 'life 2\'s start durable and never launched; life 3\'s launched');

  const restart = o.physical.find(point => point.kind === 'acquire' && point.engine === 2);
  ok(restart, 'the real second opening must have an independent physical acquisition');
  deepStrictEqual(restart.commits.slice(0, o.seeded.length), o.seeded);
  const changed = o.physical.map(point => point === restart ? { ...point, genesis: '{"campaign":"other"}' } : point);
  throws(() => checkAppendOnlyHistory(o.raw.events, changed),
    { name: 'InvariantFailure', message: 'P8-I1: physical prefix changed without an observed append' });
});


/** The settling opening's three store boundaries, as M1.18og's "ruling #27" test takes them: after phase 1's three. */
const settlementBoundaries = (o: Outcome) => openingBoundaries(o, 1).filter((b) => b.class === 'store').slice(3);

test('M1.18j, ruling #27: the glance timer fixture through the engine\'s whole opening: settled by its timer with its receipt in one commit, killed at the settlement\'s write (both outcomes) and restarted, the resend answered over the harness\'s transport with the receipt\'s reply', async () => {
  const clean = await engineUnderTest('glance-timer', []);
  checkOpening('glance-timer', clean, []);
  deepStrictEqual(recoveryProblems('glance-timer', clean), []);
  deepStrictEqual(openingBoundaries(clean, 1).filter((b) => b.class === 'store').length, 6, 'the opening\'s write, then the settlement\'s');
  let runs = 0;
  for (const b of settlementBoundaries(clean)) for (const fault of kills(b)) {
    const o = await engineUnderTest('glance-timer', [fault]);
    checkOpening('glance-timer', o, [fault]);
    deepStrictEqual(recoveryProblems('glance-timer', o), [], `killed at ${canonicalJson(fault as never)}`);
    runs++;
  }
  ok(runs === 4, 'before the call, in the store (both outcomes), after the report');
});

test('M1.18j: a settlement killed in the store, not durable, is written by the next life; durable, the next life writes none and still answers the resend', async () => {
  const clean = await engineUnderTest('glance-timer', []);
  const inStore = settlementBoundaries(clean).find((b) => b.moment === 'in the store')!;
  const settledBy = async (present: boolean): Promise<number[]> => {
    const o = await engineUnderTest('glance-timer', [kills(inStore)[present ? 1 : 0]!]);
    deepStrictEqual(recoveryProblems('glance-timer', o), []);
    return o.raw.events.flatMap((e) => (e.kind === 'commit' && parse(e.commit).some((r) => r['kind'] === 'wait settled') ? [e.engine] : []));
  };
  deepStrictEqual(await settledBy(false), [2], 'lost: the next life settles it');
  deepStrictEqual(await settledBy(true), [1], 'durable: written for the dead engine, and not again');
});

for (const [mutant, expected] of [['split-settlement', /split|reordered/], ['wrong-refers', /duplicated|reordered/]] as const) test(`M1.18j: an engine mutated at its store port (${mutant}) fails M1.18og's checks and the raw observer`, async () => {
  await rejects(engineUnderTest('glance-timer', [], mutant), /P(?:7|8|9)-I[0-9]+:/);
  const o = await observeOpeningRun('glance-timer', [], mutant);
  ok(recoveryProblems('glance-timer', o).length > 0, `the raw observer passes ${mutant}`);
  let thrown: unknown;
  try { checkOpening('glance-timer', o, []); } catch (e) { thrown = e; }
  ok(thrown instanceof Error && expected.test(thrown.message), `M1.18og's checks: ${String(thrown)}`);
});

test('M1.18j: the raw observer refuses a settlement or a reply the projection cannot tell apart', async () => {
  const o = await engineUnderTest('glance-timer', []);
  deepStrictEqual(recoveryProblems('glance-timer', o), []);
  const { events, store } = o.raw;
  const i = store.findIndex((c) => parse(c).some((r) => r['kind'] === 'wait settled'));
  const c = store[i]!;
  const change = (n: number, f: (r: Record<string, unknown>) => Record<string, unknown>): Outcome => {
    const changed = { ...c, records: c.records.map((r, k) => (k === n ? { text: canonicalJson(f(JSON.parse(r.text) as Record<string, unknown>) as Json) } : r)) };
    return { ...o, raw: { events: events.map((e) => (e.kind === 'commit' && e.commit.commit === c.commit ? { ...e, commit: changed } : e)), store: store.map((x, k) => (k === i ? changed : x)) } };
  };
  const reply = events.find((e) => e.kind === 'delivery')!;
  const replies = (body: string): Outcome => ({ ...o, raw: { ...o.raw, events: events.map((e) => (e === reply ? { ...reply, body: { kind: 'reply', body } } as Observed : e)) } });
  const controls: [string, Outcome][] = [
    ['the receipt\'s as_of', change(1, (r) => ({ ...r, as_of: 0 }))],
    ['the receipt\'s generation', change(1, (r) => ({ ...r, generation: 2 }))],
    ['the settlement\'s position', change(0, (r) => ({ ...r, position: { ...(r['position'] as object), at: 0 } }))],
    ['a finding named in a timer\'s settlement', change(0, (r) => ({ ...r, finding: 1 }))],
    ['the reply\'s answer', replies(canonicalJson({ answer: 'found', batches: [1], refers: [1] }))],
    ['the reply before the receipt', { ...o, raw: { ...o.raw, events: [reply, ...events.filter((e) => e !== reply)] } }],
    ['the resend unanswered', { ...o, raw: { ...o.raw, events: events.filter((e) => e !== reply) } }],
  ];
  for (const [name, x] of controls) ok(recoveryProblems('glance-timer', x).length > 0, `the observer passes ${name}`);
});


/**
 * M1.18j-r0-F1: each of the raw observer's checks of the glance has a control that only it refuses, so removing that
 * check alone fails this test. Where another check would also fire, the control asserts on the check's own message.
 */
test("M1.18j: each of the raw observer's glance checks refuses its own control", async () => {
  const o = await engineUnderTest('glance-timer', []);
  deepStrictEqual(recoveryProblems('glance-timer', o), []);
  const { events, store } = o.raw;
  const i = store.findIndex((c) => parse(c).some((r) => r['kind'] === 'wait settled'));
  const c = store[i]!;
  const event = events.find((e) => e.kind === 'commit' && e.commit.commit === c.commit)! as Extract<Observed, { kind: 'commit' }>;
  const reply = events.find((e) => e.kind === 'delivery')! as Extract<Observed, { kind: 'delivery' | 'lost' }>;
  const withReply = (r: Observed): Outcome => ({ ...o, raw: { ...o.raw, events: events.map((e) => (e === reply ? r : e)) } });
  // The settlement again, a commit on: the same records at their new place, so only "a second settlement" names it.
  const again: StoredCommit = { ...c, commit: c.commit + 1, records: c.records.map((r) => ({ text: canonicalJson({ ...(JSON.parse(r.text) as object), position: { ...((JSON.parse(r.text) as { position: object }).position), commit: c.commit + 1 } } as Json) })) };
  const entry = o.seeded.flatMap((x) => x.entries).at(-1)!;
  const withEntry: StoredCommit = { ...c, entries: [{ ...entry, seq: entry.seq + 1 }] };
  // A run start in the glance book: no check of its own, the loop's (only the pass starts a run).
  const start = { kind: 'run started', run: { generation: 1, key: PASS, life: 2, n: 1 }, occasion_kind: 'the pass', as_of: 1, deadline: '2026-12-08T07:05:00.000Z', position: { commit: c.commit + 1, at: 1, n: 0 } };
  const started: StoredCommit = { commit: c.commit + 1, row: c.row, entries: [], records: [{ text: canonicalJson(start as unknown as Json) }] };
  const idle = await engineUnderTest('idle', []);
  const controls: [string, Outcome, RegExp, Fixture?][] = [
    ['a second settlement', { ...o, raw: { events: [...events, { ...event, commit: again }], store: [...store, again] } }, /a second settlement of the glance/],
    ['an entry in the commit of the settlement', { ...o, raw: { events: events.map((e) => (e === event ? { ...event, commit: withEntry } : e)), store: store.map((x, k) => (k === i ? withEntry : x)) } }, /the settlement writes entries/],
    ['the reply to another sender', withReply({ ...reply, to: { party: 'preparer', campaign: 'opening-test' } }), /an answer other than its receipt's reply/],
    ['the reply under another token', withReply({ ...reply, token: 'glance-opening-0002' }), /an answer other than its receipt's reply/],
    ['the settlement gone', { ...o, raw: { events: events.filter((e) => e !== event), store: store.filter((_, k) => k !== i) } }, /the glance is not settled/],
    ['a run started in the glance book', { ...o, raw: { events: [...events, { ...event, commit: started }], store: [...store, started] } }, /unexpected .*run started/],
    ['an answer in the idle book', { ...idle, raw: { ...idle.raw, events: [...idle.raw.events, reply] } }, /1 answers sent in the idle book/, 'idle'],
  ];
  for (const [name, x, message, f] of controls) {
    const problems = recoveryProblems(f ?? 'glance-timer', x);
    ok(problems.some((p) => message.test(p)), `${name}: ${JSON.stringify(problems)}`);
  }
  // The settlement written by an engine that didn't open its life: the next life's opener settles it once the first
  // settlement is lost; given to the engine before, only this check names it.
  const lost = await engineUnderTest('glance-timer', [kills(settlementBoundaries(o).find((b) => b.moment === 'in the store')!)[0]!]);
  deepStrictEqual(recoveryProblems('glance-timer', lost), []);
  const settledBy = lost.raw.events.find((e) => e.kind === 'commit' && parse(e.commit).some((r) => r['kind'] === 'wait settled'))!;
  ok(settledBy.engine === 2, 'the next life settles it');
  const misattributed: Outcome = { ...lost, raw: { ...lost.raw, events: lost.raw.events.map((e) => (e === settledBy ? { ...e, engine: 1 } : e)) } };
  ok(recoveryProblems('glance-timer', misattributed).some((p) => /the settlement of life 3 by engine 1, not 2/.test(p)), JSON.stringify(recoveryProblems('glance-timer', misattributed)));
});


/** The first engine's store boundaries in the finding fixture: its opening's write, its run's start, its finding. */
const findingStores = (o: Outcome) => o.raw.events.flatMap((e) => (e.engine === 1 && e.kind === 'boundary' && e.boundary.class === 'store' ? [e.boundary] : []));

test('M1.18k, ruling #27: the glance finding fixture through the engine\'s whole opening: the run\'s accepted submission settles the glance in its own commit, killed at that write (both outcomes) and restarted; a lost acceptance restarts the run, a durable one never does', async (t) => {
  const clean = await engineUnderTest('glance-finding', []);
  checkOpening('glance-finding', clean, []);
  deepStrictEqual(recoveryProblems('glance-finding', clean), []);
  const stores = findingStores(clean);
  deepStrictEqual(stores.length, 9, 'the opening\'s write, the start\'s, the finding\'s');
  // The finding's write comes after phase 3 opens, so the opening sweep doesn't reach it: each of its kills, then
  // every boundary of the opening after it (in the store, both outcomes), as the sweep does for an opening.
  let runs = 0, doubles = 0;
  for (const b of stores.slice(-3)) for (const fault of kills(b)) {
    const o = await engineUnderTest('glance-finding', [fault]);
    checkOpening('glance-finding', o, [fault]);
    deepStrictEqual(recoveryProblems('glance-finding', o), [], `killed at ${canonicalJson(fault as never)}`);
    runs++;
    for (const next of openingBoundaries(o, 2).flatMap(kills)) {
      const twice = await engineUnderTest('glance-finding', [fault, next]);
      checkOpening('glance-finding', twice, [fault, next]);
      deepStrictEqual(recoveryProblems('glance-finding', twice), [], `killed at ${canonicalJson(fault as never)}, then ${canonicalJson(next as never)}`);
      doubles++;
    }
  }
  ok(runs === 4, 'before the call, in the store (both outcomes), after the report');
  t.diagnostic(`the finding's write: ${runs} kills, ${doubles} then at the next opening`);
  ok(doubles >= 4 * 9, `${doubles} kills of the next opening`);
  // M1.18oh's rule, on the engine's own records: the finding's store kill, lost and durable.
  const inStore = stores[7]!;
  deepStrictEqual(inStore.moment, 'in the store');
  for (const [present, fault] of kills(inStore).entries()) {
    const o = await engineUnderTest('glance-finding', [fault]);
    const of = (kind: string) => o.raw.store.flatMap((c) => parse(c).filter((r) => r['kind'] === kind));
    deepStrictEqual(of('run started').map((r) => (r['run'] as Run).life), present === 1 ? [1, 2] : [1, 2, 3], 'starts');
    deepStrictEqual(of('run ended').filter((r) => r['outcome'] === 'committed').map((r) => (r['run'] as Run).life), [present === 1 ? 2 : 3], 'the one committed run');
    deepStrictEqual(of('occasion closed').length, 1, 'closed once');
  }
});

for (const [mutant, expected] of [['split-settlement', /duplicated|reordered/], ['wrong-refers', /duplicated|reordered/]] as const) test(`M1.18k: an engine mutated at its store port (${mutant}) fails M1.18og's checks and the raw observer on the finding`, async () => {
  await rejects(engineUnderTest('glance-finding', [], mutant), /P(?:7|8|9)-I[0-9]+:/);
  const o = await observeOpeningRun('glance-finding', [], mutant);
  ok(recoveryProblems('glance-finding', o).length > 0, `the raw observer passes ${mutant}`);
  let thrown: unknown;
  try { checkOpening('glance-finding', o, []); } catch (e) { thrown = e; }
  ok(thrown instanceof Error && expected.test(thrown.message), `M1.18og's checks: ${String(thrown)}`);
});

test("M1.18k: each of the raw observer's finding checks refuses its own control", async () => {
  const o = await engineUnderTest('glance-finding', []);
  deepStrictEqual(recoveryProblems('glance-finding', o), []);
  const { events, store } = o.raw;
  const i = store.findIndex((c) => parse(c).some((r) => r['kind'] === 'occasion closed'));
  const c = store[i]!;
  const event = events.find((e) => e.kind === 'commit' && e.commit.commit === c.commit)! as Extract<Observed, { kind: 'commit' }>;
  const withCommit = (x: StoredCommit): Outcome => ({ ...o, raw: { events: events.map((e) => (e === event ? { ...event, commit: x } : e)), store: store.map((y, k) => (k === i ? x : y)) } });
  const records = (f: (rs: Record<string, unknown>[]) => Record<string, unknown>[]): StoredCommit => ({ ...c, records: f(parse(c)).map((r) => ({ text: canonicalJson(r as Json) })) });
  const sent = events.filter((e): e is Extract<Observed, { kind: 'delivery' | 'lost' }> => e.kind === 'delivery' || e.kind === 'lost');
  const subReply = sent.find((e) => e.to.party === 'preparer' && typeof e.body === 'object')!;
  const request = sent.find((e) => e.message === 'preparer request')!;
  const swap = (from: Observed, to: Observed): Outcome => ({ ...o, raw: { ...o.raw, events: events.map((e) => (e === from ? to : e)) } });
  const without = (p: (e: Observed) => boolean): Outcome => ({ ...o, raw: { ...o.raw, events: events.filter((e) => !p(e)) } });
  const start = store.findLast((x) => parse(x).some((r) => r['kind'] === 'run started'))!;
  const again: StoredCommit = { ...c, commit: store.length + 1, records: c.records.map((r) => ({ text: canonicalJson({ ...(JSON.parse(r.text) as object), position: { ...(JSON.parse(r.text) as { position: object }).position, commit: store.length + 1 } } as Json) })) };
  const startAfter: StoredCommit = { ...start, commit: store.length + 1, records: start.records.map((r) => ({ text: canonicalJson({ ...(JSON.parse(r.text) as object), position: { commit: store.length + 1, at: 2, n: 0 } } as Json) })) };
  const controls: [string, Outcome, RegExp][] = [
    ['a record of the finding changed', withCommit(records((rs) => rs.map((r) => (r['kind'] === 'occasion closed' ? { ...r, occasion_kind: 'a ruling' } : r)))), /is not the finding/],
    ['two records swapped, their positions kept', withCommit(records((rs) => [rs[1]!, rs[0]!, ...rs.slice(2)])), /record 0 at/],
    ['the prepared batch changed', withCommit({ ...c, entries: c.entries.map((e) => ({ ...e, text: canonicalJson({ ...(JSON.parse(e.text) as object), payload: { text: 'another' } } as Json) })) }), /the finding's batch is/],
    ['the life\'s start gone', { ...o, raw: { events: events.filter((e) => !(e.kind === 'commit' && e.commit.commit === start.commit)), store: store.filter((x) => x !== start) } }, /a finding with no run of life 2 running/],
    ['a second finding', { ...o, raw: { events: [...events, { ...event, commit: again }], store: [...store, again] } }, /a second finding/],
    ['the submission never arrived', without((e) => e.kind === 'arrival' && e.arrival.kind === 'request' && e.arrival.sender.party === 'preparer'), /no submission .* arrived first/],
    ['the finding gone', { ...o, raw: { events: events.filter((e) => e !== event), store: store.filter((_, k) => k !== i) } }, /occasion is not closed/],
    // M1.18k-r0-F1: the glance's answer gone, the submission's reply still delivered.
    ['the resend of the glance unanswered, the submission answered', without((e) => (e.kind === 'delivery' || e.kind === 'lost') && e.token === glanceToken), /the resend of the glance is not answered/],
    ['the submission\'s reply to the narrator', swap(subReply, { ...subReply, to: NARRATOR }), /an answer other than its receipt's reply/],
    ['the submission\'s reply before its receipt', { ...o, raw: { ...o.raw, events: [subReply, ...events.filter((e) => e !== subReply)] } }, /a reply before the receipt is durable/],
    ['a request for a run never started', swap(request, { ...request, body: canonicalJson({ run: { generation: 1, key: FINDING, life: 9, n: 1 } } as unknown as Json) }), /other than a started run's request/],
    ['a run started after the close', { ...o, raw: { events: [...events, { ...event, commit: startAfter }], store: [...store, startAfter] } }, /unexpected .*run started/],
  ];
  for (const [name, x, message] of controls) {
    const problems = recoveryProblems('glance-finding', x);
    ok(problems.some((p) => message.test(p)), `${name}: ${JSON.stringify(problems)}`);
  }
  // The finding by an engine that didn't open its life: the next life's opener accepts once the first is lost.
  const lost = await engineUnderTest('glance-finding', [kills(findingStores(o)[7]!)[0]!]);
  deepStrictEqual(recoveryProblems('glance-finding', lost), []);
  const by = lost.raw.events.find((e) => e.kind === 'commit' && parse(e.commit).some((r) => r['kind'] === 'occasion closed'))!;
  ok(by.engine === 2, 'the next life accepts it');
  const misattributed: Outcome = { ...lost, raw: { ...lost.raw, events: lost.raw.events.map((e) => (e === by ? { ...e, engine: 1 } : e)) } };
  ok(recoveryProblems('glance-finding', misattributed).some((p) => /the finding of life 3 by engine 1, not 2/.test(p)), JSON.stringify(recoveryProblems('glance-finding', misattributed)));
});


/** M1.25o: reuse the admitted glance from M1.18j, opening 30 seconds
 * before its 90-second deadline instead of already overdue. A restart
 * can therefore cross the deadline, or step back behind it. The independent
 * R slice has only opening, timer, and replay transitions; it neither
 * invokes the engine's writer nor uses its timing/receipt decision. */
test('M1.25o B20: admitted glance, operational time and recovery faults', async t => {
  const seeded = await seed('glance-timer');
  const initial = await seeded.commits(1, (await seeded.head()).commit);
  const deadline = Date.parse('2026-12-08T06:01:30Z');
  const wait = initial.flatMap(c => parse(c)).find(r => r.kind === 'wait opened');
  ok(wait);
  strictEqual(Date.parse(String(wait.deadline)), deadline, 'the independent 90 second deadline');
  const digest = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
  const recordCommit = (commit: number, drafts: readonly Record<string, unknown>[]): StoredCommit => {
    const records = drafts.map((draft, n) => ({ text: canonical({ ...draft, position: { commit, at: 1, n } }) }));
    return { commit, records, entries: [], row: { text: canonical({ commit, entries: [], records: records.map(r => digest(r.text)) }) } };
  };
  const reply: Answer = { kind: 'reply', body: canonical({ answer: 'waiting', batches: [1], refers: [1] }) };
  const resend = { kind: 'request', sender: NARRATOR, generation: 1, token: glanceToken, operation: GLANCE_OPERATION, payload: '{}' } as const;
  async function execute(faults: readonly Fault[], model: boolean) {
    const store = new MemoryStore(GENESIS);
    for (const c of initial) await store.commit(c);
    const schedule: Schedule = {
      start: deadline - 30_000, until: 950_000, seed: '1', latency: Array.from({length: 100}, () => 1),
      ties: ['store', 'time', 'input'],
      inputs: [300_000, 600_000, 900_000].map(at => ({ at, kind: 'arrival' as const, arrival: resend })),
      faults,
    };
    const engine = async (ports: Ports) => {
      if (model) {
        let failed = false;
        let settled = false;
        let pending: Promise<void> | undefined;
        let fault: unknown;
        const settle = async () => {
          if (settled) return;
          if (ports.clock.now() < deadline) { await ports.clock.arm(deadline); return; }
          try {
            const head = await ports.store.head();
            await ports.store.commit(recordCommit(head.commit + 1, [
              { kind: 'wait settled', token: glanceToken, settled: 'waiting' },
              { kind: 'receipt', token: glanceToken, generation: 1, as_of: 1, answer: 'waiting', batches: [1], refers: [1] },
            ]));
            settled = true;
            await ports.clock.disarm();
          } catch (error) {
            if (!(error instanceof WriteFailed)) throw error;
            failed = true;
          }
        };
        async function open() {
          for (;;) {
            const head = await ports.store.head();
            const rows = (await ports.store.commits(1, head.commit)).flatMap(c => parse(c));
            const life = rows.filter(r => r.kind === 'opening').length + 1;
            settled = rows.some(r => r.kind === 'receipt' && r.token === glanceToken);
            try {
              await ports.store.commit(recordCommit(head.commit + 1, [{ kind: 'opening', generation: 1, life, release: RELEASE }]));
              failed = false;
            } catch (error) {
              if (!(error instanceof WriteFailed)) throw error;
              continue;
            }
            // This standalone glance is not a next dependency: section 9
            // step 7 puts its timer in phase 3. A known failed timer write
            // stops the life; the next transport input reopens it, not an
            // eager retry inside phase 2.
            ports.clock.onWake(() => { pending = settle().catch(error => { fault = error; }); });
            if (!settled) pending = settle().catch(error => { fault = error; });
            return;
          }
        }
        await open();
        ports.transport.serve({ connected() {}, async arrive(a) {
          if (fault !== undefined) throw fault;
          if (pending !== undefined) await pending;
          if (failed) {
            await open();
            if (pending !== undefined) await pending;
          }
          deepStrictEqual(a, resend);
          // A seeded wait has no worker to return engine-fault: a failed
          // timer leaves this desk's replay pending. The later resend
          // reaches the next life, whose receipt answers it.
          return settled ? reply : new Promise<Answer>(() => {});
        } });
        return;
      }
      let life: Life<Item> | undefined;
      let desk: RequestDesk;
      async function open() {
        for (;;) {
          desk = new RequestDesk({ writer: { write: ({ written: _written, ...order }) => life!.request(order) },
            generation: () => 1, operations: new Map([[GLANCE_OPERATION, glanceOperation]]) });
          try {
            life = await openEngine(options(ports.store, ports.clock, ports.clock, { requests: desk }));
            return;
          } catch (error) {
            if (!(error instanceof EngineFault && error.cause instanceof WriteFailed)) throw error;
          }
        }
      }
      await open();
      ports.transport.serve({ connected() {}, async arrive(a) {
        if (life!.loop.stopped) await open();
        ok(a.kind === 'request');
        return desk.request(a);
      } });
    };
    const harness = new Harness({ store, schedule, engine });
    await harness.run();
    reached(harness.events, harness.recorded, faults);
    return { events: harness.events, recorded: harness.recorded, store: await store.commits(1, (await store.head()).commit), alive: harness.alive };
  }
  async function judged(faults: readonly Fault[]) {
    const want = await execute(faults, true).catch(cause => { throw new Error('reference: ' + canonical(faults), { cause }); });
    const got = await execute(faults, false).catch(cause => { throw new Error('engine: ' + canonical(faults), { cause }); });
    deepStrictEqual(got, want, canonical(faults));
    ok(got.alive);
    deepStrictEqual(got.store.slice(0, initial.length), initial);
    const settled = got.store.flatMap(c => parse(c)).filter(r => r.kind === 'wait settled');
    strictEqual(settled.length, 1);
    strictEqual(settled[0]!.settled, 'waiting');
    const committed = got.events.find(e => e.kind === 'commit' && parse(e.commit).some(r => r.kind === 'wait settled'));
    ok(committed !== undefined && committed.at >= deadline, 'the timer cannot settle before its deadline');
    ok(got.events.some(e => e.kind === 'delivery' && e.token === glanceToken), 'the admitted request is answered');
    return got;
  }
  const clean = await judged([]);
  const cuts = boundaries(clean.events);
  ok(cuts.some(e => e.boundary.class === 'time'), 'the clean run reaches a real deadline');
  const report = coverageTable("B20", "admitted glance timer", line => t.diagnostic(line));
  let singles = 0, doubles = 0;
  for (const first of cuts.flatMap(e => faultsAt(e.boundary, true))) {
    const once = await judged([first]); singles++; report.count(once.recorded);
    for (const second of continuation(once.events, first, true)) {
      const twice = await judged([first, second]); doubles++; report.count(twice.recorded);
    }
  }
  ok(singles > 0 && doubles > 0);
  report.finish();
  t.diagnostic('B20 | admitted glance clock matrix | ' + singles + ' single, ' + doubles + ' second faults');
});



/** M1.25o B20: the fresh ask mechanism in M1.15o/M1.15's waits
 * binding. Its earlier waiting step is already durable; a new token opens
 * its own ledger-only wait. The request remains open until that wait's
 * timer supplies its receipt. Neither the seed nor the timer alone earns
 * credit for the wait-opened commit. */
test('M1.25o B20: fresh ask opens its own wait, every cut and recovery', async t => {
  const seedStore = await seed('glance-timer');
  const start = Date.parse('2026-12-08T06:02:00Z');
  const clock = new FakeClock(start);
  const seeded = await openEngine(options(seedStore, clock, { arm: at => clock.arm(at), disarm: () => clock.disarm(), onWake() {} }));
  await seeded.loop.whenIdle();
  seeded.loop.halt(new Error('the earlier glance has settled waiting'));
  const initial = await seedStore.commits(1, (await seedStore.head()).commit);
  ok(initial.flatMap(parse).some(r => r.kind === 'receipt' && r.token === glanceToken && r.answer === 'waiting'));
  const token = 'matrix-fresh-ask-0001';
  const request = { kind: 'request', sender: NARRATOR, generation: 1, token, operation: GLANCE_OPERATION, payload: '{}' } as const;
  const answer: Answer = { kind: 'reply', body: canonical({ answer: 'waiting', batches: [], refers: [1] }) };
  const digest = (s: string) => createHash('sha256').update(s).digest('hex');
  const admission = { kind: 'admission', token, sender: NARRATOR, generation: 1, operation: GLANCE_OPERATION, digest: digest(canonical({ operation: GLANCE_OPERATION, payload: {} })), request: {} };
  const commit = (n: number, drafts: readonly Record<string, unknown>[]): StoredCommit => {
    const records = drafts.map((r, i) => ({ text: canonical({ ...r, position: { commit: n, at: 1, n: i } }) }));
    return { commit: n, entries: [], records, row: { text: canonical({ commit: n, entries: [], records: records.map(r => digest(r.text)) }) } };
  };
  async function execute(faults: readonly Fault[], reference: boolean) {
    const store = new MemoryStore(GENESIS);
    for (const c of initial) await store.commit(c);
    const schedule: Schedule = {
      start, until: 1_000_000, seed: '1', latency: Array.from({ length: 100 }, () => 1),
      ties: ['store', 'time', 'input'],
      inputs: [100, 300_000, 600_000, 900_000].map(at => ({ at, kind: 'arrival' as const, arrival: request })),
      faults,
    };
    const engine = async (ports: Ports) => {
      if (reference) {
        let failed = false, settled = false, due: number | undefined;
        let error: unknown;
        let waiters: ((a: Answer) => void)[] = [];
        let cursor = 0;
        const append = async (drafts: readonly Record<string, unknown>[]) => {
          // The opening reads the durable prefix; phase 3 hands in its
          // due timer before releasing held arrivals. Maintain the
          // reference's own commit cursor, with no extra asynchronous
          // store read inserted between hand-in and that release.
          await ports.store.commit(commit(cursor + 1, drafts));
          cursor++;
        };
        const timer = async () => {
          if (failed || settled || due === undefined) return;
          if (ports.clock.now() < due) { await ports.clock.arm(due); return; }
          try {
            await append([{ kind: 'wait settled', token, settled: 'waiting' },
              { kind: 'receipt', token, generation: 1, as_of: 1, answer: 'waiting', refers: [1] }]);
            settled = true;
            await ports.clock.disarm();
            for (const resolve of waiters.splice(0)) resolve(answer);
          } catch (cause) {
            if (!(cause instanceof WriteFailed)) throw cause;
            failed = true;
          }
        };
        const wake = () => { void timer().catch(cause => { error = cause; }); };
        async function open() {
          for (;;) {
            const head = await ports.store.head();
            const rows = (await ports.store.commits(1, head.commit)).flatMap(parse);
            const life = rows.filter(r => r.kind === 'opening').length + 1;
            cursor = head.commit;
            const wait = rows.find(r => r.kind === 'wait opened' && r.token === token);
            due = wait === undefined ? undefined : Date.parse(String(wait.deadline));
            settled = rows.some(r => r.kind === 'receipt' && r.token === token);
            try {
              await append([{ kind: 'opening', generation: 1, life, release: RELEASE }]);
              failed = false;
              waiters = [];
              break;
            } catch (cause) {
              if (!(cause instanceof WriteFailed)) throw cause;
            }
          }
          ports.clock.onWake(wake);
          // A standalone ask's wait is phase 3, not phase 2.
          wake();
        }
        await open();
        ports.transport.serve({ connected() {}, async arrive(a) {
          if (error !== undefined) throw error;
          if (failed) await open();
          deepStrictEqual(a, request);
          if (settled) return answer;
          if (due === undefined) {
            const deadline = ports.clock.now() + 90_000;
            await ports.clock.arm(deadline);
            try {
              await append([admission, { kind: 'wait opened', token, occasion: GLANCE_OCCASION, step: 1, deadline: new Date(deadline).toISOString() }]);
              due = deadline;
            } catch (cause) {
              if (!(cause instanceof WriteFailed)) throw cause;
              failed = true;
              return { kind: 'status', status: 'engine-fault' };
            }
          }
          return settled ? answer : new Promise<Answer>(resolve => { waiters.push(resolve); });
        } });
        return;
      }
      let life: Life<Item> | undefined;
      let desk: RequestDesk;
      const fresh: OperationHandler = {
        render: glanceOperation.render,
        serve: async context => {
          strictEqual(context.request.token, token);
          await context.write({ wait: { occasion: GLANCE_OCCASION, step: 1 }, written: '2026-12-08T07:00:00Z' });
        },
      };
      async function open() {
        for (;;) {
          desk = new RequestDesk({ writer: { write: ({ written: _written, ...order }) => life!.request(order) },
            generation: () => 1, operations: new Map([[GLANCE_OPERATION, fresh]]) });
          try {
            life = await openEngine(options(ports.store, ports.clock, ports.clock, { requests: desk }));
            return;
          } catch (cause) {
            if (!(cause instanceof EngineFault && cause.cause instanceof WriteFailed)) throw cause;
          }
        }
      }
      await open();
      ports.transport.serve({ connected() {}, async arrive(a) {
        if (life!.loop.stopped) await open();
        ok(a.kind === 'request');
        return desk.request(a);
      } });
    };
    const harness = new Harness({ store, schedule, engine });
    await harness.run();
    reached(harness.events, harness.recorded, faults);
    return { events: harness.events, recorded: harness.recorded, store: await store.commits(1, (await store.head()).commit), alive: harness.alive };
  }
  async function judged(faults: readonly Fault[]) {
    const want = await execute(faults, true).catch(cause => { throw new Error('reference fresh ask: ' + canonical(faults), { cause }); });
    const got = await execute(faults, false).catch(cause => { throw new Error('engine fresh ask: ' + canonical(faults), { cause }); });
    deepStrictEqual(got, want, canonical(faults));
    ok(got.alive);
    deepStrictEqual(got.store.slice(0, initial.length), initial);
    const rows = got.store.flatMap(parse).filter(r => r.token === token);
    deepStrictEqual(rows.map(r => r.kind), ['admission', 'wait opened', 'wait settled', 'receipt'], canonical(faults));
    const opened = got.events.find(e => e.kind === 'commit' && parse(e.commit).some(r => r.kind === 'wait opened' && r.token === token));
    ok(opened?.kind === 'commit' && opened.commit.entries.length === 0);
    const openingCall = got.events.findLast(e => e.kind === 'boundary' && e.boundary.class === 'store' && e.boundary.moment === 'before call' && got.events.indexOf(e) < got.events.indexOf(opened));
    ok(openingCall !== undefined);
    strictEqual(Date.parse(String(rows[1]!.deadline)), openingCall.at + 90_000);
    const settled = got.events.find(e => e.kind === 'commit' && parse(e.commit).some(r => r.kind === 'wait settled' && r.token === token));
    ok(settled !== undefined && settled.at >= Date.parse(String(rows[1]!.deadline)));
    ok(got.events.some(e => e.kind === 'delivery' && e.token === token && deepReply(e.body)));
    return got;
  }
  function deepReply(body: Answer | string | object) {
    return typeof body === 'object' && 'kind' in body && body.kind === 'reply' && 'body' in body && body.body === canonical({ answer: 'waiting', batches: [], refers: [1] });
  }
  const clean = await judged([]);
  const cuts = boundaries(clean.events);
  ok(cuts.some(e => e.boundary.class === 'time'));
  const report = coverageTable('B20', 'fresh ask admission and wait', line => t.diagnostic(line));
  let singles = 0, doubles = 0;
  for (const first of cuts.flatMap(e => faultsAt(e.boundary, true))) {
    const once = await judged([first]); singles++; report.count(once.recorded);
    for (const second of continuation(once.events, first, true)) {
      const twice = await judged([first, second]); doubles++; report.count(twice.recorded);
    }
  }
  ok(singles > 0 && doubles > 0);
  report.finish();
  t.diagnostic('B20 | fresh ask | ' + singles + ' single, ' + doubles + ' second faults');
});

/** M1.25o B20: M1.18i's already-owed pass, with the actual supervisor
 * delivery path. A disconnect proves nothing; only the exact live run's
 * exit counts. A second engine kill must not turn interruption into failure.
 * The input script supplies at most one confirmed death, so this is not
 * the pass's second-failure/empty-batch case. */
for (const mode of ['supervisor', 'submission'] as const) test('M1.25o B20: pass restart and ' + mode + ' matrix', async t => {
  const seeded = await seed('pass');
  const initial = await seeded.commits(1, (await seeded.head()).commit);
  const at = Date.parse('2026-12-08T07:00:00Z');
  const reported: Run = { generation: 1, key: PASS, life: 2, n: 1 };
  const hash = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
  const recordCommit = (commit: number, drafts: readonly Record<string, unknown>[]): StoredCommit => {
    const records = drafts.map((draft, n) => ({ text: canonical({ ...draft, position: { commit, at: 1, n } }) }));
    return { commit, records, entries: [], row: { text: canonical({ commit, entries: [], records: records.map(r => hash(r.text)) }) } };
  };
  const status = { kind: 'status', sender: NARRATOR, token: 'matrix-pass-status-1', generation: 1 } as const;
  const refused = { refused: [{ code: 'made-up', path: '/items/0', stands_if: 'a scripted refusal' }] };
  const refusal: Answer = { kind: 'reply', body: canonical(refused) };
  const sub = (ordinal: number) => {
    const payload = { from: { run: reported, ordinal }, items: [{ opaque: true }] };
    return { kind: 'request', sender: PREPARER, generation: 1, token: submissionToken(reported, ordinal), operation: 'submission', payload: canonical(payload) } as const;
  };
  // Five distinct refusals, with the fourth and fifth resent. The fifth,
  // and only the fifth, fails the live attempt atomically with its receipt.
  const submissions = [1, 2, 3, 4, 4, 5, 5].map((ordinal, i) => ({ at: 20 + i * 20, kind: 'arrival' as const, arrival: sub(ordinal) }));
  async function execute(faults: readonly Fault[], model: boolean) {
    const store = new MemoryStore(GENESIS);
    for (const c of initial) await store.commit(c);
    const schedule: Schedule = {
      start: at, until: faults.length === 2 ? 2500 : 2000, seed: '1', latency: Array.from({length: 100}, () => 1), ties: ['store', 'time', 'input'],
      inputs: [
        ...(mode === 'supervisor' ? [
          { at: 100, kind: 'report' as const, report: { kind: 'lost' as const, run: reported } },
          { at: 200, kind: 'report' as const, report: { kind: 'exited' as const, run: reported } },
        ] : submissions),
        ...[500, 1000, 1500].map(at => ({ at, kind: 'arrival' as const, arrival: status })),
        // Once both scheduled faults have happened, make a fault-free
        // recovery probe, even if the final fault stopped the writer on
        // the last input. No probe boundaries enter clean/single sweeps.
        ...(faults.length === 2 ? [{ at: 2200, kind: 'arrival' as const, arrival: status }] : []),
      ], faults,
    };
    const engine = async (ports: Ports) => {
      const publish = (run: Run) => {
        ports.supervisor.start(run);
        ports.transport.send(PREPARER, canonical({ run }));
      };
      if (model) {
        let active: Run | undefined;
        let life = 0, failures = 0;
        let failed = false;
        let pending: Promise<void> | undefined, starting: Promise<void> | undefined, fault: unknown;
        const append = async (drafts: readonly Record<string, unknown>[]) => {
          const head = await ports.store.head();
          await ports.store.commit(recordCommit(head.commit + 1, drafts));
        };
        const start = async () => {
          const run = { generation: 1, key: PASS, life, n: failures + 1 };
          const deadline = new Date(ports.clock.now() + 5 * 60_000).toISOString();
          await append([{ kind: 'run started', run, occasion_kind: 'the pass', as_of: 1, deadline }]);
          active = run;
          publish(run);
        };
        async function open() {
          for (;;) {
            const head = await ports.store.head();
            const rows = (await ports.store.commits(1, head.commit)).flatMap(c => parse(c));
            life = rows.filter(r => r.kind === 'opening').length + 1;
            failures = rows.filter(r => r.kind === 'run ended' && r.outcome === 'failed').length;
            const last = rows.filter(r => r.kind === 'run started' || r.kind === 'run ended').at(-1);
            const before = last?.kind === 'run started' ? last.run as Run : undefined;
            try {
              await append([{ kind: 'opening', generation: 1, life, release: RELEASE },
                ...(before === undefined ? [] : [{ kind: 'run ended', run: before, outcome: 'interrupted' }])]);
              active = undefined; failed = false;
              break;
            } catch (error) {
              if (!(error instanceof WriteFailed)) throw error;
            }
          }
          // Phase 3 starts the owed run without holding an unknown status
          // question behind its commit. A supervisor report, unlike status,
          // is ordered with the writer's work.
          starting = start().catch(error => {
            if (!(error instanceof WriteFailed)) { fault = error; return; }
            failed = true;
          });
        }
        const report = async (r: import('../../src/core/ports/supervisor.ts').SupervisorReport) => {
          if (starting !== undefined) await starting;
          if (failed || r.kind !== 'exited' || active === undefined || canonical(r.run) !== canonical(active)) return;
          try {
            await append([{ kind: 'run ended', run: active, outcome: 'failed', failure: 'preparer died' }]);
            active = undefined; failures++;
            await start();
          } catch (error) {
            if (!(error instanceof WriteFailed)) throw error;
            failed = true;
          }
        };
        await open();
        ports.supervisor.onReport(r => { pending = report(r).catch(error => { fault = error; }); });
        ports.transport.serve({ connected() {}, async arrive(a) {
          if (pending !== undefined) await pending;
          if (fault !== undefined) throw fault;
          if (failed) await open();
          if (a.kind === 'status') {
            deepStrictEqual(a, status);
            return { kind: 'token', state: 'unknown' };
          }
          ok(a.kind === 'request' && mode === 'submission');
          const payload = JSON.parse(a.payload) as { from: { run: Run; ordinal: number }; items: { opaque: boolean }[] };
          deepStrictEqual(a, sub(payload.from.ordinal));
          const head = await ports.store.head();
          const rows = (await ports.store.commits(1, head.commit)).flatMap(parse);
          // A durable receipt wins before the live-attempt check (section 5).
          if (rows.some(r => r.kind === 'receipt' && r.token === a.token)) return refusal;
          if (active === undefined || canonical(active) !== canonical(payload.from.run)) return { kind: 'status', status: 'attempt-closed' };
          const distinct = new Set(rows.filter(r => r.kind === 'admission' && r.operation === 'submission')
            .map(r => r.request as { from: { run: Run; ordinal: number } })
            .filter(r => canonical(r.from.run) === canonical(active)).map(r => r.from.ordinal));
          distinct.add(payload.from.ordinal);
          const fifth = distinct.size === 5;
          try {
            await append([
              { kind: 'admission', token: a.token, sender: PREPARER, generation: 1, operation: 'submission', digest: hash(canonical({ operation: 'submission', payload })), request: payload },
              ...(fifth ? [{ kind: 'run ended', run: active, outcome: 'failed', failure: 'submissions refused' }] : []),
              { kind: 'receipt', token: a.token, generation: 1, as_of: 1, answer: 'refused', reply: refused },
            ]);
            if (fifth) {
              active = undefined; failures++;
              starting = start().catch(cause => {
                if (!(cause instanceof WriteFailed)) { fault = cause; return; }
                failed = true;
              });
            }
            return refusal;
          } catch (cause) {
            if (!(cause instanceof WriteFailed)) throw cause;
            failed = true;
            return { kind: 'status', status: 'engine-fault' };
          }
        } });
        return;
      }
      let life: Life<Item> | undefined;
      let desk: RequestDesk;
      const submission: OperationHandler = {
        parties: ['preparer'],
        gate: request => {
          const { from } = request.payload as unknown as { from: { run: Run; ordinal: number } };
          return life!.occasions.admit(from.run, from.ordinal).as === 'attempt-closed' ? 'attempt-closed' : undefined;
        },
        serve: async context => {
          const { from } = context.request.payload as unknown as { from: { run: Run; ordinal: number } };
          const l = life!;
          const failure = l.occasions.onRefused(from.run, from.ordinal);
          await context.write({ records: failure?.records ?? [], settle: { answer: 'refused', reply: refused }, written: '2026-12-08T07:00:00Z' });
          // This made-up submission operation is the preparer binding,
          // not M3's actual adjudicator. The writer takes the owed start
          // as it does after a supervisor failure.
          if (failure !== undefined) l.loop.add({ kind: 'owed', at: ports.clock.now(), entry: 1, occasion: PASS, start: true });
        },
        render: r => canonicalJson(r.reply as Json),
      };
      async function open() {
        for (;;) {
          desk = new RequestDesk({ writer: { write: ({ written: _written, ...order }) => life!.request(order) }, generation: () => 1, operations: new Map([['submission', submission]]) });
          try {
            life = await openEngine(options(ports.store, ports.clock, ports.clock, {
              requests: desk, onRunStarted: publish,
            }));
            return;
          } catch (error) {
            if (!(error instanceof EngineFault && error.cause instanceof WriteFailed)) throw error;
          }
        }
      }
      await open();
      ports.supervisor.onReport(r => { if (!life!.loop.stopped) life!.report(r); });
      ports.transport.serve({ connected() {}, async arrive(a) {
        if (life!.loop.stopped) await open();
        if (a.kind === 'status') return desk.status(a);
        ok(a.kind === 'request');
        return desk.request(a);
      } });
    };
    const harness = new Harness({ store, schedule, engine });
    await harness.run();
    reached(harness.events, harness.recorded, faults);
    return { events: harness.events, recorded: harness.recorded, store: await store.commits(1, (await store.head()).commit), alive: harness.alive };
  }
  async function judged(faults: readonly Fault[]) {
    const want = await execute(faults, true).catch(cause => { throw new Error('reference: ' + canonical(faults), { cause }); });
    const got = await execute(faults, false).catch(cause => { throw new Error('engine: ' + canonical(faults), { cause }); });
    deepStrictEqual(got, want, canonical(faults));
    ok(got.alive);
    deepStrictEqual(got.store.slice(0, initial.length), initial);
    const rows = got.store.flatMap(c => parse(c));
    const counted = rows.filter(r => r.kind === 'run ended' && r.outcome === 'failed');
    ok(counted.length <= 1);
    for (const r of counted) {
      deepStrictEqual([r.run, r.failure], [reported, mode === 'supervisor' ? 'preparer died' : 'submissions refused']);
      if (mode === 'submission') {
        const failureCommit = got.store.find(c => parse(c).some(x => x.kind === 'run ended' && x.failure === 'submissions refused'));
        ok(failureCommit && parse(failureCommit).some(x => x.kind === 'receipt' && x.token === sub(5).token && x.answer === 'refused'));
        for (const ordinal of [1, 2, 3, 4, 5]) strictEqual(rows.filter(x => x.kind === 'receipt' && x.token === sub(ordinal).token).length, 1);
      }
    }
    const last = rows.filter(r => r.kind === 'run started' || r.kind === 'run ended').at(-1);
    strictEqual(last?.kind, 'run started', canonical({ faults, last, events: got.events.slice(-20) }));
    return got;
  }
  const clean = await judged([]);
  const cuts = boundaries(clean.events);
  if (mode === 'supervisor') deepStrictEqual(cuts.filter(e => e.boundary.class === 'supervisor').map(e => e.boundary.moment), ['disconnected', 'exited']);
  else {
    const rows = clean.store.slice(initial.length).flatMap(parse);
    strictEqual(rows.filter(r => r.kind === 'receipt' && r.answer === 'refused').length, 5);
    strictEqual(rows.filter(r => r.kind === 'run ended' && r.failure === 'submissions refused').length, 1);
    ok(cuts.some(e => e.boundary.class === 'arrive' && e.boundary.message === 'submission'));
  }
  const report = coverageTable("B20", "pass " + mode, line => t.diagnostic(line));
  let singles = 0, doubles = 0;
  for (const first of cuts.flatMap(e => faultsAt(e.boundary, false))) {
    const once = await judged([first]); singles++; report.count(once.recorded);
    for (const second of continuation(once.events, first, false)) {
      const twice = await judged([first, second]); doubles++; report.count(twice.recorded);
    }
  }
  ok(singles > 0 && doubles > 0);
  report.finish();
  t.diagnostic('B20 | pass ' + mode + ' | ' + singles + ' single, ' + doubles + ' second faults');
});
