// M1.24on: P7-I12/P7-I13 at the actual message, aside and session desks.
// Part 7 §§5,7; Part 8 §§4,5,11,33,36,38,41–43; Part 3 §4.2.
// A synthetic registry drives real request/writer/store code, with play secrets.
// No M2 hand-off, M3 fight execution, session anchor or packaged play claim.
import { deepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { BookEntry, Reader } from '../../src/core/audience.ts';
import { playSecrets } from '../../src/core/genesis.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import { messageOperations, type MessageBook } from '../../src/core/messages.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk, RequestUnserved } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { IngressStore, checkFreshIngressRoles, checkAnsweredIngressRoles } from '../support/ingress-history.ts';
import { refusalPathCases } from './refusal-path-vectors.ts';
import { checkIngressOutbox, outboxSchedules, type IngressOutboxSpec } from './ingress-outbox-history.ts';
import { observeIngressOutbox, ingressOutboxControls } from '../support/ingress-outbox.ts';
import { checkIngressHistory } from './ingress-refusal-history.ts';
import { BookWriter, type WriteOrder } from '../../src/core/writer.ts';
import { checkRefusal, checkRejectedIngress, checkRequestInvalidRemedy, forcingMutations, type RefusalObservation, type RefusalObligation } from './refusal-invariants.ts';
import { checkMissingDeskReceipt } from './desk-receipt-control.ts';
import { canonical } from './written-ack-vectors.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = canonical({ seed: 'ab'.repeat(32), confessional_key: 'cd'.repeat(32) });
const fiction = { day: '1495-09-16', minute: 600 };
const written = '2026-12-08T01:18:00Z';
const relay = { party: 'relay', campaign: 'p05', player: 'lienhart' } as const;
const steward = { party: 'steward', campaign: 'p05' } as const;
const pcs = new Map([['hans', 'lienhart'], ['greta', 'barbara']]);
const characterOf = (p: string) => [...pcs].find(([, player]) => player === p)?.[0];
const first = 'relay-forcing-token-00001';
const fresh = 'relay-forcing-token-00002';
const forcingTable = { draws: [{ key: ['z1', 'account'], number: 0 }] };
const forbiddenValues = [null, false, 0, 'forcing', [], {}, forcingTable] as const;

async function fixture() {
  const store = new IngressStore(genesis);
  const acquired = await store.prefix();
  const writer = await BookWriter.open({ store, schemas, secrets: playSecrets(genesis), registry: { characterOf } });
  const fold = new LedgerFold(schemas);
  let held: BookEntry[] = [];
  let sessions = 0;
  function reader(sender: Sender): Reader {
    return sender.party === 'steward' ? { role: 'steward' } :
      { role: 'player', player: sender.player!, character: characterOf(sender.player!)! };
  }
  const book: MessageBook = {
    playerOf: c => pcs.get(c),
    hasCharacter: p => characterOf(p) !== undefined,
    pendingStop: () => undefined,
    now: () => ({ fiction, scene: null }),
    sessions: () => sessions,
    entry: seq => held.find(e => e.seq === seq),
    asAt: receipt => ({ reader: reader(fold.state.requests.get(receipt.token)!.admission!.sender), options: {} }),
  };
  const watched = { write: async (order: WriteOrder) => {
    const result = await writer.write(order);
    const [stored] = await store.commits(result.commit, result.commit);
    deepStrictEqual(fold.take(stored!), []);
    for (const e of stored!.entries) {
      const entry = JSON.parse(e.text) as BookEntry;
      held.push(entry);
      if ((entry.payload as { what?: string }).what === 'session') sessions++;
    }
    return result;
  } };
  const desk = new RequestDesk({ writer: watched, generation: () => 1,
    operations: messageOperations({ schemas, book, written: () => written }) });
  const snapshot = async () => {
    const head = await store.head();
    return structuredClone({ commits: head.commit === 0 ? [] : await store.commits(1, head.commit),
      state: { seq: head.seq, chain: writer.head.chain, held, sessions, moment: book.now() } });
  };
  return { desk, snapshot, store, acquired };
}

