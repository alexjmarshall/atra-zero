// M1.24ozn: Part 8 §§4–6,11 B20,12–15,19,38–43; P7-I12, P8-I1/I4/I5.
// The schedule and expected device changes are independent of the engine.
// The observations come from the real outbox, desk, writer and store ports.
import { createHash } from 'node:crypto';
import { deepStrictEqual } from 'node:assert/strict';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import type { OutboxChange, OutboxItem, OutboxOperation } from '../../src/core/outbox.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import type { PhysicalStatePrefix } from './m1-invariant-gate.ts';
import type { RefusalObligation, RefusalSnapshot } from './refusal-invariants.ts';
import { checkRefusal, checkRefusalEffect, checkRequestInvalidRemedy, checkStewardTargetRemedy } from './refusal-invariants.ts';
import { expectedB20 } from './ingress-refusal-history.ts';
import { InvariantFailure } from './book-invariants.ts';
import { canonical } from './written-ack-vectors.ts';

export type Cut = 'request-lost' | 'reply-lost' | 'status-lost' | 'device-before' | 'device-after';
type TrafficCode = 'A1u' | 'S1lost' | 'S1r' | 'S1r!' | 'A1r' | 'A1r!' | 'A2u' | 'S2w';
export interface OutboxSchedule {
  readonly id: string;
  readonly cuts: readonly Cut[];
  readonly traffic: readonly TrafficCode[];
}
export const outboxSchedules: readonly OutboxSchedule[] = [
  {id:'clean',cuts:[],traffic:['A1u','S1r','A2u','S2w']},
  {id:'request lost',cuts:['request-lost'],traffic:['A1u','S1lost','A1u','S1r','A2u','S2w']},
  {id:'reply lost',cuts:['reply-lost'],traffic:['A1u','S1r!','A1r','A2u','S2w']},
  {id:'device settlement absent',cuts:['device-before'],traffic:['A1u','S1r','A1r','A2u','S2w']},
  {id:'device settlement present but unreported',cuts:['device-after'],traffic:['A1u','S1r','A2u','S2w']},
  {id:'request, reply and status lost in succession',cuts:['request-lost','reply-lost','status-lost'],traffic:['A1u','S1lost','A1u','S1r!','A1r!','A1r','A2u','S2w']},
  {id:'both device cuts in succession',cuts:['device-before','device-after'],traffic:['A1u','S1r','A1r','A2u','S2w']},
];

export const TOKENS = ['01'.repeat(16), '02'.repeat(16)] as const;
type GoodReply = { readonly answer:'wrote'; readonly batches:readonly number[] } |
  { readonly answer:'operational'; readonly done:'granted'|'acknowledged' };
export interface IngressOutboxSpec {
  readonly operation: OutboxOperation;
  readonly sender: Sender;
  readonly bad: Readonly<Record<string,unknown>>;
  readonly paths: readonly string[];
  readonly refusalCode?: 'release-pending'|'notice-unknown';
  readonly goodOperation?: OutboxOperation;
  readonly good: Readonly<Record<string,unknown>>;
  readonly seed: {readonly commit:number;readonly seq:number};
  readonly goodReply: GoodReply;
  readonly goodOwned: readonly number[];
  readonly goodEntry?: {readonly kind:string;readonly writer:string;readonly payload:unknown};
  readonly operational?: {readonly kind:string;readonly member:string;readonly target:unknown};
}
export interface Traffic {
  readonly kind:'ask'|'send';
  readonly item:OutboxItem;
  readonly before:RefusalSnapshot;
  readonly after:RefusalSnapshot;
  readonly answer?:Answer;
  readonly delivered:boolean;
}
export interface DeviceAttempt {
  readonly change:OutboxChange;
  readonly result:'reported'|'absent'|'present-unreported';
}
export interface DeviceState {
  readonly last:number;
  readonly items:readonly OutboxItem[];
}
export interface OutboxObservation {
  readonly before:RefusalSnapshot;
  readonly prefix:PhysicalStatePrefix;
  readonly traffic:readonly Traffic[];
  readonly attempts:readonly DeviceAttempt[];
  readonly stops:readonly string[];
  readonly cuts:readonly {readonly cut:Cut;readonly state:DeviceState;readonly prefix:PhysicalStatePrefix}[];
  readonly final:DeviceState;
  readonly finalPrefix:PhysicalStatePrefix;
  readonly physical:readonly PhysicalStatePrefix[];
  readonly shown:readonly string[];
  readonly draft:unknown;
  readonly finalReplay:readonly {readonly kind:'ask'|'send';readonly answer:Answer;readonly before:PhysicalStatePrefix;readonly after:PhysicalStatePrefix}[];
}
const eq=(a:unknown,b:unknown,id:string,why:string):void=>{
  try{deepStrictEqual(a,b)}catch{throw new InvariantFailure(id,why)}
};
const sha=(x:string)=>createHash('sha256').update(x,'utf8').digest('hex');
function row(c:StoredCommit):string {
  return canonical({commit:c.commit,entries:c.entries.map(e=>[e.seq,sha(e.text)]),records:c.records.map(r=>sha(r.text))});
}
function wire(x:unknown):Answer {return {kind:'reply',body:canonical(x)}}
function faultBody(o:OutboxObservation,s:IngressOutboxSpec) {
  const first=o.traffic.find(t=>t.kind==='send'&&t.item.seq===1&&t.answer?.kind==='reply');
  if(first?.answer?.kind!=='reply')throw new InvariantFailure('P8-I4','missing actual refusal answer');
  const got=JSON.parse(first.answer.body);
  if(!Array.isArray(got.refused))throw new InvariantFailure('P7-I12','missing refusal list');
  eq(got.refused.length,s.paths.length,'P7-I12','refusal count');
  return {token:TOKENS[0],generation:1,answer:'refused',refused:s.paths.map((path,i)=>({
    code:s.refusalCode??'request-invalid',path,stands_if:s.refusalCode===undefined?
      checkRequestInvalidRemedy(got.refused[i]?.stands_if):checkStewardTargetRemedy(s.refusalCode,got.refused[i]?.stands_if),
  }))};
}
/** Check the real sequence of desk calls, exact durable B20, atomic outbox
 * transitions and a distinct lawful item after the refused one. No reader
 * event delivery or true process kill is inferred from this mechanism. */
