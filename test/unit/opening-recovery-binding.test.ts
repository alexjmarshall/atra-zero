// M1.18i and M1.18j: the engine's whole opening (`openEngine`, phases 1 to 3), bound to M1.18og's opening recovery
// oracle (test/oracles/opening-recovery-vectors.ts) through the conformance harness's ports, for the fixtures M1 has
// what they need: P8-L5's idle opening and its running pass (I2), and ruling #27's glance settled by its timer.
//
// Three observations of each run, none of them the engine's own account:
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
// Left to M1.18k: the glance finding fixture, whose finding (a bare entry settling the wait found) the engine's ledger
// refuses (ledger-fold.ts, "a wait settled found outside its finding's commit": a finding's commit closes its
// occasion), until M1.18oh gives it a lawful finding. Left to M3: the long `next` (F4) and P8-L12's admissions
// (F1, F7), which need a `next`'s stages.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { openEngine, type EngineOpening, type Life } from '../../src/core/engine-opening.ts';
import type { Raised } from '../../src/core/notices.ts';
import type { Item } from '../../src/core/order.ts';
import { buildRelease, type Bundle } from '../../src/core/opening.ts';
import type { Head, Store, StoredCommit, TailReport } from '../../src/core/ports/store.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { requestDigest, type RecordDraft } from '../../src/core/ledger.ts';
import { RequestDesk, type OperationHandler } from '../../src/core/requests.ts';
import type { Run } from '../../src/core/ports/supervisor.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { Harness, type Fault, type Observed, type Ports, type Schedule } from '../support/harness.ts';
import { checkOpening, glanceToken, kills, occasion, openingBoundaries, prefix, receipt, type Fixture, type OpeningOutcome } from '../oracles/opening-recovery-vectors.ts';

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
  const clock = new FakeClock(Date.parse('2026-12-08T06:00:00Z'));
  const wakeUps = { arm: (at: number) => clock.arm(at), disarm: () => clock.disarm(), onWake: () => {} };
  const life = await openEngine(options(store, clock, wakeUps));
  if (f === 'pass') {
    await life.write({ entries: [shown('owed-pass')] });
    // The pass falls due on that entry and its first run starts: running when the engine dies (the fixture's fault).
    life.occasions.owe(PASS, 'the pass', 1);
    await life.write({ records: life.occasions.starting(PASS, 1, life.opened.life, clock.now())! });
  }
  if (f === 'glance-timer') {
    // Ruling #27's glance, admitted and waiting on its own step when the engine dies; its wait's deadline (WAIT_MS)
    // is long past when the harness's engine opens an hour later, so that opening settles it by its timer.
    const admission: RecordDraft = { kind: 'admission', token: glanceToken, sender: NARRATOR, generation: 1, operation: GLANCE_OPERATION, digest: requestDigest(GLANCE_OPERATION, {}), request: {} };
    await life.write({ entries: [shown('waiting-step')], request: glanceToken, records: [admission], wait: { token: glanceToken, occasion: GLANCE_OCCASION } });
  }
  await life.loop.whenIdle();
  life.loop.halt(new Error('the seed is written'));
  return store;
}

/** The glance's sender, as M1.18og's resend names it, and its operation: Part 8's for a glance (the oracle's toy names it `glance`). */
const NARRATOR: Sender = { party: 'narrator', campaign: 'opening-test' };
const GLANCE_OPERATION = 'call';
/** What the glance waits on: an occasion that finds nothing here, so its timer settles it. */
const GLANCE_OCCASION = 'exam-1';

/** Each entry's label, by its seq: a receipt's batches and refers, and a wait's step, name entries by their seq. */
const entryLabels = new Map<number, string>();
const entryLabel = (seq: unknown): string => entryLabels.get(Number(seq)) ?? `unknown entry ${String(seq)}`;

/** Each run's cutoff, from its start: an *interrupted* names the run, and the oracle's label carries its cutoff. */
const cutoffs = new Map<string, number>();

