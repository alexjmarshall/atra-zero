// M1.13b: the steward's correction (B13), with its refusals in the ledger alone (Part 8, section 5,
// sections 37 to 39). Each commit is run through the ledger fold, so every one is checked against P8-I5
// too. The expectations are M1.AMCo's independent vectors (refusals, in order, and the B13 envelope),
// run through the real desk, writer and store.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import type { EntryDraft } from '../../src/core/book.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import type { Receipt } from '../../src/core/ledger.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import { extractNarrowings, type BookEntry } from '../../src/core/audience.ts';
import { correctionOperation, type CorrectionBook } from '../../src/core/corrections.ts';
import { comparePointers, schemaFaults } from '../../src/core/refusal-paths.ts';
import type { Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter, type WriteOrder } from '../../src/core/writer.ts';
import { checkCorrectionWrite, correctionWriteCases, type CorrectionWriteCase } from '../oracles/blind-correction-vectors.ts';
import { correctionRefusals as refusalVectors } from '../oracles/correction-request-vectors.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const secrets = conformanceSecrets();
const genesis = canonicalJson({ campaign: 'a test of corrections' });
const steward: Sender = { party: 'steward', campaign: 'p05' };
const WRITTEN = '2026-12-06T06:00:00Z';
const DAY = { day: '1495-09-16' };

const shown = (cls: EntryDraft['class'], audience: Json, scene: number | null = null, key?: string): EntryDraft => ({
  kind: 'shown', writer: 'narrator', class: cls, audience, fiction: DAY, scene, payload: { text: 'A sack.' },
  ...(key === undefined ? {} : { key: ['z1', 'test', key] as const }),
});
/** A blind entry with no audience: the night's one blind entry (Part 4). */
const blind = (): EntryDraft => ({
  kind: 'world', writer: 'engine', class: 'blind', audience: { none: true }, fiction: DAY, scene: null, key: ['z1', 'night', '1495-09-15'],
  payload: { what: 'night', fields: { night: '1495-09-15', comings: [], keepers: [], draws: [] } },
});
/** A sealed entry with no audience: a call the narrator made (Part 1, section 4). */
const sealed = (scene: number | null): EntryDraft => ({
  kind: 'call', writer: 'narrator', class: 'sealed', audience: { none: true }, fiction: DAY, scene, key: ['z1', 'call', scene ?? 0],
  payload: { verb: 'ask', fields: {} },
});
const pair = (marks = false): Json => ({ present: [{ who: 'lienhart', ...(marks ? { marks: ['drunk'] } : {}) }, { who: 'barbara' }] });
const one: Json = { present: [{ who: 'lienhart' }] };
const none: Json = { none: true };

async function setup(records: readonly string[] = [], scene: number | null = null) {
  const store = new MemoryStore(genesis);
  const writer = await BookWriter.open({ store, schemas, secrets });
  const fold = new LedgerFold(schemas);
  const entries = async (): Promise<BookEntry[]> =>
    (await store.commits(1, (await store.head()).commit)).flatMap((c) => c.entries.map((e) => JSON.parse(e.text) as BookEntry));
  let book: BookEntry[] = [];
  const watched = { write: async (order: WriteOrder) => {
    const w = await writer.write(order);
    const [stored] = await store.commits(w.commit, w.commit);
    deepStrictEqual(fold.take(stored!), [], `commit ${w.commit} is lawful`);
    book = await entries();
    return w;
  } };
  const view: CorrectionBook = {
    entry: (seq) => book.find((e) => e.seq === seq),
    hasRecord: (id) => records.includes(id),
    narrowings: () => extractNarrowings(book),
    scene: () => scene,
  };
  const desk = new RequestDesk({ writer: watched, generation: () => 1, operations: new Map([['correction', correctionOperation({ schemas, book: view, written: () => WRITTEN })]]) });
  /** Writes entries straight to the book, as the narrator's or the engine's batches would. */
  const seed = (...es: EntryDraft[]) => watched.write({ entries: es, written: WRITTEN });
  return { store, desk, fold, seed, entries };
}
let n = 0;
const send = (payload: unknown, token = `steward-correction-t${String(++n).padStart(4, '0')}`) =>
  ({ sender: steward, generation: 1, token, operation: 'correction', payload: canonicalJson(payload as never) });
const receiptOf = (fold: LedgerFold, t: string): Receipt => fold.state.requests.get(t)!.receipt!;
const refused = (r: Receipt) => (r.reply as { refused: { code: string; path: string; stands_if: string }[] }).refused;
const narrow = (entry: number, to: string[]) => ({ does: 'narrow', concerns: [entry], speaks_of: DAY, text: 'Only some.', narrows: { entry, to } });
const clarify = (concerns: number[]) => ({ does: 'clarify', concerns, speaks_of: DAY, text: 'One sack.' });

test('a schema fault is named at the field: missing, wrong, or another kind\'s', () => {
  const sid = 'urn:atra:zero:crash:request:correction';
  deepStrictEqual(schemaFaults(schemas, sid, { ...clarify([1]), remedy: 'stands' }), ['/remedy']);
  deepStrictEqual(schemaFaults(schemas, sid, { ...clarify([1]), concerns: [], text: 4 }), ['/concerns', '/text']);
  deepStrictEqual(schemaFaults(schemas, sid, { ...clarify([1]), does: 'fault' }), ['/remedy']);
  deepStrictEqual(schemaFaults(schemas, sid, { ...clarify([1]), does: 'narrow', narrows: { entry: 1, to: [] }, voids: [{ record: 'b', why: 'w' }] }), ['/voids']);
  ok(comparePointers('/concerns/2', '/concerns/10') < 0);
});

