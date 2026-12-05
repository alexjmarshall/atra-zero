// R, part 5 (M1.23oe): a second fault in the recovery of part 2's waits, with downtimes of 30 and 120 seconds and the
// operational clock stepped back and forward a minute while the engine is down (Part 8, section 13, *Coverage* and
// *Downtimes and clock steps*; section 12, G1 after a second fault in recovery). Judged by G over every down window.
// What waits: the occasions reference's second fault is M1.23of's; part 4's outboxes on this timed transport are
// M1.23og's; streams, releases and a reader's projection are M2's; the restored world is M1.18of's.
import { describe, it } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import {
  judgeWaits, recoveryWaitsFaults, renderW, steppedWhileDown, waitsFirstFaults, waitsFired, waitsReference,
  type TimedFault, type TimedInput, type TimedSchedule, type WRecord, type WRun,
} from './request-reference.ts';

const ask = (at: number, token: string, occasion = 'well', sender = 'narrator'): TimedInput => ({ at, do: 'ask', token, sender, occasion });
const find = (at: number, token: string, occasion = 'well', latency?: number): TimedInput => ({ at, do: 'find', token, occasion, ...(latency ? { latency } : {}) });
const say = (at: number, token: string, latency?: number): TimedInput => ({ at, do: 'say', token, sender: 'barbara', ...(latency ? { latency } : {}) });
const sc = (name: string, inputs: TimedInput[], until = 300): TimedSchedule => ({ name, inputs, until });
const canonOf = (x: unknown) => JSON.stringify(x, Object.keys(x as object).sort());
const has = (r: string[], what: string) => ok(r.some((x) => x.startsWith(what)), `${what} in ${JSON.stringify(r)}`);

const glance = sc('glance', [ask(0, 'g1'), ask(30, 'g2'), { at: 40, do: 'status', sender: 'narrator', token: 'g1' }, find(60, 'sub-1'), say(70, 'b1'), ask(100, 'g3')]);
const late = sc('late', [ask(0, 'g1'), say(5, 'b1'), find(95, 'sub-1'), ask(130, 'g2')]);
const next = sc('next', [{ at: 0, do: 'next', token: 'n1', sender: 'narrator', occasion: 'road' }, say(10, 'b1'), find(50, 'sub-1', 'road'), say(60, 'b2')]);
const slow = sc('slow', [ask(0, 'g1'), find(85, 'sub-1', 'well', 6), say(87, 'b1')]);
const schedules = [glance, late, next, slow];

/** The first faults: every store boundary of the clean run, and the engine killed before anything at each instant where
 * it has a boundary and just after each of its observed boundaries (M1.23oe-r0-F1). */
const firsts = (s: TimedSchedule): TimedFault[] => waitsFirstFaults(s);
const fellAt = (r: WRun, i: number) => r.faults?.[i];
const isKill = (f: TimedFault) => f.kind !== 'write failed';

/** The second fault fell where it was aimed, and the run until then is the single-fault run's: the same boundaries, in
 * the same order, and the same store at it (M1.23oe-r0-F1). */
function fellAsAimed(name: string, once: WRun, run: WRun, g: TimedFault) {
  strictEqual(waitsFired(run), 2, `${name}: both fell`);
  const second = fellAt(run, 1)!;
  const b = second.at!.b!;
  deepStrictEqual(run.boundaries!.slice(0, b), once.boundaries!.slice(0, b), `${name}: the boundaries before the second fault`);
  ok(b >= once.recovery!.from.b! && b <= once.recovery!.to.b! && (!("boundary" in g) || b > once.recovery!.from.b!), `${name}: the second fell within the recovery's boundaries`);
  ok(second.down[0] >= once.faults![0]!.down[1] && second.down[0] <= once.recovery!.to.t, `${name}: the second fell within the recovery`);
  if ('boundary' in g) strictEqual(b, g.boundary, `${name}: killed just after boundary ${g.boundary}`);
  if ('at' in g) deepStrictEqual([second.down[0], run.boundaries!.filter((x) => x.i <= b).every((x) => x.t < g.at)], [g.at, true], `${name}: killed at ${g.at}, before anything at it`);
  if ('commit' in g) strictEqual(second.at!.calls, g.commit, `${name}: the ${g.commit}th store call`);
  // The store at the second fault is the single run's store at the first fault and as its recovery's boundaries had
  // reported it since, plus at most the call
  // the fault caught in the store (present, or reported and killed before anything followed).
  const k = once.faults![0]!.atFault.length + run.boundaries!.slice(once.recovery!.from.b!, b).filter((x) => x.what === 'stored').length;
  deepStrictEqual(second.atFault.slice(0, k), once.store.slice(0, k), `${name}: the store at the second fault`);
  ok(second.atFault.length - k <= 1, `${name}: at most the caught call beyond what was reported`);
}

