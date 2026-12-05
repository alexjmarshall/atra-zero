// M1.17: opening a book, phase 1 (Part 8, section 9, steps 1 to 4).
import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Reader as BookReader } from '../../src/core/audience.ts';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { requestDigest, type RecordDraft, type Run, type Sender } from '../../src/core/ledger.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import {
  buildRelease, cacheUsable, checkStore, openPhase1, ReleaseMissing, StoreDamaged,
  type BookKnowledge, type Bundle, type PhaseOneChecks, type ReleaseChecks,
} from '../../src/core/opening.ts';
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
const TOKEN = 'abcdefghijklmnop';
const said: EntryDraft = {
  kind: 'said', writer: 'relay', class: { close: 'alex' }, audience: { present: [{ who: 'lienhart' }] },
  fiction: { day: '1495-09-16', minute: 600 }, payload: { player: 'alex', character: 'lienhart', text: 'I look up from the press.' },
};
const alex: Sender = { party: 'relay', campaign: 'p05', player: 'alex' };

/** A player's message, written lawfully: its said batch, its admission and its receipt, in one commit. */
let tokens = 0;
function message(writer: BookWriter) {
  const count = 1;
  const token = `msg-${String(++tokens).padStart(12, '0')}`;
  const request = { text: 'I look up.' };
  const at = writer.head.chain.seq + count;
  return writer.write({
    entries: Array.from({ length: count }, () => said), request: token, written: WRITTEN,
    records: [
      { kind: 'admission', token, sender: alex, generation: 1, operation: 'message', digest: requestDigest('message', request), request },
      { kind: 'receipt', token, generation: 1, as_of: at, answer: 'wrote', batches: [writer.head.chain.seq + 1] },
    ],
  });
}

/** Who plays whom, and how each sender reads: alex plays Lienhart, bea plays Veit. */
function knowledge(roster: Record<string, string> = { alex: 'lienhart', bea: 'veit' }, as?: BookReader): BookKnowledge {
  return {
    characterOf: (p) => (Object.hasOwn(roster, p) ? roster[p] : undefined),
    readerOf: (s) => as ?? (s.party === 'relay' ? { role: 'player', player: s.player!, character: roster[s.player!]! } : { role: 'narrator' }),
    readOptions: () => ({}),
  };
}
const real = (k = knowledge()): ReleaseChecks => buildRelease(schemas, k);
const bundleOf = (current: string, releases: Record<string, ReleaseChecks>): Bundle => ({ current, release: (id) => releases[id] });
const both = bundleOf(NEW, { [OLD]: real(), [NEW]: real() });

class TailStore extends MemoryStore {
  reports: TailReport[] = [];
  override async tails(): Promise<TailReport[]> {
    return this.reports;
  }
}

async function open(store: MemoryStore, bundle = both, begun = false) {
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  return { writer, opened: await openPhase1({ store, writer, bundle, begun: () => begun, campaign: 'p05', written: WRITTEN }) };
}
const kinds = (c: StoredCommit): string[] => c.records.map((r) => JSON.parse(r.text).kind);
const recordsOf = async (store: MemoryStore, n: number) => (await store.commits(n, n))[0]!.records.map((r) => JSON.parse(r.text));
const damage = (store: Parameters<typeof checkStore>[0], bundle = both) => checkStore(store, bundle).then(() => undefined, (e: unknown) => e);

/** A store presenting what its inner store holds, with its commits altered. */
class Altered extends MemoryStore {
  readonly inner: MemoryStore;
  readonly alter: (c: StoredCommit) => StoredCommit;
  headOverride: { commit: number; seq: number } | undefined;
  constructor(inner: MemoryStore, alter: (c: StoredCommit) => StoredCommit = (c) => c) { super(genesis); this.inner = inner; this.alter = alter; }
  override genesis() { return this.inner.genesis(); }
  override async head() { return this.headOverride ?? this.inner.head(); }
  override async commits(from: number, to: number) {
    const inner = await this.inner.head();
    return (await this.inner.commits(from, Math.min(to, inner.commit))).map(this.alter);
  }
}

test('a new campaign opens in life 1 under the bundle\'s release, in one administrative commit', async () => {
  const store = new MemoryStore(genesis);
  const { opened } = await open(store);
  strictEqual(opened.life, 1);
  strictEqual(opened.release, NEW);
  strictEqual(opened.checked.checkedUnder, NEW);
  const [c] = await store.commits(1, 1);
  deepStrictEqual(kinds(c!), ['opening']);
  deepStrictEqual(JSON.parse(c!.records[0]!.text).generation, 1);
});

