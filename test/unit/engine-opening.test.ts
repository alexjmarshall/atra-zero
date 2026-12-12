// The engine's opening (src/core/engine-opening.ts), through the real store, writer, phase 1, owed reading,
// waits and writer's loop: a release's correction as phase 3's first commit, then a due glance settled
// *waiting* with its receipt in the same commit (ruling #27); and P8-L5, a kill at every commit boundary of
// the opening and of the recovery after it, the commit durable or lost, after which the next process's
// opening writes nothing twice.
import { deepStrictEqual, equal, ok, rejects, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { holdsSessionOpening, OccasionClosed, openEngine, type Arrival, type EngineOpening, type Life } from '../../src/core/engine-opening.ts';
import { requestDigest, submissionToken, type Position, type RecordDraft } from '../../src/core/ledger.ts';
import { Occasions, RUN_MS, type RunTimer } from '../../src/core/occasions.ts';
import { buildRelease, type Bundle } from '../../src/core/opening.ts';
import { holdFor, type Item } from '../../src/core/order.ts';
import type { WakeUps } from '../../src/core/ports/clock.ts';
import { WriteFailed, type CommitPlan, type Head, type Store, type StoredCommit, type StoredEntry } from '../../src/core/ports/store.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { isWaitTimer, type WaitTimer } from '../../src/core/waits.ts';
import { NOTICE_RESEND_MS, type Raised } from '../../src/core/notices.ts';
import { BookWriter, EngineFault, WAIT_MS, WriterKilled, type SettleOrder } from '../../src/core/writer.ts';
import type { NextStages } from '../../src/core/recovery.ts';
import { RequestDesk, WorkerBroken, type OperationHandler, type Step } from '../../src/core/requests.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { messageOperations, type MessageBook } from '../../src/core/messages.ts';
import type { SessionCopy } from '../../src/core/copies.ts';
import { checkDependencies, type CommitMoment } from '../oracles/dependency-invariants.ts';
import { decodeLedger } from '../oracles/ledger-invariants.ts';
import { checkOpeningPrefix } from '../oracles/durability-invariants.ts';
import { InvariantFailure } from '../oracles/book-invariants.ts';
import { durablePrefixObserver, type DurablePrefixContract } from '../oracles/m1-boundary-invariants.ts';
import { readDurablePoint, type DurablePoint } from '../support/invariant-history.ts';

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
  /** Called with each commit as it is handed in, before anything else happens to it. */
  onCommit: ((plan: CommitPlan) => void) | undefined;
  /** Awaited once a commit is durable, before the store reports it: a slow report. */
  report: ((plan: CommitPlan) => Promise<void> | undefined) | undefined;
  /** Actual backing-store durability, including a present write whose report dies. */
  physical: (() => Promise<void>) | undefined;
  arm(killAt: number | undefined, durable: boolean): void {
    this.#handed = 0;
    this.#killAt = killAt;
    this.#durable = durable;
  }
  override async commit(plan: CommitPlan): Promise<Head> {
    this.onCommit?.(plan);
    if (++this.#handed === this.#killAt) {
      if (this.#durable) { await super.commit(plan); await this.physical?.(); }
      throw new Error('the engine was killed before the store reported');
    }
    const head = await super.commit(plan);
    await this.physical?.();
    await this.report?.(plan);
    return head;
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
/**
 * The entry that made each occasion owed, as the release's reader of its book would give it (the triggers are M3's).
 * The pass is owed by entry 2, its packet's cutoff entry 1: they differ, so taking one for the other shows.
 */
const SOURCES = new Map<string, number>([[PASS, 2]]);
const source = (o: { readonly key: string }): number => {
  const n = SOURCES.get(o.key);
  if (n === undefined) throw new RangeError(`no source for ${o.key}`);
  return n;
};

function options(store: Dying, clock: FakeClock, current: string, wakeUps = new HarnessWakeUps(clock)): EngineOpening<Item> {
  return {
    store, schemas, secrets: conformanceSecrets(), clock, wakeUps, bundle: bundle(current),
    empty: () => ({ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'The empty commit.' } }),
    owed: { changesViews: (from, to) => from === A && to === B }, campaign: 'p05', written: () => '2026-12-07T16:00:00Z', correction, source,
    // These stores are whole: a book-damaged notice would be a failure of the test (opening-damage-binding.test.ts sends them).
    damaged: { generation: 1, report: (n) => `p05-log-1@${n}`, send: (n) => { throw new Error(`a whole store reported damaged: ${JSON.stringify(n)}`); } },
  };
}

/**
 * Life 1 under A: the opening; then the pass, owed and its first run started (its cutoff entry 1); then a glance
 * that waits on an examination, its wait's deadline WAIT_MS on. The process dies with both open.
 */
async function before(clock: FakeClock = new FakeClock(0)): Promise<{ store: Dying; clock: FakeClock; step: number }> {
  const store = new Dying(canonicalJson({ campaign: 'an opening that settles a glance' }));
  const life = await openEngine(options(store, clock, A));
  await life.writer.write({ entries: [
    { kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'Summer comes.' } },
    { kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'The pass falls due.' } },
  ], written: '2026-12-07T16:00:00Z' });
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
async function openings(store: Dying, clock: FakeClock, kills: readonly { readonly at: number; readonly durable: boolean }[]): Promise<{ lives: number; killed: number; last: Life<Item>; wakeUps: HarnessWakeUps; written: number }> {
  let killed = 0;
  for (let lives = 1; ; lives++) {
    const kill = kills[lives - 1];
    store.arm(kill?.at, kill?.durable ?? false);
    const wakeUps = new HarnessWakeUps(clock);
    const from = (await store.head()).commit;
    try {
      const life = await openEngine(options(store, clock, B, wakeUps));
      await life.loop.whenIdle();
      await settle();
      if (life.loop.stopped) {
        ok(life.loop.stopReason instanceof WriterKilled, String(life.loop.stopReason));
        killed++;
        continue;
      }
      return { lives, killed, last: life, wakeUps, written: (await store.head()).commit - from };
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
  // The restarted run's deadline, once due, fails it timed out; the failure durable, the pass is owed again and its
  // second number starts in this same life, with no reopening (section 7; F1).
  const life = last.opened.life;
  clock.advance(RUN_MS);
  wakeUps.fire();
  await last.loop.whenIdle();
  await settle();
  const first = await commits(store);
  deepStrictEqual(first.slice(-2).map((c) => c.records.map((r) => [r.kind, r.outcome ?? r.run?.n])), [[['run ended', 'failed']], [['run started', 2]]]);
  deepStrictEqual([first.at(-1)!.records[0]!.run!.life, first.at(-1)!.records[0]!.as_of], [life, CUTOFF]);
  // The first run's timer, fired again, is stale: the run it names has ended, and nothing is written.
  wakeUps.fire();
  await last.loop.whenIdle();
  await settle();
  equal((await commits(store)).length, first.length, 'a stale timer writes nothing');
  // The second failure closes the pass empty, with its notice, in one commit, and no third run starts.
  clock.advance(RUN_MS);
  wakeUps.fire();
  await last.loop.whenIdle();
  await settle();
  const second = await commits(store);
  equal(second.length, first.length + 1);
  deepStrictEqual(second.at(-1)!.entries, ['shown']);
  deepStrictEqual(second.at(-1)!.records.map((r) => r.kind), ['run ended', 'occasion closed', 'notice raised']);
  ok(!last.loop.stopped);
  equal(second.flatMap((c) => c.records).filter((r) => r.kind === 'run started' && r.run!.n === 3).length, 0, 'no third run');
  // Opened again: nothing begun or corrected, and no occasion owed, so nothing is started; only the close's
  // notice is found to resend (its resending is M1.18d's).
  const head = await store.head();
  const again = await openings(store, clock, []);
  deepStrictEqual(again.last.owing, { begun: [], notices: [{ commit: head.commit, at: 5, n: 2 }] });
  deepStrictEqual(again.last.occasions.owed(), []);
  const after = await commits(store);
  deepStrictEqual(after.slice(head.commit).map((c) => c.records.map((r) => r.kind)), [['opening']]);
});

// The opening's own commits under B: 1, the opening; 2, the correction; 3, the settlement; 4, the pass's run started.
// A recovery's commits are not fixed: what the killed life made durable shortens it. So each first kill is run alone
// first, and the commits its recovery actually hands to the store are what the second kill is aimed at (F4).
// Kills here fall at store hand-ins, the commit durable or lost; kills at the opening's reads, at phase 2's hold
// and at the handoff to the caller's items are the full harness's boundaries, which M1.18d binds with P8-L12.
const BOUNDARIES = [1, 2, 3, 4] as const;
for (const at of BOUNDARIES) {
  for (const durable of [false, true]) {
    test(`P8-L5: killed at the opening's commit ${at} (${durable ? 'durable' : 'lost'}), then at each commit its recovery actually makes, durable and lost: each kill happens, and the correction and the settlement are each written once, the pass running once at a time`, async () => {
      const once = await before();
      const alone = await openings(once.store, once.clock, [{ at, durable }]);
      equal(alone.killed, 1, 'the first kill happened');
      await checkOnce(once.store, once.step);
      ok(alone.written >= 1, 'the recovery makes at least its opening');
      for (let again = 1; again <= alone.written; again++) {
        for (const d of [false, true]) {
          const kills = [{ at, durable }, { at: again, durable: d }];
          const { store, clock, step } = await before();
          const { killed } = await openings(store, clock, kills);
          equal(killed, 2, `both kills happened: ${JSON.stringify(kills)}`);
          await checkOnce(store, step);
        }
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
  const sent: number[] = [];
  const life = await openEngine({ ...options(store, clock, B, refusing), onRunStarted: (run) => sent.push(run.n) });
  await life.loop.whenIdle();
  await settle();
  ok(life.loop.stopped);
  deepStrictEqual(sent, [], 'no request is sent for a start not written (M1.18c-r1 N2)');
  const records = (await commits(store)).flatMap((c) => c.records);
  equal(records.filter((r) => r.kind === 'run started' && r.run!.life === life.opened.life).length, 0, 'no run started without its wake-up');
});

/** Wake-ups that refuse every arm for a run's deadline while `refuse` is set. */
class Refusing extends HarnessWakeUps {
  refuse = false;
  readonly #clock: FakeClock;
  constructor(clock: FakeClock) { super(clock); this.#clock = clock; }
  override arm(at: number): Promise<void> {
    return this.refuse && at > this.#clock.now() + WAIT_MS ? Promise.reject(new Error('the platform refused the wake-up')) : super.arm(at);
  }
}

/** Opens under B once, with no kill, and lets the restarted pass's first run time out in that life. */
async function toFirstTimeout(wakeUps?: (clock: FakeClock) => HarnessWakeUps, at?: FakeClock) {
  const { store, clock } = await before(at);
  store.arm(undefined, false);
  const w = wakeUps?.(clock) ?? new HarnessWakeUps(clock);
  const life = await openEngine(options(store, clock, B, w));
  await life.loop.whenIdle();
  await settle();
  return { store, clock, life, wakeUps: w };
}

const records = async (store: MemoryStore) => (await commits(store)).flatMap((c) => c.records);

for (const at of [1, 2] as const) {
  for (const durable of [false, true]) {
    test(`F1: killed at the same-life retry's commit ${at} (${at === 1 ? 'the failure' : 'the second run started'}, ${durable ? 'durable' : 'lost'}): the next life finds the failure once and runs the right number`, async () => {
      const { store, clock, life, wakeUps } = await toFirstTimeout();
      store.arm(at, durable);
      clock.advance(RUN_MS);
      wakeUps.fire();
      await life.loop.whenIdle();
      await settle();
      ok(life.loop.stopped && life.loop.stopReason instanceof WriterKilled, String(life.loop.stopReason));
      const failed = at === 2 || durable;
      const again = await openings(store, clock, []);
      const all = await records(store);
      equal(all.filter((r) => r.kind === 'run ended' && r.outcome === 'failed').length, failed ? 1 : 0, 'the failure is written once, or not at all');
      const last = all.filter((r) => r.kind === 'run started').at(-1)!;
      deepStrictEqual([last.run!.n, last.run!.life, last.as_of], [failed ? 2 : 1, again.last.opened.life, CUTOFF]);
      equal(all.filter((r) => r.kind === 'run started' && r.run!.n === 3).length, 0);
      deepStrictEqual(again.last.occasions.running(PASS)?.n, failed ? 2 : 1);
    });
  }
}

test('F1: a refused wake-up for the retry writes the failure but no second run, and stops the loop', async () => {
  const { store, clock, life, wakeUps } = await toFirstTimeout((c) => new Refusing(c));
  (wakeUps as Refusing).refuse = true;
  clock.advance(RUN_MS);
  wakeUps.fire();
  await life.loop.whenIdle();
  await settle();
  const all = await records(store);
  equal(all.filter((r) => r.kind === 'run ended' && r.outcome === 'failed').length, 1);
  equal(all.filter((r) => r.kind === 'run started' && r.run!.n === 2).length, 0, 'no start without its wake-up');
  ok(life.loop.stopped);
});

/**
 * A clock whose next reading, once `spend` is set, fires the wake-up first: the writer reads the clock at the
 * hand-in, so this spends a confirmed wake-up between its confirmation and the store's call (F2).
 */
class SpendingClock extends FakeClock {
  spend: (() => void) | undefined;
  override now(): number {
    const spend = this.spend;
    this.spend = undefined;
    spend?.();
    return super.now();
  }
}

for (const refuseReplacement of [false, true]) {
  test(`F2: a confirmed wake-up spent between its confirmation and the start's hand-in ${refuseReplacement ? 'with its replacement refused: no start is written' : 'refuses that hand-in; the start is armed again and written once, covered'}`, async () => {
    const { store, step: _ } = await before();
    const clock = new SpendingClock(WAIT_MS + 1_000);
    const wakeUps = new (class extends HarnessWakeUps {
      deadlineArms = 0;
      override arm(at: number): Promise<void> {
        if (at <= clock.now() + WAIT_MS) return super.arm(at);
        this.deadlineArms++;
        if (refuseReplacement && this.deadlineArms > 1) return Promise.reject(new Error('the platform refused the wake-up'));
        // Confirmed; the very next clock reading (the writer's, at the hand-in) finds it spent.
        return super.arm(at).then(() => { if (this.deadlineArms === 1) clock.spend = () => this.fire(); });
      }
    })(clock);
    let loop: Life<Item>['loop'] | undefined;
    const covered: boolean[] = [];
    store.onCommit = (plan) => {
      for (const r of plan.records) {
        const record = JSON.parse(r.text) as { kind: string; deadline?: string };
        if (record.kind === 'run started') covered.push(loop!.covers(Date.parse(record.deadline!)));
      }
    };
    // Each request sent (`onRunStarted`) records how many starts the store had then reported durable (r1 N2).
    let durable = 0;
    const sent: number[] = [];
    const commit = store.commit.bind(store);
    store.commit = async (plan: CommitPlan): Promise<Head> => {
      const head = await commit(plan);
      if (plan.records.some((r) => kinds(r.text) === 'run started')) durable++;
      return head;
    };
    store.arm(undefined, false);
    const life = await openEngine<Item>({ ...options(store, clock, B, wakeUps), items: (base) => { loop = base.loop; return []; }, onRunStarted: () => sent.push(durable) });
    await life.loop.whenIdle();
    await settle();
    const starts = (await records(store)).filter((r) => r.kind === 'run started' && r.run!.life === life.opened.life);
    if (refuseReplacement) {
      equal(starts.length, 0, 'the replacement was refused: nothing is started');
      deepStrictEqual(sent, [], 'and no request is sent');
      ok(life.loop.stopped);
    } else {
      equal(starts.length, 1);
      deepStrictEqual(covered, [true], 'the start reached the store only while its deadline was covered');
      deepStrictEqual(sent, [1], 'its request is sent once, only once its start is durable');
      ok(wakeUps.deadlineArms >= 2, 'armed again after the spent wake-up');
      ok(!life.loop.stopped);
    }
  });
}

/** A store whose first read after phase 1's commit moves the clock on: time passes during the opening's own reads. */
class Slow extends Dying {
  #after: (() => void) | undefined;
  #opened = false;
  constructor(genesis: string) {
    super(genesis);
    this.onCommit = (plan) => { if (plan.records.some((r) => kinds(r.text) === 'opening')) this.#opened = true; };
  }
  afterPhase1(then: () => void): void { this.#after = then; this.#opened = false; }
  override async commits(from: number, to: number) {
    if (this.#opened && this.#after !== undefined) { const then = this.#after; this.#after = undefined; then(); }
    return super.commits(from, to);
  }
}

for (const [label, at, during, first] of [
  ['the glance due only during the opening\'s reads after phase 1: the owed pass, eligible at phase 1\'s end, goes first', WAIT_MS - 1_000, 2_000, 'run started'],
  ['the glance due exactly at phase 1\'s end (a tie): the owed pass goes first', WAIT_MS, 0, 'run started'],
  ['the glance already due before phase 1 ended (a control): the glance goes first', WAIT_MS + 1_000, 0, 'wait settled'],
] as const) {
  test(`F3: owed work found at opening is eligible from phase 1's one end instant: ${label}`, async () => {
    const { store: s0, clock } = await before();
    const store = new Slow(canonicalJson({ campaign: 'an opening that settles a glance' }));
    for (const c of await s0.commits(1, (await s0.head()).commit)) await store.commit(c);
    clock.set(at);
    store.afterPhase1(() => clock.advance(during));
    store.arm(undefined, false);
    const life = await openEngine(options(store, clock, B));
    await life.loop.whenIdle();
    await settle();
    const all = await commits(store);
    const order = all.map((c) => c.records[0]?.kind).filter((k) => k === 'run started' || k === 'wait settled');
    equal(order[order.length - 2], first, JSON.stringify(order));
  });
}

test("F3: two occasions owed in one batch's cutoff are taken by the entries that made them owed, not by their cutoffs or the order first kept", async () => {
  const store = new Dying(canonicalJson({ campaign: 'two owed at once' }));
  const clock = new FakeClock(0);
  const life = await openEngine(options(store, clock, A));
  await life.writer.write({ entries: ['One.', 'Two.', 'Three.'].map((text): EntryDraft => ({ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text } })), written: '2026-12-07T16:00:00Z' });
  const [X, Y] = [canonicalJson(['pass', 'autumn']), canonicalJson(['ruling', 'mill'])];
  const occasions = Occasions.from(await store.commits(1, (await store.head()).commit));
  occasions.owe(X, 'the pass', 1);
  occasions.owe(Y, 'a ruling', 1);
  for (const key of [X, Y]) {
    const w = await life.writer.write({ records: occasions.starting(key, 1, life.opened.life, clock.now())!, written: '2026-12-07T16:00:00Z' });
    occasions.observe(w);
  }
  life.loop.halt(new Error('the process ends'));
  // X was kept first, but Y was made owed by the earlier entry.
  SOURCES.set(X, 3);
  SOURCES.set(Y, 2);
  try {
    store.arm(undefined, false);
    const again = await openEngine(options(store, clock, A));
    await again.loop.whenIdle();
    await settle();
    const starts = (await records(store)).filter((r) => r.kind === 'run started' && r.run!.life === again.opened.life);
    deepStrictEqual(starts.map((r) => [r.run!.key, r.as_of]), [[Y, 1], [X, 1]], 'by source entry; each keeps its cutoff');
  } finally {
    SOURCES.delete(X);
    SOURCES.delete(Y);
  }
});

for (const held of [PASS, canonicalJson(['ruling', 'mill'])]) {
  test(`F1: under a next's hold ${held === PASS ? 'that waits on the pass, its timeout and its retry are both taken' : 'that waits on another occasion, the pass\'s timeout and retry wait'}`, async () => {
    const { store, clock, life, wakeUps } = await toFirstTimeout();
    const before = (await records(store)).length;
    life.loop.setHold(holdFor([{ occasion: held, ended: false }]));
    clock.advance(RUN_MS);
    wakeUps.fire();
    await life.loop.whenIdle();
    await settle();
    const added = (await records(store)).slice(before).map((r) => [r.kind, r.outcome ?? r.run?.n]);
    deepStrictEqual(added, held === PASS ? [['run ended', 'failed'], ['run started', 2]] : []);
  });
}

/**
 * A clock that, once a reading reaches `back`, lets `skip` more such readings through and then steps back 1 ms
 * right after the next, so that the writer's next reading finds a timer it selected as due not yet due again
 * (section 8). The loop reads the clock to select a timer; the serve reads it again (M1.18c-r1-F1, `skip` 0);
 * the writer reads it once more at the store's hand-in (M1.18c-r2-F1, `skip` 1).
 */
class SteppingBack extends FakeClock {
  back: number | undefined;
  skip = 0;
  stepped = 0;
  override now(): number {
    const t = super.now();
    if (this.back !== undefined && t >= this.back) {
      if (this.skip > 0) {
        this.skip--;
        return t;
      }
      this.set(this.back - 1);
      this.back = undefined;
      this.stepped++;
    }
    return t;
  }
}

const runTimers = (life: Life<Item>): RunTimer[] =>
  life.loop.items.filter((i): i is RunTimer => i.kind === 'timer' && (i as Partial<RunTimer>).run !== undefined);
const waitTimers = (life: Life<Item>): WaitTimer[] => life.loop.items.filter((i): i is WaitTimer => isWaitTimer(i));

for (const step of [undefined, 'serve', 'hand-in'] as const) {
  test(`r1-F1, r2-F1: a run's deadline timer ${step ? `selected as due and then, the clock stepped back before the ${step}, found not yet due is kept as it was and armed for` : 'selected and handled at its deadline (control)'}: one failure, the same-life retry, the pass closed, a stale timer dropped, no stray timer`, async () => {
    const clock = new SteppingBack(0);
    const { store, life, wakeUps } = await toFirstTimeout(undefined, clock);
    const deadline = clock.now() + RUN_MS;
    const [first] = runTimers(life);
    deepStrictEqual(runTimers(life).map((t) => [t.at, t.run.n]), [[deadline, 1]]);
    const before = (await records(store)).length;
    if (step) {
      clock.back = deadline;
      clock.skip = step === 'hand-in' ? 1 : 0;
    }
    clock.set(deadline);
    wakeUps.fire();
    await life.loop.whenIdle();
    await settle();
    if (step) {
      equal(clock.stepped, 1, `the clock stepped back before the ${step}`);
      equal((await records(store)).length, before, 'nothing is written for a timer not yet due');
      deepStrictEqual(runTimers(life), [first], 'the same timer, once, with its deadline and position');
      equal(clock.armed, deadline, 'and a wake-up armed for it');
      ok(life.occasions.running(PASS)?.n === 1 && !life.loop.stopped, 'its run still live');
      clock.set(deadline);
      wakeUps.fire();
      await life.loop.whenIdle();
      await settle();
    }
    deepStrictEqual((await records(store)).slice(before).map((r) => [r.kind, r.outcome ?? r.run?.n]), [['run ended', 'failed'], ['run started', 2]],
      'one failure, timed out, and the same-life retry');
    const second = deadline + RUN_MS;
    deepStrictEqual(runTimers(life).map((t) => [t.at, t.run.n]), [[second, 2]], 'only the retry\'s timer');
    clock.set(second);
    wakeUps.fire();
    await life.loop.whenIdle();
    await settle();
    deepStrictEqual((await commits(store)).at(-1)!.records.map((r) => r.kind), ['run ended', 'occasion closed', 'notice raised'], 'the pass closed');
    equal(life.occasions.running(PASS), undefined);
    deepStrictEqual(runTimers(life), [], 'no stray timer');
    // The first run's actual timer, given back and selected while due, then found not yet due: it is stale (its
    // run ended), so it writes nothing and is dropped, not kept.
    const closed = (await records(store)).length;
    clock.back = second;
    life.loop.add({ ...first!, at: second });
    await life.loop.whenIdle();
    await settle();
    equal(clock.stepped, step ? 2 : 1);
    equal((await records(store)).length, closed, 'a stale timer writes nothing');
    deepStrictEqual(runTimers(life), [], 'and is dropped');
    equal(clock.armed, second + NOTICE_RESEND_MS, "nothing armed for it: only the closing notice's next sending (M1.18d)");
    ok(!life.loop.stopped);
  });
}

for (const step of [undefined, 'serve', 'hand-in'] as const) {
  test(`r1-F1, r2-F1: a wait's timer ${step ? `selected as due and then, the clock stepped back before the ${step}, found not yet due is kept and armed for, and settles once due` : 'selected and handled at its deadline settles it (control)'}; a settled wait's timer is stale`, async () => {
    const clock = new SteppingBack(0);
    const { store } = await before(clock);
    // Opened before the glance's wait is due: phase 3 starts the owed pass, and the wait's timer waits.
    clock.set(WAIT_MS - 1_000);
    store.arm(undefined, false);
    const wakeUps = new HarnessWakeUps(clock);
    const life = await openEngine(options(store, clock, B, wakeUps));
    await life.loop.whenIdle();
    await settle();
    const deadline = life.waits.open.find((w) => w.token === GLANCE)!.deadline;
    ok(deadline > clock.now());
    const [timer] = waitTimers(life);
    deepStrictEqual(waitTimers(life), [{ kind: 'timer', at: deadline, position: timer!.position, wait: GLANCE }]);
    const before_ = (await records(store)).length;
    if (step) {
      clock.back = deadline;
      clock.skip = step === 'hand-in' ? 1 : 0;
    }
    clock.set(deadline);
    wakeUps.fire();
    await life.loop.whenIdle();
    await settle();
    if (step) {
      equal(clock.stepped, 1, `the clock stepped back before the ${step}`);
      equal((await records(store)).length, before_, 'nothing is written for a timer not yet due');
      deepStrictEqual(waitTimers(life), [timer], 'the same timer, once');
      equal(clock.armed, deadline, 'and a wake-up armed for it');
      ok(!life.waits.isSettled(GLANCE));
      clock.set(deadline);
      wakeUps.fire();
      await life.loop.whenIdle();
      await settle();
    }
    deepStrictEqual((await records(store)).slice(before_).map((r) => r.kind), ['wait settled', 'receipt'], 'settled waiting once, with its receipt');
    ok(life.waits.isSettled(GLANCE));
    deepStrictEqual(waitTimers(life), []);
    // The settled wait's timer, given back and found not yet due: stale, so dropped with nothing written.
    const settled = (await records(store)).length;
    const at = clock.now();
    clock.back = at;
    life.loop.add({ ...timer!, at });
    await life.loop.whenIdle();
    await settle();
    equal(clock.stepped, step ? 2 : 1);
    equal((await records(store)).length, settled, 'a stale timer writes nothing');
    deepStrictEqual(waitTimers(life), [], 'and is dropped');
    ok(!life.loop.stopped);
  });
}

// M1.18d: the steward's notices and a supervisor's reports in phase 3, through the composed opening.

test('M1.18d: a notice is sent once its raising commit is durable, every minute while unacknowledged, at once on reconnecting, and no more once acknowledged; an opening sends it at once', async () => {
  const sent: { kind: string; position: string; durable: number }[] = [];
  const clock = new SteppingBack(0);
  const { store } = await before(clock);
  store.arm(undefined, false);
  const wakeUps = new HarnessWakeUps(clock);
  let life: Life<Item> | undefined;
  const sendNotice = (raised: Raised): void => {
    sent.push({ kind: raised.notice.kind, position: JSON.stringify(raised.position), durable: life?.writer.head.commit ?? -1 });
  };
  life = await openEngine({ ...options(store, clock, B, wakeUps), sendNotice });
  await life.loop.whenIdle();
  await settle();
  equal(sent.length, 0, 'nothing raised yet');
  // Two timeouts close the pass empty, raising its notice in the closing commit.
  for (let i = 0; i < 2; i++) {
    clock.advance(RUN_MS);
    wakeUps.fire();
    await life.loop.whenIdle();
    await settle();
  }
  const head = await store.head();
  const [closing] = await store.commits(head.commit, head.commit);
  const raised = closing!.records.map((r) => JSON.parse(r.text) as { kind: string; position: { commit: number; at: number; n: number } }).find((r) => r.kind === 'notice raised')!;
  const position = JSON.stringify({ commit: raised.position.commit, at: raised.position.at, n: raised.position.n });
  equal(raised.position.commit, head.commit);
  deepStrictEqual(sent, [{ kind: 'committed-empty', position, durable: head.commit }], 'sent once, its commit durable');
  // Every minute while unacknowledged; not before.
  clock.advance(NOTICE_RESEND_MS - 1);
  wakeUps.fire();
  await life.loop.whenIdle();
  await settle();
  equal(sent.length, 1, 'not before the minute');
  // Selected at the minute, then found not yet due (the clock stepped back): kept, and sent once it is due.
  const minute = clock.now() + 1;
  clock.back = minute;
  clock.set(minute);
  wakeUps.fire();
  await life.loop.whenIdle();
  await settle();
  equal(clock.stepped, 1);
  equal(sent.length, 1, 'not sent while not yet due again');
  clock.set(minute);
  wakeUps.fire();
  await life.loop.whenIdle();
  await settle();
  equal(sent.length, 2, 'again after a minute');
  // Under a `next`'s hold on other work: a sending is administrative, and is not held (section 8).
  life.loop.setHold(holdFor([{ occasion: 'another', ended: false }]));
  life.reconnected();
  await life.loop.whenIdle();
  await settle();
  equal(sent.length, 3, 'at once when the steward reconnects, under a hold');
  life.loop.setHold(undefined);
  equal(life.loop.items.filter((i) => (i as { raised?: unknown }).raised !== undefined).length, 1, 'one sending pending, not two');
  // Opened again before it is acknowledged: sent at once by the new life.
  life.loop.halt(new Error('the process ends'));
  const again = await openEngine({ ...options(store, clock, B, wakeUps), sendNotice });
  await again.loop.whenIdle();
  await settle();
  equal(sent.length, 4, 'an opening sends it at once');
  deepStrictEqual(sent.at(-1)!.position, position);
  // Acknowledged: no longer sent, and its timer dropped.
  await again.write({ records: [{ kind: 'notice acknowledged', raised: JSON.parse(position) as { commit: number; at: number; n: number }, token: 'steward-ack-0001' }] });
  ok(again.notices.get(JSON.parse(position) as { commit: number; at: number; n: number })!.acknowledged);
  clock.advance(NOTICE_RESEND_MS);
  wakeUps.fire();
  await again.loop.whenIdle();
  await settle();
  equal(sent.length, 4, 'not sent once acknowledged');
  equal(again.loop.items.filter((i) => (i as { raised?: unknown }).raised !== undefined).length, 0, 'its timer dropped');
});

for (const when of ['before', 'at'] as const) {
  test(`M1.18d: a supervisor's confirmed exit handed over ${when === 'before' ? 'before the run\'s deadline fails it *preparer died*' : 'at the run\'s deadline finds the timer taken first (ruling #22): *timed out*, the report writes nothing'}`, async () => {
    const { store, clock, life, wakeUps } = await toFirstTimeout();
    const run = life.occasions.running(PASS)!;
    const deadline = runTimersOf(life)[0]!.at;
    const before_ = (await records(store)).length;
    life.report({ kind: 'lost', run });
    await life.loop.whenIdle();
    await settle();
    equal((await records(store)).length, before_, 'a lost connection confirms nothing');
    if (when === 'at') clock.set(deadline);
    life.report({ kind: 'exited', run });
    if (when === 'at') wakeUps.fire();
    await life.loop.whenIdle();
    await settle();
    const added = (await records(store)).slice(before_);
    deepStrictEqual(added.map((r) => [r.kind, (r as { failure?: string }).failure ?? r.run?.n]), [['run ended', when === 'before' ? 'preparer died' : 'timed out'], ['run started', 2]]);
    // The same report again, for the run now ended, writes nothing, and touches the run now running.
    const after = (await records(store)).length;
    life.report({ kind: 'exited', run });
    await life.loop.whenIdle();
    await settle();
    equal((await records(store)).length, after, 'a report after its run ended writes nothing');
    equal(life.occasions.running(PASS)?.n, 2);
  });
}

const runTimersOf = (life: Life<Item>) =>
  life.loop.items.filter((i): i is RunTimer => i.kind === 'timer' && (i as Partial<RunTimer>).run !== undefined);

// M1.18d-r0-F1: one next sending per notice, however a reconnect interleaves with a send or with the opening.

/** Opens, and closes the pass empty with two timeouts, raising its notice; sends are recorded with the clock. */
async function withNotice(reconnectInSend: () => boolean) {
  const sends: number[] = [];
  const clock = new SteppingBack(0);
  const { store } = await before(clock);
  store.arm(undefined, false);
  const wakeUps = new HarnessWakeUps(clock);
  let life: Life<Item> | undefined;
  const sendNotice = (): void => {
    sends.push(clock.now());
    // A transport may report the steward's reconnection synchronously, inside the send itself.
    if (reconnectInSend()) life!.reconnected();
  };
  life = await openEngine({ ...options(store, clock, B, wakeUps), sendNotice });
  await life.loop.whenIdle();
  await settle();
  for (let i = 0; i < 2; i++) {
    clock.advance(RUN_MS);
    wakeUps.fire();
    await life.loop.whenIdle();
    await settle();
  }
  equal(sends.length, 1, 'sent once raised');
  return { store, clock, wakeUps, life, sends, sendNotice };
}
const pendingNotices = (life: Life<Item>): number => life.loop.items.filter((i) => (i as { raised?: unknown }).raised !== undefined).length;
/** Advances a minute at a time, and gives how many sends each minute made. */
async function minutes(life: Life<Item>, clock: SteppingBack, wakeUps: HarnessWakeUps, sends: number[], n: number): Promise<number[]> {
  const per: number[] = [];
  for (let i = 0; i < n; i++) {
    const before_ = sends.length;
    clock.advance(NOTICE_RESEND_MS);
    wakeUps.fire();
    await life.loop.whenIdle();
    await settle();
    per.push(sends.length - before_);
  }
  return per;
}

test('M1.18d-r0-F1: a reconnect reported inside a notice\'s send resends it at once, then leaves one sending each minute, not two', async () => {
  let once = false;
  const { clock, wakeUps, life, sends } = await withNotice(() => { const r = once; once = false; return r; });
  once = true; // the next send reports a reconnection from within
  // The minute's send, and the reconnect's immediate resend.
  deepStrictEqual(await minutes(life, clock, wakeUps, sends, 1), [2]);
  equal(pendingNotices(life), 1, 'one sending pending');
  // Then exactly one send a minute, for two minutes and more.
  deepStrictEqual(await minutes(life, clock, wakeUps, sends, 3), [1, 1, 1]);
  equal(pendingNotices(life), 1);
  // Acknowledged after the interleaving: no more sends, and nothing pending.
  const position = life.notices.unacknowledged()[0]!.position;
  await life.write({ records: [{ kind: 'notice acknowledged', raised: { commit: position.commit, at: position.at, n: position.n }, token: 'steward-ack-0002' }] });
  deepStrictEqual(await minutes(life, clock, wakeUps, sends, 2), [0, 0]);
  equal(pendingNotices(life), 0);
});

test('M1.18d-r0-F1: a reconnect reported while the opening gathers its items sends a found notice once, and then once a minute', async () => {
  const { store, clock, wakeUps, life, sends, sendNotice } = await withNotice(() => false);
  life.loop.halt(new Error('the process ends'));
  const at = sends.length;
  // The caller's items: registering the steward's client reports him connected, synchronously.
  const again = await openEngine<Item>({ ...options(store, clock, B, wakeUps), sendNotice, items: (base) => { base.reconnected(); return []; } });
  await again.loop.whenIdle();
  await settle();
  equal(sends.length - at, 1, 'sent at once on opening, once: the earlier decision is superseded, not added to');
  equal(pendingNotices(again), 1);
  deepStrictEqual(await minutes(again, clock, wakeUps, sends, 3), [1, 1, 1]);
  equal(pendingNotices(again), 1);
});

// M1.18e: what arrives while the engine opens (P8-L12). A store whose open `next` has its head written and its end not;
// the opening finishes it in phase 2 with made-up stages (a `next`'s real stages are M3's) that wait on exam-1.
const NEXT = 'narr-next-00000001';
const nextRequest = { verb: 'next', fields: { to: { place: 'the press' }, company: [], unentered: 'none' } };

async function headed(observe?: (store: Dying, clock: FakeClock) => void): Promise<{ store: Dying; clock: FakeClock; headSeq: number }> {
  const clock = new FakeClock(0);
  const store = new Dying(canonicalJson({ campaign: 'arrivals while opening' }));
  observe?.(store, clock);
  const life = await openEngine(options(store, clock, A));
  life.loop.halt(new Error('the process ends'));
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  const w = await writer.write({
    entries: [{ kind: 'call', writer: 'narrator', class: 'sealed', audience: { none: true }, fiction: DAY, key: ['z1', 'next', 0], payload: nextRequest }],
    request: NEXT, written: '2026-12-07T16:00:00Z',
    records: [{ kind: 'admission', token: NEXT, sender: { party: 'narrator', campaign: 'p05' }, generation: 1, operation: 'next', digest: requestDigest('next', nextRequest), request: nextRequest }],
  });
  return { store, clock, headSeq: w.head.seq };
}

const arrival = (label: string, occasion?: string): Arrival<Item> =>
  ({ kind: 'delivery', label, ...(occasion === undefined ? {} : { occasion }) }) as Arrival<Item>;
const labelOf = (item: Item): string => (item as { label?: string }).label ?? item.kind;

interface Served { readonly label: string; readonly phase: 2 | 3; readonly arrival: number }

/**
 * Opens under A, the open next finished by made-up stages. `stages(life, n)` gives the n-th opening's (from 1) dependencies
 * and its finish, with `served` resolved once a submission for exam-1 has been served in that opening.
 */
async function opening(store: Dying, clock: FakeClock, headSeq: number, plan: {
  readonly early: readonly Arrival<Item>[];
  readonly duringPhase2?: readonly Arrival<Item>[];
  /** An arrival while the opening gathers its items, before phase 2 has set its hold. */
  readonly gathering?: boolean;
  /** The first opening takes exam-1's submission and then fails, a known failed write; the second has nothing to wait for. */
  readonly failFirst?: boolean;
  /**
   * The first opening's serve of exam-1's submission is a known failed write, which stops its loop; something then
   * arrives in the gap before its finish notices, at its next guard. The second has nothing to wait for (M1.18e-r0-F2).
   */
  readonly failServe?: boolean;
}) {
  const served: Served[] = [];
  let gapThrew: unknown;
  let arrive: ((a: Arrival<Item>) => void) | undefined;
  let phase: 2 | 3 = 2;
  let openings = 0;
  let submitted: () => void = () => undefined;
  const next = (life: Omit<Life<Item>, 'owing'>): NextStages => {
    openings++;
    const n = openings;
    const exam = new Promise<void>((resolve) => { submitted = resolve; });
    const after = (plan.failFirst === true || plan.failServe === true) && n === 2;
    if (plan.gathering === true) arrive!(arrival(`gathering ${n}`));
    return {
      dependencies: () => (after ? [] : [{ occasion: 'exam-1', ended: false }]),
      finish: async (token, hold, guard) => {
        for (const a of plan.duringPhase2 ?? []) arrive!({ ...a, label: `${labelOf(a as Item)} ${n}` } as Arrival<Item>);
        if (plan.failServe === true && n === 1) {
          await settle();
          ok(life.loop.stopped, 'the failed serve stopped the loop');
          try { arrive!(arrival('in the gap')); } catch (error) { gapThrew = error; }
          await guard(async () => undefined);
        }
        if (!after) await exam;
        if (plan.failFirst === true && n === 1) throw new EngineFault('the next\'s batch was refused');
        hold([]);
        await guard(() => life.write({
          entries: [{ kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: DAY, answers: headSeq,
            payload: { verb: 'next', part: 'block', fields: { day: { feast: 'St Cornelius', kind: 'a working day', hour: 'terce', weather: 'dry' }, place: 'the press' } } }],
          request: token, records: [{ kind: 'receipt', token, generation: 1, as_of: life.writer.head.chain.seq + 1, answer: 'wrote', batches: [headSeq, life.writer.head.chain.seq + 1] }],
        }));
        phase = 3;
      },
    };
  };
  store.arm(undefined, false);
  const life = await openEngine<Item>({
    ...options(store, clock, A), next,
    arrivals: (a) => { arrive = a; for (const x of plan.early) a(x); },
    serve: async (item) => {
      const label = labelOf(item);
      served.push({ label, phase, arrival: (item as { arrival: number }).arrival });
      if (plan.failServe === true && openings === 1 && label.startsWith('exam-1')) throw new EngineFault("the submission's commit was refused");
      if ((item as { occasion?: string }).occasion === 'exam-1') submitted();
    },
  });
  await life.loop.whenIdle();
  await settle();
  return { life, served, openings, gapThrew };
}

test('M1.18e, P8-L12: during phase 2 a submission the open next depends on is taken under the hold; requests, catch-ups and other submissions wait for phase 3, then are taken in the order they arrived', async () => {
  const { store, clock, headSeq } = await headed();
  const { life, served, openings: n } = await opening(store, clock, headSeq, {
    early: [arrival('request'), arrival('exam-2 submission', 'exam-2'), arrival('catch-up')],
    duringPhase2: [arrival('late request'), arrival('exam-1 submission', 'exam-1')],
    gathering: true,
  });
  equal(n, 1);
  ok(!life.loop.stopped, String(life.loop.stopReason));
  deepStrictEqual(served.map((s) => [s.label, s.phase]), [
    ['exam-1 submission 1', 2],
    ['request', 3], ['exam-2 submission', 3], ['catch-up', 3], ['gathering 1', 3], ['late request 1', 3],
  ]);
  // Each was handed over once, numbered in the order it arrived.
  deepStrictEqual(served.slice(1).map((s) => s.arrival), [...served.slice(1).map((s) => s.arrival)].sort((x, y) => x - y));
  // The next's end is written once, after the submission it waited for, and nothing else was written for the arrivals.
  const ends = (await commits(store)).filter((c) => c.records.some((r) => r.kind === 'receipt' && r.token === NEXT));
  equal(ends.length, 1);
  // Arrivals after phase 3 begins go straight to the loop and are taken in turn.
  life.arrive(arrival('after the opening'));
  await life.loop.whenIdle();
  await settle();
  deepStrictEqual(served.at(-1), { label: 'after the opening', phase: 3, arrival: served.at(-1)!.arrival });
  equal(served.length, 7);
});

test('M1.18e: an opening sent back to phase 1 by a known failed write gives the next life every arrival not yet taken, once each, in the order it arrived', async () => {
  const { store, clock, headSeq } = await headed();
  const { life, served, openings: n } = await opening(store, clock, headSeq, {
    early: [arrival('request'), arrival('exam-1 submission', 'exam-1'), arrival('catch-up')],
    duringPhase2: [arrival('late request')],
    failFirst: true,
  });
  equal(n, 2, 'the first opening failed in phase 2 and the second finished');
  ok(!life.loop.stopped, String(life.loop.stopReason));
  // The first life took exam-1's submission in phase 2, then failed: it is not given again. The second life is
  // given everything else, the first life's late request among them, before its own, in the order each arrived.
  deepStrictEqual(served.map((s) => [s.label, s.phase]), [
    ['exam-1 submission', 2], ['request', 3], ['catch-up', 3], ['late request 1', 3], ['late request 2', 3],
  ]);
  const second = served.slice(1).map((s) => s.arrival);
  deepStrictEqual(second, [...second].sort((x, y) => x - y));
});

test("M1.18e-r0-F1: a dependency's submission taken at once in phase 2, then a known failed write: the next life is not given it again", async () => {
  const { store, clock, headSeq } = await headed();
  const { life, served, openings: n } = await opening(store, clock, headSeq, {
    early: [arrival('request')],
    duringPhase2: [arrival('exam-1 submission', 'exam-1')],
    failFirst: true,
  });
  equal(n, 2);
  ok(!life.loop.stopped, String(life.loop.stopReason));
  // Life 1 took its submission at once, under the hold, then failed; life 2's own arrives in its phase 2 with
  // nothing to wait for, and waits for phase 3 with the request.
  deepStrictEqual(served.map((s) => [s.label, s.phase]), [['exam-1 submission 1', 2], ['request', 3], ['exam-1 submission 2', 3]]);
  deepStrictEqual(life.untaken(), []);
});

test('M1.18e-r0-F1: arrivals taken at once in phase 3 are not kept as untaken', async () => {
  const { store, clock, headSeq } = await headed();
  const { life, served } = await opening(store, clock, headSeq, { early: [], duringPhase2: [arrival('exam-1 submission', 'exam-1')] });
  for (const label of ['one', 'two', 'three']) life.arrive(arrival(label));
  await life.loop.whenIdle();
  await settle();
  deepStrictEqual(served.map((s) => [s.label, s.phase]), [['exam-1 submission 1', 2], ['one', 3], ['two', 3], ['three', 3]]);
  deepStrictEqual(life.untaken(), []);
});

test("M1.18e-r0-F2: an arrival after a serve's known failed write, before the restart, is not thrown back and reaches the next life once; after the last life stops, one is kept untaken", async () => {
  const { store, clock, headSeq } = await headed();
  const { life, served, openings: n, gapThrew } = await opening(store, clock, headSeq, {
    early: [arrival('request')],
    duringPhase2: [arrival('exam-1 submission', 'exam-1')],
    failServe: true,
  });
  equal(gapThrew, undefined, 'arrive never throws to its caller');
  equal(n, 2);
  ok(!life.loop.stopped, String(life.loop.stopReason));
  // The failed serve took the submission: it is not given again. The gap's arrival and the early request reach life 2.
  deepStrictEqual(served.map((s) => [s.label, s.phase]), [
    ['exam-1 submission 1', 2], ['request', 3], ['in the gap', 3], ['exam-1 submission 2', 3],
  ]);
  deepStrictEqual(life.untaken(), []);
  // A life whose loop has stopped, with no opening to follow in this process: kept, untaken, never thrown.
  life.loop.halt(new Error('the process is ending'));
  life.arrive(arrival('too late'));
  deepStrictEqual(life.untaken().map(labelOf), ['too late']);
  equal(served.length, 4);
});

// M1.18f, ruling #27: a finding settles every wait open on its occasion *found*, each glance's receipt in the same
// commit, referring to the finding's entries; an opening after a kill at that commit finds it done or undone whole.
const FOUND = 'glance-found-00000001';

/** Life 1 under A: the pass owed and its run started, then a glance waiting on the pass. */
async function waitingOnThePass(clock = new FakeClock(0)): Promise<{ store: Dying; clock: FakeClock; life: Life<Item>; step: number }> {
  const store = new Dying(canonicalJson({ campaign: 'a finding settles its waits' }));
  const life = await openEngine(options(store, clock, A));
  await life.write({ entries: [
    { kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'Summer comes.' } },
    { kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'The pass falls due.' } },
  ] });
  life.occasions.owe(PASS, 'the pass', CUTOFF);
  await life.write({ records: life.occasions.starting(PASS, 1, life.opened.life, clock.now())! });
  const request = { token: FOUND };
  const admission: RecordDraft = { kind: 'admission', token: FOUND, sender: { party: 'narrator', campaign: 'p05' }, generation: 1, operation: 'call', digest: requestDigest('call', request), request };
  const w = await life.write({
    entries: [{ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'Lienhart glances at the pass.' } }],
    request: FOUND, records: [admission], wait: { token: FOUND, occasion: PASS },
  });
  return { store, clock, life, step: w.head.seq };
}

/** The pass's finding, its run's acceptance: one entry, the run ended committed and the occasion closed. */
async function commitFinding(life: Life<Item>, own: boolean | readonly SettleOrder[] = false): Promise<number> {
  const run = life.occasions.running(PASS);
  ok(run !== undefined, 'the pass is running');
  const batch = life.writer.head.chain.seq + 1;
  // The preparer's accepted submission (section 7): its admission and receipt, its batch, the run's end and the close.
  const token = submissionToken(run, 1);
  const request = { from: { run: { ...run }, ordinal: 1 }, items: [{ opaque: true }] };
  await life.write({
    entries: [{ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'The pass is found clear.' } }],
    request: token,
    records: [
      { kind: 'admission', token, sender: { party: 'preparer', campaign: 'p05' }, generation: 1, operation: 'submission', digest: requestDigest('submission', request), request },
      ...life.occasions.onAccepted(run, batch),
    ],
    receipt: { token, generation: 1, answer: 'wrote', earlier: [] },
    // A caller that settles the waits itself: the opening adds no second settlement of the same wait.
    ...(own === false ? {} : { settles: own === true ? life.waits.onFinding(PASS) : own }),
  });
  return batch;
}

async function settlementsOf(store: MemoryStore) {
  const all = await commits(store);
  return all.flatMap((c, i) => c.records.filter((r) => (r.kind === 'wait settled' || r.kind === 'receipt') && r.token === FOUND).map((r) => ({ commit: i + 1, ...r })));
}

test('M1.18f, ruling #27: a finding committed through the opening settles the glance waiting on its occasion found, its receipt in the same commit, referring to the finding', async () => {
  const { store, life, step } = await waitingOnThePass();
  const batch = await commitFinding(life);
  const found = await settlementsOf(store);
  deepStrictEqual(found.map((r) => r.kind), ['wait settled', 'receipt']);
  equal(found[0]!.commit, found[1]!.commit, 'the receipt is in the settlement\'s commit');
  equal(found[0]!.settled, 'found');
  deepStrictEqual([found[1]!.answer, found[1]!.refers], ['found', [batch]]);
  deepStrictEqual(life.waits.open, [], 'no wait is left open');
  ok(!(await commits(store)).flatMap((c) => c.records).some((r) => r.kind === 'wait settled' && r.settled === 'waiting'));
  // Its timer, once due, writes nothing: the wait is settled once.
  life.loop.halt(new Error('the process ends'));
  const clock = new FakeClock(WAIT_MS + 60_000);
  const head = (await store.head()).commit;
  const again = await openEngine(options(store, clock, A));
  await again.loop.whenIdle();
  await settle();
  deepStrictEqual(await settlementsOf(store), found);
  ok((await store.head()).commit > head, 'the next opening writes its own opening');
  void step;
});

for (const durable of [true, false]) {
  test(`M1.18f, ruling #27: killed at the finding's commit, ${durable ? 'made durable' : 'lost'}: the next process finds the settlement and receipt ${durable ? 'done once' : 'not done, and the finding settles it once'}`, async () => {
    const { store, clock, life } = await waitingOnThePass();
    store.arm(1, durable);
    const error = await commitFinding(life).then(() => undefined, (e: unknown) => e);
    ok(error instanceof WriterKilled, String(error));
    life.loop.halt(error);
    store.arm(undefined, false);
    const next = await openEngine(options(store, clock, A));
    await next.loop.whenIdle();
    await settle();
    if (durable) {
      deepStrictEqual((await settlementsOf(store)).map((r) => r.kind), ['wait settled', 'receipt']);
      deepStrictEqual(next.waits.open, []);
    } else {
      deepStrictEqual(await settlementsOf(store), [], 'nothing of the lost commit is found');
      deepStrictEqual(next.waits.open.map((w) => w.token), [FOUND], 'the wait is still open');
      // The pass's interrupted run starts again in the new life; its finding now settles the wait once.
      const batch = await commitFinding(next);
      const found = await settlementsOf(store);
      deepStrictEqual(found.map((r) => [r.kind, r.kind === 'receipt' ? r.refers : r.settled]), [['wait settled', 'found'], ['receipt', [batch]]]);
    }
    // Opened once more: nothing is settled twice.
    const settled = await settlementsOf(store);
    next.loop.halt(new Error('the process ends'));
    const last = await openEngine(options(store, new FakeClock(WAIT_MS + 60_000), A));
    await last.loop.whenIdle();
    await settle();
    deepStrictEqual(await settlementsOf(store), settled);
  });
}

test('M1.18f: a finding whose commit already settles its waits found is not given a second settlement of them', async () => {
  const { store, life } = await waitingOnThePass();
  const batch = await commitFinding(life, true);
  const found = await settlementsOf(store);
  deepStrictEqual(found.map((r) => [r.kind, r.kind === 'receipt' ? r.refers : r.settled]), [['wait settled', 'found'], ['receipt', [batch]]]);
});

// M1.18f-r0-F1: which waits a finding settles, and only on a committed close.
/** A glance by `token` waiting on `occasion`, written through the opening; its waiting step. */
async function glance(life: Life<Item>, token: string, occasion: string): Promise<number> {
  const request = { token };
  const admission: RecordDraft = { kind: 'admission', token, sender: { party: 'narrator', campaign: 'p05' }, generation: 1, operation: 'call', digest: requestDigest('call', request), request };
  const w = await life.write({
    entries: [{ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: `A glance, ${token}.` } }],
    request: token, records: [admission], wait: { token, occasion },
  });
  return w.head.seq;
}

async function settlementsFor(store: MemoryStore, token: string) {
  const all = await commits(store);
  return all.flatMap((c, i) => c.records.filter((r) => (r.kind === 'wait settled' || r.kind === 'receipt') && r.token === token)
    .map((r) => ({ commit: i + 1, kind: r.kind, settled: r.settled, answer: r.answer, refers: r.refers })));
}

test('M1.18f-r0-F1: a finding settles every wait on its occasion found, each receipt in its commit, and no wait on another occasion, which settles waiting at its own deadline', async () => {
  const SECOND = 'glance-found-00000002';
  const OTHER = 'glance-other-00000001';
  const { store, life } = await waitingOnThePass();
  await glance(life, SECOND, PASS);
  const otherStep = await glance(life, OTHER, 'exam-1');
  const batch = await commitFinding(life);
  const first = await settlementsFor(store, FOUND);
  const second = await settlementsFor(store, SECOND);
  for (const s of [first, second]) {
    deepStrictEqual(s.map((r) => [r.kind, r.settled ?? r.answer]), [['wait settled', 'found'], ['receipt', 'found']]);
    deepStrictEqual(s[1]!.refers, [batch]);
  }
  equal(new Set([...first, ...second].map((r) => r.commit)).size, 1, 'both settlements and receipts are in the finding\'s commit');
  deepStrictEqual(await settlementsFor(store, OTHER), [], 'the wait on another occasion is not settled by this finding');
  deepStrictEqual(life.waits.open.map((w) => w.token), [OTHER]);
  // Its own deadline settles it waiting, once, referring to its own step; the pass's waits are not settled again.
  life.loop.halt(new Error('the process ends'));
  const later = await openEngine(options(store, new FakeClock(WAIT_MS + 60_000), A));
  await later.loop.whenIdle();
  await settle();
  deepStrictEqual((await settlementsFor(store, OTHER)).map((r) => [r.kind, r.settled ?? r.answer, r.refers]),
    [['wait settled', 'waiting', undefined], ['receipt', 'waiting', [otherStep]]]);
  deepStrictEqual(await settlementsFor(store, FOUND), first);
  deepStrictEqual(await settlementsFor(store, SECOND), second);
});

test('M1.18f-r0-F1: an occasion closed empty by the opening\'s own failure settles nothing found; its wait settles waiting once, at its deadline', async () => {
  const LATE = 'glance-empty-00000001';
  const clock = new FakeClock(0);
  const store = new Dying(canonicalJson({ campaign: 'an empty close settles nothing found' }));
  const first = await openEngine(options(store, clock, A));
  await first.write({ entries: [
    { kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'Summer comes.' } },
    { kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'The pass falls due.' } },
  ] });
  first.occasions.owe(PASS, 'the pass', CUTOFF);
  await first.write({ records: first.occasions.starting(PASS, 1, first.opened.life, clock.now())! });
  first.loop.halt(new Error('the process ends'));
  // The next life starts the pass again; its run times out, and the second run's timeout closes the pass empty.
  const wakeUps = new HarnessWakeUps(clock);
  const life = await openEngine(options(store, clock, A, wakeUps));
  await life.loop.whenIdle();
  clock.advance(RUN_MS);
  wakeUps.fire();
  await life.loop.whenIdle();
  await settle();
  equal(life.occasions.running(PASS)?.n, 2, 'the first failure starts the second run');
  // A glance on the pass, opened 30 seconds before the second run's deadline: still open when the pass closes.
  clock.set(2 * RUN_MS - 30_000);
  const step = await glance(life, LATE, PASS);
  clock.set(2 * RUN_MS);
  wakeUps.fire();
  await life.loop.whenIdle();
  await settle();
  ok(!life.loop.stopped, String(life.loop.stopReason));
  const closes = (await records(store)).filter((r) => r.kind === 'occasion closed');
  deepStrictEqual(closes.map((r) => r.outcome), ['empty']);
  deepStrictEqual(await settlementsFor(store, LATE), [], 'an empty close settles nothing found');
  deepStrictEqual(life.waits.open.map((w) => w.token), [LATE]);
  // At its deadline it settles waiting, once, its receipt referring to its waiting step.
  life.loop.halt(new Error('the process ends'));
  const later = await openEngine(options(store, new FakeClock(2 * RUN_MS - 30_000 + WAIT_MS + 1_000), A));
  await later.loop.whenIdle();
  await settle();
  deepStrictEqual((await settlementsFor(store, LATE)).map((r) => [r.kind, r.settled ?? r.answer, r.refers]),
    [['wait settled', 'waiting', undefined], ['receipt', 'waiting', [step]]]);
});

test('M1.18f-r1-F1: a settlement given for a wait the finding settles, but not the one it owes (a glance found without its receipt), is refused before the store; nothing is written, the store opens, and the finding then settles it once', async () => {
  const { store, clock, life } = await waitingOnThePass();
  const head = await store.head();
  const error = await commitFinding(life, [{ token: FOUND, settled: 'found' }]).then(() => undefined, (e: unknown) => e);
  ok(error instanceof RangeError && /settled found by this commit's finding/.test(error.message), String(error));
  deepStrictEqual(await store.head(), head, 'nothing was handed to the store');
  ok(!life.loop.stopped, String(life.loop.stopReason));
  deepStrictEqual(life.waits.open.map((w) => w.token), [FOUND]);
  // The same life writes the finding as owed; another opening then finds one settlement with its receipt.
  const batch = await commitFinding(life);
  life.loop.halt(new Error('the process ends'));
  const next = await openEngine(options(store, clock, A));
  await next.loop.whenIdle();
  await settle();
  deepStrictEqual((await settlementsFor(store, FOUND)).map((r) => [r.kind, r.settled ?? r.answer, r.refers]),
    [['wait settled', 'found', undefined], ['receipt', 'found', [batch]]]);
});

test('M1.18f-r1-F1 control: the settlement the finding owes, given by the caller, is written once and the store opens', async () => {
  const { store, clock, life } = await waitingOnThePass();
  const batch = await commitFinding(life, life.waits.onFinding(PASS));
  life.loop.halt(new Error('the process ends'));
  const next = await openEngine(options(store, clock, A));
  await next.loop.whenIdle();
  await settle();
  deepStrictEqual((await settlementsFor(store, FOUND)).map((r) => [r.kind, r.settled ?? r.answer, r.refers]),
    [['wait settled', 'found', undefined], ['receipt', 'found', [batch]]]);
});

// M1.18g, ruling #27: a glance's token resent is answered with the same reply its receipt gives, whether a finding
// settled it *found* or its deadline *waiting*, before and after a reopening (Part 8, section 5; P8-L7, P8-L11).
// The glance is served through the engine's request desk, whose worker opens its wait and ends with the request open;
// the opening writes the settlement and its receipt, and shows the desk each commit. The reply here is made up from
// the receipt alone: a glance's real reply is Part 2's `ask` return (M2, M3), rendered from the same receipt.
const RESENT = 'glance-resent-00000001';
const narrator = { party: 'narrator', campaign: 'p05' } as const;
const glanceOperation: OperationHandler = {
  serve: async (context) => {
    const { occasion } = context.request.payload as { occasion: string };
    const entries: EntryDraft[] = [{ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: `A glance, ${context.request.token}.` } }];
    try {
      await context.write({ entries, wait: { occasion }, written: '2026-12-07T16:00:00Z' });
    } catch (error) {
      // Its occasion's finding answers it now, so it waits for nothing (Part 8, section 5; M1.18g-r2-F1). The actual
      // answer is the step's (M2); this made-up glance answers with its own glance, written.
      if (!(error instanceof OccasionClosed)) throw error;
      await context.write({ entries, settle: { answer: 'wrote' }, written: '2026-12-07T16:00:00Z' });
    }
  },
  render: (receipt) => canonicalJson({ token: receipt.token, generation: receipt.generation, answer: receipt.answer, batches: [...(receipt.batches ?? [])], refers: [...(receipt.refers ?? [])] }),
};

/** An engine opened with its request desk: the desk writes through the life, and is shown every commit it writes. */
async function withDesk(store: Dying, clock: FakeClock): Promise<{ life: Life<Item>; desk: RequestDesk }> {
  let life: Life<Item> | undefined;
  const desk = new RequestDesk({
    writer: { write: ({ written: _written, ...order }) => life!.request(order) },
    generation: () => 1,
    operations: new Map([['call', glanceOperation]]),
  });
  life = await openEngine({ ...options(store, clock, A), requests: desk });
  return { life, desk };
}

const glanceAt = (desk: RequestDesk, occasion: string) =>
  desk.request({ sender: narrator, generation: 1, token: RESENT, operation: 'call', payload: canonicalJson({ occasion }) });

/** Whether a promise has settled, after the microtasks and immediates now queued. */
async function settled<T>(promise: Promise<T>): Promise<boolean> {
  let done = false;
  void promise.then(() => (done = true), () => (done = true));
  await settle();
  return done;
}

function replyOf(answer: Answer): string {
  if (answer.kind !== 'reply') throw new Error(`expected a reply, got ${JSON.stringify(answer)}`);
  return answer.body;
}

/** Life 1 with its desk: the pass owed and its run started; then the glance asked through the desk, waiting on `occasion`. */
async function askedThroughTheDesk(occasion: string, clock = new FakeClock(0)) {
  const store = new Dying(canonicalJson({ campaign: 'a glance resent' }));
  const { life, desk } = await withDesk(store, clock);
  await life.write({ entries: [
    { kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'Summer comes.' } },
    { kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'The pass falls due.' } },
  ] });
  life.occasions.owe(PASS, 'the pass', CUTOFF);
  await life.write({ records: life.occasions.starting(PASS, 1, life.opened.life, clock.now())! });
  const first = glanceAt(desk, occasion);
  await settle();
  deepStrictEqual(life.waits.open.map((w) => [w.token, w.occasion]), [[RESENT, occasion]], 'the desk\'s worker opened the glance\'s wait');
  const step = life.waits.open[0]!.step;
  return { store, clock, life, desk, first, step };
}

