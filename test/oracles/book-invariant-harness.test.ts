// Exercise the book checker at the actual harness-run return boundary. This
// deliberately uses a shim engine and isolated structural fixture, not an engine conformance case.
import { createHash } from 'node:crypto';
import { ok, rejects, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { play, rehearse, resumes, type Scenario } from '../support/harness-runs.ts';

const genesis = '{"campaign":"invariant-harness"}';
const moment = { day: '1495-09-16', minute: 600 };
const scenario = (broken: boolean): Scenario => ({
  shim: true,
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

// Two independent arrivals, with a quiescent checkpoint between them. The
// broken engine writes a bad prev only when started from a nonempty store.
const sender = { party: 'relay', campaign: 'invariant-harness', player: 'alex' } as const;
function resumedScenario(broken: boolean, different = false): Scenario {
  return {
    shim: true,
    schedule: { start: 1_000_000, until: 100, seed: '7', latency: [1, 1], ties: ['store', 'time', 'input'], faults: [],
      inputs: [10, 40].map((at, n) => ({ at, kind: 'arrival' as const, arrival: {
        kind: 'request' as const, sender, generation: 1, token: 'relay-alex-00000' + (n + 1), operation: 'message', payload: '{}',
      } })) },
    store: () => new MemoryStore(genesis),
    bookObligations: () => ({ genesis, batches: [1, 2].map(commit => ({ commit, entries: ['said'], moment })) }),
    engine: async ({ store, transport }) => {
      const resumed = (await store.head()).commit > 0;
      transport.serve({ connected: () => undefined, arrive: async () => {
        const head = await store.head();
        const seq = head.seq + 1;
        const prior = head.commit === 0 ? genesis : (await store.commits(head.commit, head.commit))[0]!.entries[0]!.text;
        const text = JSON.stringify({
          audience: { present: [{ who: 'lienhart' }] }, batch: seq, class: { close: 'alex' },
          fiction: moment, kind: 'said', payload: { character: 'lienhart', player: 'alex', text: different && resumed ? 'Different.' : 'I wait.' },
          prev: createHash('sha256').update(broken && resumed ? genesis : prior).digest('hex'),
          request: 'relay-alex-00000' + seq, seq, writer: 'relay', written: '2026-12-05T01:00:00Z',
        });
        await store.commit({ commit: head.commit + 1, row: { text: '{}' }, entries: [{ seq, text }], records: [] });
        return { kind: 'reply', body: '{}' };
      } });
    },
  };
}
test('P7-I1 failure from resumed play propagates through resumes and rehearse', async () => {
  const sound = await rehearse(resumedScenario(false));
  const checkpoint = sound.checkpoints.find(c => c.store.length === 1);
  ok(checkpoint, 'a quiescent checkpoint between the two writes');
  const broken = resumedScenario(true);
  strictEqual((await play(broken)).store.length, 2);
  await rejects(resumes(broken, checkpoint, sound.clean), /P7-I1: wrong predecessor at 2/);
  await rejects(rehearse(broken), /P7-I1: wrong predecessor at 2/);
});
test('an invariant-valid but different resumed run still invalidates checkpoints', async () => {
  const sound = await rehearse(resumedScenario(false));
  const checkpoint = sound.checkpoints.find(c => c.store.length === 1);
  ok(checkpoint);
  strictEqual(await resumes(resumedScenario(false, true), checkpoint, sound.clean), false);
  strictEqual((await rehearse(resumedScenario(false, true))).checkpoints.length, 0);
});
