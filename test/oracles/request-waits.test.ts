// R, part 2 (M1.23ob): waits, glances and the writer's order, on the reference, judged by G. Expected values are
// worked by hand from Part 8, section 5 (*Waits*, *A status question*), section 8, case P8-L7 and the designer's
// rulings #22 and #27; times are whole seconds, a wait's deadline its opening commit's hand-in plus ninety.
import { describe, it } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { compareWaits, judgeWaits, renderW, waitsFaults, waitsReference, type TimedFault, type TimedInput, type TimedSchedule, type WRun } from './request-reference.ts';

const ask = (at: number, token: string, occasion = 'well', sender = 'narrator'): TimedInput => ({ at, do: 'ask', token, sender, occasion });
const find = (at: number, token: string, occasion = 'well', latency?: number): TimedInput => ({ at, do: 'find', token, occasion, ...(latency ? { latency } : {}) });
const say = (at: number, token: string, latency?: number): TimedInput => ({ at, do: 'say', token, sender: 'barbara', ...(latency ? { latency } : {}) });
const sc = (name: string, inputs: TimedInput[], until = 300): TimedSchedule => ({ name, inputs, until });

const recs = (r: WRun) => r.store.flatMap((c) => c.records);
const receipt = (r: WRun, t: string) => recs(r).find((x) => x.kind === 'receipt' && x.token === t) as Extract<WRun['store'][number]['records'][number], { kind: 'receipt' }> | undefined;
const commitOf = (r: WRun, pred: (x: WRun['store'][number]['records'][number]) => boolean) => r.store.findIndex((c) => c.records.some(pred));
const replyAt = (r: WRun, t: string) => r.trace.find((s) => s.token === t && s.what === 'reply' && s.delivered)?.at;
const answerOf = (r: WRun, t: string) => receipt(r, t)?.answer;

describe('R, part 2: waits and glances (Part 8, section 5; ruling #27)', () => {
  it('a glance nothing prepared: its *waiting* batch and wait, settled by its deadline, its receipt in that commit', () => {
    const run = waitsReference(sc('deadline', [ask(0, 'g1'), find(120, 'sub-1'), ask(130, 'g2')]));
    // Opening; the *waiting* step (seq 1) with the admission and the wait; the timer's commit at 90.
    deepStrictEqual(run.store[1]!.entries, [{ seq: 1, kind: 'waiting', token: 'g1', occasion: 'well' }]);
    deepStrictEqual(recs(run).find((x) => x.kind === 'wait'), { kind: 'wait', token: 'g1', occasion: 'well', deadline: 90, step: 1 });
    deepStrictEqual(run.store[2]!.records, [{ kind: 'settled', token: 'g1', how: 'waiting' }, { kind: 'receipt', token: 'g1', answer: 'waiting', batches: [1], refers: [1], reply: 'waiting' }]);
    strictEqual(replyAt(run, 'g1'), 90);
    // The late finding settles nothing; a fresh `ask` gets it, *replayed*, from the occasion's latest step.
    deepStrictEqual(run.store[3]!.records.map((x) => x.kind), ['admission', 'receipt']);
    strictEqual(answerOf(run, 'g1'), 'waiting');
    deepStrictEqual(receipt(run, 'g2'), { kind: 'receipt', token: 'g2', answer: 'replayed', batches: [], refers: [2], reply: 'found' });
  });

  it('a glance settled by its finding, in the finding\'s own commit, referring to the finding alone', () => {
    const run = waitsReference(sc('found', [ask(0, 'g1'), find(50, 'sub-1')]));
    const c = run.store[2]!;
    deepStrictEqual(c.entries, [{ seq: 2, kind: 'found', token: 'sub-1', occasion: 'well' }]);
    ok(c.records.some((x) => x.kind === 'settled' && x.token === 'g1' && x.how === 'found'));
    deepStrictEqual(receipt(run, 'g1'), { kind: 'receipt', token: 'g1', answer: 'found', batches: [1], refers: [2], reply: 'found' });
    strictEqual(replyAt(run, 'g1'), 50);
  });

  it('a fresh `ask` of an occasion still waiting opens its own wait, with its admission alone', () => {
    const run = waitsReference(sc('fresh', [ask(0, 'g1'), ask(30, 'g2'), find(100, 'sub-1')]));
    deepStrictEqual(run.store[2]!.entries, []);
    deepStrictEqual(run.store[2]!.records.map((x) => x.kind), ['admission', 'wait']);
    deepStrictEqual(recs(run).find((x) => x.kind === 'wait' && x.token === 'g2'), { kind: 'wait', token: 'g2', occasion: 'well', deadline: 120, step: 1 });
    // g1 is due at 90 (waiting, its own step); the finding at 100 settles g2, the only wait still open: found.
    deepStrictEqual(receipt(run, 'g1'), { kind: 'receipt', token: 'g1', answer: 'waiting', batches: [1], refers: [1], reply: 'waiting' });
    deepStrictEqual(receipt(run, 'g2'), { kind: 'receipt', token: 'g2', answer: 'found', batches: [], refers: [2], reply: 'found' });
  });

  it('a finding settles every wait open on its occasion in one commit', () => {
    const run = waitsReference(sc('both', [ask(0, 'g1'), ask(10, 'g2'), find(40, 'sub-1')]));
    const c = commitOf(run, (x) => x.kind === 'settled' && x.token === 'g1');
    strictEqual(commitOf(run, (x) => x.kind === 'settled' && x.token === 'g2'), c);
    strictEqual(commitOf(run, (x) => x.kind === 'receipt' && x.token === 'g2'), c);
    ok(run.store[c]!.entries.some((e) => e.kind === 'found'));
  });

  it('a status question about an open request waits for its answer; about another sender\'s token, unknown', () => {
    const run = waitsReference(sc('status', [ask(0, 'g1'), { at: 10, do: 'status', sender: 'narrator', token: 'g1' }, { at: 11, do: 'status', sender: 'barbara', token: 'g1' }, { at: 12, do: 'status', sender: 'narrator', token: 'g9' }]));
    const st = run.trace.filter((s) => s.what === 'status');
    deepStrictEqual(st.map((s) => [s.at, s.to, s.token, s.content.split(' ')[0]]), [[11, 'barbara', 'g1', 'unknown'], [12, 'narrator', 'g9', 'unknown'], [90, 'narrator', 'g1', 'answered']]);
    strictEqual(st[2]!.content, `answered ${renderW(receipt(run, 'g1')!)}`);
    // Nothing written for any of them.
    strictEqual(run.store.length, 3);
  });
});

