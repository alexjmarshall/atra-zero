// Exercise the book checker at the actual harness-run return boundary. This
// deliberately uses a shim engine and isolated structural fixture, not an engine conformance case.
import { createHash } from 'node:crypto';
import { rejects, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { play, type Scenario } from '../support/harness-runs.ts';

const genesis = '{"campaign":"invariant-harness"}';
const moment = { day: '1495-09-16', minute: 600 };
const scenario = (broken: boolean): Scenario => ({
  schedule: { start: 1_000_000, until: 50, seed: '7', latency: [1], ties: ['store', 'time', 'input'], inputs: [], faults: [] },
  store: () => new MemoryStore(genesis),
  bookObligations: () => ({ genesis, batches: [{ commit: 1, entries: ['said'], moment }] }),
  engine: async ({ store }) => {
    const text = JSON.stringify({
      audience: { present: [{ who: 'lienhart' }] }, batch: 1, class: { close: 'alex' },
      fiction: { day: moment.day, minute: broken ? 601 : 600 }, kind: 'said',
      payload: { character: 'lienhart', player: 'alex', text: 'I wait.' },
      prev: createHash('sha256').update(genesis).digest('hex'), request: 'relay-alex-000001', seq: 1,
      writer: 'relay', written: '2026-12-05T01:00:00Z',
    });
    await store.commit({ commit: 1, row: { text: '{}' }, entries: [{ seq: 1, text }], records: [] });
  },
});
test('play checks the complete store before returning the outcome', async () => {
  strictEqual((await play(scenario(false))).store.length, 1);
  await rejects(play(scenario(true)), /P4-T17: entry 1 is later/);
});
