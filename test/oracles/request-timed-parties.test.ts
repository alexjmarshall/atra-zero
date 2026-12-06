// R, part 7 (M1.23og): part 4's outboxes on part 2's timed transport, so an item sent while the engine is down is
// held, or lost and reconciled, when it listens again; every single fault with downtimes of 30 and 120 seconds, then
// every boundary of its recovery faulted once, judged by G. Expected values are worked from Part 8, sections 6, 12 and
// 13, by hand.
import { describe, it } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { judgeParties } from './request-parties-reference.ts';
import {
  judgeTimed, recoveryTimedFaults, timedFaults, timedPartiesReference, type TFault, type TInput, type TRun, type TSchedule,
} from './request-timed-parties-reference.ts';

const say = (at: number, sender: string, token: string, payload: string, malformed?: boolean): TInput =>
  ({ at, do: 'submit', item: { sender, token, operation: 'message', payload, ...(malformed ? { malformed } : {}) } });
const release = (at: number, token: string): TInput => ({ at, do: 'submit', item: { sender: 'steward', token, operation: 'release', payload: 'finding 4' } });

// Two players and the steward, items close enough together that a downtime of 30 or 120 seconds spans several, and a
// change of the world inside every downtime that follows the steward's first release.
const inputs: readonly TInput[] = [
  say(10, 'barbara', 'b-1', 'I follow.'),
  release(20, 's-1'),
  say(25, 'lienhart', 'l-1', 'I pay.'),
  { at: 30, do: 'world', releasable: true },
  say(40, 'barbara', 'b-2', '“Halt, he said.', true),
  release(50, 's-2'),
  say(60, 'lienhart', 'l-2', 'I leave.'),
];
const lose: TSchedule = { name: 'lose', inputs, whileDown: 'lose' };
const hold: TSchedule = { name: 'hold', inputs, whileDown: 'hold' };
const schedules = [lose, hold];

const order = (r: TRun) => r.store.flatMap((c) => c.records.flatMap((x) => (x.kind === 'admission' ? [x.token] : [])));
const answers = (r: TRun) => Object.fromEntries(Object.values(r.outboxes).flat().map((i) => [i.token, `${i.state} ${i.receipt?.reply}`]));

