// M1 done line 1(a): the shared hook must fail a real harness execution
// without a caller-supplied invariant observer. No engine source is changed.
import { createHash } from 'node:crypto';
import { rejects, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import type { CommitPlan } from '../../src/core/ports/store.ts';
import { Harness, type Schedule } from '../support/harness.ts';

const genesis = '{"campaign":"hook-smoke"}';
const schedule: Schedule = { start: 1_000, until: 10, seed: '1', latency: [1],
  ties: ['store', 'time', 'input'], inputs: [], faults: [] };

function run(store: MemoryStore) {
  return new Harness({ schedule, store, engine: async ({ store }) => {
    const text = JSON.stringify({
      audience: { none: true }, batch: 1, class: 'patent',
      fiction: { day: '1495-09-16' }, kind: 'shown',
      payload: { text: 'A door.' },
      prev: createHash('sha256').update(genesis).digest('hex'),
      seq: 1, writer: 'narrator', written: '2026-12-11T00:00:00Z',
    });
    await store.commit({ commit: 1, row: { text: '{}' }, entries: [{ seq: 1, text }], records: [] });
  } }).run();
}

test('shared end hook rejects backing-store corruption without a supplied observer', async () => {
  const sound = new MemoryStore(genesis);
  await run(sound);
  strictEqual((await sound.head()).seq, 1);
  class BrokenStore extends MemoryStore {
    override async commit(plan: CommitPlan) {
      return super.commit({ ...plan, entries: plan.entries.map(e => ({
        ...e, text: e.text.replace(/"prev":"[a-f0-9]{64}"/, '"prev":"' + '0'.repeat(64) + '"'),
      })) });
    }
  }
  await rejects(run(new BrokenStore(genesis)), /P7-I1: wrong predecessor at 1/);
});
