// What a wait must come to, whatever settles it: Part 8, section 5 (*Waits*) and section 8 (*What becomes
// eligible, and when*; *Which is taken next*), case P8-L7 (section 16), and the designer's rulings #22 and #27.
// Written from the specification, without the engine. The writer's loop (M1.14) binds to `WaitsUnderTest` by
// playing each schedule on a made-up campaign (F1: a glance at an examination nothing prepared) and reporting
// what it committed; waits.test.ts runs a small reference and broken copies of it.
//
// Times are seconds of the operational clock as the writer reads it, from the instant the first wait's opening
// commit is handed to the store (0). The clock runs with real time except where a schedule steps it.
import { deepStrictEqual } from 'node:assert/strict';

/** One thing that happens, at an instant of real time (seconds). */
export type Step =
  /** A glance (or a fresh `ask`) whose occasion nothing prepared: its commit, opening its wait, is handed to the store now. */
  | { readonly at: number; readonly do: 'wait'; readonly token: string; readonly occasion: string; readonly kind: 'glance' | 'ask'; readonly written?: number }
  /** A `next` whose run ends at a search's end: its *waiting* step and wait are committed now; once the wait is
   * settled, its remaining stages hold the writer for `rest` seconds before it ends (section 8, *While a `next` is in progress*). */
  | { readonly at: number; readonly do: 'wait'; readonly token: string; readonly occasion: string; readonly kind: 'next'; readonly rest: number }
  /** The occasion's finding is admissibly delivered to the writer. `offered` is when the preparer first sent it, before any retry. */
  | { readonly at: number; readonly do: 'finding'; readonly occasion: string; readonly offered?: number }
  /** Some other request, unrelated to any wait, delivered now; its commit takes `lasts` seconds from when it is begun. */
  | { readonly at: number; readonly do: 'other'; readonly lasts: number }
  /** The finding's commit, once begun, takes this long before the store reports it durable. */
  | { readonly at: number; readonly do: 'slow-findings'; readonly lasts: number }
  /** The engine killed; nothing not yet durable is. */
  | { readonly at: number; readonly do: 'kill' }
  /** The book opened again, the clock first stepped by `step` seconds (negative: back). */
  | { readonly at: number; readonly do: 'open'; readonly step?: number }
  /** The token's sender asks again (a resend); the reply is the one its receipt fixed, if any. */
  | { readonly at: number; readonly do: 'resend'; readonly token: string };

/** How each wait was settled, in the order the writer committed the settlements. */
export interface Settlement {
  readonly token: string;
  readonly by: 'finding' | 'timer';
  readonly outcome: 'found' | 'waiting';
  /** The operational time, as the writer read it, at which the settling commit was begun. */
  readonly clock: number;
}

export interface Outcome {
  /** Each wait's recorded deadline, by token. */
  readonly deadlines: Readonly<Record<string, number>>;
  readonly settlements: readonly Settlement[];
  /** Each occasion's finding: committed or not, how many waits its commit settled, and the clock its commit began at. */
  readonly findings: Readonly<Record<string, { readonly committed: boolean; readonly settled: number; readonly clock: number }>>;
  /** Each `next` that waited: what its last batch refers to (the finding, or the *waiting* step), and the clock it ended at. */
  readonly ends: Readonly<Record<string, { readonly refers: 'found' | 'waiting'; readonly clock: number }>>;
  /** The last reply each token's sender has, after every resend: its receipt's outcome, or none. */
  readonly replies: Readonly<Record<string, 'found' | 'waiting' | 'none'>>;
}

export interface Case {
  readonly name: string;
  /** Where P8-L7 or section 5 or 8 asks for it. */
  readonly rule: string;
  readonly steps: readonly Step[];
  readonly expect: Outcome;
}

/** Plays a schedule on a fresh campaign and reports what was committed. */
export type WaitsUnderTest = (steps: readonly Step[]) => Promise<Outcome>;

const G = { do: 'wait', token: 'glance-1', occasion: 'exam-1', kind: 'glance' } as const;
const waiting = (clock: number, token = 'glance-1'): Settlement => ({ token, by: 'timer', outcome: 'waiting', clock });
const found = (clock: number, token = 'glance-1'): Settlement => ({ token, by: 'finding', outcome: 'found', clock });

