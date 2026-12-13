// P8-L7's waits, run against a small reference written from Part 8, sections 5 and 8, and against broken copies
// of it, each of which some case must catch. The engine's writer (M1.14) binds to `check` in its own tests.
import { strictEqual, rejects, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { atomicity, cases, check, type DurableRecord, type Outcome, type Settlement, type Step, type WaitsUnderTest } from './waits-vectors.ts';

/** Ways to get it wrong. The reference sets none. */
interface Faults {
  /** A wait's deadline taken afresh from the opening. */
  readonly deadlineFromOpening?: boolean;
  /** A wait's deadline taken from its batch's `written` (X9). */
  readonly deadlineFromWritten?: boolean;
  /** Timers run on real time, ignoring a stepped clock. */
  readonly wallClock?: boolean;
  /** Deliveries taken before timers, whenever each became eligible. */
  readonly deliveriesFirst?: boolean;
  /** A due timer settles its wait even while that wait's finding is being committed. */
  readonly overtakesBegun?: boolean;
  /** Timers due together ordered by token rather than position. */
  readonly timersByToken?: boolean;
  /** A finding settles only the first wait on its occasion. */
  readonly settlesOne?: boolean;
  /** The glance's receipt kept in memory until its reply is sent. */
  readonly receiptInMemory?: boolean;
  /** A fresh ask after the finding opens a wait rather than replaying it. */
  readonly askAlwaysWaits?: boolean;
  /** A finding takes its eligibility from when it was first offered, not delivered. */
  readonly offeredIsDelivered?: boolean;
  /** A `next` whose wait was settled waiting still takes the finding that arrives before it ends. */
  readonly nextTakesLateFinding?: boolean;
  /** Settlements in one commit and the glances' receipts in a second at the same instant (Sol's M1.15o mutant). */
  readonly splitReceipt?: boolean;
  /** A commit handed to the store when the engine is killed is kept in part: the finding without its settlements. */
  readonly tornCommit?: boolean;
}

interface Wait { readonly token: string; readonly occasion: string; readonly deadline: number; readonly position: number; readonly rest?: number; settled: boolean }
interface Item { readonly eligible: number; readonly rank: number; readonly order: number; readonly occasion?: string; readonly lasts: number; readonly token?: string }

function reference(f: Faults = {}): WaitsUnderTest {
  return async (steps: readonly Step[]): Promise<Outcome> => {
    const waits: Wait[] = [];
    const deadlines: Record<string, number> = {};
    const settlements: Settlement[] = [];
    const findings: Record<string, { committed: boolean; settled: number; clock: number }> = {};
    const ends: Record<string, { refers: 'found' | 'waiting'; clock: number }> = {};
    let t = -Infinity;
    const replies: Record<string, 'found' | 'waiting' | 'none'> = {};
    const volatile: Record<string, 'found' | 'waiting'> = {};
    let offset = 0;
    let up = true;
    let deliveries: Item[] = [];
    let handed = 0;
    let position = 0;
    let findingLasts = 0;
    let timerLasts = 0;
    const commits: DurableRecord[][] = [];
    let inflight: { readonly durable: number; readonly apply: () => void; readonly occasion?: string } | undefined;
    const clock = (t: number): number => t + offset;
    const realOf = (c: number): number => (f.wallClock ? c : c - offset);

    const settle = (w: Wait, s: Settlement, commit: DurableRecord[], receipts: DurableRecord[]): void => {
      w.settled = true;
      settlements.push(s);
      commit.push({ r: 'settled', token: w.token, outcome: s.outcome });
      if (w.rest !== undefined) {
        // The `next` goes on; its remaining stages hold the writer, and it ends referring to how its search ended.
        const end = t + w.rest;
        inflight = {
          durable: end,
          apply: () => {
            let refers = s.outcome;
            const late = deliveries.find((d) => d.occasion === w.occasion);
            if (f.nextTakesLateFinding && refers === 'waiting' && late !== undefined) {
              deliveries = deliveries.filter((d) => d !== late);
              findings[w.occasion] = { committed: true, settled: 1, clock: clock(t) };
              refers = 'found';
            }
            ends[w.token] = { refers, clock: clock(end) };
            replies[w.token] = refers;
            commits.push([{ r: 'end', token: w.token, refers }, { r: 'receipt', token: w.token, outcome: refers }]);
          },
        };
        return;
      }
      if (f.receiptInMemory && s.by === 'finding') volatile[w.token] = s.outcome;
      else { replies[w.token] = s.outcome; receipts.push({ r: 'receipt', token: w.token, outcome: s.outcome }); }
    };
    const timers = (): Item[] =>
      waits.filter((w) => !w.settled).map((w) => ({ eligible: realOf(w.deadline), rank: 1, order: f.timersByToken ? w.token.charCodeAt(w.token.length - 1) : w.position, lasts: 0, token: w.token }));
    const eligible = (): Item[] => [...timers(), ...deliveries];
    const first = (items: Item[]): Item | undefined =>
      [...items].sort((a, b) =>
        f.deliveriesFirst ? b.rank - a.rank || a.eligible - b.eligible || a.order - b.order : a.eligible - b.eligible || a.rank - b.rank || a.order - b.order)[0];

    /** One durable commit: its records, then its receipts, in it or (broken) in a second commit. */
    const write = (head: DurableRecord[], body: (commit: DurableRecord[], receipts: DurableRecord[]) => void): void => {
      const commit = [...head];
      const receipts: DurableRecord[] = [];
      body(commit, receipts);
      if (f.splitReceipt && receipts.length > 0) commits.push(commit, receipts);
      else commits.push([...commit, ...receipts]);
    };

    const begin = (item: Item, t: number): void => {
      const c = clock(t);
      if (item.rank === 1) {
        const w = waits.find((x) => x.token === item.token)!;
        inflight = { durable: t + timerLasts, apply: () => { if (!w.settled) write([], (commit, receipts) => settle(w, { token: w.token, by: 'timer', outcome: 'waiting', clock: c }, commit, receipts)); } };
      } else {
        deliveries = deliveries.filter((d) => d !== item);
        const occasion = item.occasion;
        inflight = {
          durable: t + item.lasts,
          occasion,
          apply: () => {
            if (occasion === undefined) { commits.push([{ r: 'other' }]); return; }
            const open = waits.filter((w) => w.occasion === occasion && !w.settled);
            const taken = f.settlesOne ? open.slice(0, 1) : open;
            write([{ r: 'finding', occasion }], (commit, receipts) => { for (const w of taken) settle(w, { token: w.token, by: 'finding', outcome: 'found', clock: c }, commit, receipts); });
            findings[occasion] = { committed: true, settled: taken.length, clock: c };
          },
        };
      }
    };

    const act = (s: Step): void => {
      if (s.do === 'kill') {
        if (inflight !== undefined && s.store === 'durable') inflight.apply();
        else if (inflight?.occasion !== undefined && f.tornCommit) commits.push([{ r: 'finding', occasion: inflight.occasion }]);
        up = false; inflight = undefined; deliveries = []; for (const k of Object.keys(volatile)) delete volatile[k]; return; }
      if (s.do === 'open') { up = true; offset += s.step ?? 0; if (f.deadlineFromOpening) for (const [i, w] of waits.entries()) if (!w.settled) { waits[i] = { ...w, deadline: clock(s.at) + 90 }; deadlines[w.token] = clock(s.at) + 90; } return; }
      if (s.do === 'slow-findings') { findingLasts = s.lasts; return; }
      if (s.do === 'slow-timers') { timerLasts = s.lasts; return; }
      if (s.do === 'resend') return;
      if (!up) return;
      if (s.do === 'wait') {
        if (findings[s.occasion]?.committed && !f.askAlwaysWaits) { replies[s.token] = 'found'; commits.push([{ r: 'receipt', token: s.token, outcome: 'found' }]); return; }
        const deadline = (f.deadlineFromWritten && 'written' in s && s.written !== undefined ? s.written : clock(s.at)) + 90;
        waits.push({ token: s.token, occasion: s.occasion, deadline, position: ++position, settled: false, ...(s.kind === 'next' ? { rest: s.rest } : {}) });
        deadlines[s.token] = deadline;
        commits.push([{ r: 'wait', token: s.token }]);
        return;
      }
      const at = f.offeredIsDelivered && s.do === 'finding' && s.offered !== undefined ? s.offered : s.at;
      deliveries.push(s.do === 'finding'
        ? { eligible: at, rank: 2, order: ++handed, occasion: s.occasion, lasts: findingLasts }
        : { eligible: at, rank: 2, order: ++handed, lasts: s.lasts });
    };

    const queue = [...steps];
    for (;;) {
      if (up && inflight === undefined) {
        const next = first(eligible().filter((i) => i.eligible <= t));
        if (next !== undefined) { begin(next, t); continue; }
      }
      const candidates = [queue[0]?.at ?? Infinity, inflight?.durable ?? Infinity];
      if (up && inflight === undefined) candidates.push(...eligible().map((i) => i.eligible).filter((e) => e > t));
      if (f.overtakesBegun && inflight?.occasion !== undefined) {
        const due = timers().filter((i) => i.eligible > t && i.eligible < inflight!.durable).sort((a, b) => a.eligible - b.eligible)[0];
        if (due !== undefined) { const w = waits.find((x) => x.token === due.token)!; t = due.eligible; const c = clock(t); write([], (commit, receipts) => settle(w, { token: w.token, by: 'timer', outcome: 'waiting', clock: c }, commit, receipts)); continue; }
      }
      const next = Math.min(...candidates);
      if (next === Infinity) break;
      t = Math.max(t, next);
      if (inflight !== undefined && inflight.durable <= t) { const done = inflight; inflight = undefined; done.apply(); continue; }
      if (queue[0] !== undefined && queue[0].at <= t) { act(queue.shift()!); continue; }
    }
    for (const w of waits) replies[w.token] ??= volatile[w.token] ?? 'none';
    for (const s of steps) if (s.do === 'wait') replies[s.token] ??= 'none';
    return { deadlines, settlements, findings, ends, replies, commits };
  };
}

test('P8-L7: the reference meets every case', async () => {
  strictEqual(cases.length, 17);
  await check(reference());
});

const broken: Readonly<Record<string, Faults>> = {
  'a deadline taken afresh at opening': { deadlineFromOpening: true },
  'a deadline taken from `written` (X9)': { deadlineFromWritten: true },
  'timers on real time, the clock stepped back ignored': { wallClock: true },
  'deliveries before due timers': { deliveriesFirst: true },
  'a begun finding overtaken by its timer': { overtakesBegun: true },
  'simultaneous timers by token, not position': { timersByToken: true },
  'a finding settling one wait of its occasion': { settlesOne: true },
  'a glance\'s receipt kept in memory': { receiptInMemory: true },
  'a fresh ask waiting after the finding': { askAlwaysWaits: true },
  'a finding eligible from when it was offered': { offeredIsDelivered: true },
  'a `next` taking the late finding after its wait settled waiting': { nextTakesLateFinding: true },
  'settlements and receipts split into two commits at one instant': { splitReceipt: true },
  'a commit torn by a kill, the finding kept without its settlements': { tornCommit: true },
};

for (const [name, faults] of Object.entries(broken)) {
  test(`P8-L7: a broken writer is caught: ${name}`, async () => {
    await rejects(check(reference(faults)));
  });
}

test('P8-L7: atomicity refuses a split receipt and a torn finding, and accepts the atomic commits', () => {
  const steps: Step[] = [{ at: 0, do: 'wait', token: 'g', occasion: 'o', kind: 'glance' }, { at: 30, do: 'finding', occasion: 'o' }];
  const base = {
    deadlines: { g: 90 }, settlements: [{ token: 'g', by: 'finding', outcome: 'found', clock: 30 }] as Settlement[],
    findings: { o: { committed: true, settled: 1, clock: 30 } }, ends: {}, replies: { g: 'found' as const },
  };
  const atomic: Outcome = { ...base, commits: [[{ r: 'wait', token: 'g' }], [{ r: 'finding', occasion: 'o' }, { r: 'settled', token: 'g', outcome: 'found' }, { r: 'receipt', token: 'g', outcome: 'found' }]] };
  atomicity(steps, atomic);
  const split: Outcome = { ...base, commits: [[{ r: 'wait', token: 'g' }], [{ r: 'finding', occasion: 'o' }, { r: 'settled', token: 'g', outcome: 'found' }], [{ r: 'receipt', token: 'g', outcome: 'found' }]] };
  throws(() => atomicity(steps, split), /without its receipt/);
  const torn: Outcome = { ...base, commits: [[{ r: 'wait', token: 'g' }], [{ r: 'finding', occasion: 'o' }]] };
  throws(() => atomicity(steps, torn));
  const timerSplit: Outcome = {
    ...base, settlements: [{ token: 'g', by: 'timer', outcome: 'waiting', clock: 90 }], findings: {}, replies: { g: 'waiting' },
    commits: [[{ r: 'wait', token: 'g' }], [{ r: 'settled', token: 'g', outcome: 'waiting' }], [{ r: 'receipt', token: 'g', outcome: 'waiting' }]],
  };
  throws(() => atomicity([steps[0]!], timerSplit), /without its receipt/);
});

// Round 1's finding: the store's history folded token by token and reconciled with the expected replies and ends.
// Each record list is one durable commit: W a wait opened, F a finding, S a settlement, R a receipt, E a `next`'s end.
const W = (token: string): DurableRecord => ({ r: 'wait', token });
const F = (occasion: string): DurableRecord => ({ r: 'finding', occasion });
const S = (token: string, outcome: 'found' | 'waiting'): DurableRecord => ({ r: 'settled', token, outcome });
const R = (token: string, outcome: 'found' | 'waiting'): DurableRecord => ({ r: 'receipt', token, outcome });
const E = (token: string, refers: 'found' | 'waiting'): DurableRecord => ({ r: 'end', token, refers });

test('P8-L7: the history refuses a missing or duplicated receipt, a missing wait, and a `next` ending wrongly, early or never', () => {
  const glance: Step[] = [{ at: 0, do: 'wait', token: 'g', occasion: 'o', kind: 'glance' }, { at: 30, do: 'finding', occasion: 'o' }];
  const foundG = {
    deadlines: { g: 90 }, settlements: [{ token: 'g', by: 'finding', outcome: 'found', clock: 30 }] as Settlement[],
    findings: { o: { committed: true, settled: 1, clock: 30 } }, ends: {}, replies: { g: 'found' as const },
  };
  const settle = [F('o'), S('g', 'found'), R('g', 'found')];
  atomicity(glance, { ...foundG, commits: [[W('g')], settle] });
  throws(() => atomicity(glance, { ...foundG, commits: [settle] }), /without a wait opened before/);
  throws(() => atomicity(glance, { ...foundG, commits: [[W('g')], [...settle, R('g', 'found')]] }), /2 durable receipts/);
  throws(() => atomicity(glance, { ...foundG, commits: [[W('g')], settle, [R('g', 'found')]] }), /2 durable receipts/);
  throws(() => atomicity(glance, { ...foundG, commits: [[W('g')], settle, [R('x', 'found')]] }), /no step scheduled/);
  throws(() => atomicity(glance, { ...foundG, commits: [[W('g')], [W('g')], settle] }), /opened twice/);

  const ask: Step[] = [...glance, { at: 40, do: 'wait', token: 'a', occasion: 'o', kind: 'ask' }];
  const replayed = { ...foundG, replies: { g: 'found' as const, a: 'found' as const } };
  atomicity(ask, { ...replayed, commits: [[W('g')], settle, [R('a', 'found')]] });
  throws(() => atomicity(ask, { ...replayed, commits: [[W('g')], settle] }), /reply found is not its durable receipt/);
  throws(() => atomicity(ask, { ...replayed, commits: [[W('g')], [R('a', 'found')], settle] }), /not by its occasion's finding replayed/);
  throws(() => atomicity(ask, { ...replayed, commits: [[W('g')], settle, [W('a')]] }), /after its occasion's finding was durable/);

  const next: Step[] = [{ at: 0, do: 'wait', token: 'n', occasion: 's', kind: 'next', rest: 5 }, { at: 131, do: 'finding', occasion: 's' }];
  const waitingN = {
    deadlines: { n: 90 }, settlements: [{ token: 'n', by: 'timer', outcome: 'waiting', clock: 130 }] as Settlement[],
    findings: { s: { committed: true, settled: 0, clock: 135 } }, ends: { n: { refers: 'waiting' as const, clock: 135 } }, replies: { n: 'waiting' as const },
  };
  atomicity(next, { ...waitingN, commits: [[W('n')], [S('n', 'waiting')], [E('n', 'waiting'), R('n', 'waiting')], [F('s')]] });
  throws(() => atomicity(next, { ...waitingN, commits: [[W('n')], [S('n', 'waiting')], [F('s')]] }), /never ended/);
  throws(() => atomicity(next, { ...waitingN, commits: [[W('n')], [E('n', 'waiting'), R('n', 'waiting')], [S('n', 'waiting')], [F('s')]] }), /no later than its settlement/);
  throws(() => atomicity(next, { ...waitingN, commits: [[W('n')], [S('n', 'waiting')], [E('n', 'found'), R('n', 'found')], [F('s')]] }), /refers found, its wait settled waiting/);
  throws(() => atomicity(next, { ...waitingN, commits: [[W('n')], [S('n', 'waiting')], [F('s')], [E('n', 'waiting'), R('n', 'waiting')]] }), /before its occasion's late finding/);
  throws(() => atomicity(next, { ...waitingN, commits: [[W('n')], [S('n', 'waiting')], [E('n', 'waiting'), R('n', 'waiting')], [E('n', 'waiting'), R('n', 'waiting')], [F('s')]] }), /ended twice/);
  throws(() => atomicity(next, { ...waitingN, commits: [[S('n', 'waiting')], [E('n', 'waiting'), R('n', 'waiting')], [F('s')]] }), /without a wait opened before/);
  throws(() => atomicity(next, { ...waitingN, settlements: [], commits: [[E('n', 'waiting'), R('n', 'waiting')], [F('s')]] }), /without its wait/);
});

test('P8-L7: the history refuses Sol\'s round 1 traces against the cases\' own expectations', () => {
  const named = (prefix: string) => {
    const c = cases.find((k) => k.name.startsWith(prefix));
    if (c === undefined) throw new Error(`no case ${prefix}`);
    return c;
  };
  const next = named('a `next` waiting at a search');
  const down120 = named('down 120');
  const killed = named('the finding committed, the engine killed');
  const play = (c: typeof next, commits: DurableRecord[][]) => () => atomicity(c.steps, { ...c.expect, commits });
  play(next, [[W('next-1')], [S('next-1', 'waiting')], [E('next-1', 'waiting'), R('next-1', 'waiting')], [F('search-1')]])();
  throws(play(next, [[W('next-1')], [S('next-1', 'waiting')], [F('search-1')]]));
  throws(play(next, [[W('next-1')], [E('next-1', 'waiting'), R('next-1', 'waiting')], [S('next-1', 'waiting')], [F('search-1')]]));
  throws(play(next, [[W('next-1')], [S('next-1', 'waiting')], [E('next-1', 'found'), R('next-1', 'found')], [F('search-1')]]));
  play(down120, [[W('glance-1')], [S('glance-1', 'waiting'), R('glance-1', 'waiting')], [F('exam-1')], [R('ask-1', 'found')]])();
  throws(play(down120, [[W('glance-1')], [S('glance-1', 'waiting'), R('glance-1', 'waiting')], [F('exam-1')]]));
  play(killed, [[W('glance-1')], [F('exam-1'), S('glance-1', 'found'), R('glance-1', 'found')]])();
  throws(play(killed, [[W('glance-1')], [F('exam-1'), S('glance-1', 'found'), R('glance-1', 'found')], [R('glance-1', 'found')]]));
});

// Round 2's finding: the writer commits one thing at a time (section 8), and Part 8, section 11 keeps a `next`'s end
// (B8), a waiting step with its wait (B10) and a finding (B18) apart, so neither pair may share one commit, even
// where both are begun at one clock reading. Separate commits at one reading stay lawful.
test('P8-L7: the history refuses a late finding fused with a `next`\'s end, and a wait opened in its finding\'s commit', () => {
  const named = (prefix: string) => {
    const c = cases.find((k) => k.name.startsWith(prefix));
    if (c === undefined) throw new Error(`no case ${prefix}`);
    return c;
  };
  const next = named('a `next` waiting at a search');
  const down120 = named('down 120');
  const killed = named('the finding committed, the engine killed');
  const play = (c: typeof next, commits: DurableRecord[][]) => () => atomicity(c.steps, { ...c.expect, commits });
  // The `next`'s end and the late finding both begin at 135, in two commits: lawful.
  strictEqual(next.expect.ends['next-1']?.clock, next.expect.findings['search-1']?.clock);
  play(next, [[W('next-1')], [S('next-1', 'waiting')], [E('next-1', 'waiting'), R('next-1', 'waiting')], [F('search-1')]])();
  throws(play(next, [[W('next-1')], [S('next-1', 'waiting')], [E('next-1', 'waiting'), R('next-1', 'waiting'), F('search-1')]]), /did not end in a commit before its occasion's late finding/);
  throws(play(next, [[W('next-1')], [S('next-1', 'waiting')], [F('search-1'), E('next-1', 'waiting'), R('next-1', 'waiting')]]), /did not end in a commit before/);
  play(down120, [[W('glance-1')], [S('glance-1', 'waiting'), R('glance-1', 'waiting')], [F('exam-1')], [R('ask-1', 'found')]])();
  throws(play(down120, [[W('glance-1'), F('exam-1')], [S('glance-1', 'waiting'), R('glance-1', 'waiting')], [R('ask-1', 'found')]]), /opened in its occasion's finding commit/);
  throws(play(down120, [[F('exam-1'), W('glance-1')], [S('glance-1', 'waiting'), R('glance-1', 'waiting')], [R('ask-1', 'found')]]), /opened in its occasion's finding commit/);
  throws(play(killed, [[W('glance-1'), F('exam-1'), S('glance-1', 'found'), R('glance-1', 'found')]]), /opened in its occasion's finding commit|without a wait opened before/);
  // Sol's remaining round 2 controls keep their classifications.
  throws(play(next, [[W('next-1')], [S('next-1', 'waiting')], [F('search-1')], [E('next-1', 'waiting'), R('next-1', 'waiting')]]));
  throws(play(next, [[W('next-1')], [S('next-1', 'waiting')], [F('search-1')]]));
  throws(play(down120, [[W('glance-1')], [F('exam-1')], [S('glance-1', 'waiting'), R('glance-1', 'waiting')], [R('ask-1', 'found')]]));
  play(killed, [[W('glance-1')], [F('exam-1'), S('glance-1', 'found'), R('glance-1', 'found')]])();
  throws(play(killed, [[W('glance-1')], [F('exam-1'), S('glance-1', 'found'), R('glance-1', 'found')], [R('glance-1', 'found')]]));
});