test('M1.18g, ruling #27: a glance settled found by its finding answers its waiting caller, every resend and a status question with the reply its receipt gives, the same bytes after a reopening', async () => {
  const { store, clock, life, desk, first, step } = await askedThroughTheDesk(PASS);
  // Open: its caller, a resend and a status question all wait for the answer; none is a receipt or a status.
  const resent = glanceAt(desk, PASS);
  const asked = desk.status({ sender: narrator, generation: 1, token: RESENT });
  ok(!(await settled(first)) && !(await settled(resent)) && !(await settled(asked)), 'nothing is answered while the glance waits');
  const batch = await commitFinding(life);
  ok(await settled(first), 'the finding\'s receipt answers the waiting caller');
  const body = replyOf(await first);
  deepStrictEqual(JSON.parse(body), { token: RESENT, generation: 1, answer: 'found', batches: [step], refers: [batch] });
  equal(replyOf(await resent), body);
  equal(replyOf(await asked), body);
  equal(replyOf(await glanceAt(desk, PASS)), body, 'a resend after the answer');
  // A reopening, in a new process with a new desk: the resend gets the same bytes, read from the store.
  life.loop.halt(new Error('the process ends'));
  const later = await withDesk(store, new FakeClock(clock.now() + WAIT_MS + 60_000));
  await later.life.loop.whenIdle();
  await settle();
  equal(replyOf(await glanceAt(later.desk, PASS)), body);
  equal(replyOf(await later.desk.status({ sender: narrator, generation: 1, token: RESENT })), body);
  deepStrictEqual((await settlementsFor(store, RESENT)).map((r) => [r.kind, r.settled ?? r.answer]), [['wait settled', 'found'], ['receipt', 'found']], 'settled once');
});

