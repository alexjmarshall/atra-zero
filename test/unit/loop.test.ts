// The writer's loop (src/core/loop.ts): M1.5's order joined to the clock's wake-ups and to a
// serve that writes, and bound to M1.15o's P8-L13 oracle (test/oracles/writer-order-vectors.ts).
import { deepStrictEqual, equal, ok, rejects, strictEqual, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { holdFor, type Item } from '../../src/core/order.ts';
import { ArmSpent, LoopStopped, WriterLoop } from '../../src/core/loop.ts';
import { WakeUpLost, type WakeUps } from '../../src/core/ports/clock.ts';
import { ArmRefused, FakeClock } from '../../src/core/testing/fake-clock.ts';
import { check, type Step, type WriterOrderUnderTest } from '../oracles/writer-order-vectors.ts';

type Labelled = Item & { readonly label: string; readonly needs?: readonly string[] };

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

/**
 * Wake-ups the harness fires itself, after it has handed over everything that happens at one
 * instant, so items eligible together are chosen among together (section 8).
 */
class HarnessWakeUps implements WakeUps {
  readonly #clock: FakeClock;
  #listener: (() => void) | null = null;
  constructor(clock: FakeClock) {
    this.#clock = clock;
  }
  arm(at: number): Promise<void> {
    return this.#clock.arm(at);
  }
  disarm(): Promise<void> {
    return this.#clock.disarm();
  }
  onWake(listener: () => void): void {
    this.#listener = listener;
  }
  fire(): void {
    this.#listener?.();
  }
}

/**
 * The loop, playing a writer-order schedule with made-up operations: each commit is durable the
 * instant it is begun, and records its label. A kill loses the loop and every delivery not yet
 * written; an opening writes its administrative commit, rebuilds the loop from what is durable
 * (timers and owed occasions not yet served, the open `next`'s hold set first), as section 9 asks.
 */
function bound(): WriterOrderUnderTest {
  return async (steps: readonly Step[]): Promise<readonly string[]> => {
    const clock = new FakeClock(0);
    clock.onWake(() => undefined);
    const wakeUps = new HarnessWakeUps(clock);
    const commits: string[] = [];
    const committed = new Set<string>();
    // What the store holds besides the commits' labels.
    const timers: Labelled[] = [];
    const owed: Labelled[] = [];
    let open: { label: string; needs: readonly string[] } | undefined;
    let positions = 0;
    let loop: WriterLoop<Labelled> | undefined;

    const holdOf = (needs: readonly string[]) =>
      holdFor(needs.map((n) => ({ occasion: n, ended: committed.has(n) })));
    const write = (label: string): void => {
      commits.push(label);
      committed.add(label);
    };
    const serve = async (item: Labelled): Promise<void> => {
      await Promise.resolve();
      if (item.needs !== undefined) {
        write(`${item.label}:head`);
        open = { label: item.label, needs: item.needs };
      } else {
        write(item.label);
      }
      if (open !== undefined && open.needs.every((n) => committed.has(n))) {
        write(`${open.label}:end`);
        open = undefined;
      }
      loop!.setHold(open === undefined ? undefined : holdOf(open.needs));
    };
    const start = (): WriterLoop<Labelled> => {
      const l = new WriterLoop<Labelled>({ clock, wakeUps, serve });
      if (open !== undefined) l.setHold(holdOf(open.needs));
      return l;
    };
    const ms = (s: number): number => Math.round(s * 1000);

    loop = start();
    const queue = [...steps];
    for (;;) {
      const armed = loop === undefined ? null : clock.armed;
      const nextStep = queue[0] === undefined ? Infinity : ms(queue[0].at);
      const at = Math.min(nextStep, armed ?? Infinity);
      if (at === Infinity) break;
      clock.set(at);
      const adds: Labelled[] = [];
      const flush = (): void => {
        if (loop !== undefined && adds.length > 0) loop.add(...adds.splice(0));
      };
      while (queue[0] !== undefined && ms(queue[0].at) === at) {
        const s = queue.shift()!;
        if (s.do === 'kill') {
          flush();
          loop = undefined;
          continue;
        }
        if (s.do === 'open') {
          flush();
          write('opening');
          loop = start();
          // Phase 1 ends: owed occasions found in the store are eligible now; timers at their deadlines.
          loop.add(...timers.filter((t) => !committed.has(t.label)), ...owed.filter((o) => !committed.has(o.label)).map((o) => ({ ...o, at })));
          continue;
        }
        if (loop === undefined) continue;
        if (s.do === 'timer') {
          await loop.armBy(ms(s.due));
          const t: Labelled = { kind: 'timer', at: ms(s.due), position: { commit: ++positions, n: 0 }, occasion: s.label, label: s.label };
          timers.push(t);
          adds.push(t);
        } else if (s.do === 'owed') {
          const o: Labelled = { kind: 'owed', at, entry: s.entry, occasion: s.label, label: s.label };
          owed.push(o);
          adds.push(o);
        } else if (s.do === 'deliver') {
          adds.push({ kind: 'delivery', at, arrival: loop.arrival(), occasion: s.label, label: s.label });
        } else {
          adds.push({ kind: 'delivery', at, arrival: loop.arrival(), label: s.label, needs: s.needs });
        }
      }
      flush();
      wakeUps.fire();
      if (loop !== undefined) await loop.whenIdle();
      await settle();
    }
    return commits;
  };
}

test('P8-L13: the writer\'s loop meets every case of M1.15o\'s writer-order oracle', async () => {
  await check(bound());
});

function harness(start = 0) {
  const clock = new FakeClock(start);
  const served: string[] = [];
  let release: (() => void) | undefined;
  let slow = false;
  const loop = new WriterLoop<Labelled>({
    clock,
    wakeUps: clock,
    serve: async (item) => {
      served.push(item.label);
      if (slow) await new Promise<void>((r) => (release = r));
    },
  });
  return { clock, served, loop, slow: (on: boolean) => (slow = on), release: () => release?.() };
}

const timer = (label: string, at: number, commit: number): Labelled => ({ kind: 'timer', at, position: { commit, n: 0 }, label });
const delivery = (label: string, at: number, arrival: number): Labelled => ({ kind: 'delivery', at, arrival, label });

test('a timer not yet due is armed for, and taken when the clock reaches it', async () => {
  const h = harness(0);
  h.loop.add(timer('wait-1', 90_000, 1));
  await settle();
  equal(h.clock.armed, 90_000);
  deepStrictEqual(h.served, []);
  h.clock.set(90_000);
  await settle();
  deepStrictEqual(h.served, ['wait-1']);
});

test('a wake-up is a nudge: a spurious one takes nothing not due, and a clock stepped back makes a timer not due again', async () => {
  const h = harness(0);
  h.loop.add(timer('wait-1', 90_000, 1));
  await settle();
  h.clock.spuriousWake();
  await settle();
  deepStrictEqual(h.served, []);
  // Down, the clock stepped back: a fresh loop arms for the deadline again and takes nothing early.
  const g = harness(30_000);
  g.loop.add(timer('wait-1', 90_000, 1));
  await settle();
  equal(g.clock.armed, 90_000);
  g.clock.set(89_999);
  await settle();
  deepStrictEqual(g.served, []);
  g.clock.set(90_000);
  await settle();
  deepStrictEqual(g.served, ['wait-1']);
});

test('a commit once begun is never overtaken: a timer falling due while a slow serve is in flight waits for it', async () => {
  const h = harness(0);
  h.slow(true);
  h.loop.add(timer('wait-1', 90_000, 1));
  h.clock.set(89_000);
  h.loop.add(delivery('finding', 89_000, 1));
  await settle();
  deepStrictEqual(h.served, ['finding']);
  h.clock.set(94_000);
  await settle();
  deepStrictEqual(h.served, ['finding']);
  h.slow(false);
  h.release();
  await settle();
  deepStrictEqual(h.served, ['finding', 'wait-1']);
});

test('armBy resolves once the wake-up is confirmed, and rejects when it can\'t be set', async () => {
  const h = harness(0);
  await h.loop.armBy(50_000);
  equal(h.clock.armed, 50_000);
  // A later deadline needs no arming while an earlier one is set.
  await h.loop.armBy(70_000);
  equal(h.clock.armed, 50_000);
  h.clock.refuseArming();
  await rejects(h.loop.armBy(10_000), ArmRefused);
  equal(h.clock.armed, 50_000);
});

test('a serve that fails stops the loop for good, and it takes nothing more', async () => {
  const clock = new FakeClock(0);
  const stops: unknown[] = [];
  const served: string[] = [];
  const loop = new WriterLoop<Labelled>({
    clock,
    wakeUps: clock,
    serve: async (item) => {
      served.push(item.label);
      if (item.label === 'bad') throw new Error('write failed');
    },
    onStop: (r) => stops.push(r),
  });
  loop.add(delivery('bad', 0, 1), delivery('after', 0, 2));
  await settle();
  deepStrictEqual(served, ['bad']);
  equal(stops.length, 1);
  ok(loop.stopped);
  let threw = false;
  try {
    loop.add(delivery('later', 0, 3));
  } catch {
    threw = true;
  }
  ok(threw);
});

test('a hold lets through only its dependencies, and what it held is taken in order once it lifts', async () => {
  const h = harness(0);
  h.loop.setHold(holdFor([{ occasion: 'answer', ended: false }]));
  h.loop.add({ ...delivery('pass', 0, 1), occasion: 'pass' }, { ...delivery('answer', 0, 2), occasion: 'answer' });
  await h.loop.whenIdle();
  await settle();
  deepStrictEqual(h.served, ['answer']);
  h.loop.setHold(undefined);
  await settle();
  deepStrictEqual(h.served, ['answer', 'pass']);
});

/**
 * Wake-ups whose confirmations the test releases by hand, in the order asked: one wake-up, which an
 * arm replaces only once it is confirmed (as a Durable Object's alarm is set when `setAlarm` returns).
 */
class DeferredWakeUps implements WakeUps {
  /** The one wake-up set, as confirmed. */
  set: number | null = null;
  readonly asked: number[] = [];
  readonly #unconfirmed: { at: number; confirm: () => void; refuse: (e: Error) => void }[] = [];
  #listener: (() => void) | null = null;
  arm(at: number): Promise<void> {
    this.asked.push(at);
    return new Promise((resolve, reject) => {
      this.#unconfirmed.push({
        at,
        confirm: () => {
          this.set = at;
          resolve();
        },
        refuse: reject,
      });
    });
  }
  disarm(): Promise<void> {
    this.set = null;
    return Promise.resolve();
  }
  onWake(listener: () => void): void {
    this.#listener = listener;
  }
  get unconfirmed(): number {
    return this.#unconfirmed.length;
  }
  confirm(): void {
    this.#unconfirmed.shift()!.confirm();
  }
  /** Confirms the next arm after its wake-up was set and has already fired, early: confirmed, and spent. */
  confirmEarly(): void {
    const arm = this.#unconfirmed.shift()!;
    this.set = arm.at;
    this.fire();
    arm.confirm();
    this.set = null;
  }
  refuse(): void {
    const arm = this.#unconfirmed.shift()!;
    arm.refuse(new ArmRefused(arm.at));
  }
  fire(): void {
    this.set = null;
    this.#listener?.();
  }
}

