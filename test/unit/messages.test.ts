// M1.12: a player's message, his aside and a session's opening (B1, B12), with their refusals
// in the ledger alone (Part 8, sections 5, 33, 36 and 38). Each commit is run through the ledger
// fold, so every one is checked against P8-I5 too. The refusal expectations are M1.AMPo's and
// M1.AMQo's independent vectors, run through the real desk and writer.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import type { Receipt } from '../../src/core/ledger.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import { comparePointers, messageOperations, schemaFaults, type MessageBook } from '../../src/core/messages.ts';
import type { Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter, type WriteOrder } from '../../src/core/writer.ts';
import { invalidCases } from '../oracles/request-payload-vectors.ts';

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
  const book: MessageBook = {
    playerOf: (c) => PCS.get(c),
    hasCharacter: (p) => [...PCS.values()].includes(p),
    pendingStop: () => pending,
    now: () => ({ fiction: FICTION, scene: null }),
    sessions: () => sessions,
  };
  const watched = { write: async (order: WriteOrder) => {
    const w = await writer.write(order);
    const [stored] = await store.commits(w.commit, w.commit);
    deepStrictEqual(fold.take(stored!), [], `commit ${w.commit} is lawful`);
    for (const e of w.entries) if (JSON.parse(e.text).payload?.what === 'session') sessions++;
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

test('pointers in section 38\'s order: numeric indices, UTF-16 member names, a prefix first', () => {
  const sorted = ['/players/10', '/text', '/players/2', '/character', '/players', '/b', '/B'].sort(comparePointers);
  deepStrictEqual(sorted, ['/B', '/b', '/character', '/players', '/players/2', '/players/10', '/text']);
});

test('a schema fault\'s path is what is missing or wrong, each once', () => {
  deepStrictEqual(schemaFaults(schemas, 'urn:atra:zero:crash:request:message', { text: 'x' }), ['/character']);
  deepStrictEqual(schemaFaults(schemas, 'urn:atra:zero:crash:request:message', { character: 'hans', text: 'x', player: 'b' }), ['/player']);
  deepStrictEqual(schemaFaults(schemas, 'urn:atra:zero:crash:request:session', { players: ['a', 'b', 2, 'c', 'd', 'e', 'f', 'g', 'h', 'i', 10] }), ['/players/2', '/players/10']);
});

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
    deepStrictEqual(answer, { kind: 'reply', body: canonicalJson(r.reply!) });
    // A resend gets the same refusal and writes nothing.
    deepStrictEqual(await desk.request(req), answer);
    strictEqual((await store.head()).commit, 1);
  });
}

test('a message writes his said entry, from his credential, answered by its receipt (B1)', async () => {
  const { store, desk, fold } = await setup();
  const req = send('message', { character: 'hans', text: 'I pay "Kirchner".' });
  const answer = await desk.request(req);
  const [said] = await entriesOf(store);
  deepStrictEqual([said.kind, said.writer, said.class, said.audience, said.payload, said.request],
    ['said', 'relay', { close: 'lienhart' }, { present: [{ who: 'hans' }] }, { player: 'lienhart', character: 'hans', text: 'I pay "Kirchner".' }, req.token]);
  deepStrictEqual(receiptOf(fold, req.token).batches, [1]);
  deepStrictEqual(answer, { kind: 'reply', body: canonicalJson({ answer: 'wrote', batches: [1] }) });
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
  const { store, desk } = await setup();
  await desk.request(send('aside', { text: 'Is the shop still open?' }));
  const [aside] = await entriesOf(store);
  deepStrictEqual([aside.kind, aside.class, aside.audience, aside.payload], ['aside', { close: 'lienhart' }, { none: true }, { from: 'player', player: 'lienhart', text: 'Is the shop still open?' }]);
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
