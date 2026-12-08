// M1.18i: the engine's whole opening (`openEngine`, phases 1 to 3), bound to M1.18og's opening recovery oracle
// (test/oracles/opening-recovery-vectors.ts) through the conformance harness's ports, for the fixtures M1 has what
// they need: P8-L5's idle opening and its running pass, each opened twice, with a kill at every boundary of each
// opening (I2). The oracle's checks run unchanged on what the engine wrote and what crossed the ports.
//
// The oracle reads commits as labels, a lossless projection it names "not a ledger schema". This binding projects
// the engine's actual records onto them and refuses any record it can't map, so nothing the engine writes is
// hidden from the checks:
//
// - *opening* is `opening|<life>`; *run started* is `start|<fixture>|<n>|<life>|<cutoff>`; *run ended*
//   `interrupted` is `interrupted|<that run>`. A book entry is its text. Anything else fails the binding.
// - The occasion is the engine's own key (a pass, `PASS`), named by the fixture's key in the projection, so the
//   oracle's supervisor check sees the run the engine actually launched.
//
// The engine carries no fault hooks. An opening's milestones are read where it crosses the store port: *checked*
// as it hands phase 1's commit to the store (every check is done before it writes, section 9), *opened* once that
// commit is durable, *rebuilt* before any later commit or once the opening returns, whichever is first (phase 2
// has rebuilt every view before phase 3 writes), and *open* once `openEngine` has returned its life and that
// life's loop has gone idle, phase 3's owed starts durable (the oracle's *open* follows them). A kill at any of
// them is a kill of the engine there: it is never answered again.
//
// Left to M1.18j: ruling #27's glance settlement, which needs the request desk on the harness's transport. Left to
// M3: the long `next` (F4) and P8-L12's admissions (F1, F7), which need a `next`'s stages.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { openEngine, type EngineOpening, type Life } from '../../src/core/engine-opening.ts';
import type { Item } from '../../src/core/order.ts';
import { buildRelease, type Bundle } from '../../src/core/opening.ts';
import type { Head, Store, StoredCommit } from '../../src/core/ports/store.ts';
import type { Run } from '../../src/core/ports/supervisor.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { Harness, type Observed, type Ports, type Schedule } from '../support/harness.ts';
import { checkOpening, kills, occasion, openingBoundaries, prefix, type Fixture, type OpeningUnderTest } from '../oracles/opening-recovery-vectors.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const RELEASE = 'ab'.repeat(32);
const DAY = { day: '1495-09-16' };
const GENESIS = canonicalJson({ campaign: 'opening-test' });
const PASS = canonicalJson(['pass', 'summer']);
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

/** The oracle's label of one of the engine's records, or a refusal: nothing unmapped may pass (the oracle's rule). */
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
/** Each run's cutoff, from its start: an *interrupted* names the run, and the oracle's label carries its cutoff. */
const cutoffs = new Map<string, number>();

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

/** The store port as the engine sees it, naming the opening's milestones as the engine crosses it. */
class Milestones implements Store {
  readonly #store: Store;
  readonly #at: (moment: string) => boolean;
  #commits = 0;
  #rebuilt = false;
  constructor(store: Store, at: (moment: string) => boolean) { this.#store = store; this.#at = at; }
  genesis(): Promise<string> { return this.#store.genesis(); }
  head(): Promise<Head> { return this.#store.head(); }
  commits(from: number, to: number): Promise<StoredCommit[]> { return this.#store.commits(from, to); }
  tails() { return this.#store.tails(); }
  /** Phase 2 has rebuilt every view: before phase 3's first write, or once the opening returns. */
  rebuilt(): boolean {
    if (this.#rebuilt) return true;
    this.#rebuilt = true;
    return this.#at('rebuilt');
  }
  async commit(plan: Parameters<Store['commit']>[0]): Promise<Head> {
    const n = ++this.#commits;
    if (n === 1 && !this.#at('checked')) return never();
    if (n > 1 && !this.rebuilt()) return never();
    const head = await this.#store.commit(plan);
    if (n === 1 && !this.#at('opened')) return never();
    return head;
  }
}

/** One of M1.18og's fixtures, the engine opened on it under the harness with these faults, each life to phase 3. */
const engineUnderTest: OpeningUnderTest = async (f, faults) => {
  const store = await seed(f);
  cutoffs.clear();
  const seeded = (await store.commits(1, (await store.head()).commit)).map((c) => project(f, c));
  deepStrictEqual(seeded.map((c) => ({ entries: c.entries.map((e) => JSON.parse(e.text) as string), records: c.records.map((r) => JSON.parse(r.text) as string) })), prefix(f), 'the seed is the fixture\'s prefix');
  const schedule: Schedule = { start: Date.parse('2026-12-08T07:00:00Z'), until: 2000, latency: Array.from({ length: 100 }, () => 1), ties: ['store', 'time', 'input'], seed: '1', inputs: [], faults };
  let harness!: Harness;
  const engine = async (ports: Ports): Promise<void> => {
    const at = (moment: string): boolean => harness.boundary({ class: 'opening', moment }) === 'go';
    if (!at('acquired')) return never();
    const milestones = new Milestones(ports.store, at);
    let life: Life<Item> | undefined;
    life = await openEngine(options(milestones, ports.clock, ports.clock, {
      onRunStarted: (run) => ports.supervisor.start(run),
    }));
    ports.supervisor.onReport((r) => life?.report(r));
    // Phase 3's first work, the owed starts, is the loop's: the opening is open once that is durable and the loop
    // has gone idle, not stopped.
    await life.loop.whenIdle();
    if (life.loop.stopped) throw new Error(`the life stopped in phase 3: ${String(life.loop.stopReason)}`);
    if (!milestones.rebuilt()) return never();
    if (!at('open')) return never();
  };
  harness = new Harness({ schedule, store, engine });
  await harness.run();
  const h = await store.head();
  return {
    events: harness.events.map((e) => projectEvent(f, e)),
    store: (await store.commits(1, h.commit)).map((c) => project(f, c)),
    recorded: harness.recorded, alive: harness.alive, devices: harness.devices,
  };
};

/**
 * P8-L5's idle and running-pass openings, as M1.18og's own test opens them: a first opening killed at its *open*
 * boundary, then the next life's (I2: two openings, the pass restarted under each). The oracle counts exactly two
 * openings for these fixtures, so their kills at every other boundary, twice in succession, are its long `next`'s
 * (F4), which is M3's.
 */
for (const f of ['idle', 'pass'] as const) test(`M1.18i: P8-L5's ${f} fixture, opened twice through the engine's whole opening under the harness, passes M1.18og's checks`, async () => {
  const first = await engineUnderTest(f, []);
  ok(first.alive, 'the first opening finished');
  const end = openingBoundaries(first, 1).find((b) => b.class === 'opening' && b.moment === 'open');
  ok(end, 'the first opening reached open');
  const faults = kills(end);
  checkOpening(f, await engineUnderTest(f, faults), faults);
});

test('M1.18i: the projection refuses an engine record the oracle has no label for', () => {
  throws(() => label('idle', { kind: 'admission', position: { commit: 1, at: 0, n: 0 } }), /don't map/);
});

function throws(f: () => unknown, re: RegExp): void {
  let thrown: unknown;
  try { f(); } catch (e) { thrown = e; }
  ok(thrown instanceof Error && re.test(thrown.message), `did not throw ${String(re)}`);
}
