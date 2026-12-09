// M1.AMXo: handwritten controls, schema tests and adversarial mutations.
// These self-tests exercise the oracle, never claim engine conformance.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { SchemaSet } from '../../src/core/schema.ts';
import { canonical, shared } from './written-ack-vectors.ts';
import { PIN, pinned, senderAckBundle, deriveSenderAck, bytes, auditKept, auditSettlement,
  type LedgerReceipt, type SenderAck, type ItemIdentity, type Observation, type Sender, type Operation } from './sender-ack-vectors.ts';

const schemas = new SchemaSet(senderAckBundle);
const root = 'urn:atra:zero:crash:';
const R = root + 'reply:refused', O = root + 'reply:operational', I = root + 'outbox-item';
const token = 'sender-ack-00000001';
const relay: Sender = { party: 'relay', campaign: 'p05', player: 'lienhart' };
const steward: Sender = { party: 'steward', campaign: 'p05' };
const fault = { code: 'request-invalid', path: '/character', stands_if: 'Name a character you play.' };
const fault2 = { code: 'request-invalid', path: '/text', stands_if: 'Supply the words: "I go".' };
const refusals = [fault, fault2] as const;
const common = { kind: 'receipt' as const, token, generation: 1, position: { commit: 17, at: 11, n: 1 }, as_of: 11 };
const refusal: LedgerReceipt = { ...common, answer: 'refused', reply: { refused: refusals } };
const grant: LedgerReceipt = { ...common, answer: 'operational', reply: { done: 'granted' }, records: [{ commit: 17, at: 11, n: 1 }], position: { commit: 17, at: 11, n: 2 } };
const acknowledged: LedgerReceipt = { ...grant, reply: { done: 'acknowledged' } };
const expectedRefusal: SenderAck = { token, generation: 1, answer: 'refused', refused: refusals };
const expectedGrant: SenderAck = { token, generation: 1, answer: 'operational', done: 'granted' };
const expectedAcknowledged: SenderAck = { token, generation: 1, answer: 'operational', done: 'acknowledged' };
const operationalAcks: readonly Extract<SenderAck,{answer:'operational'}>[] = [expectedGrant,expectedAcknowledged];
const cases = [
  { receipt: refusal, expected: expectedRefusal, sender: relay, operation: 'message' },
  { receipt: { ...refusal, generation: 2 }, expected: { ...expectedRefusal, generation: 2 }, sender: steward, operation: 'session' },
  { receipt: grant, expected: expectedGrant, sender: steward, operation: 'release' },
  { receipt: acknowledged, expected: expectedAcknowledged, sender: steward, operation: 'acknowledgement' },
] as const;
const accepts = (id: string, value: unknown): boolean => schemas.validate(id, value).valid;
const identity = (sender: Sender, operation: Operation, generation = 1): ItemIdentity =>
  ({ sender, generation, seq: 1, token, operation, payload: { text: 'I go.' } });
const final = (item: ItemIdentity, ack: SenderAck) => ({ ...item, state: ack.answer === 'refused' ? 'refused' : 'taken', receipt: ack });

test('AMX schema overlay pins precisely four adopted schemas and preserves ledger receipt', () => {
  strictEqual(pinned.source.commit, PIN);
  strictEqual(senderAckBundle.source.commit, PIN);
  deepStrictEqual(Object.keys(pinned.schemas).sort(), [I,O,R,root+'reply:wrote'].sort());
  deepStrictEqual(senderAckBundle.schemas[root+'record:receipt'], shared.schemas[root+'record:receipt']);
  strictEqual(Object.keys(senderAckBundle.schemas).length, 225);
  // M1.AMZ changes book:fiction-time, M1.AMV changes crash:notice, and M1.AN12 documents copy fields in crash:record:store.
  if (shared.source.commit === PIN || shared.source.commit === '22559e4eeadcad3ca38385093352e64e3a9712e3' ||
      shared.source.commit === '6469e18de03183f45d0d61e1d8ca97b1d8b93919' ||
      shared.source.commit === 'be723ba6a41d1ba384fd677bfc1652a210d27024') {
    for (const [id,s] of Object.entries(pinned.schemas)) deepStrictEqual(shared.schemas[id],s);
  } else strictEqual(shared.source.commit,pinned.source.base);
});

