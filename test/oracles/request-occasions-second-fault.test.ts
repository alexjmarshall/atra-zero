// R, part 6 (M1.23of): a second fault in the recovery of part 3's preparer occasions, with downtimes of 30 and 120
// seconds and the operational clock stepped back and forward a minute while the engine is down (Part 8, section 13,
// *The boundaries it can see*, *Coverage* and *Downtimes and clock steps*; section 12, G1 after a second fault in
// recovery). Judged by G at each fault and over every down window. Expected histories below are hand-derived from
// Part 8 §§5, 7–9 and 13, not read from R.
// What waits: part 4's outboxes on the timed transport are M1.23og's; a player's stream, releases' projection to a
// reader, and G3/G6 mechanisms beyond the steward's ledger are M2's; the restored world is M1.18of's.
import { describe, it } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import {
  occasionsReference as R, judgeOccasions as G, occasionsFirstFaults, recoveryOccasionsFaults, occasionsFired, occasionsSteppedWhileDown,
  type OccasionFault, type OccasionHistory, type OccasionInput, type OccasionRecord, type OccasionSchedule, type RunId,
} from './request-reference.ts';

const key = (kind: string, name: string) => JSON.stringify([kind, name]);
const pass = key('pass', 'summer'), finding = key('finding', 'well'), answer = key('answer', 'letter');
const id = (k: string, number = 1, life = 1): RunId => ({ key: k, number, life, generation: 1 });
const sub = (at: number, run: RunId, ordinal = 1, verdict: 'accept' | 'refuse' = 'accept'): OccasionInput => ({ do: 'submit', at, run, ordinal, verdict, candidate: 'prepared' });
const has = (r: string[], what: string) => ok(r.some((x) => x.startsWith(what)), `${what} in ${JSON.stringify(r)}`);
const canonOf = (x: unknown) => JSON.stringify(x, Object.keys(x as object).sort());
const isKill = (f: OccasionFault) => !('failed' in f && f.failed);
/** Each commit as its instant, its records (runs as number/life, deadlines after @) and its entries. */
const shape = (h: OccasionHistory) => h.store.map((c) => [c.at, c.records.map((r) => r.kind + ('run' in r && r.kind !== 'admission' ? `:${r.run.number}/${r.run.life}` : '') + ('deadline' in r ? `@${r.deadline}` : '')).join(','), c.entries.map((e) => e.kind).join(',')]);
const sent = (h: OccasionHistory) => h.trace.map((m) => [m.at, m.what, m.what === 'status' ? m.content : m.what === 'reply' ? JSON.parse(m.content).answer : '']);

// The base scenarios: a `next` held on a finding's search, with its wait (it reads operational time) and unrelated
// play; a scripted answer; a refusal and a confirmed death; a pass that fails twice, its notice resent to the steward.
const held: OccasionSchedule = { inputs: [{ do: 'next', key: finding, kind: 'finding', at: 0 }, { do: 'play', at: 10, token: 'held play' }, sub(100, id(finding))], until: 200 };
const scripted: OccasionSchedule = { inputs: [{ do: 'source', key: answer, kind: 'answer', at: 0 }, { do: 'play', at: 30, token: 'p' }], until: 150, scripts: [{ key: answer, number: 1, ordinal: 1, after: 20, candidate: 'letter', verdict: 'accept' }] };
const death: OccasionSchedule = { inputs: [{ do: 'source', key: answer, kind: 'answer', at: 0 }, sub(10, id(answer), 1, 'refuse'), { do: 'died', at: 20, run: id(answer) }, sub(40, id(answer, 2), 1, 'accept')], until: 150 };
const twice: OccasionSchedule = { inputs: [{ do: 'source', key: pass, kind: 'pass', at: 0 }, { do: 'steward-connect', at: 650 }], until: 700 };
const schedules: [string, OccasionSchedule][] = [['held', held], ['scripted', scripted], ['death', death], ['twice', twice]];

/** The second fault fell where it was aimed, and the run until then is the single-fault run's: the same boundaries, in
 * the same order, and the same store at it, plus at most the call it caught. */
