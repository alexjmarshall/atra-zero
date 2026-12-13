// Actual boundary observer for the independent ingress-outbox schedules.
// The store and device are in-memory ports; no process kill is claimed.
import { strictEqual, deepStrictEqual, throws } from 'node:assert/strict';
import { Outbox, type JsonObject, type LinkAnswer, type OutboxChange, type OutboxItem, type OutboxLink, type OutboxStorage } from '../../src/core/outbox.ts';
import type { Answer } from '../../src/core/ports/transport.ts';
import type { RequestDesk } from '../../src/core/requests.ts';
import type { SchemaSet } from '../../src/core/schema.ts';
import type { RefusalSnapshot } from '../oracles/refusal-invariants.ts';
import { canonical } from '../oracles/written-ack-vectors.ts';
import { checkIngressOutbox, type Cut, type DeviceAttempt, type IngressOutboxSpec, type OutboxObservation, type OutboxSchedule, type Traffic } from '../oracles/ingress-outbox-history.ts';
import type { IngressStore } from './ingress-history.ts';

type Fixture={readonly desk:RequestDesk;readonly store:IngressStore;readonly snapshot:()=>Promise<RefusalSnapshot>};
function linkAnswer(a:Answer):LinkAnswer{
  return a.kind==='reply'?{kind:'acknowledgement',acknowledgement:JSON.parse(a.body) as JsonObject}:a;
}
export async function observeIngressOutbox(f:Fixture,schemas:SchemaSet,s:IngressOutboxSpec,plan:OutboxSchedule):Promise<OutboxObservation>{
  let cut:Cut|undefined, hit=false;
  const deviceError=new Error('injected device interruption'), linkError=new Error('injected lost link');
  const attempts:DeviceAttempt[]=[], traffic:Traffic[]=[], stops:string[]=[];
  const cuts:OutboxObservation['cuts'][number][]=[];
  let last=0;
  const kept=new Map<number,OutboxItem>();
  const load=async()=>({last,items:[...kept.values()].sort((a,b)=>a.seq-b.seq).map(x=>structuredClone(x))});
  const storage:OutboxStorage={load,write:async change=>{
    const firstFinal=change.put.some(i=>i.seq===1&&i.state==='refused');
    const before=firstFinal&&cut==='device-before'&&!hit;
    const after=firstFinal&&cut==='device-after'&&!hit;
    attempts.push({change:structuredClone(change),result:before?'absent':after?'present-unreported':'reported'});
    if(before){hit=true;throw deviceError}
    last=change.last;
    for(const n of change.remove)kept.delete(n);
    for(const item of change.put)kept.set(item.seq,structuredClone(item));
    if(after){hit=true;throw deviceError}
  }};
  const call=async(kind:'ask'|'send',item:OutboxItem):Promise<LinkAnswer>=>{
    const before=await f.snapshot();
    const lostBefore=kind==='send'&&item.seq===1&&cut==='request-lost'&&!hit;
    if(lostBefore){hit=true;traffic.push({kind,item:structuredClone(item),before,after:await f.snapshot(),delivered:false});throw linkError}
    const req={sender:item.sender,generation:item.generation,token:item.token,operation:item.operation,payload:canonical(item.payload)};
    const answer=await(kind==='ask'?f.desk.status(req):f.desk.request(req));
    const after=await f.snapshot();
    const lostAfter=item.seq===1&&!hit&&((kind==='send'&&cut==='reply-lost')||(kind==='ask'&&cut==='status-lost'&&answer.kind==='reply'));
    traffic.push({kind,item:structuredClone(item),before,after,answer:structuredClone(answer),delivered:!lostAfter});
    if(lostAfter){hit=true;throw linkError}
    return linkAnswer(answer);
  };
  const link:OutboxLink={ask:item=>call('ask',item),send:item=>call('send',item)};
  let random=0;
  const randomness={bytes:(n:number)=>{strictEqual(n,16);return new Uint8Array(n).fill(++random)}};
  const open=()=>Outbox.open({sender:s.sender,generation:1,storage,link,randomness,schemas});
  const before=await f.snapshot(),prefix=await f.store.prefix();
  let box=await open();
  await box.submit(s.operation,s.bad as unknown as JsonObject);
  await box.submit(s.goodOperation??s.operation,s.good as unknown as JsonObject);
  for(const next of plan.cuts){
    cut=next;hit=false;
    try{stops.push(await box.send())}catch(e){strictEqual(e,deviceError);stops.push('device-failed')}
    strictEqual(hit,true,'scheduled fault was not reached');
    cuts.push({cut:next,state:await load(),prefix:await f.store.prefix()});
    // Destroy the outbox object; reopen from its actual durable device port.
    box=await open();
  }
  cut=undefined;
  stops.push(await box.send());
  strictEqual(random,2,'old item was given a new token');
  const final=await load(),finalPrefix=await f.store.prefix();
  const projection={applied:()=>false,caughtUp:()=>undefined};
  const shown=[box.shown(1,projection),box.shown(2,projection)];
  const draft=box.draft(1);
  deepStrictEqual(box.items,final.items);
  const item=final.items[0]!;
  const req={sender:item.sender,generation:item.generation,token:item.token,operation:item.operation,payload:canonical(item.payload)};
  const finalReplay:OutboxObservation['finalReplay'][number][]=[];
  for(const kind of ['send','ask'] as const){
    const b=await f.store.prefix();
    const answer=await(kind==='send'?f.desk.request(req):f.desk.status(req));
    finalReplay.push({kind,answer,before:b,after:await f.store.prefix()});
  }
  return structuredClone({before,prefix,traffic,attempts,stops,cuts,final,finalPrefix,physical:f.store.physical,shown,draft,finalReplay});
}
/** Deliberate corruptions of actual observed history; each must be rejected. */
export function ingressOutboxControls(s:IngressOutboxSpec,p:OutboxSchedule,o:OutboxObservation):void{
  const check=(x:OutboxObservation)=>checkIngressOutbox(s,p,x);
  throws(()=>check({...o,traffic:o.traffic.slice(1)}),/transport census/);
  throws(()=>check({...o,attempts:o.attempts.slice(0,-1)}),/device attempt/);
  throws(()=>check({...o,physical:o.physical.slice(0,-1)}),/write census/);
  throws(()=>check({...o,shown:['pending','cleared']}),/shown settlement/);
  throws(()=>check({...o,finalReplay:[]}),/final replay census/);
  const first=o.traffic.findIndex(t=>t.kind==='send'&&t.item.seq===1&&t.answer?.kind==='reply');
  const corrupt=structuredClone(o) as unknown as {traffic:Traffic[]};
  const t=corrupt.traffic[first]!;
  if(t.answer?.kind!=='reply')throw Error('missing refusal control');
  const answer=JSON.parse(t.answer.body);
  answer.refused[0].stands_if='Correct the payload and resend using the original token.';
  corrupt.traffic[first]={...t,answer:{kind:'reply',body:canonical(answer)}};
  throws(()=>check(corrupt as unknown as OutboxObservation),/schema remedy|steward target remedy/);
}