test('each receipt remains authoritative; only its permitted acknowledgement is sent', () => {
  for (const c of cases) {
    const id = c.expected.answer === 'refused' ? R : O;
    strictEqual(accepts(root+'record:receipt',c.receipt),true);
    deepStrictEqual(deriveSenderAck(c.receipt),c.expected);
    strictEqual(accepts(id,c.expected),true);
    strictEqual(bytes(c.receipt),canonical(c.expected));
    const moved = { ...c.receipt, position: { commit: 41, at: 28, n: 4 }, as_of: 28,
      ...(c.receipt.answer === 'operational' ? { records: [{ commit: 41, at: 28, n: 3 }] } : {}) };
    strictEqual(bytes(moved),bytes(c.receipt));
    strictEqual(accepts(id,c.receipt),false);
  }
  const single = { ...expectedRefusal, refused: [fault] };
  strictEqual(accepts(R,single),true);
  strictEqual(bytes(refusal),'{"answer":"refused","generation":1,"refused":[{"code":"request-invalid","path":"/character","stands_if":"Name a character you play."},{"code":"request-invalid","path":"/text","stands_if":"Supply the words: \\"I go\\"."}],"token":"sender-ack-00000001"}');
  strictEqual(bytes(grant),'{"answer":"operational","done":"granted","generation":1,"token":"sender-ack-00000001"}');
});

test('closed acknowledgement schemas reject missing, additional and malformed fields', () => {
  for (const c of cases) {
    const id = c.expected.answer === 'refused' ? R : O;
    for (const field of Object.keys(c.expected)) {
      const { [field]: _, ...missing } = c.expected as Record<string,unknown>;
      strictEqual(accepts(id,missing),false,field);
    }
    for (const field of ['kind','position','as_of','records','reply','batches','refers','sender','digest','request','operation'])
      strictEqual(accepts(id,{...c.expected,[field]:1}),false,field);
    for (const generation of [0,-1,1.5,'1',null]) strictEqual(accepts(id,{...c.expected,generation}),false);
    for (const token of ['short','with spaces-000000',null]) strictEqual(accepts(id,{...c.expected,token}),false);
    strictEqual(accepts(id,{...c.expected,answer:'wrote'}),false);
  }
  for (const malformed of [[],[{}],[{code:fault.code,path:fault.path}],[{...fault,position:common.position}],[{...fault,stands_if:1}],[{...fault,code:'BAD CODE'}]])
    strictEqual(accepts(R,{...expectedRefusal,refused:malformed}),false);
  for (const done of ['released','wrote','refused',true,null]) strictEqual(accepts(O,{...expectedGrant,done}),false);
});

test('all sender operations retain refused acknowledgements; taken operation/result pairs are exact', () => {
  for (const [sender,ops] of [[relay,['message','aside']],[steward,['correction','session','close','release','acknowledgement']]] as const) {
    for (const operation of ops) {
      const item = identity(sender,operation);
      strictEqual(accepts(I,final(item,expectedRefusal)),true,operation);
      strictEqual(accepts(I,{...final(item,expectedRefusal),receipt:refusal}),false,operation);
      strictEqual(accepts(I,{...final(item,expectedRefusal),state:'taken'}),false,operation);
      strictEqual(accepts(I,{...final(item,expectedGrant),state:'refused'}),false,operation);
      for (const ack of operationalAcks) {
        const allowed: boolean = operation === 'release' ? ack.done === 'granted' : operation === 'acknowledgement' && ack.done === 'acknowledged';
        strictEqual(accepts(I,final(item,ack)),allowed,operation+' '+ack.done);
        strictEqual(auditKept(item,final(item,ack),ack).length===0,allowed);
      }
      for (const state of ['queued','pending','returned'])
        strictEqual(accepts(I,{...item,state,receipt:expectedRefusal}),false,state);
    }
  }
  const tap = {...identity(relay,'message'),payload:{text:'',declares:{tap:'leave'}}};
  strictEqual(accepts(I,final(tap,expectedRefusal)),true);
  strictEqual(accepts(I,{...final(tap,expectedRefusal),state:'taken'}),false);
  strictEqual(accepts(I,final(tap,expectedGrant)),false);
  strictEqual(accepts(I,{...tap,state:'taken',receipt:{token,generation:1,answer:'wrote',batches:[1]}}),true);
});