// The vectors' book: #1 blind with no audience, #2 patent with Lienhart and Barbara, #3 narrowing #2 to Lienhart.
async function vectorBook() {
  const s = await setup();
  await s.seed(blind(), shown('patent', pair()));
  const r = send(narrow(2, ['lienhart']));
  await s.desk.request(r);
  strictEqual(receiptOf(s.fold, r.token).answer, 'wrote');
  return s;
}

for (const c of refusalVectors) {
  test(`refused in the ledger alone, in order (M1.AMCo): ${c.name}`, async () => {
    const { store, desk, fold } = await vectorBook();
    const before = (await store.head()).commit;
    const req = send(c.payload);
    const answer = await desk.request(req);
    const r = receiptOf(fold, req.token);
    strictEqual(r.answer, 'refused');
    deepStrictEqual(refused(r).map((f) => [f.code, f.path]), c.faults.map((f) => [f.code, f.path]));
    ok(refused(r).every((f) => f.stands_if.length > 0));
    // B20: its admission and receipt alone, with no batch; the reply is the receipt's.
    const [commit] = await store.commits(before + 1, before + 1);
    deepStrictEqual([commit!.entries.length, commit!.records.length], [0, 2]);
    deepStrictEqual(answer, { kind: 'reply', body: canonicalJson(r.reply!) });
    // A resend gets the same refusal and writes nothing.
    deepStrictEqual(await desk.request(req), answer);
    strictEqual((await store.head()).commit, before + 1);
  });
}

test('a formerly absent source: the old refusal replays, a fresh token writes (P8-L4)', async () => {
  const s = await vectorBook();
  const old = send(clarify([4]));
  const first = await s.desk.request(old);
  deepStrictEqual(refused(receiptOf(s.fold, old.token)).map((f) => [f.code, f.path]), [['not-in-book', '/concerns/0']]);
  await s.seed(shown('patent', one));
  deepStrictEqual(await s.desk.request(old), first);
  const fresh = send(clarify([4]));
  await s.desk.request(fresh);
  strictEqual(receiptOf(s.fold, fresh.token).answer, 'wrote');
});

// Each B13 case's book, as its `setup` describes it, built for real; the correction is then sent through the desk.
const books: Record<string, (s: Awaited<ReturnType<typeof setup>>) => Promise<void>> = {
  blind: async (s) => { await s.seed(blind()); },
  fault: async (s) => { await s.seed(shown('patent', one)); },
  void: async (s) => { await s.seed(shown('patent', one)); },
  patent: async (s) => {
    await s.seed(...Array.from({ length: 9 }, () => shown('patent', none)), shown('patent', pair(), 10));
    await s.seed(shown('patent', pair(true), 10), shown('patent', pair(), 10));
    await s.desk.request(send(narrow(11, ['lienhart'])));
  },
  sealed: async (s) => {
    await s.seed(...Array.from({ length: 9 }, () => shown('patent', none)), shown('patent', pair(), 10));
    await s.seed(shown('patent', pair(), 10), sealed(10));
  },
  nested: async (s) => {
    await s.seed(...Array.from({ length: 9 }, () => shown('patent', none)), shown('patent', pair(), 10));
    await s.seed(shown('patent', pair(), 10));
    await s.desk.request(send(clarify([11])));
  },
  narrow: async (s) => {
    await s.seed(...Array.from({ length: 9 }, () => shown('patent', none)), shown('patent', pair(), 10));
    await s.seed(shown('patent', pair(), 10));
  },
};

for (const c of correctionWriteCases) {
  test(`B13 writes its correction entry (M1.AMCo): ${c.name}`, async () => {
    const s = await setup(c.name === 'void' ? ['bond-1'] : [], c.scene);
    await books[c.name]!(s);
    const before = await s.entries();
    strictEqual(before.length, c.first - 1, 'the case\'s book');
    await s.desk.request({ sender: steward, generation: c.generation, token: c.request.token, operation: 'correction', payload: canonicalJson(c.request.correction as never) });
    strictEqual(receiptOf(s.fold, c.request.token).answer, 'wrote');
    const head = (await s.store.head()).commit;
    const [commit] = await s.store.commits(head, head);
    const after = await s.entries();
    checkCorrectionWrite(c as CorrectionWriteCase, secrets.seed, {
      entries: commit!.entries.map((e) => JSON.parse(e.text)),
      entryCommit: head,
      records: commit!.records.map((r) => JSON.parse(r.text)),
      prefixBefore: before,
      prefixAfter: after.slice(0, before.length),
    });
  });
}

test('corrections are judged in turn: a narrowing committed before another is in force for it', async () => {
  const s = await vectorBook();
  // Two narrowings of #2 in flight at once: whichever is second is judged against the first.
  const a = send(narrow(2, []));
  const b = send(narrow(2, ['lienhart']));
  await Promise.all([s.desk.request(a), s.desk.request(b)]);
  strictEqual(receiptOf(s.fold, a.token).answer, 'wrote');
  deepStrictEqual(refused(receiptOf(s.fold, b.token)).map((f) => [f.code, f.path]), [['widens', '/narrows/to/0']]);
});