describe('R, part 2: the writer\'s order (Part 8, section 8; ruling #22; P8-L7)', () => {
  it('a finding handed to the store at 89 and reported at 94 is never overtaken: found', () => {
    const run = waitsReference(sc('slow store', [ask(0, 'g1'), find(89, 'sub-1', 'well', 5)]));
    strictEqual(answerOf(run, 'g1'), 'found');
    strictEqual(replyAt(run, 'g1'), 94);
    ok(!recs(run).some((x) => x.kind === 'settled' && x.how === 'waiting'));
  });

  it('a finding delivered at 89 behind a slow commit, begun at 92, became eligible first: found', () => {
    const s = sc('slow queue', [ask(0, 'g1'), say(88, 'b1', 4), find(89, 'sub-1')]);
    const run = waitsReference(s);
    strictEqual(answerOf(run, 'g1'), 'found');
    strictEqual(replyAt(run, 'g1'), 92);
    // A writer that ordered by when an item is begun would let the timer take it.
    const broken = waitsReference(s, undefined, 'begun-order');
    strictEqual(answerOf(broken, 'g1'), 'waiting');
    ok(compareWaits(run, broken).includes('store'));
  });

  it('a finding delivered at 91 is behind the timer, and one delivered at the deadline\'s instant too: waiting', () => {
    for (const at of [91, 90]) {
      const run = waitsReference(sc(`late ${at}`, [ask(0, 'g1'), find(at, 'sub-1')]));
      strictEqual(answerOf(run, 'g1'), 'waiting', `delivered at ${at}`);
      // It commits after, settling nothing.
      ok(commitOf(run, (x) => x.kind === 'admission' && x.token === 'sub-1') > commitOf(run, (x) => x.kind === 'settled'));
    }
  });

  it('two waits due at one instant settle in the order of their positions', () => {
    const run = waitsReference(sc('two', [ask(0, 'g1', 'well'), ask(0, 'g2', 'cellar')]));
    const a = commitOf(run, (x) => x.kind === 'settled' && x.token === 'g1');
    const b = commitOf(run, (x) => x.kind === 'settled' && x.token === 'g2');
    ok(a > 0 && b === a + 1);
    deepStrictEqual([replyAt(run, 'g1'), replyAt(run, 'g2')], [90, 90]);
  });

  // Sol's round 2 finding (M1.23ob-r2-F1): G checks the timers' order itself, by their waits' record positions, not
  // only each timer against its finding. Swapping the two timer commits (renumbered) and their two replies keeps every
  // receipt, settlement and reply correct one by one; only the order breaks section 8.
  it("G refuses simultaneous timers settled against their waits' record order, at recovery and after downtime", () => {
    const s = sc('two at the well', [ask(0, 'g1'), ask(0, 'g2')]);
    const clean = waitsReference(s);
    const swap = (r: WRun): WRun => {
      const a = commitOf(r, (x) => x.kind === 'settled' && x.token === 'g1');
      const b = commitOf(r, (x) => x.kind === 'settled' && x.token === 'g2');
      strictEqual(b, a + 1);
      const store = r.store.map((c, i) => (i === a ? { ...r.store[b]!, n: c.n } : i === b ? { ...r.store[a]!, n: c.n } : c));
      const ra = r.trace.findIndex((x) => x.token === 'g1' && x.what === 'reply');
      const rb = r.trace.findIndex((x) => x.token === 'g2' && x.what === 'reply');
      const trace = r.trace.map((x, i) => (i === ra ? r.trace[rb]! : i === rb ? r.trace[ra]! : x));
      return { ...r, store, trace };
    };
    // Killed at 10, listening again at 40: both due at 90. Killed at 80, listening at 110: both due during the downtime,
    // eligible at the reopening together. And the clean run itself.
    for (const f of [{ at: 10, kind: 'killed at', down: 30 }, { at: 80, kind: 'killed at', down: 30 }] as const) {
      const run = waitsReference(s, f);
      deepStrictEqual(judgeWaits(clean, run, s), [], JSON.stringify(f));
      const at = run.store[commitOf(run, (x) => x.kind === 'settled' && x.token === 'g1')]!.at;
      deepStrictEqual(judgeWaits(clean, swap(run), s), [`G5: g2's timer, eligible at ${at}, taken at ${at} before g1's, eligible at ${at} with an earlier wait record`], JSON.stringify(f));
    }
    deepStrictEqual(judgeWaits(clean, clean, s), []);
    ok(judgeWaits(clean, swap(clean), s).some((x) => x.startsWith("G5: g2's timer")));
    // Timers that became eligible at different instants: the earlier first, whatever their records' order.
    const t = sc('staggered', [ask(0, 'g1'), ask(5, 'g2', 'cellar')]);
    const st = waitsReference(t);
    deepStrictEqual(judgeWaits(st, st, t), []);
    deepStrictEqual(judgeWaits(st, swap(st), t), ["G5: g2's timer, eligible at 95, taken at 95 before g1's, eligible at 90"]);
  });

  it('a clock stepped back makes a deadline not yet due: the wait ends when the stepped clock reaches it', () => {
    const run = waitsReference(sc('stepped', [ask(0, 'g1'), { at: 50, do: 'clock', by: -60 }]));
    strictEqual(replyAt(run, 'g1'), 150);
    // Stepped back after the timer is due but before it is committed: due again only at the new reading.
    const late = waitsReference(sc('stepped late', [ask(0, 'g1'), say(89, 'b1', 3), { at: 91, do: 'clock', by: -60 }]));
    strictEqual(replyAt(late, 'g1'), 150);
  });

  it('while a `next` is in progress, unrelated play is held; it ends after the commit that settles its wait', () => {
    const s = sc('next', [{ at: 0, do: 'next', token: 'n1', sender: 'narrator', occasion: 'road' }, say(10, 'b1'), find(50, 'sub-1', 'road')]);
    const run = waitsReference(s);
    const kinds = run.store.slice(1).map((c) => c.entries.map((e) => `${e.kind}:${e.token}`).join(',') || c.records.map((x) => x.kind).join('+'));
    deepStrictEqual(kinds, ['head:n1', 'waiting:n1', 'found:sub-1', 'end:n1', 'said:b1']);
    // The `next`'s settlement isn't its receipt; its end refers to the finding, with its receipt naming its batches.
    deepStrictEqual(receipt(run, 'n1'), { kind: 'receipt', token: 'n1', answer: 'wrote', batches: [1, 2, 4], refers: [3], reply: 'ended found' });
    strictEqual(commitOf(run, (x) => x.kind === 'receipt' && x.token === 'n1'), commitOf(run, (x) => x.kind === 'settled' && x.token === 'n1') + 1);
    strictEqual(replyAt(run, 'b1'), 50);
    // A writer that took play during the `next` writes it between the `next`'s stages.
    const broken = waitsReference(s, undefined, 'no-hold');
    deepStrictEqual(broken.store[3]!.entries.map((e) => e.token), ['b1']);
    ok(compareWaits(run, broken).includes('store'));
  });

  it('a `next` with no finding in time ends *waiting*, referring to its *waiting* step, and the finding commits after it', () => {
    const run = waitsReference(sc('next waiting', [{ at: 0, do: 'next', token: 'n1', sender: 'narrator', occasion: 'road' }, say(10, 'b1'), find(95, 'sub-1', 'road')]));
    deepStrictEqual(receipt(run, 'n1'), { kind: 'receipt', token: 'n1', answer: 'wrote', batches: [1, 2, 3], refers: [2], reply: 'ended waiting' });
    // Held play went first (eligible at 10), then the finding (95).
    deepStrictEqual(run.store.flatMap((c) => c.entries).map((e) => e.kind), ['head', 'waiting', 'end', 'said', 'found']);
  });
});