/**
 * M1.14-r0-F1's case: a timer at 40 is armed for and then settled, a timer at 100 is added, and the idle
 * loop starts re-arming to 100; before that is confirmed, a delivery is taken and its serve asks for a
 * wake-up by 50. `armBy(50)` must not trust the confirmed 40, which the re-arm is replacing.
 */
function racing() {
  const clock = new FakeClock(0);
  const wakeUps = new DeferredWakeUps();
  const stops: unknown[] = [];
  let armedBy: Promise<void> | undefined;
  const loop = new WriterLoop<Labelled>({
    clock,
    wakeUps,
    serve: async () => {
      armedBy = loop.armBy(50);
      await armedBy;
      // The commit recording the wait at 50 is made, durable, and its timer handed over.
      loop.add(timer('wait-2', 50, 3));
    },
    onStop: (r) => stops.push(r),
  });
  return { clock, wakeUps, loop, stops, armedBy: () => armedBy };
}

async function startRace(r: ReturnType<typeof racing>): Promise<{ resolved: () => boolean; rejected: () => unknown }> {
  r.loop.add(timer('wait-1', 40, 1));
  await settle();
  r.wakeUps.confirm();
  await settle();
  equal(r.wakeUps.set, 40);
  r.loop.remove((i) => i.label === 'wait-1');
  r.loop.add(timer('run-1', 100, 2));
  await settle();
  deepStrictEqual(r.wakeUps.asked, [40, 100]);
  r.loop.add(delivery('finding', 0, 1));
  await settle();
  let resolved = false;
  let rejected: unknown;
  r.armedBy()!.then(
    () => (resolved = true),
    (e: unknown) => (rejected = e),
  );
  await settle();
  return { resolved: () => resolved, rejected: () => rejected };
}

