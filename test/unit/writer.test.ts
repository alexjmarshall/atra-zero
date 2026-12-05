import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BatchRefused, ChainReader, type EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { RecordRefused, requestDigest, type RecordDraft } from '../../src/core/ledger.ts';
import { WriteFailed, type CommitPlan, type Head, type Store } from '../../src/core/ports/store.ts';
import { commitRow, rowMatches } from '../../src/core/row.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter, EngineFault, WriterClosed, WriterKilled, type WriteOrder } from '../../src/core/writer.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = canonicalJson({ campaign: 'a test of the writer' });
const secrets = conformanceSecrets();
const WRITTEN = '2026-12-05T09:00:00Z';
const TOKEN = 'abcdefghijklmnop';
const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

const said: EntryDraft = {
  kind: 'said',
  writer: 'relay',
  class: { close: 'alex' },
  audience: { present: [{ who: 'lienhart' }] },
  fiction: { day: '1495-09-16', minute: 600 },
  payload: { player: 'alex', character: 'lienhart', text: 'I look up from the press.' },
};
const world = (what: string): EntryDraft => ({
  kind: 'world', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: { day: '1495-09-16' }, payload: { what, fields: {} },
});
const admission = (token: string): RecordDraft => ({
  kind: 'admission', token, sender: { party: 'relay', campaign: 'p05', player: 'alex' }, generation: 1, operation: 'message',
  digest: requestDigest('message', { text: 'I look up.' }), request: { text: 'I look up.' },
});
const receipt = (token: string, as_of: number, batches: number[]): RecordDraft => ({ kind: 'receipt', token, generation: 1, as_of, answer: 'wrote', batches });
const opening: RecordDraft = { kind: 'opening', generation: 1, life: 1, release: 'ab'.repeat(32) };
const message = (token = TOKEN, at = 1): WriteOrder => ({ entries: [said], request: token, records: [admission(token), receipt(token, at, [at])], written: WRITTEN });

/** A store that does what its inner store does, but lets a test step in at the commit. */
class Stepping implements Store {
  readonly inner: MemoryStore;
  step: (plan: CommitPlan, inner: MemoryStore) => Promise<Head> = (plan, inner) => inner.commit(plan);
  plans: CommitPlan[] = [];
  constructor(inner = new MemoryStore(genesis)) { this.inner = inner; }
  genesis() { return this.inner.genesis(); }
  head() { return this.inner.head(); }
  commits(from: number, to: number) { return this.inner.commits(from, to); }
  tails() { return this.inner.tails(); }
  commit(plan: CommitPlan): Promise<Head> { this.plans.push(plan); return this.step(plan, this.inner); }
}

test('a batch with its records is one commit: chained, the token on the first entry, records at the batch end, a rebuildable row', async () => {
  const store = new MemoryStore(genesis);
  const writer = await BookWriter.open({ store, schemas, secrets });
  const first = await writer.write({ records: [opening], written: WRITTEN });
  strictEqual(first.commit, 1);
  deepStrictEqual(first.entries, []);
  deepStrictEqual(JSON.parse(first.records[0]!.text).position, { commit: 1, at: 0, n: 0 });

  const two = await writer.write({ entries: [said, world('time')], request: TOKEN, records: [admission(TOKEN), receipt(TOKEN, 2, [1])], written: WRITTEN });
  strictEqual(two.commit, 2);
  deepStrictEqual(two.entries.map((e) => e.seq), [1, 2]);
  const [a, b] = two.entries.map((e) => JSON.parse(e.text) as Record<string, unknown>);
  strictEqual(a!.prev, sha(genesis));
  strictEqual(a!.request, TOKEN);
  strictEqual(b!.request, undefined);
  strictEqual(b!.batch, 1);
  deepStrictEqual(two.records.map((r) => JSON.parse(r.text).position), [{ commit: 2, at: 2, n: 0 }, { commit: 2, at: 2, n: 1 }]);
  deepStrictEqual(two.head, { seq: 2, digest: sha(two.entries[1]!.text) });

  const stored = await store.commits(1, 2);
  deepStrictEqual(stored.map((c) => c.entries), [first.entries, two.entries]);
  deepStrictEqual(stored.map((c) => c.records), [first.records, two.records]);
  ok(stored.every(rowMatches), 'each row is rebuilt from its commit alone');
  deepStrictEqual(JSON.parse(stored[1]!.row.text), { commit: 2, entries: [[1, sha(two.entries[0]!.text)], [2, sha(two.entries[1]!.text)]], records: two.records.map((r) => sha(r.text)) });
  deepStrictEqual(new ChainReader(genesis, schemas).read(stored.flatMap((c) => c.entries)), { match: true, head: two.head });
});

