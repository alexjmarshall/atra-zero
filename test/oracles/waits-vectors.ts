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
  /** A timer's settling commit, once begun, takes this long before the store reports it durable. */
  | { readonly at: number; readonly do: 'slow-timers'; readonly lasts: number }
  /** The engine killed; nothing not yet durable is. A commit handed to the store and not yet reported is, at the
   * next opening, either durable whole though never reported (`store: 'durable'`) or absent whole (`'lost'`, the
   * default): Part 8, sections 3 and 9, S3 and S4. */
  | { readonly at: number; readonly do: 'kill'; readonly store?: 'durable' | 'lost' }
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

/** One record of a durable commit, as the writer wrote it (section 5; section 9, step 2; section 31). */
export type DurableRecord =
  /** A wait opened, by the commit of the request that waits. */
  | { readonly r: 'wait'; readonly token: string }
  /** An occasion's finding. */
  | { readonly r: 'finding'; readonly occasion: string }
  /** A wait settled, and how. */
  | { readonly r: 'settled'; readonly token: string; readonly outcome: 'found' | 'waiting' }
  /** A request's receipt, fixing its sender's reply. */
  | { readonly r: 'receipt'; readonly token: string; readonly outcome: 'found' | 'waiting' }
  /** A `next`'s last batch, referring to how its search ended. */
  | { readonly r: 'end'; readonly token: string; readonly refers: 'found' | 'waiting' }
  /** Some other request's commit. */
  | { readonly r: 'other' };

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
  /** Every commit durable in the store at the end, in order, each its records: what the store holds, not what
   * any reply says. Checked against the rules of atomicity below rather than against a fixed list. */
  readonly commits: readonly (readonly DurableRecord[])[];
}

/** A case's expectation: everything but the commits, which `atomicity` checks. */
export type Expected = Omit<Outcome, 'commits'>;