/** The oracle's label of one of the engine's records, or a refusal: no record kind unmapped may pass. */
function label(f: Fixture, record: Record<string, unknown>): string {
  const run = record['run'] as Run | undefined;
  const id = (r: Run, cutoff: number): string => {
    if (r.key !== PASS) throw new Error(`a run of an occasion the fixture doesn't have: ${r.key}`);
    return `${f}|${r.n}|${r.life}|${cutoff}`;
  };
  switch (record['kind']) {
    case 'opening': return `opening|${String(record['life'])}`;
    case 'run started': return `start|${id(run!, Number(record['as_of']))}`;
    case 'run ended': if (record['outcome'] === 'interrupted') return `interrupted|${id(run!, cutoffs.get(canonicalJson(run! as never)) ?? -1)}`;
  }
  // Ruling #27's records, in the glance fixtures only, and only for their glance.
  if (f === 'glance-timer' && record['token'] === glanceToken) switch (record['kind']) {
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
  : e.kind === 'run' ? { ...e, run: { ...e.run, key: e.run.key === PASS ? occasion(f) : `unmapped ${e.run.key}` } }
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
  /** What the harness saw, unprojected. */
  readonly raw: { readonly events: readonly Observed[]; readonly store: readonly StoredCommit[] };
  readonly seeded: readonly StoredCommit[];
  /** Every ledger-raised notice any life sent. */
  readonly notices: readonly Raised[];
}

/** One of M1.18og's fixtures, the engine opened on it under the harness with these faults, each life to phase 3. */
async function engineUnderTest(f: Fixture, faults: readonly Fault[], mutant?: Mutant): Promise<Outcome> {
  const store = await seed(f);
  cutoffs.clear();
  entryLabels.clear();
  const seeded = await store.commits(1, (await store.head()).commit);
  const labels = seeded.map((c) => project(f, c));
  deepStrictEqual(labels.map((c) => ({ entries: c.entries.map((e) => JSON.parse(e.text) as string), records: c.records.map((r) => JSON.parse(r.text) as string) })), prefix(f), 'the seed is the fixture\'s prefix');
  // M1.18og's resend of the glance, at its time: the same request the fixture admitted (its operation Part 8's).
  const inputs: Schedule['inputs'] = f === 'glance-timer' ? [{ at: 1001, kind: 'arrival', arrival: { kind: 'request', sender: NARRATOR, generation: 1, token: glanceToken, operation: GLANCE_OPERATION, payload: '{}' } }] : [];
  const schedule: Schedule = { start: Date.parse('2026-12-08T07:00:00Z'), until: 2000, latency: Array.from({ length: 100 }, () => 1), ties: ['store', 'time', 'input'], seed: '1', inputs, faults };
  const notices: Raised[] = [];
  let harness!: Harness;
  const engine = async (ports: Ports): Promise<void> => {
    const at = (moment: string): boolean => harness.boundary({ class: 'opening', moment }) === 'go';
    if (!at('acquired')) return never();
    const milestones = new Milestones(mutant === undefined ? ports.store : new Mutated(ports.store, mutant), at);
    // The engine's request desk, seeded by the opening and shown each commit it writes: a receipt a wait's settlement
    // writes answers its request (ruling #27). It writes through the life, which a fresh request would need.
    let life: Life<Item> | undefined;
    const desk = new RequestDesk({ writer: { write: ({ written: _written, ...order }) => life!.request(order) }, generation: () => 1, operations: new Map([[GLANCE_OPERATION, glanceOperation]]) });
    life = await openEngine(options(milestones, ports.clock, ports.clock, {
      onRunStarted: (run) => ports.supervisor.start(run),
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
  harness = new Harness({ schedule, store, engine });
  await harness.run();
  const h = await store.head();
  const all = await store.commits(1, h.commit);
  return {
    events: harness.events.map((e) => projectEvent(f, e)),
    store: all.map((c) => project(f, c)),
    recorded: harness.recorded, alive: harness.alive, devices: harness.devices,
    raw: { events: harness.events, store: all }, seeded, notices,
  };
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
  let life = 1;
  let lifeEngine: number | undefined;
  let lastOpeningEngine: number | undefined;
  let lastStartEngine: number | undefined;
  let active: Run | undefined = f === 'pass' ? { generation: 1, key: PASS, life: 1, n: 1 } : undefined;
  const launches: { readonly run: Run; readonly engine: number; readonly after: number }[] = [];
  // Ruling #27: the glance's one settlement, by its timer, with its receipt in the same commit.
  let settlement: { readonly commit: number; readonly engine: number | undefined; readonly life: number } | undefined;
  for (const c of store.slice(o.seeded.length)) {
    const records = parse(c);
    const engine = engineOf.get(c.commit);
    if (f === 'glance-timer' && records.some((r) => r['token'] === glanceToken)) {
      // By its timer: no entries; the receipt's batch and refers its waiting step, as of the book's last entry.
      const position = (n: number) => ({ commit: c.commit, at, n });
      const want = [
        { kind: 'wait settled', token: glanceToken, settled: 'waiting', position: position(0) },
        { kind: 'receipt', token: glanceToken, generation: 1, as_of: at, answer: 'waiting', batches: [at], refers: [at], position: position(1) },
      ];
      if (c.entries.length > 0) problems.push(`commit ${c.commit}: the settlement writes entries`);
      if (!same(records, want)) problems.push(`commit ${c.commit}: ${canonicalJson(records as Json)} is not the settlement ${canonicalJson(want as unknown as Json)}`);
      if (settlement !== undefined) problems.push(`commit ${c.commit}: a second settlement of the glance (the first at commit ${settlement.commit})`);
      if (engine === undefined || engine !== lifeEngine) problems.push(`commit ${c.commit}: the settlement of life ${life} by engine ${String(engine)}, not ${String(lifeEngine)}, which opened it`);
      settlement = { commit: c.commit, engine, life };
      continue;
    }
    if (c.entries.length > 0) problems.push(`commit ${c.commit} writes entries`);
    if (records.some((r) => r['kind'] === 'opening')) {
      life++;
      const want: Record<string, unknown>[] = [{ kind: 'opening', generation: 1, life, release: RELEASE, position: { commit: c.commit, at, n: 0 } }];
      if (active !== undefined) want.push({ kind: 'run ended', run: active, outcome: 'interrupted', position: { commit: c.commit, at, n: 1 } });
      if (!same(records, want)) problems.push(`commit ${c.commit}: ${canonicalJson(records as Json)} is not ${canonicalJson(want as unknown as Json)}`);
      if (engine !== undefined && engine === lifeEngine) problems.push(`commit ${c.commit}: engine ${engine} opened twice`);
      active = undefined;
      lifeEngine = engine;
      lastOpeningEngine = engine;
      continue;
    }
    if (records.length === 1 && records[0]!['kind'] === 'run started' && f === 'pass' && active === undefined) {
      const run: Run = { generation: 1, key: PASS, life, n: 1 };
      const handed = handIn.get(c.commit);
      const deadline = handed === undefined ? 'no hand-in' : new Date(handed + RUN_MINUTES * 60_000).toISOString();
      const want = [{ kind: 'run started', run, occasion_kind: 'the pass', as_of: 1, deadline, position: { commit: c.commit, at, n: 0 } }];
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
  // The glance: settled once, and every reply the transport carried is the one its receipt gives, after the receipt
  // is durable, to its sender; M1.18og's resend at least once.
  const replies = events.flatMap((e) => (e.kind === 'delivery' || e.kind === 'lost' ? [e] : []));
  if (f === 'glance-timer') {
    if (settlement === undefined) problems.push('the glance is not settled');
    const settledAt = events.findIndex((e) => e.kind === 'commit' && e.commit.commit === settlement?.commit);
    const body = canonicalJson({ answer: 'waiting', batches: [at], refers: [at] });
    for (const e of replies) {
      if (e.token !== glanceToken || !same(e.to, NARRATOR) || typeof e.body !== 'object' || e.body.kind !== 'reply' || e.body.body !== body) problems.push(`an answer other than the glance's reply: ${canonicalJson(e as unknown as Json)}`);
      if (settledAt < 0 || events.indexOf(e) < settledAt) problems.push('a reply before the receipt is durable');
    }
    if (!replies.some((e) => e.kind === 'delivery')) problems.push('the resend of the glance is not answered');
  } else if (replies.length > 0) problems.push(`${replies.length} answers sent in the ${f} book`);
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

for (const f of ['idle', 'pass'] as const) test(`M1.18i: P8-L5's ${f} fixture, opened twice through the engine's whole opening under the harness, passes M1.18og's checks and the raw records' own`, async () => {
  const { o, faults } = await openedTwice(f);
  checkOpening(f, o, faults);
  deepStrictEqual(recoveryProblems(f, o), [], f);
});

for (const f of ['idle', 'pass', 'glance-timer'] as const) test(`M1.18i, M1.18j: P8-L5's ${f} fixture, killed at every boundary of its opening (both outcomes in the store), then at every boundary of the opening after it`, async (t) => {
  const first = await engineUnderTest(f, []);
  deepStrictEqual(recoveryProblems(f, first), [], `${f}: clean`);
  let singles = 0, doubles = 0;
  const moments = new Set<string>();
  for (const a of openingBoundaries(first, 1).flatMap(kills)) {
    const once = await engineUnderTest(f, [a]);
    deepStrictEqual(recoveryProblems(f, once), [], `${f}: killed at ${canonicalJson(a as never)}`);
    // M1.18og's checks need nothing of a glance's openings but one (the pass and idle fixtures count theirs).
    if (f === 'glance-timer') checkOpening(f, once, [a]);
    deepStrictEqual((JSON.parse(once.recorded) as Schedule).faults, [a], 'the fault was reached');
    moments.add(`${a.boundary.class}:${a.boundary.moment}`);
    singles++;
    const next = once.raw.events.find((e) => e.engine > 1)?.engine;
    ok(next !== undefined, 'a next opening');
    for (const b of openingBoundaries(once, next).flatMap(kills)) {
      const twice = await engineUnderTest(f, [a, b]);
      deepStrictEqual(recoveryProblems(f, twice), [], `${f}: killed at ${canonicalJson(a as never)}, then ${canonicalJson(b as never)}`);
      if (f === 'glance-timer') checkOpening(f, twice, [a, b]);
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
  const o = await engineUnderTest('glance-timer', [], mutant);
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
    ['the reply to another sender', withReply({ ...reply, to: { party: 'preparer', campaign: 'opening-test' } }), /an answer other than the glance's reply/],
    ['the reply under another token', withReply({ ...reply, token: 'glance-opening-0002' }), /an answer other than the glance's reply/],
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