test('a row differs whenever an entry, a record or the number differs, and a forged row is told apart', () => {
  const e = [{ seq: 1, text: '{"seq":1}' }], r = [{ text: '{"n":0}' }];
  const base = commitRow(1, e, r).text;
  ok(base !== commitRow(2, e, r).text);
  ok(base !== commitRow(1, [{ seq: 1, text: '{"seq":2}' }], r).text);
  ok(base !== commitRow(1, e, [{ text: '{"n":1}' }]).text);
  ok(base !== commitRow(1, [], [...r, ...[{ text: '{"seq":1}' }]]).text, 'an entry is not a record');
  strictEqual(rowMatches({ commit: 1, row: { text: base }, entries: e, records: r }), true);
  strictEqual(rowMatches({ commit: 1, row: { text: '{"commit":1,"entries":1,"records":1}' }, entries: e, records: r }), false);
});

test('a writer opened on a store that already holds commits continues its chain and numbering', async () => {
  const store = new MemoryStore(genesis);
  const one = await BookWriter.open({ store, schemas, secrets });
  await one.write(message());
  await one.write({ records: [opening], written: WRITTEN });
  const two = await BookWriter.open({ store, schemas, secrets });
  deepStrictEqual(two.head, one.head);
  const next = await two.write({ entries: [world('time')], written: WRITTEN });
  strictEqual(next.commit, 3);
  strictEqual(JSON.parse(next.entries[0]!.text).prev, one.head.chain.digest);
  strictEqual(new ChainReader(genesis, schemas).read((await store.commits(1, 3)).flatMap((c) => c.entries)).match, true);
});

test('writes are taken one at a time, in the order asked; none resolves before the store reports it durable', async () => {
  const store = new Stepping();
  const gates: (() => void)[] = [];
  store.step = (plan, inner) => new Promise<void>((done) => gates.push(done)).then(() => inner.commit(plan));
  const writer = await BookWriter.open({ store, schemas, secrets });
  const settled: number[] = [];
  const a = writer.write(message('aaaaaaaaaaaaaaaa', 1)).then((w) => { settled.push(w.commit); return w; });
  const b = writer.write({ entries: [world('time')], written: WRITTEN }).then((w) => { settled.push(w.commit); return w; });
  await new Promise((r) => setTimeout(r, 10));
  strictEqual(store.plans.length, 1, 'the second commit is not built until the first is durable');
  deepStrictEqual(settled, [], 'nothing resolves before the store reports');
  gates.shift()!();
  await a;
  deepStrictEqual(settled, [1]);
  await new Promise((r) => setTimeout(r, 10));
  strictEqual(store.plans.length, 2);
  strictEqual(store.plans[1]!.commit, 2);
  gates.shift()!();
  strictEqual((await b).entries[0]!.seq, 2);
  deepStrictEqual(settled, [1, 2]);
});

test('a batch or record that cannot be built writes nothing, and the writer goes on', async () => {
  const store = new Stepping();
  const writer = await BookWriter.open({ store, schemas, secrets });
  await rejects(writer.write({ entries: [{ ...said, kind: 'nonsense' as never }], written: WRITTEN }), BatchRefused);
  await rejects(writer.write({ entries: [said], request: TOKEN, records: [{ kind: 'admission' } as never], written: WRITTEN }), RecordRefused);
  await rejects(writer.write({ written: WRITTEN }), RangeError);
  await rejects(writer.write({ entries: [{ ...said, payload: { ...said.payload, text: Number.NaN } }], request: TOKEN, written: WRITTEN }), /not a JSON number/);
  await rejects(writer.write({ entries: [{ ...said, payload: { ...said.payload, when: new Date(0) as never } }], request: TOKEN, written: WRITTEN }), /is not JSON/);
  await rejects(writer.write({ records: [opening], request: TOKEN, written: WRITTEN }), RangeError);
  strictEqual(store.plans.length, 0);
  strictEqual(writer.state, 'open');
  strictEqual((await writer.write(message())).commit, 1);
});

