// Waits (src/core/waits.ts, the writer's wait orders), bound to M1.15o's P8-L7 oracle
// (test/oracles/waits-vectors.ts) on a made-up campaign, through the engine's own writer,
// waits and writer's loop, against a store whose commits may be slow, and lost or durable
// whole when the engine is killed before they are reported.
import { deepStrictEqual, equal, ok, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { type EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { requestDigest, type Operation, type RecordDraft } from '../../src/core/ledger.ts';
import { WriterLoop } from '../../src/core/loop.ts';
import { holdFor, type Hold, type Item } from '../../src/core/order.ts';
import { NotYetDue, WakeUpLost, type WakeUps } from '../../src/core/ports/clock.ts';
import type { CommitPlan, Head, Store } from '../../src/core/ports/store.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { isWaitTimer, Waits } from '../../src/core/waits.ts';
import { BookWriter, WAIT_MS, type SettleOrder, type Written } from '../../src/core/writer.ts';
import { checkDependencies, type CommitMoment } from '../oracles/dependency-invariants.ts';
import { decodeLedger } from '../oracles/ledger-invariants.ts';
import { check, type DurableRecord, type Outcome, type Settlement, type Step, type WaitsUnderTest } from '../oracles/waits-vectors.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = canonicalJson({ campaign: 'F1: a glance at an examination nothing prepared' });
const secrets = conformanceSecrets();
const WRITTEN = '2026-12-05T09:00:00Z';
const RELEASE = 'ab'.repeat(32);

// A lawful entry standing for a step's batch, named for what it stands for (the writer's checks refuse a world entry whose
// `what` has no row: M1.9c).
const world = (what: string, fields: Record<string, number> = {}): EntryDraft => ({
  kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: { day: '1495-09-16' }, payload: { text: JSON.stringify({ what, fields }) },
});
const sender = (operation: Operation) =>
  operation !== 'message' ? { party: 'narrator', campaign: 'f1' } : { party: 'relay', campaign: 'f1', player: 'alex' };
const admission = (token: string, operation: Operation): RecordDraft => ({
  kind: 'admission', token, sender: sender(operation) as never, generation: 1, operation,
  digest: requestDigest(operation, { token }), request: { token },
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
};

/** Wake-ups the harness fires once it has handed over everything at an instant. */
class HarnessWakeUps implements WakeUps {
  #listener: (() => void) | null = null;
  readonly clock: FakeClock;
  constructor(clock: FakeClock) { this.clock = clock; }
  arm(at: number): Promise<void> { return this.clock.arm(at); }
  disarm(): Promise<void> { return this.clock.disarm(); }
  onWake(listener: () => void): void { this.#listener = listener; }
  fire(): void { this.#listener?.(); }
}

/** Later instants the harness must reach: a slow commit reported, a `next`'s stages done. */
class Agenda {
  #due: { at: number; fire: () => void }[] = [];
  at(at: number, fire: () => void): void { this.#due.push({ at, fire }); }
  get next(): number { return Math.min(Infinity, ...this.#due.map((d) => d.at)); }
  run(now: number): void {
    const due = this.#due.filter((d) => d.at <= now);
    this.#due = this.#due.filter((d) => d.at > now);
    for (const d of due) d.fire();
  }
  clear(): void { this.#due = []; }
}

/**
 * The store: memory, with a commit taking `lasts` milliseconds from the call to its report.
 * Killed with a commit in flight, it holds that commit whole (`durable`) or not at all.
 */
class SlowStore implements Store {
  readonly inner = new MemoryStore(genesis);
  lasts = 0;
  /** The clock read as each commit was handed over, by commit number. */
  readonly begun = new Map<number, number>();
  #pending: CommitPlan | undefined;
  readonly clock: FakeClock;
  readonly agenda: Agenda;
  constructor(clock: FakeClock, agenda: Agenda) { this.clock = clock; this.agenda = agenda; }
  genesis() { return this.inner.genesis(); }
  head() { return this.inner.head(); }
  commits(from: number, to: number) { return this.inner.commits(from, to); }
  tails() { return this.inner.tails(); }
  commit(plan: CommitPlan): Promise<Head> {
    this.begun.set(plan.commit, this.clock.now());
    if (this.lasts === 0) return this.inner.commit(plan);
    this.#pending = plan;
    const at = this.clock.now() + this.lasts;
    return new Promise((resolve, reject) => {
      this.agenda.at(at, () => {
        if (this.#pending !== plan) return;
        this.#pending = undefined;
        this.inner.commit(plan).then(resolve, reject);
      });
    });
  }
  kill(keep: 'durable' | 'lost'): void {
    const plan = this.#pending;
    this.#pending = undefined;
    if (plan !== undefined && keep === 'durable') void this.inner.commit(plan);
  }
}

type Work = Item & {
  readonly job:
    | { readonly do: 'wait'; readonly token: string; readonly occasion: string; readonly kind: 'glance' | 'ask' | 'next'; readonly rest: number }
    | { readonly do: 'finding'; readonly occasion: string }
    | { readonly do: 'other'; readonly token: string; readonly lasts: number }
    | { readonly do: 'timer' };
};

const ms = (s: number): number => Math.round(s * 1000);
const sec = (m: number): number => m / 1000;

function bound(): WaitsUnderTest {
  return async (steps: readonly Step[]): Promise<Outcome> => {
    const clock = new FakeClock(0);
    clock.onWake(() => undefined);
    const wakeUps = new HarnessWakeUps(clock);
    const agenda = new Agenda();
    const store = new SlowStore(clock, agenda);
    const tokenOf = new Map<string, string>();
    const labelOf = new Map<string, string>();
    const token = (label: string): string => {
      let t = tokenOf.get(label);
      if (t === undefined) {
        t = `tok-${label}`.padEnd(16, '_');
        tokenOf.set(label, t);
        labelOf.set(t, label);
      }
      return t;
    };
    const nexts = new Map<string, { occasion: string; rest: number }>();
    const replies: Record<string, 'found' | 'waiting' | 'none'> = {};
    let slowFindings = 0;
    let slowTimers = 0;
    let others = 0;
    let life = 0;

    interface Engine { readonly life: number; readonly writer: BookWriter; readonly waits: Waits; readonly loop: WriterLoop<Work> }
    let engine: Engine | undefined;

    const sleep = (e: Engine, lasts: number): Promise<void> =>
      new Promise((resolve) => agenda.at(clock.now() + lasts, () => (engine === e ? resolve() : undefined)));

    const write = async (e: Engine, order: Parameters<BookWriter['write']>[0], lasts = 0): Promise<Written> => {
      store.lasts = lasts;
      const written = await e.writer.write(order);
      store.lasts = 0;
      e.waits.observe(written);
      return written;
    };
    const answered = (written: Written): void => {
      for (const { text } of written.records) {
        const r = JSON.parse(text) as { kind: string; token?: string; answer?: string };
        const label = r.token === undefined ? undefined : labelOf.get(r.token);
        if (r.kind !== 'receipt' || label === undefined) continue;
        if (nexts.has(label)) continue;
        replies[label] = r.answer === 'waiting' ? 'waiting' : 'found';
      }
    };
    /** The hold of the `next` in progress, if any: its wait's finding and timer until settled, then nothing but itself. */
    const holdOf = (e: Engine): Hold | undefined => {
      for (const [label, { occasion }] of nexts) {
        const t = token(label);
        const open = e.waits.open.some((w) => w.token === t);
        if (open) return holdFor([{ occasion, wait: t, ended: false }]);
      }
      return undefined;
    };
    /** A `next` whose wait a commit just settled: its remaining stages, then its last batch and receipt. */
    const finishNext = async (e: Engine, settles: readonly SettleOrder[], refersTo: (s: SettleOrder) => number): Promise<void> => {
      for (const s of settles) {
        const label = labelOf.get(s.token)!;
        const n = nexts.get(label);
        if (n === undefined) continue;
        e.loop.setHold(holdFor([]));
        await sleep(e, ms(n.rest));
        // Its last batch refers to the finding or to the *waiting* step, as its settlement says (Part 2, section 6).
        await write(e, {
          entries: [world(`end of ${label}`, { refers: refersTo(s) })], request: s.token,
          receipt: { token: s.token, generation: 1, answer: 'wrote', earlier: requestBatches.get(s.token) ?? [] },
          written: WRITTEN,
        });
        e.loop.setHold(holdOf(e));
      }
    };
    const requestBatches = new Map<string, number[]>();
    const waitStep = new Map<string, number>();

    const serve = (e: Engine) => async (item: Work): Promise<void> => {
      const job = item.job;
      if (job.do === 'wait') {
        const t = token(job.token);
        if (job.kind === 'ask') {
          if (e.waits.hasFinding(job.occasion)) {
            // The finding replayed: the receipt alone.
            const w = await write(e, { records: [admission(t, 'call'), { kind: 'receipt', token: t, generation: 1, as_of: e.writer.head.chain.seq, answer: 'replayed', refers: [findingAt.get(job.occasion)!] }], written: WRITTEN });
            answered(w);
            return;
          }
          const w = await e.loop.armFor(clock.now() + WAIT_MS, (covered) => write(e, { covered, records: [admission(t, 'call')], wait: { token: t, occasion: job.occasion, step: waitStep.get(job.occasion)! }, written: WRITTEN }));
          e.loop.add(...e.waits.timers().filter((x) => x.wait === t).map(timerWork));
          void w;
          return;
        }
        const w = await e.loop.armFor(clock.now() + WAIT_MS, (covered) => write(e, { covered, entries: [world(`waiting on ${job.occasion}`)], request: t, records: [admission(t, job.kind === 'next' ? 'next' : 'call')], wait: { token: t, occasion: job.occasion }, written: WRITTEN }));
        requestBatches.set(t, [w.entries[0]!.seq]);
        waitStep.set(job.occasion, w.head.seq);
        if (job.kind === 'next') nexts.set(job.token, { occasion: job.occasion, rest: job.rest });
        e.loop.add(...e.waits.timers().filter((x) => x.wait === t).map(timerWork));
        e.loop.setHold(holdOf(e));
        return;
      }
      if (job.do === 'finding') {
        if (e.waits.hasFinding(job.occasion)) return;
        const settles = e.waits.onFinding(job.occasion);
        const first = e.writer.head.chain.seq + 1;
        const w = await write(e, {
          entries: [world(`the finding of ${job.occasion}`)],
          records: [{ kind: 'occasion closed', occasion: job.occasion, occasion_kind: 'a finding', outcome: 'committed', batch: first }],
          settles, written: WRITTEN,
        }, slowFindings);
        findingAt.set(job.occasion, first);
        e.loop.remove((i) => isWaitTimer(i) && e.waits.isSettled(i.wait));
        answered(w);
        await finishNext(e, settles, () => first);
        return;
      }
      if (job.do === 'timer') {
        const settle = e.waits.onTimer(item.wait!);
        if (settle === undefined) return;
        const step = e.waits.open.find((w) => w.token === settle.token)!.step;
        const w = await write(e, { settles: [settle], written: WRITTEN }, slowTimers);
        answered(w);
        await finishNext(e, [settle], () => step);
        return;
      }
      const t = token(job.token);
      await write(e, { entries: [world(job.token)], request: t, records: [admission(t, 'post')], receipt: { token: t, generation: 1, answer: 'wrote', earlier: [] }, written: WRITTEN }, job.lasts);
    };
    const findingAt = new Map<string, number>();
    const timerWork = (t: ReturnType<Waits['timers']>[number]): Work => ({ ...t, job: { do: 'timer' } });

    const start = async (): Promise<Engine> => {
      life++;
      const writer = await BookWriter.open({ store, schemas, secrets, clock });
      const all = await store.commits(1, (await store.head()).commit);
      const waits = Waits.from(all);
      let e!: Engine;
      const loop = new WriterLoop<Work>({ clock, wakeUps, serve: (item) => serve(e)(item) });
      e = { life, writer, waits, loop };
      engine = e;
      return e;
    };
    const open = async (): Promise<void> => {
      const e = await start();
      // Phase 1's administrative commit, then phase 2: the open `next`'s hold first, then what is due.
      await write(e, { records: [{ kind: 'opening', generation: 1, life, release: RELEASE }], written: WRITTEN });
      e.loop.setHold(holdOf(e));
      e.loop.add(...e.waits.timers().map(timerWork));
    };

    await open();
    const queue = [...steps];
    let arrivals = 0;
    for (;;) {
      const at = Math.min(queue[0] === undefined ? Infinity : ms(queue[0].at), engine === undefined ? Infinity : clock.armed ?? Infinity, agenda.next);
      if (at === Infinity) break;
      clock.set(at);
      agenda.run(at);
      await settle();
      const adds: Work[] = [];
      while (queue[0] !== undefined && ms(queue[0].at) === at) {
        const s = queue.shift()!;
        const e = engine;
        if (s.do === 'kill') {
          if (e !== undefined && adds.length > 0) e.loop.add(...adds.splice(0));
          store.kill(s.store ?? 'lost');
          engine = undefined;
          clock.onWake(() => undefined);
          continue;
        }
        if (s.do === 'open') {
          if (s.step !== undefined) clock.set(clock.now() + ms(s.step));
          await open();
          await settle();
          continue;
        }
        if (s.do === 'slow-findings') { slowFindings = ms(s.lasts); continue; }
        if (s.do === 'slow-timers') { slowTimers = ms(s.lasts); continue; }
        if (s.do === 'resend') {
          const label = s.token;
          const t = token(label);
          const all = await store.commits(1, (await store.head()).commit);
          const r = all.flatMap((c) => c.records).map((x) => JSON.parse(x.text) as { kind: string; token?: string; answer?: string }).find((x) => x.kind === 'receipt' && x.token === t);
          replies[label] = r === undefined ? 'none' : r.answer === 'waiting' ? 'waiting' : 'found';
          continue;
        }
        if (e === undefined) continue;
        const arrival = ++arrivals;
        if (s.do === 'wait') {
          adds.push({ kind: 'delivery', at: clock.now(), arrival, job: { do: 'wait', token: s.token, occasion: s.occasion, kind: s.kind, rest: s.kind === 'next' ? s.rest : 0 } });
        } else if (s.do === 'finding') {
          adds.push({ kind: 'delivery', at: clock.now(), arrival, occasion: s.occasion, job: { do: 'finding', occasion: s.occasion } });
        } else {
          adds.push({ kind: 'delivery', at: clock.now(), arrival, job: { do: 'other', token: `other-${++others}`, lasts: ms(s.lasts) } });
        }
      }
      if (engine !== undefined && adds.length > 0) engine.loop.add(...adds);
      wakeUps.fire();
      await settle();
    }

    // What the store holds, as the oracle reads it.
    const all = await store.commits(1, (await store.head()).commit);
    const deadlines: Record<string, number> = {};
    const settlements: Settlement[] = [];
    const findings: Record<string, { committed: boolean; settled: number; clock: number }> = {};
    const endsOut: Record<string, { refers: 'found' | 'waiting'; clock: number }> = {};
    const commits: DurableRecord[][] = [];
    for (const c of all) {
      const begun = sec(store.begun.get(c.commit)!);
      const out: DurableRecord[] = [];
      const records = c.records.map((x) => JSON.parse(x.text) as Record<string, unknown> & { kind: string; token?: string });
      const settledHere = records.filter((r) => r.kind === 'wait settled').length;
      for (const r of records) {
        const label = r.token === undefined ? undefined : labelOf.get(r.token);
        if (r.kind === 'wait opened') {
          deadlines[label!] = sec(Date.parse(r.deadline as string));
          out.push({ r: 'wait', token: label! });
        } else if (r.kind === 'wait settled') {
          const outcome = r.settled as 'found' | 'waiting';
          settlements.push({ token: label!, by: outcome === 'found' ? 'finding' : 'timer', outcome, clock: begun });
          out.push({ r: 'settled', token: label!, outcome });
        } else if (r.kind === 'occasion closed') {
          findings[r.occasion as string] = { committed: true, settled: settledHere, clock: begun };
          out.push({ r: 'finding', occasion: r.occasion as string });
        } else if (r.kind === 'receipt' && label !== undefined && !label.startsWith('other-')) {
          if (nexts.has(label)) {
            const last = c.entries.map((x) => JSON.parse(x.text) as { request?: string; payload: { text: string } }).find((x) => x.request === r.token)!;
            const end = { refers: (JSON.parse(last.payload.text) as { fields: { refers?: number } }).fields.refers === waitStep.get(nexts.get(label)!.occasion) ? 'waiting' as const : 'found' as const };
            out.push({ r: 'end', token: label, refers: end.refers }, { r: 'receipt', token: label, outcome: end.refers });
            endsOut[label] = { refers: end.refers, clock: begun };
            replies[label] = end.refers;
          } else {
            out.push({ r: 'receipt', token: label, outcome: r.answer === 'waiting' ? 'waiting' : 'found' });
          }
        } else if (r.kind === 'admission' && label?.startsWith('other-') === true) {
          out.push({ r: 'other' });
        }
      }
      commits.push(out);
    }
    for (const s of steps) if (s.do === 'wait' && replies[s.token] === undefined) replies[s.token] = 'none';
    return { deadlines, settlements, findings, ends: endsOut, replies, commits };
  };
}

test('P8-L7: the engine\'s waits, through its writer and writer\'s loop, meet every case of M1.15o\'s waits oracle', async () => {
  await check(bound());
});

test('a wait\'s deadline is stamped by the writer as its commit is handed to the store, not from `written`', async () => {
  const clock = new FakeClock(5_000);
  const store = new MemoryStore(genesis);
  const writer = await BookWriter.open({ store, schemas, secrets, clock });
  const t = 'glance-token-0001';
  const w = await writer.write({ entries: [world('waiting')], request: t, records: [admission(t, 'call')], wait: { token: t, occasion: 'exam-1' }, written: '1999-01-01T00:00:00Z' });
  const opened = w.records.map((r) => JSON.parse(r.text) as Record<string, unknown>).find((r) => r.kind === 'wait opened')!;
  equal(opened.deadline, new Date(5_000 + WAIT_MS).toISOString());
  equal(opened.step, w.head.seq);
  equal(w.handed, 5_000);
});

test('a commit opening a wait is refused at its hand-in, writing nothing, when no wake-up covers its deadline then', async () => {
  const clock = new FakeClock(5_000);
  const store = new MemoryStore(genesis);
  const writer = await BookWriter.open({ store, schemas, secrets, clock });
  const t = 'glance-token-0001';
  const asked: number[] = [];
  const order = { entries: [world('waiting')], request: t, records: [admission(t, 'call')], wait: { token: t, occasion: 'exam-1' }, written: WRITTEN };
  await writer.write({ ...order, covered: (d) => (asked.push(d), false) }).then(
    () => { throw new Error('accepted'); }, (e: unknown) => ok(e instanceof WakeUpLost));
  deepStrictEqual(asked, [5_000 + WAIT_MS]);
  equal((await store.head()).seq, 0);
  // Nothing was written, so the writer goes on from where it was.
  const w = await writer.write({ ...order, covered: () => true });
  equal(w.head.seq, 1);
});

test('a commit taking a timer is refused at its hand-in, writing nothing, while the clock read there has not reached it (Part 8, section 8; M1.18c-r2-F1)', async () => {
  const clock = new FakeClock(5_000);
  const store = new MemoryStore(genesis);
  const writer = await BookWriter.open({ store, schemas, secrets, clock });
  const order = { entries: [world('waiting')], written: WRITTEN };
  await writer.write({ ...order, due: 5_001 }).then(
    () => { throw new Error('accepted'); }, (e: unknown) => ok(e instanceof NotYetDue && e.due === 5_001 && e.now === 5_000, String(e)));
  equal((await store.head()).seq, 0, 'nothing written');
  equal(writer.state, 'open', 'a refusal, not a failed write: the writer goes on');
  const w = await writer.write({ ...order, due: 5_000 });
  equal(w.head.seq, 1, 'due once the clock read at the hand-in reaches it');
  const unclocked = await BookWriter.open({ store, schemas, secrets });
  await unclocked.write({ ...order, due: 0 }).then(
    () => { throw new Error('accepted'); }, (e: unknown) => ok(e instanceof RangeError));
});

test('the writer refuses a wait without a clock, a found settlement without its finding, and a wait settled twice in one commit', async () => {
  const store = new MemoryStore(genesis);
  const writer = await BookWriter.open({ store, schemas, secrets });
  const t = 'glance-token-0001';
  await writer.write({ entries: [world('waiting')], request: t, records: [admission(t, 'call')], wait: { token: t, occasion: 'x1' }, written: WRITTEN }).then(
    () => { throw new Error('accepted'); }, (e: unknown) => ok(e instanceof RangeError));
  const clocked = await BookWriter.open({ store, schemas, secrets, clock: new FakeClock(0) });
  for (const settles of [[{ token: t, settled: 'found' as const }], [{ token: t, settled: 'waiting' as const }, { token: t, settled: 'waiting' as const }]]) {
    await clocked.write({ settles, written: WRITTEN }).then(() => { throw new Error('accepted'); }, (e: unknown) => ok(e instanceof RangeError));
  }
});

test('the waits, rebuilt from the store, settle once: a finding every wait open on its occasion, a timer only its own', async () => {
  const clock = new FakeClock(0);
  const store = new MemoryStore(genesis);
  const writer = await BookWriter.open({ store, schemas, secrets, clock });
  const [g, a, n] = ['glance-token-0001', 'ask-token-000001', 'next-token-00001'];
  await writer.write({ entries: [world('waiting')], request: g, records: [admission(g, 'call')], wait: { token: g, occasion: 'exam-1' }, written: WRITTEN });
  clock.set(10_000);
  await writer.write({ records: [admission(a, 'call')], wait: { token: a, occasion: 'exam-1', step: 1 }, written: WRITTEN });
  await writer.write({ entries: [world('waiting')], request: n, records: [admission(n, 'next')], wait: { token: n, occasion: 'search-1' }, written: WRITTEN });
  const waits = Waits.from(await store.commits(1, 3));
  deepStrictEqual(waits.timers().map((x) => [x.wait, x.at]), [[g, 90_000], [a, 100_000], [n, 100_000]]);
  const found = waits.onFinding('exam-1');
  deepStrictEqual(found.map((s) => [s.token, s.settled, s.receipt?.earlier]), [[g, 'found', [1]], [a, 'found', []]]);
  deepStrictEqual(waits.onTimer(n), { token: n, settled: 'waiting' });
  deepStrictEqual(waits.onTimer(g)?.receipt, { generation: 1, earlier: [1], step: 1 });
  const w = await writer.write({ entries: [world('finding')], records: [{ kind: 'occasion closed', occasion: 'exam-1', occasion_kind: 'a finding', outcome: 'committed', batch: 3 }], settles: found, written: WRITTEN });
  waits.observe(w);
  equal(waits.onTimer(g), undefined);
  ok(waits.hasFinding('exam-1'));
  const receipts = w.records.map((r) => JSON.parse(r.text) as Record<string, unknown>).filter((r) => r.kind === 'receipt');
  deepStrictEqual(receipts.map((r) => [r.token, r.answer, r.refers, r.batches]), [[g, 'found', [3], [1]], [a, 'found', [3], undefined]]);
  throws(() => waits.observe(w), /settled, and it wasn't open/);
});

// Part 8 §§8 and 15, P8-I6. Script two synthetic M1 stages and a real
// writer/loop wait. M3 supplies the next's fiction, not these mechanism checks.
test('actual P8-I6 binding holds unrelated writes until the next dependency settles', async () => {
  const start = Date.parse(WRITTEN);
  const deadline = start + 90_000;
  const next = 'next-audit-00001';
  const occasion = 'audit-search';
  const request = { verb: 'next', fields: { to: { place: 'the press' }, company: [], unentered: 'none' } } as const;
  const plan = { token: next, head: 1, by: deadline, dependencies: [{ created: 2, occasion, wait: next, by: deadline }] };
  const own = { ...plan, end: 4, stages: [1, 2, 4] };

  async function exercise(mode: 'lawful' | 'released-hold' | 'late') {
    const clock = new FakeClock(start);
    clock.onWake(() => undefined);
    const wakeUps = new HarnessWakeUps(clock);
    const moments: CommitMoment[] = [];
    class TimedStore extends MemoryStore {
      override async commit(plan: CommitPlan): Promise<Head> {
        const handed = clock.now();
        const head = await super.commit(plan);
        moments.push({ commit: head.commit, handed, durable: clock.now() });
        return head;
      }
    }
    const store = new TimedStore(genesis);
    const writer = await BookWriter.open({ store, schemas, secrets, clock });
    const waits = Waits.from([]);
    const loop = new WriterLoop<Item>({
      clock, wakeUps, serve: async item => {
        if (!isWaitTimer(item)) {
          await writer.write({ entries: [world('unrelated delivery')], written: WRITTEN });
          return;
        }
        const settled = waits.onTimer(item.wait);
        ok(settled, 'the actual wait must settle');
        const change = await writer.write({ settles: [settled], written: WRITTEN });
        waits.observe(change);
        loop.setHold(holdFor([]));
        const seq = writer.head.chain.seq + 1;
        await writer.write({
          entries: [{ kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: { day: '1495-09-16' },
            answers: 1, payload: { verb: 'next', part: 'block', fields: { day: { feast: 'St Cornelius',
              kind: 'a working day', hour: 'terce', weather: 'dry' }, place: 'the press' } } }],
          request: next, records: [{ kind: 'receipt', token: next, generation: 1, as_of: seq, answer: 'wrote',
            batches: [1, 2, seq] }], written: WRITTEN,
        });
        loop.setHold(undefined);
      },
    });
    const headed = await writer.write({
      entries: [{ kind: 'call', writer: 'narrator', class: 'sealed', audience: { none: true },
        fiction: { day: '1495-09-16' }, key: ['z1', 'next', 0], payload: request }],
      request: next, written: WRITTEN,
      records: [{ kind: 'admission', token: next, sender: { party: 'narrator', campaign: 'f1' },
        generation: 1, operation: 'next', digest: requestDigest('next', request), request }],
    });
    waits.observe(headed);
    const waiting = await loop.armFor(start + WAIT_MS, covered => writer.write({
      entries: [world('the search is waiting')], request: next, wait: { token: next, occasion }, covered, written: WRITTEN,
    }));
    waits.observe(waiting);
    loop.setHold(mode === 'released-hold' ? undefined : holdFor([{ occasion, wait: next, ended: false }]));
    loop.add(...waits.timers());
    clock.set(start + 1_000);
    loop.add({ kind: 'delivery', at: clock.now(), arrival: loop.arrival() });
    await settle();
    const beforeTimer = decodeLedger(await store.commits(1, (await store.head()).commit));
    const beforeMoments = moments.slice();
    clock.set(deadline + (mode === 'late' ? 1 : 0));
    wakeUps.fire();
    await loop.whenIdle();
    await settle();
    ok(!loop.stopped, String(loop.stopReason));
    const log = decodeLedger(await store.commits(1, (await store.head()).commit));
    return { log, moments, beforeTimer, beforeMoments, end: clock.now() };
  }

  const good = await exercise('lawful');
  checkDependencies(good.beforeTimer, good.beforeMoments, [{ ...plan, stages: [1, 2] }], start + 1_000);
  deepStrictEqual(good.moments, [
    { commit: 1, handed: start, durable: start }, { commit: 2, handed: start, durable: start },
    { commit: 3, handed: deadline, durable: deadline }, { commit: 4, handed: deadline, durable: deadline },
    { commit: 5, handed: deadline, durable: deadline },
  ]);
  checkDependencies(good.log, good.moments, [own], good.end);

  const released = await exercise('released-hold');
  throws(() => checkDependencies(released.log, released.moments, [own], released.end),
    { name: 'InvariantFailure', message: 'P8-I6: unrelated world batch in held next at commit 3' });
  const late = await exercise('late');
  throws(() => checkDependencies(late.log, late.moments, [own], late.end),
    { name: 'InvariantFailure', message: 'P8-I6: dependency exceeded completion bound: audit-search' });
});

test('M1.F1.3 (G5): a wait opened before its admission in one commit is read the same', () => {
  const g = 'glance-token-0001';
  const texts = [
    { kind: 'wait opened', token: g, occasion: 'exam-1', step: 1, deadline: new Date(90_000).toISOString(), position: { commit: 1, at: 1, n: 0 } },
    { ...admission(g, 'call'), position: { commit: 1, at: 1, n: 1 } },
  ].map((r) => ({ text: JSON.stringify(r) }));
  const read = (records: { text: string }[]) => Waits.from([{ commit: 1, entries: [{ seq: 1, text: JSON.stringify({ request: g }) }], records }]);
  const waits = read(texts);
  deepStrictEqual(waits.open, read([...texts].reverse()).open);
  deepStrictEqual(waits.onFinding('exam-1'), [{ token: g, settled: 'found', receipt: { generation: 1, earlier: [1] } }]);
});
