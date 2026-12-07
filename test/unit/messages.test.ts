// M1.12: a player's message, his aside and a session's opening (B1, B12), with their refusals
// in the ledger alone (Part 8, sections 5, 33, 36 and 38). Each commit is run through the ledger
// fold, so every one is checked against P8-I5 too. The refusal expectations are M1.AMPo's,
// M1.AMQo's and M1.AMYo's independent vectors, and the replies M1.AMWo's and M1.AMXo's
// acknowledgements, all run through the real desk and writer.
import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import type { Receipt } from '../../src/core/ledger.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import type { BookEntry, Reader } from '../../src/core/audience.ts';
import { messageOperations, type MessageBook } from '../../src/core/messages.ts';
import type { Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk, RequestUnserved } from '../../src/core/requests.ts';
import { readJson } from '../../src/core/strict-json.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter, type WriteOrder } from '../../src/core/writer.ts';
import { invalidCases } from '../oracles/request-payload-vectors.ts';
import { auditRefusalPaths, refusalPathCases } from '../oracles/refusal-path-vectors.ts';
import { deriveSenderAck, type LedgerReceipt } from '../oracles/sender-ack-vectors.ts';
import { acknowledge, canonical, LEDGER_FIELDS, type Entry as AckEntry, type Reader as AckReader } from '../oracles/written-ack-vectors.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = canonicalJson({ campaign: 'a test of messages' });
const lienhart: Sender = { party: 'relay', campaign: 'p05', player: 'lienhart' };
const steward: Sender = { party: 'steward', campaign: 'p05' };
const FICTION = { day: '1495-09-16', minute: 600 };
// The vectors' fixture: lienhart plays hans, barbara plays greta; clerk is an NPC; nobody else plays.
const PCS: ReadonlyMap<string, string> = new Map([['hans', 'lienhart'], ['greta', 'barbara']]);

async function setup(pending?: number) {
  const store = new MemoryStore(genesis);
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  const fold = new LedgerFold(schemas);
  let sessions = 0;
  let written: BookEntry[] = [];
  const book: MessageBook = {
    playerOf: (c) => PCS.get(c),
    hasCharacter: (p) => [...PCS.values()].includes(p),
    pendingStop: () => pending,
    now: () => ({ fiction: FICTION, scene: null }),
    sessions: () => sessions,
    entry: (seq) => written.find((e) => e.seq === seq),
    // The registry is fixed in this fixture, so the sender as he stood at the receipt's commit is
    // his admission's sender with the character registered to him; no narrowings or openings here.
    asAt: (receipt) => ({ reader: readerOf(fold.state.requests.get(receipt.token)!.admission!.sender), options: {} }),
  };
  const watched = { write: async (order: WriteOrder) => {
    const w = await writer.write(order);
    const [stored] = await store.commits(w.commit, w.commit);
    deepStrictEqual(fold.take(stored!), [], `commit ${w.commit} is lawful`);
    for (const e of w.entries) {
      const entry = JSON.parse(e.text) as BookEntry;
      written = [...written, entry];
      if ((entry.payload as { what?: string }).what === 'session') sessions++;
    }
    return w;
  } };
  const desk = new RequestDesk({ writer: watched, generation: () => 1, operations: messageOperations({ schemas, book, written: () => '2026-12-06T04:00:00Z' }) });
  return { store, desk, fold };
}
let n = 0;
const token = () => `msg-token-${String(++n).padStart(8, '0')}`;
const send = (operation: string, payload: unknown, sender = operation === 'session' ? steward : lienhart, t = token()) =>
  ({ sender, generation: 1, token: t, operation, payload: canonicalJson(payload as never) });