test('M1.18g, ruling #27, P8-L11: a glance whose deadline passed while the engine was down is answered waiting at the opening; its resend gets waiting, before and after the finding lands and after a further reopening', async () => {
  const { store, clock, life, desk, step } = await askedThroughTheDesk(PASS);
  ok(!(await settled(glanceAt(desk, PASS))), 'open: the resend waits');
  life.loop.halt(new Error('the process ends'));
  // Down past the deadline. The next process's desk holds the glance open from the store; its timer settles it.
  clock.set(WAIT_MS + 1_000);
  const second = await withDesk(store, clock);
  const early = glanceAt(second.desk, PASS);
  // Finishing it at opening serves nothing again: it waits for its settlement, as the resend does.
  const resumed = second.desk.resume(RESENT);
  await second.life.loop.whenIdle();
  await settle();
  ok(await settled(early), 'the timer\'s receipt answers a resend made while it was open');
  const body = replyOf(await early);
  equal(replyOf(await resumed), body, 'resumed, it is answered by its settlement, its glance not served again');
  deepStrictEqual(JSON.parse(body), { token: RESENT, generation: 1, answer: 'waiting', batches: [step], refers: [step] });
  // The pass's interrupted run starts again in this life; its finding lands after the glance's answer and changes nothing.
  await commitFinding(second.life);
  equal(replyOf(await glanceAt(second.desk, PASS)), body, 'the later finding settles nothing: still waiting');
  second.life.loop.halt(new Error('the process ends'));
  const third = await withDesk(store, new FakeClock(clock.now() + 60_000));
  await third.life.loop.whenIdle();
  await settle();
  equal(replyOf(await glanceAt(third.desk, PASS)), body, 'after a further reopening');
  deepStrictEqual((await settlementsFor(store, RESENT)).map((r) => [r.kind, r.settled ?? r.answer]), [['wait settled', 'waiting'], ['receipt', 'waiting']], 'settled once');
});

