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
    ok(breaches.some((x) => x === "waits: g2 left open by its finding's commit"));
    // Where the fault reopened a race (a wait open across it), a batch it can't reach is still the clean run's.
    const reopened = waitsReference(s, { at: 20, kind: 'killed at', down: 120 });
    deepStrictEqual(judgeWaits(clean, reopened, s), []);
    const lost = { ...reopened, store: reopened.store.map((c) => ({ ...c, entries: c.entries.filter((e) => e.kind !== 'found') })) };
    ok(judgeWaits(clean, lost, s).includes('G5: a batch or an admission beyond the race the fault reopened'));
  });
});
