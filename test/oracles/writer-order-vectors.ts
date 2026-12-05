// The order in which the writer commits, whatever the writer: Part 8, section 8 (*Which is taken next*; *While a
// `next` is in progress*), section 9 (phases 2 and 3), case P8-L13 (section 16), and the designer's ruling #22
// (section 30: owed occasions, then timers, then deliveries; owed occasions by the entries that made them owed).
// Written from the specification, without the engine. The writer's loop (M1.14) binds to `WriterOrderUnderTest`
// by playing each schedule with made-up operations and reporting the labels of its commits in order;
// writer-order.test.ts runs a small reference and broken copies of it.
//
// Every commit here is durable the instant it is begun; a kill loses only what the writer held in memory.
import { deepStrictEqual } from 'node:assert/strict';

export type Step =
  /** A request or submission admissibly delivered to the writer, from `sender` (each sender's own order is kept). */
  | { readonly at: number; readonly do: 'deliver'; readonly label: string; readonly sender?: string }
  /** A wait or run's timer recorded now (its position is its order among these steps), due at operational time `due`. */
  | { readonly at: number; readonly do: 'timer'; readonly label: string; readonly due: number }
  /** An occasion made owed by the entry at book position `entry`, its packet's cutoff `cutoff`; `label` is its run's start. */
  | { readonly at: number; readonly do: 'owed'; readonly label: string; readonly entry: number; readonly cutoff: number }
  /** A `next` delivered; its head is `<label>:head`. It ends, `<label>:end`, once every label in `needs` is committed. */
  | { readonly at: number; readonly do: 'next'; readonly label: string; readonly needs: readonly string[] }
  /** The engine killed. */
  | { readonly at: number; readonly do: 'kill' }
  /** The book opened again: its administrative commit is `opening`. */
  | { readonly at: number; readonly do: 'open' };

export interface Case {
  readonly name: string;
  readonly rule: string;
  readonly steps: readonly Step[];
  /** The labels of every commit, in the order written. */
  readonly expect: readonly string[];
}

/**
 * Section 6: a sender has one item in flight; its next is handed over only once the one before is final. A
 * commit can be written no earlier than every step whose label is written before or with it, so a sender's
 * second delivery must come after all of those for its first. Throws on a schedule no lawful transport makes.
 */
export function lawfulHandover(c: Case): void {
  const labelAt = new Map<string, number>();
  for (const s of c.steps) {
    if (s.do === 'kill') continue;
    if (s.do === 'open') labelAt.set('opening', s.at);
    else if (s.do === 'next') { labelAt.set(`${s.label}:head`, s.at); labelAt.set(`${s.label}:end`, s.at); }
    else labelAt.set(s.label, s.at);
  }
  const written = (label: string): number => {
    const upTo = c.expect.slice(0, c.expect.indexOf(label) + 1);
    return Math.max(...upTo.map((l) => labelAt.get(l) ?? -Infinity));
  };
  const last = new Map<string, string>();
  for (const s of c.steps) {
    if (s.do !== 'deliver' || s.sender === undefined) continue;
    const before = last.get(s.sender);
    if (before !== undefined && s.at <= written(before)) throw new Error(`${c.name}: ${s.label} handed over at ${s.at}, before ${before} is final`);
    last.set(s.sender, s.label);
  }
}

export type WriterOrderUnderTest = (steps: readonly Step[]) => Promise<readonly string[]>;

const dawn = { do: 'next', label: 'next', needs: ['answer'] } as const;

