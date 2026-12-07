// The engine's opening (src/core/engine-opening.ts), through the real store, writer, phase 1, owed reading,
// waits and writer's loop: a release's correction as phase 3's first commit, then a due glance settled
// *waiting* with its receipt in the same commit (ruling #27); and P8-L5, a kill at every commit boundary of
// the opening and of the recovery after it, the commit durable or lost, after which the next process's
// opening writes nothing twice.
import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { openEngine, type EngineOpening, type Life } from '../../src/core/engine-opening.ts';
import { requestDigest, type RecordDraft } from '../../src/core/ledger.ts';
import { Occasions, RUN_MS } from '../../src/core/occasions.ts';
import { buildRelease, type Bundle } from '../../src/core/opening.ts';
import type { Item } from '../../src/core/order.ts';
import type { WakeUps } from '../../src/core/ports/clock.ts';
import type { CommitPlan, Head } from '../../src/core/ports/store.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { WAIT_MS, WriterKilled } from '../../src/core/writer.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const [A, B] = ['aa', 'bb'].map((x) => x.repeat(32)) as [string, string];
const DAY = { day: '1495-09-16' };
const GLANCE = 'glance-opening-0001';

/** Wake-ups the test fires itself. */
class HarnessWakeUps implements WakeUps {
  readonly #clock: FakeClock;
  #listener: (() => void) | null = null;
  constructor(clock: FakeClock) { this.#clock = clock; }
  arm(at: number): Promise<void> { return this.#clock.arm(at); }
  disarm(): Promise<void> { return this.#clock.disarm(); }
  onWake(listener: () => void): void { this.#listener = listener; }
  fire(): void { this.#listener?.(); }
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

/**
 * A memory store that dies at the `killAt`-th commit handed to it (counting from `arm`): the commit made
 * durable or not, and its report lost either way, which the writer takes as a kill (A72).
 */
class Dying extends MemoryStore {
  #handed = 0;
  #killAt: number | undefined;
  #durable = false;
  arm(killAt: number | undefined, durable: boolean): void {
    this.#handed = 0;
    this.#killAt = killAt;
    this.#durable = durable;
  }
  override async commit(plan: CommitPlan): Promise<Head> {
    if (++this.#handed === this.#killAt) {
      if (this.#durable) await super.commit(plan);
      throw new Error('the engine was killed before the store reported');
    }
    return super.commit(plan);
  }
}

const knowledge = { characterOf: () => undefined, readerOf: () => ({ role: 'narrator' }) as const, readOptions: () => ({}) };
const release = buildRelease(schemas, knowledge);
const bundle = (current: string): Bundle => ({ current, release: (id) => ([A, B].includes(id) ? release : undefined) });
const correction = (c: { readonly release: string }): EntryDraft => ({
  kind: 'correction', writer: 'steward', class: 'patent', audience: { none: true }, fiction: DAY,
  payload: { does: 'release', release: c.release, concerns: [], speaks_of: DAY, text: 'New rules.' },
});

const PASS = canonicalJson(['pass', 'summer']);
const CUTOFF = 1;

function options(store: Dying, clock: FakeClock, current: string, wakeUps = new HarnessWakeUps(clock)): EngineOpening<Item> {
  return {
    store, schemas, secrets: conformanceSecrets(), clock, wakeUps, bundle: bundle(current),
    empty: () => ({ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'The empty commit.' } }),
    owed: { changesViews: (from, to) => from === A && to === B }, campaign: 'p05', written: () => '2026-12-07T16:00:00Z', correction,
  };
}

/**
 * Life 1 under A: the opening; then the pass, owed and its first run started (its cutoff entry 1); then a glance
 * that waits on an examination, its wait's deadline WAIT_MS on. The process dies with both open.
 */
async function before(): Promise<{ store: Dying; clock: FakeClock; step: number }> {
  const store = new Dying(canonicalJson({ campaign: 'an opening that settles a glance' }));
  const clock = new FakeClock(0);
  const life = await openEngine(options(store, clock, A));
  await life.writer.write({ entries: [{ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'Summer comes.' } }], written: '2026-12-07T16:00:00Z' });
  const occasions = Occasions.from(await store.commits(1, (await store.head()).commit));
  occasions.owe(PASS, 'the pass', CUTOFF);
  await life.writer.write({ records: occasions.starting(PASS, 1, life.opened.life, clock.now())!, written: '2026-12-07T16:00:00Z' });
  const request = { token: GLANCE };
  const admission: RecordDraft = { kind: 'admission', token: GLANCE, sender: { party: 'narrator', campaign: 'p05' }, generation: 1, operation: 'call', digest: requestDigest('call', request), request };
  const w = await life.writer.write({
    entries: [{ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'The examiner looks up.' } }],
    request: GLANCE, records: [admission], wait: { token: GLANCE, occasion: 'exam-1' }, written: '2026-12-07T16:00:00Z',
  });
  life.loop.halt(new Error('the process ends'));
  // The process is gone; the glance's wait is due when the next one opens.
  clock.set(WAIT_MS + 1_000);
  return { store, clock, step: w.head.seq };
}

const kinds = (text: string): string => (JSON.parse(text) as { kind: string }).kind;

/** What the store holds after the openings: each commit's entry and record kinds. */
async function commits(store: MemoryStore) {
  const head = await store.head();
  return (await store.commits(1, head.commit)).map((c) => ({
    entries: c.entries.map((e) => kinds(e.text)),
    records: c.records.map((r) => JSON.parse(r.text) as { kind: string; token?: string; settled?: string; answer?: string; refers?: number[]; release?: string; run?: { key: string; n: number; life: number }; as_of?: number; outcome?: string; life?: number }),
  }));
}

/** Opens under B in fresh processes until one finishes, killing the i-th life at its kills[i]-th commit. */
async function openings(store: Dying, clock: FakeClock, kills: readonly { readonly at: number; readonly durable: boolean }[]): Promise<{ lives: number; killed: number; last: Life<Item>; wakeUps: HarnessWakeUps }> {
  let killed = 0;
  for (let lives = 1; ; lives++) {
    const kill = kills[lives - 1];
    store.arm(kill?.at, kill?.durable ?? false);
    const wakeUps = new HarnessWakeUps(clock);
    try {
      const life = await openEngine(options(store, clock, B, wakeUps));
      await life.loop.whenIdle();
      await settle();
      if (life.loop.stopped) {
        ok(life.loop.stopReason instanceof WriterKilled, String(life.loop.stopReason));
        killed++;
        continue;
      }
      return { lives, killed, last: life, wakeUps };
    } catch (error) {
      ok(error instanceof WriterKilled, String(error));
      killed++;
    }
  }
}

/** Exactly one correction, then exactly one settlement of the glance with its receipt in the same commit, after it. */
async function checkOnce(store: Dying, step: number): Promise<void> {
  const all = await commits(store);
  const corrections = all.flatMap((c, i) => (c.entries.includes('correction') ? [i] : []));
  equal(corrections.length, 1, JSON.stringify(all));
  const settled = all.flatMap((c, i) => (c.records.some((r) => r.kind === 'wait settled' && r.token === GLANCE) ? [i] : []));
  equal(settled.length, 1, JSON.stringify(all));
  ok(settled[0]! > corrections[0]!, 'the correction is the first commit of phase 3');
  const commit = all[settled[0]!]!;
  deepStrictEqual(commit.entries, []);
  deepStrictEqual(commit.records.map((r) => r.kind), ['wait settled', 'receipt']);
  equal(commit.records[0]!.settled, 'waiting');
  const receipt = commit.records[1]!;
  deepStrictEqual([receipt.token, receipt.answer, receipt.refers], [GLANCE, 'waiting', [step]]);
  equal(all.flatMap((c) => c.records).filter((r) => r.kind === 'receipt' && r.token === GLANCE).length, 1, 'one receipt for the glance');
  // The pass: each life's opening ends the run it finds running, interrupted, and the run starts again, number 1
  // (an interruption is no failure), its cutoff as first fixed, in the life that runs it; one runs at the end.
  const records = all.flatMap((c) => c.records);
  const starts = records.filter((r) => r.kind === 'run started');
  ok(starts.length >= 2);
  for (const r of starts) deepStrictEqual([r.run!.key, r.run!.n, r.as_of], [PASS, 1, CUTOFF]);
  const ends = records.filter((r) => r.kind === 'run ended');
  equal(ends.length, starts.length - 1, 'every run but the last ended');
  ok(ends.every((r) => r.outcome === 'interrupted'), JSON.stringify(ends));
  const lives = records.filter((r) => r.kind === 'opening').map((r) => r.life!);
  equal(starts.at(-1)!.run!.life, lives.at(-1), "the run that runs is the last life's");
}

test("the engine's opening: phase 1 ends the running run; phase 3 writes the correction first, settles the due glance waiting with its receipt in the same commit (ruling #27), and restarts the owed pass, which times out once due", async () => {
  const { store, clock, step } = await before();
  const { lives, killed, last, wakeUps } = await openings(store, clock, []);
  deepStrictEqual([lives, killed], [1, 0]);
  equal(last.opened.release, B, 'nothing begun: the bundle\'s release is installed');
  deepStrictEqual(last.owing.correction, { release: B, from: A });
  const all = await commits(store);
  deepStrictEqual(all.slice(4).map((c) => [...c.entries, ...c.records.map((r) => r.kind)]),
    [['opening', 'run ended'], ['correction'], ['wait settled', 'receipt'], ['run started']],
    "phase 1 ends the run interrupted; phase 3: the correction, then by section 8's rule the due wait, then the owed pass");
  await checkOnce(store, step);
  // The restarted run's deadline, once due, fails it timed out.
  clock.advance(RUN_MS);
  wakeUps.fire();
  await last.loop.whenIdle();
  await settle();
  const ended = (await commits(store)).at(-1)!.records;
  deepStrictEqual(ended.map((r) => [r.kind, r.outcome]), [['run ended', 'failed']]);
  // Opened again: nothing begun or corrected again; the pass, failed once, starts its second run.
  const head = await store.head();
  const again = await openings(store, clock, []);
  deepStrictEqual(again.last.owing, { begun: [], notices: [] });
  const after = await commits(store);
  equal(after.length, head.commit + 2);
  deepStrictEqual(after.slice(head.commit).map((c) => c.records.map((r) => r.kind)), [['opening'], ['run started']]);
  deepStrictEqual(after.at(-1)!.records[0]!.run!.n, 2);
});

// The opening's own commits under B: 1, the opening; 2, the correction; 3, the settlement; 4, the pass's run started.
const BOUNDARIES = [1, 2, 3, 4] as const;
for (const at of BOUNDARIES) {
  for (const durable of [false, true]) {
    test(`P8-L5: killed at the opening's commit ${at} (${durable ? 'durable' : 'lost'}), and the recovery killed at each of its commits too: the correction and the settlement are each written once, and the pass runs once at a time`, async () => {
      const runs: (readonly { readonly at: number; readonly durable: boolean }[])[] = [
        [{ at, durable }],
        ...BOUNDARIES.flatMap((again) => [false, true].map((d) => [{ at, durable }, { at: again, durable: d }])),
      ];
      for (const kills of runs) {
        const { store, clock, step } = await before();
        const { killed } = await openings(store, clock, kills);
        ok(killed >= 1, JSON.stringify(kills));
        await checkOnce(store, step);
      }
    });
  }
}

test("the owed pass's run is not started unless a wake-up for its deadline is confirmed first (Part 11, section 7)", async () => {
  const { store, clock } = await before();
  const refusing = new (class extends HarnessWakeUps {
    override arm(at: number): Promise<void> {
      return at >= clock.now() + RUN_MS ? Promise.reject(new Error('the platform refused the wake-up')) : super.arm(at);
    }
  })(clock);
  store.arm(undefined, false);
  const life = await openEngine(options(store, clock, B, refusing));
  await life.loop.whenIdle();
  await settle();
  ok(life.loop.stopped);
  const records = (await commits(store)).flatMap((c) => c.records);
  equal(records.filter((r) => r.kind === 'run started' && r.run!.life === life.opened.life).length, 0, 'no run started without its wake-up');
});
