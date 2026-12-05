// M1.17: opening a book, phase 1 (Part 8, section 9, steps 1 to 4).
import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import type { RecordDraft, Run } from '../../src/core/ledger.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import { cacheUsable, checkStore, openPhase1, ReleaseMissing, StoreDamaged, type Bundle } from '../../src/core/opening.ts';
import type { StoredCommit, TailReport } from '../../src/core/ports/store.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter } from '../../src/core/writer.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = canonicalJson({ campaign: 'a test of opening' });
const WRITTEN = '2026-12-05T09:00:00Z';
const OLD = 'aa'.repeat(32);
const NEW = 'bb'.repeat(32);
const PASS = '["pass",3700]';
const both: Bundle = { current: NEW, carries: (r) => r === OLD || r === NEW };
const world: EntryDraft = { kind: 'world', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: { day: '1495-09-16' }, payload: { what: 'time', fields: {} } };

class TailStore extends MemoryStore {
  reports: TailReport[] = [];
  override async tails(): Promise<TailReport[]> {
    return this.reports;
  }
}

async function open(store: MemoryStore, bundle = both, begun = false) {
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  return { writer, opened: await openPhase1({ store, schemas, writer, bundle, begun: () => begun, campaign: 'p05', written: WRITTEN }) };
}
const kinds = (c: StoredCommit): string[] => c.records.map((r) => JSON.parse(r.text).kind);
const recordsOf = async (store: MemoryStore, n: number) => (await store.commits(n, n))[0]!.records.map((r) => JSON.parse(r.text));

test('a new campaign opens in life 1 under the bundle\'s release, in one administrative commit', async () => {
  const store = new MemoryStore(genesis);
  const { opened } = await open(store);
  strictEqual(opened.life, 1);
  strictEqual(opened.release, NEW);
  const [c] = await store.commits(1, 1);
  deepStrictEqual(kinds(c!), ['opening']);
  deepStrictEqual(JSON.parse(c!.records[0]!.text).generation, 1);
});

test('a reopening records pending tails with their notices and interrupts runs of earlier lives; a recorded tail is not recorded again', async () => {
  const store = new TailStore(genesis);
  const { writer } = await open(store);
  await writer.write({ entries: [world], written: WRITTEN });
  const r: Run = { key: PASS, n: 1, generation: 1, life: 1 };
  await writer.write({ records: [{ kind: 'run started', run: r, occasion_kind: 'the pass', as_of: 1, deadline: '2026-12-05T09:01:30Z' } as RecordDraft], written: WRITTEN });
  store.reports = [{ identity: 'log-1@00004096', bytes: 37 }];
  const second = await open(store);
  strictEqual(second.opened.life, 2);
  deepStrictEqual(second.opened.recorded, ['log-1@00004096']);
  const recs = await recordsOf(store, 4);
  deepStrictEqual(recs.map((x) => x.kind), ['opening', 'notice raised', 'run ended']);
  deepStrictEqual(recs[0].tails, [{ report: 'log-1@00004096', bytes: 37 }]);
  deepStrictEqual(recs[2], { kind: 'run ended', outcome: 'interrupted', position: recs[2].position, run: r });
  // The store hasn't forgotten the report yet: the next opening forgets it without a second notice.
  const third = await open(store);
  deepStrictEqual(third.opened.recorded, []);
  deepStrictEqual((await recordsOf(store, 5)).map((x) => x.kind), ['opening']);
});

test('the release: kept from the opening before when something is begun, else the bundle\'s; a bundle without the stored release writes nothing', async () => {
  const store = new MemoryStore(genesis);
  await open(store, { current: OLD, carries: (r) => r === OLD });
  strictEqual((await open(store, both, true)).opened.release, OLD);
  strictEqual((await open(store, both, false)).opened.release, NEW);
  const head = await store.head();
  await rejects(open(store, { current: OLD, carries: (r) => r === OLD }), ReleaseMissing);
  deepStrictEqual(await store.head(), head);
});

/** A store presenting what its inner store holds, with one commit altered. */
class Altered extends MemoryStore {
  readonly inner: MemoryStore;
  readonly alter: (c: StoredCommit) => StoredCommit;
  constructor(inner: MemoryStore, alter: (c: StoredCommit) => StoredCommit) { super(genesis); this.inner = inner; this.alter = alter; }
  override genesis() { return this.inner.genesis(); }
  override head() { return this.inner.head(); }
  override async commits(from: number, to: number) { return (await this.inner.commits(from, to)).map(this.alter); }
}

test('a damaged store is refused book-damaged, naming the check, and nothing is written', async () => {
  const store = new MemoryStore(genesis);
  const { writer } = await open(store);
  await writer.write({ entries: [world, world], written: WRITTEN });
  const cases: [string, (c: StoredCommit) => StoredCommit][] = [
    ['chain', (c) => (c.commit === 2 ? { ...c, entries: [c.entries[0]!, { ...c.entries[1]!, text: c.entries[1]!.text.replace(/"prev":"[0-9a-f]{4}/, '"prev":"0000') }] } : c)],
    ['gap', (c) => (c.commit === 2 ? { ...c, entries: [c.entries[0]!] } : c)],
    ['ledger', (c) => (c.commit === 1 ? { ...c, records: [...c.records, ...c.records] } : c)],
  ];
  for (const [failed, alter] of cases) {
    const damaged = new Altered(store, alter);
    const error = await checkStore(damaged, schemas, both).then(() => undefined, (e: unknown) => e);
    ok(error instanceof StoreDamaged, `${failed}: ${String(error)}`);
    strictEqual(error.failed, failed);
    strictEqual(error.status, 'book-damaged');
  }
  // R2: refused, the opening writes nothing.
  const writer2 = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  const before = await store.head();
  await rejects(openPhase1({ store: new Altered(store, cases[2]![1]), schemas, writer: writer2, bundle: both, begun: () => false, campaign: 'p05', written: WRITTEN }), StoreDamaged);
  deepStrictEqual(await store.head(), before);
});

test('the opening commit is lawful by the fold, and the fold of the whole store agrees with what opening read', async () => {
  const store = new TailStore(genesis);
  await open(store);
  store.reports = [{ identity: 'log-1@00000001', bytes: 2 }, { identity: 'log-1@00000002', bytes: 3 }];
  await open(store);
  const fold = new LedgerFold(schemas);
  for (const c of await store.commits(1, 2)) deepStrictEqual(fold.take(c), []);
  deepStrictEqual([...fold.state.tails].sort(), ['log-1@00000001', 'log-1@00000002']);
  strictEqual(fold.state.life, 2);
});

test('a cache stands only if its generation, last entry and release all match', () => {
  const now = { generation: 2, seq: 40, release: NEW };
  strictEqual(cacheUsable(now, now), true);
  strictEqual(cacheUsable({ ...now, generation: 1 }, now), false);
  strictEqual(cacheUsable({ ...now, seq: 39 }, now), false);
  strictEqual(cacheUsable({ ...now, release: OLD }, now), false);
});