test('M1.14-r0-F1: armBy waits out a re-arm in flight, and resolves only with a wake-up no later than its deadline set', async () => {
  const r = racing();
  const s = await startRace(r);
  // The re-arm to 100 is unconfirmed: the confirmed 40 is about to be replaced, so armBy can't rely on it.
  equal(s.resolved(), false);
  r.wakeUps.confirm();
  await settle();
  equal(r.wakeUps.set, 100);
  equal(s.resolved(), false);
  // Only now does armBy arm, for 50, the earlier of its deadline and the timer held at 100.
  deepStrictEqual(r.wakeUps.asked, [40, 100, 50]);
  r.wakeUps.confirm();
  await settle();
  equal(s.resolved(), true);
  equal(r.wakeUps.set, 50);
  // The serve is durable and its timer added: the wake-up already covers it, and no arm was asked twice (N3).
  equal(r.wakeUps.unconfirmed, 0);
  deepStrictEqual(r.wakeUps.asked, [40, 100, 50]);
  equal(r.stops.length, 0);
});

test('M1.14-r0-F1: a re-arm refused while armBy waits stops the loop, and armBy rejects without arming', async () => {
  const r = racing();
  const s = await startRace(r);
  r.wakeUps.refuse();
  await settle();
  equal(r.stops.length, 1);
  ok(r.stops[0] instanceof ArmRefused);
  ok(s.rejected() instanceof LoopStopped);
  equal(s.resolved(), false);
  deepStrictEqual(r.wakeUps.asked, [40, 100]);
});