function fellAsAimed(name: string, once: OccasionHistory, run: OccasionHistory, g: OccasionFault) {
  strictEqual(occasionsFired(run), 2, `${name}: both fell`);
  const second = run.faults![1]!;
  const b = second.at.b;
  deepStrictEqual(run.boundaries!.slice(0, b), once.boundaries!.slice(0, b), `${name}: the boundaries before the second fault`);
  ok(b >= once.recovery!.from.b && b <= once.recovery!.to.b, `${name}: the second fell within the recovery's boundaries`);
  ok(second.down[0] >= once.faults![0]!.down[1] && second.down[0] <= once.recovery!.to.t, `${name}: the second fell within the recovery`);
  if ('boundary' in g) strictEqual(b, g.boundary, `${name}: killed just after boundary ${g.boundary}`);
  if ('at' in g) deepStrictEqual([second.down[0], run.boundaries!.slice(0, b).every((x) => x.t < g.at)], [g.at, true], `${name}: killed at ${g.at}, before anything at it`);
  if ('call' in g) strictEqual(second.at.calls, g.call, `${name}: the ${g.call}th store call`);
  const k = once.faults![0]!.atFault.length + run.boundaries!.slice(once.recovery!.from.b, b).filter((x) => x.what === 'stored').length;
  deepStrictEqual(second.atFault.slice(0, k), once.store.slice(0, k), `${name}: the store at the second fault`);
  ok(second.atFault.length - k <= 1, `${name}: at most the caught call beyond what was reported`);
}