describe('R, part 2: faults at store and time boundaries (P8-L7), judged by G', () => {
  const glance = sc('glance', [ask(0, 'g1'), ask(30, 'g2'), { at: 40, do: 'status', sender: 'narrator', token: 'g1' }, find(60, 'sub-1'), say(70, 'b1'), ask(100, 'g3')]);
  const late = sc('late', [ask(0, 'g1'), say(5, 'b1'), find(95, 'sub-1'), ask(130, 'g2')]);
  const next = sc('next', [{ at: 0, do: 'next', token: 'n1', sender: 'narrator', occasion: 'road' }, say(10, 'b1'), find(50, 'sub-1', 'road'), say(60, 'b2')]);
  const nextLate = sc('next late', [{ at: 0, do: 'next', token: 'n1', sender: 'narrator', occasion: 'road' }, say(10, 'b1'), find(130, 'sub-1', 'road')]);
  const stepped = sc('stepped', [ask(0, 'g1'), { at: 20, do: 'clock', by: -60 }, find(140, 'sub-1')]);

  for (const s of [glance, late, next, nextLate, stepped]) {
    it(`holds G at every store boundary of ${s.name}, killed down 30 and 120, and with each write failed`, () => {
      const clean = waitsReference(s);
      deepStrictEqual(judgeWaits(clean, clean, s), []);
      for (const f of waitsFaults(s)) {
        const run = waitsReference(s, f);
        ok(run.atFault, `the fault fell: ${JSON.stringify(f)}`);
        deepStrictEqual(judgeWaits(clean, run, s), [], JSON.stringify(f));
      }
    });
    it(`holds G with the engine killed at every tenth second of ${s.name}, down 30 and 120`, () => {
      const clean = waitsReference(s);
      for (let at = 5; at <= 200; at += 10) for (const down of [30, 120]) {
        const f: TimedFault = { at, kind: 'killed at', down };
        deepStrictEqual(judgeWaits(clean, waitsReference(s, f), s), [], JSON.stringify(f));
      }
    });
  }

  it('killed ten seconds in, down 30: the wait runs to its recorded deadline', () => {
    const run = waitsReference(sc('k10', [ask(0, 'g1')]), { at: 10, kind: 'killed at', down: 30 });
    strictEqual(replyAt(run, 'g1'), 90);
    strictEqual(answerOf(run, 'g1'), 'waiting');
  });

  it('down 120: at opening its timer, due first, settles it *waiting* before what arrived after its deadline; a fresh `ask` has the finding', () => {
    const run = waitsReference(sc('k120', [ask(0, 'g1'), find(100, 'sub-1'), ask(140, 'g2')]), { at: 10, kind: 'killed at', down: 120 });
    strictEqual(answerOf(run, 'g1'), 'waiting');
    strictEqual(replyAt(run, 'g1'), 130);
    ok(commitOf(run, (x) => x.kind === 'settled' && x.token === 'g1') < commitOf(run, (x) => x.kind === 'admission' && x.token === 'sub-1'));
    strictEqual(answerOf(run, 'g2'), 'replayed');
  });

  it('down 30 with the clock stepped back a minute: the wait ends when the stepped clock reaches its deadline', () => {
    const run = waitsReference(sc('k30 stepped', [ask(0, 'g1'), { at: 20, do: 'clock', by: -60 }]), { at: 10, kind: 'killed at', down: 30 });
    strictEqual(replyAt(run, 'g1'), 150);
  });

  it('a fresh `ask` killed during its own wait: its wait is found at opening, by its own record', () => {
    const run = waitsReference(sc('fresh killed', [ask(0, 'g1'), ask(30, 'g2')]), { at: 40, kind: 'killed at', down: 30 });
    deepStrictEqual(receipt(run, 'g2'), { kind: 'receipt', token: 'g2', answer: 'waiting', batches: [], refers: [1], reply: 'waiting' });
    strictEqual(replyAt(run, 'g2'), 120);
  });

  it('the finding committed, the engine killed before the glance\'s reply: the reply is *found*', () => {
    const s = sc('found killed', [ask(0, 'g1'), find(50, 'sub-1')]);
    const run = waitsReference(s, { commit: 3, kind: 'killed', moment: 'reported', down: 120 });
    strictEqual(run.trace.filter((x) => x.token === 'g1').length, 1);
    strictEqual(answerOf(run, 'g1'), 'found');
    strictEqual(replyAt(run, 'g1'), 170);
  });

  it('a `next` whose deadline passes while the engine is down ends *waiting*; the finding arriving at opening commits after (F2)', () => {
    const run = waitsReference(sc('next down', [{ at: 0, do: 'next', token: 'n1', sender: 'narrator', occasion: 'road' }, find(100, 'sub-1', 'road')]), { at: 60, kind: 'killed at', down: 60 });
    deepStrictEqual(run.store.slice(4).map((c) => c.entries.map((e) => e.kind).join() || c.records.map((x) => x.kind).join('+')), ['settled', 'end', 'found']);
    strictEqual(receipt(run, 'n1')!.reply, 'ended waiting');
  });

  it('a `next` killed between its head and its run goes on first at opening (phase 2, step 5)', () => {
    const run = waitsReference(sc('next torn', [{ at: 0, do: 'next', token: 'n1', sender: 'narrator', occasion: 'road' }, say(10, 'b1')]), { commit: 3, kind: 'killed', moment: 'before', down: 30 });
    deepStrictEqual(run.store.flatMap((c) => c.entries).map((e) => e.kind), ['head', 'waiting', 'end', 'said']);
    // Its deadline is fixed when its run's commit is handed in, after the opening at 30.
    strictEqual((recs(run).find((x) => x.kind === 'wait') as { deadline: number }).deadline, 120);
  });

  it('the judge catches a glance\'s receipt committed apart from its settlement (ruling #27)', () => {
    const s = sc('apart', [ask(0, 'g1'), find(50, 'sub-1')]);
    const broken = waitsReference(s, undefined, 'receipt-apart');
    ok(judgeWaits(waitsReference(s), broken, s).some((x) => x.startsWith('ruling #27: g1')));
  });

  it('the judge catches a changed settlement and a finding that leaves a wait open', () => {
    const s = sc('forged', [ask(0, 'g1'), ask(10, 'g2'), find(50, 'sub-1')]);
    const clean = waitsReference(s);
    const run = waitsReference(s, { commit: 4, kind: 'killed', moment: 'reported' });
    const forged = { ...run, store: run.store.map((c) => ({ ...c, records: c.records.filter((x) => !(x.kind === 'settled' && x.token === 'g2')) })) };
    const breaches = judgeWaits(clean, forged, s);
    ok(breaches.some((x) => x.startsWith('G2: g2')));
    ok(breaches.some((x) => x === "waits: g2 left open, or settled otherwise than found, by its finding's commit"));
    // Where the fault reopened a race (a wait open across it), a batch it can't reach is still the clean run's.
    const reopened = waitsReference(s, { at: 20, kind: 'killed at', down: 120 });
    deepStrictEqual(judgeWaits(clean, reopened, s), []);
    const lost = { ...reopened, store: reopened.store.map((c) => ({ ...c, entries: c.entries.filter((e) => e.kind !== 'found') })) };
    ok(judgeWaits(clean, lost, s).includes('G5: a batch or an admission beyond the race the fault reopened'));
  });
});