describe('R, part 5: a second fault in the waits\' recovery (Part 8, sections 12 and 13)', () => {
  const two = sc('two downs', [ask(0, 'g1'), find(100, 'sub-1'), ask(140, 'g2')]);
  const f1: TimedFault = { at: 10, kind: 'killed at', down: 30 };
  const f2: TimedFault = { at: 50, kind: 'killed at', down: 120 };

  it('killed at 10 (down 30), then at 50 in its recovery (down 120): the wait, due while down, settles *waiting* at the third opening, before the finding held for it', () => {
    const run = waitsReference(two, [f1, f2]);
    deepStrictEqual(run.faults!.map((f) => [f.down, f.atFault.length, f.afterPhase1?.length]), [[[10, 40], 2, 3], [[50, 170], 3, 4]]);
    deepStrictEqual(run.recovery, { from: { calls: 2, t: 10, b: 3 }, to: { calls: 7, t: 170, b: 16 } });
    const kinds = run.store.map((c) => `${c.at} ${c.records.map((r) => ('token' in r ? `${r.kind} ${r.token}` : `${r.kind} ${(r as { life: number }).life}`)).join(', ')}`);
    deepStrictEqual(kinds, ['0 opening 1', '0 admission g1, wait g1', '40 opening 2', '170 opening 3', '170 settled g1, receipt g1', '170 admission sub-1, receipt sub-1', '170 admission g2, receipt g2']);
    deepStrictEqual(run.trace.map((t) => [t.at, t.token, JSON.parse(t.content).answer]), [[170, 'g1', 'waiting'], [170, 'sub-1', 'wrote'], [170, 'g2', 'replayed']]);
    deepStrictEqual(judgeWaits(waitsReference(two), run, two), []);
  });

  it('a kill scheduled while the engine is already down never falls', () => {
    const run = waitsReference(two, [f1, { at: 20, kind: 'killed at', down: 30 }]);
    strictEqual(waitsFired(run), 1);
    deepStrictEqual(recoveryWaitsFaults(two, f1).filter((g) => 'at' in g && g.at <= 40), []);
  });

  it('has teeth across the second window: lost history, a cut phase 1 that wrote more, an answer while down, a timer before its finding', () => {
    const clean = waitsReference(two);
    const run = waitsReference(two, [f1, f2]);
    const [a, b] = [run.faults![0]!, run.faults![1]!];
    // The second fault's store lost the first life's wait.
    has(judgeWaits(clean, { ...run, faults: [a, { ...b, atFault: b.atFault.filter((c) => c.n !== 2) }] }, two), 'G1: fault 2 found durable history lost or changed');
    // Phase 1 after the second fault wrote more than its opening.
    has(judgeWaits(clean, { ...run, faults: [a, { ...b, afterPhase1: [...b.afterPhase1!, run.store[4]!] }] }, two), 'G1: phase 1 after fault 2 wrote more');
    // A first phase 1 cut short by the second fault, yet more than its opening at it.
    has(judgeWaits(clean, { ...run, faults: [{ atFault: a.atFault, down: a.down }, { ...b, atFault: [...b.atFault, run.store[4]!] }] }, two), 'G1: fault 2 cut phase 1 after fault 1');
    // The final store lost what the last phase 1 kept.
    has(judgeWaits(clean, { ...run, store: run.store.filter((c) => c.n !== 3) }, two), 'G1: the final store lost or changed durable history');
    // g1's reply sent at 100, inside the second window (after its receipt's commit is moved there too, so only the
    // window catches it).
    const moved: WRun = { ...run, store: run.store.map((c) => (c.records.some((r) => r.kind === 'receipt' && r.token === 'g1') ? { ...c, at: 100 } : c)), trace: run.trace.map((t) => (t.token === 'g1' ? { ...t, at: 100 } : t)) };
    has(judgeWaits(clean, moved, two), 'G2: g1 answered at 100, while the engine was down');
    // The finding taken at the third opening before the timer that became eligible with it (the timer first, by rank).
    const i = run.store.findIndex((c) => c.records.some((r) => r.kind === 'settled'));
    const swapped: WRun = { ...run, store: [...run.store.slice(0, i), { ...run.store[i + 1]!, n: run.store[i]!.n, records: [...run.store[i + 1]!.records, { kind: 'settled', token: 'g1', how: 'found' }, { kind: 'receipt', token: 'g1', answer: 'found', batches: [1], refers: [2], reply: 'found' }], entries: run.store[i + 1]!.entries.map((e) => ({ ...e, seq: 2 })) }, ...run.store.slice(i + 2)] };
    has(judgeWaits(clean, swapped, two), 'G5: g1\'s finding, eligible at 170, taken at 170 before its timer, eligible at 170');
  });

  it('a kill between two replies sent at one instant, at the reopening: the reply already sent stays sent, the other request reconciles from its receipt (M1.23oe-r0-F1)', () => {
    // g1 and g2 wait on the well; the finding arrives while the engine is down and is taken at the reopening, settling
    // both in one commit, whose replies leave one by one.
    const both = sc('both at reopening', [ask(0, 'g1'), ask(5, 'g2'), find(20, 'sub-1')]);
    const f: TimedFault = { at: 10, kind: 'killed at', down: 30 };
    const once = waitsReference(both, f);
    const sends = once.boundaries!.filter((x) => x.what === 'send' && x.t === 40);
    deepStrictEqual(sends.map((x) => x.token), ['sub-1', 'g1', 'g2']);
    const g: TimedFault = { boundary: sends[1]!.i, kind: 'killed after', down: 30 };
    ok(recoveryWaitsFaults(both, f).some((x) => canonOf(x) === canonOf(g)), 'the generator kills between the two replies');
    const run = waitsReference(both, [f, g]);
    fellAsAimed('between the replies', once, run, g);
    deepStrictEqual(run.trace.map((x) => [x.at, x.token, x.delivered]), [[40, 'sub-1', true], [40, 'g1', true], [70, 'g2', true]]);
    strictEqual(run.store.filter((c) => c.records.some((r) => r.kind === 'settled')).length, 1, 'settled once, before the second fault');
    deepStrictEqual(judgeWaits(waitsReference(both), run, both), []);
    // And between the first reply and the second, after the last, and at the opening's report itself.
    for (const x of [sends[0]!, sends[2]!, once.boundaries!.find((y) => y.what === 'stored' && y.t === 40)!]) {
      const h: TimedFault = { boundary: x.i, kind: 'killed after', down: 120 };
      const r = waitsReference(both, [f, h]);
      fellAsAimed(`after boundary ${x.i}`, once, r, h);
      deepStrictEqual(judgeWaits(waitsReference(both), r, both), [], `after boundary ${x.i}`);
    }
  });

  it('a status question\'s arrival and a slow call\'s begin and report are boundaries of their own (M1.23oe-r0-F1)', () => {
    const s = sc('status and slow', [ask(0, 'g1'), { at: 45, do: 'status', sender: 'narrator', token: 'g1' }, find(50, 'sub-1', 'well', 6)]);
    const f: TimedFault = { at: 10, kind: 'killed at', down: 30 };
    const once = waitsReference(s, f);
    const kinds = once.boundaries!.filter((x) => x.t >= 45 && x.t <= 56).map((x) => `${x.t} ${x.what}${x.token ? ` ${x.token}` : ''}${x.pending ? ' pending' : ''}`);
    deepStrictEqual(kinds, ['45 arrival g1', '50 arrival sub-1', '50 begun pending', '56 stored', '56 send sub-1', '56 send g1', '56 send g1']);
    const gs = recoveryWaitsFaults(s, f);
    const status = once.boundaries!.find((x) => x.what === 'arrival' && x.t === 45)!;
    ok(gs.some((x) => 'boundary' in x && x.boundary === status.i), 'killed just after the status question arrives');
    const begun = once.boundaries!.find((x) => x.what === 'begun')!;
    ok(gs.some((x) => 'boundary' in x && x.boundary === begun.i && x.present === true) && gs.some((x) => 'boundary' in x && x.boundary === begun.i && x.present === false), 'killed after the slow call is begun, present and absent');
    // A kill at the slow call's report falls when it completes, at 56, not when it is begun at 50.
    const k = gs.find((x): x is Extract<TimedFault, { commit: number }> => 'commit' in x && x.kind === 'killed' && x.moment === 'reported' && once.store[x.commit - 1]?.entries.some((e) => e.kind === 'found') === true)!;
    const run = waitsReference(s, [f, k]);
    deepStrictEqual([run.faults![1]!.down[0], run.faults![1]!.atFault.at(-1)!.at], [56, 56]);
    for (const g of gs) deepStrictEqual(judgeWaits(waitsReference(s), waitsReference(s, [f, g]), s), [], JSON.stringify(g));
  });

  it('a clock step in the second down window decides the race at the third opening (M1.23oe-r0-F2)', () => {
    // g1's deadline is 90; the finding comes at 100. Down [10, 40], then [50, 80].
    const s = sc('step in the second', [ask(0, 'g1'), find(100, 'sub-1')]);
    const fs: TimedFault[] = [{ at: 10, kind: 'killed at', down: 30 }, { at: 50, kind: 'killed at', down: 30 }];
    const two = waitsReference(s, fs);
    const answerOf = (r: WRun) => [r.trace.find((x) => x.token === 'g1')!.at, JSON.parse(r.trace.find((x) => x.token === 'g1')!.content).answer];
    deepStrictEqual(answerOf(two), [90, 'waiting']);
    const fwd = steppedWhileDown(s, two, 60, 1)!, back = steppedWhileDown(s, two, -60, 1)!;
    deepStrictEqual(fwd.inputs.find((i) => i.do === 'clock')!.at, 51);
    // Forward: due at the third opening, 80; back: the clock reads 20 at 80 and reaches 90 at 150, after the finding.
    const f = waitsReference(fwd, fs), b = waitsReference(back, fs);
    deepStrictEqual([answerOf(f), answerOf(b)], [[80, 'waiting'], [100, 'found']]);
    deepStrictEqual(f.boundaries!.filter((x) => x.what === 'deadline').map((x) => x.t), [80]);
    deepStrictEqual([judgeWaits(waitsReference(fwd), f, fwd), judgeWaits(waitsReference(back), b, back)], [[], []]);
    // Teeth: the backward run's g1 settled *waiting* at 100, the finding's instant, before its deadline by that clock.
    const i = b.store.findIndex((c) => c.records.some((r) => r.kind === 'settled'));
    const early: WRun = { ...b, store: b.store.map((c, j) => (j === i ? { ...c, records: c.records.map((r) => (r.kind === 'settled' ? { ...r, how: 'waiting' as const } : r)) } : c)) };
    has(judgeWaits(waitsReference(back), early, back), 'waits: g1 settled waiting at 100, before its deadline 90');
  });

  it('G1 wants one opening record of a new life after each fault, a cut phase 1\'s included (M1.23oe-r0-F3)', () => {
    const clean = waitsReference(two);
    const run = waitsReference(two, [f1, f2]);
    const [a, b] = [run.faults![0]!, run.faults![1]!];
    const third = b.afterPhase1!.at(-1)!;
    const swap = (c: typeof third): WRun => ({ ...run, faults: [a, { ...b, afterPhase1: [...b.afterPhase1!.slice(0, -1), c] }], store: run.store.map((x) => (x.n === c.n ? c : x)) });
    has(judgeWaits(clean, swap({ ...third, records: [{ kind: 'opening', life: 3 }, { kind: 'opening', life: 3 }] }), two), 'G1: phase 1 after fault 2 wrote more');
    has(judgeWaits(clean, swap({ ...third, records: [{ kind: 'opening', life: 2 }] }), two), 'G1: phase 1 after fault 2 wrote more');
    deepStrictEqual(judgeWaits(clean, swap(third), two), []);
    // The second fault cuts the first reopening's phase 1, its opening durable: it must still be one opening of a new life.
    const cut: TimedFault = { commit: 3, kind: 'killed', moment: 'in the store', present: true, down: 30 };
    const c = waitsReference(two, [f1, cut]);
    deepStrictEqual([c.faults![0]!.afterPhase1, c.faults![1]!.atFault.at(-1)!.records], [undefined, [{ kind: 'opening', life: 2 }]]);
    deepStrictEqual(judgeWaits(clean, c, two), []);
    const old = { ...c.faults![1]!.atFault.at(-1)!, records: [{ kind: 'opening', life: 1 }] as WRecord[] };
    const reused: WRun = { ...c, faults: [c.faults![0]!, { ...c.faults![1]!, atFault: [...c.faults![1]!.atFault.slice(0, -1), old], afterPhase1: [...c.faults![1]!.afterPhase1!.slice(0, c.faults![1]!.atFault.length - 1), old, ...c.faults![1]!.afterPhase1!.slice(c.faults![1]!.atFault.length)] }], store: c.store.map((x) => (x.n === old.n ? old : x)) };
    has(judgeWaits(clean, reused, two), 'G1: fault 2 cut phase 1 after fault 1');
  });

  it('G7 compares what no race decides field by field, and a raced receipt against its own outcome (M1.23oe-r0-F4)', () => {
    const run = waitsReference(two, [f1, f2]);
    const clean = waitsReference(two);
    // g2's late ask is replayed from the finding after the second opening: unchanged, it passes (the first test).
    // Changed to cite a finding that does not exist, with its reply rendered from the changed receipt, it is refused.
    const bad = (r: WRecord): WRecord => (r.kind === 'receipt' && r.token === 'g2' ? { ...r, refers: [999] } : r);
    const store = run.store.map((c) => ({ ...c, records: c.records.map(bad) }));
    const g2 = store.flatMap((c) => c.records).find((r) => r.kind === 'receipt' && r.token === 'g2')!;
    const trace = run.trace.map((x) => (x.token === 'g2' ? { ...x, content: renderW(g2 as Parameters<typeof renderW>[0]) } : x));
    const breaches = judgeWaits(clean, { ...run, store, trace }, two);
    has(breaches, "G7: g2's receipt names an entry that does not exist");
    has(breaches, "G7: g2's replayed receipt doesn't name its occasion's finding");
    // A message no race touches, after both windows: its receipt changed (and its reply with it) is refused.
    const after = sc('two downs and after', [...two.inputs, say(200, 'b2')]);
    const r2 = waitsReference(after, [f1, f2]);
    deepStrictEqual(judgeWaits(waitsReference(after), r2, after), []);
    const heard = (r: WRecord): WRecord => (r.kind === 'receipt' && r.token === 'b2' ? { ...r, reply: 'heard' } : r);
    const s2 = r2.store.map((c) => ({ ...c, records: c.records.map(heard) }));
    const b2 = s2.flatMap((c) => c.records).find((r) => r.kind === 'receipt' && r.token === 'b2')!;
    const t2 = r2.trace.map((x) => (x.token === 'b2' ? { ...x, content: renderW(b2 as Parameters<typeof renderW>[0]) } : x));
    has(judgeWaits(waitsReference(after), { ...r2, store: s2, trace: t2 }, after), "G7: b2's records differ from the clean run, with no race to permit it");
  });

  it('the transport holds an input only until it is handed over: a second kill after a held status question arrives, or after its answer, never replays it (M1.23oe-r1-F1)', () => {
    const arrivals = (r: WRun) => r.boundaries!.filter((x) => x.what === 'arrival').map((x) => `${x.t} ${x.token}`);
    const sent = (r: WRun) => r.trace.map((x) => `${x.at} ${x.what} ${x.token} ${x.what === 'status' ? x.content.split(' ')[0] : JSON.parse(x.content).reply}`);
    // Sol's counterexample: one status question, about a token nobody sent, held while the engine is down.
    const lone = sc('status buffered', [{ at: 20, do: 'status', sender: 'narrator', token: 'missing' }], 100);
    const f: TimedFault = { at: 10, kind: 'killed at', down: 30 };
    const once = waitsReference(lone, f);
    deepStrictEqual([arrivals(once), sent(once)], [['40 missing'], ['40 status missing unknown']]);
    const answered = once.boundaries!.find((x) => x.what === 'send')!;
    const g: TimedFault = { boundary: answered.i, kind: 'killed after', down: 30 };
    ok(recoveryWaitsFaults(lone, f).some((x) => canonOf(x) === canonOf(g)), 'the generator kills just after the answer');
    const run = waitsReference(lone, [f, g]);
    fellAsAimed('after the status answer', once, run, g);
    deepStrictEqual([arrivals(run), sent(run), run.faults!.map((x) => x.down)], [['40 missing'], ['40 status missing unknown'], [[10, 40], [40, 70]]]);
    deepStrictEqual(run.store.flatMap((c) => c.records).filter((r) => r.kind === 'opening').map((r) => (r as { life: number }).life), [1, 2, 3], 'the third opening, at 70, is administrative alone');
    // Two held inputs: b0's sender asks after b0, already answered, and then says b1. Killed after the question arrives,
    // it is never answered and never asked again; killed after its answer, it was answered once. Either way b1, still
    // owed, arrives at the next reopening, once.
    const two = sc('status and a message held', [say(0, 'b0'), { at: 20, do: 'status', sender: 'barbara', token: 'b0' }, say(25, 'b1')], 100);
    const o2 = waitsReference(two, f);
    deepStrictEqual([arrivals(o2), sent(o2)], [['0 b0', '40 b0', '40 b1'], ['0 reply b0 said', '40 status b0 answered', '40 reply b1 said']]);
    const q = o2.boundaries!.find((x) => x.what === 'arrival' && x.token === 'b0' && x.t === 40)!;
    const a = o2.boundaries!.find((x) => x.what === 'send' && x.token === 'b0' && x.t === 40)!;
    const cases: [string, number, string[], string[]][] = [
      ['after the question arrives', q.i, ['0 b0', '40 b0', '70 b1'], ['0 reply b0 said', '70 reply b1 said']],
      ['after its answer', a.i, ['0 b0', '40 b0', '70 b1'], ['0 reply b0 said', '40 status b0 answered', '70 reply b1 said']],
    ];
    for (const [name, b, arr, out] of cases) {
      const h: TimedFault = { boundary: b, kind: 'killed after', down: 30 };
      ok(recoveryWaitsFaults(two, f).some((x) => canonOf(x) === canonOf(h)), `the generator kills ${name}`);
      const r = waitsReference(two, [f, h]);
      fellAsAimed(name, o2, r, h);
      deepStrictEqual([arrivals(r), sent(r)], [arr, out], name);
      deepStrictEqual(judgeWaits(waitsReference(two), r, two), [], name);
    }
    // A held request handed over and unanswered at the kill comes again only as its party's resend, once.
    const h: TimedFault = { boundary: o2.boundaries!.find((x) => x.what === 'arrival' && x.token === 'b1')!.i, kind: 'killed after', down: 30 };
    const r = waitsReference(two, [f, h]);
    fellAsAimed('after b1 arrives', o2, r, h);
    deepStrictEqual([arrivals(r), sent(r)], [['0 b0', '40 b0', '40 b1', '70 b1'], ['0 reply b0 said', '40 status b0 answered', '70 reply b1 said']]);
    deepStrictEqual(judgeWaits(waitsReference(two), r, two), []);
  });

  it('G7 derives a raced token\'s fields from the history: a reply that disagrees with its settlement, a `next`\'s end reply, a deadline not read from the clock (M1.23oe-r1-F2)', () => {
    const clean = waitsReference(two);
    const run = waitsReference(two, [f1, f2]);
    const rerender = (r: WRun, tok: string, change: (x: Extract<WRecord, { kind: 'receipt' }>) => Extract<WRecord, { kind: 'receipt' }>): WRun => {
      const store = r.store.map((c) => ({ ...c, records: c.records.map((x) => (x.kind === 'receipt' && x.token === tok ? change(x) : x)) }));
      const rc = store.flatMap((c) => c.records).find((x) => x.kind === 'receipt' && x.token === tok) as Extract<WRecord, { kind: 'receipt' }>;
      return { ...r, store, trace: r.trace.map((x) => (x.token === tok && x.what === 'reply' ? { ...x, content: renderW(rc) } : x)) };
    };
    // Sol's counterexample: g1 settled *waiting* at the third opening; its receipt's reply changed to *found* and its
    // delivered reply rendered from that receipt. Receipt and reply agree with each other, not with the settlement.
    const g1 = run.store.flatMap((c) => c.records).find((x) => x.kind === 'receipt' && x.token === 'g1') as Extract<WRecord, { kind: 'receipt' }>;
    deepStrictEqual([g1.answer, g1.reply], ['waiting', 'waiting']);
    has(judgeWaits(clean, rerender(run, 'g1', (x) => ({ ...x, reply: 'found' })), two), "G7: g1's glance receipt or its reply doesn't say the way its wait was settled");
    // A raced `next`: its wait, open across both faults, ends *waiting* at the third opening; its end reply changed to
    // *ended found*, with its delivered reply to match, is refused, though its refers and batches are untouched.
    const road = sc('next across two downs', [{ at: 0, do: 'next', token: 'n1', sender: 'narrator', occasion: 'road' }, find(100, 'sub-1', 'road')]);
    const nr = waitsReference(road, [f1, f2]);
    deepStrictEqual(judgeWaits(waitsReference(road), nr, road), []);
    const n1 = nr.store.flatMap((c) => c.records).find((x) => x.kind === 'receipt' && x.token === 'n1') as Extract<WRecord, { kind: 'receipt' }>;
    deepStrictEqual([n1.answer, n1.reply], ['wrote', 'ended waiting']);
    has(judgeWaits(waitsReference(road), rerender(nr, 'n1', (x) => ({ ...x, reply: 'ended found' })), road), "G7: n1's receipt or its reply doesn't say the way its wait ended");
    has(judgeWaits(waitsReference(road), rerender(nr, 'n1', (x) => ({ ...x, answer: 'found' })), road), "G7: n1's receipt or its reply doesn't say the way its wait ended");
    // A wait opened after the second fault: g3 asks the spring while the engine is down, so its wait opens at the third
    // opening, 170, deadline 260, and its timer settles it *waiting* at 260. Its deadline corrupted to 200, with its
    // timer's commit and reply moved to 200 to match, agrees with itself and with the waits' rules, not with the clock.
    const spring = sc('a wait opened after two downs', [...two.inputs, ask(100, 'g3', 'spring')]);
    const sr = waitsReference(spring, [f1, f2]);
    deepStrictEqual(judgeWaits(waitsReference(spring), sr, spring), []);
    const w3 = sr.store.find((c) => c.records.some((x) => x.kind === 'wait' && x.token === 'g3'))!;
    const s3 = sr.store.find((c) => c.records.some((x) => x.kind === 'settled' && x.token === 'g3'))!;
    deepStrictEqual([w3.at, (w3.records.find((x) => x.kind === 'wait') as { deadline: number }).deadline, s3.at], [170, 260, 260]);
    const early: WRun = {
      ...sr,
      store: sr.store.map((c) => (c === s3 ? { ...c, at: 200 } : c === w3 ? { ...c, records: c.records.map((x) => (x.kind === 'wait' && x.token === 'g3' ? { ...x, deadline: 200 } : x)) } : c)),
      trace: sr.trace.map((x) => (x.token === 'g3' ? { ...x, at: 200 } : x)),
    };
    deepStrictEqual(judgeWaits(waitsReference(spring), early, spring), ["G7: g3's deadline 200 is not the clock at its commit, 170, plus 90"]);
  });

  for (const s of schedules) {
    it(`after each single fault of ${s.name}, every boundary of its recovery faulted once keeps G, G1 at each fault`, () => {
      const clean = waitsReference(s);
      let runs = 0, twice = 0;
      for (const f of firsts(s)) {
        const once = waitsReference(s, f);
        strictEqual(waitsFired(once), 1, `${JSON.stringify(f)} fell`);
        ok(once.recovery, `${JSON.stringify(f)}: a recovery`);
        for (const g of recoveryWaitsFaults(s, f)) {
          const run = waitsReference(s, [f, g]);
          const name = `${s.name} ${JSON.stringify(f)} then ${JSON.stringify(g)}`;
          fellAsAimed(name, once, run, g);
          deepStrictEqual(judgeWaits(clean, run, s), [], name);
          runs += 1;
          if (run.faults!.length === 2) twice += 1;
        }
      }
      ok(runs > 200, `${runs} runs`);
      strictEqual(twice, runs);
    });

    it(`each engine fault of ${s.name}, with the clock stepped back and forward a minute while down, keeps G, and so does every second fault in its recovery, killed with 30 and 120 seconds' downtime`, () => {
      let runs = 0;
      for (const f of firsts(s)) {
        if (!isKill(f)) continue; // a write failure never goes down: no step falls while it is
        const once = waitsReference(s, f);
        for (const by of [-60, 60]) {
          const st = steppedWhileDown(s, once, by);
          if (!st) continue;
          const [a, b] = once.faults![0]!.down;
          ok(st.inputs.some((i) => i.do === 'clock' && i.at > a && i.at < b), `${st.name}: the step falls in the first down window [${a}, ${b}]`);
          const clean = waitsReference(st);
          const one = waitsReference(st, f);
          deepStrictEqual(judgeWaits(clean, one, st), [], `${st.name} ${JSON.stringify(f)}`);
          runs += 1;
          // Its recovery's own boundaries, each once, with both downtimes (M1.23oe-r0-F2).
          for (const g of recoveryWaitsFaults(st, f)) {
            const run = waitsReference(st, [f, g]);
            const name: string = `${st.name} ${JSON.stringify(f)} then ${JSON.stringify(g)}`;
            fellAsAimed(name, one, run, g);
            deepStrictEqual(judgeWaits(clean, run, st), [], name);
            runs += 1;
          }
        }
      }
      ok(runs > 100, `${runs} runs`);
    });

    it(`every second engine fault of ${s.name}'s recoveries, with the clock stepped back and forward a minute while that fault is down, keeps G`, () => {
      let runs = 0;
      for (const f of firsts(s)) {
        for (const g of recoveryWaitsFaults(s, f)) {
          if (!isKill(g)) continue;
          const two = waitsReference(s, [f, g]);
          for (const by of [-60, 60]) {
            const st = steppedWhileDown(s, two, by, 1);
            if (!st) continue;
            const run = waitsReference(st, [f, g]);
            const name: string = `${st.name} ${JSON.stringify(f)} then ${JSON.stringify(g)}`;
            // The step changes nothing before it: both faults fall as without it, and the step falls in the second window.
            deepStrictEqual(run.faults!.map((x) => x.down), two.faults!.map((x) => x.down), `${name}: the same down windows`);
            const [a, b] = two.faults![1]!.down;
            ok(st.inputs.some((i) => i.do === 'clock' && i.at > a && i.at < b), `${name}: the step falls in the second down window [${a}, ${b}]`);
            deepStrictEqual(judgeWaits(waitsReference(st), run, st), [], name);
            runs += 1;
          }
        }
      }
      ok(runs > 100, `${runs} runs`);
    });
  }
});
