// M1.24ozp: independent exact ledger-only target-refusal/next-item fixture.
// Part 8 §§4–7,9,11 B20,12–15,19,40,42. No engine imports at runtime.
import { createHash } from 'node:crypto';
import { deepStrictEqual } from 'node:assert/strict';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import { checkBook, InvariantFailure } from './book-invariants.ts';
import { checkWarrants, checkAudiences } from './warrant-audience-invariants.ts';
import { SchemaInvariant, checkSchemaBoundary } from './schema-invariants.ts';
import { decodeLedger, foldLedger } from './ledger-invariants.ts';
import { canonical } from './written-ack-vectors.ts';
import { expectedB20 } from './ingress-refusal-history.ts';
import { checkIngressOutbox, TOKENS, type IngressOutboxSpec, type OutboxObservation, type OutboxSchedule } from './ingress-outbox-history.ts';
import { checkStewardTargetRemedy } from './refusal-invariants.ts';

const sha=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
const genesis=canonical({seed:'ab'.repeat(32),confessional_key:'cd'.repeat(32)});
const finding=canonical(['lienhart',['cellar'],'search',9]);
const cause={commit:5,at:0,n:1};
const notice={campaign:'p05',generation:1,kind:'preparer-exhausted',cause,concerns:{key:finding,n:2}};
const run=(n:number)=>({key:finding,n,generation:1,life:1});
const start=(n:number)=>({kind:'run started',run:run(n),occasion_kind:'a finding',as_of:0,deadline:new Date(Date.parse('2026-12-08T02:07:00Z')+n*300000).toISOString()});
const end=(n:number)=>({kind:'run ended',run:run(n),outcome:'failed',failure:'timed out'});
function commit(n:number,drafts:readonly Record<string,unknown>[]):StoredCommit{
  const records=drafts.map((r,i)=>({text:canonical({...r,position:{commit:n,at:0,n:i}})}));
  return {commit:n,entries:[],records,row:{text:canonical({commit:n,entries:[],records:records.map(r=>sha(r.text))})}};
}
const seed=[
  commit(1,[{kind:'opening',generation:1,life:1,release:'ab'.repeat(32)}]),
  commit(2,[start(1)]),commit(3,[end(1)]),commit(4,[start(2)]),
  commit(5,[end(2),{kind:'notice raised',notice}]),
];
const prefix=(commits:readonly StoredCommit[],n:number)=>({genesis,head:{commit:n,seq:0},commits:commits.slice(0,n)});
function eq(a:unknown,b:unknown,id:string,why:string):void{
  try{deepStrictEqual(a,b)}catch{throw new InvariantFailure(id,why)}
}
let schema:SchemaInvariant|undefined;
export function checkStewardTargetOutbox(s:IngressOutboxSpec,p:OutboxSchedule,o:OutboxObservation):void{
  checkIngressOutbox(s,p,o);
  if(!s.refusalCode||!s.operational||s.goodReply.answer!=='operational')throw Error('target obligation missing');
  const first=o.traffic.find(t=>t.kind==='send'&&t.item.seq===1&&t.answer?.kind==='reply');
  if(first?.answer?.kind!=='reply')throw Error('target refusal missing');
  const remedy=checkStewardTargetRemedy(s.refusalCode,JSON.parse(first.answer.body).refused[0].stands_if);
  const refusal=expectedB20(6,0,{token:TOKENS[0],generation:1,sender:{...s.sender},operation:s.operation,
    payload:s.bad,reply:{refused:[{code:s.refusalCode,path:s.paths[0],stands_if:remedy}]}});
  const operation=s.goodOperation??s.operation, granted=operation==='release';
  const second=commit(7,[
    {kind:'admission',token:TOKENS[1],generation:1,sender:s.sender,operation,request:s.good,digest:sha(canonical({operation,payload:s.good}))},
    {kind:s.operational.kind,token:TOKENS[1],[s.operational.member]:s.operational.target},
    {kind:'receipt',token:TOKENS[1],generation:1,as_of:0,answer:'operational',records:[{commit:7,at:0,n:1}],reply:{done:s.goodReply.done}},
  ]);
  const history=[...seed,refusal,second];
  eq(o.prefix,prefix(history,5),'P8-I1','target fixture exact seed');
  eq(o.physical,history.map((_,i)=>prefix(history,i+1)),'P8-I1','target exact physical census');
  eq(o.finalPrefix,prefix(history,7),'P8-I1','target final exact prefix');
  for(const observed of o.physical){
    checkBook(observed.genesis,observed.commits,{genesis,batches:[]});
    checkWarrants(observed.commits,{players:{},entries:[]});
    checkAudiences(observed.commits,{players:{},written:[]},[]);
    const v=schema??=new SchemaInvariant();
    checkSchemaBoundary(v,{id:'steward-target',commits:observed.commits,views:{}},{id:'steward-target',commit:observed.head.commit,views:{}});
    foldLedger(decodeLedger(observed.commits),{validRecord:r=>v.validate('urn:atra:zero:crash:record',r).valid,
      readable:{[TOKENS[0]]:[],[TOKENS[1]]:[]}});
  }
  const state=(settled:boolean)=>({
    seq:0,chain:{seq:0,digest:sha(genesis)},occasion:settled&&granted?'owed':'exhausted',
    runs:[{run:run(1),ended:'failed'},{run:run(2),ended:'failed'}],
    grant:settled&&granted?{commit:7,at:0,n:1}:undefined,
    owed:settled&&granted?[{key:finding,kind:'a finding',asOf:0}]:[],
    notice:{notice,position:cause,acknowledged:settled&&!granted},
    outstanding:settled&&!granted?[]:[{notice,position:cause}],
  });
  eq(o.before.state,state(false),'P8-I3','target seed held state');
  for(const t of o.traffic)for(const snap of [t.before,t.after]){
    eq(snap.state,state(snap.commits.length===7),'P8-I3','target held state at transport boundary');
  }
}