describe('R and G, round 1 (Sol\'s round 0 review of M1.23ob)', () => {
  type Rec = WRun['store'][number]['records'][number];
  const stat = (at: number, token: string, sender = 'narrator'): TimedInput => ({ at, do: 'status', sender, token });
  const delivered = (r: WRun) => r.trace.filter((s) => s.delivered);

  it('F1: a slow store call is not in the store, and nothing of it leaves, until it is reported', () => {
    const s = sc('slow status', [ask(0, 'g1'), find(89, 'sub-1', 'well', 5), stat(90, 'g1')]);
    const run = waitsReference(s);
    const st = run.trace.filter((x) => x.what === 'status');
    deepStrictEqual(st.map((x) => x.at), [94]);
    strictEqual(replyAt(run, 'g1'), 94);
    strictEqual(run.store.find((c) => c.entries.some((e) => e.kind === 'found'))!.at, 94);
    deepStrictEqual(judgeWaits(run, run, s), []);
  });

  it('F1: killed during the call, the finding is durable-unreported or absent; no reply while down; G holds', () => {
    const s = sc('slow killed', [ask(0, 'g1'), find(89, 'sub-1', 'well', 5), stat(90, 'g1')]);
    const clean = waitsReference(s);
    for (const present of [true, false]) {
      const run = waitsReference(s, { at: 90, kind: 'killed at', down: 30, present });
      strictEqual(run.atFault!.some((c) => c.entries.some((e) => e.kind === 'found')), present, `present ${present}`);
      ok(!delivered(run).some((x) => x.at > 90 && x.at < 120), `present ${present}: nothing sent while down`);
      strictEqual(run.store.flatMap((c) => c.entries).filter((e) => e.kind === 'found').length, 1);
      deepStrictEqual(judgeWaits(clean, run, s), [], `present ${present}`);
    }
    // A `next`'s end can't be in the prefix before its finding is reported.
    const n = sc('slow next', [{ at: 0, do: 'next', token: 'n1', sender: 'narrator', occasion: 'road' }, find(50, 'sub-1', 'road', 5)]);
    const cleanNext = waitsReference(n);
    for (const present of [true, false]) {
      const run = waitsReference(n, { at: 52, kind: 'killed at', down: 30, present });
      ok(!run.atFault!.some((c) => c.entries.some((e) => e.kind === 'end')));
      deepStrictEqual(judgeWaits(cleanNext, run, n), [], `next, present ${present}`);
    }
  });

  it('F1: G holds at every store boundary and every instant of a slow call, whichever way it falls', () => {
    const s = sc('slow matrix', [ask(0, 'g1'), say(40, 'b1', 7), find(89, 'sub-1', 'well', 5), stat(90, 'g1'), ask(100, 'g2')]);
    const clean = waitsReference(s);
    const faults: TimedFault[] = [...waitsFaults(s)];
    for (let at = 40; at <= 96; at += 1) for (const present of [true, false]) faults.push({ at, kind: 'killed at', down: 30, present });
    for (const f of faults) deepStrictEqual(judgeWaits(clean, waitsReference(s, f), s), [], JSON.stringify(f));
  });

  it('F2: a queued or in-flight claim keeps its own identity: another sender is foreign, another payload a mismatch', () => {
    const s = sc('intruder', [say(0, 'b0', 20), ask(1, 'g1'), ask(2, 'g1', 'well', 'intruder'), ask(3, 'g1', 'spring'), say(30, 'b0'), { at: 31, do: 'say', token: 'b0', sender: 'intruder' }, ask(200, 'g1', 'well', 'intruder')]);
    const run = waitsReference(s);
    const to = (who: string) => run.trace.filter((x) => x.to === who).map((x) => [x.at, x.token, x.what, x.content.split(' ')[0]]);
    deepStrictEqual(to('intruder'), [[2, 'g1', 'status', 'token-foreign'], [31, 'b0', 'status', 'token-foreign'], [200, 'g1', 'status', 'token-foreign']]);
    deepStrictEqual(run.trace.filter((x) => x.at === 3).map((x) => [x.to, x.content]), [['narrator', 'token-mismatch']]);
    strictEqual(recs(run).filter((x) => x.kind === 'admission' && x.token === 'g1').length, 1);
    deepStrictEqual(judgeWaits(run, run, s), []);
    // The judge refuses a lawful receipt's reply sent to anyone but its sender.
    const leaked = { ...run, trace: run.trace.map((x) => (x.token === 'g1' && x.what === 'reply' ? { ...x, to: 'intruder' } : x)) };
    ok(judgeWaits(run, leaked, s).some((x) => x.startsWith("G2: g1's answer sent to intruder")));
  });

  it('F2: across every fault and reopening, another sender only ever hears token-foreign, a changed payload token-mismatch', () => {
    // Before admission (queued behind a slow say), during the store call, after the receipt, and after reopening.
    const s = sc('intruder faults', [say(0, 'b0', 20), ask(1, 'g1'), ask(2, 'g1', 'well', 'intruder'), ask(3, 'g1', 'spring'), ask(150, 'g1', 'spring'), ask(160, 'g1', 'well', 'intruder')]);
    const clean = waitsReference(s);
    const faults: TimedFault[] = [...waitsFaults(s)];
    for (let at = 0; at <= 170; at += 5) for (const down of [30, 120]) faults.push({ at, kind: 'killed at', down });
    for (const f of [undefined, ...faults]) {
      const run = f ? waitsReference(s, f) : clean;
      const at = JSON.stringify(f ?? 'clean');
      deepStrictEqual(judgeWaits(clean, run, s), [], at);
      const heard = run.trace.filter((x) => x.to === 'intruder' && x.delivered);
      ok(heard.every((x) => x.what === 'status' && x.content.startsWith('token-foreign')), `${at}: intruder heard ${JSON.stringify(heard)}`);
      strictEqual(recs(run).filter((x) => x.kind === 'admission' && x.token === 'g1').length, 1, at);
      ok(!recs(run).some((x) => x.kind === 'admission' && x.token === 'g1' && 'sender' in x && x.sender === 'intruder'), at);
    }
    const mism = clean.trace.filter((x) => x.to === 'narrator' && x.token === 'g1' && x.content.startsWith('token-mismatch')).map((x) => x.at);
    deepStrictEqual(mism, [3, 150]);
  });

  it('a request lost undurable in a kill and resent at reopening may take a later deadline, and nothing beyond its race', () => {
    // g1 is queued behind a slow say when the engine is killed before g1's commit: resent at reopening, its wait's
    // deadline follows its new admission. The judge allows that, and still refuses a changed admission or batch.
    const s = sc('lost queued', [say(0, 'b0', 20), ask(1, 'g1'), say(60, 'b1')]);
    const clean = waitsReference(s);
    const run = waitsReference(s, { commit: 3, kind: 'killed', moment: 'before', down: 30 });
    const deadline = (r: WRun) => (recs(r).find((x) => x.kind === 'wait' && x.token === 'g1') as { deadline: number }).deadline;
    ok(deadline(run) > deadline(clean), `${deadline(run)} after ${deadline(clean)}`);
    deepStrictEqual(judgeWaits(clean, run, s), []);
    const payload = { ...run, store: run.store.map((c) => ({ ...c, records: c.records.map((x) => (x.kind === 'admission' && x.token === 'g1' ? { ...x, payload: 'spring' } : x)) })) };
    ok(judgeWaits(clean, payload, s).includes('G5: a batch or an admission beyond the race the fault reopened'));
    const extra = { ...run, store: run.store.map((c) => ({ ...c, entries: c.entries.flatMap((e) => (e.kind === 'said' && e.token === 'b1' ? [e, { ...e, token: 'b9' }] : [e])) })) };
    ok(judgeWaits(clean, extra, s).includes('G5: a batch or an admission beyond the race the fault reopened'));
  });

  it('F3: a timer settling a wait before its deadline, while its finding still wins, is refused; the lawful recovery is not', () => {
    const s = sc('race', [ask(0, 'g1'), find(50, 'sub-1')]);
    const clean = waitsReference(s);
    const run = waitsReference(s, { at: 10, kind: 'killed at', down: 30 });
    deepStrictEqual(judgeWaits(clean, run, s), []);
    strictEqual(answerOf(run, 'g1'), 'found');
    const i = run.store.findIndex((c) => c.entries.some((e) => e.kind === 'found'));
    const step = (recs(run).find((x) => x.kind === 'wait' && x.token === 'g1') as { step: number }).step;
    const mine = (x: Rec) => (x.kind === 'settled' || x.kind === 'receipt') && x.token === 'g1';
    const early = { n: 0, at: 40, entries: [], records: [{ kind: 'settled', token: 'g1', how: 'waiting' }, { kind: 'receipt', token: 'g1', answer: 'waiting', batches: [1], refers: [step], reply: 'waiting' }] } as WRun['store'][number];
    const store = [...run.store.slice(0, i), early, ...run.store.slice(i).map((c) => ({ ...c, records: c.records.filter((x) => !mine(x)) }))];
    const rc = early.records[1] as Extract<Rec, { kind: 'receipt' }>;
    const mutated = { ...run, store, trace: run.trace.map((x) => (x.token === 'g1' && x.what === 'reply' ? { ...x, at: 40, content: renderW(rc) } : x)) };
    const breaches = judgeWaits(clean, mutated, s);
    ok(breaches.includes('waits: g1 settled waiting at 40, before its deadline 90'), breaches.join('; '));
  });

  it('F3, F4: a next\'s end or receipt referring to anything but what settled its wait is refused', () => {
    const s = sc('next refers', [{ at: 0, do: 'next', token: 'n1', sender: 'narrator', occasion: 'road' }, find(50, 'sub-1', 'road')]);
    const run = waitsReference(s);
    deepStrictEqual(judgeWaits(run, run, s), []);
    const wrong = { ...run, store: run.store.map((c) => ({ ...c, entries: c.entries.map((e) => (e.kind === 'end' ? { ...e, refers: 1 } : e)) })) };
    ok(judgeWaits(run, wrong, s).includes("next: n1's end or receipt doesn't refer to what settled its wait"));
  });

  it('F4: a found receipt must refer to exactly the finding that settled it: empty, foreign and wrong are refused', () => {
    const s = sc('refers', [ask(0, 'g1'), ask(0, 'g2', 'spring'), find(50, 'sub-2', 'spring'), find(60, 'sub-1')]);
    const run = waitsReference(s);
    deepStrictEqual(judgeWaits(run, run, s), []);
    const spring = run.store.flatMap((c) => c.entries).find((e) => e.kind === 'found' && e.occasion === 'spring')!.seq;
    for (const refers of [[], [spring], [1]]) {
      const store = run.store.map((c) => ({ ...c, records: c.records.map((x) => (x.kind === 'receipt' && x.token === 'g1' ? { ...x, refers } : x)) }));
      const rc = store.flatMap((c) => c.records).find((x) => x.kind === 'receipt' && x.token === 'g1') as Extract<Rec, { kind: 'receipt' }>;
      const mutated = { ...run, store, trace: run.trace.map((x) => (x.token === 'g1' && x.what === 'reply' ? { ...x, content: renderW(rc) } : x)) };
      ok(judgeWaits(run, mutated, s).includes("ruling #27: g1's found receipt doesn't refer to exactly the finding that settled it"), JSON.stringify(refers));
    }
    // A settlement of the wrong outcome in the finding's commit.
    const flipped = { ...run, store: run.store.map((c) => ({ ...c, records: c.records.map((x) => (x.kind === 'settled' && x.token === 'g1' ? { ...x, how: 'waiting' as const } : x)) })) };
    ok(judgeWaits(run, flipped, s).some((x) => x.startsWith('waits: g1')));
  });
});

