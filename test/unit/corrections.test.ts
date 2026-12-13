// M1.13b: the steward's correction (B13), with its refusals in the ledger alone (Part 8, section 5,
// sections 37 to 39). Each commit is run through the ledger fold, so every one is checked against P8-I5
// too. The expectations are M1.AMCo's independent vectors (refusals, in order, and the B13 envelope),
// run through the real desk, writer and store.
import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import type { EntryDraft } from '../../src/core/book.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import type { Receipt } from '../../src/core/ledger.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import { extractNarrowings, type BookEntry, type Reader } from '../../src/core/audience.ts';
import { correctionOperation, type CorrectionBook } from '../../src/core/corrections.ts';
import { comparePointers, schemaFaults } from '../../src/core/refusal-paths.ts';
import type { Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk, RequestUnserved } from '../../src/core/requests.ts';
import { readJson } from '../../src/core/strict-json.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter, type WriteOrder } from '../../src/core/writer.ts';
import { checkCorrectionWrite, correctionWriteCases, type CorrectionWriteCase } from '../oracles/blind-correction-vectors.ts';
import { correctionRefusals as refusalVectors } from '../oracles/correction-request-vectors.ts';
import { acknowledge, canonical, LEDGER_FIELDS, type Entry as AckEntry, type History, type Reader as AckReader } from '../oracles/written-ack-vectors.ts';
import { deriveSenderAck, type LedgerReceipt } from '../oracles/sender-ack-vectors.ts';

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

type Steward = Extract<Reader, { role: 'steward' }>;
/** The steward playing Lienhart, and the steward playing no character. */
const PLAYING: Steward = { role: 'steward', player: 'alex', character: 'lienhart' };
const ALONE: Steward = { role: 'steward' };