export interface Case {
  readonly name: string;
  /** Where P8-L7 or section 5 or 8 asks for it. */
  readonly rule: string;
  readonly steps: readonly Step[];
  readonly expect: Expected;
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
  {
    name: 'the finding\'s commit handed to the store, the engine killed before it is reported, durable whole: found',
    rule: 'section 5, the finding, its settlements and the glance\'s receipt are one commit; section 9, S3',
    steps: [
      { at: 0, ...G }, { at: 0, do: 'slow-findings', lasts: 5 }, { at: 30, do: 'finding', occasion: 'exam-1' },
      { at: 32, do: 'kill', store: 'durable' }, { at: 40, do: 'open' }, { at: 41, do: 'resend', token: 'glance-1' },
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
    name: 'the finding\'s commit handed to the store, the engine killed before it is reported, absent whole: the finding delivered again settles it',
    rule: 'section 5; section 9, S4, nothing of a commit not durable is in the store',
    steps: [
      { at: 0, ...G }, { at: 0, do: 'slow-findings', lasts: 5 }, { at: 30, do: 'finding', occasion: 'exam-1' },
      { at: 32, do: 'kill' }, { at: 40, do: 'open' }, { at: 50, do: 'finding', occasion: 'exam-1' },
    ],
    expect: {
      deadlines: { 'glance-1': 90 },
      settlements: [found(50)],
      findings: { 'exam-1': { committed: true, settled: 1, clock: 50 } },
      ends: {},
      replies: { 'glance-1': 'found' },
    },
  },
  {
    name: 'the timer\'s settling commit handed to the store, the engine killed before it is reported, durable whole: waiting',
    rule: 'section 5, a glance settled by its deadline has its receipt in that commit; section 9, S3',
    steps: [
      { at: 0, ...G }, { at: 0, do: 'slow-timers', lasts: 3 }, { at: 91, do: 'kill', store: 'durable' },
      { at: 100, do: 'open' }, { at: 101, do: 'finding', occasion: 'exam-1' }, { at: 102, do: 'resend', token: 'glance-1' },
    ],
    expect: {
      deadlines: { 'glance-1': 90 },
      settlements: [waiting(90)],
      findings: { 'exam-1': { committed: true, settled: 0, clock: 101 } },
      ends: {},
      replies: { 'glance-1': 'waiting' },
    },
  },
  {
    name: 'the timer\'s settling commit handed to the store, the engine killed before it is reported, absent whole: settled at opening',
    rule: 'section 5, at opening a due timer settles its wait first; section 9, S4',
    steps: [
      { at: 0, ...G }, { at: 0, do: 'slow-timers', lasts: 3 }, { at: 91, do: 'kill' },
      { at: 100, do: 'open' }, { at: 101, do: 'finding', occasion: 'exam-1' },
    ],
    expect: {
      deadlines: { 'glance-1': 90 },
      settlements: [waiting(100)],
      findings: { 'exam-1': { committed: true, settled: 0, clock: 103 } },
      ends: {},
      replies: { 'glance-1': 'waiting' },
    },
  },
];

const nexts = (steps: readonly Step[]): Set<string> =>
  new Set(steps.flatMap((s) => (s.do === 'wait' && s.kind === 'next' ? [s.token] : [])));

/**
 * The store's commits must keep section 5's atomicity, whatever the final replies: a glance's or `ask`'s
 * settlement and its receipt in one commit, a finding with every settlement it makes, a timer's settlement
 * alone with its receipt; a `next`'s settlement without its receipt, its end and receipt together later;
 * a fresh `ask` after the finding a receipt alone (the finding replayed). The commits must also agree with the
 * reported settlements and findings, so neither can be reported apart from the store.
 */
export function atomicity(steps: readonly Step[], out: Outcome): void {
  const isNext = nexts(steps);
  const seenSettled: Settlement[] = [];
  for (const [i, commit] of out.commits.entries()) {
    const where = `commit ${i}: ${JSON.stringify(commit)}`;
    const settled = commit.filter((r) => r.r === 'settled');
    const receipts = commit.filter((r) => r.r === 'receipt');
    const finding = commit.filter((r) => r.r === 'finding');
    const ends = commit.filter((r) => r.r === 'end');
    if (finding.length > 1) throw new Error(`two findings in one commit, ${where}`);
    for (const s of settled) {
      const receipt = receipts.find((r) => r.token === s.token);
      if (isNext.has(s.token)) {
        if (receipt !== undefined) throw new Error(`a \`next\`'s settlement carries its receipt, ${where}`);
      } else if (receipt === undefined || receipt.outcome !== s.outcome) {
        throw new Error(`a settlement without its receipt in the same commit, ${where}`);
      }
      if (s.outcome === 'found' && finding.length !== 1) throw new Error(`settled found without the finding, ${where}`);
      if (s.outcome === 'waiting' && (finding.length > 0 || settled.length !== 1)) throw new Error(`a timer's settlement not alone, ${where}`);
    }
    for (const r of receipts) {
      if (settled.some((s) => s.token === r.token)) continue;
      if (isNext.has(r.token)) {
        const end = ends.find((e) => e.token === r.token);
        if (end === undefined || end.refers !== r.outcome) throw new Error(`a \`next\`'s receipt without its end, ${where}`);
      } else if (!(r.outcome === 'found' && commit.length === 1)) {
        throw new Error(`a receipt apart from its settlement, ${where}`);
      }
    }
    for (const e of ends) if (!receipts.some((r) => r.token === e.token)) throw new Error(`a \`next\`'s end without its receipt, ${where}`);
    if (finding.length === 1) {
      const occ = finding[0]!.r === 'finding' ? finding[0]!.occasion : '';
      const reported = out.findings[occ];
      if (reported === undefined || reported.settled !== settled.length) throw new Error(`the finding's settlements differ from the report, ${where}`);
    }
    for (const s of settled) if (s.r === 'settled') seenSettled.push({ token: s.token, by: s.outcome === 'found' ? 'finding' : 'timer', outcome: s.outcome, clock: 0 });
  }
  deepStrictEqual(seenSettled.map(({ token, outcome }) => [token, outcome]), out.settlements.map(({ token, outcome }) => [token, outcome]), 'the store\'s settlements are the reported ones');
  for (const occ of Object.keys(out.findings)) {
    const n = out.commits.filter((c) => c.some((r) => r.r === 'finding' && r.occasion === occ)).length;
    if (n !== 1) throw new Error(`occasion ${occ}: ${n} durable findings`);
  }
  history(steps, out);
}

/**
 * The store's history, folded token by token over the commits in order (section 5, *Waits*; section 8; section 9,
 * step 2), and reconciled with the case's expected replies and ends, so neither a reply nor an end can be reported
 * apart from what the store holds. Every token is a scheduled one. A token that waits opens its wait once, before
 * any finding of its occasion is durable, and its wait settles once, after it opened: found only in its own
 * occasion's finding commit, which settles every wait then open on that occasion. A glance or `ask` whose occasion's
 * finding is already durable opens no wait: its receipt alone, found, is the finding replayed. Each answered token
 * has exactly one receipt, giving the reply expected. A `next` ends once, with its receipt, strictly after its
 * settlement, referring as that settlement does and as expected; settled waiting, it ends in a commit strictly
 * before the late finding of its occasion is committed (section 8; section 11, B8 and B18 apart), even at one
 * clock reading. A wait never opens in its own occasion's finding commit (section 11, B10 and B18 apart).
 */
function history(steps: readonly Step[], out: Outcome): void {
  const scheduled = new Map<string, { occasion: string; kind: 'glance' | 'ask' | 'next' }>();
  for (const s of steps) if (s.do === 'wait') scheduled.set(s.token, { occasion: s.occasion, kind: s.kind });
  const opened = new Map<string, number>();
  const settledAt = new Map<string, { at: number; outcome: 'found' | 'waiting' }>();
  const receiptsOf = new Map<string, { at: number; outcome: 'found' | 'waiting' }[]>();
  const endOf = new Map<string, { at: number; refers: 'found' | 'waiting' }>();
  const findingAt = new Map<string, number>();
  for (const [i, commit] of out.commits.entries()) {
    const where = `commit ${i}: ${JSON.stringify(commit)}`;
    const token = (t: string): { occasion: string; kind: 'glance' | 'ask' | 'next' } => {
      const known = scheduled.get(t);
      if (known === undefined) throw new Error(`a record for ${t}, which no step scheduled, ${where}`);
      return known;
    };
    const finding = commit.find((r) => r.r === 'finding');
    const occ = finding?.r === 'finding' ? finding.occasion : undefined;
    for (const r of commit) {
      if (r.r === 'wait') {
        const { occasion } = token(r.token);
        if (opened.has(r.token)) throw new Error(`${r.token}'s wait opened twice, ${where}`);
        if (findingAt.has(occasion)) throw new Error(`${r.token}'s wait opened after its occasion's finding was durable, ${where}`);
        if (occ === occasion) throw new Error(`${r.token}'s wait opened in its occasion's finding commit, ${where}`);
        opened.set(r.token, i);
      } else if (r.r === 'settled') {
        const { occasion } = token(r.token);
        if (!opened.has(r.token) || opened.get(r.token)! >= i) throw new Error(`${r.token} settled without a wait opened before, ${where}`);
        if (settledAt.has(r.token)) throw new Error(`${r.token}'s wait settled twice, ${where}`);
        if (r.outcome === 'found' && occ !== occasion) throw new Error(`${r.token} settled found by another occasion's finding, ${where}`);
        settledAt.set(r.token, { at: i, outcome: r.outcome });
      } else if (r.r === 'receipt') {
        token(r.token);
        receiptsOf.set(r.token, [...(receiptsOf.get(r.token) ?? []), { at: i, outcome: r.outcome }]);
      } else if (r.r === 'end') {
        const { kind } = token(r.token);
        if (kind !== 'next') throw new Error(`an end for ${r.token}, not a \`next\`, ${where}`);
        if (endOf.has(r.token)) throw new Error(`${r.token} ended twice, ${where}`);
        endOf.set(r.token, { at: i, refers: r.refers });
      }
    }
    if (occ !== undefined) {
      for (const [t, { occasion }] of scheduled) {
        if (occasion !== occ || !opened.has(t)) continue;
        if (opened.get(t)! < i && !settledAt.has(t)) throw new Error(`${occ}'s finding leaves ${t}'s open wait unsettled, ${where}`);
      }
      findingAt.set(occ, i);
    }
  }
  for (const [t, { occasion, kind }] of scheduled) {
    const receipts = receiptsOf.get(t) ?? [];
    if (receipts.length > 1) throw new Error(`${t} has ${receipts.length} durable receipts`);
    const receipt = receipts[0];
    if (!opened.has(t)) {
      if (kind === 'next') {
        if (receipt !== undefined || endOf.has(t)) throw new Error(`${t} ended or answered without its wait`);
        continue;
      }
      if (receipt === undefined) continue;
      const f = findingAt.get(occasion);
      if (receipt.outcome !== 'found' || f === undefined || f >= receipt.at) throw new Error(`${t} answered without a wait and not by its occasion's finding replayed`);
      continue;
    }
    const s = settledAt.get(t);
    if (kind !== 'next') {
      if (receipt !== undefined && (s === undefined || receipt.at !== s.at)) throw new Error(`${t}'s receipt apart from its settlement`);
      continue;
    }
    const end = endOf.get(t);
    const expected = out.ends[t];
    if (s === undefined) {
      if (end !== undefined || receipt !== undefined || expected !== undefined) throw new Error(`${t} ended or answered with its wait unsettled`);
      continue;
    }
    if (end === undefined) {
      if (expected !== undefined || receipt !== undefined) throw new Error(`${t} settled ${s.outcome} but never ended in the store`);
      continue;
    }
    if (end.at <= s.at) throw new Error(`${t} ended no later than its settlement`);
    if (end.refers !== s.outcome) throw new Error(`${t}'s end refers ${end.refers}, its wait settled ${s.outcome}`);
    if (expected === undefined || expected.refers !== end.refers) throw new Error(`${t}'s durable end (${end.refers}) is not the reported one (${expected?.refers ?? 'none'})`);
    if (receipt === undefined || receipt.at !== end.at || receipt.outcome !== end.refers) throw new Error(`${t}'s receipt is not with its end`);
    const late = findingAt.get(occasion);
    if (s.outcome === 'waiting' && late !== undefined && late > s.at && late <= end.at) throw new Error(`${t}, settled waiting, did not end in a commit before its occasion's late finding`);
  }
  for (const t of scheduled.keys()) {
    const reply = out.replies[t];
    const receipt = receiptsOf.get(t)?.[0];
    if (reply !== undefined && reply !== 'none' && receipt?.outcome !== reply) throw new Error(`${t}'s reply ${reply} is not its durable receipt's (${receipt?.outcome ?? 'none'})`);
  }
}

/** Runs every case on the waits under test; throws on the first that differs. */
export async function check(under: WaitsUnderTest): Promise<void> {
  for (const c of cases) {
    const { commits, ...rest } = await under(c.steps);
    deepStrictEqual(rest, c.expect, c.name);
    atomicity(c.steps, { ...rest, commits });
  }
}