test('a wake-up that fires while an arm is unconfirmed leaves the wake-up unknown, so armBy arms again before resolving', async () => {
  const clock = new FakeClock(0);
  const wakeUps = new DeferredWakeUps();
  const loop = new WriterLoop<Labelled>({ clock, wakeUps, serve: async () => undefined });
  let resolved = false;
  void loop.armBy(30).then(() => (resolved = true));
  await settle();
  wakeUps.fire();
  wakeUps.confirm();
  await settle();
  // The confirmed 30 may be the wake-up that fired, now spent.
  equal(resolved, false);
  deepStrictEqual(wakeUps.asked, [30, 30]);
  wakeUps.confirm();
  await settle();
  equal(resolved, true);
  equal(wakeUps.set, 30);
  ok(loop.covers(30));
});

/** A loop at clock 0 whose one delivery's serve asks for a wake-up by 50, then records the wake-up set at its commit. */
function promising(arm: (loop: WriterLoop<Labelled>, wakeUps: DeferredWakeUps) => Promise<unknown>) {
  const clock = new FakeClock(0);
  const wakeUps = new DeferredWakeUps();
  const stops: unknown[] = [];
  const commits: (number | null)[] = [];
  let outcome: unknown = 'pending';
  const loop: WriterLoop<Labelled> = new WriterLoop<Labelled>({
    clock,
    wakeUps,
    serve: async () => {
      try {
        await arm(loop, wakeUps);
        outcome = 'armed';
      } catch (error) {
        outcome = error;
        throw error;
      }
    },
    onStop: (r) => stops.push(r),
  });
  return { clock, wakeUps, loop, stops, commits, outcome: () => outcome };
}

test('M1.14-r1-F1: a serve\'s wake-up spent early while unconfirmed is set again before armBy resolves, so the commit is covered', async () => {
  const p = promising(async (loop, wakeUps) => {
    await loop.armBy(50);
    p.commits.push(wakeUps.set);
    loop.add(timer('wait-1', 50, 1));
  });
  p.loop.add(delivery('glance', 0, 1));
  await settle();
  deepStrictEqual(p.wakeUps.asked, [50]);
  p.wakeUps.confirmEarly();
  await settle();
  // The wake-up fired during the confirmation: it is asked again at once, and armBy waits for it.
  equal(p.outcome(), 'pending');
  deepStrictEqual(p.commits, []);
  deepStrictEqual(p.wakeUps.asked, [50, 50]);
  p.wakeUps.confirm();
  await settle();
  equal(p.outcome(), 'armed');
  deepStrictEqual(p.commits, [50]);
  equal(p.wakeUps.unconfirmed, 0);
  deepStrictEqual(p.wakeUps.asked, [50, 50]);
});

test('M1.14-r1-F1: when the wake-up set again for a serve is refused, the loop stops and the commit is not made', async () => {
  const p = promising(async (loop, wakeUps) => {
    await loop.armBy(50);
    p.commits.push(wakeUps.set);
  });
  p.loop.add(delivery('glance', 0, 1));
  await settle();
  p.wakeUps.confirmEarly();
  await settle();
  p.wakeUps.refuse();
  await settle();
  ok(p.stops[0] instanceof ArmRefused);
  ok(p.outcome() instanceof LoopStopped);
  deepStrictEqual(p.commits, []);
});