export const cases: readonly Case[] = [
  {
    name: 'killed ten seconds into the ninety, down 30: the wait runs to its recorded deadline',
    rule: 'P8-L7; section 5, a wait\'s deadline is the hand-in time plus ninety',
    steps: [{ at: 0, ...G }, { at: 10, do: 'kill' }, { at: 40, do: 'open' }],
    expect: { deadlines: { 'glance-1': 90 }, settlements: [waiting(90)], findings: {}, ends: {}, replies: { 'glance-1': 'waiting' } },
  },
  {
    name: 'down 120: the timer, due first, settles it waiting before a finding delivered after; a fresh ask then has it',
    rule: 'P8-L7; section 5, at opening; section 5, a fresh ask gets the finding replayed',
    steps: [
      { at: 0, ...G }, { at: 10, do: 'kill' }, { at: 130, do: 'open' },
      { at: 131, do: 'finding', occasion: 'exam-1', offered: 100 },
      { at: 140, do: 'wait', token: 'ask-1', occasion: 'exam-1', kind: 'ask' },
    ],
    expect: {
      deadlines: { 'glance-1': 90 },
      settlements: [waiting(130)],
      findings: { 'exam-1': { committed: true, settled: 0, clock: 131 } },
      ends: {},
      replies: { 'glance-1': 'waiting', 'ask-1': 'found' },
    },
  },
  {
    name: 'down 30 with the clock stepped back a minute: the wait ends when the stepped clock reaches its deadline',
    rule: 'P8-L7; section 8, a clock stepped back makes a timer not yet due again',
    steps: [{ at: 0, ...G }, { at: 10, do: 'kill' }, { at: 40, do: 'open', step: -60 }],
    expect: { deadlines: { 'glance-1': 90 }, settlements: [waiting(90)], findings: {}, ends: {}, replies: { 'glance-1': 'waiting' } },
  },
  {
    name: 'a fresh ask of the still-waiting occasion, killed during its own wait: found at opening by its own record',
    rule: 'P8-L7; section 5, each request that waits has its own wait',
    steps: [
      { at: 0, ...G }, { at: 50, do: 'wait', token: 'ask-1', occasion: 'exam-1', kind: 'ask' },
      { at: 60, do: 'kill' }, { at: 70, do: 'open' },
    ],
    expect: {
      deadlines: { 'glance-1': 90, 'ask-1': 140 },
      settlements: [waiting(90), waiting(140, 'ask-1')],
      findings: {},
      ends: {},
      replies: { 'glance-1': 'waiting', 'ask-1': 'waiting' },
    },
  },
  {
    name: 'the finding committed, the engine killed before the glance\'s reply: the reply is found',
    rule: 'P8-L7; section 5, a glance\'s settlement is its receipt, in the finding\'s commit',
    steps: [
      { at: 0, ...G }, { at: 30, do: 'finding', occasion: 'exam-1' }, { at: 30.5, do: 'kill' },
      { at: 60, do: 'open' }, { at: 61, do: 'resend', token: 'glance-1' },
    ],
    expect: {
      deadlines: { 'glance-1': 90 },
      settlements: [found(30)],
      findings: { 'exam-1': { committed: true, settled: 1, clock: 30 } },
      ends: {},
      replies: { 'glance-1': 'found' },
    },
  },
  {
    name: 'a finding offered just before the deadline, delivered and committed after the timer\'s settlement, settles nothing',
    rule: 'P8-L7; section 8, arrival is what the transport delivers, after any retry',
    steps: [{ at: 0, ...G }, { at: 90.5, do: 'finding', occasion: 'exam-1', offered: 89 }],
    expect: {
      deadlines: { 'glance-1': 90 },
      settlements: [waiting(90)],
      findings: { 'exam-1': { committed: true, settled: 0, clock: 90.5 } },
      ends: {},
      replies: { 'glance-1': 'waiting' },
    },
  },
  {
    name: 'two waits due at one instant settle in the order of their positions',
    rule: 'P8-L7; section 8, timers by their records\' positions',
    steps: [
      { at: 0, do: 'wait', token: 'glance-b', occasion: 'exam-2', kind: 'glance' },
      { at: 0, do: 'wait', token: 'glance-a', occasion: 'exam-1', kind: 'glance' },
    ],
    expect: {
      deadlines: { 'glance-b': 90, 'glance-a': 90 },
      settlements: [waiting(90, 'glance-b'), waiting(90, 'glance-a')],
      findings: {},
      ends: {},
      replies: { 'glance-b': 'waiting', 'glance-a': 'waiting' },
    },
  },
  {
    name: 'a finding handed to the store at 89 and reported at 94 is never overtaken: found',
    rule: 'P8-L7; section 8, a commit once begun is never overtaken',
    steps: [{ at: 0, ...G }, { at: 0, do: 'slow-findings', lasts: 5 }, { at: 89, do: 'finding', occasion: 'exam-1' }],
    expect: {
      deadlines: { 'glance-1': 90 },
      settlements: [found(89)],
      findings: { 'exam-1': { committed: true, settled: 1, clock: 89 } },
      ends: {},
      replies: { 'glance-1': 'found' },
    },
  },
  {
    name: 'a finding delivered at 89 behind a slow commit, not begun until 92, was eligible first: found',
    rule: 'P8-L7; section 8, the writer takes the item that became eligible first',
    steps: [{ at: 0, ...G }, { at: 88, do: 'other', lasts: 4 }, { at: 89, do: 'finding', occasion: 'exam-1' }],
    expect: {
      deadlines: { 'glance-1': 90 },
      settlements: [found(92)],
      findings: { 'exam-1': { committed: true, settled: 1, clock: 92 } },
      ends: {},
      replies: { 'glance-1': 'found' },
    },
  },
  {
    name: 'a finding delivered at 91, though first offered at 89, is behind the timer: waiting',
    rule: 'P8-L7; section 8, no later delivery can starve a due timer; arrival is after any retry',
    steps: [{ at: 0, ...G }, { at: 88, do: 'other', lasts: 4 }, { at: 91, do: 'finding', occasion: 'exam-1', offered: 89 }],
    expect: {
      deadlines: { 'glance-1': 90 },
      settlements: [waiting(92)],
      findings: { 'exam-1': { committed: true, settled: 0, clock: 92 } },
      ends: {},
      replies: { 'glance-1': 'waiting' },
    },
  },
  {
    name: '`written` on the waiting batch made to differ from its hand-in time changes nothing',
    rule: 'P8-L7; section 5, the deadline is the hand-in time plus ninety; X9',
    steps: [{ at: 0, ...G, written: -45 }, { at: 100, do: 'finding', occasion: 'exam-1' }],
    expect: {
      deadlines: { 'glance-1': 90 },
      settlements: [waiting(90)],
      findings: { 'exam-1': { committed: true, settled: 0, clock: 100 } },
      ends: {},
      replies: { 'glance-1': 'waiting' },
    },
  },
  {
    name: 'one finding settles every wait open on its occasion, in one commit',
    rule: 'section 5, the finding\'s commit settles every wait open on its occasion',
    steps: [
      { at: 0, ...G }, { at: 20, do: 'wait', token: 'ask-1', occasion: 'exam-1', kind: 'ask' },
      { at: 50, do: 'finding', occasion: 'exam-1' },
    ],
    expect: {
      deadlines: { 'glance-1': 90, 'ask-1': 110 },
      settlements: [found(50), found(50, 'ask-1')],
      findings: { 'exam-1': { committed: true, settled: 2, clock: 50 } },
      ends: {},
      replies: { 'glance-1': 'found', 'ask-1': 'found' },
    },
  },
  {
    name: "a `next` waiting at a search's end, its deadline passing while down, its finding arriving before the `next` ends",
    rule: "P8-L7; section 5, a `next`'s settlement is not its receipt; section 8, a wait settled waiting is no longer a dependency",
    steps: [
      { at: 0, do: 'wait', token: 'next-1', occasion: 'search-1', kind: 'next', rest: 5 },
      { at: 10, do: 'kill' }, { at: 130, do: 'open' }, { at: 131, do: 'finding', occasion: 'search-1' },
    ],
    expect: {
      deadlines: { 'next-1': 90 },
      settlements: [waiting(130, 'next-1')],
      findings: { 'search-1': { committed: true, settled: 0, clock: 135 } },
      ends: { 'next-1': { refers: 'waiting', clock: 135 } },
      replies: { 'next-1': 'waiting' },
    },
  },
];

/** Runs every case on the waits under test; throws on the first that differs. */
export async function check(under: WaitsUnderTest): Promise<void> {
  for (const c of cases) deepStrictEqual(await under(c.steps), c.expect, c.name);
}