test('semantic item binding rejects wrong token or generation even when schema-valid', () => {
  const item = identity(steward,'release');
  for (const ack of [{...expectedGrant,token:'other-token-0000001'},{...expectedGrant,generation:2}]) {
    strictEqual(accepts(I,final(item,ack)),true);
    ok(auditKept(item,final(item,ack),ack).length>0);
  }
});

const control = (c: typeof cases[number]): {item: ItemIdentity; observation: Observation} => {
  const item = identity(c.sender,c.operation,c.expected.generation);
  const good = canonical(c.expected);
  const base = { to: c.sender, bytes: good, afterCommit: c.receipt.position.commit, generation: c.expected.generation, writes: 0 };
  const kept = final(item,c.expected);
  return { item, observation: {
    receipt:c.receipt, first:{...base,writes:1},resends:[{...base,afterCommit:45}],status:[{...base,afterCommit:46}],
    restoredStatus:[{...base,generation: c.expected.generation+1,afterCommit:47}],
    rejected:['generation-changed','token-foreign','token-mismatch','unknown','denied'].map(kind=>({kind:kind as Observation['rejected'][number]['kind'],writes:0,itemChanged:false})),
    device:{item:kept,writes:[kept],shown:c.expected.answer==='refused'?'refused':'taken'},
  }};
};

test('raw boundary audit catches canonical-byte, confidentiality, identity, durability and restore mutations', () => {
  for (const c of cases) {
    const {item,observation:o}=control(c);
    deepStrictEqual(auditSettlement(item,c.expected,o),[]);
    const good=canonical(c.expected);
    const rejects: Observation[] = [
      {...o,first:{...o.first,bytes:canonical(c.receipt)}},
      {...o,first:{...o.first,bytes:canonical(c.receipt.reply)}},
      {...o,first:{...o.first,bytes:good+' '}},
      {...o,first:{...o.first,to:{party:'relay',campaign:'p05',player:'veit'}}},
      {...o,first:{...o.first,afterCommit:0}},
      {...o,first:{...o.first,writes:2}},
      {...o,resends:[{...o.resends[0]!,bytes:canonical({...c.expected,as_of:99})}]},
      {...o,status:[{...o.status[0]!,bytes:canonical({...c.expected,token:'other-token-0000001'})}]},
      {...o,status:[{...o.status[0]!,writes:1}]},
      {...o,restoredStatus:[{...o.restoredStatus[0]!,bytes:canonical({...c.expected,generation:c.expected.generation+1})}]},
      {...o,restoredStatus:[{...o.restoredStatus[0]!,generation:c.expected.generation}]},
      {...o,restoredStatus:[]},
      {...o,rejected:o.rejected.map(r=>r.kind==='unknown'?{...r,bytes:good}:r)},
      {...o,rejected:o.rejected.map(r=>r.kind==='generation-changed'?{...r,itemChanged:true}:r)},
      {...o,device:{...o.device,shown:'pending'}},
      {...o,device:{...o.device,item:{...final(item,c.expected),receipt:c.receipt}}},
      {...o,device:{...o.device,writes:[{...item,state:'pending'},o.device.item]}},
    ];
    if(c.expected.answer==='refused') rejects.push(
      {...o,first:{...o.first,bytes:canonical({...c.expected,refused:[...c.expected.refused].reverse()})}},
      {...o,first:{...o.first,bytes:canonical({...c.expected,refused:c.expected.refused.slice(0,1)})}},
      {...o,first:{...o.first,bytes:canonical({...c.expected,refused:c.expected.refused.map(f=>({...f,stands_if:'different'}))})}},
    );
    for (const [i,mutant] of rejects.entries()) ok(auditSettlement(item,c.expected,mutant).length>0, c.operation+' mutation '+i);
  }
});