type Operation = 'message' | 'aside' | 'session';
type Case = { name: string; operation: Operation; payload: unknown; paths: readonly string[] };
const cases: readonly Case[] = [
  { name: 'message without tap', operation: 'message', payload: { character: 'hans', text: 'The forcing of the door.' }, paths: [''] },
  { name: 'message pass', operation: 'message', payload: { character: 'hans', text: 'I wait.', declares: { stop: 7, pass: true } }, paths: ['', '/declares'] },
  { name: 'message feint', operation: 'message', payload: { character: 'hans', text: 'I feint.',
    declares: { stop: 7, do: 'Feint', target: 'greta', opening: { height: 'low', side: 'other side' },
      feint_shows: { height: 'high', side: 'weapon side' } } }, paths: ['', '/declares', '/declares/opening', '/declares/feint_shows'] },
  { name: 'message words and sign', operation: 'message', payload: { character: 'hans', text: 'I offer terms.',
    declares: { stop: 7, words: [{ says: 'terms', bonds: [1] }, { says: 'the peace' }],
      sign: { offers: 'a yield', by: 'the hilt held out', to: 'greta' } } }, paths: ['', '/declares', '/declares/words/0', '/declares/words/1', '/declares/sign'] },
  { name: 'message care', operation: 'message', payload: { character: 'hans', text: 'I tend her.',
    declares: { stop: 7, do: 'Other', other: 'tend', care: { patient: 'greta', procedures: ['Bind'] } } }, paths: ['', '/declares', '/declares/care'] },
  { name: 'message standing', operation: 'message', payload: { character: 'hans', text: 'I keep fighting.',
    declares: { stop: 7, standing: { until: 'he is down', force: 'full' } } }, paths: ['', '/declares', '/declares/standing'] },
  { name: 'aside', operation: 'aside', payload: { text: 'What does forcing mean?' }, paths: [''] },
  { name: 'session', operation: 'session', payload: { players: ['lienhart', 'barbara'] }, paths: [''] },
];
const senderOf = (op: Operation): Sender => op === 'session' ? steward : relay;
const send = (operation: Operation, payload: unknown, token = first, sender = senderOf(operation)) =>
  ({ sender, generation: 1, operation, token, payload: canonical(payload) });
function body(answer: Answer) {
  if (answer.kind !== 'reply') throw new Error('expected reply, got ' + answer.kind);
  const parsed = JSON.parse(answer.body);
  strictEqual(answer.body, canonical(parsed));
  return parsed;
}
function at(payload: unknown, pointer: string): Record<string, unknown> {
  let target = payload as Record<string, unknown>;
  for (const p of pointer.split('/').slice(1)) target = target[p] as Record<string, unknown>;
  return target;
}
// §43 names a value union's own path, not one of its alternatives.
const rejectedPath = (p: string) => p === '/declares/standing' ? p : p + '/forcing';

async function valid(c: Case, f: Awaited<ReturnType<typeof fixture>>, token: string) {
  const payload = c.payload as { text?: string; players?: string[] };
  deepStrictEqual(body(await f.desk.request(send(c.operation, c.payload, token))),
    { token, generation: 1, answer: 'wrote', batches: c.operation === 'session' ? [] : [1] });
  const s = await f.snapshot();
  strictEqual(s.state.held.length, 1);
  const entry = s.state.held[0]!;
  strictEqual(entry.request, token);
  if (c.operation === 'message') {
    deepStrictEqual([entry.kind, entry.writer, entry.payload], ['said', 'relay', { player: 'lienhart', character: 'hans', text: payload.text }]);
  } else if (c.operation === 'aside') {
    deepStrictEqual([entry.kind, entry.writer, entry.payload], ['aside', 'relay', { from: 'player', player: 'lienhart', text: payload.text }]);
  } else {
    deepStrictEqual([entry.kind, entry.writer, entry.payload], ['world', 'engine', { what: 'session', fields: { session: 1, players: payload.players } }]);
    strictEqual(s.state.sessions, 1);
  }
  return s;
}

