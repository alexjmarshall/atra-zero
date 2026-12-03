import { deepStrictEqual, notDeepStrictEqual, rejects, strictEqual, throws } from 'node:assert';
import { test } from 'node:test';
import { PlanRefused, WriteFailed, type CommitPlan } from '../../src/core/ports/store.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { SeededRandomness } from '../../src/core/testing/fake-randomness.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';

const genesis = '{"genesis":{}}';
const entry = (seq: number) => ({ seq, text: `{"seq":${seq}}` });
const record = (n: number) => ({ text: `{"n":${n}}` });
// A row the test builds as the engine would; its fields are illustrative, not the engine's.
const row = (n: number) => ({ text: `{"commit":${n},"prepared":"by the engine"}` });

test('the memory store: numbering, order and as-of reads', async () => {
  const store = new MemoryStore(genesis);
  strictEqual(await store.genesis(), genesis);
  deepStrictEqual(await store.head(), { commit: 0, seq: 0 });
  deepStrictEqual(await store.commit({ commit: 1, row: row(1), entries: [entry(1), entry(2)], records: [record(0)] }), { commit: 1, seq: 2 });
  deepStrictEqual(await store.commit({ commit: 2, row: row(2), entries: [], records: [record(0), record(1)] }), { commit: 2, seq: 2 });
  deepStrictEqual(await store.commit({ commit: 3, row: row(3), entries: [entry(3)], records: [] }), { commit: 3, seq: 3 });
  const all = await store.commits(1, 3);
  deepStrictEqual(all.map((c) => c.commit), [1, 2, 3]);
  deepStrictEqual(all[1], { commit: 2, row: row(2), entries: [], records: [record(0), record(1)] });
  deepStrictEqual(all.map((c) => c.row.text), [row(1).text, row(2).text, row(3).text]);
  deepStrictEqual((await store.commits(1, 1)).map((c) => c.entries.length), [2]);
  deepStrictEqual(await store.commits(4, 3), []);
  await rejects(store.commits(1, 4), RangeError);
  await rejects(store.commits(0, 1), RangeError);
  deepStrictEqual(await store.tails(), []);
});

test('the memory store refuses a stale, gapped or empty plan, writing nothing', async () => {
  const store = new MemoryStore(genesis);
  await store.commit({ commit: 1, row: row(1), entries: [entry(1)], records: [] });
  const refused: CommitPlan[] = [
    { commit: 1, row: row(1), entries: [entry(2)], records: [] },
    { commit: 3, row: row(3), entries: [entry(2)], records: [] },
    { commit: 2, row: row(2), entries: [entry(3)], records: [] },
    { commit: 2, row: row(2), entries: [entry(2), entry(4)], records: [] },
    { commit: 2, row: row(2), entries: [], records: [] },
    { commit: 2, row: row(2), entries: [entry(2)], records: [{ text: '' }] },
    { commit: 2, row: { text: '' }, entries: [entry(2)], records: [] },
    { commit: 2, entries: [entry(2)], records: [] } as unknown as CommitPlan,
  ];
  for (const plan of refused) {
    await rejects(store.commit(plan), (e: unknown) => e instanceof PlanRefused && e instanceof WriteFailed);
    deepStrictEqual(await store.head(), { commit: 1, seq: 1 });
  }
});

test('the memory store refuses a plan with a hole or a non-object in its lists, writing nothing (M0 round 1, S6)', async () => {
  const store = new MemoryStore(genesis);
  await store.commit({ commit: 1, row: row(1), entries: [entry(1)], records: [] });
  const holeyRecords: unknown[] = [];
  holeyRecords.length = 1;
  const holeyEntries: unknown[] = [entry(2)];
  holeyEntries.length = 2;
  const refused = [
    { commit: 2, row: row(2), entries: [], records: holeyRecords },
    { commit: 2, row: row(2), entries: holeyEntries, records: [] },
    { commit: 2, row: row(2), entries: [entry(2)], records: [null] },
    { commit: 2, row: row(2), entries: [entry(2)], records: { length: 1, 0: record(0) } },
    { commit: 2.5, row: row(2), entries: [entry(2)], records: [] },
  ] as unknown as CommitPlan[];
  for (const plan of refused) {
    await rejects(store.commit(plan), (e: unknown) => e instanceof PlanRefused && e instanceof WriteFailed);
    deepStrictEqual(await store.head(), { commit: 1, seq: 1 });
  }
  deepStrictEqual((await store.commits(1, 1)).length, 1);
});

