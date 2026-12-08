// M1.18i: the engine's whole opening (`openEngine`, phases 1 to 3), bound to M1.18og's opening recovery oracle
// (test/oracles/opening-recovery-vectors.ts) through the conformance harness's ports, for the fixtures M1 has what
// they need: P8-L5's idle opening and its running pass (I2).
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
//      five minutes after the harness's time at a hand-in of the engine that wrote it;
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
// Left to M1.18j: ruling #27's glance settlement and the due glance's opening. Left to M3: the long `next` (F4)
// and P8-L12's admissions (F1, F7), which need a `next`'s stages.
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
import type { Run } from '../../src/core/ports/supervisor.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { Harness, type Fault, type Observed, type Ports, type Schedule } from '../support/harness.ts';
import { checkOpening, kills, occasion, openingBoundaries, prefix, type Fixture, type OpeningOutcome } from '../oracles/opening-recovery-vectors.ts';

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
  await life.loop.whenIdle();
  life.loop.halt(new Error('the seed is written'));
  return store;
}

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
  throw new Error(`an engine record the oracle's labels don't map: ${canonicalJson(record as never)}`);
}

function project(f: Fixture, c: StoredCommit): StoredCommit {
  const records = c.records.map((r) => JSON.parse(r.text) as Record<string, unknown>);
  for (const r of records) if (r['kind'] === 'run started') cutoffs.set(canonicalJson(r['run'] as never), Number(r['as_of']));
  return {
    ...c,
    entries: c.entries.map((e) => ({ ...e, text: JSON.stringify(String((JSON.parse(e.text) as { payload: { text: string } }).payload.text)) })),
    records: records.map((r) => ({ text: JSON.stringify(label(f, r)) })),
  };
}
const projectEvent = (f: Fixture, e: Observed): Observed =>
  e.kind === 'commit' ? { ...e, commit: project(f, e.commit) }
  : e.kind === 'run' ? { ...e, run: { ...e.run, key: e.run.key === PASS ? occasion(f) : `unmapped ${e.run.key}` } }
  : e;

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
async function engineUnderTest(f: Fixture, faults: readonly Fault[]): Promise<Outcome> {
  const store = await seed(f);
  cutoffs.clear();
  const seeded = await store.commits(1, (await store.head()).commit);
  const labels = seeded.map((c) => project(f, c));
  deepStrictEqual(labels.map((c) => ({ entries: c.entries.map((e) => JSON.parse(e.text) as string), records: c.records.map((r) => JSON.parse(r.text) as string) })), prefix(f), 'the seed is the fixture\'s prefix');
  const schedule: Schedule = { start: Date.parse('2026-12-08T07:00:00Z'), until: 2000, latency: Array.from({ length: 100 }, () => 1), ties: ['store', 'time', 'input'], seed: '1', inputs: [], faults };
  const notices: Raised[] = [];
  let harness!: Harness;
  const engine = async (ports: Ports): Promise<void> => {
    const at = (moment: string): boolean => harness.boundary({ class: 'opening', moment }) === 'go';
    if (!at('acquired')) return never();
    const milestones = new Milestones(ports.store, at);
    const life: Life<Item> = await openEngine(options(milestones, ports.clock, ports.clock, {
      onRunStarted: (run) => ports.supervisor.start(run),
      sendNotice: (r) => void notices.push(r),
    }));
    ports.supervisor.onReport((r) => life.report(r));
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
 * I2): the expectations are built here from the fixture and the harness's trace. Every problem is named.
 */
function recoveryProblems(f: Fixture, o: Outcome): string[] {
  const problems: string[] = [];
  const { events, store } = o.raw;
  if (!o.alive) problems.push('the last engine is not alive');
  if (store.length < o.seeded.length || !same(store.slice(0, o.seeded.length), o.seeded)) problems.push('the seeded prefix changed');
  if (o.notices.length > 0) problems.push(`${o.notices.length} ledger-raised notices sent`);
  const observed = events.flatMap((e) => (e.kind === 'commit' ? [e] : []));
  for (const e of observed) if (!same(e.commit, store[e.commit.commit - 1])) problems.push(`the observed write of commit ${e.commit.commit} differs from the store`);
  const at = o.seeded.flatMap((c) => c.entries).at(-1)?.seq ?? 0;
  let life = 1;
  let active: Run | undefined = f === 'pass' ? { generation: 1, key: PASS, life: 1, n: 1 } : undefined;
  const lifeEngine = new Map<number, number>();
  for (const c of store.slice(o.seeded.length)) {
    const records = parse(c);
    if (c.entries.length > 0) problems.push(`commit ${c.commit} writes entries`);
    if (records.some((r) => r['kind'] === 'opening')) {
      life++;
      const want: Record<string, unknown>[] = [{ kind: 'opening', generation: 1, life, release: RELEASE, position: { commit: c.commit, at, n: 0 } }];
      if (active !== undefined) want.push({ kind: 'run ended', run: active, outcome: 'interrupted', position: { commit: c.commit, at, n: 1 } });
      if (!same(records, want)) problems.push(`commit ${c.commit}: ${canonicalJson(records as Json)} is not ${canonicalJson(want as unknown as Json)}`);
      active = undefined;
      const seen = observed.find((e) => e.commit.commit === c.commit);
      if (seen !== undefined) lifeEngine.set(life, seen.engine);
      continue;
    }
    if (records.length === 1 && records[0]!['kind'] === 'run started' && f === 'pass' && active === undefined) {
      const run: Run = { generation: 1, key: PASS, life, n: 1 };
      const deadline = String(records[0]!['deadline']);
      const engine = lifeEngine.get(life);
      const handed = events.filter((e) => e.engine === engine && e.kind === 'boundary' && e.boundary.class === 'store' && e.boundary.moment === 'before call').map((e) => e.at);
      if (!handed.some((t) => new Date(t + RUN_MINUTES * 60_000).toISOString() === deadline)) problems.push(`commit ${c.commit}: deadline ${deadline} is no hand-in's five minutes on`);
      const want = [{ kind: 'run started', run, occasion_kind: 'the pass', as_of: 1, deadline, position: { commit: c.commit, at, n: 0 } }];
      if (!same(records, want)) problems.push(`commit ${c.commit}: ${canonicalJson(records as Json)} is not ${canonicalJson(want as unknown as Json)}`);
      active = run;
      continue;
    }
    problems.push(`commit ${c.commit}: unexpected ${canonicalJson(records as Json)}`);
  }
  if (life === 1) problems.push('no opening is durable');
  if (f === 'pass' && (active === undefined || active.life !== life)) problems.push(`the pass is not running in the last life (${life})`);
  if (f === 'idle' && active !== undefined) problems.push('a run in the idle book');
  // The milestones, per engine: in order, none skipped; no write before *checked*; the first write the opening
  // commit; any other write after *rebuilt*; the last engine reaches *open*.
  const engines = [...new Set(events.map((e) => e.engine))];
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
    if (id === engines.at(-1) && ms.at(-1) !== 'open') problems.push(`engine ${id}, the last, did not reach open`);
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

for (const f of ['idle', 'pass'] as const) test(`M1.18i: P8-L5's ${f} fixture, killed at every boundary of its opening (both outcomes in the store), then at every boundary of the opening after it`, async (t) => {
  const first = await engineUnderTest(f, []);
  deepStrictEqual(recoveryProblems(f, first), [], `${f}: clean`);
  let singles = 0, doubles = 0;
  const moments = new Set<string>();
  for (const a of openingBoundaries(first, 1).flatMap(kills)) {
    const once = await engineUnderTest(f, [a]);
    deepStrictEqual(recoveryProblems(f, once), [], `${f}: killed at ${canonicalJson(a as never)}`);
    deepStrictEqual((JSON.parse(once.recorded) as Schedule).faults, [a], 'the fault was reached');
    moments.add(`${a.boundary.class}:${a.boundary.moment}`);
    singles++;
    const next = once.raw.events.find((e) => e.engine > 1)?.engine;
    ok(next !== undefined, 'a next opening');
    for (const b of openingBoundaries(once, next).flatMap(kills)) {
      const twice = await engineUnderTest(f, [a, b]);
      deepStrictEqual(recoveryProblems(f, twice), [], `${f}: killed at ${canonicalJson(a as never)}, then ${canonicalJson(b as never)}`);
      deepStrictEqual((JSON.parse(twice.recorded) as Schedule).faults, [a, b], 'both faults were reached');
      doubles++;
    }
  }
  t.diagnostic(`${f}: ${singles} single kills, ${doubles} double`);
  for (const m of ['opening:acquired', 'opening:checked', 'opening:opened', 'opening:rebuilt', 'opening:open', 'store:before call', 'store:in the store', 'store:reported']) ok(moments.has(m), `${f}: no kill at ${m}`);
  ok(doubles > singles, `${f}: ${singles} single, ${doubles} double`);
});

test('M1.18i: the projection refuses an engine record the oracle has no label for', () => {
  let thrown: unknown;
  try { label('idle', { kind: 'admission', position: { commit: 1, at: 0, n: 0 } }); } catch (e) { thrown = e; }
  ok(thrown instanceof Error && /don't map/.test(thrown.message));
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