async function refused(c: Case, payload: unknown, paths: readonly string[], roles = false) {
  const f = await fixture();
  const request = send(c.operation, payload);
  if (roles) await checkFreshIngressRoles(f.desk, request, f.snapshot);
  const before = await f.snapshot(), beforePrefix=await f.store.prefix();
  const answer = await f.desk.request(request);
  const after = await f.snapshot(), replyPrefix=await f.store.prefix();
  const replay = await f.desk.request(request), resendPrefix=await f.store.prefix();
  const status = await f.desk.status({ sender: request.sender, generation: 1, token: first });
  const afterReplay = await f.snapshot(), statusPrefix=await f.store.prefix();
  const reply = body(answer);
  strictEqual(reply.answer, 'refused');
  strictEqual(reply.refused.length, paths.length);
  const refused = paths.map((path, i) => {
    const remedy: unknown = reply.refused[i]?.stands_if;
    checkRequestInvalidRemedy(remedy);
    ok(typeof remedy === 'string' && remedy.length > 0);
    return { code: 'request-invalid', path, stands_if: remedy };
  });
  const expected: RefusalObligation = { token: first, generation: 1, sender: { ...request.sender },
    operation: c.operation, payload, reply: { refused } };
  const observed: RefusalObservation = { before, after, reply, afterReplay, replay: body(replay) };
  checkRefusal(observed, expected);
  checkRejectedIngress({ admitted: reply.answer !== 'refused', before: before.state, after: after.state });
  deepStrictEqual(replay, answer);
  deepStrictEqual(status, answer);
  deepStrictEqual(await f.desk.request(send(c.operation,c.payload)),{kind:'status',status:'token-mismatch'});
  const mismatchPrefix=await f.store.prefix();
  if (roles) await checkAnsweredIngressRoles(f.desk, request, f.snapshot);
  checkIngressHistory({acquired:f.acquired,physical:f.store.physical,points:[
    {label:'before',prefix:beforePrefix},{label:'reply',prefix:replyPrefix},{label:'resend',prefix:resendPrefix},
    {label:'status',prefix:statusPrefix},{label:'token-mismatch',prefix:mismatchPrefix},
  ]},'relay',genesis,expected);
  const fixed = await valid(c, f, fresh);
  strictEqual(fixed.commits.length, 2);
  return { observed, expected };
}

for (const c of cases) {
  test('M1.24on P7-I13 actual ' + c.name + ': forcing at every fixture object', async () => {
    strictEqual((await valid(c, await fixture(), first)).commits.length, 1);
    const generated = forcingMutations(c.payload);
    strictEqual(generated.length, c.paths.length);
    for (const [i, p] of c.paths.entries()) {
      // Confirm exactly one inserted member; never let the engine enumerate paths.
      const repaired = structuredClone(generated[i]);
      deepStrictEqual(at(repaired, p).forcing, forcingTable);
      delete at(repaired, p).forcing;
      deepStrictEqual(repaired, c.payload);
      for (const value of forbiddenValues) {
        const mutant = structuredClone(c.payload);
        at(mutant, p).forcing = value;
        await refused(c, mutant, [rejectedPath(p)]);
      }
    }
  });
}

test('M1.24on schema check wins over registration and malformed quotation; all paths in order', async () => {
  const c = cases[2]!;
  const mutant = structuredClone(c.payload) as Record<string, unknown>;
  mutant.character = 'unknown';
  mutant.text = 'I say "unclosed';
  for (const p of c.paths) at(mutant, p).forcing = false;
  await refused(c, mutant, ['/declares/feint_shows/forcing', '/declares/forcing', '/declares/opening/forcing', '/forcing']);
});

test('M1.24on actual foreign credentials cannot admit forced or lawful messages, asides or sessions', async () => {
  for (const c of [cases[0]!, cases[6]!, cases[7]!]) {
    const f = await fixture();
    const before = await f.snapshot();
    const mutant = structuredClone(c.payload);
    at(mutant, '').forcing = forcingTable;
    const others: Sender[] = [c.operation === 'session' ? relay : steward,
      { party: 'narrator', campaign: 'p05' }, { party: 'preparer', campaign: 'p05' },
      { party: 'author', campaign: 'p05' }];
    for (const other of others) {
      for (const payload of [c.payload, mutant]) {
        await rejects(f.desk.request(send(c.operation, payload, first, other)), RequestUnserved);
        deepStrictEqual(await f.snapshot(), before);
      }
    }
    // Same token can still be used by the proper credential.
    await valid(c, f, first);
  }
});