describe('R, part 6: a second fault in the occasions\' recovery (Part 8, sections 12 and 13)', () => {
  const s = { ...held, until: 400 };
  const f1: OccasionFault = { at: 50, down: 30 }, f2: OccasionFault = { at: 85, down: 120 };

  it('killed at 50 (down 30), then at 85 in its recovery (down 120): each opening interrupts the live run; the overdue wait settles before the restart; the old life\'s candidate is refused as closed', () => {
    const h = R(s, [f1, f2]);
    // Phase 1 at 80 interrupts run 1 of life 1 and starts it again in life 2 (deadline 80+300). Killed at 85, the
    // engine reopens at 205: life 3 interrupts that run; the search's wait (deadline 90) became eligible at 90, before
    // anything at 205, so it settles *waiting* first, the `next` ends, the finding's number 1 starts again in life 3,
    // and only then is the held play written. The life-1 candidate held while down is a closed attempt.
    deepStrictEqual(shape(h), [
      [0, 'opening', ''], [0, 'head', 'head'], [0, 'source,wait@90', 'source'], [0, 'start:1/1@300', ''],
      [80, 'opening,run end:1/1', ''], [80, 'start:1/2@380', ''],
      [205, 'opening,run end:1/2', ''], [205, 'settled', ''], [205, 'next end', 'end'], [205, 'start:1/3@505', ''], [205, '', 'play'],
    ]);
    deepStrictEqual(sent(h).slice(0, 5), [[0, 'run request', ''], [30, 'run request', ''], [80, 'run request', ''], [205, 'status', 'attempt-closed'], [205, 'run request', '']]);
    deepStrictEqual(h.faults!.map((f) => [f.down, f.atFault.length, f.afterPhase1?.length]), [[[50, 80], 4, 5], [[85, 205], 6, 7]]);
    deepStrictEqual([h.recovery!.from.t, h.recovery!.to.t], [50, 205]);
    deepStrictEqual(G(R(s), h, s), []);
  });

  it('has teeth across the second window: lost history, a phase 1 that wrote more, a cut phase 1, a commit or a send while down, the final store', () => {
    const clean = R(s), h = R(s, [f1, f2]);
    const [a, b] = [h.faults![0]!, h.faults![1]!];
    has(G(clean, { ...h, faults: [a, { ...b, atFault: b.atFault.filter((c) => c.n !== 4) }] }, s), 'G1/G3: durable prefix changed at fault 2');
    has(G(clean, { ...h, faults: [a, { ...b, afterPhase1: [...b.afterPhase1!, h.store[7]!] }] }, s), 'G1: opening after fault 2 changed more');
    has(G(clean, { ...h, faults: [{ ...a, afterPhase1: undefined }, { ...b, atFault: [...b.atFault, h.store[7]!] }] }, s), 'G1: fault 2 cut phase 1 after fault 1');
    has(G(clean, { ...h, store: h.store.map((c) => (c.n === 6 ? { ...c, at: 100 } : c)) }, s), 'G1: commit 6 written at 100, while the engine was down');
    has(G(clean, { ...h, trace: [...h.trace, { ...h.trace[0]!, at: 150 }] }, s), 'G2: run request');
    has(G(clean, { ...h, store: h.store.filter((c) => c.n !== 5) }, s), 'G1');
  });

  it('a clock step in the second down window decides the wait at the third opening, and every deadline is read from the clock (M1.23of)', () => {
    const s3: OccasionSchedule = { inputs: [{ do: 'next', key: finding, kind: 'finding', at: 0 }], until: 200 };
    const fs: OccasionFault[] = [{ at: 10, down: 30 }, { at: 50, down: 30 }];
    const two = R(s3, fs);
    const fwd = occasionsSteppedWhileDown(s3, two, 60, 1)!, back = occasionsSteppedWhileDown(s3, two, -60, 1)!;
    strictEqual(fwd.inputs.find((i) => i.do === 'clock')!.at, 51);
    const f = R(fwd, fs), b = R(back, fs);
    // Forward: at the third opening, 80, the clock reads 140, past the wait's 90: it became eligible at 30 by that clock,
    // so it settles before the run starts again, whose deadline is 140 + 300. Back: the clock reads 20 at 80; the run
    // starts again with deadline 20 + 300, and the wait is due when the clock reaches 90, at 150.
    deepStrictEqual(shape(f).slice(6), [[80, 'opening,run end:1/2', ''], [80, 'settled', ''], [80, 'next end', 'end'], [80, 'start:1/3@440', '']]);
    deepStrictEqual(shape(b).slice(6), [[80, 'opening,run end:1/2', ''], [80, 'start:1/3@320', ''], [150, 'settled', ''], [150, 'next end', 'end']]);
    deepStrictEqual([G(R(fwd), f, fwd), G(R(back), b, back)], [[], []]);
    // Teeth: the same histories with a deadline not read from the clock, and judged against the unstepped schedule.
    const at = (h: OccasionHistory, n: number, fn: (r: OccasionRecord) => OccasionRecord): OccasionHistory => ({ ...h, store: h.store.map((c) => (c.n === n ? { ...c, records: c.records.map(fn) } : c)) });
    has(G(R(fwd), at(f, 10, (r) => (r.kind === 'start' ? { ...r, deadline: 380 } : r)), fwd), 'G3: changed cutoff or deadline');
    has(G(R(fwd), at(f, 3, (r) => (r.kind === 'wait' ? { ...r, deadline: 30 } : r)), fwd), `G3: ${finding}'s wait deadline not the clock at its commit plus 90`);
    has(G(R(s3), f, s3), 'G3');
    // Back, settled at 100 instead of 150: before its deadline by the clock.
    const early: OccasionHistory = { ...b, store: b.store.map((c) => (c.records.some((r) => r.kind === 'settled' || r.kind === 'next end') ? { ...c, at: 100 } : c)) };
    has(G(R(back), early, back), `G3: ${finding}'s wait settled waiting at 100, before its deadline`);
  });

  it('the schedule holds a delivery only until its answer is handed over: killed after the reply, never delivered again; killed between its commit and its reply, answered once at reopening (M1.23of)', () => {
    const clean = R(scripted);
    const reply = clean.boundaries!.find((x) => x.what === 'send' && x.t === 20)!;
    const stored = clean.boundaries!.find((x) => x.what === 'stored' && x.t === 20)!;
    const after = R(scripted, { boundary: reply.i, down: 30 });
    deepStrictEqual(sent(after).filter((m) => m[1] === 'reply'), [[20, 'reply', 'accepted']]);
    const between = R(scripted, { boundary: stored.i, down: 30 });
    deepStrictEqual(sent(between).filter((m) => m[1] === 'reply'), [[50, 'reply', 'accepted']]);
    deepStrictEqual([G(clean, after, scripted), G(clean, between, scripted)], [[], []]);
    // Killed just after the run request is handed over, the preparer has it: its script runs, and its candidate meets
    // a closed attempt once the opening has interrupted the run.
    const req = clean.boundaries!.find((x) => x.what === 'send' && x.t === 0)!;
    const r = R(scripted, { boundary: req.i, down: 30 });
    deepStrictEqual(sent(r).slice(0, 3), [[0, 'run request', ''], [30, 'status', 'attempt-closed'], [30, 'run request', '']]);
    deepStrictEqual(G(clean, r, scripted), []);
    // The generator includes these kills.
    const gs = occasionsFirstFaults(scripted);
    for (const b of [reply.i, stored.i, req.i]) ok(gs.some((g) => canonOf(g) === canonOf({ boundary: b, down: 30 })), `boundary ${b}`);
  });

  for (const [name, sc] of schedules) {
    it(`each single fault of ${name}, at every boundary of its clean run, keeps G`, () => {
      const clean = R(sc);
      let runs = 0;
      for (const f of occasionsFirstFaults(sc)) {
        const h = R(sc, f);
        strictEqual(occasionsFired(h), 1, `${JSON.stringify(f)} fell`);
        deepStrictEqual(G(clean, h, sc), [], JSON.stringify(f));
        runs += 1;
      }
      ok(runs > 40, `${runs} runs`);
    });

    it(`after each single fault of ${name}, every boundary of its recovery faulted once keeps G, G1 at each fault`, () => {
      const clean = R(sc);
      let runs = 0;
      for (const f of occasionsFirstFaults(sc)) {
        const once = R(sc, f);
        ok(once.recovery, `${JSON.stringify(f)}: a recovery`);
        for (const g of recoveryOccasionsFaults(sc, f)) {
          const run = R(sc, [f, g]);
          const label = `${name} ${JSON.stringify(f)} then ${JSON.stringify(g)}`;
          fellAsAimed(label, once, run, g);
          deepStrictEqual(G(clean, run, sc), [], label);
          runs += 1;
        }
      }
      ok(runs > 1000, `${runs} runs`);
    });

    it(`each engine fault of ${name}, with the clock stepped back and forward a minute while down, keeps G, and so does every second fault in its recovery`, () => {
      let runs = 0;
      for (const f of occasionsFirstFaults(sc)) {
        if (!isKill(f)) continue; // a write failure never goes down: no step falls while it is
        const once = R(sc, f);
        for (const by of [-60, 60]) {
          const st = occasionsSteppedWhileDown(sc, once, by);
          if (!st) continue;
          const clean = R(st), one = R(st, f);
          deepStrictEqual(one.faults!.map((x) => x.down), once.faults!.map((x) => x.down), `${JSON.stringify(f)} ${by}: the same window`);
          deepStrictEqual(G(clean, one, st), [], `${JSON.stringify(f)} ${by}`);
          runs += 1;
          for (const g of recoveryOccasionsFaults(st, f)) {
            const run = R(st, [f, g]);
            const label = `${name} stepped ${by} ${JSON.stringify(f)} then ${JSON.stringify(g)}`;
            fellAsAimed(label, one, run, g);
            deepStrictEqual(G(clean, run, st), [], label);
            runs += 1;
          }
        }
      }
      ok(runs > 1000, `${runs} runs`);
    });

    it(`every second engine fault of ${name}'s recoveries, with the clock stepped back and forward a minute while that fault is down, keeps G`, () => {
      let runs = 0;
      for (const f of occasionsFirstFaults(sc)) {
        for (const g of recoveryOccasionsFaults(sc, f)) {
          if (!isKill(g)) continue;
          const two = R(sc, [f, g]);
          for (const by of [-60, 60]) {
            const st = occasionsSteppedWhileDown(sc, two, by, 1);
            if (!st) continue;
            const run = R(st, [f, g]);
            const label = `${name} ${JSON.stringify(f)} then ${JSON.stringify(g)} stepped ${by}`;
            deepStrictEqual(run.faults!.map((x) => x.down), two.faults!.map((x) => x.down), `${label}: the same windows`);
            deepStrictEqual(G(R(st), run, st), [], label);
            runs += 1;
          }
        }
      }
      ok(runs > 500, `${runs} runs`);
    });
  }
});