for (const durable of [true, false]) {
  test(`M1.18g, ruling #27: killed at the finding's commit, ${durable ? 'made durable' : 'lost'}: the next process's resend gets ${durable ? 'found, from the store' : 'the answer once the finding settles it'}`, async () => {
    const { store, clock, life } = await askedThroughTheDesk(PASS);
    store.arm(1, durable);
    const error = await commitFinding(life).then(() => undefined, (e: unknown) => e);
    ok(error instanceof WriterKilled, String(error));
    life.loop.halt(error);
    store.arm(undefined, false);
    const next = await withDesk(store, clock);
    const resent = glanceAt(next.desk, PASS);
    await next.life.loop.whenIdle();
    await settle();
    if (!durable) {
      ok(!(await settled(resent)), 'the finding was lost: the glance is still open, and its resend waits');
      await commitFinding(next.life);
    }
    ok(await settled(resent));
    const body = replyOf(await resent);
    equal((JSON.parse(body) as { answer: string }).answer, 'found');
    next.life.loop.halt(new Error('the process ends'));
    const last = await withDesk(store, new FakeClock(clock.now() + 60_000));
    await last.life.loop.whenIdle();
    equal(replyOf(await glanceAt(last.desk, PASS)), body);
  });
}

test('M1.18g: a glance\'s worker writes nothing after its wait is durable, and a commit cannot both open a wait and settle it', async () => {
  const store = new Dying(canonicalJson({ campaign: 'a broken glance' }));
  const clock = new FakeClock(0);
  let life: Life<Item> | undefined;
  const broken = (second: Step): OperationHandler => ({
    serve: async (context) => {
      await context.write({ entries: [{ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'A glance.' } }], wait: { occasion: 'exam-1' }, written: '2026-12-07T16:00:00Z' });
      await context.write(second);
    },
    render: () => '{}',
  });
  const desk = new RequestDesk({
    writer: { write: ({ written: _written, ...order }) => life!.request(order) },
    generation: () => 1,
    operations: new Map([
      ['call', broken({ settle: { answer: 'waiting', refers: [1] }, written: '2026-12-07T16:00:00Z' })],
      ['ask', { serve: async (context) => { await context.write({ wait: { occasion: 'exam-2' }, settle: { answer: 'waiting' }, written: '2026-12-07T16:00:00Z' }); }, render: () => '{}' }],
    ]),
  });
  life = await openEngine({ ...options(store, clock, A), requests: desk });
  const head = (await store.head()).commit;
  void desk.request({ sender: narrator, generation: 1, token: RESENT, operation: 'call', payload: canonicalJson({}) });
  await settle();
  equal((await store.head()).commit, head + 1, 'only the wait\'s commit is written');
  ok(desk.failures.some((e) => e instanceof WorkerBroken && /waits/.test(e.message)), String(desk.failures));
  void desk.request({ sender: narrator, generation: 1, token: 'glance-broken-0000002', operation: 'ask', payload: canonicalJson({}) });
  await settle();
  equal((await store.head()).commit, head + 1, 'nothing more is written');
  ok(desk.failures.some((e) => e instanceof WorkerBroken && /does not settle/.test(e.message)), String(desk.failures));
});

test('M1.18g: an opening sent back to phase 1 by a known failed write seeds its desk again keeping its requests, so a resend made before the restart is answered once the glance settles', async () => {
  const { store, clock, life, step } = await askedThroughTheDesk('exam-1');
  life.loop.halt(new Error('the process ends'));
  clock.set(WAIT_MS + 1_000);
  // The next process opens under B: phase 1's commit, then the release's correction, refused once (a known failed write).
  let current: Life<Item> | undefined;
  const desk = new RequestDesk({
    writer: { write: ({ written: _written, ...order }) => current!.request(order) },
    generation: () => 1,
    operations: new Map([['call', glanceOperation]]),
  });
  let handed = 0;
  let resent: Promise<Answer> | undefined;
  store.onCommit = () => {
    if (++handed !== 2) return;
    resent = glanceAt(desk, 'exam-1');
    throw new WriteFailed("the release's correction was refused");
  };
  current = await openEngine({ ...options(store, clock, B), requests: desk });
  store.onCommit = undefined;
  await current.loop.whenIdle();
  await settle();
  ok(resent !== undefined && handed > 2, 'the resend was made in the first attempt, which was sent back to phase 1');
  ok(await settled(resent), 'the resend made before the restart is answered');
  const body = replyOf(await resent);
  deepStrictEqual(JSON.parse(body), { token: RESENT, generation: 1, answer: 'waiting', batches: [step], refers: [step] });
  equal(replyOf(await glanceAt(desk, 'exam-1')), body);
});

test('M1.18g: a glance still open at a reopening is finished by waiting for its settlement, never served again; its deadline answers it waiting', async () => {
  const { store, clock, life, step } = await askedThroughTheDesk('exam-1');
  life.loop.halt(new Error('the process ends'));
  // Down 30 seconds: the wait runs to its recorded deadline in the next process.
  clock.set(30_000);
  const wakeUps = new HarnessWakeUps(clock);
  let current: Life<Item> | undefined;
  const desk = new RequestDesk({
    writer: { write: ({ written: _written, ...order }) => current!.request(order) },
    generation: () => 1,
    operations: new Map([['call', glanceOperation]]),
  });
  current = await openEngine({ ...options(store, clock, A, wakeUps), requests: desk });
  await current.loop.whenIdle();
  const head = (await store.head()).commit;
  const resumed = desk.resume(RESENT);
  ok(!(await settled(resumed)), 'open until its deadline');
  equal((await store.head()).commit, head, 'resuming it writes nothing');
  deepStrictEqual(desk.failures, []);
  clock.set(WAIT_MS + 1_000);
  wakeUps.fire();
  await current.loop.whenIdle();
  await settle();
  ok(await settled(resumed));
  const body = replyOf(await resumed);
  deepStrictEqual(JSON.parse(body), { token: RESENT, generation: 1, answer: 'waiting', batches: [step], refers: [step] });
  equal(replyOf(await glanceAt(desk, 'exam-1')), body);
});