describe('G5 round 1: unrelated play (Sol\'s round 0 review, F3)', () => {
  it('unrelated play admitted out of the clean run\'s order is refused; the lawful recovery is not', () => {
    const s = sc('unrelated', [ask(0, 'g1'), say(10, 'b1'), say(11, 'b2'), find(50, 'sub-1')]);
    const clean = waitsReference(s);
    const run = waitsReference(s, { at: 5, kind: 'killed at', down: 30 });
    deepStrictEqual(judgeWaits(clean, run, s), []);
    const swap = (c: WRun['store'][number]) => ({
      ...c,
      records: c.records.map((x) => (x.kind === 'admission' && x.token === 'b1' ? { ...x, token: 'b2' } : x.kind === 'admission' && x.token === 'b2' ? { ...x, token: 'b1' } : x)),
    });
    ok(judgeWaits(clean, { ...run, store: run.store.map(swap) }, s).includes('G5: unrelated play admitted in another order than the clean run'));
  });
});

describe('G, round 2 (Sol\'s round 1 review of M1.23ob)', () => {
  type Rec = WRun['store'][number]['records'][number];
  type Rc = Extract<Rec, { kind: 'receipt' }>;
  type Sent = WRun['trace'][number];
  // Sol's control: g1 asked at 0 (deadline 90), the engine killed at 10 and listening again at 40, the finding at 50.
  const s = sc('race', [ask(0, 'g1'), find(50, 'sub-1')]);
  const clean = waitsReference(s);
  const run = waitsReference(s, { at: 10, kind: 'killed at', down: 30 });
  const rcOf = (r: WRun, t: string) => recs(r).find((x): x is Rc => x.kind === 'receipt' && x.token === t)!;
  const withTrace = (trace: Sent[]): WRun => ({ ...run, trace });
  const g1Reply = run.trace.find((x) => x.token === 'g1' && x.what === 'reply')!;

  it('the lawful recovery and an answered status rendered from its own receipt are accepted', () => {
    deepStrictEqual(judgeWaits(clean, run, s), []);
    strictEqual(answerOf(run, 'g1'), 'found');
    const status: Sent = { at: 60, to: 'narrator', token: 'g1', what: 'status', content: `answered ${renderW(rcOf(run, 'g1'))}`, delivered: true };
    deepStrictEqual(judgeWaits(clean, withTrace([...run.trace, status]), s), []);
    // A bare status to anyone names nothing, and is accepted.
    for (const content of ['unknown', 'token-foreign']) deepStrictEqual(judgeWaits(clean, withTrace([...run.trace, { ...status, to: 'intruder', content }]), s), [], content);
  });

  it('F1: an answered status carrying another request\'s receipt, or a bare status naming the request, is refused', () => {
    const wrong: Sent = { at: 60, to: 'narrator', token: 'g1', what: 'status', content: `answered ${renderW(rcOf(run, 'sub-1'))}`, delivered: true };
    ok(judgeWaits(clean, withTrace([...run.trace, wrong]), s).includes('G2: a status answer about g1 not rendered from its own receipt'));
    const named: Sent = { ...wrong, to: 'intruder', content: `unknown ${renderW(rcOf(run, 'g1'))}` };
    ok(judgeWaits(clean, withTrace([...run.trace, named]), s).includes('G2: a status answer about g1 to intruder carries more than its status'));
  });

  it('F1: a reply sent to another party, or before its receipt was reported, is refused even when the transport lost it', () => {
    for (const delivered of [true, false]) {
      const foreign: Sent = { ...g1Reply, at: 51, to: 'intruder', delivered };
      ok(judgeWaits(clean, withTrace([...run.trace, foreign]), s).includes("G2: g1's answer sent to intruder, not its sender"), `delivered ${delivered}`);
      const early: Sent = { ...g1Reply, at: 5, delivered };
      ok(judgeWaits(clean, withTrace([early, ...run.trace]), s).includes("G2: g1 answered at 5, before its receipt's commit was reported"), `delivered ${delivered}`);
    }
  });

  it('F1: a reply lawfully lost in transit is accepted, and its resend answers it', () => {
    const lost = sc('lost reply', [{ ...ask(0, 'g1'), lose: 'reply' } as TimedInput, find(50, 'sub-1')]);
    const r = waitsReference(lost);
    ok(r.trace.some((x) => x.token === 'g1' && x.what === 'reply' && !x.delivered));
    ok(r.trace.some((x) => x.token === 'g1' && x.what === 'reply' && x.delivered));
    deepStrictEqual(judgeWaits(r, r, lost), []);
    for (const f of waitsFaults(lost)) deepStrictEqual(judgeWaits(r, waitsReference(lost, f), lost), [], JSON.stringify(f));
  });

  it('F2: after the reopening, the timer overtaking a finding that became eligible first is refused', () => {
    // Sol's mutant: the timer at 90 settles g1 *waiting*; the finding, delivered at 50 to a listening engine, commits at 100.
    const i = run.store.findIndex((c) => c.entries.some((e) => e.kind === 'found'));
    const waiting: Rc = { kind: 'receipt', token: 'g1', answer: 'waiting', batches: [1], refers: [1], reply: 'waiting' };
    const timer = { n: run.store[i]!.n, at: 90, entries: [], records: [{ kind: 'settled', token: 'g1', how: 'waiting' }, waiting] } as WRun['store'][number];
    const mine = (x: Rec) => (x.kind === 'settled' || x.kind === 'receipt') && x.token === 'g1';
    const finding = { ...run.store[i]!, n: run.store[i]!.n + 1, at: 100, records: run.store[i]!.records.filter((x) => !mine(x)) };
    const trace = run.trace.map((x) => (x.token === 'g1' ? { ...x, at: 90, content: renderW(waiting) } : { ...x, at: 100 }));
    const mutated: WRun = { ...run, store: [...run.store.slice(0, i), timer, finding], trace: [trace[1]!, trace[0]!] };
    const breaches = judgeWaits(clean, mutated, s);
    deepStrictEqual(breaches, ["G5: g1's timer, eligible at 90, taken at 90 before its finding, eligible at 50"]);
  });

  it('F2, inverse: a later finding overtaking a timer already due, with no commit begun, is refused; its lawful order is not', () => {
    const late = sc('late finding', [ask(0, 'g1'), find(95, 'sub-1')]);
    const r = waitsReference(late);
    deepStrictEqual(judgeWaits(r, r, late), []);
    strictEqual(answerOf(r, 'g1'), 'waiting');
    // The mutant: no timer commit; the finding's commit at 95 settles g1 *found*.
    const i = r.store.findIndex((c) => c.records.some((x) => x.kind === 'settled'));
    const found: Rc = { kind: 'receipt', token: 'g1', answer: 'found', batches: [1], refers: [2], reply: 'found' };
    const fc = r.store[i + 1]!;
    const store = [...r.store.slice(0, i), { ...fc, n: r.store[i]!.n, records: [...fc.records, { kind: 'settled', token: 'g1', how: 'found' }, found] } as WRun['store'][number]];
    const trace = r.trace.map((x) => (x.token === 'g1' ? { ...x, at: 95, content: renderW(found) } : x));
    // G7 (M1.23oe-r0-F4) also sees g1's records differ from the clean run with no fault to reopen a race.
    deepStrictEqual(judgeWaits(r, { ...r, store, trace }, late), ["G5: g1's finding, eligible at 95, taken at 95 before its timer, eligible at 90", "G7: g1's records differ from the clean run, with no race to permit it"]);
    // A finding begun before the deadline and reported after it is never overtaken: found, and accepted.
    const slow = sc('slow finding', [ask(0, 'g1'), find(89, 'sub-1', 'well', 5)]);
    const rs = waitsReference(slow);
    strictEqual(answerOf(rs, 'g1'), 'found');
    deepStrictEqual(judgeWaits(rs, rs, slow), []);
    // A clock stepped back before the finding makes the timer not yet due: the finding wins, and is accepted.
    const back = sc('stepped finding', [ask(0, 'g1'), { at: 95, do: 'clock', by: -30 }, find(96, 'sub-1')]);
    const rb = waitsReference(back);
    deepStrictEqual(judgeWaits(rb, rb, back), []);
  });

  it('F2: a broken writer ordering by when an item is begun is refused by G, not only by the comparison', () => {
    const s2 = sc('begun', [ask(0, 'g1'), say(80, 'b1', 15), find(85, 'sub-1')]);
    const good = waitsReference(s2);
    strictEqual(answerOf(good, 'g1'), 'found');
    deepStrictEqual(judgeWaits(good, good, s2), []);
    const bad = waitsReference(s2, undefined, 'begun-order');
    strictEqual(answerOf(bad, 'g1'), 'waiting');
    ok(judgeWaits(good, bad, s2).some((x) => x.startsWith("G5: g1's timer")), judgeWaits(good, bad, s2).join('; '));
  });
});
