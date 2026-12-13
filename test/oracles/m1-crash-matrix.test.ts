import { deepStrictEqual, equal, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { continuation, faultsAt, reached } from './m1-crash-matrix.ts';
import type { Boundary, Observed } from '../support/harness.ts';

const boundary = (ordinal: number, cls: Boundary['class'], moment: string): Boundary =>
  ({ ordinal, class: cls, moment });
const observed = (b: Boundary, engine = 1): Observed =>
  ({ kind: 'boundary', boundary: b, engine, at: 0 });

test('M1.25o: legal faults at the recorded boundaries, including operational time', () => {
  const b = boundary(1, 'store', 'in the store');
  equal(faultsAt(b, false).length, 3);
  const timed = faultsAt(b, true);
  equal(timed.length, 15);
  for (const down of [0, 30_000, 120_000]) {
    for (const step of down === 0 ? [0] : [0, -60_000, 60_000]) {
      for (const present of [false, true]) {
        deepStrictEqual(timed.filter(f => typeof f.verdict === 'object' &&
          f.verdict.down === down && f.verdict.step === step && f.verdict.present === present),
          [{ boundary: b, verdict: { killed: true, present, down, step } }]);
      }
    }
  }
  deepStrictEqual(timed.filter(f => f.verdict === 'write failed'), [{ boundary: b, verdict: 'write failed' }]);
  const status = { ...boundary(2, 'arrive', 'arrived'), message: 'status question' };
  equal(faultsAt(status, false).length, 1);
  const sent = { ...boundary(3, 'send', 'sent'), message: 'status answer' };
  deepStrictEqual(faultsAt(sent, false).map(f => f.verdict), [
    { killed: true, present: false, down: 0, step: 0 }, 'lost']);
  const party = { ...boundary(4, 'party', 'outbox sent'), party: 'table' };
  deepStrictEqual(faultsAt(party, false, false).map(f => f.verdict), ['party killed', 'lost']);
});

test('M1.25o: coverage rejects a missing, wrong or duplicate boundary and an unreached fault', () => {
  const b = { ...boundary(1, 'arrive', 'arrived'), message: 'status question' };
  const f = faultsAt(b, false)[0]!;
  const events = [observed(b)];
  const recorded = JSON.stringify({ faults: [f] });
  reached(events, recorded, [f]);
  throws(() => reached([], recorded, [f]), /actual fault boundary/);
  throws(() => reached([observed({ ...b, message: 'request' })], recorded, [f]), /actual fault boundary/);
  throws(() => reached([...events, ...events], recorded, [f]), /actual fault boundary/);
  throws(() => reached(events, JSON.stringify({ faults: [] }), [f]), /actual fault schedule/);
  throws(() => reached(events, JSON.stringify({ faults: [f, f] }), [f, f]), /distinct/);
});

test('M1.25o: second faults use the actual recovery, including new boundaries and parties acting while down', () => {
  const first = faultsAt(boundary(1, 'store', 'in the store'), true)[2]!;
  const party = { ...boundary(2, 'party', 'outbox durable'), party: 'table' };
  const recovery = boundary(3, 'opening', 'acquired');
  const replay = { ...boundary(4, 'arrive', 'arrived'), message: 'status question' };
  const events = [observed(first.boundary), observed(party), observed(recovery, 2), observed(replay, 2)];
  const second = continuation(events, first, false);
  deepStrictEqual(second, [
    { boundary: party, verdict: 'party killed' },
    ...faultsAt(recovery, false), ...faultsAt(replay, false)]);
  throws(() => continuation(events.slice(1), first, false), /missing first fault/);
});
