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

    it(`each engine fault of ${s.name}, with the clock stepped back and forward a minute while down, keeps G, and so does a second fault in its recovery`, () => {
      let runs = 0;
      for (const f of firsts(s)) {
        if (f.kind === 'write failed') continue; // the engine is never down: no step falls while it is
        const once = waitsReference(s, f);
        for (const by of [-60, 60]) {
          const st = steppedWhileDown(s, once, by);
          if (!st) continue;
          const clean = waitsReference(st);
          const one = waitsReference(st, f);
          deepStrictEqual(judgeWaits(clean, one, st), [], `${st.name} ${JSON.stringify(f)}`);
          runs += 1;
          // Its recovery's own boundaries, each once, with its downtimes.
          for (const g of recoveryWaitsFaults(st, f, [30])) {
            const run = waitsReference(st, [f, g]);
            strictEqual(waitsFired(run), 2);
            deepStrictEqual(judgeWaits(clean, run, st), [], `${st.name} ${JSON.stringify(f)} then ${JSON.stringify(g)}`);
            runs += 1;
          }
        }
      }
      ok(runs > 100, `${runs} runs`);
    });
  }
});