async function setup(records: readonly string[] = [], scene: number | null = null, stewardAs: Steward = PLAYING) {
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
    // No openings in these books; every entry is immutable, so the lookup is the book as written.
    asAt: () => ({ steward: stewardAs, options: { narrowings: extractNarrowings(book), lookupEntry: (seq: number) => book.find((e) => e.seq === seq) } }),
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
  ok(comparePointers('/concerns/2', '/concerns/10', { concerns: Array(11).fill(1) }) < 0);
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
    // B20: its admission and receipt alone, with no batch; the reply is its acknowledgement (M1.AMXo's), never the receipt.
    const [commit] = await store.commits(before + 1, before + 1);
    deepStrictEqual([commit!.entries.length, commit!.records.length], [0, 2]);
    deepStrictEqual(answer, { kind: 'reply', body: canonical(deriveSenderAck(r as unknown as LedgerReceipt)) });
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

const handlesOf = (a: Json): string[] => {
  const v = a as { present?: { who?: string; crowd?: string }[]; landing?: { to: string } };
  return v.present !== undefined ? v.present.map((p) => p.who ?? p.crowd!) : v.landing !== undefined ? [v.landing.to] : [];
};
/** The engine's book as M1.AMWo's oracle reads it at a receipt's commit (no openings, no close entries here). */
function historyAt(book: readonly BookEntry[], batch: number): History {
  const entries: AckEntry[] = book.filter((e) => e.seq <= batch).map((e) => {
    if (typeof e.class === 'object') throw new RangeError('no close entries in these books');
    const cites = e.kind === 'correction' ? { cites: [...new Set((e.payload as { concerns: number[] }).concerns)] } : {};
    return { seq: e.seq, class: e.class as AckEntry['class'], audience: handlesOf(e.audience), ...cites };
  });
  const narrowings = extractNarrowings(book).filter((x) => x.seq < batch).map((x) => ({
    seq: x.entry, removes: handlesOf(book.find((e) => e.seq === x.entry)!.audience).filter((h) => !x.to.includes(h)),
  }));
  return { entries, narrowings, openings: [] };
}
const readers: readonly [string, Steward, AckReader][] = [
  ['the steward playing Lienhart', PLAYING, { party: 'steward', plays: ['lienhart'] }],
  ['the steward playing no one', ALONE, { party: 'steward', plays: [] }],
];

for (const c of correctionWriteCases) for (const [who, stewardAs, ackReader] of readers) {
  test(`B13 writes its correction entry (M1.AMCo), acknowledged to ${who} (M1.AMWo): ${c.name}`, async () => {
    const s = await setup(c.name === 'void' ? ['bond-1'] : [], c.scene, stewardAs);
    await books[c.name]!(s);
    const before = await s.entries();
    strictEqual(before.length, c.first - 1, 'the case\'s book');
    const req = { sender: steward, generation: c.generation, token: c.request.token, operation: 'correction', payload: canonicalJson(c.request.correction as never) };
    const answer = await s.desk.request(req);
    const receipt = receiptOf(s.fold, c.request.token);
    strictEqual(receipt.answer, 'wrote');
    // The answer is the acknowledgement M1.AMWo's oracle derives from the book at the receipt's commit,
    // naming only the batches the steward may read; the same bytes on a resend.
    const expected = canonical(acknowledge(receipt as never, historyAt(await s.entries(), receipt.batches![0]!), ackReader));
    deepStrictEqual(answer, { kind: 'reply', body: expected });
    deepStrictEqual(await s.desk.request(req), answer);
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

const BACKSLASH = String.fromCharCode(92);
// M1.13b-r0-F1: member names are the payload's own, decoded, and ordered by UTF-16 code units, an
// array's indices by number, a prefix first; never read from the validator's prose.
test('member-name paths are exact and in section 38\'s order (M1.13b-r0-F1)', () => {
  const sid = 'urn:atra:zero:crash:request:correction';
  const faults = (extra: Record<string, unknown>, into: Record<string, unknown> = clarify([1])) =>
    schemaFaults(schemas, sid, { ...into, ...extra } as Json);
  deepStrictEqual(faults({ 2: 1, 10: 1 }), ['/10', '/2']);
  deepStrictEqual(faults({ '/': 1, 0: 1 }), ['/~1', '/0']);
  deepStrictEqual(faults({ 'a"b': 1 }), ['/a"b']);
  deepStrictEqual(faults({ '': 1, '~': 1, [BACKSLASH]: 1, '#': 1, '%23': 1, 'é': 1, Z: 1 }), ['/', '/#', '/%23', '/Z', `/${BACKSLASH}`, '/~0', '/é']);
  deepStrictEqual(faults({ bar: 1, foo: 1 }), ['/bar', '/foo']);
  // Nested: a narrowing's extra member, escaped.
  deepStrictEqual(faults({}, { ...narrow(1, ['lienhart']), narrows: { entry: 1, to: ['lienhart'], 'k~/': 1 } }), ['/narrows/k~0~1']);
  // The order needs the payload: "2" and "10" are member names here, indices in an array.
  ok(comparePointers('/10', '/2', { 2: 1, 10: 1 }) < 0);
  ok(comparePointers('/concerns/2', '/concerns/10', { concerns: Array(11).fill(1) }) < 0);
  ok(comparePointers('/concerns', '/concerns/0', { concerns: [1] }) < 0);
});

// M1.13b-r0-F2: a value of the wrong type where a fact was wanted is at fault itself; never a worker exception.
test('a malformed fact is a refusal at its own path, not an exception (M1.13b-r0-F2)', () => {
  const sid = 'urn:atra:zero:crash:request:correction';
  const amend = (writes: unknown[]) => ({ ...clarify([1]), does: 'amend', writes }) as unknown as Json;
  for (const w of [3, null, [1], 'x', true]) deepStrictEqual(schemaFaults(schemas, sid, amend([w])), ['/writes/0'], JSON.stringify(w));
  ok(schemaFaults(schemas, sid, amend([{ continues: 1 }])).includes('/writes/0/continues'));
  for (const payload of [null, [], 'x', 3] as Json[]) deepStrictEqual(schemaFaults(schemas, sid, payload), ['']);
});

test('a refused member name or malformed fact settles B20 durably; the resend is the same, the next correction is judged', async () => {
  const { does: _does, ...noKind } = clarify([1]);
  const fact = { shape: 'a bond', cites: [1], fields: { bearer: 'gerbott', to: ['lienhart'], rung: 'word', what: 'Pay the debt.' } };
  const cases: readonly (readonly [Record<string, unknown>, readonly string[]])[] = [
    [{ ...clarify([1]), 'a"b': 1 }, ['/a"b']],
    [{ ...clarify([1]), '/': 1 }, ['/~1']],
    [{ ...clarify([1]), does: 'amend', writes: [3] }, ['/writes/0']],
    // Part 8 §5 as adopted at atra-rpg 8379b3d (M1.AMY): alternatives of presence, a missing discriminator, a value union.
    [{ ...clarify([1]), does: 'amend' }, ['/voids', '/writes']],
    [{}, ['/concerns', '/does', '/speaks_of', '/text']],
    [{ ...noKind, remedy: 'stands', writes: [fact], narrows: { entry: 1, to: ['lienhart'] } }, ['/does']],
    [{ ...noKind, narrows: { entry: 0 }, remedy: 'unheard' }, ['/does', '/narrows/entry', '/narrows/to', '/remedy']],
    [{ ...clarify([1]), does: 'amend', writes: [{ ...fact, shape: 'a dealing', fields: { sides: [{ who: 'gerbott', owes_later: { deed: 'Pay.', by: { day: 'x', event: 'y' } } }, { who: 'lienhart' }] } }] },
      ['/writes/0/fields/sides/0/owes_later/by']],
  ];
  for (const [payload, paths] of cases) {
    const s = await vectorBook();
    const before = (await s.store.head()).commit;
    const req = send(payload);
    const answer = await s.desk.request(req);
    const r = receiptOf(s.fold, req.token);
    deepStrictEqual(refused(r).map((f) => [f.code, f.path]), paths.map((p) => ['request-invalid', p]));
    const [commit] = await s.store.commits(before + 1, before + 1);
    deepStrictEqual([commit!.entries.length, commit!.records.length], [0, 2]);
    deepStrictEqual(answer, { kind: 'reply', body: canonical(deriveSenderAck(r as unknown as LedgerReceipt)) });
    deepStrictEqual(await s.desk.request(req), answer);
    strictEqual((await s.store.head()).commit, before + 1);
    const next = send(clarify([2]));
    await s.desk.request(next);
    strictEqual(receiptOf(s.fold, next.token).answer, 'wrote');
  }
});

// Ruling #86: a correction whose head the steward could read, clarifying a correction whose cited entry a
// narrowing has taken his character out of, is not permitted to him: judged recursively, at its commit.
test('the acknowledgement judges a correction recursively at its commit (ruling #86)', async () => {
  const s = await setup();
  await s.seed(shown('patent', pair()));                                  // #1, Lienhart and Barbara
  const first = send(clarify([1]));                                       // #2 cites #1
  const a1 = await s.desk.request(first);
  const r1 = receiptOf(s.fold, first.token);
  deepStrictEqual(JSON.parse((a1 as { body: string }).body).batches, [2]);
  await s.desk.request(send(narrow(1, ['barbara'])));                     // #3 takes Lienhart out of #1
  const second = send(clarify([2]));                                     // #4 cites #2, which cites #1
  const a2 = await s.desk.request(second);
  const r2 = receiptOf(s.fold, second.token);
  const reader: AckReader = { party: 'steward', plays: ['lienhart'] };
  const book = await s.entries();
  deepStrictEqual(a2, { kind: 'reply', body: canonical(acknowledge(r2 as never, historyAt(book, r2.batches![0]!), reader)) });
  deepStrictEqual(JSON.parse((a2 as { body: string }).body).batches, []);
  // The earlier acknowledgement is fixed at its own commit: the later narrowing changes nothing in it.
  deepStrictEqual(await s.desk.request(first), a1);
  deepStrictEqual(a1, { kind: 'reply', body: canonical(acknowledge(r1 as never, historyAt(book, r1.batches![0]!), reader)) });
});

// M1.13b-r1-F1: a correction is served to the steward alone. Anyone else's fresh request, valid or not, is
// refused to its caller before any check reads the book: nothing admitted, claimed or written, and the
// steward may then use the same token.
test('a correction from anyone but the steward is unserved: nothing read, claimed or written (M1.13b-r1-F1)', async () => {
  const others: Sender[] = [
    { party: 'relay', player: 'alex', campaign: 'p05' } as Sender,
    { party: 'narrator', campaign: 'p05' } as Sender,
    { party: 'author', campaign: 'p05' } as Sender,
    { party: 'preparer', campaign: 'p05' } as Sender,
  ];
  for (const [payload, answer] of [[clarify([1]), 'wrote'], [{ ...clarify([1]), does: 'amend' }, 'refused'], [{}, 'refused']] as const) {
    const s = await vectorBook();
    const before = (await s.store.head()).commit;
    const req = send(payload);
    for (const sender of others) await rejects(s.desk.request({ ...req, sender }), RequestUnserved, sender.party);
    strictEqual((await s.store.head()).commit, before, 'nothing written');
    strictEqual(s.fold.state.requests.has(req.token), false, 'nothing admitted');
    // The steward's own request with the same token is judged as any fresh one.
    await s.desk.request(req);
    strictEqual(receiptOf(s.fold, req.token).answer, answer);
  }
});

// M1.13b-r1-F2: a member named "__proto__" is an ordinary JSON member. A correction carrying one, read
// as strict JSON reads it, is refused at its path, and the writer keeps it: the admission's payload and
// digest are the request as sent, its resend is the same refusal, and the next correction is judged.
test('a "__proto__" member is refused at its path and kept whole in the admission (M1.13b-r1-F2)', async () => {
  const fact = { shape: 'a bond', cites: [1], fields: { bearer: 'gerbott', to: ['lienhart'], rung: 'word', what: 'Pay the debt.' } };
  const c = JSON.stringify(clarify([1])).slice(1, -1);
  const f = JSON.stringify(fact).slice(1, -1);
  for (const [text, paths] of [
    [`{${c},"__proto__":1}`, ['/__proto__']],
    [`{${c},"__proto__":{"x":1}}`, ['/__proto__']],
    [`{${c},"__proto__":null}`, ['/__proto__']],
    [`{${c.replace('"does":"clarify"', '"does":"amend"')},"writes":[{${f},"__proto__":1}]}`, ['/writes/0/__proto__']],
    [`{${c},"~/":1}`, ['/~0~1']],
  ] as const) {
    const payload = readJson(text);
    if (paths[0] === '/__proto__') ok(Object.hasOwn(payload as object, '__proto__'), 'an own member, as strict JSON reads it');
    const s = await vectorBook();
    const before = (await s.store.head()).commit;
    const req = send(payload);
    strictEqual(req.payload, canonicalJson(payload as never), 'the request as sent');
    const answer = await s.desk.request(req);
    const r = receiptOf(s.fold, req.token);
    deepStrictEqual(refused(r).map((x) => [x.code, x.path]), paths.map((p) => ['request-invalid', p]), text);
    const [commit] = await s.store.commits(before + 1, before + 1);
    deepStrictEqual([commit!.entries.length, commit!.records.length], [0, 2], 'B20: admission and receipt, no batch');
    const admission = commit!.records.map((x) => JSON.parse(x.text) as Record<string, unknown>).find((x) => x.kind === 'admission')!;
    const kept = typeof admission.request === 'string' ? admission.request : canonicalJson(readJson(JSON.stringify(admission.request)) as never);
    strictEqual(kept, canonicalJson(payload as never), 'the admission keeps the payload whole');
    deepStrictEqual(await s.desk.request(req), answer, 'the resend is the same refusal');
    strictEqual((await s.store.head()).commit, before + 1, 'and writes nothing');
    const next = send(clarify([2]));
    await s.desk.request(next);
    strictEqual(receiptOf(s.fold, next.token).answer, 'wrote');
  }
});

// M1.13b-r1-F3: the acknowledgement at the real B13 boundary is the one its receipt's commit fixes, after the
// steward's identity, an opening or the book changes, and after the engine restarts: the ledger folded again
// from the store, the book read again, a fresh desk seeded. Who the steward played and what had opened at
// each commit are explicit snapshots here (the registry's and openings' own mechanisms are later work); the
// port reads the one at the receipt's commit, never today's.
type Snapshot = { readonly steward: Steward; readonly opened: ReadonlySet<number> };
async function historicalSetup(first: Snapshot) {
  const store = new MemoryStore(genesis);
  const writer = await BookWriter.open({ store, schemas, secrets, registry: TABLE });
  let fold = new LedgerFold(schemas);
  let now = first;
  const at = new Map<number, Snapshot>();
  let book: BookEntry[] = [];
  const entries = async (): Promise<BookEntry[]> =>
    (await store.commits(1, (await store.head()).commit)).flatMap((c) => c.entries.map((e) => JSON.parse(e.text) as BookEntry));
  const watched = { write: async (order: WriteOrder) => {
    const w = await writer.write(order);
    const [stored] = await store.commits(w.commit, w.commit);
    deepStrictEqual(fold.take(stored!), [], `commit ${w.commit} is lawful`);
    at.set(w.commit, now);
    book = await entries();
    return w;
  } };
  const view: CorrectionBook = {
    entry: (seq) => book.find((e) => e.seq === seq),
    hasRecord: () => false,
    narrowings: () => extractNarrowings(book),
    scene: () => null,
    asAt: (receipt) => {
      const s = at.get(receipt.position.commit)!;
      const head = receipt.batches?.[0];
      return { steward: s.steward, options: {
        narrowings: extractNarrowings(book), lookupEntry: (seq: number) => book.find((e) => e.seq === seq),
        opened: head !== undefined && s.opened.has(head), entryOpened: (seq: number) => s.opened.has(seq),
      } };
    },
  };
  const deskOf = () => new RequestDesk({ writer: watched, generation: () => 1, operations: new Map([['correction', correctionOperation({ schemas, book: view, written: () => WRITTEN })]]) });
  let desk = deskOf();
  return {
    store, entries,
    desk: () => desk,
    fold: () => fold,
    seed: (...es: EntryDraft[]) => watched.write({ entries: es, written: WRITTEN }),
    /** The registry and openings from the next commit on. */
    change: (s: Snapshot) => { now = s; },
    snapshot: (commit: number) => at.get(commit)!,
    /** The engine restarted: the ledger folded again from the store, the book read again, a fresh desk seeded from it. */
    reopen: async () => {
      fold = new LedgerFold(schemas);
      for (const c of await store.commits(1, (await store.head()).commit)) deepStrictEqual(fold.take(c), [], `commit ${c.commit} refolds`);
      book = await entries();
      desk = deskOf();
      desk.seed(fold.state);
    },
  };
}
/** M1.AMWo's history at a receipt's commit, from the engine's book and that commit's snapshot. */
function historyWith(book: readonly BookEntry[], batch: number, s: Snapshot): History {
  const entries: AckEntry[] = book.filter((e) => e.seq <= batch).map((e) => {
    const cites = e.kind === 'correction' ? { cites: [...new Set((e.payload as { concerns: number[] }).concerns)] } : {};
    // A close entry is its player's (Part 1, section 6): the oracle's owner is the character that player
    // played at the commit, so the steward reads it exactly when he was registered as that player.
    const player = typeof e.class === 'object' ? (e.class as { close: string }).close : undefined;
    const owner = player === undefined ? undefined : player === s.steward.player ? s.steward.character ?? `${player}'s unplayed` : `${player}'s character`;
    const close = player !== undefined ? { class: 'close' as const, ...(owner === undefined ? {} : { owner }) } : { class: e.class as AckEntry['class'] };
    return { seq: e.seq, ...close, audience: handlesOf(e.audience), ...cites };
  });
  const narrowings = extractNarrowings(book).filter((x) => x.seq < batch).map((x) => ({
    seq: x.entry, removes: handlesOf(book.find((e) => e.seq === x.entry)!.audience).filter((h) => !x.to.includes(h)),
  }));
  return { entries, narrowings, openings: [...s.opened] };
}
const ackReaderOf = (s: Steward): AckReader => ({ party: 'steward', plays: s.character === undefined ? [] : [s.character] });
const PLAYING_BARBARA: Steward = { role: 'steward', player: 'alex', character: 'barbara' };
const AS_PAT: Steward = { role: 'steward', player: 'pat', character: 'veit' };
/** The table's registry, as the writer's checks read it: Alex plays Lienhart, Pat plays Veit (M1.9c). */
const PLAYS: Readonly<Record<string, string>> = { alex: 'lienhart', pat: 'veit' };
const TABLE = { characterOf: (player: string) => PLAYS[player] };
/** A close entry, its player's: a whisper to his character, the one present. */
const whispered = (player: string): EntryDraft => ({
  kind: 'whispered', writer: 'narrator', class: { close: player }, audience: { present: [{ who: PLAYS[player]! }] }, fiction: DAY, scene: null,
  payload: { player, voice: 'sense', text: 'A draught.' },
});
const NONE_OPEN: ReadonlySet<number> = new Set();

for (const [name, first, draft, later, named] of [
  ['a patent entry with his character, then he plays none', PLAYING, shown('patent', pair()), { steward: ALONE, opened: NONE_OPEN }, true],
  ['a patent entry without his character, then he plays one in it', PLAYING_BARBARA, shown('patent', one), { steward: PLAYING, opened: NONE_OPEN }, false],
  ['his own close entry, then he is registered as no player', PLAYING, whispered('alex'), { steward: ALONE, opened: NONE_OPEN }, true],
  ["another player's close entry, then he is registered as its player", PLAYING, whispered('pat'), { steward: AS_PAT, opened: NONE_OPEN }, false],
  ['a close entry while he is registered as no player, then as its player', ALONE, whispered('alex'), { steward: PLAYING, opened: NONE_OPEN }, false],
  ['a patent entry with no audience', PLAYING, shown('patent', none), { steward: PLAYING, opened: NONE_OPEN }, false],
  ['a sealed entry, then it and the correction open', PLAYING, sealed(null), { steward: PLAYING, opened: new Set([1, 2]) }, false],
  ['a blind entry, then it and the correction open', PLAYING, blind(), { steward: PLAYING, opened: new Set([1, 2]) }, false],
] as const) {
  test(`the acknowledgement stands as its commit fixed it, through a change and a restart (M1.13b-r1-F3): ${name}`, async () => {
    const s = await historicalSetup({ steward: first, opened: NONE_OPEN });
    await s.seed(draft);
    const req = send(clarify([1]));
    const answer = await s.desk().request(req);
    const receipt = receiptOf(s.fold(), req.token);
    strictEqual(receipt.answer, 'wrote');
    const book = await s.entries();
    const expected = canonical(acknowledge(receipt as never, historyWith(book, receipt.batches![0]!, s.snapshot(receipt.position.commit)), ackReaderOf(first)));
    deepStrictEqual(answer, { kind: 'reply', body: expected });
    strictEqual(JSON.parse(expected).batches.length > 0, named, 'the case names its batch, or not');
    // What would be answered from today's registry and openings, were the port to read them: the case bites.
    const today = canonical(acknowledge(receipt as never, historyWith(book, receipt.batches![0]!, later), ackReaderOf(later.steward)));
    if (name !== 'a patent entry with no audience') ok(today !== expected, 'a later reading would answer otherwise');
    // The change, a later commit, then a restart.
    s.change(later);
    await s.seed(shown('patent', pair()));
    await s.reopen();
    const head = (await s.store.head()).commit;
    deepStrictEqual(await s.desk().status({ sender: steward, generation: 1, token: req.token }), answer, 'the status question gets the first bytes');
    deepStrictEqual(await s.desk().request(req), answer, 'the resend gets the first bytes');
    strictEqual((await s.store.head()).commit, head, 'and nothing is written');
    for (const f of LEDGER_FIELDS) ok(!(f in (JSON.parse(expected) as object)), `no ${f}`);
  });
}

test('a refused correction keeps its refused acknowledgement through a change and a restart (M1.13b-r1-F3)', async () => {
  const s = await historicalSetup({ steward: PLAYING, opened: NONE_OPEN });
  await s.seed(shown('patent', pair()));
  const req = send({ ...clarify([1]), does: 'amend' });
  const answer = await s.desk().request(req);
  const receipt = receiptOf(s.fold(), req.token);
  deepStrictEqual(answer, { kind: 'reply', body: canonical(deriveSenderAck(receipt as unknown as LedgerReceipt)) });
  s.change({ steward: ALONE, opened: new Set([1]) });
  await s.seed(shown('patent', pair()));
  await s.reopen();
  const head = (await s.store.head()).commit;
  deepStrictEqual(await s.desk().status({ sender: steward, generation: 1, token: req.token }), answer);
  deepStrictEqual(await s.desk().request(req), answer);
  strictEqual((await s.store.head()).commit, head);
  const next = send(clarify([1]));
  await s.desk().request(next);
  strictEqual(receiptOf(s.fold(), next.token).answer, 'wrote', 'the next correction is judged and written');
});

// M1.13b-r2-F1: a narrowing committed after a correction's receipt is no narrowing of it. The steward's
// first reply is lost; a real B13 narrowing then takes his character out of the cited entry; the engine
// restarts. His status question and resend, answered by the historical renderer on a fresh desk, never a
// cached reply, still name the batch, in the bytes M1.AMWo's oracle derives at the receipt's commit. A
// fresh correction citing that one, judged after the narrowing, names none.
test('a later narrowing does not reach back: a lost reply, a narrowing, a restart (M1.13b-r2-F1)', async () => {
  const s = await historicalSetup({ steward: PLAYING, opened: NONE_OPEN });
  const reader = ackReaderOf(PLAYING);
  await s.seed(shown('patent', pair()));                                  // #1, Lienhart and Barbara
  const req = send(clarify([1]));                                         // #2 cites #1; its reply is lost
  await s.desk().request(req);
  const receipt = receiptOf(s.fold(), req.token);
  strictEqual(receipt.answer, 'wrote');
  deepStrictEqual(receipt.batches, [2]);
  const narrowing = send(narrow(1, ['barbara']));                         // #3 takes Lienhart out of #1
  await s.desk().request(narrowing);
  strictEqual(receiptOf(s.fold(), narrowing.token).answer, 'wrote');
  const book = await s.entries();
  strictEqual(book.length, 3);
  const expected = canonical(acknowledge(receipt as never, historyWith(book, 2, s.snapshot(receipt.position.commit)), reader));
  deepStrictEqual(JSON.parse(expected).batches, [2], 'at its commit, #2 is his to read');
  // Were the narrowing read back into #2's commit, the same oracle would name no batch: the case bites.
  const present: History = { ...historyWith(book, 2, s.snapshot(receipt.position.commit)), narrowings: [{ seq: 1, removes: ['lienhart'] }] };
  deepStrictEqual(JSON.parse(canonical(acknowledge(receipt as never, present, reader))).batches, []);

  await s.reopen();
  const head = (await s.store.head()).commit;
  const status = await s.desk().status({ sender: steward, generation: 1, token: req.token });
  deepStrictEqual(status, { kind: 'reply', body: expected }, 'the status question gets the bytes its commit fixed');
  deepStrictEqual(await s.desk().request(req), status, 'and so does the resend');
  strictEqual((await s.store.head()).commit, head, 'and nothing is written');
  for (const f of LEDGER_FIELDS) ok(!(f in (JSON.parse(expected) as object)), `no ${f}`);

  // A fresh correction of #2, judged after the narrowing: #2 now cites an entry he is out of.
  const later = send(clarify([2]));                                       // #4 cites #2, which cites #1
  const a4 = await s.desk().request(later);
  const r4 = receiptOf(s.fold(), later.token);
  strictEqual(r4.answer, 'wrote');
  deepStrictEqual(r4.batches, [4]);
  const expected4 = canonical(acknowledge(r4 as never, historyWith(await s.entries(), 4, s.snapshot(r4.position.commit)), reader));
  deepStrictEqual(a4, { kind: 'reply', body: expected4 });
  deepStrictEqual(JSON.parse(expected4).batches, [], 'judged after the narrowing, #4 names no batch');
  ok(expected4 !== expected);
});