test('M1.14-r1-F1: an idle loop whose wake-up for a durable timer is spent early while unconfirmed sets it again by itself', async () => {
  const clock = new FakeClock(0);
  const wakeUps = new DeferredWakeUps();
  const served: string[] = [];
  const loop = new WriterLoop<Labelled>({ clock, wakeUps, serve: async (i) => void served.push(i.label) });
  loop.add(timer('wait-1', 50, 1));
  await settle();
  wakeUps.confirmEarly();
  await settle();
  deepStrictEqual(wakeUps.asked, [50, 50]);
  wakeUps.confirm();
  await settle();
  equal(wakeUps.set, 50);
  equal(wakeUps.unconfirmed, 0);
  deepStrictEqual(served, []);
  clock.set(50);
  wakeUps.fire();
  await settle();
  deepStrictEqual(served, ['wait-1']);
});

test('M1.14-r1-F1: a wake-up spent before its confirmation for a deadline already reached fails closed with ArmSpent', async () => {
  const p = promising(async (loop) => {
    await loop.armBy(0);
  });
  p.loop.add(delivery('glance', 0, 1));
  await settle();
  p.wakeUps.confirmEarly();
  await settle();
  ok(p.outcome() instanceof ArmSpent);
  ok(p.stops[0] instanceof ArmSpent);
  deepStrictEqual(p.wakeUps.asked, [0]);
});

test('M1.14-r1-F1: armFor checks the wake-up at the hand-in, and a wake-up spent between confirmation and hand-in sends it back to arm', async () => {
  let attempts = 0;
  const p = promising(async (loop, wakeUps) => {
    await loop.armFor(50, async (covered) => {
      attempts++;
      await Promise.resolve();
      if (attempts === 1) wakeUps.fire(); // after armBy resolved, before the store's call
      if (!covered(50 + 10)) throw new WakeUpLost(60);
      p.commits.push(wakeUps.set);
    });
  });
  p.loop.add(delivery('glance', 0, 1));
  await settle();
  p.wakeUps.confirm();
  await settle();
  equal(attempts, 1);
  deepStrictEqual(p.commits, []);
  // The wake-up spent mid-serve was asked again at once; armFor waits for it and hands in again.
  deepStrictEqual(p.wakeUps.asked, [50, 50]);
  p.wakeUps.confirm();
  await settle();
  equal(attempts, 2);
  deepStrictEqual(p.commits, [50]);
  equal(p.outcome(), 'armed');
});

test('M1.14-r2-F1: an earlier timer falling due while its arm confirms is served after the write, which waits for a wake-up by its own, later deadline', async () => {
  const clock = new FakeClock(0);
  const wakeUps = new DeferredWakeUps();
  const stops: unknown[] = [];
  const commits: (number | null)[] = [];
  const served: string[] = [];
  const loop: WriterLoop<Labelled> = new WriterLoop<Labelled>({
    clock,
    wakeUps,
    serve: async (item) => {
      served.push(item.label);
      if (item.kind !== 'delivery') return;
      await loop.armBy(100);
      commits.push(wakeUps.set);
      loop.add(timer('wait-100', 100, 2));
    },
    onStop: (r) => stops.push(r),
  });
  loop.add(delivery('glance', 0, 1), timer('wait-50', 50, 1));
  await settle();
  deepStrictEqual(served, ['glance']);
  deepStrictEqual(wakeUps.asked, [50]);
  // The wake-up for 50 is set, the clock reaches 50, and it fires before its confirmation returns.
  clock.set(50);
  wakeUps.confirmEarly();
  await settle();
  // 50 is due now, not a deadline to arm for: the write's own deadline, 100, is asked instead.
  deepStrictEqual(stops, []);
  deepStrictEqual(commits, []);
  deepStrictEqual(wakeUps.asked, [50, 100]);
  wakeUps.confirm();
  await settle();
  deepStrictEqual(commits, [100]);
  // The due timer is served once the write is durable, in writer order; the one at 100 waits for its time.
  deepStrictEqual(served, ['glance', 'wait-50']);
  equal(wakeUps.set, 100);
  equal(wakeUps.unconfirmed, 0);
  clock.set(100);
  wakeUps.fire();
  await settle();
  deepStrictEqual(served, ['glance', 'wait-50', 'wait-100']);
  deepStrictEqual(stops, []);
});