// M1.18g-r0-F1: a glance opened while the life runs is timed in that life, in section 8's order with what is
// delivered, its wait's commit handed in only under a confirmed wake-up covering its deadline (Part 11, section 7).
async function liveGlance(opts: {
  readonly wakeUps?: (clock: FakeClock) => HarnessWakeUps; readonly gate?: Promise<void>; readonly clock?: FakeClock;
} = {}) {
  const clock = opts.clock ?? new FakeClock(0);
  const wakeUps = opts.wakeUps?.(clock) ?? new HarnessWakeUps(clock);
  const store = new Dying(canonicalJson({ campaign: 'a glance timed in its own life' }));
  let life: Life<Item> | undefined;
  // The desk writes as the loop takes what it serves (`Life.request`; M1.18g-r1-F1).
  const desk = new RequestDesk({
    writer: { write: ({ written: _written, ...order }) => life!.request(order) },
    generation: () => 1,
    operations: new Map([['call', glanceOperation]]),
  });
  const served: string[] = [];
  life = await openEngine({
    ...options(store, clock, A, wakeUps), requests: desk,
    serve: async (item) => {
      const label = labelOf(item);
      served.push(label);
      if (label === 'slow') await opts.gate;
      if (label === 'finding') await commitFinding(life!);
    },
  });
  await life.write({ entries: [
    { kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'Summer comes.' } },
    { kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'The pass falls due.' } },
  ] });
  life.occasions.owe(PASS, 'the pass', CUTOFF);
  await life.write({ records: life.occasions.starting(PASS, 1, life.opened.life, clock.now())! });
  return { clock, wakeUps, store, life, desk, served };
}

const answerOf = (body: string): string => (JSON.parse(body) as { answer: string }).answer;

test('M1.18g-r0-F1: a glance opened in the life is settled waiting at its deadline in that same life, with no reopening: its caller, a resend and a status question get one reply, and a finding delivered after it changes nothing', async () => {
  const { clock, wakeUps, store, life, desk, served } = await liveGlance();
  const first = glanceAt(desk, PASS);
  await settle();
  const [wait] = life.waits.open;
  ok(wait !== undefined && wait.deadline === WAIT_MS, 'its deadline is stamped at the hand-in, ninety seconds on');
  ok(life.loop.items.some((i) => isWaitTimer(i) && i.wait === RESENT), 'its timer is the loop\'s');
  const resent = glanceAt(desk, PASS);
  const asked = desk.status({ sender: narrator, generation: 1, token: RESENT });
  clock.set(WAIT_MS - 1);
  wakeUps.fire();
  await life.loop.whenIdle();
  ok(!(await settled(first)), 'open until its deadline');
  clock.set(WAIT_MS + 1);
  wakeUps.fire();
  await life.loop.whenIdle();
  ok(await settled(first), 'its deadline answers it in this life');
  const body = replyOf(await first);
  deepStrictEqual(JSON.parse(body), { token: RESENT, generation: 1, answer: 'waiting', batches: [wait.step], refers: [wait.step] });
  equal(replyOf(await resent), body);
  equal(replyOf(await asked), body);
  const once = await settlementsFor(store, RESENT);
  deepStrictEqual(once.map((r) => [r.kind, r.settled ?? r.answer]), [['wait settled', 'waiting'], ['receipt', 'waiting']]);
  equal(once[0]!.commit, once[1]!.commit, 'the settlement and its receipt in one commit');
  // The finding, delivered at 91 seconds, commits and settles nothing of the glance.
  clock.set(91_000);
  life.arrive(arrival('finding', PASS));
  await life.loop.whenIdle();
  await settle();
  deepStrictEqual(served, ['finding']);
  equal(replyOf(await glanceAt(desk, PASS)), body);
  deepStrictEqual(await settlementsFor(store, RESENT), once);
});

test('M1.18g-r0-F1, P8-L7: a finding delivered at 91 seconds, before the deadline\'s timer is taken, is behind it: the glance is answered waiting', async () => {
  const { clock, store, life, desk, served } = await liveGlance();
  const first = glanceAt(desk, PASS);
  await settle();
  clock.set(91_000);
  life.arrive(arrival('finding', PASS));
  await life.loop.whenIdle();
  await settle();
  deepStrictEqual(served, ['finding'], 'the finding is committed after the timer');
  equal(answerOf(replyOf(await first)), 'waiting');
  deepStrictEqual((await settlementsFor(store, RESENT)).map((r) => [r.kind, r.settled ?? r.answer]), [['wait settled', 'waiting'], ['receipt', 'waiting']]);
});

test('M1.18g-r0-F1, P8-L7: a finding delivered at 89 seconds behind a slow commit, and not begun until 92, was eligible first: the glance is answered found', async () => {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  const { clock, wakeUps, store, life, desk, served } = await liveGlance({ gate });
  const first = glanceAt(desk, PASS);
  await settle();
  clock.set(88_000);
  life.arrive(arrival('slow'));
  await settle();
  clock.set(89_000);
  life.arrive(arrival('finding', PASS));
  await settle();
  clock.set(92_000);
  wakeUps.fire();
  await settle();
  open();
  await life.loop.whenIdle();
  await settle();
  deepStrictEqual(served, ['slow', 'finding']);
  equal(answerOf(replyOf(await first)), 'found');
  deepStrictEqual((await settlementsFor(store, RESENT)).map((r) => [r.kind, r.settled ?? r.answer]), [['wait settled', 'found'], ['receipt', 'found']]);
  // Its timer, taken after, writes nothing: the wait is settled once.
  wakeUps.fire();
  await life.loop.whenIdle();
  equal((await settlementsFor(store, RESENT)).length, 2);
});

test('M1.18g-r0-F1: a glance whose wait no confirmed wake-up covers is not written: no uncovered deadline, and its caller gets engine-fault', async () => {
  const { store, desk, life } = await liveGlance({
    wakeUps: (clock) => new (class extends HarnessWakeUps {
      override arm(at: number): Promise<void> {
        return at >= clock.now() + WAIT_MS ? Promise.reject(new Error('the platform refused the wake-up')) : super.arm(at);
      }
    })(clock),
  });
  const head = (await store.head()).commit;
  const pending = glanceAt(desk, PASS);
  ok(await settled(pending), 'answered at once, not left waiting on a wait never written');
  deepStrictEqual(await pending, { kind: 'status', status: 'engine-fault' });
  equal((await store.head()).commit, head, 'nothing is written');
  ok(!(await commits(store)).flatMap((c) => c.records).some((r) => r.kind === 'wait opened'), 'no wait is opened without its wake-up');
  deepStrictEqual(life.waits.open, []);
});

test('M1.18g-r0-F2: only a glance waits through the desk; a next asking to open its wait there is refused before anything is written', async () => {
  const { store, life } = await liveGlance();
  const desk = new RequestDesk({
    writer: { write: ({ written: _written, ...order }) => life.request(order) },
    generation: () => 1,
    operations: new Map([['next', glanceOperation]]),
  });
  const head = (await store.head()).commit;
  const pending = desk.request({ sender: narrator, generation: 1, token: 'narr-next-wait-0001', operation: 'next', payload: canonicalJson({ occasion: PASS }) });
  ok(await settled(pending), 'answered at once, not left open');
  deepStrictEqual(await pending, { kind: 'status', status: 'engine-fault' });
  equal((await store.head()).commit, head, 'nothing is written');
  ok(desk.failures.some((e) => e instanceof WorkerBroken && /only a glance waits/.test(e.message)), String(desk.failures));
});

test("M1.18g-r0-F1: a glance's confirmed wake-up spent between its confirmation and the hand-in refuses that hand-in; the wait is armed again and written once, covered", async () => {
  const clock = new SpendingClock(0);
  let deadlineArms = 0;
  const { store, life, desk } = await liveGlance({
    clock,
    wakeUps: (c) => new (class extends HarnessWakeUps {
      override arm(at: number): Promise<void> {
        if (at < c.now() + WAIT_MS) return super.arm(at);
        deadlineArms++;
        // Confirmed; the very next clock reading (the writer's, at the hand-in) finds it spent.
        return super.arm(at).then(() => { if (deadlineArms === 1) clock.spend = () => this.fire(); });
      }
    })(c),
  });
  const covered: boolean[] = [];
  store.onCommit = (plan) => {
    for (const r of plan.records) {
      const record = JSON.parse(r.text) as { kind: string; deadline?: string };
      if (record.kind === 'wait opened') covered.push(life.loop.covers(Date.parse(record.deadline!)));
    }
  };
  void glanceAt(desk, PASS);
  await settle();
  deepStrictEqual(covered, [true], 'the wait reached the store only while its deadline was covered');
  ok(deadlineArms >= 2, 'armed again after the spent wake-up');
  equal((await commits(store)).flatMap((c) => c.records).filter((r) => r.kind === 'wait opened').length, 1, 'written once');
});

// M1.18g-r1-F1: the desk's commit has the writer through its durable report and its observation, as a serve does
// (section 8; Part 11, sections 7 and 8), so a finding delivered meanwhile is taken after it and derives its commit
// from the wait then open (ruling #27).
test('M1.18g-r1-F1: a finding delivered while a glance\'s wait commit is handed in and unreported is not begun until that commit is durable and seen; it then settles the wait found, the receipt in its own commit, once', async () => {
  const { clock, wakeUps, store, life, desk, served } = await liveGlance();
  let report!: () => void;
  const reported = new Promise<void>((resolve) => { report = resolve; });
  let handed = false;
  store.report = (plan) => (plan.records.some((r) => kinds(r.text) === 'wait opened') ? ((handed = true), reported) : undefined);
  const first = glanceAt(desk, PASS);
  await settle();
  ok(handed, 'the wait\'s commit is handed in');
  deepStrictEqual(life.waits.open, [], 'and not yet seen');
  clock.set(1_000);
  life.arrive(arrival('finding', PASS));
  await settle();
  deepStrictEqual(served, [], 'the finding is not begun while the wait\'s commit is unreported');
  store.report = undefined;
  report();
  await settle();
  await life.loop.whenIdle();
  await settle();
  deepStrictEqual(served, ['finding']);
  ok(await settled(first), 'the glance is answered by the finding');
  const body = replyOf(await first);
  equal(answerOf(body), 'found');
  const once = await settlementsFor(store, RESENT);
  deepStrictEqual(once.map((r) => [r.kind, r.settled ?? r.answer]), [['wait settled', 'found'], ['receipt', 'found']]);
  equal(once[0]!.commit, once[1]!.commit, 'the settlement and its receipt in one commit');
  const all = await commits(store);
  ok(all[once[0]!.commit - 1]!.records.some((r) => r.kind === 'occasion closed' && r.outcome === 'committed'), 'the finding\'s own commit');
  equal(replyOf(await glanceAt(desk, PASS)), body, 'a resend gets the same bytes');
  equal(replyOf(await desk.status({ sender: narrator, generation: 1, token: RESENT })), body, 'and a status question');
  deepStrictEqual(life.waits.open, []);
  // Its timer, once due, writes nothing.
  const head = (await store.head()).commit;
  clock.set(WAIT_MS + 60_000);
  wakeUps.fire();
  await life.loop.whenIdle();
  await settle();
  equal((await store.head()).commit, head, 'no later timer write');
  deepStrictEqual(await settlementsFor(store, RESENT), once);
  // The book reopens: its history is whole.
  life.loop.halt(new Error('the process ends'));
  const again = await openEngine(options(store, clock, A));
  deepStrictEqual(again.waits.open, []);
  again.loop.halt(new Error('the process ends'));
});

// M1.18g-r2-F1: a commit that opens a wait is judged under the writer, from what is then durable and seen: never on
// an occasion already closed (Part 8, section 5; the fold's damage, section 9, step 2).
const FRESH = 'glance-fresh-00000001';
const freshAt = (desk: RequestDesk, occasion: string) =>
  desk.request({ sender: narrator, generation: 1, token: FRESH, operation: 'call', payload: canonicalJson({ occasion }) });

/** After the glance is answered: no wait opened or timed for it, nothing written after its deadline, the book reopens. */
async function noStaleWait(t: Awaited<ReturnType<typeof liveGlance>>, token: string): Promise<void> {
  const { clock, wakeUps, store, life } = t;
  ok(!(await commits(store)).flatMap((c) => c.records).some((r) => r.kind === 'wait opened' && r.token === token), 'no wait is opened on the closed occasion');
  ok(!life.loop.items.some((i) => isWaitTimer(i) && i.wait === token), 'and none is timed');
  deepStrictEqual(life.waits.open, []);
  ok(life.loop.stopReason === undefined, 'the loop goes on');
  const head = (await store.head()).commit;
  clock.set(clock.now() + WAIT_MS + 60_000);
  wakeUps.fire();
  await life.loop.whenIdle();
  await settle();
  equal((await store.head()).commit, head, 'nothing more is written');
  life.loop.halt(new Error('the process ends'));
  const again = await openEngine(options(store, clock, A));
  deepStrictEqual(again.waits.open, [], 'the book reopens');
  again.loop.halt(new Error('the process ends'));
}

test('M1.18g-r2-F1: a glance asked while its occasion\'s finding is handed in and unreported asks to wait; under the writer, once the finding is seen, no wait is opened: its worker answers instead, one answer to its caller, a resend and a status question, and the book reopens', async () => {
  const t = await liveGlance();
  const { clock, store, life, desk, served } = t;
  let report!: () => void;
  const reported = new Promise<void>((resolve) => { report = resolve; });
  let handed = false;
  store.report = (plan) => (plan.records.some((r) => kinds(r.text) === 'occasion closed') ? ((handed = true), reported) : undefined);
  clock.set(1_000);
  life.arrive(arrival('finding', PASS));
  await settle();
  deepStrictEqual(served, ['finding']);
  ok(handed, 'the finding\'s commit is handed in');
  equal(life.occasions.state(PASS), 'running', 'and not yet seen, so the glance asks to wait');
  const first = freshAt(desk, PASS);
  await settle();
  ok(!(await settled(first)), 'its commit waits for the writer');
  store.report = undefined;
  report();
  await life.loop.whenIdle();
  await settle();
  ok(await settled(first), 'answered once the finding is seen');
  const body = replyOf(await first);
  equal(answerOf(body), 'wrote');
  equal(replyOf(await freshAt(desk, PASS)), body, 'a resend gets the same bytes');
  equal(replyOf(await desk.status({ sender: narrator, generation: 1, token: FRESH })), body, 'and a status question');
  await noStaleWait(t, FRESH);
});

test('M1.18g-r2-F1: a glance asked once its occasion\'s finding is durable and seen opens no wait: its worker answers instead, and the book reopens', async () => {
  const t = await liveGlance();
  const { clock, life, desk, served } = t;
  clock.set(1_000);
  life.arrive(arrival('finding', PASS));
  await life.loop.whenIdle();
  await settle();
  deepStrictEqual(served, ['finding']);
  equal(life.occasions.state(PASS), 'closed');
  const body = replyOf(await freshAt(desk, PASS));
  equal(answerOf(body), 'wrote');
  equal(replyOf(await freshAt(desk, PASS)), body, 'a resend gets the same bytes');
  await noStaleWait(t, FRESH);
});

test('M1.18g-r2-F1: through Life.request, a commit opening a wait on a closed occasion is refused with OccasionClosed, writing nothing; the loop goes on', async () => {
  const t = await liveGlance();
  const { clock, store, life } = t;
  clock.set(1_000);
  life.arrive(arrival('finding', PASS));
  await life.loop.whenIdle();
  await settle();
  const head = (await store.head()).commit;
  let thrown: unknown;
  try {
    await life.request({ entries: [{ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'A late glance.' } }], wait: { token: FRESH, occasion: PASS } });
  } catch (error) {
    thrown = error;
  }
  ok(thrown instanceof OccasionClosed && thrown.occasion === PASS, 'refused before the store');
  equal((await store.head()).commit, head, 'nothing is written');
  await noStaleWait(t, FRESH);
});

test('M1.18k: a wait settled found in a commit that does not close its occasion is refused before the store, so no opening finds the book damaged', async () => {
  const { store, clock, life } = await waitingOnThePass();
  const head = await store.head();
  // A bare finding: an entry with the waits the pass's finding would settle, but no run accepted and no close.
  const error = await life.write({
    entries: [{ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text: 'A finding with no close.' } }],
    settles: life.waits.onFinding(PASS),
  }).then(() => undefined, (e: unknown) => e);
  ok(error instanceof RangeError && /settled found only by its finding/.test(error.message), String(error));
  deepStrictEqual(await store.head(), head, 'nothing was written');
  ok(!life.waits.isSettled(FOUND), 'the glance still waits');
  // The book opens whole (`options` fails the test on a book-damaged notice), the glance still open on the pass.
  life.loop.halt(new Error('the process ends'));
  const next = await openEngine(options(store, clock, A));
  deepStrictEqual(next.waits.open.map((w) => w.token), [FOUND]);
  await next.loop.whenIdle(); // the pass's run, interrupted, starts again in phase 3
  // Its finding, the pass's run accepted and the occasion closed, still settles it.
  const batch = await commitFinding(next);
  ok(next.waits.isSettled(FOUND));
  ok(batch > head.seq);
});


// M1.19: a session's anchor, joined to the writer (Part 8, section 10, A73). Once a session's opening (B12) is durable,
// the platform's anchor is recorded, and until it is durable the writer is held: the session's reply, anything written
// or taken after it, and any resend or status question about it wait. A refused session is not anchored.
const STEWARD: Sender = { party: 'steward', campaign: 'p05' };
const RELAY: Sender = { party: 'relay', campaign: 'p05', player: 'lienhart' };
const SESSION = 'session-token-0001';