export const cases: readonly Case[] = [
  {
    name: 'a `next` waiting at dawn on an answer: the pass\'s unrelated submission is written after the `next` ends',
    rule: 'P8-L13; section 8, from a `next`\'s head to its end the writer takes only what it depends on',
    steps: [{ at: 0, ...dawn }, { at: 5, do: 'deliver', label: 'pass' }, { at: 10, do: 'deliver', label: 'answer' }],
    expect: ['next:head', 'answer', 'next:end', 'pass'],
  },
  {
    name: 'a `next` whose pass logs a divergence it will reach: the pass and its ruling are written between its stages',
    rule: 'P8-L13; section 8, the pass\'s dependencies include the ruling of a divergence the `next` will reach',
    steps: [
      { at: 0, do: 'next', label: 'next', needs: ['pass', 'ruling'] }, { at: 3, do: 'deliver', label: 'other' },
      { at: 5, do: 'deliver', label: 'pass' }, { at: 6, do: 'owed', label: 'ruling', entry: 40, cutoff: 40 },
    ],
    expect: ['next:head', 'pass', 'ruling', 'next:end', 'other'],
  },
  {
    name: 'Lienhart\'s two messages submitted during a long `next` are written after it, in his order',
    rule: 'P8-L13; section 8, *A player waiting on a long `next`*; section 6, one item in flight per sender',
    // He submits the second at 3, but his outbox hands it over only once the first is final: the first is held
    // until the `next` ends with the answer at 9 and is written then, so the second is handed over at 10.
    // Holding it in his outbox meanwhile is the transport's (P8-L3), not the writer's.
    steps: [
      { at: 0, ...dawn }, { at: 2, do: 'deliver', label: 'lienhart-1', sender: 'lienhart' },
      { at: 9, do: 'deliver', label: 'answer' }, { at: 10, do: 'deliver', label: 'lienhart-2', sender: 'lienhart' },
    ],
    expect: ['next:head', 'answer', 'next:end', 'lienhart-1', 'lienhart-2'],
  },
  {
    name: 'Lienhart\'s and Barbara\'s messages arriving together, Lienhart\'s handed over first',
    rule: 'P8-L13; section 8, deliveries in the order they were handed over',
    steps: [{ at: 4, do: 'deliver', label: 'lienhart-1', sender: 'lienhart' }, { at: 4, do: 'deliver', label: 'barbara-1', sender: 'barbara' }],
    expect: ['lienhart-1', 'barbara-1'],
  },
  {
    name: 'Lienhart\'s and Barbara\'s messages arriving together, Barbara\'s handed over first',
    rule: 'P8-L13; section 8, deliveries in the order they were handed over',
    steps: [{ at: 4, do: 'deliver', label: 'barbara-1', sender: 'barbara' }, { at: 4, do: 'deliver', label: 'lienhart-1', sender: 'lienhart' }],
    expect: ['barbara-1', 'lienhart-1'],
  },
  {
    name: 'the engine killed with the unrelated submission held at the transport: written after the `next` ends',
    rule: 'P8-L13; section 9, phase 2 takes each `next`\'s dependency closure first',
    steps: [
      { at: 0, ...dawn }, { at: 5, do: 'deliver', label: 'pass' }, { at: 6, do: 'kill' }, { at: 20, do: 'open' },
      { at: 21, do: 'deliver', label: 'pass' }, { at: 22, do: 'deliver', label: 'answer' },
    ],
    expect: ['next:head', 'opening', 'answer', 'next:end', 'pass'],
  },
  {
    name: 'killed with a `next` waiting at dawn on an answer, another finding\'s wait expired and an unrelated pass owed',
    rule: 'P8-L13; section 9: the administrative commit, the `next` and its answer, then the expired wait, then the pass\'s run',
    steps: [
      { at: 0, do: 'timer', label: 'wait-2', due: 50 }, { at: 1, ...dawn },
      { at: 2, do: 'owed', label: 'pass-run', entry: 12, cutoff: 12 }, { at: 3, do: 'kill' },
      { at: 100, do: 'open' }, { at: 101, do: 'deliver', label: 'answer' },
    ],
    expect: ['next:head', 'opening', 'answer', 'next:end', 'wait-2', 'pass-run'],
  },
  {
    name: 'owed occasions, a timer and a delivery all eligible at one instant: owed first, then timers, then deliveries',
    rule: 'ruling #22 (section 30); section 8, *Which is taken next*',
    steps: [
      { at: 0, do: 'timer', label: 'wait-1', due: 10 }, { at: 10, do: 'deliver', label: 'glance' },
      { at: 10, do: 'owed', label: 'answer-run', entry: 7, cutoff: 3 }, { at: 10, do: 'owed', label: 'pass-run', entry: 5, cutoff: 9 },
    ],
    expect: ['pass-run', 'answer-run', 'wait-1', 'glance'],
  },
  {
    name: 'two timers due at one instant settle by their records\' positions',
    rule: 'section 8, timers by their records\' positions',
    steps: [{ at: 0, do: 'timer', label: 'wait-z', due: 30 }, { at: 1, do: 'timer', label: 'wait-a', due: 30 }],
    expect: ['wait-z', 'wait-a'],
  },
  {
    name: 'a due timer is never starved by deliveries that came after it',
    rule: 'section 8, no later delivery can starve a due timer',
    steps: [
      { at: 0, do: 'next', label: 'next', needs: ['answer'] }, { at: 1, do: 'timer', label: 'wait-1', due: 5 },
      { at: 6, do: 'deliver', label: 'late' }, { at: 7, do: 'deliver', label: 'answer' },
    ],
    expect: ['next:head', 'answer', 'next:end', 'wait-1', 'late'],
  },
];

export async function check(under: WriterOrderUnderTest): Promise<void> {
  for (const c of cases) lawfulHandover(c);
  for (const c of cases) deepStrictEqual(await under(c.steps), c.expect, c.name);
}
