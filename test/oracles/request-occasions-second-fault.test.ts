// R, part 6 (M1.23of): a second fault in the recovery of part 3's preparer occasions, with downtimes of 0, 30 and 120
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
    // Forward: at the third opening, 80, the clock reads 140, past the wait's 90: the clock reached it at 51, when the
    // step fell, while the engine was down, so it settles before the run starts again, whose deadline is 140 + 300. Back: the clock reads 20 at 80; the run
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

  it('kills with zero downtime are generated at every kind of boundary, first and second, and fall: the engine reopens at once with its memory lost, unlike a write failure, which answers its delivery engine-fault (M1.23of-r0-F1)', () => {
    const clean = R(scripted);
    const gs = occasionsFirstFaults(scripted);
    const stored = clean.boundaries!.find((x) => x.what === 'stored' && x.t === 20)!;
    const send = clean.boundaries!.find((x) => x.what === 'send' && x.t === 20)!;
    const arrival = clean.boundaries!.find((x) => x.what === 'arrival')!;
    for (const g of [{ boundary: stored.i, down: 0 }, { boundary: send.i, down: 0 }, { boundary: arrival.i, down: 0 }, { at: 20, down: 0 }, { call: 2, present: true, down: 0 }, { call: 2, present: false, down: 0 }])
      ok(gs.some((x) => canonOf(x) === canonOf(g)), `generated: ${JSON.stringify(g)}`);
    const call = clean.store.findIndex((c) => c.at === 20 && c.records.some((r) => r.kind === 'receipt')) + 1;
    const killed = R(scripted, { call, present: false, down: 0 }), failed = R(scripted, { call, present: false, down: 0, failed: true });
    deepStrictEqual([occasionsFired(killed), killed.faults![0]!.down, occasionsFired(failed)], [1, [20, 20], 1]);
    // Killed: phase 1 at 20 interrupts the run; the candidate, still held by the schedule, meets a closed attempt.
    deepStrictEqual(sent(killed).filter((m) => m[0] === 20), [[20, 'status', 'attempt-closed'], [20, 'run request', '']]);
    // Failed: the write is answered engine-fault and the sender tries again.
    ok(sent(failed).some((m) => m[0] === 20 && m[2] === 'engine-fault'));
    ok(!sent(killed).some((m) => m[2] === 'engine-fault'));
    deepStrictEqual([G(clean, killed, scripted), G(clean, failed, scripted)], [[], []]);
    // Two zero-downtime kills: the second in the first's recovery, both fell, G holds.
    const f: OccasionFault = { boundary: stored.i, down: 0 };
    const seconds = recoveryOccasionsFaults(scripted, f).filter((g) => isKill(g) && g.down === 0);
    ok(seconds.length > 0);
    for (const g of seconds) {
      const run = R(scripted, [f, g]);
      strictEqual(occasionsFired(run), 2, JSON.stringify(g));
      deepStrictEqual(run.faults!.map((x) => x.down[1] - x.down[0]), [0, 0]);
      deepStrictEqual(G(clean, run, scripted), [], JSON.stringify(g));
    }
  });

  it('G refuses a start, a receipt or a notice sent before its commit was reported, at the fault or on a second fault, and accepts a reported send before a kill and a replay after opening (M1.23of-r0-F2)', () => {
    // A notice: twice's second failure, caught present and unreported.
    const clean = R(twice);
    const nc = clean.store.find((c) => c.records.some((r) => r.kind === 'notice'))!;
    const h = R(twice, { call: nc.n, present: true, down: 30 });
    strictEqual(h.unreportedCommit, nc.n);
    const forged = (x: OccasionHistory, what: string, id: string, content: string, n: number, at: number) => ({ ...x, trace: [...x.trace, { at, to: (what === 'run request' ? 'preparer' : 'steward') as 'preparer' | 'steward', what: what as 'notice', id, content, delivered: true, after: n }].sort((a, b) => a.at - b.at) });
    const notice = nc.records.find((r) => r.kind === 'notice')!;
    deepStrictEqual(G(clean, h, twice), []);
    has(G(clean, forged(h, 'notice', String(nc.n), JSON.stringify(notice), nc.n, nc.at), twice), `G2: notice ${nc.n} sent from commit ${nc.n} before it was reported`);
    // The replay after opening is lawful (it is in h's trace), and so is a reported notice sent before a later kill.
    ok(h.trace.some((m) => m.what === 'notice' && m.after > nc.n));
    const cut = R(twice, { boundary: clean.boundaries!.find((x) => x.what === 'send' && x.id === String(nc.n))!.i, down: 30 });
    ok(cut.trace.some((m) => m.what === 'notice' && m.at === nc.at));
    deepStrictEqual(G(clean, cut, twice), []);
    // A start and a receipt, caught unreported, on a first fault and on a second fault in its recovery.
    const sc = R(scripted);
    for (const kind of ['start', 'receipt'] as const) {
      const c = sc.store.find((x) => x.records.some((r) => r.kind === kind))!;
      const one = R(scripted, { call: c.n, present: true, down: 30 });
      const rec = c.records.find((r) => r.kind === kind)!;
      const [what, idOf, content] = rec.kind === 'start' ? ['run request', JSON.stringify([1, rec.run.key, rec.run.number, rec.run.life]), JSON.stringify({ run: rec.run, cutoff: rec.cutoff, deadline: rec.deadline })]
        : rec.kind === 'receipt' ? ['reply', rec.token, JSON.stringify({ answer: rec.answer, content: rec.content })] : ['', '', ''];
      deepStrictEqual(G(sc, one, scripted), [], kind);
      has(G(sc, forged(one, what!, idOf!, content!, c.n, c.at), scripted), `G2: ${what} `);
    }
    // Second fault: the run's restart in life 2 caught unreported.
    const first: OccasionFault = { at: 10, down: 30 };
    const once = R(scripted, first);
    const restart = once.store.find((c) => c.records.some((r) => r.kind === 'start' && r.run.life === 2))!;
    const two = R(scripted, [first, { call: restart.n, present: true, down: 30 }]);
    strictEqual(two.faults![1]!.unreportedCommit, restart.n);
    deepStrictEqual(G(sc, two, scripted), []);
    const st = restart.records.find((r) => r.kind === 'start')!;
    if (st.kind !== 'start') throw Error('start');
    has(G(sc, forged(two, 'run request', JSON.stringify([1, st.run.key, st.run.number, st.run.life]), JSON.stringify({ run: st.run, cutoff: st.cutoff, deadline: st.deadline }), restart.n, restart.at), scripted), `G2: run request`);
  });

  it('with two faults, a notice caught unreported and then its opening caught unreported, G refuses a send of it at either fault, before the second opening is reported, or claiming a store not yet durable, and accepts the replay after the reported opening, zero downtime included (M1.23of-r1-F1)', () => {
    const clean = R(twice);
    const nc = clean.store.find((c) => c.records.some((r) => r.kind === 'notice'))!;
    const notice = JSON.stringify(nc.records.find((r) => r.kind === 'notice'));
    /** `h` with a message sent just after boundary `q`, as the engine would record it: its send boundary there, the
     * boundaries after it renumbered, and faults after it moved on one; `beforeFault` puts it before the fault at `q`. */
    const insert = (h: OccasionHistory, at: number, after: number, q: number, beforeFault = -1): OccasionHistory => {
      const bs = h.boundaries!;
      const k = bs.filter((b) => b.what === 'send' && b.i <= q).length;
      const msg = { at, to: 'steward' as const, what: 'notice' as const, id: String(nc.n), content: notice, delivered: true, after };
      return {
        ...h,
        trace: [...h.trace.slice(0, k), msg, ...h.trace.slice(k)],
        boundaries: [...bs.slice(0, q), { i: q + 1, t: at, what: 'send' as const, id: String(nc.n) }, ...bs.slice(q).map((b) => ({ ...b, i: b.i + 1 }))],
        faults: h.faults!.map((f, j) => (f.at.b > q || j === beforeFault ? { ...f, at: { ...f.at, b: f.at.b + 1 } } : f)),
      };
    };
    for (const down of [30, 0]) {
      const f1: OccasionFault = { call: nc.n, present: true, down };
      const f2: OccasionFault = { call: nc.n + 1, present: true, down };
      const two = R(twice, [f1, f2]);
      const [a, b] = two.faults!;
      deepStrictEqual([a!.unreportedCommit, b!.unreportedCommit, occasionsFired(two)], [nc.n, nc.n + 1, 2], `${down}: both unreported`);
      ok(two.store[nc.n]!.records.some((r) => r.kind === 'opening'), `${down}: the second fault caught the opening`);
      const opened = two.store.find((c) => c.n > nc.n + 1 && c.records.some((r) => r.kind === 'opening'))!;
      // Lawful: the notice is sent again once the third opening is reported.
      ok(two.trace.some((m) => m.what === 'notice' && m.id === String(nc.n) && m.after >= opened.n), `${down}: replayed`);
      deepStrictEqual(G(clean, two, twice), [], `${down}: lawful`);
      const refuses = (h: OccasionHistory, label: string) => ok(G(clean, h, twice).some((e) => e.startsWith('G2')), `${down}: ${label}: ${JSON.stringify(G(clean, h, twice))}`);
      // At the first fault, just after it.
      refuses(insert(two, a!.down[0], nc.n, a!.at.b), 'sent just after the first fault');
      // At the first fault's reopening, after its unreported opening and before the second fault.
      refuses(insert(two, b!.down[0], nc.n + 1, b!.at.b, 1), 'sent after the unreported opening, before the second fault');
      // Just after the second fault, before the third opening is reported.
      refuses(insert(two, b!.down[0], nc.n + 1, b!.at.b), 'sent just after the second fault');
      // At the first fault's instant, claiming the opening not yet written.
      refuses(insert(two, a!.down[0], nc.n + 1, a!.at.b, 0), 'claiming a store not yet durable');
      // A reported send after the reported opening is lawful when placed after its report.
      const reportedN = two.store.filter((c) => c.n !== nc.n && c.n !== nc.n + 1).map((c) => c.n);
      const q = two.boundaries!.filter((x) => x.what === 'stored')[reportedN.indexOf(opened.n)]!.i;
      deepStrictEqual(G(clean, insert(two, opened.at, opened.n, q), twice), [], `${down}: a replay just after the reported opening`);
    }
  });

  it('with two faults, the second at the first reopening\'s own instant with zero downtime, a normally reported start is sent only after its own report: G refuses its run request sent before that report or before the reopening\'s, and boundaries that leave out a send or a report, and accepts the lawful order and a history without boundaries (M1.23of-r2-F1)', () => {
    // Hand-derived (Part 8, sections 3, 8, 9, 12 and 13): a pass sourced at 0; killed at 50 with commits 1-3 reported
    // (down 30); phase 1 at 80 writes the opening (4: life 2, interrupting run 1), and the engine is killed just after
    // that report with zero downtime; life 3's opening (5) and its start (6, deadline 80+300) follow at 80. Every
    // commit is reported, so each run request may go only after its start's report: 0 and 30 for life 1's, 80 for life 3's.
    const s: OccasionSchedule = { inputs: [{ do: 'source', key: pass, kind: 'pass', at: 0 }], until: 90 };
    const clean = R(s);
    const two = R(s, [{ at: 50, down: 30 }, { boundary: 7, down: 0 }]);
    deepStrictEqual(shape(two), [[0, 'opening', ''], [0, 'source', 'source'], [0, 'start:1/1@300', ''], [80, 'opening,run end:1/1', ''], [80, 'opening', ''], [80, 'start:1/3@380', '']], 'the store');
    deepStrictEqual(two.boundaries!.map((b) => [b.t, b.what]), [[0, 'stored'], [0, 'arrival'], [0, 'stored'], [0, 'stored'], [0, 'send'], [30, 'send'], [80, 'stored'], [80, 'stored'], [80, 'stored'], [80, 'send']], 'the boundaries');
    deepStrictEqual(two.faults!.map((f) => [f.at.b, f.down, f.unreportedCommit]), [[6, [50, 80], undefined], [7, [80, 80], undefined]], 'two kills, nothing caught unreported');
    deepStrictEqual(two.trace.map((m) => [m.at, m.what, m.after]), [[0, 'run request', 3], [30, 'run request', 3], [80, 'run request', 6]], 'the sends');
    deepStrictEqual(G(clean, two, s), [], 'lawful');
    const { boundaries: _, ...instants } = two;
    deepStrictEqual(G(clean, instants, s), [], 'lawful, judged by instant without boundaries');
    /** `h` with the boundaries numbered `a` and `b` exchanged, times, ids, counts, store, faults and trace kept. */
    const swap = (h: OccasionHistory, a: number, b: number): OccasionHistory => ({
      ...h, boundaries: h.boundaries!.map((x) => (x.i === a ? { ...h.boundaries![b - 1]!, i: a } : x.i === b ? { ...h.boundaries![a - 1]!, i: b } : x)),
    });
    const refuses = (h: OccasionHistory, what: string, label: string) => has(G(clean, h, s), what);
    // The send before its own start's report (6), after the reopening's (5): the source's report gates it.
    refuses(swap(two, 9, 10), 'G2: run request', 'before its start was reported');
    deepStrictEqual(G(clean, instants, s), [], 'the same instants are lawful: only the boundaries tell them apart');
    // The send before the reopening's report (5) too.
    refuses(swap(swap(two, 9, 10), 8, 9), 'G2: run request', 'before the reopening was reported');
    // Boundaries that leave out a report or a send are refused, not read as instants.
    refuses({ ...two, boundaries: two.boundaries!.filter((b) => b.i !== 9).map((b) => (b.i > 9 ? { ...b, i: b.i - 1 } : b)) }, 'G2: boundaries inconsistent', 'a report left out');
    refuses({ ...two, boundaries: two.boundaries!.filter((b) => b.i !== 10) }, 'G2: boundaries inconsistent', 'a send left out');
    // A send claiming a store beyond what was reported before it.
    refuses({ ...two, trace: two.trace.map((m, k) => (k === 1 ? { ...m, after: 4 } : m)) }, 'G2: run request', 'claiming the reopening before it was written');
  });

  it('a timer is eligible from the instant the clock actually reached its deadline: two crossed by one step go in record order, and a held timer stepped back below its deadline is due again only when the clock next reaches it (M1.23of-r0-F3)', () => {
    // Two runs: A's started at 0 (clock 0, deadline 300); the clock steps back 100 at 1; B's starts at 2 (clock -98,
    // deadline 202). At 10 the clock steps forward 500 (to 410): both deadlines are crossed at 10, together, so A's,
    // recorded first, times out first, though B's deadline is earlier.
    const note = key('answer', 'note');
    const two: OccasionSchedule = { inputs: [{ do: 'source', key: answer, kind: 'answer', at: 0 }, { do: 'clock', at: 1, by: -100 }, { do: 'source', key: note, kind: 'answer', at: 2 }, { do: 'clock', at: 10, by: 500 }], until: 20 };
    const h2 = R(two);
    const timedOut = h2.store.flatMap((c) => c.records.flatMap((r) => (r.kind === 'run end' && r.outcome === 'failed' ? [[c.at, r.run.key]] : [])));
    deepStrictEqual(timedOut, [[10, answer], [10, note]]);
    deepStrictEqual(G(R(two), h2, two), []);
    // Held: the answer's run starts at 0 (deadline 300); the clock steps forward 250 at 1; the finding's next at 2 holds
    // the writer, with its wait due at 252 + 90 = 342. The clock reaches 300 at 50: the timeout is due but held. Stepped
    // back 100 at 70, it is no longer due; the clock reaches 300 again at 150, when it is eligible again, a boundary
    // again. Play arrives at 100, held too. At 192 the wait settles, the next ends, and then the play (eligible at 100)
    // goes before the timeout (eligible at 150), not after it, as a timeout still eligible from 50 would.
    const hold: OccasionSchedule = { inputs: [{ do: 'source', key: answer, kind: 'answer', at: 0 }, { do: 'clock', at: 1, by: 250 }, { do: 'next', key: finding, kind: 'finding', at: 2 }, { do: 'clock', at: 70, by: -100 }, { do: 'play', at: 100, token: 'held play' }], until: 200 };
    const hh = R(hold);
    const timeout = 'timeout:' + JSON.stringify([1, answer, 1, 1]);
    deepStrictEqual(hh.boundaries!.filter((b) => b.what === 'deadline' && b.id === timeout).map((b) => b.t), [50, 150]);
    deepStrictEqual(shape(hh).filter((c) => c[0] === 192), [[192, 'settled', ''], [192, 'next end', 'end'], [192, '', 'play'], [192, 'run end:1/1', ''], [192, 'start:2/1@642', '']]);
    deepStrictEqual(G(R(hold), hh, hold), []);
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