const receiptOf = (fold: LedgerFold, t: string): Receipt => fold.state.requests.get(t)!.receipt!;
const entriesOf = async (store: MemoryStore) => (await store.commits(1, (await store.head()).commit)).flatMap((c) => c.entries.map((e) => JSON.parse(e.text)));
const characterOf = (player: string): string | undefined => [...PCS].find(([, p]) => p === player)?.[0];
function readerOf(sender: Sender): Reader {
  if (sender.party === 'steward') return { role: 'steward' };
  return { role: 'player', player: sender.player!, character: characterOf(sender.player!)! };
}
const faultsOf = (r: Receipt) => (r.reply as { refused: { code: string; path: string; stands_if: string }[] }).refused;
/** M1.AMXo's refused acknowledgement of a receipt. */
const refusedAck = (r: Receipt) => ({ kind: 'reply', body: canonical(deriveSenderAck(r as unknown as LedgerReceipt)) });
/** M1.AMWo's written acknowledgement of a receipt, from the book at its commit as the oracle reads it. */
async function writtenAck(store: MemoryStore, r: Receipt, reader: AckReader) {
  const entries: AckEntry[] = (await entriesOf(store)).filter((e) => e.seq <= r.batches![r.batches!.length - 1]!).map((e) => {
    const handles = 'present' in e.audience ? (e.audience.present as { who: string }[]).map((x) => x.who) : [];
    // A close entry is its player's (Part 1, section 6): the oracle's owner is the character he plays.
    const owner = typeof e.class === 'object' ? characterOf(e.class.close) ?? `${e.class.close}'s unplayed` : undefined;
    return { seq: e.seq, class: typeof e.class === 'object' ? 'close' : e.class, audience: handles, ...(owner === undefined ? {} : { owner }) };
  });
  return { kind: 'reply', body: canonical(acknowledge(r as never, { entries, narrowings: [], openings: [] }, reader)) };
}
const AS_LIENHART: AckReader = { party: 'relay', plays: ['hans'] };
const AS_STEWARD: AckReader = { party: 'steward', plays: [] };

// M1.AMYo: section 5's *Which paths a schema fault names*, through the real desk, for each message, aside
// and session's opening among its vectors. A refused one is `request-invalid` at exactly its paths, in
// order (M1.12-r0-F1, F2); a valid one earns no schema refusal (a later check may still refuse it).
for (const c of refusalPathCases.filter((v) => v.operation === 'message' || v.operation === 'aside' || v.operation === 'session')) {
  test(`schema fault paths as adopted (M1.AMYo): ${c.id}`, async () => {
    const { desk, fold } = await setup();
    const req = send(c.operation, c.payload);
    await desk.request(req);
    const r = receiptOf(fold, req.token);
    if (c.paths.length === 0) {
      ok(r.answer !== 'refused' || faultsOf(r).every((f) => f.code !== 'request-invalid'), c.id);
    } else {
      strictEqual(r.answer, 'refused');
      ok(auditRefusalPaths(c, faultsOf(r).map((f) => ({ code: f.code, path: f.path }))), `${c.id}: ${JSON.stringify(faultsOf(r).map((f) => f.path))}`);
    }
  });
}

for (const c of invalidCases) {
  test(`refused in the ledger alone, in order (M1.AMPo, M1.AMQo): ${c.name}`, async () => {
    const { store, desk, fold } = await setup();
    const req = send(c.operation, c.payload);
    const answer = await desk.request(req);
    const r = receiptOf(fold, req.token);
    strictEqual(r.answer, 'refused');
    const refused = (r.reply as { refused: { code: string; path: string; stands_if: string }[] }).refused;
    deepStrictEqual(refused.map((f) => [f.code, f.path]), c.faults.map((f) => [f.code, f.path]));
    ok(refused.every((f) => f.stands_if.length > 0));
    // B20: its admission and receipt alone, with no batch; the reply is the receipt's.
    const [commit] = await store.commits(1, 1);
    deepStrictEqual([commit!.entries.length, commit!.records.length], [0, 2]);
    // His acknowledgement is M1.AMXo's refused one: token, generation, answer and refusals alone.
    deepStrictEqual(answer, refusedAck(r));
    // A resend gets the same refusal and writes nothing.
    deepStrictEqual(await desk.request(req), answer);
    strictEqual((await store.head()).commit, 1);
  });
}

test('a message writes his said entry, from his credential, answered by his acknowledgement (B1)', async () => {
  const { store, desk, fold } = await setup();
  const req = send('message', { character: 'hans', text: 'I pay "Kirchner".' });
  const answer = await desk.request(req);
  const [said] = await entriesOf(store);
  deepStrictEqual([said.kind, said.writer, said.class, said.audience, said.payload, said.request],
    ['said', 'relay', { close: 'lienhart' }, { present: [{ who: 'hans' }] }, { player: 'lienhart', character: 'hans', text: 'I pay "Kirchner".' }, req.token]);
  const r = receiptOf(fold, req.token);
  deepStrictEqual(r.batches, [1]);
  // M1.12-r0-F3: the adopted acknowledgement (M1.AMWo), never the receipt: his own close entry is his.
  const expected = await writtenAck(store, r, AS_LIENHART);
  deepStrictEqual(answer, expected);
  deepStrictEqual(JSON.parse(expected.body), { token: req.token, generation: 1, answer: 'wrote', batches: [1] });
  for (const f of LEDGER_FIELDS) ok(!(f in JSON.parse(expected.body)), `no ${f}`);
  deepStrictEqual(await desk.request(req), answer, 'the resend gets the same bytes');
  deepStrictEqual(await desk.status({ sender: lienhart, generation: 1, token: req.token }), answer, 'and so does a status question');
});