test('M1.24on broken actual refusal observations do not pass either oracle', async () => {
  const c = cases[0]!;
  const mutant = structuredClone(c.payload);
  at(mutant, '').forcing = forcingTable;
  const { observed: o, expected: e } = await refused(c, mutant, ['/forcing']);
  throws(() => checkRefusal({ ...o, after: { ...o.after, state: { changed: true } } }, e), /refusal changes world or occasion state/);
  throws(() => checkRefusal({ ...o, reply: { answer: 'wrote' } }, e), /wrong refusal answer/);
  throws(() => checkRefusal({ ...o, afterReplay: o.before }, e), /same token writes or changes state again/);
  throws(() => checkRefusal(o, { ...e, payload: c.payload }), /wrong admitted payload/);
  throws(() => checkRejectedIngress({ admitted: true, before: o.before.state, after: o.after.state }), /play admitted conformance input/);
  throws(() => checkRejectedIngress({ admitted: false, before: o.before.state, after: { changed: true } }), /rejected play ingress changed state/);
});

// M1.24oq: actual B1/B20 declaration-shape controls, Part 3 §4.2, Part 7
// §7 P7-I12/I13, Part 8 §§5,36,38,42,43; atra-rpg bf3d773. Nonempty
// message text: schema ingress only, not a fight step or M2 hand-off.
const declarationCase = (name: string, declaration: Record<string, unknown>,
  nested: readonly string[] = []): Case => ({
  name, operation: 'message',
  payload: { character: 'hans', text: 'I answer.', declares: { stop: 7, ...declaration } },
  paths: ['', '/declares', ...nested],
});
const acts = ['Strike', 'Power Strike', 'Feint', 'Beat', 'Changing through', 'Grab', 'Shove', 'Throw', 'Choke',
  'Break Grip', 'Thrust', 'Wind', 'Pull', 'Parry', 'Counter', 'Void', 'Cover', 'Brace', 'Give', 'Hold',
  'Flight', 'Move', 'Leave', 'Wait', 'Recover', 'Rise', 'a guard', 'Other'] as const;
const targeted = ['Strike', 'Power Strike', 'Feint', 'Beat', 'Changing through', 'Grab', 'Shove',
  'Throw', 'Choke', 'Counter'];
const additionalDeclarations: Case[] = acts.map(doAct => declarationCase('act ' + doAct, {
  do: doAct, ...(targeted.includes(doAct) ? { target: 'greta' } : {}),
  ...(doAct === 'Feint' ? { feint_shows: { height: 'high', side: 'weapon side' } } : {}),
  ...(doAct === 'Cover' ? { covering: 'greta' } : {}),
  ...(doAct === 'a guard' ? { guard: 'Ox' } : {}),
  ...(doAct === 'Other' ? { other: 'force a door' } : {}),
}, doAct === 'Feint' ? ['/declares/feint_shows'] : []));

for (const other of ['pick up a weapon', 'unsling a weapon', 'put up a weapon', 'help a man up',
  'kneel', 'hold out the hilt', 'tend', 'bind a prisoner', 'force a door']) {
  additionalDeclarations.push(declarationCase('other ' + other, { do: 'Other', other,
    ...(other === 'tend' ? { care: { patient: 'greta', procedures: ['Bind'], wound: 2 } } : {}),
  }, other === 'tend' ? ['/declares/care'] : []));
}
for (const until of ['he is down', 'I am hurt', 'he yields or flees', 'they are all down or gone']) {
  for (const force of ['pulled', 'full']) additionalDeclarations.push(
    declarationCase('standing ' + until + ' ' + force, { standing: { until, force } }, ['/declares/standing']));
}
for (const hurt of ['Superficial', 'Serious', 'Grave']) additionalDeclarations.push(
  declarationCase('standing wound ' + hurt, { standing: { until: 'I am hurt', force: 'pulled', hurt } },
    ['/declares/standing']));