// Two routes write a session's commit: a request's (`Life.request`, outside any serve) and a serve's (`Life.write`, from
// the serve of an arrival the loop took: section 8's order, M1.18d). Each must anchor it (M1.19-r0-F1).
type Route = 'request' | 'serve';
const ROUTES: readonly Route[] = ['request', 'serve'];

/** More for a session's life: its ports (a copy port, a notice sender), or the store and clock of a life before it. */
type More = Partial<Pick<EngineOpening<Item>, 'copy' | 'sendNotice' | 'onKill'>> & { readonly store?: Dying; readonly clock?: FakeClock };

async function sessionLife(anchor: (commit: number) => Promise<unknown>, route: Route = 'request', more: More = {}) {
  const { store: given, clock: kept, ...ports } = more;
  const clock = kept ?? new FakeClock(0);
  const store = given ?? new Dying(canonicalJson({ campaign: 'a session anchored' }));
  let sessions = 0;
  const book: MessageBook = {
    playerOf: (c) => (c === 'hans' ? 'lienhart' : undefined),
    hasCharacter: (p) => p === 'lienhart',
    pendingStop: () => undefined,
    now: () => ({ fiction: { day: '1495-09-16', minute: 600 }, scene: null }),
    sessions: () => sessions,
    entry: () => undefined,
    asAt: () => ({ reader: { role: 'steward' }, options: {} }),
  };
  let life: Life<Item> | undefined;
  const desk = new RequestDesk({
    writer: { write: async ({ written: _written, ...order }) => {
      const w = await (route === 'request' ? life!.request(order) : life!.write(order));
      if (holdsSessionOpening(w)) sessions++;
      return w;
    } },
    generation: () => 1,
    operations: messageOperations({ schemas, book, written: () => '2026-12-08T12:00:00Z' }),
  });
  const served: string[] = [];
  life = await openEngine({
    ...options(store, clock, A), registry: { characterOf: (player: string) => (player === 'lienhart' ? 'hans' : undefined) }, requests: desk, anchor, ...ports,
    serve: async (item) => {
      served.push(labelOf(item));
      const send = (item as { send?: () => Promise<unknown> }).send;
      if (send !== undefined) await send();
    },
  });
  type Request = Parameters<RequestDesk['request']>[0];
  // On the serve route a request arrives, and is answered from the serve of the item the loop takes for it.
  const send = (request: Request): Promise<Awaited<ReturnType<RequestDesk['request']>>> => {
    if (route === 'request') return desk.request(request);
    return new Promise((resolve, reject) => {
      life!.loop.add({ kind: 'delivery', at: 0, arrival: life!.loop.arrival(), label: `request ${request.token}`, send: () => desk.request(request).then(resolve, reject) } as unknown as Item);
    });
  };
  const open = (players: readonly string[], token = SESSION) =>
    send({ sender: STEWARD, generation: 1, token, operation: 'session', payload: canonicalJson({ players: [...players] }) });
  return { clock, store, life, desk, served, open, send };
}

for (const route of ROUTES) {
  // What the serve route itself takes: the item a request arrived as.
  const took = (...tokens: string[]): string[] => (route === 'serve' ? tokens.map((t) => `request ${t}`) : []);

  test(`M1.19, ${route} route: a session's reply, a resend and a status question wait for its anchor, with the writer held; the anchor names the commit holding its receipt`, async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const anchored: number[] = [];
    const { store, life, desk, served, open } = await sessionLife(async (commit) => { anchored.push(commit); await gate; }, route);
    const first = open(['lienhart']);
    await settle();
    const head = (await store.head()).commit;
    deepStrictEqual(anchored, [head], 'the anchor is asked for the session\'s commit, once it is durable');
    const [receipt] = (await commits(store)).at(-1)!.records.filter((r) => r.kind === 'receipt');
    ok(receipt !== undefined && receipt.token === SESSION, 'the commit holds the session\'s receipt');
    const resent = open(['lienhart']);
    const asked = desk.status({ sender: STEWARD, generation: 1, token: SESSION });
    life.loop.add({ kind: 'delivery', at: 0, arrival: life.loop.arrival(), label: 'after' } as unknown as Item);
    await settle();
    ok(!(await settled(first)), 'the reply waits for the anchor');
    ok(!(await settled(resent)), 'and a resend');
    ok(!(await settled(asked)), 'and a status question');
    deepStrictEqual(served, took(SESSION), 'nothing more is taken while the anchor is pending: the writer is held');
    equal((await store.head()).commit, head, 'nothing more is written');
    release();
    await life.loop.whenIdle();
    await settle();
    const body = await first;
    ok(body.kind === 'reply' && (JSON.parse(body.body) as { answer: string }).answer === 'wrote', `the session is answered written: ${JSON.stringify(body)}`);
    deepStrictEqual(await resent, body, 'the resend gets the same answer');
    deepStrictEqual(await asked, body, 'and the status question');
    deepStrictEqual(served, [...took(SESSION, SESSION), 'after'], 'then the loop goes on');
    deepStrictEqual(anchored, [head], 'anchored once');
    life.loop.halt(new Error('the process ends'));
  });

  test(`M1.19, ${route} route: a session's opening refused in the ledger alone is not anchored and holds nothing; nor is a message`, async () => {
    const anchored: number[] = [];
    const { life, open, send } = await sessionLife(async (commit) => { anchored.push(commit); }, route);
    const refused = await open([]);
    ok(refused.kind === 'reply' && (JSON.parse(refused.body) as { answer: string }).answer === 'refused', `the refusal is answered: ${JSON.stringify(refused)}`);
    const said = await send({ sender: RELAY, generation: 1, token: 'message-token-0001', operation: 'message', payload: canonicalJson({ character: 'hans', text: 'Hello.' }) });
    ok(said.kind === 'reply' && (JSON.parse(said.body) as { answer: string }).answer === 'wrote', `the message is written: ${JSON.stringify(said)}`);
    deepStrictEqual(anchored, [], 'no session entry, no anchor');
    await open(['lienhart'], 'session-token-0002');
    equal(anchored.length, 1, 'a session that opens is anchored');
    life.loop.halt(new Error('the process ends'));
  });

  test(`M1.19, ${route} route: an anchor that fails stops the life before the session is answered, and nothing more is written; the session's commit stays durable for the next opening to anchor`, async () => {
    const failure = new Error('the journal refused the anchor');
    const kills: WriterKilled[] = [];
    const { store, life, open, served, desk } = await sessionLife(async () => { throw failure; }, route, { onKill: (k) => kills.push(k) });
    const answer = open(['lienhart']);
    ok(!(await settled(answer)), 'no reply and no status: whether the session is anchored is unknown (A72)');
    const killed = life.loop.stopReason;
    ok(life.loop.stopped && killed instanceof WriterKilled && killed.cause === failure, 'the life is killed by the unconfirmed anchor');
    deepStrictEqual(kills, [killed], 'and its owner told once');
    const asked = [desk.request({ sender: STEWARD, generation: 1, token: SESSION, operation: 'session', payload: canonicalJson({ players: ['lienhart'] }) }),
      desk.status({ sender: STEWARD, generation: 1, token: SESSION })];
    for (const a of asked) ok(!(await settled(a)), 'a resend and a status question are not answered by the killed life');
    const head = (await store.head()).commit;
    ok((await commits(store)).at(-1)!.records.some((r) => r.kind === 'receipt' && r.token === SESSION), 'the session\'s commit is durable');
    let refused: unknown;
    try { life.loop.add({ kind: 'delivery', at: 0, arrival: life.loop.arrival(), label: 'after' } as unknown as Item); } catch (e) { refused = e; }
    ok(refused instanceof Error && (refused as { cause?: unknown }).cause === killed, 'the stopped loop takes nothing more');
    await settle();
    deepStrictEqual(served, took(SESSION), 'nothing more is taken');
    equal((await store.head()).commit, head, 'nothing is written');
  });
}

// M1.19b: a session's checked copy, joined to the writer (Part 8, section 10; B21). Once a session's anchor is durable,
// its copy is owed: an administrative item the loop takes under the writer. The platform copies the store through the
// commit holding the session's receipt, and the engine commits *copy*, or *copy-failed* if the copy failed its check,
// in the one commit that ends the attempt. A fault writes nothing and stops the life; the next opening takes the copy
// again at the same position.
type Rec = {
  kind: string; position: Position; token?: string; batches?: number[]; generation?: number; copy?: string; session?: number; holds?: Position;
  notice?: { kind: string; cause: Position; concerns?: { entry?: number } };
};
const COPY_ID = 'c0'.repeat(32);

async function recordsOf(store: MemoryStore): Promise<{ commit: number; records: Rec[] }[]> {
  const head = await store.head();
  return (await store.commits(1, head.commit)).map((c) => ({ commit: c.commit, records: c.records.map((r) => JSON.parse(r.text) as Rec) }));
}

/** The commit holding a session's receipt, and the receipt. */
async function receiptOf(store: MemoryStore, token = SESSION): Promise<{ commit: number; receipt: Rec; entry: number }> {
  for (const c of await recordsOf(store)) {
    for (const r of c.records) if (r.kind === 'receipt' && r.token === token) return { commit: c.commit, receipt: r, entry: r.batches![0]! };
  }
  throw new Error(`no receipt holds ${token}`);
}

const copiesIn = async (store: MemoryStore): Promise<Rec[]> => (await recordsOf(store)).flatMap((c) => c.records.filter((r) => r.kind === 'copy'));
const copyFailuresIn = async (store: MemoryStore): Promise<Rec[]> =>
  (await recordsOf(store)).flatMap((c) => c.records.filter((r) => r.kind === 'notice raised' && r.notice?.kind === 'copy-failed'));
const wrote = (a: Answer): boolean => a.kind === 'reply' && (JSON.parse(a.body) as { answer: string }).answer === 'wrote';

/** The next life on the same store, its copy port recording the sessions it is asked to copy, verifying each. */
async function nextLife(store: Dying, clock: FakeClock) {
  const asked: SessionCopy[] = [];
  const { life } = await sessionLife(async () => {}, 'request', { store, clock, copy: async (s) => { asked.push(s); return { verified: COPY_ID }; } });
  await life.loop.whenIdle();
  await settle();
  life.loop.halt(new Error('the process ends'));
  return asked;
}

for (const route of ROUTES) {
  test(`M1.19b, ${route} route: once the session's anchor is durable its copy is taken under the writer, through the commit holding its receipt, and its copy record committed`, async () => {
    const calls: string[] = [];
    const { store, life, open } = await sessionLife(async (c) => { calls.push(`anchor ${c}`); }, route, {
      copy: async (s) => { calls.push(`copy ${s.commit}`); return { verified: COPY_ID }; },
    });
    ok(wrote(await open(['lienhart'])), 'the session is answered written');
    await life.loop.whenIdle();
    await settle();
    const { commit, receipt, entry } = await receiptOf(store);
    deepStrictEqual(calls, [`anchor ${commit}`, `copy ${commit}`], 'the copy is taken after the anchor, through the session\'s commit');
    const copies = await copiesIn(store);
    equal(copies.length, 1, 'one copy record');
    const [copy] = copies;
    deepStrictEqual(
      { generation: copy!.generation, copy: copy!.copy, session: copy!.session, holds: copy!.holds },
      { generation: 1, copy: COPY_ID, session: entry, holds: receipt.position },
      'it names the copy, the session\'s entry and the receipt\'s whole position',
    );
    equal(copy!.position.commit, commit + 1, 'in the commit after the session\'s');
    equal((await store.head()).commit, commit + 1, 'and nothing else is written');
    life.loop.halt(new Error('the process ends'));
  });
}

// M1.AN12b (Part 8, section 46): a copy names its session's entry, the one batch its receipt names, never the
// session's number. Play before the session makes the two differ: the actual copy is taken, the whole store folds,
// and the same copy naming the number instead is refused by the engine's fold.
for (const route of ROUTES) {
  test(`M1.AN12b, ${route} route: after a message, the session's entry is not its number; the copy names the entry, and the fold refuses one naming the number`, async () => {
    const { store, life, open, send } = await sessionLife(async () => {}, route, { copy: async () => ({ verified: COPY_ID }) });
    const said = await send({ sender: RELAY, generation: 1, token: 'message-token-0001', operation: 'message', payload: canonicalJson({ character: 'hans', text: 'Hello.' }) });
    ok(wrote(said), 'the message is written first');
    ok(wrote(await open(['lienhart'])), 'then the session');
    await life.loop.whenIdle();
    await settle();
    const { commit, receipt, entry } = await receiptOf(store);
    const all = await store.commits(1, (await store.head()).commit);
    const sessionEntry = JSON.parse(all[commit - 1]!.entries[0]!.text) as { seq: number; kind: string; payload: { what: string; fields: { session: number } } };
    deepStrictEqual([sessionEntry.kind, sessionEntry.payload.what, sessionEntry.payload.fields.session], ['world', 'session', 1], 'the first session');
    ok(entry > 1 && sessionEntry.seq === entry, `its entry ${entry} is not its number 1`);
    const [copy] = await copiesIn(store);
    deepStrictEqual({ session: copy!.session, holds: copy!.holds }, { session: entry, holds: receipt.position }, 'the copy names the entry and the receipt');
    life.loop.halt(new Error('the process ends'));

    const fold = new LedgerFold(schemas);
    for (const c of all.slice(0, -1)) deepStrictEqual(fold.take(c), [], `commit ${c.commit} folds`);
    const last = all.at(-1)!;
    const renamed = {
      ...last,
      records: last.records.map((r) => {
        const v = JSON.parse(r.text) as Rec;
        return v.kind === 'copy' ? { text: canonicalJson({ ...v, session: 1 }) } : r;
      }),
    };
    deepStrictEqual(fold.check(renamed).map((f) => f.rule), ["a copy naming another session than its receipt's batch"], 'naming the number is refused');
    deepStrictEqual(fold.take(last), [], 'the actual copy folds');
  });
}

test('M1.19b: a copy that fails its check raises copy-failed in the one commit that ends the attempt, concerning the session\'s entry; the notice is sent, and no opening takes the copy again', async () => {
  const sent: Raised[] = [];
  const { store, clock, life, open } = await sessionLife(async () => {}, 'request', {
    copy: async () => ({ failed: 'the copy read back does not carry its identity' }),
    sendNotice: (r) => { sent.push(r); },
  });
  ok(wrote(await open(['lienhart'])));
  await life.loop.whenIdle();
  await settle();
  const { commit, entry } = await receiptOf(store);
  const last = (await recordsOf(store)).at(-1)!;
  equal(last.commit, commit + 1, 'the attempt ends in the next commit');
  deepStrictEqual(last.records.map((r) => r.kind), ['notice raised'], 'which raises the notice alone');
  const [raised] = last.records;
  equal(raised!.notice!.kind, 'copy-failed');
  deepStrictEqual(raised!.notice!.concerns, { entry }, 'concerning the session\'s entry');
  deepStrictEqual(raised!.notice!.cause, raised!.position, 'its cause is its own record');
  equal((await copiesIn(store)).length, 0, 'no copy record');
  deepStrictEqual(sent.map((r) => [r.notice.kind, r.position]), [['copy-failed', raised!.position]], 'the notice is sent');
  life.loop.halt(new Error('the process ends'));
  deepStrictEqual(await nextLife(store, clock), [], 'a copy that failed its check is not owed again');
  equal((await copyFailuresIn(store)).length, 1);
});

test('M1.19b: a fault in the copy writes nothing and stops the life; the next opening takes it again at the same position and records it once', async () => {
  const fault = new Error('the disk filled while copying');
  const { store, clock, life, open } = await sessionLife(async () => {}, 'request', { copy: async () => { throw fault; } });
  ok(wrote(await open(['lienhart'])), 'the session is answered before its copy is taken');
  await life.loop.whenIdle();
  await settle();
  ok(life.loop.stopped && life.loop.stopReason === fault, 'the fault stops the life');
  const { commit, receipt, entry } = await receiptOf(store);
  equal((await store.head()).commit, commit, 'nothing is written');
  deepStrictEqual(await nextLife(store, clock), [{ commit, entry, holds: receipt.position }], 'the next opening takes the copy at the same position');
  const copies = await copiesIn(store);
  equal(copies.length, 1);
  deepStrictEqual(copies[0]!.holds, receipt.position);
  deepStrictEqual(await nextLife(store, clock), [], 'and it is owed no more');
  equal((await copiesIn(store)).length, 1, 'recorded once');
});

for (const durable of [true, false]) {
  test(`M1.19b: a kill at the copy record's commit, ${durable ? 'durable' : 'lost'}: the next opening ${durable ? 'owes no copy' : 'takes the copy again'}, and it is recorded once`, async () => {
    const holder: { store?: Dying } = {};
    const first = await sessionLife(async () => {}, 'request', { copy: async () => { holder.store!.arm(1, durable); return { verified: COPY_ID }; } });
    holder.store = first.store;
    ok(wrote(await first.open(['lienhart'])));
    await first.life.loop.whenIdle();
    await settle();
    ok(first.life.loop.stopped, 'the kill stops the life');
    equal((await copiesIn(first.store)).length, durable ? 1 : 0);
    first.store.arm(undefined, false);
    equal((await nextLife(first.store, first.clock)).length, durable ? 0 : 1);
    equal((await copiesIn(first.store)).length, 1, 'recorded once');
  });
}

