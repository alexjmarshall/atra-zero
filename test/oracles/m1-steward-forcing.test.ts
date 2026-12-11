// M1.24oo: steward release and acknowledgement forcing ingress (P7-I12/P7-I13).
// Authorities: adopted Part 7 §§5–7; Part 8 §§4–5,7,9,11,19,30,39–40,42–43.
// Synthetic finding fixture, real play secrets and request desk, writer, durable
// memory store, occasions, notices and fold. No actual packaged-play/restore claim.
import { deepStrictEqual, strictEqual, ok, rejects, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { playSecrets } from '../../src/core/genesis.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import { Notices } from '../../src/core/notices.ts';
import { Occasions } from '../../src/core/occasions.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk, RequestUnserved } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { stewardOperations } from '../../src/core/steward.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { IngressStore, checkFreshIngressRoles, checkAnsweredIngressRoles } from '../support/ingress-history.ts';
import { refusalPathCases } from './refusal-path-vectors.ts';
import { checkIngressOutbox, outboxSchedules, type IngressOutboxSpec } from './ingress-outbox-history.ts';
import { observeIngressOutbox, ingressOutboxControls } from '../support/ingress-outbox.ts';
import { checkStewardTargetOutbox } from './steward-target-outbox-history.ts';
import { checkIngressHistory } from './ingress-refusal-history.ts';
import { BookWriter, EngineFault, type WriteOrder } from '../../src/core/writer.ts';
import { checkRefusal, checkRejectedIngress, checkRequestInvalidRemedy, forcingMutations, type RefusalObservation, type RefusalObligation } from './refusal-invariants.ts';
import { canonical } from './written-ack-vectors.ts';
import { createHash } from 'node:crypto';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { WriteFailed, type StoredCommit, type Store } from '../../src/core/ports/store.ts';
import type { Fault, Ports, Schedule } from '../support/harness.ts';
import { outbox } from '../support/harness-parties.ts';
import { play } from '../support/harness-runs.ts';
import { boundaries, continuation, coverageTable, faultsAt, reached } from './m1-crash-matrix.ts';

import { openEngine, type Life } from '../../src/core/engine-opening.ts';
import type { Item } from '../../src/core/order.ts';
import type { Run } from '../../src/core/ports/supervisor.ts';
import { options } from '../support/opening-recovery-fixture.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = canonical({ seed: 'ab'.repeat(32), confessional_key: 'cd'.repeat(32) });
const written = '2026-12-08T02:07:00Z';
const steward = { party: 'steward', campaign: 'p05' } as const;
const finding = canonical(['lienhart', ['cellar'], 'search', 9]);
const cause = { commit: 5, at: 0, n: 1 };
const notice = { campaign: 'p05', generation: 1, cause };
const first = 'steward-forcing-token-00001';
const fresh = 'steward-forcing-token-00002';
const table = { draws: [{ key: ['z1', 'account'], number: 0 }] };
const invalidValues = [null, false, 0, 'forcing', [], {}, table] as const;

async function fixture(remedy?:string) {
  const store = new IngressStore(genesis);
  const acquired = await store.prefix();
  const clock = new FakeClock(Date.parse(written));
  const writer = await BookWriter.open({ store, schemas, secrets: playSecrets(genesis), clock });
  const fold = new LedgerFold(schemas);
  const occasions = new Occasions(), notices = new Notices();
  const watched = { write: async (order: WriteOrder) => {
    const result = await writer.write(order);
    const [stored] = await store.commits(result.commit, result.commit);
    deepStrictEqual(fold.take(stored!), []);
    occasions.observe(result);
    notices.observe(result);
    return result;
  } };
  occasions.owe(finding, 'a finding', 0);
  await watched.write({ records: [{ kind: 'opening', generation: 1, life: 1, release: 'ab'.repeat(32) }], written });
  // The independent fixture schedule is two consecutive failed numbers: a
  // finding exhausts on the second, with a notice in that same commit.
  for (const n of [1, 2]) {
    await watched.write({ records: occasions.starting(finding, 1, 1, clock.now())!, written });
    const timer = occasions.timers()[0]!;
    strictEqual(timer.run.n, n);
    clock.set(timer.at);
    const failure = occasions.onDeadline(timer, clock.now())!;
    strictEqual(failure.closes, n === 1 ? undefined : 'exhausted');
    await watched.write({ records: n === 1 ? failure.records :
      [...failure.records, occasions.notice(failure, 'p05', cause)], written });
  }
  strictEqual(occasions.state(finding), 'exhausted');
  deepStrictEqual(notices.unacknowledged().map(r => r.position), [cause]);
  const operations=new Map(stewardOperations({ schemas, occasions: () => occasions, notices: () => notices, written: () => written }));
  // Control only: reword the actual handler's refusal before it reaches the
  // real writer, leaving its chosen code, path, admission and renderer alone.
  if(remedy!==undefined)for(const [operation,handler] of operations){
    operations.set(operation,{...handler,serve:ctx=>handler.serve({...ctx,write:step=>{
      if(step.settle?.answer!=='refused')return ctx.write(step);
      const reply=step.settle.reply as {refused?:unknown};
      if(!Array.isArray(reply.refused))throw Error('control requires a refusal list');
      const refused=reply.refused.map((item:unknown)=>{
        if(typeof item!=='object'||item===null||Array.isArray(item))throw Error('control requires a refusal');
        return {...item as Record<string,string>,stands_if:remedy};
      });
      return ctx.write({...step,settle:{...step.settle,reply:{refused}}});
    }})});
  }
  const desk = new RequestDesk({ writer: watched, generation: () => 1, operations });
  desk.seed(fold.state);
  const snapshot = async () => {
    const head = await store.head();
    return structuredClone({ commits: await store.commits(1, head.commit), state: {
      seq: head.seq, chain: writer.head.chain, occasion: occasions.state(finding),
      runs: occasions.runs(finding), grant: occasions.grant(finding), owed: occasions.owed(),
      notice: notices.get(cause), outstanding: notices.unacknowledged(),
    } });
  };
  return { desk, snapshot, store, acquired };
}

type Case = { operation: 'release' | 'acknowledgement'; payload: unknown; paths: readonly string[]; done: 'granted' | 'acknowledged'; record: string };
const cases: readonly Case[] = [
  { operation: 'release', payload: { occasion: finding }, paths: [''], done: 'granted', record: 'release granted' },
  { operation: 'acknowledgement', payload: { notice }, paths: ['', '/notice', '/notice/cause'], done: 'acknowledged', record: 'notice acknowledged' },
];
const send = (c: Case, payload: unknown, token = first, sender: Sender = steward) =>
  ({ sender, generation: 1, operation: c.operation, token, payload: canonical(payload) });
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

async function valid(c: Case, f: Awaited<ReturnType<typeof fixture>>, token: string) {
  const before = await f.snapshot(), request = send(c, c.payload, token);
  const reply = await f.desk.request(request);
  deepStrictEqual(body(reply), { token, generation: 1, answer: 'operational', done: c.done });
  const after = await f.snapshot();
  strictEqual(after.commits.length, before.commits.length + 1);
  deepStrictEqual(after.commits.slice(0, -1), before.commits);
  const commit = after.commits.at(-1)!;
  strictEqual(commit.entries.length, 0);
  const records = commit.records.map(r => JSON.parse(r.text));
  deepStrictEqual(records.map(r => r.kind), ['admission', c.record, 'receipt']);
  deepStrictEqual(records[0].request, c.payload);
  strictEqual(records[1].token, token);
  strictEqual(records[2].answer, 'operational');
  deepStrictEqual(records[2].reply, { done: c.done });
  deepStrictEqual(records[2].records, [records[1].position]);
  if (c.operation === 'release') {
    strictEqual(records[1].occasion, finding);
    strictEqual(after.state.occasion, 'owed');
    deepStrictEqual(after.state.grant, records[1].position);
    deepStrictEqual(after.state.notice, before.state.notice);
    deepStrictEqual(after.state.outstanding, before.state.outstanding);
  } else {
    deepStrictEqual(records[1].raised, cause);
    strictEqual(after.state.notice?.acknowledged, true);
    deepStrictEqual(after.state.outstanding, []);
    strictEqual(after.state.occasion, 'exhausted');
    strictEqual(after.state.grant, undefined);
  }
  deepStrictEqual(after.state.chain, before.state.chain);
  deepStrictEqual(after.state.runs, before.state.runs);
  deepStrictEqual(await f.desk.request(request), reply);
  deepStrictEqual(await f.desk.status({ sender: steward, generation: 1, token }), reply);
  deepStrictEqual(await f.snapshot(), after);
  return after;
}

async function refused(c: Case, payload: unknown, paths: readonly string[], roles = false, remedy?:string) {
  const f = await fixture(remedy), request = send(c, payload);
  if (roles) await checkFreshIngressRoles(f.desk, request, f.snapshot);
  const before = await f.snapshot(), beforePrefix=await f.store.prefix();
  const answer = await f.desk.request(request), after = await f.snapshot(), replyPrefix=await f.store.prefix();
  const replay = await f.desk.request(request), resendPrefix=await f.store.prefix();
  const status = await f.desk.status({ sender: steward, generation: 1, token: first });
  const afterReplay = await f.snapshot(), statusPrefix=await f.store.prefix();
  // Section 19 requires repair and a fresh item, not these exact English
  // words. Validate the remedy independently; codes and path order still
  // come only from the prescribed case. Check the validated wording against
  // the durable receipt, exact resend/status and physical history.
  const actual=body(answer).refused;
  ok(Array.isArray(actual));strictEqual(actual.length,paths.length);
  const expected: RefusalObligation = { token: first, generation: 1, sender: { ...steward },
    operation: c.operation, payload, reply: { refused: paths.map((path,i) => ({
      code: 'request-invalid', path, stands_if: checkRequestInvalidRemedy(actual[i]?.stands_if),
    })) } };
  const observed: RefusalObservation = { before, after, reply: body(answer), afterReplay, replay: body(replay) };
  checkRefusal(observed, expected);
  checkRejectedIngress({ admitted: body(answer).answer !== 'refused', before: before.state, after: after.state });
  deepStrictEqual(replay, answer);
  deepStrictEqual(status, answer);
  deepStrictEqual(await f.desk.request(send(c, c.payload)), { kind: 'status', status: 'token-mismatch' });
  deepStrictEqual(await f.snapshot(), afterReplay);
  const mismatchPrefix=await f.store.prefix();
  if (roles) await checkAnsweredIngressRoles(f.desk, request, f.snapshot);
  checkIngressHistory({acquired:f.acquired,physical:f.store.physical,points:[
    {label:'before',prefix:beforePrefix},{label:'reply',prefix:replyPrefix},{label:'resend',prefix:resendPrefix},
    {label:'status',prefix:statusPrefix},{label:'token-mismatch',prefix:mismatchPrefix},
  ]},'steward',genesis,expected);
  await valid(c, f, fresh);
  return { observed, expected };
}

for (const c of cases) {
  test('M1.24oo actual ' + c.operation + ': lawful target and forcing at every object', async () => {
    await valid(c, await fixture(), first);
    const generated = forcingMutations(c.payload);
    strictEqual(generated.length, c.paths.length);
    for (const [i, p] of c.paths.entries()) {
      const repaired = structuredClone(generated[i]);
      deepStrictEqual(at(repaired, p).forcing, table);
      delete at(repaired, p).forcing;
      deepStrictEqual(repaired, c.payload);
      for (const value of invalidValues) {
        const mutant = structuredClone(c.payload);
        at(mutant, p).forcing = value;
        await refused(c, mutant, [p + '/forcing']);
      }
      for (const [key, value] of [['conformance', true], ['seed', '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'], ['confessional_key', '202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f']] as const) {
        const mutant = structuredClone(c.payload);
        at(mutant, p)[key] = value;
        await refused(c, mutant, [p + '/' + key]);
      }
    }
  });

  test('M1.24oo actual ' + c.operation + ': schema wins over unknown target; all faults in order', async () => {
    const mutant = structuredClone(c.payload);
    if (c.operation === 'release') at(mutant, '').occasion = '["unknown"]';
    else at(mutant, '/notice').campaign = 'other';
    for (const p of c.paths) at(mutant, p).forcing = table;
    await refused(c, mutant, c.operation === 'release' ? ['/forcing'] :
      ['/forcing', '/notice/cause/forcing', '/notice/forcing']);
  });

  test('M1.24oo actual ' + c.operation + ': foreign roles cannot claim lawful or forced payload', async () => {
    const f = await fixture(), before = await f.snapshot();
    const mutant = structuredClone(c.payload);
    for (const p of c.paths) at(mutant, p).forcing = table;
    const others: Sender[] = [{ party: 'relay', campaign: 'p05', player: 'lienhart' },
      { party: 'narrator', campaign: 'p05' }, { party: 'preparer', campaign: 'p05' },
      { party: 'author', campaign: 'p05' }];
    for (const sender of others) for (const payload of [c.payload, mutant]) {
      await rejects(f.desk.request(send(c, payload, first, sender)), RequestUnserved);
      deepStrictEqual(await f.snapshot(), before);
    }
    await valid(c, f, first);
  });
}

test('M1.24oo broken actual steward refusal observations fail independently', async () => {
  const c = cases[1]!, mutant = structuredClone(c.payload);
  at(mutant, '/notice/cause').forcing = table;
  const { observed: o, expected: e } = await refused(c, mutant, ['/notice/cause/forcing']);
  throws(() => checkRefusal({ ...o, after: { ...o.after, state: { changed: true } } }, e), /refusal changes world or occasion state/);
  throws(() => checkRefusal({ ...o, reply: { answer: 'operational' } }, e), /wrong refusal answer/);
  throws(() => checkRefusal({ ...o, afterReplay: o.before }, e), /same token writes or changes state again/);
  throws(() => checkRefusal(o, { ...e, payload: c.payload }), /wrong admitted payload/);
  throws(() => checkRejectedIngress({ admitted: true, before: o.before.state, after: o.after.state }), /play admitted conformance input/);
  throws(() => checkRejectedIngress({ admitted: false, before: o.before.state, after: { changed: true } }), /rejected play ingress changed state/);
  ok(o.after.commits.length > o.before.commits.length);
});

for (const v of refusalPathCases.filter(c => (c.operation === 'release' || c.operation === 'acknowledgement') && c.paths.length > 0)) {
  test('M1.24ozn steward schema-vector ingress: ' + v.id, async () => {
    await refused(cases.find(c => c.operation === v.operation)!, v.payload, v.paths, true);
  });
}

const stewardOutboxes:readonly IngressOutboxSpec[]=[
  {operation:'release',sender:steward,bad:{occasion:[]},paths:['/occasion'],good:{occasion:finding},
    seed:{commit:5,seq:0},goodReply:{answer:'operational',done:'granted'},goodOwned:[],
    operational:{kind:'release granted',member:'occasion',target:finding}},
  {operation:'acknowledgement',sender:steward,bad:{notice:null},paths:['/notice'],good:{notice},
    seed:{commit:5,seq:0},goodReply:{answer:'operational',done:'acknowledged'},goodOwned:[],
    operational:{kind:'notice acknowledged',member:'raised',target:cause}},
];
for(const s of stewardOutboxes)for(const p of outboxSchedules)test('M1.24ozn actual '+s.operation+' outbox: '+p.id,async()=>{
  const o=await observeIngressOutbox(await fixture(),schemas,s,p);
  checkIngressOutbox(s,p,o);
  if(p.id==='request, reply and status lost in succession')ingressOutboxControls(s,p,o);
});

test('M1.24ozo actual steward schema refusal requires repair and fresh item without fixing remedy prose',async()=>{
  for(const c of cases){
    const payload=c.operation==='release'?{occasion:[]}:{notice:null};
    const paths=c.operation==='release'?['/occasion']:['/notice'];
    const good='Repair the payload and send it as a fresh request.';
    const {observed}=await refused(c,payload,paths,true,good);
    strictEqual((observed.reply as {refused:{stands_if:string}[]}).refused[0]!.stands_if,good);
    for(const bad of ['Submit a fresh item.','Repair the payload.','Repair the payload and reuse the same token.'])
      await rejects(refused(c,payload,paths,false,bad),/P7-I12: schema remedy must require repair and a fresh item/);
  }
});

 // M1.24ozp: a schema-valid but unavailable target must refuse and settle
 // the device item even when its reply is lost. A distinct following item
 // can use either steward operation. No actual process kill is claimed.
 const targets = [
   {id:'unknown occasion',operation:'release',bad:{occasion:canonical(['lienhart',['attic'],'search',9])},paths:['/occasion'],refusalCode:'release-pending'},
   ...[
     ['campaign',{...notice,campaign:'other'}],
     ['generation',{...notice,generation:2}],
     ['commit',{...notice,cause:{...cause,commit:8}}],
     ['entry',{...notice,cause:{...cause,at:1}}],
     ['record',{...notice,cause:{...cause,n:0}}],
     ['nonexistent record',{...notice,cause:{...cause,n:2}}],
   ].map(([id,target])=>({id,operation:'acknowledgement' as const,bad:{notice:target},paths:['/notice'],refusalCode:'notice-unknown' as const})),
 ] as const;
 for(const t of targets)for(const next of stewardOutboxes){
   const s:IngressOutboxSpec={...next,operation:t.operation,bad:t.bad,paths:t.paths,refusalCode:t.refusalCode,goodOperation:next.operation};
   for(const p of outboxSchedules)test('M1.24ozp target '+t.id+' then '+next.operation+': '+p.id,async()=>{
     const o=await observeIngressOutbox(await fixture(),schemas,s,p);
     checkStewardTargetOutbox(s,p,o);
     if(p.id==='request, reply and status lost in succession'){
       ingressOutboxControls(s,p,o);
       throws(()=>checkStewardTargetOutbox(s,p,{...o,physical:o.physical.slice(1)}),/target exact physical census|write census/);
       throws(()=>checkStewardTargetOutbox(s,p,{...o,before:{...o.before,state:{}},traffic:o.traffic.map(x=>({...x,before:{...x.before,state:{}},after:{...x.after,state:{}}}))}),/target seed held state/);
     }
   });
 }
 test('M1.24ozp target remedy controls through actual refusal writes and device replay',async()=>{
   for(const t of targets.slice(0,2)){
     const next=stewardOutboxes.find(x=>x.operation===t.operation)!;
     const s:IngressOutboxSpec={...next,operation:t.operation,bad:t.bad,paths:t.paths,refusalCode:t.refusalCode};
     const p=outboxSchedules[2]!;
     const good=t.operation==='release'?'Wait until this attempt fails.':'Use the full identity of a received notice in a fresh request.';
     checkStewardTargetOutbox(s,p,await observeIngressOutbox(await fixture(good),schemas,s,p));
     for(const bad of t.operation==='release'?['Release before the run fails.','Wait until the run starts.']:
       ['Use a received notice in a fresh request.','Use the full identity of a received notice with the same token.']){
       const o=await observeIngressOutbox(await fixture(bad),schemas,s,p);
       throws(()=>checkStewardTargetOutbox(s,p,o),/steward target remedy/);
     }
   }
 });


/** M1.25o B20: the existing exhausted-finding fixture, including each
 * steward operation. This is the request/ledger binding of M1.16 and
 * M1.24oo (not a run of the occasion after its grant). The opening here
 * is the fixture's ordinary fresh writer and fold, with an opening record. */
for (const c of cases) test('M1.25o: B20 ' + c.record + ', all request and recovery cuts', async t => {
  const initial = (await (await fixture()).snapshot()).commits;
  const read = async (store: Store) => store.commits(1, (await store.head()).commit);
  const hash = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
  const rows = (prefix: readonly StoredCommit[]) => prefix.flatMap(cm => cm.records.map(r => JSON.parse(r.text) as Record<string, unknown>));
  const recordCommit = (commit: number, drafts: readonly Record<string, unknown>[]): StoredCommit => {
    const records = drafts.map((draft, n) => ({ text: canonical({ ...draft, position: { commit, at: 0, n } }) }));
    return { commit, records, entries: [], row: { text: canonical({ commit, entries: [], records: records.map(r => hash(r.text)) }) } };
  };
  const item = { token: first, operation: c.operation, payload: c.payload as import('../../src/core/canonical.ts').Json };
  const reply: Answer = { kind: 'reply', body: canonical({ token: first, generation: 1, answer: 'operational', done: c.done }) };
  async function actual(ports: Ports) {
    let writer: BookWriter;
    let desk: RequestDesk;
    async function open() {
      for (;;) {
        const prefix = await read(ports.store);
        const life = rows(prefix).filter(r => r.kind === 'opening').length + 1;
        writer = await BookWriter.open({ store: ports.store, schemas, secrets: playSecrets(genesis), clock: ports.clock });
        const fold = new LedgerFold(schemas);
        for (const cm of prefix) deepStrictEqual(fold.take(cm), []);
        const occasions = Occasions.from(prefix), notices = Notices.from(prefix);
        const watched = { write: async (order: WriteOrder) => {
          const result = await writer.write(order);
          const [stored] = await ports.store.commits(result.commit, result.commit);
          deepStrictEqual(fold.take(stored!), []);
          occasions.observe(result);
          notices.observe(result);
          return result;
        } };
        try {
          await watched.write({ records: [{ kind: 'opening', generation: 1, life, release: 'ab'.repeat(32) }], written });
        } catch (error) {
          if (!(error instanceof EngineFault && error.cause instanceof WriteFailed)) throw error;
          continue;
        }
        desk = new RequestDesk({ writer: watched, generation: () => 1,
          operations: stewardOperations({ schemas, occasions: () => occasions, notices: () => notices, written: () => written }) });
        desk.seed(fold.state);
        return;
      }
    }
    await open();
    ports.transport.serve({ connected() {}, async arrive(a) {
      if (writer.state === 'reopen') await open();
      if (a.kind === 'request') return desk.request(a);
      if (a.kind === 'status') return desk.status(a);
      throw Error('outside steward outbox fixture');
    } });
  }
  async function reference(ports: Ports) {
    let failed = false, settled = false;
    async function open() {
      for (;;) {
        const prefix = await read(ports.store);
        const prior = rows(prefix);
        const life = prior.filter(r => r.kind === 'opening').length + 1;
        settled = prior.some(r => r.kind === 'receipt' && r.token === first);
        try {
          await ports.store.commit(recordCommit(prefix.length + 1, [{ kind: 'opening', generation: 1, life, release: 'ab'.repeat(32) }]));
          failed = false;
          return;
        } catch (error) {
          if (!(error instanceof WriteFailed)) throw error;
        }
      }
    }
    await open();
    ports.transport.serve({ connected() {}, async arrive(a) {
      if (failed) await open();
      if (a.kind === 'catch-up') throw Error('outside steward outbox reference');
      deepStrictEqual(a.sender, steward); strictEqual(a.token, first); strictEqual(a.generation, 1);
      if (a.kind === 'status') return settled ? reply : { kind: 'token', state: 'unknown' };
      strictEqual(a.operation, c.operation); strictEqual(a.payload, canonical(c.payload));
      if (settled) return reply;
      const commit = (await ports.store.head()).commit + 1;
      const effect = c.operation === 'release' ? { occasion: finding } : { raised: cause };
      try {
        await ports.store.commit(recordCommit(commit, [
          { kind: 'admission', token: first, sender: steward, generation: 1, operation: c.operation,
            digest: hash(canonical({ operation: c.operation, payload: c.payload })), request: c.payload },
          { kind: c.record, token: first, ...effect },
          { kind: 'receipt', token: first, generation: 1, as_of: 0, answer: 'operational',
            records: [{ commit, at: 0, n: 1 }], reply: { done: c.done } },
        ]));
        settled = true;
        return reply;
      } catch (error) {
        if (!(error instanceof WriteFailed)) throw error;
        failed = true;
        return { kind: 'status', status: 'engine-fault' };
      }
    } });
  }
  async function judged(faults: readonly Fault[]) {
    const expectedStore = new MemoryStore(genesis), actualStore = new MemoryStore(genesis);
    for (const cm of initial) { await expectedStore.commit(cm); await actualStore.commit(cm); }
    const schedule: Schedule = {
      start: Date.parse(written) + 1_000_000, until: 1000, seed: '1',
      latency: Array.from({ length: 20 }, () => 1), ties: ['store', 'time', 'input'],
      inputs: [
        { at: 100, kind: 'party', party: 'steward', act: { do: 'submit', ...item } },
        ...[200, 300, 400, 500].map(at => ({ at, kind: 'party' as const, party: 'steward', act: { do: 'connect' } })),
      ], faults,
    };
    const config = { schedule, parties: { steward: outbox('steward', steward) } };
    const want = await play({ ...config, store: () => expectedStore, engine: reference });
    const got = await play({ ...config, store: () => actualStore, engine: actual });
    reached(want.events, want.recorded, faults); reached(got.events, got.recorded, faults);
    deepStrictEqual(got, want);
    ok(got.alive);
    deepStrictEqual(got.store.slice(0, initial.length), initial);
    for (const kind of ['admission', c.record, 'receipt']) strictEqual(rows(got.store).filter(r => r.kind === kind && r.token === first).length, 1);
    strictEqual(got.store.flatMap(cm => cm.entries).length, 0);
    ok(reply.kind === 'reply');
    deepStrictEqual(got.devices.steward, [{ ...item, state: 'taken', reply: reply.body }]);
    return got;
  }
  const clean = await judged([]);
  const report = coverageTable("B20", c.record, line => t.diagnostic(line));
  let singles = 0, doubles = 0;
  for (const first of boundaries(clean.events).flatMap(e => faultsAt(e.boundary, false))) {
    const once = await judged([first]); singles++; report.count(once.recorded);
    for (const second of continuation(once.events, first, false)) {
      const twice = await judged([first, second]); doubles++; report.count(twice.recorded);
    }
  }
  ok(singles > 0 && doubles > 0);
  report.finish();
  t.diagnostic('B20 | ' + c.record + ' | ' + singles + ' single, ' + doubles + ' second faults');
});

/** M1.25o B20: the first run of the number authorised by the exhausted
 * finding's grant, and interruptions of that run. Reuse the steward
 * fixture above; its old notice is acknowledged before the clean
 * execution. A short schedule isolates the run-start/release-used
 * boundary from the run-deadline and notice-resend histories. */
test('M1.25o B20: first authorised run uses its grant once, every cut and recovery', async t => {
  const seeded = await fixture();
  const grantAnswer = await seeded.desk.request(send(cases[0]!, cases[0]!.payload, first));
  const ackAnswer = await seeded.desk.request(send(cases[1]!, cases[1]!.payload, fresh));
  deepStrictEqual(body(grantAnswer), { token: first, generation: 1, answer: 'operational', done: 'granted' });
  deepStrictEqual(body(ackAnswer), { token: fresh, generation: 1, answer: 'operational', done: 'acknowledged' });
  const initial = (await seeded.snapshot()).commits;
  const rows = (prefix: readonly StoredCommit[]) => prefix.flatMap(cm => cm.records.map(r => JSON.parse(r.text) as Record<string, unknown>));
  const grant = { commit: 6, at: 0, n: 1 };
  deepStrictEqual(rows(initial).filter(r => r.kind === 'release granted').map(r => r.position), [grant]);
  strictEqual(rows(initial).filter(r => r.kind === 'release used').length, 0);
  const read = async (store: Store) => store.commits(1, (await store.head()).commit);
  const hash = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
  const recordCommit = (commit: number, drafts: readonly Record<string, unknown>[]): StoredCommit => {
    const records = drafts.map((draft, n) => ({ text: canonical({ ...draft, position: { commit, at: 0, n } }) }));
    return { commit, records, entries: [], row: { text: canonical({ commit, entries: [], records: records.map(r => hash(r.text)) }) } };
  };
  const release = 'ab'.repeat(32);
  const sender = { party: 'narrator', campaign: 'p05' } as const;
  const preparer = { party: 'preparer', campaign: 'p05' } as const;
  const status = { kind: 'status', sender, token: 'matrix-authorised-status-1', generation: 1 } as const;
  const publish = (ports: Ports, run: Run) => {
    ports.supervisor.start(run);
    ports.transport.send(preparer, canonical({ run }));
  };
  async function reference(ports: Ports) {
    let active: Run | undefined, used = false, life = 0, failed = false;
    let error: unknown;
    const append = async (drafts: readonly Record<string, unknown>[]) => {
      await ports.store.commit(recordCommit((await ports.store.head()).commit + 1, drafts));
    };
    const start = async () => {
      const run = { key: finding, n: 3, generation: 1, life };
      const deadline = new Date(ports.clock.now() + 300_000).toISOString();
      await append([{ kind: 'run started', run, occasion_kind: 'a finding', as_of: 0, deadline, grant },
        ...(used ? [] : [{ kind: 'release used', occasion: finding, grant, run }])]);
      active = run;
      used = true;
      publish(ports, run);
    };
    async function open() {
      for (;;) {
        const prior = rows(await read(ports.store));
        life = prior.filter(r => r.kind === 'opening').length + 1;
        used = prior.some(r => r.kind === 'release used');
        const last = prior.filter(r => r.kind === 'run started' || r.kind === 'run ended').at(-1);
        const interrupted = last?.kind === 'run started' ? last.run : undefined;
        try {
          await append([{ kind: 'opening', generation: 1, life, release },
            ...(interrupted === undefined ? [] : [{ kind: 'run ended', run: interrupted, outcome: 'interrupted' }])]);
          active = undefined;
          failed = false;
          break;
        } catch (cause) {
          if (!(cause instanceof WriteFailed)) throw cause;
        }
      }
      void start().catch(cause => {
        if (!(cause instanceof WriteFailed)) { error = cause; return; }
        failed = true;
      });
    }
    await open();
    ports.transport.serve({ connected() {}, async arrive(a) {
      if (error !== undefined) throw error;
      if (failed) await open();
      deepStrictEqual(a, status);
      return { kind: 'token', state: 'unknown' };
    } });
  }
  async function actual(ports: Ports) {
    let life: Life<Item> | undefined;
    let desk: RequestDesk;
    async function open() {
      for (;;) {
        desk = new RequestDesk({ writer: { write: ({ written: _written, ...order }) => life!.request(order) },
          generation: () => 1, operations: new Map() });
        try {
          life = await openEngine(options(ports.store, ports.clock, ports.clock, {
            secrets: playSecrets(genesis), campaign: 'p05', source: () => 0,
            written: () => written, requests: desk, onRunStarted: run => publish(ports, run),
          }));
          return;
        } catch (cause) {
          if (!(cause instanceof EngineFault && cause.cause instanceof WriteFailed)) throw cause;
        }
      }
    }
    await open();
    ports.transport.serve({ connected() {}, async arrive(a) {
      if (life!.loop.stopped) await open();
      ok(a.kind === 'status');
      return desk.status(a);
    } });
  }
  async function judged(faults: readonly Fault[]) {
    const expectedStore = new MemoryStore(genesis), actualStore = new MemoryStore(genesis);
    for (const cm of initial) { await expectedStore.commit(cm); await actualStore.commit(cm); }
    const schedule: Schedule = {
      start: Date.parse(written) + 1_000_000, until: faults.length === 2 ? 2500 : 2000,
      seed: '1', latency: Array.from({ length: 100 }, () => 1), ties: ['store', 'time', 'input'],
      inputs: [...[500, 1000, 1500].map(at => ({ at, kind: 'arrival' as const, arrival: status })),
        ...(faults.length === 2 ? [{ at: 2200, kind: 'arrival' as const, arrival: status }] : [])],
      faults,
    };
    const want = await play({ schedule, store: () => expectedStore, engine: reference });
    const got = await play({ schedule, store: () => actualStore, engine: actual });
    reached(want.events, want.recorded, faults); reached(got.events, got.recorded, faults);
    deepStrictEqual(got, want, canonical(faults));
    ok(got.alive);
    deepStrictEqual(got.store.slice(0, initial.length), initial);
    const appended = got.store.slice(initial.length);
    const starts = rows(appended).filter(r => r.kind === 'run started');
    const uses = rows(appended).filter(r => r.kind === 'release used');
    ok(starts.length > 0);
    strictEqual(uses.length, 1);
    deepStrictEqual([uses[0]!.grant, uses[0]!.run], [grant, starts[0]!.run]);
    const firstStart = appended.find(cm => rows([cm]).some(r => r.kind === 'run started'))!;
    deepStrictEqual(rows([firstStart]).map(r => r.kind), ['run started', 'release used']);
    for (const start of starts) {
      deepStrictEqual(start.grant, grant);
      strictEqual((start.run as Run).n, 3);
      strictEqual(start.as_of, 0);
    }
    const ended = rows(appended).filter(r => r.kind === 'run ended');
    ok(ended.every(r => r.outcome === 'interrupted'));
    const last = rows(appended).filter(r => r.kind === 'run started' || r.kind === 'run ended').at(-1);
    strictEqual(last?.kind, 'run started', canonical({ faults, last }));
    return got;
  }
  const clean = await judged([]);
  const report = coverageTable('B20', 'first authorised finding run', line => t.diagnostic(line));
  let singles = 0, doubles = 0;
  for (const first of boundaries(clean.events).flatMap(e => faultsAt(e.boundary, false))) {
    const once = await judged([first]); singles++; report.count(once.recorded);
    for (const second of continuation(once.events, first, false)) {
      const twice = await judged([first, second]); doubles++; report.count(twice.recorded);
    }
  }
  ok(singles > 0 && doubles > 0);
  report.finish();
  t.diagnostic('B20 | first authorised finding run | ' + singles + ' single, ' + doubles + ' second faults');
});