const endStanding = declarationCase('standing end', { standing: 'end' });
const movement = declarationCase('movement', { do: 'Move', hexes: [[0, 0], [1, -1]] });
additionalDeclarations.push(endStanding, movement,
  declarationCase('pulled on', { pulled: true }), declarationCase('pulled off', { pulled: false }),
  declarationCase('free acts', { free: ['drop a weapon', 'lower a weapon', 'let go a grip', 'back to the wall',
    'draw', 'change grip', 'visor up', 'visor down', 'take a guard'] }),
  declarationCase('strike with opening and weapon', { do: 'Strike', target: 'greta', with: 'sword',
    opening: { height: 'low', side: 'other side' }, way: 'cut', aim: 'arm' }, ['/declares/opening']));
for (const [offers, signs] of [
  ['a yield', ['the hilt held out', 'weapons laid down, hands raised', 'a kneel asking mercy']],
  ['an acceptance', ['his weapon taken', 'his hand taken']],
] as const) for (const by of signs) additionalDeclarations.push(
  declarationCase('sign ' + by, { sign: { offers, by, to: 'greta' } }, ['/declares/sign']));
for (const says of ['I yield', 'I give you your life', 'I refuse your yield', 'yield and you live',
  'the peace', 'the watch', 'a priest', 'terms']) additionalDeclarations.push(
  declarationCase('word ' + says, { words: [{ says, to: 'greta', ...(says === 'terms' ? { bonds: [1] } : {}) }] },
    ['/declares/words/0']));
for (const grab of ['head', 'arm', 'leg', 'body', 'weapon']) additionalDeclarations.push(
  declarationCase('grab ' + grab, { do: 'Grab', target: 'greta', grab }));

for (const c of additionalDeclarations) test('M1.24oq actual declaration ingress: ' + c.name, async () => {
  // Independent shape inventory, not an enumeration from the engine validator.
  strictEqual((await valid(c, await fixture(), first)).commits.length, 1);
  const generated = forcingMutations(c.payload);
  strictEqual(generated.length, c.paths.length);
  for (const [i, p] of c.paths.entries()) {
    const mutant = generated[i]!;
    const repaired = structuredClone(mutant);
    deepStrictEqual(at(repaired, p).forcing, forcingTable);
    delete at(repaired, p).forcing;
    deepStrictEqual(repaired, c.payload);
    for(const value of forbiddenValues){
      const changed=structuredClone(c.payload);
      at(changed,p).forcing=value;
      await refused(c,changed,[rejectedPath(p)]);
    }
  }
});

test('M1.24oq value union: neither branch means the standing path once, including scalar and object faults', async () => {
  for (const standing of [false, 0, 'forcing', [], {}, { until: 'he is down' },
    { until: 'I am hurt', force: 'pulled', hurt: 'wrong' },
    { until: 'I am hurt', force: 'pulled', forcing: null }]) {
    const mutant = structuredClone(endStanding.payload);
    at(mutant, '/declares').standing = standing;
    await refused(endStanding, mutant, ['/declares/standing']);
  }
  const mutant = structuredClone(endStanding.payload);
  at(mutant, '/declares').standing = { until: 'he is down' };
  const { observed: o, expected: e } = await refused(endStanding, mutant, ['/declares/standing']);
  const reply = o.reply as { refused: readonly { code: string; path: string; stands_if: string }[] };
  const wrong = [{ ...reply.refused[0]!, path: '/declares/standing/force' }];
  const wire = { ...reply, refused: wrong };
  throws(() => checkRefusal({ ...o, reply: wire, replay: wire }, e), /wrong refusal answer/);
  const last = o.after.commits.at(-1)!;
  const bad = { ...last, records: last.records.map(record => {
    const item = JSON.parse(record.text);
    return item.kind === 'receipt' ? { ...record, text: canonical({ ...item, reply: { refused: wrong } }) } : record;
  }) };
  throws(() => checkRefusal({ ...o, after: { ...o.after,
    commits: [...o.after.commits.slice(0, -1), bad] } }, e), /wrong durable refusal/);
});