test('a message with words and a tap writes no declaration; a tap alone with no pending stop is refused not-his-stop', async () => {
  const { store, desk, fold } = await setup();
  await desk.request(send('message', { character: 'hans', text: 'I strike.', declares: { stop: 7, pass: true } }));
  const [said] = await entriesOf(store);
  strictEqual('declares' in said.payload, false);
  const tap = send('message', { character: 'hans', text: '', declares: { stop: 7, pass: true } });
  await desk.request(tap);
  deepStrictEqual((receiptOf(fold, tap.token).reply as { refused: { code: string; path: string }[] }).refused.map((f) => [f.code, f.path]), [['not-his-stop', '/declares/stop']]);
});

test('an aside writes his aside entry, from player, to nobody in the fiction', async () => {
  const { store, desk, fold } = await setup();
  const req = send('aside', { text: 'Is the shop still open?' });
  const answer = await desk.request(req);
  const [aside] = await entriesOf(store);
  deepStrictEqual([aside.kind, aside.class, aside.audience, aside.payload], ['aside', { close: 'lienhart' }, { none: true }, { from: 'player', player: 'lienhart', text: 'Is the shop still open?' }]);
  const expected = await writtenAck(store, receiptOf(fold, req.token), AS_LIENHART);
  deepStrictEqual(answer, expected);
  deepStrictEqual(JSON.parse(expected.body).batches, [1], 'his own aside is his to read');
});

test('a session\'s opening writes its session entry, numbered by the book; a refused one opens none (B12, B20)', async () => {
  const { store, desk } = await setup();
  await desk.request(send('session', { players: ['lienhart', 'barbara'] }));
  await desk.request(send('session', { players: [] }));
  await desk.request(send('session', { players: ['absent'] }));
  // Two in flight at once never read the same count.
  await Promise.all([desk.request(send('session', { players: ['barbara'] })), desk.request(send('session', { players: ['lienhart'] }))]);
  const sessions = (await entriesOf(store)).filter((e) => e.payload.what === 'session');
  deepStrictEqual(sessions.map((e) => [e.kind, e.writer, e.class, e.audience, e.payload.fields]), [
    ['world', 'engine', 'patent', { none: true }, { session: 1, players: ['lienhart', 'barbara'] }],
    ['world', 'engine', 'patent', { none: true }, { session: 2, players: ['barbara'] }],
    ['world', 'engine', 'patent', { none: true }, { session: 3, players: ['lienhart'] }],
  ]);
});

// M1.12-r0-F3: a session's entry is patent with no audience, so the steward, who plays no character
// here, may read none of it: his acknowledgement says it was written and names no batch (section 5).
test('a session\'s opening is acknowledged as written, naming the batches he may read: here none (B12)', async () => {
  const { store, desk, fold } = await setup();
  const req = send('session', { players: ['lienhart'] });
  const answer = await desk.request(req);
  const r = receiptOf(fold, req.token);
  deepStrictEqual(r.batches, [1]);
  const expected = await writtenAck(store, r, AS_STEWARD);
  deepStrictEqual(answer, expected);
  deepStrictEqual(JSON.parse(expected.body), { token: req.token, generation: 1, answer: 'wrote', batches: [] });
  deepStrictEqual(await desk.request(req), answer);
});