describe('R, part 7: outboxes on the timed transport (M1.23og)', () => {
  it('a clean run takes every item at its instant, in the order made durable', () => {
    for (const s of schedules) {
      const clean = timedPartiesReference(s);
      deepStrictEqual(order(clean), ['b-1', 's-1', 'l-1', 'b-2', 's-2', 'l-2'], s.name);
      deepStrictEqual(answers(clean), {
        'b-1': 'taken said', 's-1': 'refused release-pending', 'l-1': 'taken said',
        'b-2': 'refused quotation-malformed', 's-2': 'taken granted', 'l-2': 'taken said',
      }, s.name);
      deepStrictEqual(judgeTimed(clean, clean, s), [], s.name);
      strictEqual(clean.downs.length, 0);
    }
  });

  it('killed at 15 for 30 seconds: what is submitted while down is held, or sent and lost, then reconciled in the order made durable', () => {
    const f: TFault = { kind: 'killed at', at: 15, down: 30 };
    for (const s of schedules) {
      const r = timedPartiesReference(s, [f]);
      deepStrictEqual(r.downs.map((d) => [d.from, d.to]), [[15, 45]], s.name);
      // s-1, l-1 and b-2 (at 20, 25 and 40) wait on their devices; at 45 they reach the engine in that order.
      deepStrictEqual(r.heldItems.map((i) => `${i.sender} ${i.seq}`), ['steward 1', 'lienhart 1', 'barbara 2'], s.name);
      deepStrictEqual(order(r), ['b-1', 's-1', 'l-1', 'b-2', 's-2', 'l-2'], s.name);
      // s-1 reaches the engine at 45, after the world changed at 30: it is granted (the race the fault reopened).
      strictEqual(answers(r)['s-1'], 'taken granted', s.name);
      const sentWhileDown = r.trace.filter((m) => r.downs.some((d) => m.ev > d.evFrom && m.ev <= d.evTo!));
      if (s.whileDown === 'hold') strictEqual(sentWhileDown.length, 0);
      else ok(sentWhileDown.length > 0 && sentWhileDown.every((m) => !m.delivered && m.what === 'question'), 'lose: status questions sent and lost');
      deepStrictEqual(judgeTimed(timedPartiesReference(s), r, s), [], s.name);
    }
  });

  it('every single fault, with downtimes of 30 and 120 seconds, is judged lawful (G)', () => {
    for (const s of schedules) {
      const clean = timedPartiesReference(s);
      const fs = timedFaults(s);
      ok(fs.length > 150, `${s.name}: ${fs.length} faults`);
      let held = 0;
      for (const f of fs) {
        const r = timedPartiesReference(s, [f]);
        strictEqual(r.fired, 1, `${s.name} ${JSON.stringify(f)} fell`);
        deepStrictEqual(judgeTimed(clean, r, s), [], `${s.name} ${JSON.stringify(f)}`);
        if (r.heldItems.length > 0) held += 1;
      }
      ok(held > 50, `${s.name}: items held across a downtime in ${held} runs`);
    }
  });

  it('every boundary of each single fault\'s recovery, faulted once, is judged lawful (G1\'s second fault)', () => {
    for (const s of schedules) {
      const clean = timedPartiesReference(s);
      let seconds = 0;
      for (const first of timedFaults(s, [30])) {
        for (const second of recoveryTimedFaults(s, first)) {
          const r = timedPartiesReference(s, [first, second]);
          deepStrictEqual(judgeTimed(clean, r, s), [], `${s.name} ${JSON.stringify(first)} then ${JSON.stringify(second)}`);
          if (r.fired === 2) seconds += 1;
        }
      }
      ok(seconds > 500, `${s.name}: ${seconds} second faults fell`);
    }
  });

  it('a second engine kill while the first recovery is taken up keeps the engine down again, and the items wait again', () => {
    const first: TFault = { kind: 'killed at', at: 15, down: 30 };
    const r1 = timedPartiesReference(lose, [first]);
    // The reopening's opening is the first store call of the recovery; the next serves s-1.
    const second: TFault = { kind: 'killed', commit: r1.recovery!.from.calls + 2, moment: 'before', down: 120 };
    const r = timedPartiesReference(lose, [first, second]);
    deepStrictEqual(r.downs.map((d) => [d.from, d.to]), [[15, 45], [45, 165]]);
    deepStrictEqual(order(r), ['b-1', 's-1', 'l-1', 'b-2', 's-2', 'l-2']);
    deepStrictEqual(judgeTimed(timedPartiesReference(lose), r, lose), []);
  });

  it('has teeth: broken parties, and a run that commits or delivers while the engine is down', () => {
    for (const broken of ['new-token', 'drop-pending'] as const) {
      const clean = timedPartiesReference(lose);
      const caught = timedFaults(lose, [30]).some((f) => judgeTimed(clean, timedPartiesReference(lose, [f], broken), lose).length > 0);
      ok(caught, `${broken} caught`);
    }
    // A party reorders only items open together: two held across a downtime of 120 seconds, and a party killed in the
    // recovery that takes them up.
    {
      const clean = timedPartiesReference(lose);
      const caught = timedFaults(lose, [120]).filter((f) => 'down' in f).some((first) =>
        recoveryTimedFaults(lose, first, [120]).some((second) => judgeTimed(clean, timedPartiesReference(lose, [first, second], 'reorder'), lose).length > 0));
      ok(caught, 'reorder caught');
    }
    const clean = timedPartiesReference(lose);
    const r = timedPartiesReference(lose, [{ kind: 'killed at', at: 15, down: 30 }]);
    const d = r.downs[0]!;
    const inside = d.evFrom + 1;
    const delivered = { ...r, trace: r.trace.map((m) => (m.ev > d.evFrom && m.ev <= d.evTo! ? { ...m, delivered: true } : m)) };
    ok(judgeTimed(clean, delivered, lose).some((x) => x.includes('delivered while the engine was down')));
    const committed = { ...r, commits: [...r.commits, { n: 99, ev: inside, reported: true, at: 20 }] };
    ok(judgeTimed(clean, committed, lose).some((x) => x.includes('made while the engine was down')));
    ok(judgeTimed(clean, r, hold).some((x) => x.includes('while the engine was down, holding')));
    // A held release judged against the clean run's world, not the world at its admission, is a breach.
    const stale = { ...r, store: r.store.map((c) => ({ ...c, records: c.records.map((x) => (x.kind === 'receipt' && x.token === 's-1' ? { ...x, answer: 'refused' as const, reply: 'release-pending' } : x)) })) };
    ok(judgeTimed(clean, stale, lose).some((x) => x.startsWith('G5:')));
    // Part 4's judge alone, blind to time, would call the raced release a breach of G5: the fault reopened its race.
    ok(judgeParties({ ...clean, fell: [], commits: clean.commits }, { ...r, fell: [], commits: r.commits }).some((x) => x.startsWith('G5:')));
  });
});
