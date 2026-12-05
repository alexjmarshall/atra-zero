import { deepStrictEqual, strictEqual } from 'node:assert';
import { test } from 'node:test';
import { holdFor, takeNext, type Delivery, type Dependency, type Hold, type Item, type Owed, type Timer } from '../../src/core/order.ts';

type Named = Item & { readonly name: string };

const timer = (name: string, at: number, commit = 1, more: Partial<Timer> = {}): Named => ({ name, kind: 'timer', at, position: { commit, n: 0 }, ...more });
const owed = (name: string, at: number, entry = 1, more: Partial<Owed> = {}): Named => ({ name, kind: 'owed', at, entry, ...more });
const delivery = (name: string, at: number, arrival = 1, more: Partial<Delivery> = {}): Named => ({ name, kind: 'delivery', at, arrival, ...more });

/** The names in the order the writer takes them, all at one clock reading. */
function drain(items: readonly Named[], now: number, hold?: Hold): string[] {
  const left = [...items];
  const taken: string[] = [];
  for (let item = takeNext(left, now, hold); item !== undefined; item = takeNext(left, now, hold)) {
    taken.push(item.name);
    left.splice(left.indexOf(item), 1);
  }
  return taken;
}

/** The same, whatever order the items are listed in. */
function order(items: readonly Named[], now: number, hold?: Hold): string[] {
  const taken = drain(items, now, hold);
  deepStrictEqual(drain([...items].reverse(), now, hold), taken);
  return taken;
}

test('the item that became eligible first is taken first, however late the writer is free', () => {
  // P8-L7: a wait due at 90; a finding delivered at 89 but not begun until 92, then one delivered at 91.
  deepStrictEqual(order([timer('wait', 90), delivery('finding', 89)], 92), ['finding', 'wait']);
  deepStrictEqual(order([timer('wait', 90), delivery('finding', 91)], 92), ['wait', 'finding']);
});

test('at one instant: owed occasions by their entries, timers by position, then deliveries in the order handed over', () => {
  const items = [
    delivery('b', 5, 2),
    timer('y', 5, 2, { position: { commit: 2, n: 1 } }),
    owed('a later divergence', 5, 3701),
    timer('z', 5, 3),
    delivery('a', 5, 1),
    owed('a divergence', 5, 3700),
    timer('x', 5, 2),
  ];
  deepStrictEqual(order(items, 5), ['a divergence', 'a later divergence', 'x', 'y', 'z', 'a', 'b']);
  // An item eligible earlier still goes first, whatever its kind.
  deepStrictEqual(order([owed('run', 6), timer('wait', 5), delivery('message', 4)], 6), ['message', 'wait', 'run']);
});

test("a preparer's death confirmed as its run's deadline falls due: the deadline first", () => {
  const run = { occasion: '["pass",3700]' };
  const death = (at: number): Named => delivery('death', at, 1, run);
  deepStrictEqual(order([death(299), timer('deadline', 300, 1, run)], 301), ['death', 'deadline']);
  deepStrictEqual(order([death(300), timer('deadline', 300, 1, run)], 301), ['deadline', 'death']);
  deepStrictEqual(order([death(301), timer('deadline', 300, 1, run)], 301), ['deadline', 'death']);
});

test('a timer is due only while the clock has reached it; what has arrived or is owed stays eligible', () => {
  const items = [timer('wait', 90), delivery('message', 95), owed('run', 96)];
  strictEqual(takeNext([timer('wait', 90)], 89), undefined);
  deepStrictEqual(order(items, 100), ['wait', 'message', 'run']);
  // The clock stepped back a minute.
  deepStrictEqual(order(items, 40), ['message', 'run']);
});

test('a `next` takes only what it waits for and administrative records, then everything else in order', () => {
  const answer = '["prep","answer",2400]';
  const items = [
    delivery('a message', 1, 1),
    owed('the pass', 2, 1, { occasion: '["pass",3700]' }),
    timer('another wait', 3, 1, { wait: 'narr-glance-000001' }),
    timer('a notice again', 4, 1, { administrative: true }),
    owed("the answer's run", 5, 1, { occasion: answer }),
    delivery("the answer's submission", 6, 2, { occasion: answer }),
    timer("the answer's deadline", 7, 1, { occasion: answer }),
  ];
  const hold = holdFor([{ occasion: answer, ended: false }]);
  const held = ['a notice again', "the answer's run", "the answer's submission", "the answer's deadline"];
  deepStrictEqual(order(items, 10, hold), held);
  deepStrictEqual(order(items, 10, holdFor([{ occasion: answer, ended: true }])), ['a notice again']);
  deepStrictEqual(order(items, 10), ['a message', 'the pass', 'another wait', ...held]);
});

test('a made-up operation in stages: each wait is held for until it ends, and for what it brings', () => {
  const finding = (ended: boolean): Dependency => ({ occasion: 'finding', wait: 'next-token', ended });
  const items = [
    delivery('late finding', 3, 1, { occasion: 'finding' }),
    timer('its wait', 2, 1, { wait: 'next-token' }),
    delivery('the pass', 4, 2, { occasion: 'pass' }),
    delivery('the ruling', 5, 3, { occasion: 'ruling' }),
    delivery('a message', 1, 4),
  ];
  deepStrictEqual(order(items, 10, holdFor([finding(false)])), ['its wait', 'late finding']);
  // Settled waiting: the late finding now waits for the `next` to end.
  deepStrictEqual(order(items, 10, holdFor([finding(true)])), []);
  deepStrictEqual(order(items, 10, holdFor([finding(true), { occasion: 'pass', ended: false }])), ['the pass']);
  // The pass closed, and logged a divergence the `next` will reach.
  const ruling = (ended: boolean): Dependency => ({ occasion: 'pass', ended: true, brings: [{ occasion: 'ruling', ended }] });
  deepStrictEqual(order(items, 10, holdFor([finding(true), ruling(false)])), ['the ruling']);
  deepStrictEqual(holdFor([finding(true), ruling(true)]), { occasions: new Set(), waits: new Set() });
});