// M1.12-r0-F1: member names are the payload's own, decoded, ordered by UTF-16 code units, an array's
// indices by number, a prefix first; never read from the validator's prose. Sol's controls and more,
// each refused durably (B20), the same on a resend, and the next request judged.
const BACKSLASH = String.fromCharCode(92);
for (const [extras, paths] of [
  [['2', '10'], ['/10', '/2']],
  [['/', '0'], ['/~1', '/0']],
  [['a"b'], ['/a"b']],
  [[`a${BACKSLASH}b`, '~', ''], ['/', `/a${BACKSLASH}b`, '/~0']],
  [['~1', '~0', '/0'], ['/~10', '/~00', '/~01']],
] as const) {
  test(`an extra member is refused at its own path, in section 38's order (M1.12-r0-F1): ${JSON.stringify(extras)}`, async () => {
    const payload: Record<string, unknown> = { text: 'x' };
    for (const m of extras) Object.defineProperty(payload, m, { value: 1, enumerable: true, writable: true, configurable: true });
    const { store, desk, fold } = await setup();
    const req = send('aside', payload);
    const answer = await desk.request(req);
    const r = receiptOf(fold, req.token);
    deepStrictEqual(faultsOf(r).map((f) => [f.code, f.path]), paths.map((p) => ['request-invalid', p]));
    const [commit] = await store.commits(1, 1);
    deepStrictEqual([commit!.entries.length, commit!.records.length], [0, 2], 'B20: admission and receipt, no batch');
    deepStrictEqual(answer, refusedAck(r));
    deepStrictEqual(await desk.request(req), answer, 'the resend is the same refusal');
    strictEqual((await store.head()).commit, 1, 'and writes nothing');
    const next = send('aside', { text: 'y' });
    await desk.request(next);
    strictEqual(receiptOf(fold, next.token).answer, 'wrote');
  });
}

// M1.12-r0-F2: a nested false schema, a missing conditional member, a union and an array of the wrong
// kind are each refused at their paths, never passed on to registration, quotations or the said entry.
for (const [name, declares, paths] of [
  ['an opening on a non-striking act', { stop: 7, do: 'Wait', opening: { height: 'high', side: 'weapon side' } }, ['/declares/opening']],
  ['terms with no bonds', { stop: 7, words: [{ says: 'terms' }] }, ['/declares/words/0/bonds']],
  ['a standing order of no kind', { stop: 7, standing: { until: 'he is down' } }, ['/declares/standing']],
  ['a declaration that is not an object', [7], ['/declares']],
] as const) {
  test(`a declaration its schema refuses is refused in the ledger alone, with words or without (M1.12-r0-F2): ${name}`, async () => {
    for (const text of ['I wait.', '']) {
      const { store, desk, fold } = await setup(7);
      const req = send('message', { character: 'hans', text, declares });
      const answer = await desk.request(req);
      const r = receiptOf(fold, req.token);
      deepStrictEqual(faultsOf(r).map((f) => [f.code, f.path]), paths.map((p) => ['request-invalid', p]), `${name}, text ${JSON.stringify(text)}`);
      deepStrictEqual(await entriesOf(store), [], 'no entry written');
      deepStrictEqual(answer, refusedAck(r));
      deepStrictEqual(await desk.request(req), answer);
      strictEqual((await store.head()).commit, 1);
    }
  });
}

// A message and an aside are the relay's, a session's opening the steward's (section 4): anyone else's
// fresh request is refused to its caller, nothing admitted or written, and its token stays free.
test('each operation is served to its own party alone', async () => {
  for (const [operation, payload, others] of [
    ['message', { character: 'hans', text: 'I wait.' }, [steward]],
    ['aside', { text: 'Still open?' }, [steward]],
    ['session', { players: ['lienhart'] }, [lienhart]],
  ] as const) {
    const { store, desk, fold } = await setup();
    const req = send(operation, payload);
    for (const sender of others) await rejects(desk.request({ ...req, sender }), RequestUnserved, `${operation} from the ${sender.party}`);
    strictEqual((await store.head()).commit, 0, 'nothing written');
    strictEqual(fold.state.requests.has(req.token), false, 'nothing admitted');
    await desk.request(req);
    strictEqual(receiptOf(fold, req.token).answer, 'wrote');
  }
});

// A payload read as strict JSON keeps a member named "__proto__" as its own: refused at its path.
test('a "__proto__" member in a message is refused at its path', async () => {
  const { desk, fold } = await setup();
  const payload = readJson('{"character":"hans","text":"x","__proto__":{"a":1}}');
  const req = send('message', payload);
  await desk.request(req);
  deepStrictEqual(faultsOf(receiptOf(fold, req.token)).map((f) => [f.code, f.path]), [['request-invalid', '/__proto__']]);
});
