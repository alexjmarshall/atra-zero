// M1 done line 1(a): the shared hook must fail a real harness execution
// without a caller-supplied invariant observer. No engine source is changed.
import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';
import { rejects, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import type { CommitPlan } from '../../src/core/ports/store.ts';
import { administrativeOpening } from './durability-invariants.ts';
import { Harness, type Ports, type Schedule } from '../support/harness.ts';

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

const release = 'ab'.repeat(32);
const admin = administrativeOpening([], release);
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const shown = (commit: number): CommitPlan => {
  const text = canonicalize({ audience: { none: true }, batch: 1, class: 'patent', fiction: { day: '1495-09-16' },
    kind: 'shown', payload: { text: 'A door.' }, prev: digest(genesis), seq: 1, writer: 'narrator', written: '2026-12-11T00:00:00Z' })!;
  return { commit, entries: [{ seq: 1, text }], records: [], row: { text: canonicalize({ commit, entries: [digest(text)], records: [] })! } };
};
const opened = (engine: (ports: Ports) => Promise<void>, scripted = true, faults: Schedule['faults'] = []) =>
  new Harness({ schedule: { ...schedule, faults }, store: new MemoryStore(genesis), engine,
    ...(scripted ? { openings: { release: () => release } } : {}) }).run();
const sound = async (p: Ports) => {
  await p.store.commit(admin);
  p.opening('rebuilt'); p.opening('phase 2 ended'); p.opening('open');
};

test('the shared hook judges each opening a run makes, and tells no opening from missing evidence (P8-I2)', async () => {
  await opened(sound);
  const refused: [string, (p: Ports) => Promise<void>, RegExp, boolean?][] = [
    // Sol's round-1 write: accepted at commit 1 before this hook.
    ['fiction in place of the administrative commit', async p => {
      p.opening('acquired'); p.opening('checked');
      await p.store.commit(shown(1));
      p.opening('rebuilt'); p.opening('phase 2 ended'); p.opening('open');
    }, /P8-I2: wrong interrupted phase 1/],
    ['fiction before the rebuild', async p => {
      await p.store.commit(admin); await p.store.commit(shown(2));
      p.opening('rebuilt'); p.opening('phase 2 ended');
    }, /P8-I2: a second write before the rebuild/],
    ['fiction in phase 2, which owes nothing', async p => {
      await p.store.commit(admin); p.opening('rebuilt');
      await p.store.commit(shown(2)); p.opening('phase 2 ended');
    }, /P8-I2/],
    ['no mark at all', async p => { await p.store.commit(admin); }, /P8-I2: the last opening is incomplete, or its marks are missing/],
    ['phase 2 never ended', async p => { await p.store.commit(admin); p.opening('rebuilt'); }, /P8-I2: the last opening is incomplete/],
    ['never marked open', async p => { await p.store.commit(admin); p.opening('rebuilt'); p.opening('phase 2 ended'); },
      /P8-I2: the last opening is incomplete/],
    ['an opening with no script', sound, /P8-I2: missing independent opening obligation/, false],
    ['marks with no script and no opening record', async p => { await p.store.commit(shown(1)); p.opening('rebuilt'); },
      /P8-I2: missing independent opening obligation/, false],
  ];
  for (const [name, engine, why, scripted] of refused) await rejects(opened(engine, scripted), why, name);
});

test('the shared hook judges the opening a restart cuts, at the restart', async () => {
  const cut = { boundary: { class: 'store', moment: 'reported', ordinal: 3 }, verdict: { killed: true, present: false, down: 0 } } as const;
  const second = async (p: Ports) => {
    const before = await p.store.commits(1, (await p.store.head()).commit);
    await p.store.commit(administrativeOpening(before, release));
    p.opening('rebuilt'); p.opening('phase 2 ended'); p.opening('open');
  };
  await opened(second, true, [cut]);
  await rejects(opened(async p => {
    if ((await p.store.head()).commit === 0) { await p.store.commit(shown(1)); return; }
    await second(p);
  }, true, [cut]), /P8-I2: wrong interrupted phase 1/);
});
