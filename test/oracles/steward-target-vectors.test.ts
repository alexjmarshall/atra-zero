// M1.AMSo: self-checks of the oracle, never a substitute for a real M1.16 binding.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { A,B,C,D,cases,auditStep,auditRefusalReplay,auditRestore,auditReleaseLifecycle,type Case,type Observation,type Response,type Snapshot,type NoticeIdentity } from './steward-target-vectors.ts';

const canon=(v:unknown):string=>Array.isArray(v)?'['+v.map(canon).join(',')+']':v!==null&&typeof v==='object'?'{'+Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>JSON.stringify(k)+':'+canon(x)).join(',')+'}':JSON.stringify(v);
const pos=(commit:number,n:number,at=0)=>({commit,at,n});
const noticeRecord=(n:NoticeIdentity)=>({kind:'notice raised',position:n.cause,notice:n});
const ackRecord=(n:NoticeIdentity)=>({kind:'notice acknowledged',raised:n.cause});
const snapshot=(records:readonly unknown[]):Snapshot=>({book:[],commits:[{number:1,entries:[],records}]});
const history=new Map<string,Response>();
const controls=new Map<string,Observation>();
// Construct lawful synthetic controls from expectations to exercise the audit's predicates only.
// Production adapter must instead observe actual commits, replies and deliveries.
function control(c:Case):Observation {
  const q=c.request,e=c.expect;
  const n=q.payload.notice as NoticeIdentity|undefined;
  const prior=n&&typeof n.cause==='object'&&n.cause!==null?[{number:n.cause.commit,entries:[],records:[noticeRecord(n)]}]:[];
  const before:Snapshot=c.id.endsWith('-resend')?controls.get(e.from!)!.after:{book:[],commits:prior};
  const commits=[...before.commits] as {number:number;entries:unknown[];records:any[]}[];
  const response:Response={to:q.sender,kind:'reply'};
  let item: any;
  if(e.kind==='write'||e.kind==='refusal'){
    const number=40,ad={kind:'admission',position:pos(number,0),token:q.token,generation:q.generation,operation:q.operation,sender:q.sender,request:q.payload,digest:createHash('sha256').update(canon({operation:q.operation,payload:q.payload})).digest('hex')};
    const effect=e.kind==='write'?{kind:e.done==='granted'?'release granted':'notice acknowledged',position:pos(number,1),token:q.token,...(e.done==='granted'?{occasion:q.payload.occasion}:{raised:n!.cause})}:undefined;
    const body=e.kind==='write'?{done:e.done}:{refused:e.faults!.map(([code,path])=>({code,path,stands_if:'repair'}))};
    const rc={kind:'receipt',position:pos(number,effect?2:1),token:q.token,generation:q.generation,as_of:0,answer:e.kind==='write'?'operational':'refused',reply:body,...(effect?{records:[effect.position]}:{})};
    const ack={token:q.token,generation:q.generation,answer:rc.answer,...body};
    commits.push({number,entries:[],records:effect?[ad,effect,rc]:[ad,rc]});response.body=ack;response.replyBytes=canon(ack);response.afterCommit=number;
    item={...q,seq:1,state:e.kind==='write'?'taken':'refused',receipt:ack};
  }else if(e.kind==='replay'||e.kind==='status-answer'){
    const prev=history.get(e.from!)!;response.kind=e.kind==='replay'?'reply':'answered';response.body=prev.body;response.replyBytes=prev.replyBytes;
  }else{response.kind=e.kind==='status'?'status':e.kind==='unknown'?'unknown':'denied';if(e.kind==='status')response.code=e.code;}
  return {before,after:{book:[],commits},response,deliveries:[],item};
}
for(const c of cases){
  const o=control(c);history.set(c.id,o.response);controls.set(c.id,o);
  test('steward target oracle: '+c.id+' '+c.stage+' '+c.expect.kind,()=>{
    deepStrictEqual(auditStep(c,o,history),[]);
    ok(auditStep(c,{...o,after:{...o.after,book:['unexpected book write']}},history).length>0);
    ok(auditStep(c,{...o,deliveries:[{party:'narrator',campaign:'p05'}]},history).length>0);
    if(c.expect.kind==='write'||c.expect.kind==='refusal'){
      const last=o.after.commits.at(-1)!;
      const mutations=[
        last.records.map(r=>r.kind==='admission'?{...r,generation:99}:r),
        last.records.map(r=>r.kind==='admission'?{...r,digest:'bad'}:r),
        last.records.map(r=>r.kind==='receipt'?{...r,token:'wrong'}:r),
        [...last.records,{kind:'unexpected',position:pos(last.number,last.records.length)}],
        last.records.map(r=>r.kind==='receipt'?{...r,position:{...r.position,commit:99}}:r),
      ];
      if(c.expect.kind==='write')mutations.push(last.records.map(r=>r.kind==='release granted'?{...r,occasion:'wrong'}:r.kind==='notice acknowledged'?{...r,raised:{...r.raised,at:999}}:r));
      for(const records of mutations)ok(auditStep(c,{...o,after:{...o.after,commits:[...o.after.commits.slice(0,-1),{...last,records}]}},history).length>0);
      ok(auditStep(c,{...o,after:o.before},history).length>0);
      ok(auditStep(c,{...o,response:{...o.response,afterCommit:0}},history).length>0);
      ok(auditStep(c,{...o,item:{...o.item,token:'wrong'}},history).length>0);
      const ledger=last.records.find(r=>r.kind==='receipt');
      ok(auditStep(c,{...o,item:{...o.item,receipt:ledger}},history).length>0);
      ok(auditStep(c,{...o,response:{...o.response,body:ledger,replyBytes:canon(ledger)}},history).length>0);
      ok(auditStep(c,{...o,response:{...o.response,receipt:ledger}},history).length>0);
      ok(auditStep(c,{...o,response:{...o.response,body:ledger.reply,replyBytes:canon(ledger.reply)}},history).length>0);
    }else{
      ok(auditStep(c,{...o,after:{...o.after,commits:[...o.after.commits,{number:99,entries:[],records:[]}]}},history).length>0);
      if(c.expect.kind==='replay'||c.expect.kind==='status-answer'){
        ok(auditStep(c,{...o,response:{...o.response,replyBytes:'different bytes'}},history).length>0);
        ok(auditStep(c,{...o,response:{...o.response,body:{different:true}}},history).length>0);
        ok(auditStep(c,{...o,response:{...o.response,receipt:{kind:'receipt'}}},history).length>0);
      }
      else ok(auditStep(c,{...o,response:{...o.response,receipt:{token:'hidden'}}},history).length>0);
    }
  });
}
test('each of the fourteen admitted refusal controls has its exact adjacent resend',()=>{
  const refused=cases.filter(c=>c.expect.kind==='refusal');
  deepStrictEqual(refused.map(c=>c.id),['01','02','03','04','05','07','15','16','17','18','19','20','33','23']);
  for(const first of refused){
    const replay=cases[cases.indexOf(first)+1]!;
    deepStrictEqual(replay,{id:first.id+'-resend',stage:first.stage,request:first.request,expect:{kind:'replay',from:first.id}});
    const a=controls.get(first.id)!,b=controls.get(replay.id)!;
    deepStrictEqual(auditRefusalReplay(a,b),[]);
    const missing={book:[],commits:[]};
    ok(auditRefusalReplay(a,{...b,before:missing,after:missing}).length>0);
  }
});
test('discarded C cannot reuse its refused token to acknowledge inherited A',()=>{
  const c=cases.find(x=>x.id==='23')!,r=cases.find(x=>x.id==='23-mismatch')!;
  deepStrictEqual(r.request,{...c.request,payload:{notice:A}});
  deepStrictEqual(r.expect,{kind:'status',code:'token-mismatch'});
});
test('restore oracle retains A, remembers B, discards C and distinguishes D',()=>{
  const restore={copy:snapshot([noticeRecord(A),noticeRecord(B),ackRecord(B)]),discarded:snapshot([noticeRecord(A),noticeRecord(B),ackRecord(B),noticeRecord(C),ackRecord(A),ackRecord(A)]),installed:snapshot([noticeRecord(A),noticeRecord(B),ackRecord(B)]),reused:snapshot([noticeRecord(A),noticeRecord(B),ackRecord(B),noticeRecord(D)]),reconnected:[A],afterMinute:[A]};
  deepStrictEqual(auditRestore(restore),[]);
  for(const broken of [{...restore,installed:restore.discarded},{...restore,reused:restore.discarded},{...restore,reconnected:[B]},{...restore,afterMinute:[]},{...restore,reconnected:[{...A,generation:2}]}])ok(auditRestore(broken).length>0);
});
test('grant lifecycle oracle: exact one atomic use, interrupted rerun and further exhaustion',()=>{
  const first=controls.get('06')!,base=controls.get('08')!;
  const grant=first.after.commits.at(-1)!.records.find(r=>r.kind==='release granted');
  const key=grant.occasion, run=(n:number,life:number)=>({key,n,life,generation:1});
  const start=(r:ReturnType<typeof run>,p:number)=>({kind:'run started',run:r,position:pos(p,0),grant:grant.position,as_of:9});
  const end=(r:ReturnType<typeof run>,p:number,outcome:string)=>({kind:'run ended',run:r,position:pos(p,0),outcome});
  const r1=run(1,1),r2=run(2,1),r3=run(3,1),r4=run(3,2);
  const records=[end(r1,30,'failed'),end(r2,32,'failed'),grant,start(r3,41),{kind:'release used',run:r3,occasion:key,grant:grant.position,position:pos(41,1)},end(r3,42,'interrupted'),start(r4,43),end(r4,44,'failed')];
  const before=snapshot(records);const o={...base,before,after:before};
  deepStrictEqual(auditReleaseLifecycle(first,o),[]);
  for(const broken of [records.filter(r=>r.kind!=='release used'),records.map(r=>r.kind==='release used'?{...r,position:pos(42,1)}:r),records.map(r=>r.kind==='run ended'&&r.outcome==='interrupted'?{...r,outcome:'failed'}:r),[...records,grant]]){const s=snapshot(broken);ok(auditReleaseLifecycle(first,{...o,before:s,after:s}).length>0);}
});