test('a known failed write commits nothing, is answered engine-fault, and the writer takes nothing until reopened', async () => {
  const store = new Stepping();
  const writer = await BookWriter.open({ store, schemas, secrets });
  await writer.write({ records: [opening], written: WRITTEN });
  store.step = async () => { throw new WriteFailed('disk full'); };
  const fault = await writer.write(message('aaaaaaaaaaaaaaaa', 1)).then(() => undefined, (e: unknown) => e);
  ok(fault instanceof EngineFault);
  strictEqual(fault.status, 'engine-fault');
  strictEqual(writer.state, 'reopen');
  store.step = (plan, inner) => inner.commit(plan);
  await rejects(writer.write(message()), WriterClosed);
  strictEqual(store.plans.length, 1 + 1, 'the refused write never reached the store');
  await writer.reopen();
  strictEqual(writer.state, 'open');
  const again = await writer.write(message('aaaaaaaaaaaaaaaa', 1));
  strictEqual(again.commit, 2, 'the resend is taken afresh at the next number');
  strictEqual(again.entries[0]!.seq, 1);
});

test('a write whose outcome is unknown is a kill: the owner is told once, and nothing more is written', async () => {
  for (const step of [
    async (): Promise<Head> => { throw new Error('connection reset'); },
    async (plan: CommitPlan, inner: MemoryStore): Promise<Head> => { await inner.commit(plan); throw new TypeError('lost acknowledgement'); },
    async (plan: CommitPlan, inner: MemoryStore): Promise<Head> => { await inner.commit(plan); return { commit: plan.commit, seq: 99 }; },
  ]) for (const order of [message(), { records: [opening], written: WRITTEN }]) {
    // Pin 2's test: a lost acknowledgement after a batch with its records, and after records alone.
    const store = new Stepping();
    const kills: WriterKilled[] = [];
    const writer = await BookWriter.open({ store, schemas, secrets, onKill: (k) => kills.push(k) });
    store.step = step;
    await rejects(writer.write(order), WriterKilled);
    strictEqual(writer.state, 'killed');
    strictEqual(kills.length, 1);
    store.step = (plan, inner) => inner.commit(plan);
    await rejects(writer.write(message()), WriterClosed);
    await rejects(writer.reopen(), WriterClosed);
    strictEqual(kills.length, 1);
    strictEqual(store.plans.length, 1);
  }
});

test('a failed write that moved the store breaks its promise: reopening is a kill', async () => {
  const store = new Stepping();
  const kills: WriterKilled[] = [];
  const writer = await BookWriter.open({ store, schemas, secrets, onKill: (k) => kills.push(k) });
  store.step = async (plan, inner) => { await inner.commit(plan); throw new WriteFailed('said it failed'); };
  await rejects(writer.write(message()), EngineFault);
  await rejects(writer.reopen(), WriterKilled);
  strictEqual(writer.state, 'killed');
  strictEqual(kills.length, 1);
});

test('the store is handed a finished plan: changing what was asked after the call changes nothing written', async () => {
  const store = new Stepping();
  const writer = await BookWriter.open({ store, schemas, secrets });
  const entries = [said];
  const records = [admission(TOKEN), receipt(TOKEN, 1, [1])];
  const pending = writer.write({ entries, request: TOKEN, records, written: WRITTEN });
  entries.push(world('time'));
  records.pop();
  const w = await pending;
  strictEqual(w.entries.length, 1);
  strictEqual(w.records.length, 2);
  ok(Object.isFrozen(store.plans[0]));
});
