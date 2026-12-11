// Actual harness observer controls, not full scenario or invariant coverage.
import { deepStrictEqual, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import { Harness, type Observed, type Schedule } from '../support/harness.ts';
import type { DurablePoint } from '../support/invariant-history.ts';
import { checkAppendOnlyHistory } from './m1-boundary-invariants.ts';
import { checkReportOrder } from './m1-report-observer.ts';

const schedule: Schedule = { start: 1_000, until: 10, seed: '1', latency: [1, 1],
  ties: ['store', 'time', 'input'], inputs: [], faults: [] };
const plan = (n: number): StoredCommit => ({ commit: n, row: { text: '{}' },
  entries: [{ seq: n, text: '{}' }], records: [] });
const isReport = (e: Observed): e is Extract<Observed, { kind: 'boundary' }> =>
  e.kind === 'boundary' && e.boundary.class === 'store' && e.boundary.moment === 'reported';

async function observed(kill = false) {
  const points: DurablePoint[] = [];
  const h = new Harness({ schedule, store: new MemoryStore('{}'),
    durableAudit: p => { points.push(p); },
    engine: async ({ store }) => {
      if (kill) await Promise.all([store.commit(plan(1)), store.commit(plan(2))]);
      else { await store.commit(plan(1)); await store.commit(plan(2)); }
    },
    decide: b => kill && b.class === 'store' && b.moment === 'in the store' && b.ordinal === 4
      ? { killed: true, present: true } : 'go' });
  await h.run();
  return { events: h.events, points };
}

test('O4(a): each actual report carries the exact store head, not a trace-derived number', async () => {
  const { events, points } = await observed();
  deepStrictEqual(events.filter(isReport).map(e => e.reported), [{ commit: 1, seq: 1 }, { commit: 2, seq: 2 }]);
  deepStrictEqual(checkReportOrder(events).map(p => p.head), [{ commit: 1, seq: 1 }, { commit: 2, seq: 2 }]);
  checkAppendOnlyHistory(events, points);
  const missing = events.map(e => isReport(e) ? { at: e.at, engine: e.engine, kind: e.kind, boundary: e.boundary } : e);
  throws(() => checkAppendOnlyHistory(missing, points), /P9-I1: missing or invalid actual store report identity/);
  const wrong = events.map(e => isReport(e) && e.reported?.commit === 1 ? { ...e, reported: { commit: 2, seq: 1 } } : e);
  throws(() => checkAppendOnlyHistory(wrong, points), /P8-I1: report names a different durable commit/);
  const wrongSeq = events.map(e => isReport(e) && e.reported?.commit === 1 ? { ...e, reported: { commit: 1, seq: 2 } } : e);
  throws(() => checkAppendOnlyHistory(wrongSeq, points), /P8-I1: reported head differs from actual durable head/);
});

test('O4(a): two durable writes before their reports are caught, even with correct report identities', async () => {
  const { events, points } = await observed();
  const first = events.findIndex(isReport);
  const second = events.findLastIndex(e => e.kind === 'commit');
  const broken = [...events.slice(0, first), ...events.slice(first + 1, second + 1),
    events[first]!, ...events.slice(second + 1)];
  throws(() => checkAppendOnlyHistory(broken, points), /P8-I1: multiple durable writes before a report in one life/);
  throws(() => checkReportOrder([...events, events[first]!]), /P8-I1: report without an outstanding write/);
});

test('O4(a): a present kill may leave two physical writes and no report', async () => {
  const { events, points } = await observed(true);
  deepStrictEqual(events.filter(e => e.kind === 'commit').map(e => e.commit.commit), [1, 2]);
  deepStrictEqual(events.filter(isReport), []);
  deepStrictEqual(checkReportOrder(events), []);
  checkAppendOnlyHistory(events, points);
});
