// M1.17: opening a book, phase 1 (Part 8, section 9, steps 1 to 4).
import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Reader as BookReader } from '../../src/core/audience.ts';
import { buildBatch, type EntryDraft } from '../../src/core/book.ts';
import { commitRow } from '../../src/core/row.ts';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { requestDigest, type Operation, type Payload, type RecordDraft, type Run, type Sender } from '../../src/core/ledger.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import {
  buildRelease, cacheUsable, checkStore, openPhase1, ReleaseMissing, StoreDamaged,
  type BookKnowledge, type Bundle, type PhaseOneChecks, type ReleaseChecks,
} from '../../src/core/opening.ts';
import type { StoredCommit, TailReport } from '../../src/core/ports/store.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter, EngineFault, WriterClosed } from '../../src/core/writer.ts';
import { ChecksRefused } from '../../src/core/checks.ts';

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
  const request = { character: 'lienhart', text: 'I look up from the press.' };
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
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets(), registry: knowledge() });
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
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets(), registry: knowledge() });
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
  const w = await BookWriter.open({ store: fresh, schemas, secrets: conformanceSecrets(), registry: knowledge() });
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

// M1.19, after M1.AMW (Part 8, sections 5 and 9, adopted 6 December 2026): a receipt names every batch its request
// wrote, whatever their class; what bounds it is ownership, not its sender's reading, since it is never sent. So a
// receipt naming its own batch opens even read as a sender who may not read that batch (here alex's close entry, read
// as bea). M1.17-r0-F4 refused it, before the amendment.
test('M1.19: a receipt naming its own batch opens, though its sender may not read it (owned, whatever its class)', async () => {
  const store = new MemoryStore(genesis);
  const { writer } = await open(store);
  const request = { character: 'lienhart', text: 'I look up from the press.' };
  await writer.write({
    entries: [said], request: TOKEN, written: WRITTEN,
    records: [
      { kind: 'admission', token: TOKEN, sender: alex, generation: 1, operation: 'message', digest: requestDigest('message', request), request },
      { kind: 'receipt', token: TOKEN, generation: 1, as_of: 1, answer: 'wrote', batches: [1] },
    ],
  });
  // Read as bea, who plays Veit, alex's close entry is not his.
  const bea = real(knowledge(undefined, { role: 'player', player: 'bea', character: 'veit' }));
  strictEqual((await open(store, bundleOf(NEW, { [NEW]: bea }))).opened.life, 2);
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
  const writer2 = await BookWriter.open({ store, schemas, secrets: conformanceSecrets(), registry: knowledge() });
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

// A receipt's ledger damage (here its admission's generation not its own; M1.19 moved this off a receipt's unreadable
// batch, which is lawful since M1.AMW) gives a crash:notice its schema admits.
test('r1-F1: the refusal of a damaged receipt gives a crash:notice its schema admits', async () => {
  // The store as read back once damaged: the receipt's generation no longer its admission's.
  const store = new (class extends MemoryStore {
    damaged = false;
    override async commits(from: number, to: number): Promise<StoredCommit[]> {
      const commits = await super.commits(from, to);
      return this.damaged ? commits.map((c) => ({ ...c, records: c.records.map((r) => ({ text: r.text.replace('"generation":1,"kind":"receipt"', '"generation":2,"kind":"receipt"') })) })) : commits;
    }
  })(genesis);
  const { writer } = await open(store);
  const request = { character: 'lienhart', text: 'I look up from the press.' };
  await writer.write({
    entries: [said], request: TOKEN, written: WRITTEN,
    records: [
      { kind: 'admission', token: TOKEN, sender: alex, generation: 1, operation: 'message', digest: requestDigest('message', request), request },
      { kind: 'receipt', token: TOKEN, generation: 1, as_of: 1, answer: 'wrote', batches: [1] },
    ],
  });
  const head = await store.head();
  store.damaged = true;
  const error = await open(store).then(() => undefined, (e: unknown) => e);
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
  const request = { person: 'hug' };
  const narrator: Sender = { party: 'narrator', campaign: 'p05' };
  const first = writer.head.chain.seq + 1;
  await writer.write({
    entries: [
      { kind: 'speech', writer: 'engine', class: 'patent', audience: { present: [{ who: 'lienhart' }] }, fiction: { day: '1495-09-16', minute: 601 }, payload: { said: 1, span: 1, speaker: 'lienhart', text: 'I look up from the press.' } },
      { kind: 'call', writer: 'narrator', class: 'sealed', audience: { none: true }, fiction: { day: '1495-09-16' }, key: ['z1', 'choose', 0], payload: { verb: 'choose', fields: request } },
      { kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: { day: '1495-09-16' }, answers: first - 1, payload: { verb: 'choose', part: 'drawn', fields: {} } },
    ] as EntryDraft[],
    request: token, written: WRITTEN,
    records: [
      { kind: 'admission', token, sender: narrator, generation: 1, operation: 'call', digest: requestDigest('call', { verb: 'choose', fields: request }), request: { verb: 'choose', fields: request } },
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
  const writer2 = await BookWriter.open({ store, schemas, secrets: conformanceSecrets(), registry: knowledge() });
  await rejects(openPhase1({ store: torn, writer: writer2, bundle: both, begun: () => false, campaign: 'p05', written: WRITTEN }), StoreDamaged);
  deepStrictEqual(await store.head(), head);
  // Whole, the same store opens.
  strictEqual((await open(store)).opened.life, 2);
});

// r2-F1 and r2-F2: a call's batch holds its whole return, by the call's typed verb; a post's return is only its refusal.
const NARRATOR: Sender = { party: 'narrator', campaign: 'p05' };
const DAY = { day: '1495-09-16' };
const speechEntry = { kind: 'speech', writer: 'engine', class: 'patent', audience: { present: [{ who: 'lienhart' }] }, fiction: { day: '1495-09-16', minute: 601 }, payload: { said: 1, span: 1, speaker: 'lienhart', text: 'I look up from the press.' } };
const callEntry = (verb: string, fields: Record<string, unknown>) => ({ kind: 'call', writer: 'narrator', class: 'sealed', audience: { none: true }, fiction: DAY, key: ['z1', verb, 0], payload: { verb, fields } });
const refusedEntry = (verb: string) => ({ kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: DAY, payload: { verb, part: 'refused', fields: {}, refused: { why: 'bad-fields', stands_if: 'Name a person.' } } });
/** A choice in answer names the player's message, which storeWith puts just before the batch. */
const IN_ANSWER = 'the message';
const drawnEntry = (verb: string) => ({ kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: DAY, answers: IN_ANSWER, payload: { verb, part: 'drawn', fields: {} } });
const shownEntry = (text: string) => ({ kind: 'shown', writer: 'narrator', class: 'patent', audience: { present: [{ who: 'lienhart' }] }, fiction: { day: '1495-09-16', minute: 602 }, payload: { text } });
const asideEntry = (text: string) => ({ kind: 'aside', writer: 'narrator', class: { close: 'alex' }, audience: { none: true }, fiction: DAY, payload: { from: 'narrator', player: 'alex', text } });
const CHOOSE = { person: 'hug' };
const DRAFT_POST = { parts: [{ text: 'The press creaks.' }, { text: 'Say them now?', aside: 'alex' }], offers: [{ said: 1, span: 1 }] };

/** A store holding a player's message, then one narrator batch written by the writer with its admission and receipt. */
async function storeWith(entries: readonly unknown[], operation: Operation, request: Record<string, unknown>) {
  const store = new MemoryStore(genesis);
  const { writer } = await open(store);
  await message(writer);
  const token = `narr-${operation}-${String(++tokens).padStart(8, '0')}`.slice(0, 32);
  const first = writer.head.chain.seq + 1;
  const drafts = entries.map((e) => ((e as { answers?: unknown }).answers === IN_ANSWER ? { ...(e as object), answers: first - 1 } : e));
  await writer.write({
    entries: drafts as EntryDraft[], request: token, written: WRITTEN,
    records: [
      { kind: 'admission', token, sender: NARRATOR, generation: 1, operation, digest: requestDigest(operation, request as Payload), request },
      { kind: 'receipt', token, generation: 1, as_of: first + entries.length - 1, answer: 'wrote', batches: [first] },
    ] as RecordDraft[],
  });
  return { store, first };
}

/** Refused as book-damaged (batch) at the named entry by both checkStore and openPhase1, with nothing written. */
async function refusedAt(store: MemoryStore, seq: number) {
  const head = await store.head();
  const error = await damage(store);
  ok(error instanceof StoreDamaged, String(error));
  strictEqual(error.failed, 'batch');
  strictEqual(error.at, `entry ${seq}`);
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets(), registry: knowledge() });
  await rejects(openPhase1({ store, writer, bundle: both, begun: () => false, campaign: 'p05', written: WRITTEN }), StoreDamaged);
  deepStrictEqual(await store.head(), head);
}

test('r2-F1: a standing post carrying a draft\'s fields is its call and its parts, with no return; it opens, speech-headed or not', async () => {
  for (const lead of [[], [speechEntry]]) {
    const { store } = await storeWith([...lead, callEntry('post', DRAFT_POST), shownEntry('The press creaks.'), asideEntry('Say them now?')], 'post', DRAFT_POST);
    strictEqual((await open(store)).opened.life, 2, `lead ${lead.length}`);
  }
  // A whisper part is written as whispered, in the order given.
  const whisper = { parts: [{ text: 'You smell smoke.', whisper: { player: 'alex', voice: 'sense' } }], releases: [{ said: 1, span: 1 }] };
  const whispered = { kind: 'whispered', writer: 'narrator', class: { close: 'alex' }, audience: { present: [{ who: 'lienhart' }] }, fiction: DAY, payload: { player: 'alex', voice: 'sense', text: 'You smell smoke.' } };
  const { store } = await storeWith([speechEntry, callEntry('post', whisper), whispered], 'post', whisper);
  strictEqual((await open(store)).opened.life, 2);
});

test('r2-F1: a refused post is its call and its refusal; it opens', async () => {
  const { store } = await storeWith([callEntry('post', DRAFT_POST), refusedEntry('post')], 'post', DRAFT_POST);
  strictEqual((await open(store)).opened.life, 2);
});

test('r2-F1: a torn or malformed post batch is book-damaged (batch), writing nothing', async () => {
  // Torn: a draft-carrying post whose parts are missing or short, speech-headed or not.
  for (const lead of [[], [speechEntry]]) {
    const missing = await storeWith([...lead, callEntry('post', DRAFT_POST)], 'post', DRAFT_POST);
    await refusedAt(missing.store, missing.first + lead.length);
    const short = await storeWith([...lead, callEntry('post', DRAFT_POST), shownEntry('The press creaks.')], 'post', DRAFT_POST);
    await refusedAt(short.store, short.first + lead.length);
  }
  // Parts out of the order the call gives them.
  const swapped = await storeWith([callEntry('post', DRAFT_POST), asideEntry('Say them now?'), shownEntry('The press creaks.')], 'post', DRAFT_POST);
  await refusedAt(swapped.store, swapped.first);
  // A post call carrying no draft's fields and no refusal: a post that stands is written as its parts alone.
  const plain = { parts: [{ text: 'The press creaks.' }] };
  const bare = await storeWith([callEntry('post', plain), shownEntry('The press creaks.')], 'post', plain);
  await refusedAt(bare.store, bare.first);
  // A refused post whose parts reached the book.
  const leaked = await storeWith([callEntry('post', DRAFT_POST), refusedEntry('post'), shownEntry('The press creaks.'), asideEntry('Say them now?')], 'post', DRAFT_POST);
  await refusedAt(leaked.store, leaked.first + 2);
  // A post return other than its refusal.
  const notRefused = { kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: DAY, payload: { verb: 'post', part: 'entries', fields: {} } };
  const odd = await storeWith([callEntry('post', DRAFT_POST), notRefused, shownEntry('The press creaks.'), asideEntry('Say them now?')], 'post', DRAFT_POST);
  await refusedAt(odd.store, odd.first + 1);
});

test('r2-F2: an ordinary call needs its own return after it: an unrelated verb\'s return or one before the call is refused (batch), writing nothing', async () => {
  // Lawful counterparts: choose call then choose's refusal; a standing choose, speech-headed or not.
  {
    const { store } = await storeWith([callEntry('choose', CHOOSE), refusedEntry('choose')], 'call', { verb: 'choose', fields: CHOOSE });
    strictEqual((await open(store)).opened.life, 2);
  }
  for (const lead of [[], [speechEntry]]) {
    const { store } = await storeWith([...lead, callEntry('choose', CHOOSE), drawnEntry('choose')], 'call', { verb: 'choose', fields: CHOOSE });
    strictEqual((await open(store)).opened.life, 2, `lead ${lead.length}`);
  }
  // A choose call followed by an unrelated ask return: refused at that return.
  for (const lead of [[], [speechEntry]]) {
    const unrelated = await storeWith([...lead, callEntry('choose', CHOOSE), refusedEntry('ask')], 'call', { verb: 'choose', fields: CHOOSE });
    await refusedAt(unrelated.store, unrelated.first + lead.length + 1);
  }
  // A choose return before the choose call.
  const reversed = await storeWith([refusedEntry('choose'), callEntry('choose', CHOOSE)], 'call', { verb: 'choose', fields: CHOOSE });
  await refusedAt(reversed.store, reversed.first);
  const reversedSpeech = await storeWith([speechEntry, refusedEntry('choose'), callEntry('choose', CHOOSE)], 'call', { verb: 'choose', fields: CHOOSE });
  await refusedAt(reversedSpeech.store, reversedSpeech.first + 1);
  // `next` keeps its stages: an unrelated return does not stand in for next's own, nor make the head a stage.
  const NEXT = { company: [{ name: 'Lienhart' }], to: { place: 'the shop' }, unentered: 'none' };
  const nextOdd = await storeWith([callEntry('next', NEXT), refusedEntry('choose')], 'next', NEXT);
  await refusedAt(nextOdd.store, nextOdd.first + 1);
});

test('r3-F1: a refused call\'s batch is exactly the call and its one refusal; speech, a second refusal or another return is book-damaged (batch), writing nothing', async () => {
  const choose = { verb: 'choose', fields: CHOOSE };
  // Lawful: the call and its refusal alone (post and choose); a standing call may still be speech-headed.
  for (const [operation, verb, request] of [['post', 'post', DRAFT_POST], ['call', 'choose', choose]] as const) {
    const { store } = await storeWith([callEntry(verb, verb === 'post' ? DRAFT_POST : CHOOSE), refusedEntry(verb)], operation, request);
    strictEqual((await open(store)).opened.life, 2, verb);
  }
  {
    const { store } = await storeWith([speechEntry, callEntry('post', DRAFT_POST), shownEntry('The press creaks.'), asideEntry('Say them now?')], 'post', DRAFT_POST);
    strictEqual((await open(store)).opened.life, 2);
  }
  // Speech before a refused call: the refusal placed nothing, so the speech is the fault.
  const speechPost = await storeWith([speechEntry, callEntry('post', DRAFT_POST), refusedEntry('post')], 'post', DRAFT_POST);
  await refusedAt(speechPost.store, speechPost.first);
  const speechChoose = await storeWith([speechEntry, callEntry('choose', CHOOSE), refusedEntry('choose')], 'call', choose);
  await refusedAt(speechChoose.store, speechChoose.first);
  // A second refusal of its own verb, or a refusal of another verb, after the refusal.
  const twicePost = await storeWith([callEntry('post', DRAFT_POST), refusedEntry('post'), refusedEntry('post')], 'post', DRAFT_POST);
  await refusedAt(twicePost.store, twicePost.first + 2);
  const twiceChoose = await storeWith([callEntry('choose', CHOOSE), refusedEntry('choose'), refusedEntry('choose')], 'call', choose);
  await refusedAt(twiceChoose.store, twiceChoose.first + 2);
  const otherAfter = await storeWith([callEntry('choose', CHOOSE), refusedEntry('choose'), refusedEntry('ask')], 'call', choose);
  await refusedAt(otherAfter.store, otherAfter.first + 2);
});

test('r3-F2: a matching return does not excuse a return of another verb, nor does a standing post; several returns of its own verb stand', async () => {
  const choose = { verb: 'choose', fields: CHOOSE };
  // Lawful: a choose with two parts of its own return.
  {
    const result = { ...drawnEntry('choose'), payload: { verb: 'choose', part: 'result', fields: {} } };
    const { store } = await storeWith([callEntry('choose', CHOOSE), drawnEntry('choose'), result], 'call', choose);
    strictEqual((await open(store)).opened.life, 2);
  }
  // A choose's own return, then an ask's refusal: refused at the ask's return.
  const masked = await storeWith([callEntry('choose', CHOOSE), drawnEntry('choose'), refusedEntry('ask')], 'call', choose);
  await refusedAt(masked.store, masked.first + 2);
  // A standing post's parts, then an ask's refusal: a post that stands has no return at all.
  const postMasked = await storeWith([callEntry('post', DRAFT_POST), shownEntry('The press creaks.'), asideEntry('Say them now?'), refusedEntry('ask')], 'post', DRAFT_POST);
  await refusedAt(postMasked.store, postMasked.first + 3);
});

// M1.9c-r0-F1: the writer reads the committed book at its first batch, not when it is opened, so a store whose earlier
// entry is damaged (its later entries and head intact) is refused book-damaged by the opening, naming the check and
// the entry, as before the writer's checks were joined to it; and a writer that goes on without opening writes nothing.
const heard = { present: [{ who: 'lienhart' }, { who: 'veit' }] };
const shown: EntryDraft = { kind: 'shown', writer: 'narrator', class: 'patent', audience: heard, fiction: DAY, payload: { text: 'A sack.' } };
const narrowTo = (entry: number, to: string[]): EntryDraft => ({
  kind: 'correction', writer: 'steward', class: 'patent', audience: heard, fiction: DAY,
  payload: { does: 'narrow', concerns: [entry], speaks_of: DAY, text: 'Only Lienhart.', narrows: { entry, to } },
});
const clarify = (entry: number, audience: EntryDraft['audience']): EntryDraft => ({
  kind: 'correction', writer: 'steward', class: 'patent', audience, fiction: DAY, payload: { does: 'clarify', concerns: [entry], speaks_of: DAY, text: 'One sack.' },
});
/** A store opened once, then #1 shown to Lienhart and Veit, #2 narrowing #1 to Lienhart, #3 a message. */
async function narrowedBook(): Promise<MemoryStore> {
  const store = new MemoryStore(genesis);
  const { writer } = await open(store);
  await writer.write({ entries: [shown], written: WRITTEN });
  await writer.write({ entries: [narrowTo(1, ['lienhart'])], written: WRITTEN });
  await message(writer);
  return store;
}
const damagedFirst = (store: MemoryStore, text: string) =>
  new Altered(store, (c) => (c.entries[0]?.seq === 1 ? { ...c, entries: [{ ...c.entries[0]!, text }, ...c.entries.slice(1)] } : c));
const DAMAGED = ['{"seq":1,', 'null', '{"seq":1,"kind":"correction"}'];

test('M1.9c-r0-F1: a writer opened on a store whose earlier entry is damaged lets the opening refuse it book-damaged, naming it; nothing is written', async () => {
  const store = await narrowedBook();
  const head = await store.head();
  for (const text of DAMAGED) {
    const altered = damagedFirst(store, text);
    // Opened on the damaged store itself, as the engine opens it: the writer reads only its standing (its last entry).
    const writer = await BookWriter.open({ store: altered, schemas, secrets: conformanceSecrets(), registry: knowledge() });
    const error = await openPhase1({ store: altered, writer, bundle: both, begun: () => false, campaign: 'p05', written: WRITTEN }).then(() => undefined, (e: unknown) => e);
    ok(error instanceof StoreDamaged, `${text}: ${String(error)}`);
    strictEqual(error.status, 'book-damaged', text);
    // The first failing record: entry 1, in commit 2, refused by the schema check that reads it first, as before M1.9c.
    strictEqual(error.commit, 2, text);
    strictEqual(error.failed, 'schema', text);
    strictEqual(error.at, 'entry 1', text);
    deepStrictEqual(await store.head(), head, text);
    deepStrictEqual(await (MemoryStore.prototype.head.call(altered)), { commit: 0, seq: 0 }, `${text}: nothing written beneath`);
    deepStrictEqual(writer.head, { commit: head.commit, chain: writer.head.chain }, text);
  }
  // The lawful book opens, and its writer goes on under the narrowing committed before it.
  const { writer, opened } = await open(store);
  strictEqual(opened.life, 2);
  await rejects(writer.write({ entries: [clarify(1, heard)], written: WRITTEN }), (e: unknown) => e instanceof ChecksRefused && e.problems[0]!.check === 'correction-visibility');
  strictEqual((await writer.write({ entries: [clarify(1, { present: [{ who: 'lienhart' }] })], written: WRITTEN })).entries[0]!.seq, 4);
});

test('M1.9c-r0-F1: a writer that writes on a damaged store without its opening writes nothing: engine-fault, and it takes nothing until opened again', async () => {
  const store = await narrowedBook();
  for (const text of DAMAGED) {
    const altered = damagedFirst(store, text);
    const writer = await BookWriter.open({ store: altered, schemas, secrets: conformanceSecrets(), registry: knowledge() });
    const before = writer.head;
    await rejects(writer.write({ entries: [shown], written: WRITTEN }), (e: unknown) => e instanceof EngineFault && /entry 1 of the committed book/.test(e.message));
    strictEqual(writer.state, 'reopen', text);
    deepStrictEqual(writer.head, before, text);
    deepStrictEqual(await (MemoryStore.prototype.head.call(altered)), { commit: 0, seq: 0 }, `${text}: nothing written`);
    await rejects(writer.write({ entries: [shown], written: WRITTEN }), WriterClosed);
  }
});

// M1.9d: a store holding a world death that carries its id (written by an engine whose checks let it through) is
// book-damaged (batch) at phase 1, at that entry, by the release's own checks; the same store without the id opens.
test('M1.9d: a stored world death carrying an id is book-damaged (batch) at the opening; without it the store opens', async () => {
  const lawful = { who: 'peter', when: { day: '1495-09-16' }, where: 'strasbourg', how: 'by-mischance', body: 'hidden', writer: 1 };
  const storeHolding = async (fields: { readonly [k: string]: Json }) => {
    const store = new MemoryStore(genesis);
    const { writer } = await open(store);
    await writer.write({ entries: [shownEntry('A marker.')] as EntryDraft[], written: WRITTEN });
    // Past the writer's checks, as an older or broken engine might have written it: built and committed as the writer would.
    const head = await store.head();
    const batch = buildBatch(writer.head.chain, [{ kind: 'world', writer: 'engine', class: 'patent', audience: { none: true }, fiction: DAY, payload: { what: 'death', fields } }],
      { written: WRITTEN, secrets: conformanceSecrets(), schemas });
    await store.commit({ commit: head.commit + 1, row: commitRow(head.commit + 1, batch.entries, []), entries: batch.entries, records: [] });
    return { store, seq: batch.entries[0]!.seq };
  };
  for (const id of [3, 0]) {
    const { store, seq } = await storeHolding({ ...lawful, id });
    await refusedAt(store, seq);
  }
  const { store } = await storeHolding(lawful);
  strictEqual((await open(store)).opened.life, 2);
});

// M1.F1.3: what the writer makes of a request is whole, and is what the request says, at writing and at every opening.
type Desk = { readonly operation: 'message' | 'aside' | 'session' | 'correction'; readonly sender: Sender; readonly request: Record<string, unknown>; readonly entry: EntryDraft };
const steward: Sender = { party: 'steward', campaign: 'p05' };
const clarified = { does: 'clarify', concerns: [1], speaks_of: { day: '1495-09-16' }, text: 'It was the press.' };
const DESK: readonly Desk[] = [
  { operation: 'message', sender: alex, request: { character: 'lienhart', text: said.payload.text }, entry: said },
  { operation: 'aside', sender: alex, request: { text: 'May I?' }, entry: { kind: 'aside', writer: 'relay', class: { close: 'alex' }, audience: { none: true }, fiction: said.fiction, payload: { from: 'player', player: 'alex', text: 'May I?' } } },
  { operation: 'session', sender: steward, request: { players: ['alex'] }, entry: { kind: 'world', writer: 'engine', class: 'patent', audience: { none: true }, fiction: said.fiction, payload: { what: 'session', fields: { session: 1, players: ['alex'] } } } },
  { operation: 'correction', sender: steward, request: clarified, entry: { kind: 'correction', writer: 'steward', class: { close: 'alex' }, audience: { present: [{ who: 'lienhart' }] }, fiction: { day: '1495-09-16' }, payload: clarified } },
];
async function desk(d: Desk, entry = d.entry) {
  const store = new MemoryStore(genesis);
  const { writer } = await open(store);
  await message(writer);
  const wrote = writer.write({
    entries: [entry], request: TOKEN, written: WRITTEN,
    records: [
      { kind: 'admission', token: TOKEN, sender: d.sender, generation: 1, operation: d.operation, digest: requestDigest(d.operation, d.request as never), request: d.request as never },
      { kind: 'receipt', token: TOKEN, generation: 1, as_of: 2, answer: 'wrote', batches: [2] },
    ],
  });
  return { store, wrote };
}
/** The store with its third commit changed and its row made again. */
const rewritten = (store: MemoryStore, change: (c: StoredCommit) => Partial<StoredCommit>): Altered =>
  new Altered(store, (c) => {
    if (c.commit !== 3) return c;
    const next = { ...c, ...change(c) };
    return { ...next, row: commitRow(next.commit, next.entries, next.records) };
  });

const TORN: readonly (readonly [string, Desk])[] = [
  ...DESK.map((d) => [d.operation, d] as const),
  ['message with words and a tap', { ...DESK[0]!, request: { ...DESK[0]!.request, declares: { stop: 1, pass: true } } }],
];
for (const [name, d] of TORN) {
  test(`M1.F1.3 (S2): a ${name} whose receipt is missing is book-damaged (ledger) at phase 1, and nothing is written; whole, it opens`, async () => {
    const { store, wrote } = await desk(d);
    await wrote;
    const torn = rewritten(store, (c) => ({ records: c.records.filter((r) => JSON.parse(r.text).kind !== 'receipt') }));
    const head = await store.head();
    const error = await open(torn).then(() => undefined, (e: unknown) => e);
    ok(error instanceof StoreDamaged, String(error));
    deepStrictEqual([error.failed, error.commit], ['ledger', 3]);
    deepStrictEqual(await store.head(), head);
    strictEqual((await open(store)).opened.life, 2);
  });
}

test("M1.F1.3 (S5): an entry that isn't its request's is refused as it is written, and nothing is committed", async () => {
  const [m, a] = DESK as readonly [Desk, Desk];
  for (const [d, payload] of [[m, { ...said.payload, text: 'I look down.' }], [a, { from: 'player', player: 'alex', text: 'Might I?' }]] as const) {
    const { store, wrote } = await desk(d, { ...d.entry, payload });
    await rejects(wrote, (e: unknown) => e instanceof ChecksRefused && e.problems[0]!.check === 'request-fields');
    strictEqual((await store.head()).commit, 2);
  }
});

test("M1.F1.3 (S5): changed words, or a changed sender, in a store whose rows were made again is book-damaged (batch)", async () => {
  const { store, wrote } = await desk(DESK[0]!);
  await wrote;
  const edit = (text: string, change: (o: Record<string, any>) => void): string => {
    const o = JSON.parse(text);
    change(o);
    return canonicalJson(o);
  };
  const words = rewritten(store, (c) => ({ entries: c.entries.map((e) => ({ ...e, text: edit(e.text, (o) => { o.payload.text = 'I look down.'; }) })) }));
  const sender = rewritten(store, (c) => ({ records: c.records.map((r) => ({ text: edit(r.text, (o) => { if (o.kind === 'admission') o.sender.player = 'bea'; }) })) }));
  for (const changed of [words, sender]) {
    const error = await damage(changed);
    ok(error instanceof StoreDamaged, String(error));
    deepStrictEqual([error.failed, error.commit], ['batch', 3]);
    ok(error.message.includes('request-fields'), error.message);
  }
});