test('a reopening records pending tails with their notices and interrupts runs of earlier lives; a recorded tail is not recorded again', async () => {
  const store = new TailStore(genesis);
  const { writer } = await open(store);
  await message(writer);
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

test('the release named: kept from the opening before when something is begun, else the bundle\'s; a bundle without the stored release writes nothing', async () => {
  const store = new MemoryStore(genesis);
  await open(store, bundleOf(OLD, { [OLD]: real() }));
  strictEqual((await open(store, both, true)).opened.release, OLD);
  strictEqual((await open(store, both, false)).opened.release, NEW);
  const head = await store.head();
  await rejects(open(store, bundleOf(OLD, { [OLD]: real() })), ReleaseMissing);
  deepStrictEqual(await store.head(), head);
});

test('F1: a record that is not a JSON object, or an opening naming no lawful release, is book-damaged (ledger), not a missing release; nothing is written', async () => {
  const store = new MemoryStore(genesis);
  await open(store);
  const bad = ['null', '[1]', '"x"', '7', '{"kind":"opening"}', '{"kind":"opening","release":"zz"}', `{"kind":"opening","release":7}`];
  for (const text of bad) {
    const altered = new Altered(store, (c) => (c.commit === 1 ? { ...c, records: [{ text }] } : c));
    const error = await damage(altered);
    ok(error instanceof StoreDamaged, `${text}: ${String(error)}`);
    strictEqual(error.failed, 'ledger', text);
  }
  // A lawful release the bundle doesn't carry is a missing release, not damage.
  const lawful = canonicalJson({ generation: 1, kind: 'opening', life: 1, position: { at: 0, commit: 1, n: 0 }, release: 'cc'.repeat(32) });
  ok((await damage(new Altered(store, (c) => ({ ...c, records: [{ text: lawful }] })))) instanceof ReleaseMissing);
  deepStrictEqual(await store.head(), { commit: 1, seq: 0 });
});

test('F2: a store that gives fewer commits than its head names, a ledger-only commit included, is refused; the whole store is accepted', async () => {
  const store = new MemoryStore(genesis);
  await open(store);
  await open(store); // commit 2: records alone
  const short = new Altered(store);
  short.headOverride = { commit: 3, seq: 0 };
  const error = await damage(short);
  ok(error instanceof StoreDamaged, String(error));
  strictEqual(error.failed, 'gap');
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  await rejects(openPhase1({ store: short, writer, bundle: both, begun: () => false, campaign: 'p05', written: WRITTEN }), StoreDamaged);
  deepStrictEqual(await store.head(), { commit: 2, seq: 0 });
  strictEqual((await checkStore(store, both)).fold.state.commit, 2);
});

test('F3: step 2 runs under the latest opening\'s release (its schemas and checks), not the current one, and under the current one before any opening', async () => {
  const refuseAll: PhaseOneChecks = { batches: (r) => r.entries.map((e) => ({ commit: 2, at: `entry ${e.seq}`, reason: 'new rules' })), receipts: () => [] };
  // Schemas of a release that refuse every entry.
  const strict = Object.create(schemas) as SchemaSet;
  strict.validate = ((id: string, value: unknown) => (id.includes('book') ? { valid: false, errors: [{ instanceLocation: '#', keywordLocation: '#', error: 'new schema' }] } : schemas.validate(id, value))) as SchemaSet['validate'];
  const store = new MemoryStore(genesis);
  const { writer } = await open(store, bundleOf(OLD, { [OLD]: real() }));
  await message(writer);
  // Old checks pass; the new release's would refuse. The opening is checked under OLD and names NEW.
  const mixed = bundleOf(NEW, { [OLD]: real(), [NEW]: { ...real(), checks: refuseAll } });
  const second = await open(store, mixed);
  strictEqual(second.opened.checked.checkedUnder, OLD);
  strictEqual(second.opened.release, NEW);
  // Now the latest opening names NEW, so NEW's checks judge the store.
  const head = await store.head();
  const error = await open(store, mixed).then(() => undefined, (e: unknown) => e);
  ok(error instanceof StoreDamaged, String(error));
  strictEqual(error.failed, 'batch');
  deepStrictEqual(await store.head(), head);
  // NEW's schemas, likewise.
  const schemaError = await damage(store, bundleOf(NEW, { [NEW]: { ...real(), schemas: strict, chain: (g) => buildRelease(strict, knowledge()).chain(g) } }));
  ok(schemaError instanceof StoreDamaged, String(schemaError));
  strictEqual(schemaError.failed, 'schema');
  // A store never opened is checked under the bundle's current release.
  const fresh = new MemoryStore(genesis);
  const w = await BookWriter.open({ store: fresh, schemas, secrets: conformanceSecrets() });
  await message(w);
  strictEqual((await damage(fresh, bundleOf(NEW, { [OLD]: real(), [NEW]: { ...real(), checks: refuseAll } })) as StoreDamaged).failed, 'batch');
  strictEqual((await checkStore(fresh, bundleOf(OLD, { [OLD]: real(), [NEW]: { ...real(), checks: refuseAll } }))).checkedUnder, OLD);
});

test('F4: a batch the writer\'s checks refuse, though chain-valid, is book-damaged (batch) before any write; its lawful counterpart opens', async () => {
  const store = new MemoryStore(genesis);
  const { writer } = await open(store);
  await message(writer);
  const head = await store.head();
  // Nobody plays alex: the close class names a player who plays no one.
  const error = await open(store, bundleOf(NEW, { [NEW]: real(knowledge({})) })).then(() => undefined, (e: unknown) => e);
  ok(error instanceof StoreDamaged, String(error));
  strictEqual(error.failed, 'batch');
  strictEqual(error.at, 'entry 1');
  deepStrictEqual(await store.head(), head);
  strictEqual((await open(store)).opened.life, 2);
});

test('F4, r1-F1: a receipt naming an entry its sender may not read is book-damaged (ledger, a lawful notice category) before any write; its lawful counterpart opens', async () => {
  const store = new MemoryStore(genesis);
  const { writer } = await open(store);
  const request = { text: 'I look up.' };
  await writer.write({
    entries: [said], request: TOKEN, written: WRITTEN,
    records: [
      { kind: 'admission', token: TOKEN, sender: alex, generation: 1, operation: 'message', digest: requestDigest('message', request), request },
      { kind: 'receipt', token: TOKEN, generation: 1, as_of: 1, answer: 'wrote', batches: [1] },
    ],
  });
  const head = await store.head();
  // Read as bea, who plays Veit, alex's close entry is not his.
  const bea = real(knowledge(undefined, { role: 'player', player: 'bea', character: 'veit' }));
  const error = await open(store, bundleOf(NEW, { [NEW]: bea })).then(() => undefined, (e: unknown) => e);
  ok(error instanceof StoreDamaged, String(error));
  strictEqual(error.failed, 'ledger');
  strictEqual(error.at, `receipt ${TOKEN}`);
  deepStrictEqual(await store.head(), head);
  strictEqual((await open(store)).opened.life, 2);
});

test('a damaged store is refused book-damaged, naming the check, and nothing is written', async () => {
  const store = new MemoryStore(genesis);
  const { writer } = await open(store);
  await message(writer);
  await message(writer);
  const cases: [string, (c: StoredCommit) => StoredCommit][] = [
    ['chain', (c) => (c.commit === 3 ? { ...c, entries: [{ ...c.entries[0]!, text: c.entries[0]!.text.replace(/"prev":"[0-9a-f]{4}/, '"prev":"0000') }] } : c)],
    ['gap', (c) => (c.commit === 3 ? { ...c, entries: [] } : c)],
    ['ledger', (c) => (c.commit === 1 ? { ...c, records: [...c.records, ...c.records] } : c)],
  ];
  for (const [failed, alter] of cases) {
    const error = await damage(new Altered(store, alter));
    ok(error instanceof StoreDamaged, `${failed}: ${String(error)}`);
    strictEqual(error.failed, failed);
    strictEqual(error.status, 'book-damaged');
  }
  // R2: refused, the opening writes nothing.
  const writer2 = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  const before = await store.head();
  await rejects(openPhase1({ store: new Altered(store, cases[2]![1]), writer: writer2, bundle: both, begun: () => false, campaign: 'p05', written: WRITTEN }), StoreDamaged);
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

test('r1-F1: the refusal of a receipt its sender may not read gives a crash:notice its schema admits', async () => {
  const store = new MemoryStore(genesis);
  const { writer } = await open(store);
  const request = { text: 'I look up.' };
  await writer.write({
    entries: [said], request: TOKEN, written: WRITTEN,
    records: [
      { kind: 'admission', token: TOKEN, sender: alex, generation: 1, operation: 'message', digest: requestDigest('message', request), request },
      { kind: 'receipt', token: TOKEN, generation: 1, as_of: 1, answer: 'wrote', batches: [1] },
    ],
  });
  const head = await store.head();
  const bea = real(knowledge(undefined, { role: 'player', player: 'bea', character: 'veit' }));
  const error = await open(store, bundleOf(NEW, { [NEW]: bea })).then(() => undefined, (e: unknown) => e);
  ok(error instanceof StoreDamaged, String(error));
  const notice = { campaign: 'p05', generation: 1, kind: 'book-damaged', cause: { report: `p05-log-1@${error.commit}` }, failed: error.failed };
  strictEqual(schemas.validate('urn:atra:zero:crash:notice', notice).valid, true);
  strictEqual(schemas.validate('urn:atra:zero:crash:notice', { ...notice, failed: 'receipt' }).valid, false);
  deepStrictEqual(await store.head(), head);
});

test('r1-F3: step 2 runs the latest opening\'s own chain reader and ledger fold, not this build\'s, under the same schemas', async () => {
  const refusingFold = (): ReleaseChecks => ({
    ...real(),
    fold: () => {
      const inner = new LedgerFold(schemas);
      return { take: (c) => (c.commit >= 2 ? [{ rule: 'old-rule' as never, what: `commit ${c.commit}` }] : inner.take(c)), get state() { return inner.state; } };
    },
  });
  const refusingChain = (): ReleaseChecks => ({ ...real(), chain: () => ({ read: () => ({ match: false, seq: 1, fault: 'prev' }) }) });
  const store = new MemoryStore(genesis);
  const { writer } = await open(store, bundleOf(OLD, { [OLD]: real() }));
  await message(writer);
  const head = await store.head();
  // OLD's fold refuses what NEW's admits: the latest opening names OLD, so OLD's fold judges, and nothing is written.
  const error = await damage(store, bundleOf(NEW, { [OLD]: refusingFold(), [NEW]: real() }));
  ok(error instanceof StoreDamaged, String(error));
  strictEqual(error.failed, 'ledger');
  deepStrictEqual(await store.head(), head);
  // OLD's chain reader likewise.
  const chainError = await damage(store, bundleOf(NEW, { [OLD]: refusingChain(), [NEW]: real() }));
  ok(chainError instanceof StoreDamaged, String(chainError));
  strictEqual(chainError.failed, 'chain');
  // NEW's refusing fold and chain reader are not run while OLD is the latest opening's: it opens under NEW.
  const opened = (await open(store, bundleOf(NEW, { [OLD]: real(), [NEW]: { ...refusingFold(), chain: refusingChain().chain } }))).opened;
  strictEqual(opened.checked.checkedUnder, OLD);
  strictEqual(opened.release, NEW);
});

test('r1-F2: a speech-headed call batch missing its return is book-damaged (batch), writing nothing; whole, it opens', async () => {
  const store = new MemoryStore(genesis);
  const { writer } = await open(store);
  await message(writer);
  const token = 'narr-request-000001';
  const request = { company: [{ name: 'Lienhart' }], to: { place: 'the shop' }, unentered: 'none' };
  const narrator: Sender = { party: 'narrator', campaign: 'p05' };
  const first = writer.head.chain.seq + 1;
  await writer.write({
    entries: [
      { kind: 'speech', writer: 'engine', class: 'patent', audience: { present: [{ who: 'lienhart' }] }, fiction: { day: '1495-09-16', minute: 601 }, payload: { said: 1, span: 1, speaker: 'lienhart', text: 'I look up from the press.' } },
      { kind: 'call', writer: 'narrator', class: 'sealed', audience: { none: true }, fiction: { day: '1495-09-16' }, key: ['z1', 'next', 0], payload: { verb: 'next', fields: request } },
      { kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: { day: '1495-09-16' }, payload: { verb: 'next', part: 'refused', fields: {}, refused: { why: 'finding-waiting', stands_if: 'Ask again; the finding comes first.' } } },
    ] as EntryDraft[],
    request: token, written: WRITTEN,
    records: [
      { kind: 'admission', token, sender: narrator, generation: 1, operation: 'next', digest: requestDigest('next', request), request },
      { kind: 'receipt', token, generation: 1, as_of: first + 2, answer: 'wrote', batches: [first] },
    ] as RecordDraft[],
  });
  const head = await store.head();
  // The store presents its last commit torn after the call: chain-valid, the batch headed by speech.
  const torn = new Altered(store, (c) => (c.commit === head.commit ? { ...c, entries: c.entries.slice(0, 2) } : c));
  torn.headOverride = { commit: head.commit, seq: head.seq - 1 };
  const error = await damage(torn);
  ok(error instanceof StoreDamaged, String(error));
  strictEqual(error.failed, 'batch');
  strictEqual(error.at, `entry ${first + 1}`);
  const writer2 = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  await rejects(openPhase1({ store: torn, writer: writer2, bundle: both, begun: () => false, campaign: 'p05', written: WRITTEN }), StoreDamaged);
  deepStrictEqual(await store.head(), head);
  // Whole, the same store opens.
  strictEqual((await open(store)).opened.life, 2);
});
