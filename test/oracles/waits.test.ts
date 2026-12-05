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
