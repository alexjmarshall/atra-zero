// The M1.24oo steward forcing fixture, shared with its M1.25o deadline sweep.
// The fixture and its real writer/desk transitions are unchanged.
import { deepStrictEqual, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { playSecrets } from '../../src/core/genesis.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import { Notices } from '../../src/core/notices.ts';
import { Occasions } from '../../src/core/occasions.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { stewardOperations } from '../../src/core/steward.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { IngressStore } from './ingress-history.ts';
import { BookWriter, type WriteOrder } from '../../src/core/writer.ts';
import { canonical } from '../oracles/written-ack-vectors.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = canonical({ seed: 'ab'.repeat(32), confessional_key: 'cd'.repeat(32) });
const written = '2026-12-08T02:07:00Z';
const steward = { party: 'steward', campaign: 'p05' } as const;
const finding = canonical(['lienhart', ['cellar'], 'search', 9]);
const cause = { commit: 5, at: 0, n: 1 };
const notice = { campaign: 'p05', generation: 1, cause };
const first = 'steward-forcing-token-00001';
const fresh = 'steward-forcing-token-00002';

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
    operations.set(operation,{...handler,serve:ctx=>handler.serve({...ctx,write:given=>ctx.write(()=>{
      const step=typeof given==='function'?given():given;
      if(step.settle?.answer!=='refused')return step;
      const reply=step.settle.reply as {refused?:unknown};
      if(!Array.isArray(reply.refused))throw Error('control requires a refusal list');
      const refused=reply.refused.map((item:unknown)=>{
        if(typeof item!=='object'||item===null||Array.isArray(item))throw Error('control requires a refusal');
        return {...item as Record<string,string>,stands_if:remedy};
      });
      return {...step,settle:{...step.settle,reply:{refused}}};
    })})});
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

export { schemas, genesis, written, steward, finding, cause, notice, first, fresh, fixture };