// M1.18b-r0-F1 and F2: the loop says why it stopped, gives the writer alone to work that must not be overtaken
// (an opening's correction), and can be halted.
test('exclusive waits for the serve in flight, takes nothing while its work runs, then goes on; stopReason is the serve\'s rejection', async () => {
  const clock = new FakeClock(0);
  clock.onWake(() => undefined);
  const served: string[] = [];
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => { release = r; });
  const loop = new WriterLoop<Labelled>({
    clock, wakeUps: new HarnessWakeUps(clock),
    serve: async (item) => {
      if (item.label === 'slow') await gate;
      if (item.label === 'bad') throw new RangeError('refused');
      served.push(item.label);
    },
  });
  const delivery = (label: string, arrival: number, administrative = false): Labelled => ({ kind: 'delivery', at: 0, arrival, label, ...(administrative ? { administrative } : {}) });
  loop.add(delivery('slow', 1));
  const done = loop.exclusive(async () => {
    served.push('work:start');
    loop.add(delivery('admin', 2, true));
    await settle();
    served.push('work:end');
    return 7;
  });
  await settle();
  equal(served.length, 0, 'the work waits for the serve in flight');
  release();
  equal(await done, 7);
  await loop.whenIdle();
  deepStrictEqual(served, ['slow', 'work:start', 'work:end', 'admin'], 'nothing, not even an administrative record, is taken during the work');
  ok(loop.stopReason === undefined);
  loop.add(delivery('bad', 3));
  await loop.whenIdle();
  ok(loop.stopped);
  ok((loop.stopReason as unknown) instanceof RangeError);
  await rejects(loop.exclusive(async () => served.push('never')), RangeError);
  ok(!served.includes('never'));
});

test('halt stops the loop with its reason: it takes nothing more', async () => {
  const clock = new FakeClock(0);
  clock.onWake(() => undefined);
  const served: string[] = [];
  const loop = new WriterLoop<Labelled>({ clock, wakeUps: new HarnessWakeUps(clock), serve: async (item) => { served.push(item.label); } });
  loop.setHold(holdFor([]));
  loop.add({ kind: 'delivery', at: 0, arrival: 1, label: 'held' });
  const reason = new Error('the opening failed');
  loop.halt(reason);
  ok(loop.stopped);
  equal(loop.stopReason, reason);
  loop.setHold(undefined);
  await settle();
  deepStrictEqual(served, []);
  throws(() => loop.add({ kind: 'delivery', at: 0, arrival: 2, label: 'later' }), LoopStopped);
});

test('M1.18b-r1-F1: work that rejects under exclusive stops the loop with that very rejection before the writer is let go', async () => {
  const clock = new FakeClock(0);
  clock.onWake(() => undefined);
  const served: string[] = [];
  const loop = new WriterLoop<Labelled>({ clock, wakeUps: new HarnessWakeUps(clock), serve: async (item) => { served.push(item.label); } });
  const thrown = new Error('the write failed');
  await rejects(loop.exclusive(async () => {
    loop.add({ kind: 'delivery', at: 0, arrival: 1, administrative: true, label: 'arrived meanwhile' });
    await settle();
    throw thrown;
  }), (e: unknown) => e === thrown);
  ok(loop.stopped);
  strictEqual(loop.stopReason, thrown);
  await settle();
  equal(served.length, 0, 'nothing was taken after the failure');
  await rejects(loop.exclusive(async () => served.push('never')), (e: unknown) => e === thrown);
});

test('M1.18g-r1-F1: work given while other work has the writer waits for it, in the order given, and nothing is taken between them', async () => {
  const clock = new FakeClock(0);
  clock.onWake(() => undefined);
  const served: string[] = [];
  const loop = new WriterLoop<Labelled>({ clock, wakeUps: new HarnessWakeUps(clock), serve: async (item) => { served.push(item.label); } });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const first = loop.exclusive(async () => {
    served.push('first:start');
    await gate;
    served.push('first:end');
    return 1;
  });
  const second = loop.exclusive(async () => {
    served.push('second');
    return 2;
  });
  await settle();
  loop.add({ kind: 'delivery', at: 0, arrival: 1, label: 'between' });
  await settle();
  deepStrictEqual(served, ['first:start'], 'the second work and the delivery wait');
  release();
  equal(await first, 1);
  equal(await second, 2);
  await loop.whenIdle();
  deepStrictEqual(served, ['first:start', 'first:end', 'second', 'between'], 'the writer passes from the first work to the second');
  ok(loop.stopReason === undefined);
});
