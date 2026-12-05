// The writer's loop (src/core/loop.ts): M1.5's order joined to the clock's wake-ups and to a
// serve that writes, and bound to M1.15o's P8-L13 oracle (test/oracles/writer-order-vectors.ts).
import { deepStrictEqual, equal, ok, rejects } from 'node:assert/strict';
import { test } from 'node:test';
import { holdFor, type Item } from '../../src/core/order.ts';
import { WriterLoop } from '../../src/core/loop.ts';
import type { WakeUps } from '../../src/core/ports/clock.ts';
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
