// M1.24oz: independent physical and phase script for M1.20d's five
// actual release/occasion mechanism fixtures (Part 8 §§7,9,45, B15/B20).
// The synthetic begun step/finding/renderer are not M3 next or M2 packets.
// No observed commit, deadline, release, grant, run or packet is an input.
import { createHash } from 'node:crypto';
import { deepStrictEqual } from 'node:assert/strict';
import type { StoredCommit, StoredEntry } from '../../src/core/ports/store.ts';
import type { PhysicalStatePrefix } from './m1-invariant-gate.ts';
import type { Fixture, Run } from './release-occasion-vectors.ts';
import { canonical } from './written-ack-vectors.ts';
import { checkBook, InvariantFailure } from './book-invariants.ts';
import { checkWarrants, checkAudiences } from './warrant-audience-invariants.ts';
import { SchemaInvariant, checkSchemaBoundary } from './schema-invariants.ts';
import { decodeLedger, foldLedger } from './ledger-invariants.ts';

const written='2026-12-08T23:00:00Z', day={day:'1495-09-16'};
const start=Date.parse(written), ids:Readonly<Record<string,string>>={r1:'11'.repeat(32),r2:'22'.repeat(32)};
const search='search-wait-00000001', campaign='occasion';
const sha=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
type Fields=Record<string,unknown>;
const kind=(key:string)=>JSON.parse(key)[0]==='finding'?'a finding':'an answer';
const identity=(r:Run)=>({key:r.key,n:r.number,generation:1,life:r.life});
const rid=(r:{key:string;n:number;generation:number;life:number})=>canonical([r.key,r.n,r.generation,r.life]);
const shown=(text:string)=>({kind:'shown',writer:'narrator',class:'patent',audience:{none:true},fiction:day,payload:{text}});
function eq(a:unknown,b:unknown,id:string,detail:string):void {
  try{deepStrictEqual(a,b);}catch(error){throw new InvariantFailure(id,detail+'; '+String(error).slice(0,1800));}
}
interface Script {
  readonly prefixes:readonly PhysicalStatePrefix[];
  readonly seed:PhysicalStatePrefix;
  readonly end:PhysicalStatePrefix;
  readonly trace:readonly string[];
}
export interface ReleaseHistory {
  readonly acquired:PhysicalStatePrefix;
  readonly physical:readonly PhysicalStatePrefix[];
  readonly end:PhysicalStatePrefix;
  readonly trace:readonly string[];
}
export function releaseHistoryScript(f:Fixture,genesis:string):Script {
  let p:PhysicalStatePrefix={genesis,head:{commit:0,seq:0},commits:[]};
  let now=start;
  const prefixes:PhysicalStatePrefix[]=[],trace:string[]=[];
  let observing=false,phase:1|2|3=1;
  const grants=new Map<string,{commit:number;at:number;n:number}>();
  const pos=(n:number,entries=0)=>({commit:p.head.commit+1,at:p.head.seq+entries,n});
  const admission=(token:string,operation:string,request:unknown,sender:Fields)=>({
    kind:'admission',token,generation:1,operation,request,sender,digest:sha(canonical({operation,payload:request})),
  });
  const write=(drafts:readonly Fields[]=[],records:readonly Fields[]=[],token?:string)=>{
    const commit=p.head.commit+1,first=p.head.seq+1,at=p.head.seq+drafts.length;
    let prev=sha(p.commits.flatMap(c=>c.entries).at(-1)?.text??genesis);
    const entries:StoredEntry[]=drafts.map((d,i)=>{
      const seq=first+i,text=canonical({...d,seq,prev,batch:first,written,...(i===0&&token!==undefined?{request:token}:{})});
      prev=sha(text);return {seq,text};
    });
    const rs=records.map((r,n)=>({text:canonical({...r,position:{commit,at,n}})}));
    const c:StoredCommit={commit,entries,records:rs,row:{text:canonical({commit,
      entries:entries.map(e=>[e.seq,sha(e.text)]),records:rs.map(r=>sha(r.text))})}};
    p={genesis,head:{commit,seq:at},commits:[...p.commits,c]};
    prefixes.push(p);
    if(observing)for(const mark of ['hand-in','physical','reported'])trace.push(mark+':'+commit+':'+phase);
  };
  const playTo=(through:number)=>{
    while(p.head.seq<through){
      const n=Math.min(10,through-p.head.seq),first=p.head.seq+1;
      write(Array.from({length:n},(_,i)=>shown('Entry '+(first+i)+'.')));
    }
  };
  const opening=(life:number,release:string,interrupted:readonly Run[]=[])=>write([],[
    {kind:'opening',generation:1,life,release:ids[release]},
    ...interrupted.map(r=>({kind:'run ended',run:identity(r),outcome:'interrupted'})),
  ]);
  const startRun=(r:Run,reuse=false)=>{
    const grant=r.grant===null?undefined:grants.get(r.grant);
    if(r.grant!==null&&grant===undefined)throw Error('script grant missing');
    const run=identity(r);
    write([],[
      {kind:'run started',run,occasion_kind:kind(r.key),as_of:r.cutoff,deadline:new Date(now+300000).toISOString(),
        ...(grant===undefined?{}:{grant})},
      ...(grant!==undefined&&!reuse?[{kind:'release used',occasion:r.key,grant,run}]:[]),
    ]);
    if(observing)trace.push('request:'+rid(run));
  };
  const lastLife=Math.max(...f.runs.map(r=>r.life)),first=f.runs[0]!;
  for(let life=1;life<f.life;life++){
    opening(life,f.previous);
    if(life===1)playTo(first.cutoff);
    for(const r of f.runs.filter(r=>r.life===life)){
      startRun(r);
      if(r.end!=='failed')continue;
      if(r.why==='timed out')now+=300000;
      const exhausted=kind(r.key)==='a finding'&&r.number>=2;
      const cause=pos(1);
      write([],[
        {kind:'run ended',run:identity(r),outcome:'failed',failure:r.why},
        ...(exhausted?[{kind:'notice raised',notice:{campaign,generation:1,kind:'preparer-exhausted',cause,
          concerns:{key:r.key,n:r.number}}}]:[]),
      ]);
      for(const g of f.grants.filter(g=>g.key===r.key&&g.number===r.number+1)){
        const token='steward-release-'+g.id,grant=pos(1),request={occasion:g.key};
        grants.set(g.id,grant);
        write([],[
          admission(token,'release',request,{party:'steward',campaign}),
          {kind:'release granted',occasion:g.key,token},
          {kind:'receipt',token,generation:1,as_of:p.head.seq,answer:'operational',records:[grant],reply:{done:'granted'}},
        ]);
      }
    }
    if(life===lastLife)playTo(f.bookThrough);
    if(life===lastLife&&f.next){
      write([shown('begun: the stand-in next')]);
      write([shown('Lienhart searches for the well.')],[
        admission(search,'call',{token:search},{party:'narrator',campaign}),
        {kind:'wait opened',token:search,occasion:first.key,step:p.head.seq+1,deadline:new Date(now+90000).toISOString()},
      ],search);
    }
  }
  const seed=p;
  observing=true;
  trace.push('acquire');
  const openingRelease=f.next?f.previous:f.current;
  opening(f.life,openingRelease,f.runs.filter(r=>r.end==='running'));
  phase=2;trace.push('phase:2');
  if(!f.next){phase=3;trace.push('phase:3');}
  if(!f.next&&f.current!==f.previous)write([{
    kind:'correction',writer:'steward',class:'patent',audience:{none:true},fiction:day,
    payload:{does:'release',release:ids[openingRelease],concerns:[],speaks_of:day,text:"From this day, a well is found by an hour's search, not a day's."},
  }]);
  const number=f.runs.filter(r=>r.key===first.key&&r.end==='failed').length+1;
  const grant=f.grants.find(g=>g.key===first.key&&g.number===number)?.id??null;
  const retry:Run={key:first.key,number,life:f.life,cutoff:first.cutoff,release:openingRelease,
    packet:f.prefix[openingRelease+':'+first.cutoff]!,grant,end:f.next?'committed':'running'};
  startRun(retry,grant!==null);
  if(f.next){
    const run=identity(retry),batch=p.head.seq+1;
    const token='sub-'+sha('atra-zero:submission\0'+canonical([1,run.key,run.n,run.life,1])).slice(0,60);
    const request={from:{run,ordinal:1},items:[{opaque:true}]};
    write([shown('The well is found.')],[
      admission(token,'submission',request,{party:'preparer',campaign}),
      {kind:'run ended',run,outcome:'committed',batch},
      {kind:'occasion closed',occasion:run.key,occasion_kind:kind(run.key),outcome:'committed',batch},
      {kind:'wait settled',token:search,settled:'found',finding:batch},
      {kind:'receipt',token:search,generation:1,as_of:batch,answer:'found',batches:[f.bookThrough+2],refers:[batch]},
      {kind:'receipt',token,generation:1,as_of:batch,answer:'wrote',batches:[batch]},
    ],token);
    write([shown('finished: the stand-in next')]);
    phase=3;trace.push('phase:3');
  }
  trace.push('end');
  return {prefixes,seed,end:p,trace};
}
function raw(p:PhysicalStatePrefix,want:PhysicalStatePrefix,schema:SchemaInvariant):void {
  const batches=want.commits.filter(c=>c.entries.length>0).map(c=>({commit:c.commit,entries:c.entries.map(e=>{
    const v=JSON.parse(e.text);return v.kind==='correction'?'correction:release':'shown';
  }),moment:{day:'1495-09-16',minute:1439}}));
  const entries=want.commits.flatMap(c=>c.entries).map(e=>({seq:e.seq,signature:JSON.parse(e.text).kind==='correction'?'correction:release':'shown',acts:[]}));
  const readable=Object.fromEntries(want.commits.flatMap(c=>c.records.map(r=>JSON.parse(r.text))).filter(r=>r.kind==='receipt').map(r=>[r.token,r.refers??[]]));
  checkBook(p.genesis,p.commits,{genesis:want.genesis,batches});
  checkWarrants(p.commits,{players:{},entries});
  checkAudiences(p.commits,{players:{},written:entries.map(e=>({seq:e.seq,audience:{none:true} as const}))},[]);
  const id='release-occasion:'+want.head.commit;
  checkSchemaBoundary(schema,{id,commits:p.commits,views:{}},{id,commit:want.head.commit,views:{}});
  foldLedger(decodeLedger(p.commits),{validRecord:r=>schema.validate('urn:atra:zero:crash:record',r).valid,readable});
}
export function checkReleaseHistory(actual:ReleaseHistory,fixture:Fixture,genesis:string):void {
  const plan=releaseHistoryScript(fixture,genesis), schema=new SchemaInvariant();
  eq(actual.trace,plan.trace,'P8-I2','release-occasion phase and request boundary census differs');
  eq(actual.acquired,plan.seed,'P7-I1','release-occasion acquisition differs from independently scripted seed');
  eq(actual.physical.length,plan.prefixes.length,'P8-I1','release-occasion physical write census differs');
  for(const [i,p] of actual.physical.entries()){
    const want=plan.prefixes[i]!;
    eq(p,want,'P7-I1','release-occasion physical history differs at commit '+(i+1));
    raw(p,want,schema);
  }
  eq(actual.end,plan.end,'P8-I1','release-occasion final history differs');
  raw(actual.end,plan.end,schema);
}