// M1.19b-r1-F1: a copy is only ever of a session anchored (section 10, *The anchor*). The copy port is refused without
// the anchor port, before the store is touched; with both, a session whose anchor fails is not copied.
test('M1.19b-r1-F1: an opening given a copy port without an anchor port is refused before the store is read or written', async () => {
  const clock = new FakeClock(0);
  const store = new Dying(canonicalJson({ campaign: 'a copy with no anchor' }));
  const touched: string[] = [];
  const watched = new Proxy(store, {
    get(target, key) {
      const value = Reflect.get(target, key, target) as unknown;
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => { touched.push(String(key)); return (value as (...a: unknown[]) => unknown).apply(target, args); };
    },
  });
  let asked = 0;
  let refused: unknown;
  try {
    await openEngine({ ...options(watched, clock, A), copy: async () => { asked++; return { verified: COPY_ID }; } });
  } catch (error) {
    refused = error;
  }
  ok(refused instanceof RangeError && /anchor/.test(refused.message), `the opening is refused: ${String(refused)}`);
  deepStrictEqual(touched, [], 'the store is neither read nor written');
  equal(asked, 0, 'nothing is copied');
  // The controls: the anchor port alone, and both ports, open on the same store.
  const alone = await openEngine({ ...options(store, clock, A), anchor: async () => {} });
  alone.loop.halt(new Error('the process ends'));
  const both = await openEngine({ ...options(store, clock, A), anchor: async () => {}, copy: async () => ({ verified: COPY_ID }) });
  both.loop.halt(new Error('the process ends'));
});

test('M1.19b-r1-F1: a session whose anchor fails is not copied: the life stops before its copy is owed', async () => {
  const failure = new Error('the journal refused the anchor');
  const asked: SessionCopy[] = [];
  const { store, life, open } = await sessionLife(async () => { throw failure; }, 'request', { copy: async (s) => { asked.push(s); return { verified: COPY_ID }; } });
  ok(!(await settled(open(['lienhart']))), 'no reply');
  await life.loop.whenIdle();
  await settle();
  ok(life.loop.stopped && (life.loop.stopReason as WriterKilled).cause === failure, 'the anchor\'s failure kills the life');
  deepStrictEqual(asked, [], 'the session is not copied');
  equal((await copiesIn(store)).length, 0, 'no copy record');
});

// M1.19c: a restore fences the live writer. On the harness, a store fenced once a restore's intent is recorded refuses
// every later write, writing nothing, as the node adapter's `GenerationFenced` does: the engine's next write fails, its life
// stops, no reply says it was written, and nothing more is written or sent.
test("M1.19c: a store fenced by a restore refuses the live engine's next write: its life stops and nothing more is written", async () => {
  const store = new Dying(canonicalJson({ campaign: 'a restore fences the writer' }));
  let fenced = false;
  const tried: number[] = [];
  store.onCommit = (plan) => {
    tried.push(plan.commit);
    if (fenced) throw new WriteFailed(`commit ${plan.commit}: the generation is fenced by a restore`);
  };
  const { life, open, served } = await sessionLife(async () => {}, 'request', { store });
  ok(wrote(await open(['lienhart'])), 'the session opens before the restore');
  await life.loop.whenIdle();
  const head = await store.head();
  const sent = served.length;
  fenced = true; // the restore's intent is recorded
  ok(!wrote(await open(['lienhart'], 'session-after-the-fence')), 'no reply that the next session was written');
  await life.loop.whenIdle();
  await settle();
  ok(life.loop.stopped && life.loop.stopReason instanceof Error, `the refused write stops the life: ${String(life.loop.stopReason)}`);
  deepStrictEqual(await store.head(), head, 'nothing more is written');
  equal(tried.filter((c) => c > head.commit).length, 1, 'one write was tried, and refused; none after it');
  equal(served.length, sent, 'and nothing more is served');
});

test('M1.19b: a session refused in the ledger alone is not copied, nor is a message; a session that opens is', async () => {
  const asked: SessionCopy[] = [];
  const { store, life, open, send } = await sessionLife(async () => {}, 'request', { copy: async (s) => { asked.push(s); return { verified: COPY_ID }; } });
  await open([]);
  await send({ sender: RELAY, generation: 1, token: 'message-token-0001', operation: 'message', payload: canonicalJson({ character: 'hans', text: 'Hello.' }) });
  await life.loop.whenIdle();
  await settle();
  equal(asked.length, 0, 'no session entry, no copy');
  await open(['lienhart'], 'session-token-0002');
  await life.loop.whenIdle();
  await settle();
  equal(asked.length, 1, 'a session that opens is copied');
  equal(asked[0]!.commit, (await receiptOf(store, 'session-token-0002')).commit);
  life.loop.halt(new Error('the process ends'));
});

// P8-I6 must also hold when recovery opens a durable next with a live wait.
// The M1 fixture supplies the synthetic next stages while the real opening,
// loop, store and wait timer finish them.
test('actual phase 2 closes a durable search wait before releasing unrelated play', async () => {
  const moments: CommitMoment[] = [];
  const handing = new Map<number, number>();
  const { store, clock, headSeq } = await headed((store, clock) => {
    store.onCommit = plan => { handing.set(plan.commit, clock.now()); };
    store.report = async plan => {
      const handed = handing.get(plan.commit);
      ok(handed !== undefined, 'the durable commit has its own store hand-in');
      moments.push({ commit: plan.commit, handed, durable: clock.now() });
    };
  });
  const occasion = 'search-audit';
  const deadline = 90_000;
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets(), clock });
  await writer.write({
    entries: [{ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY,
      payload: { text: 'The search is waiting.' } }],
    request: NEXT, wait: { token: NEXT, occasion }, written: '2026-12-07T16:00:00Z',
  });
  const dependency = { created: 3, occasion, wait: NEXT, by: deadline };
  const seeded = decodeLedger(await store.commits(1, 3));
  checkDependencies(seeded, moments, [{ token: NEXT, head: 2, by: deadline, stages: [2, 3],
    dependencies: [dependency] }], clock.now());

  clock.set(deadline);
  const phases: { phase: 2 | 3; commit: number }[] = [];
  let writeUnrelated: (() => Promise<unknown>) | undefined;
  const life = await openEngine<Item>({
    ...options(store, clock, A),
    onPhase: phase => phases.push({ phase, commit: moments.at(-1)!.commit }),
    arrivals: accept => accept(arrival('after the dependency')),
    next: life => {
      writeUnrelated = () => life.write({
        entries: [{ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY,
          payload: { text: 'After the next.' } }],
      });
      return {
        dependencies: () => [{ occasion, wait: NEXT, ended: life.waits.isSettled(NEXT) }],
        finish: async (token, hold, guard) => {
          equal(token, NEXT);
          await life.loop.whenIdle();
          ok(life.waits.isSettled(NEXT), 'the actual due wait settled while phase 2 held the writer');
          hold([]);
          await guard(() => life.write({
            entries: [{ kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: DAY,
              answers: headSeq, payload: { verb: 'next', part: 'block', fields: { day: { feast: 'St Cornelius',
                kind: 'a working day', hour: 'terce', weather: 'dry' }, place: 'the press' } } }],
            request: token, records: [{ kind: 'receipt', token, generation: 1, as_of: 3, answer: 'wrote',
              batches: [1, 2, 3] }],
          }));
        },
      };
    },
    serve: async item => {
      equal(labelOf(item), 'after the dependency');
      ok(writeUnrelated);
      await writeUnrelated();
    },
  });
  await life.loop.whenIdle();
  ok(!life.loop.stopped, String(life.loop.stopReason));
  deepStrictEqual(phases, [{ phase: 2, commit: 4 }, { phase: 3, commit: 6 }]);
  const log = decodeLedger(await store.commits(1, (await store.head()).commit));
  equal(log.length, 7);
  checkDependencies(log, moments, [{ token: NEXT, head: 2, end: 6, by: deadline, stages: [2, 3, 6],
    dependencies: [dependency] }], clock.now());
  life.loop.halt(new Error('the process ends'));
});