test('M1.24oq union plus two array indices: all faults of the first check in numerical order', async () => {
  const c = declarationCase('standing with words', { standing: 'end',
    words: Array.from({ length: 11 }, () => ({ says: 'the peace' })) });
  const mutant = structuredClone(c.payload);
  at(mutant, '/declares').standing = { until: 'he is down' };
  at(mutant, '/declares/words/2').forcing = false;
  at(mutant, '/declares/words/10').forcing = false;
  at(mutant, '').forcing = false;
  const { observed: o, expected: e } = await refused(c, mutant,
    ['/declares/standing', '/declares/words/2/forcing', '/declares/words/10/forcing', '/forcing']);
  const reply = o.reply as { refused: readonly unknown[] };
  const wire = { ...reply, refused: [reply.refused[0], reply.refused[2], reply.refused[1], reply.refused[3]] };
  throws(() => checkRefusal({ ...o, reply: wire, replay: wire }, e), /wrong refusal answer/);
});

test('M1.24oq array positions are values, not invented object member paths', async () => {
  const mutant = structuredClone(movement.payload);
  at(mutant, '/declares').hexes = [{ forcing: false }, [{ forcing: false }, 0]];
  await refused(movement, mutant, ['/declares/hexes/0', '/declares/hexes/1/0']);
});

test('M1.24oz relay: conformance metadata and published secrets at every declared object',async()=>{
  const metadata=[['conformance',true],['seed','000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'],
    ['confessional_key','202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f']] as const;
  for(const c of [...cases,...additionalDeclarations])for(const p of c.paths)for(const [key,value] of metadata){
    const payload=structuredClone(c.payload);
    at(payload,p)[key]=value;
    await refused(c,payload,[p==='/declares/standing'?p:p+'/'+key]);
  }
});

// Bind the independent §43 vectors to actual B20, not only schemaFaults.
// The valid successor is a separate, explicitly lawful fixture.
for (const v of refusalPathCases.filter(c => (c.operation === 'message' || c.operation === 'aside' || c.operation === 'session') && c.paths.length > 0)) {
  test('M1.24ozn relay schema-vector ingress: ' + v.id, async () => {
    const lawful = cases.find(c => c.operation === v.operation)!;
    await refused(lawful, v.payload, v.paths, true);
  });
}

const relayOutboxes:readonly IngressOutboxSpec[]=[
  {operation:'message',sender:relay,bad:{character:'hans',text:3},paths:['/text'],good:cases[0]!.payload as Record<string,unknown>,
    seed:{commit:0,seq:0},goodReply:{answer:'wrote',batches:[1]},goodOwned:[1],
    goodEntry:{kind:'said',writer:'relay',payload:{player:'lienhart',character:'hans',text:'The forcing of the door.'}}},
  {operation:'aside',sender:relay,bad:{},paths:['/text'],good:cases[6]!.payload as Record<string,unknown>,
    seed:{commit:0,seq:0},goodReply:{answer:'wrote',batches:[1]},goodOwned:[1],
    goodEntry:{kind:'aside',writer:'relay',payload:{from:'player',player:'lienhart',text:'What does forcing mean?'}}},
  {operation:'session',sender:steward,bad:{players:7},paths:['/players'],good:cases[7]!.payload as Record<string,unknown>,
    seed:{commit:0,seq:0},goodReply:{answer:'wrote',batches:[]},goodOwned:[1],
    goodEntry:{kind:'world',writer:'engine',payload:{what:'session',fields:{session:1,players:['lienhart','barbara']}}}},
];
for(const s of relayOutboxes)for(const p of outboxSchedules)test('M1.24ozn actual '+s.operation+' outbox: '+p.id,async()=>{
  const o=await observeIngressOutbox(await fixture(),schemas,s,p);
  checkIngressOutbox(s,p,o);
  if(p.id==='request, reply and status lost in succession')ingressOutboxControls(s,p,o);
});

test('P8-I5 S2: incomplete B1 message, aside and B12 fail at their own physical prefix', async()=>{
  for(const c of cases.filter(c=>['message without tap','aside','session'].includes(c.name))){
    const f=await fixture();
    await valid(c,f,first);
    checkMissingDeskReceipt(await f.store.prefix());
  }
});