test('the memory store keeps what it was given, not the caller\'s arrays', async () => {
  const store = new MemoryStore(genesis);
  const entries = [entry(1)];
  await store.commit({ commit: 1, row: row(1), entries, records: [] });
  entries.push(entry(2));
  const [stored] = await store.commits(1, 1);
  strictEqual(stored?.entries.length, 1);
  strictEqual(Object.isFrozen(stored), true);
});

test('the store keeps the row it was given, exactly, and builds none (pin 1)', async () => {
  const store = new MemoryStore(genesis);
  // Text no store would synthesise: unsorted keys and a field the store can't know.
  const supplied = { text: '{"z":1,"commit":1,"a":"\\u00e9"}' };
  await store.commit({ commit: 1, row: supplied, entries: [entry(1)], records: [record(0)] });
  const [stored] = await store.commits(1, 1);
  strictEqual(stored?.row.text, supplied.text);
  strictEqual(Object.isFrozen(stored?.row), true);
});

test('a plan is taken whole at the call: write, await, write leaves nothing written late (pin 1)', async () => {
  const store = new MemoryStore(genesis);
  const entries = [entry(1)];
  const records = [record(0)];
  const mutableRow = { text: row(1).text };
  const pending = store.commit({ commit: 1, row: mutableRow, entries, records });
  // The caller goes on writing after the call and before the commit resolves.
  entries.push(entry(2));
  records.push(record(1));
  mutableRow.text = '{"late":true}';
  await pending;
  entries.push(entry(3));
  deepStrictEqual(await store.head(), { commit: 1, seq: 1 });
  deepStrictEqual(await store.commits(1, 1), [{ commit: 1, row: row(1), entries: [entry(1)], records: [record(0)] }]);
  // A refused plan writes nothing, and its rejection reaches the caller that awaits it.
  const refused = store.commit({ commit: 1, row: row(1), entries: [entry(2)], records: [] });
  await rejects(refused, PlanRefused);
  deepStrictEqual(await store.head(), { commit: 1, seq: 1 });
});

test('a plan whose getter commits another is refused as stale: the head is read after the copy (M0.F1.1 round 1)', async () => {
  const store = new MemoryStore(genesis);
  let inner: Promise<unknown> | undefined;
  const outer = {
    commit: 1,
    get row() {
      // Caller code run while the store copies the plan: it commits first.
      inner ??= store.commit({ commit: 1, row: row(1), entries: [entry(1)], records: [] });
      return { text: '{"outer":true}' };
    },
    entries: [entry(1)],
    records: [],
  } as CommitPlan;
  await rejects(store.commit(outer), PlanRefused);
  await inner;
  deepStrictEqual(await store.head(), { commit: 1, seq: 1 });
  deepStrictEqual(await store.commits(1, 1), [{ commit: 1, row: row(1), entries: [entry(1)], records: [] }]);
});

test('the fake clock moves only when told, back as well as forward', () => {
  const clock = new FakeClock(1_000);
  strictEqual(clock.now(), 1_000);
  clock.advance(60_000);
  strictEqual(clock.now(), 61_000);
  clock.advance(-120_000);
  strictEqual(clock.now(), -59_000);
  clock.set(5);
  strictEqual(clock.now(), 5);
  throws(() => clock.set(1.5), RangeError);
  throws(() => clock.advance(Number.NaN), RangeError);
});

test('seeded randomness repeats from its seed and differs between seeds', () => {
  const a = new SeededRandomness(42n).bytes(37);
  strictEqual(a.length, 37);
  deepStrictEqual(new SeededRandomness(42n).bytes(37), a);
  notDeepStrictEqual(new SeededRandomness(43n).bytes(37), a);
  const r = new SeededRandomness(42n);
  deepStrictEqual([...r.bytes(8), ...r.bytes(8)], [...new SeededRandomness(42n).bytes(16)]);
  strictEqual(new SeededRandomness(0n).bytes(0).length, 0);
});