// M1.24ov: independent schedule of an actual phase-2 search dependency.
// The next's stages/arrival are scripted M1 fixtures; the engine's opening,
// loop/hold, writer, wait timer and storage are the actual mechanisms. No
// claim about M3's natural next stages, M2 transport or full crash matrix.
type SearchKill = { readonly at: number; readonly durable: boolean };
const searchOccasion = 'search-audit';
const searchDeadline = 90_000;
const searchWritten = '2026-12-07T16:00:00Z';
const searchGenesis = '{"campaign":"arrivals while opening"}';
type SearchWrite = 'admin' | 'settle' | 'end' | 'correction' | 'unrelated';
interface SearchLifePlan {
  readonly engine: number;
  readonly before: number;
  readonly administrative: StoredCommit;
  readonly owed: readonly StoredCommit[];
  readonly writes: readonly StoredCommit[];
  readonly phase2Complete: boolean;
  readonly administrativePresent: boolean;
  readonly owedWritten: number;
  readonly kill?: SearchKill;
}
const scriptHash = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
function scriptJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(scriptJson).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const fields = value as Record<string, unknown>;
    return '{' + Object.keys(fields).sort().map(k => JSON.stringify(k) + ':' + scriptJson(fields[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}
function scriptCommit(commit: number, at: number, entries: readonly StoredEntry[], drafts: readonly object[]): StoredCommit {
  const records = drafts.map((r, n) => ({ text: scriptJson({ ...r, position: { commit, at, n } }) }));
  return { commit, entries, records, row: { text: scriptJson({
    commit, entries: entries.map(e => [e.seq, scriptHash(e.text)]), records: records.map(r => scriptHash(r.text)),
  }) } };
}
function searchPlan(kills: readonly SearchKill[], current = A) {
  if (current !== A && current !== B) throw new InvariantFailure('P8-I2', 'unknown search bundle release');
  const all: StoredCommit[] = [];
  let seq = 0, prev = scriptHash(searchGenesis), ledgerLife = 0;
  const batches: { commit: number; signature: string; seq: number }[] = [];
  const makeEntry = (draft: object): StoredEntry => {
    const n = ++seq;
    const text = scriptJson({ ...draft, seq: n, batch: n, prev, fiction: DAY, written: searchWritten, audience: { none: true } });
    prev = scriptHash(text);
    return { seq: n, text };
  };
  const append = (entries: readonly StoredEntry[], drafts: readonly object[], signature?: string): StoredCommit => {
    const c = scriptCommit(all.length + 1, seq, entries, drafts);
    all.push(c);
    if (signature !== undefined) batches.push({ commit: c.commit, signature, seq });
    return c;
  };
  const admin = (commit: number, at: number, life: number, release = A) =>
    scriptCommit(commit, at, [], [{ kind: 'opening', generation: 1, life, release }]);
  all.push(admin(1, 0, ++ledgerLife));
  append([makeEntry({ kind: 'call', writer: 'narrator', class: 'sealed', key: '["z1","next",0]', request: NEXT,
    payload: nextRequest })], [{ kind: 'admission', token: NEXT, generation: 1, operation: 'next',
    sender: { party: 'narrator', campaign: 'p05' }, digest: scriptHash(scriptJson({ operation: 'next', payload: nextRequest })),
    request: nextRequest }], 'call:next');
  append([makeEntry({ kind: 'shown', writer: 'narrator', class: 'patent', request: NEXT,
    payload: { text: 'The search is waiting.' } })],
    [{ kind: 'wait opened', token: NEXT, occasion: searchOccasion, step: 2, deadline: '1970-01-01T00:01:30.000Z' }], 'shown');
  const lives: SearchLifePlan[] = [];
  let settled = false, ended = false, endCommit: number | undefined;
  for (let engine = 1; engine <= kills.length + 1; engine++) {
    const kill = kills[engine - 1];
    const before = all.length;
    // Ruling #93: a begun next holds its earlier release for the whole
    // life, even if it ends during phase 2. Only a successor acquisition
    // finding the end durable may install B and write its correction.
    const release = ended ? current : A;
    const owesCorrection = release === B && !batches.some(b => b.signature === 'correction:release');
    const administrative = admin(before + 1, seq, ledgerLife + 1, release);
    const phase2Writes = 1 + Number(!settled) + Number(!ended);
    const stages: SearchWrite[] = ['admin', ...(!settled ? ['settle' as const] : []),
      ...(!ended ? ['end' as const] : []), ...(owesCorrection ? ['correction' as const] : []), 'unrelated'];
    // This focused family cuts only administrative and phase-2 writes,
    // not the separate phase-3 correction or unrelated delivery.
    if (kill !== undefined && (!Number.isSafeInteger(kill.at) || kill.at < 1 || kill.at > phase2Writes))
      throw new InvariantFailure('P8-I2', 'no independent search kill schedule');
    // Construct the entire owed plan without adopting any observed store
    // result. For absent writes the scripted counter/hash is rolled back.
    const save: { seq: number; prev: string; ledgerLife: number; settled: boolean; ended: boolean; endCommit: number | undefined; batches: number } =
      { seq, prev, ledgerLife, settled, ended, endCommit, batches: batches.length };
    const owed: StoredCommit[] = [];
    const writes: StoredCommit[] = [];
    let kept = kill === undefined ? stages.length : kill.at - (kill.durable ? 0 : 1);
    for (const [i, stage] of stages.entries()) {
      if (i === kept) {
        // Snapshot of the independently selected durable prefix.
        Object.assign(save, { seq, prev, ledgerLife, settled, ended, endCommit, batches: batches.length });
      }
      let c: StoredCommit;
      if (stage === 'admin') { c = administrative; all.push(c); ledgerLife++; }
      else if (stage === 'settle') {
        c = append([], [{ kind: 'wait settled', token: NEXT, settled: 'waiting' }]);
        settled = true;
        owed.push(c);
      } else if (stage === 'end') {
        c = append([makeEntry({ kind: 'return', writer: 'engine', class: 'sealed', request: NEXT, answers: 1,
          payload: { verb: 'next', part: 'block', fields: { day: { feast: 'St Cornelius', kind: 'a working day',
            hour: 'terce', weather: 'dry' }, place: 'the press' } } })],
          [{ kind: 'receipt', token: NEXT, generation: 1, as_of: 3, answer: 'wrote', batches: [1, 2, 3] }], 'return:next:block');
        ended = true; endCommit = c.commit; owed.push(c);
      } else if (stage === 'correction') {
        c = append([makeEntry({ kind: 'correction', writer: 'steward', class: 'patent',
          payload: { does: 'release', release: B, concerns: [], speaks_of: DAY, text: 'New rules.' } })], [], 'correction:release');
      } else c = append([makeEntry({ kind: 'shown', writer: 'narrator', class: 'patent',
        payload: { text: 'After the next.' } })], [], 'shown');
      if (i < kept) writes.push(c);
    }
    if (kill !== undefined) {
      all.length = before + kept;
      ({ seq, prev, ledgerLife, settled, ended, endCommit } = save);
      batches.length = save.batches;
    }
    lives.push({ engine, before, administrative, owed, writes, phase2Complete: kill === undefined,
      administrativePresent: kept >= 1, owedWritten: Math.min(owed.length, Math.max(0, kept - 1)),
      ...(kill === undefined ? {} : { kill }) });
  }
  if (endCommit === undefined) throw new InvariantFailure('P8-I6', 'script never completes the next');
  const completedAt = endCommit;
  const expectedPrefix = (kind: DurablePrefixContract['kind'], engine: number, commit: number): DurablePrefixContract => {
    const entries = batches.filter(b => b.commit <= commit);
    return { kind, engine, commit,
      book: { genesis: searchGenesis, batches: entries.map(b => ({ commit: b.commit, entries: [b.signature], moment: { ...DAY, minute: 0 } })) },
      warrants: { players: {}, entries: entries.map(b => ({ seq: b.seq, signature: b.signature, acts: [] })) },
      audiences: { players: {}, written: entries.map(b => ({ seq: b.seq, audience: { none: true } })) },
      readable: commit >= completedAt ? { [NEXT]: [] } : {},
    };
  };
  const prefixes = lives.flatMap(l => [expectedPrefix('acquire', l.engine, l.before),
    ...l.writes.map(c => expectedPrefix('durable', l.engine, c.commit))]);
  prefixes.push(expectedPrefix('end', lives.length, all.length));
  return { all, lives, prefixes, completedAt };
}
type SearchPlan = ReturnType<typeof searchPlan>;
type SearchAttempt = { readonly engine: number; readonly at: number; readonly commit: StoredCommit };
type SearchEarly = { readonly engine: number; readonly at: number; readonly armed: number | null; readonly prefix: DurablePoint };

// The clock schedule is an input, never a value learned from the writer.
// Compute attempted (including absent writes), durable and idle-prefix
// timing separately from the observed store. A settlement may not be
// attempted before the recorded wait deadline, even if the opening starts
// before it or a later opening steps the operational clock backwards.
function searchTiming(plan: SearchPlan, opens: readonly number[]) {
  if (opens.length !== plan.lives.length || opens.some(t => !Number.isSafeInteger(t)))
    throw new InvariantFailure('P8-I6', 'no independent search clock schedule');
  const attempts: SearchAttempt[] = [];
  const moments: CommitMoment[] = [1, 2, 3].map(commit => ({ commit, handed: 0, durable: 0 }));
  const early: { engine: number; at: number; commit: number }[] = [];
  const acquisition: number[] = [];
  let end = 0;
  for (const l of plan.lives) {
    let at = opens[l.engine - 1]!;
    acquisition.push(at);
    const writes = l.kill === undefined ? l.writes : [l.administrative, ...l.owed].slice(0, l.kill.at);
    const settle = (c: StoredCommit) => c.records.some(r => JSON.parse(r.text).kind === 'wait settled');
    if (at < searchDeadline && writes.some(settle)) {
      early.push({ engine: l.engine, at, commit: l.before + 1 });
      if (at < searchDeadline - 1)
        early.push({ engine: l.engine, at: searchDeadline - 1, commit: l.before + 1 });
    }
    for (const [i, c] of writes.entries()) {
      if (settle(c)) at = Math.max(at, searchDeadline);
      attempts.push({ engine: l.engine, at, commit: c });
      if (i < l.writes.length)
        moments.push({ commit: c.commit, handed: at, durable: at });
    }
    end = at;
  }
  return { attempts, moments, early, acquisition, end, bound: Math.max(searchDeadline, ...opens) };
}
type SearchTiming = ReturnType<typeof searchTiming>;
interface SearchObservation {
  readonly attempts: readonly SearchAttempt[];
  readonly early: readonly SearchEarly[];
  readonly physical: readonly DurablePoint[];
  readonly moments: readonly CommitMoment[];
  readonly phases: readonly { engine: number; phase: 2 | 3; point: number }[];
  readonly checks: readonly { engine: number; prefix: DurablePoint; attemptedBeforeCheck: readonly StoredCommit[] }[];
}
async function auditSearch(plan: SearchPlan, actual: SearchObservation,
  timing: SearchTiming = searchTiming(plan, plan.lives.map(() => searchDeadline))): Promise<void> {
  if (actual.moments.length !== plan.all.length)
    throw new InvariantFailure('P8-I6', 'missing or extraneous commit timing observation');
  for (const [i, m] of actual.moments.entries()) {
    const want = timing.moments[i];
    if (want === undefined || m.commit !== want.commit || m.handed !== want.handed || m.durable !== want.durable)
      throw new InvariantFailure('P8-I6', 'wrong independent search timing identity');
  }
  deepStrictEqual(actual.attempts, timing.attempts, 'P8-I6: actual search attempt bytes and times');
  deepStrictEqual(actual.early.map(p => ({ engine: p.engine, at: p.at, commit: p.prefix.head.commit })),
    timing.early, 'P8-I6: search pre-deadline observation census');
  for (const p of actual.early) {
    equal(p.armed, searchDeadline, 'P8-I6: actual search wake-up must be armed at its deadline');
    equal(p.prefix.at, p.at, 'P8-I6: pre-deadline clock identity');
    equal(p.prefix.genesis, searchGenesis, 'P8-I6: pre-deadline genesis');
    equal(p.prefix.engine, p.engine, 'P8-I6: pre-deadline engine identity');
    deepStrictEqual(p.prefix.commits, plan.all.slice(0, p.prefix.head.commit),
      'P8-I6: search pre-deadline durable bytes');
  }
  const physical = durablePrefixObserver(plan.prefixes);
  for (const p of actual.physical) {
    await physical(p);
    deepStrictEqual(p.commits, plan.all.slice(0, p.head.commit), 'independent search physical bytes');
    const c = p.head.commit;
    const expectedAt = p.kind === 'acquire' ? timing.acquisition[p.engine - 1] :
      p.kind === 'end' ? timing.end : timing.moments[c - 1]?.durable;
    equal(p.at, expectedAt, 'P8-I6: search physical boundary time');
    const end = c >= plan.completedAt ? plan.completedAt : undefined;
    checkDependencies(decodeLedger(p.commits), actual.moments.slice(0, c), [{ token: NEXT, head: 2,
      by: timing.bound, stages: end === undefined ? [2, 3] : [2, 3, end],
      ...(end === undefined ? {} : { end }),
      dependencies: [{ created: 3, occasion: searchOccasion, wait: NEXT, by: timing.bound }],
    }], p.at);
  }
  if (actual.physical.length !== plan.prefixes.length)
    throw new InvariantFailure('P9-I1', 'missing actual search physical census');
  const expectedPhaseCount = plan.lives.reduce((n, l) => n + (l.phase2Complete ? 2 : l.kill!.at === 1 ? 0 : 1), 0);
  if (actual.phases.length !== expectedPhaseCount || actual.phases.some(p =>
      !Number.isSafeInteger(p.engine) || p.engine < 1 || p.engine > plan.lives.length ||
      !Number.isSafeInteger(p.point) || p.point < 1 || p.point > actual.physical.length ||
      actual.physical[p.point - 1]?.engine !== p.engine || actual.physical[p.point - 1]?.kind !== 'durable'))
    throw new InvariantFailure('P8-I2', 'wrong or missing actual search phase census');
  if (actual.checks.length !== plan.lives.length)
    throw new InvariantFailure('P8-I2', 'missing or extraneous actual search check observation');
  for (const l of plan.lives) {
    const check = actual.checks[l.engine - 1];
    if (check?.engine !== l.engine || check.prefix.head.commit !== l.before || check.prefix.genesis !== searchGenesis)
      throw new InvariantFailure('P8-I2', 'wrong physical search check observation');
    const points = actual.physical.filter(p => p.engine === l.engine);
    const before = points[0]!.commits;
    const after = points.at(-1)!.commits;
    const phases = actual.phases.filter(p => p.engine === l.engine);
    const expectedPhases = l.phase2Complete ? [2, 3] : l.kill!.at === 1 ? [] : [2];
    deepStrictEqual(phases.map(p => p.phase), expectedPhases, 'P8-I2: actual search phase census');
    if (phases.length === 2 && phases[0]!.point > phases[1]!.point)
      throw new InvariantFailure('P8-I2', 'actual search phases reversed');
    const p1 = phases.length === 0 ? after : actual.physical[phases[0]!.point - 1]!.commits;
    const p2 = l.phase2Complete ? actual.physical[phases[1]!.point - 1]!.commits : after;
    checkOpeningPrefix({ before, beforeCheck: check.prefix.commits, phase1: p1, phase2: p2, attemptedBeforeCheck: check.attemptedBeforeCheck },
      { whole: true, administrative: l.administrative, owed: l.owed, administrativePresent: l.administrativePresent,
        owedWritten: l.owedWritten, phase2Complete: l.phase2Complete });
  }
}
async function actualSearch(kills: readonly SearchKill[] = [], opens: readonly number[] = kills.map(() => searchDeadline).concat(searchDeadline),
  actualOpens: readonly number[] = opens, armShift = 0, current = A, actualCurrent = current) {
  const plan = searchPlan(kills, current);
  const timing = searchTiming(plan, opens);
  const physical: DurablePoint[] = [], moments: CommitMoment[] = [];
  const attempts: SearchAttempt[] = [], early: SearchEarly[] = [];
  const phases: SearchObservation['phases'][number][] = [];
  const checks: SearchObservation['checks'][number][] = [];
  const handing = new Map<number, number>();
  let engine = 0;
  const { store, clock, headSeq } = await headed((s, c) => {
    s.onCommit = p => {
      handing.set(p.commit, c.now());
      if (engine > 0) attempts.push({ engine, at: c.now(), commit: structuredClone(p) });
    };
    s.physical = async () => {
      const point = await readDurablePoint(s, { kind: 'durable', engine, at: c.now(), events: physical.length });
      const handed = handing.get(point.head.commit);
      ok(handed !== undefined);
      moments.push({ commit: point.head.commit, handed, durable: c.now() });
      if (engine > 0) physical.push(point);
    };
  });
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets(), clock });
  await writer.write({ entries: [{ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY,
    payload: { text: 'The search is waiting.' } }], request: NEXT, wait: { token: NEXT, occasion: searchOccasion }, written: searchWritten });
  deepStrictEqual(await store.commits(1, 3), plan.all.slice(0, 3), 'independently scripted initial prefix');
  for (const l of plan.lives) {
    engine = l.engine;
    // A new local life recomputes its timers. Use the actual fake-clock
    // wake-up port, not a harness callback fired unconditionally at the
    // deadline. A wrong or missing engine arm must not pass the test.
    await clock.disarm();
    clock.set(actualOpens[engine - 1]!);
    const wakeUps: WakeUps = {
      arm: at => clock.arm(at + armShift),
      disarm: () => clock.disarm(),
      onWake: listener => clock.onWake(listener),
    };
    physical.push(await readDurablePoint(store, { kind: 'acquire', engine, at: clock.now(), events: physical.length }));
    store.arm(l.kill?.at, l.kill?.durable ?? false);
    // Observe the actual opening's read-only acquisition separately from
    // the independent audit's own backing-store reads. Before the admin
    // hand-in require genesis, head, every commit and the pending tails.
    let genesisRead = false, headRead = false, checked: DurablePoint | undefined;
    const read = new Set<number>();
    const earlyWrites: StoredCommit[] = [];
    const port: Store = {
      genesis: async () => { const value = await store.genesis(); genesisRead = true; return value; },
      head: async () => { const value = await store.head(); headRead = true; return value; },
      commits: async (from, to) => {
        const value = await store.commits(from, to);
        for (const c of value) read.add(c.commit);
        return value;
      },
      tails: async () => {
        const value = await store.tails();
        if (checked === undefined && genesisRead && headRead && Array.from({ length: l.before }, (_, i) => i + 1).every(n => read.has(n))) {
          checked = await readDurablePoint(store, { kind: 'acquire', engine, at: clock.now(), events: physical.length });
          checks.push({ engine, prefix: checked, attemptedBeforeCheck: earlyWrites });
        }
        return value;
      },
      commit: async p => {
        if (checked === undefined) earlyWrites.push(structuredClone(p));
        return store.commit(p);
      },
    };
    let writeUnrelated: (() => Promise<unknown>) | undefined;
    const open = async () => {
      const life = await openEngine<Item>({ ...options(store, clock, actualCurrent), wakeUps, store: port,
        onPhase: phase => phases.push({ engine, phase, point: physical.length }),
        arrivals: accept => accept(arrival('after the dependency')),
        items: l => { writeUnrelated = () => l.write({
          entries: [{ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY,
            payload: { text: 'After the next.' } }],
        }); return []; },
        next: life => ({
          dependencies: () => [{ occasion: searchOccasion, wait: NEXT, ended: life.waits.isSettled(NEXT) }],
          finish: async (token, hold, guard) => {
            equal(token, NEXT);
            equal(life.opened.release, A, 'P8-I2: begun search stages must retain the original release');
            await life.loop.whenIdle();
            if (life.loop.stopped) throw life.loop.stopReason;
            // The synthetic M1 stage has no finding. If the durable wait
            // is still pending, hold the real writer until its timer is due.
            // Probe an early wake-up before moving to the actual deadline.
            if (clock.now() < searchDeadline && l.owed.some(c => c.records.some(r => JSON.parse(r.text).kind === 'wait settled'))) {
              const probe = async () => {
                // whenIdle concerns the writer, not its asynchronous arm
                // confirmation. Let the port's microtasks finish, then
                // inspect the actually set alarm, not the engine's queue.
                await settle();
                if (life.loop.stopped) throw life.loop.stopReason;
                ok(!life.waits.isSettled(NEXT), 'search must remain unsettled before its deadline');
                equal(clock.armed, searchDeadline, 'P8-I6: actual search wake-up must be armed at its deadline');
                early.push({ engine, at: clock.now(), armed: clock.armed,
                  prefix: await readDurablePoint(store, { kind: 'acquire', engine, at: clock.now(), events: physical.length }) });
              };
              await probe();
              if (clock.now() < searchDeadline - 1) {
                clock.set(searchDeadline - 1);
                clock.spuriousWake();
                await life.loop.whenIdle();
                if (life.loop.stopped) throw life.loop.stopReason;
                await probe();
              }
              // Only a confirmed arm can deliver this wake-up.
              clock.set(searchDeadline);
              await life.loop.whenIdle();
              if (life.loop.stopped) throw life.loop.stopReason;
            }
            ok(life.waits.isSettled(NEXT));
            hold([]);
            await guard(() => life.write({
              entries: [{ kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: DAY,
                answers: headSeq, payload: { verb: 'next', part: 'block', fields: { day: { feast: 'St Cornelius',
                  kind: 'a working day', hour: 'terce', weather: 'dry' }, place: 'the press' } } }],
              request: token, records: [{ kind: 'receipt', token, generation: 1, as_of: 3, answer: 'wrote', batches: [1, 2, 3] }],
            }));
          },
        }),
        serve: async item => { equal(labelOf(item), 'after the dependency'); ok(writeUnrelated); await writeUnrelated(); },
      });
      await life.loop.whenIdle();
      if (life.loop.stopped) throw life.loop.stopReason;
      life.loop.halt(new Error('the process ends'));
    };
    if (l.kill !== undefined) await rejects(open(), WriterKilled);
    else await open();
  }
  physical.push(await readDurablePoint(store, { kind: 'end', engine, at: clock.now(), events: physical.length }));
  const observed = { physical, moments, phases, checks, attempts, early };
  await auditSearch(plan, observed, timing);
  return { plan, observed, timing };
}
test('P8-I2/P8-I6 actual next closes its dependency across each phase-1/2 store kill, present and absent', async () => {
  await actualSearch();
  for (const at of [1, 2, 3]) for (const durable of [false, true]) await actualSearch([{ at, durable }]);
  await actualSearch([{ at: 2, durable: true }, { at: 2, durable: false }]);
  await actualSearch([{ at: 2, durable: false }, { at: 2, durable: true }]);
});
test('P8-I2/P8-I6 actual search rejects missing durable prefix, false completion and missing timing', async () => {
  const { plan, observed } = await actualSearch([{ at: 2, durable: true }]);
  await rejects(auditSearch(plan, { ...observed, physical: observed.physical.filter(p => p.kind !== 'durable' || p.head.commit !== 5) }),
    /P9-I1: missing, extra or misplaced durable observation/);
  await rejects(auditSearch(plan, { ...observed, phases: observed.phases.filter(p => p.phase !== 3) }),
    /actual search phase census/);
  await rejects(auditSearch(plan, { ...observed, moments: observed.moments.slice(0, -1) }),
    /P8-I6: missing or extraneous commit timing observation/);
  await rejects(auditSearch(plan, { ...observed, moments: [...observed.moments, observed.moments.at(-1)!] }),
    /P8-I6: missing or extraneous commit timing observation/);
  await rejects(auditSearch(plan, { ...observed, moments: observed.moments.map((m, i) => i !== 3 ? m : { ...m, durable: m.durable + 1 }) }),
    /P8-I6: wrong independent search timing identity/);
  await rejects(auditSearch(plan, { ...observed, phases: observed.phases.map(p => p.phase === 3 ? { ...p, engine: 1 } : p) }),
    /P8-I2: wrong or missing actual search phase census/);
  await rejects(auditSearch(plan, { ...observed, checks: observed.checks.slice(1) }),
    /P8-I2: missing or extraneous actual search check observation/);
  await rejects(auditSearch(plan, { ...observed, checks: observed.checks.map(c => c.engine === 1 ?
    { ...c, attemptedBeforeCheck: [plan.lives[0]!.administrative] } : c) }), /P8-I2: phase 1 attempted a write before check/);
  throws(() => searchPlan([{ at: 4, durable: true }]), /no independent search kill schedule/);
});

// M1.24ozg: actual clock-crossing schedules for the M1 stand-in search
// (Part 8 §§5,8,9,13,15). The plan fixes every time and attempted prefix;
// a lost write is not a physical commit but remains an observed attempt.
for (const at of [30_000, 89_999, 90_000, 90_001, 120_000]) {
  test('M1.24ozg actual search opening clock '+at, async () => { await actualSearch([], [at]); });
}
for (const at of [1, 2, 3]) for (const durable of [false, true])
  for (const [first, second] of [[30_000, 60_000], [89_999, 90_000], [90_001, 60_001], [90_000, 210_000], [90_000, 270_000]] as const) {
    test('M1.24ozg actual search cut '+at+' present '+Number(durable)+' clocks '+first+'/'+second,
      async () => { await actualSearch([{ at, durable }], [first, second]); });
  }
for (const durable of [false, true]) {
  test('M1.24ozg repeated search settlement cut, recovery clock stepped back '+Number(durable), async () => {
    await actualSearch([{ at: 2, durable: false }, { at: 2, durable }], [89_999, 60_000, 120_000]);
  });
}
test('M1.24ozg actual search rejects wrong opening clock and missing or altered pre-deadline and attempted evidence', async () => {
  await rejects(actualSearch([], [89_999], [90_001]), /wrong independent search timing identity/);
  const { plan, observed, timing } = await actualSearch([{ at: 2, durable: false }], [30_000, 60_000]);
  await rejects(auditSearch(plan, { ...observed, early: observed.early.slice(1) }, timing), /search pre-deadline observation census/);
  await rejects(auditSearch(plan, { ...observed, early: observed.early.map((p, i) => i === 0 ?
    { ...p, prefix: { ...p.prefix, commits: p.prefix.commits.slice(0, -1) } } : p) }, timing), /search pre-deadline durable bytes/);
  await rejects(auditSearch(plan, { ...observed, attempts: observed.attempts.slice(1) }, timing), /actual search attempt bytes and times/);
  await rejects(auditSearch(plan, { ...observed, attempts: observed.attempts.map((a, i) => i === 1 ?
    { ...a, at: a.at - 1 } : a) }, timing), /actual search attempt bytes and times/);
  throws(() => searchTiming(plan, [90_000]), /no independent search clock schedule/);
});

// M1.24ozh: the same actual search schedules now depend on the real
// clock's arm, with an early/spurious wake followed by an exact deadline.
test('M1.24ozh actual search rejects an early or late wake-up arm and altered alarm evidence', async () => {
  for (const shift of [-1, 1]) {
    await rejects(actualSearch([], [30_000], [30_000], shift), /actual search wake-up must be armed at its deadline/);
  }
  const { plan, observed, timing } = await actualSearch([{ at: 2, durable: false }], [30_000, 60_000]);
  for (const armed of [null, searchDeadline - 1, searchDeadline + 1]) {
    await rejects(auditSearch(plan, { ...observed, early: observed.early.map((p, i) => i === 0 ?
      { ...p, armed } : p) }, timing), /actual search wake-up must be armed at its deadline/);
  }
});

// M1.24ozh: cross the deadline with the new bundle already present.
 // A present end cut is different from an absent end cut: only the former
 // permits B at the following acquisition, and its correction must be the
 // first phase-3 write, ahead of the unrelated delivery.
for (const at of [30_000, 89_999, 90_000, 90_001, 120_000]) {
  test('M1.24ozh changed bundle with begun search at '+at, async () => {
    await actualSearch([], [at], [at], 0, B);
  });
}
for (const at of [1, 2, 3]) for (const durable of [false, true])
  for (const [first, second] of [[30_000, 90_001], [90_001, 60_001], [89_999, 90_000]] as const) {
    test('M1.24ozh changed bundle search cut '+at+' present '+Number(durable)+' clocks '+first+'/'+second,
      async () => { await actualSearch([{ at, durable }], [first, second], [first, second], 0, B); });
  }
test('M1.24ozh changed bundle search rejects omission of new release after a durable end', async () => {
  await rejects(actualSearch([{ at: 3, durable: true }], [30_000, 120_000], [30_000, 120_000], 0, B, A),
    /actual search attempt bytes and times|wrong independent search timing identity|missing or extraneous commit timing observation/);
});