export function checkIngressOutbox(s:IngressOutboxSpec,plan:OutboxSchedule,o:OutboxObservation):void {
  const n=s.seed.commit, seq=s.seed.seq, second=s.goodOperation??s.operation;
  const refused=faultBody(o,s);
  const good={token:TOKENS[1],generation:1,...s.goodReply};
  const obligation:RefusalObligation={token:TOKENS[0],generation:1,sender:{...s.sender},operation:s.operation,
    payload:s.bad,reply:{refused:refused.refused}};
  const refusal=expectedB20(n+1,seq,obligation);
  const firstRefusal = o.traffic.find(t => t.kind === 'send' && t.item.seq === 1 && t.answer?.kind === 'reply');
  if (firstRefusal?.answer?.kind !== 'reply') throw new InvariantFailure('P7-I12','missing actual refusal');
  const effect = { before: firstRefusal.before, after: firstRefusal.after,
    reply: JSON.parse(firstRefusal.answer.body) };
  checkRefusalEffect(effect, obligation);
  // A status retry before the next item has a held-state replay observation.
  // The final replay after the second item is checked separately below.
  for (const replay of o.traffic.slice(o.traffic.indexOf(firstRefusal) + 1)) {
    if (replay.item.seq !== 1) break;
    if (replay.answer?.kind !== 'reply') continue;
    eq(replay.before, effect.after, 'P7-I12', 'state changed before refusal replay');
    checkRefusal({ ...effect, afterReplay: replay.after,
      replay: JSON.parse(replay.answer.body) }, obligation);
  }
  const base=o.prefix.commits;
  eq(o.prefix.head,s.seed,'P8-I1','wrong fixture head');
  eq(o.before.commits,base,'P8-I1','fixture physical prefix not held');
  const final=o.finalPrefix.commits;
  eq(final.length,n+2,'P8-I4','wrong durable write count');
  eq(final.slice(0,n+1),[...base,refusal],'P7-I12','wrong exact B20 prefix');
  const last=final.at(-1)!;
  const rows=last.records.map(r=>JSON.parse(r.text));
  const owned=s.goodOwned;
  eq(last.commit,n+2,'P8-I5','second item commit');
  eq(last.row.text,row(last),'P8-I1','second item physical row');
  const admission=rows[0],receipt=rows.at(-1);
  eq([admission.kind,admission.token,admission.generation,admission.sender,admission.operation,admission.request,admission.digest],
    ['admission',TOKENS[1],1,s.sender,second,s.good,sha(canonical({operation:second,payload:s.good}))],
    'P8-I4','second item admission');
  eq([receipt.kind,receipt.token,receipt.generation,receipt.answer],['receipt',TOKENS[1],1,s.goodReply.answer],
    'P8-I4','second item receipt');
  if(s.operational){
    eq(rows.map(r=>r.kind),['admission',s.operational.kind,'receipt'],'P8-I5','second operational record census');
    eq([rows[1].token,rows[1][s.operational.member],receipt.records,receipt.reply],
      [TOKENS[1],s.operational.target,[rows[1].position],{done:(s.goodReply as {done:string}).done}],
      'P8-I5','second operational target/receipt');
    eq(last.entries,[],'P8-I5','operational item writes book');
  }else{
    eq(rows.map(r=>r.kind),['admission','receipt'],'P8-I5','second written record census');
    eq(receipt.batches,owned,'P8-I4','second written receipt ownership');
    eq(last.entries.length,1,'P8-I4','second item entry count');
    const entry=JSON.parse(last.entries[0]!.text);
    eq([entry.seq,entry.batch,entry.request,entry.kind,entry.writer,entry.payload],
      [seq+1,seq+1,TOKENS[1],s.goodEntry!.kind,s.goodEntry!.writer,s.goodEntry!.payload],
      'P8-I4','second item entry identity/content');
  }
  const item=(i:1|2,state:OutboxItem['state'],receipt?:unknown)=>({
    sender:s.sender,generation:1,seq:i,token:TOKENS[i-1],operation:i===1?s.operation:second,payload:i===1?s.bad:s.good,state,
    ...(receipt===undefined?{}:{receipt}),
  });
  const one=item(1,'pending'), queued=item(2,'queued'), done=item(1,'refused',refused),
    pending=item(2,'pending'), taken=item(2,'taken',good);
  eq(o.traffic.length,plan.traffic.length,'P8-I4','transport census');
  let head=n;
  for(const [i,code] of plan.traffic.entries()){
    const got=o.traffic[i]!, number=code[1]==='1'?1:2;
    eq(got.kind,code[0]==='A'?'ask':'send','P8-I4','transport order');
    eq(got.item,number===1?one:pending,'P8-I4','transport item differs from durable draft');
    eq(got.before.commits,final.slice(0,head),'P8-I1','transport before prefix');
    if(code==='S1r'||code==='S1r!'||code==='S2w')head++;
    eq(got.after.commits,final.slice(0,head),'P8-I1','transport after prefix');
    if(number===1||code==='A2u')eq(got.after.state,o.before.state,'P7-I12','refusal changes state before second item');
    const want:Answer|undefined=code.endsWith('u')?{kind:'token',state:'unknown'}:
      code==='S1lost'?undefined:wire(code==='S2w'?good:refused);
    eq(got.answer,want,'P8-I4','wrong answer or fabricated lost request');
    eq(got.delivered,code!=='S1lost'&&!code.endsWith('!'),'P8-I1','wrong delivery cut');
  }
  const firstChange={last:1,put:[one],remove:[]},secondChange={last:2,put:[queued],remove:[]};
  const settleOne={last:2,put:[done,pending],remove:[]},settleTwo={last:2,put:[taken],remove:[]};
  const wantWrites:unknown[]=[{change:firstChange,result:'reported'},{change:secondChange,result:'reported'}];
  for(const cut of plan.cuts){
    if(cut==='device-before')wantWrites.push({change:settleOne,result:'absent'});
    if(cut==='device-after')wantWrites.push({change:settleOne,result:'present-unreported'});
  }
  if(!plan.cuts.includes('device-after'))wantWrites.push({change:settleOne,result:'reported'});
  wantWrites.push({change:settleTwo,result:'reported'});
  eq(o.attempts,wantWrites,'P8-I4','device attempt/atomic settlement census');
  eq(o.stops,[...plan.cuts.map(c=>c.startsWith('device')?'device-failed':'lost'),'idle'],'P8-I4','wrong stop census');
  eq(o.cuts.length,plan.cuts.length,'P8-I4','missing cut checkpoint');
  let cutHead=n;
  for(const [i,cut] of plan.cuts.entries()){
    if(cut!=='request-lost')cutHead=n+1;
    const got=o.cuts[i]!;
    eq(got.cut,cut,'P8-I4','cut not at planned boundary');
    eq(got.state,{last:2,items:cut==='device-after'?[done,pending]:[one,queued]},'P8-I4','device checkpoint state');
    eq(got.prefix.commits,final.slice(0,cutHead),'P8-I1','physical prefix at cut');
    eq(got.prefix.head,{commit:cutHead,seq},'P8-I1','cut head');
  }
  eq(o.physical.slice(n).map(p=>p.commits),[final.slice(0,n+1),final],'P8-I1','actual store write census');
  eq(o.finalPrefix.head,{commit:n+2,seq:seq+(s.operational?0:1)},'P8-I1','final head');
  eq(o.final,{last:2,items:[done,taken]},'P8-I4','final durable items');
  eq(o.shown,['refused',s.goodReply.answer==='operational'||s.goodReply.batches.length===0?'cleared':'pending'],
    'P8-I4','shown settlement not supported by acknowledgement');
  eq(o.draft,{operation:s.operation,payload:s.bad},'P8-I4','refused draft lost');
  eq(o.finalReplay.map(x=>x.kind),['send','ask'],'P8-I4','final replay census');
  for(const event of o.finalReplay){
    eq(event.answer,wire(refused),'P8-I4','old receipt changes after second item');
    eq(event.before,o.finalPrefix,'P8-I1','final replay before prefix');
    eq(event.after,o.finalPrefix,'P8-I1','final replay writes');
  }
}
