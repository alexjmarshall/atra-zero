// M1.24oz: independent physical and phase script for M1.20d's five
// actual release/occasion mechanism fixtures (Part 8 §§7,9,45, B15/B20).
// The synthetic begun step/finding/renderer are not M3 next or M2 packets.
// No observed commit, deadline, release, grant, run or packet is an input.
import { createHash } from 'node:crypto';
import { deepStrictEqual } from 'node:assert/strict';
import type { Head, StoredCommit, StoredEntry, TailReport } from '../../src/core/ports/store.ts';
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
// M1.24ozb: cut the phase-1 administrative commit before its report.
// A lost opening consumes no life; a present one consumes a life and
// interrupts earlier runs exactly once. A begun next still uses its old release.
export interface OpeningCut {
  readonly present:boolean;
  readonly downtimeMs:number;
  readonly clockStepMs:number;
  // Store reports a discarded tail whose raising opening is the cut.
  readonly tailReport?:TailReport;
}
// M1.24ozc: phase-2 dependency and end cuts of the begun-search fixture.
export interface Phase2Cut extends OpeningCut {
  readonly target:'run-start'|'finding'|'next-end';
}
// M1.24ozd: two or more administrative opening cuts in one history.
export interface RepeatedOpeningCut {
  readonly openings:readonly OpeningCut[];
}
export interface OpeningCutPoint {
  readonly cutAt:number;
  readonly cut:PhysicalStatePrefix;
  readonly reacquired:PhysicalStatePrefix;
}
export interface RepeatedOpeningHistory extends ReleaseHistory {
  readonly cuts:readonly OpeningCutPoint[];
  readonly attempted:readonly StoredCommit[];
  readonly packets:readonly SentPacket[];
}
export function releaseHistoryScript(f:Fixture,genesis:string,fault?:OpeningCut|Phase2Cut|RepeatedOpeningCut):Script & {readonly faultHistory?:Phase3FaultHistory & {readonly cutAt:number};readonly repeatedHistory?:RepeatedOpeningHistory} {
  let p:PhysicalStatePrefix={genesis,head:{commit:0,seq:0},commits:[]};
  let now=start;
  const prefixes:PhysicalStatePrefix[]=[],trace:string[]=[],attempted:StoredCommit[]=[];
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
    prefixes.push(p);attempted.push(c);
    if(observing)for(const mark of ['hand-in','physical','reported'])trace.push(mark+':'+commit+':'+phase);
  };
  const playTo=(through:number)=>{
    while(p.head.seq<through){
      const n=Math.min(10,through-p.head.seq),first=p.head.seq+1;
      write(Array.from({length:n},(_,i)=>shown('Entry '+(first+i)+'.')));
    }
  };
  const opening=(life:number,release:string,interrupted:readonly Run[]=[])=>{
    // A tail report exists independently of the attempted opening; it
    // remains owed if that write is absent, not if the report was recorded.
    const reported=observing&&fault!==undefined&&'present' in fault?fault.tailReport:undefined;
    const recorded=reported!==undefined&&p.commits.some(c=>c.records.some(r=>{
      const v=JSON.parse(r.text) as Fields;
      return v.kind==='opening'&&Array.isArray(v.tails)&&v.tails.some((t:Fields)=>t.report===reported.identity);
    }));
    const tail=recorded?undefined:reported;
    write([], [
      {kind:'opening',generation:1,life,release:ids[release],...(tail===undefined?{}:{tails:[{report:tail.identity,bytes:tail.bytes}]})},
      ...(tail===undefined?[]:[{kind:'notice raised',notice:{campaign,generation:1,kind:'tail-dropped',cause:pos(1),bytes:tail.bytes,report:tail.identity}}]),
      ...interrupted.map(r=>({kind:'run ended',run:identity(r),outcome:'interrupted'})),
    ]);
  };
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
  const interrupted=f.runs.filter(r=>r.end==='running');
  const phase2=fault!==undefined&&'target' in fault?fault:undefined;
  const repeated=fault!==undefined&&'openings' in fault?fault:undefined;
  const cuts:OpeningCutPoint[]=[];
  const single=fault!==undefined&&'present' in fault?fault:undefined;
  let observedLife=f.life,cut:PhysicalStatePrefix|undefined,cutAt=p.head.commit+1;
  // A prescribed hand-in, not a boundary inferred from the actual store.
  const cutWrite=(scheduled=single)=>{
    if(scheduled===undefined)throw Error('no cut prescribed');
    cutAt=p.head.commit;
    trace.pop(); // report did not reach the writer
    if(!scheduled.present){trace.pop();prefixes.pop();p=prefixes.at(-1)!;}
    cut=p;
    cuts.push({cutAt,cut,reacquired:cut});
    trace.push('cut','acquire');
    now+=scheduled.downtimeMs+scheduled.clockStepMs;
    phase=1;
  };
  opening(observedLife,openingRelease,interrupted);
  if(repeated!==undefined){
    let stillRunning=interrupted;
    for(const scheduled of repeated.openings){
      cutWrite(scheduled);
      if(scheduled.present){observedLife++;stillRunning=[];}
      opening(observedLife,openingRelease,stillRunning);
    }
  }else if(single!==undefined&&phase2===undefined){
    cutWrite();
    observedLife+=single.present?1:0;
    opening(observedLife,openingRelease,single.present?[]:interrupted);
  }
  const phaseTwo=()=>{phase=2;trace.push('phase:2');};
  const phaseThree=()=>{phase=3;trace.push('phase:3');};
  const releaseCorrection=(release:string)=>write([{
    kind:'correction',writer:'steward',class:'patent',audience:{none:true},fiction:day,
    payload:{does:'release',release:ids[release],concerns:[],speaks_of:day,text:"From this day, a well is found by an hour's search, not a day's."},
  }]);
  phaseTwo();
  if(!f.next){phaseThree();if(f.current!==f.previous)releaseCorrection(openingRelease);}
  const number=f.runs.filter(r=>r.key===first.key&&r.end==='failed').length+1;
  const grant=f.grants.find(g=>g.key===first.key&&g.number===number)?.id??null;
  const retryFor=(life:number):Run=>({key:first.key,number,life,cutoff:first.cutoff,release:openingRelease,
    packet:f.prefix[openingRelease+':'+first.cutoff]!,grant,end:f.next?'committed':'running'});
  let retry=retryFor(observedLife);
  startRun(retry,grant!==null);
  if(phase2?.target==='run-start'){
    trace.pop(); // a start without a report never publishes
    cutWrite();
    opening(++observedLife,openingRelease,phase2.present?[retry]:[]);
    phaseTwo();
    retry=retryFor(observedLife);startRun(retry,grant!==null);
  }
  const finding=(r:Run)=>{
    const run=identity(r),batch=p.head.seq+1;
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
  };
  if(f.next){
    finding(retry);
    if(phase2?.target==='finding'){
      cutWrite();
      // If the finding was durable, its run and wait already ended together.
      opening(++observedLife,openingRelease,phase2.present?[]:[retry]);
      phaseTwo();
      if(!phase2.present){retry=retryFor(observedLife);startRun(retry,grant!==null);finding(retry);}
    }
    write([shown('finished: the stand-in next')]);
    if(phase2?.target==='next-end'){
      cutWrite();
      // Only a durable end permits the new release at this reopening.
      const release=phase2.present?f.current:openingRelease;
      opening(++observedLife,release);
      phaseTwo();
      if(!phase2.present)write([shown('finished: the stand-in next')]);
      phaseThree();
      if(phase2.present&&release!==openingRelease)releaseCorrection(release);
    }else phaseThree();
  }
  trace.push('end');
  const packets=trace.filter(mark=>mark.startsWith('request:')).map(mark=>({id:mark.slice('request:'.length),release:openingRelease,packet:retry.packet}));
  return {prefixes,seed,end:p,trace,...(repeated!==undefined?{repeatedHistory:{
    cuts,acquired:seed,attempted,physical:prefixes,end:p,trace,packets,
  }}:cut===undefined?{}:{faultHistory:{
    cutAt,acquired:seed,cut,reacquired:cut,attempted,physical:prefixes,end:p,trace,packets,
  }})};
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


// M1.24oza: a phase-3 cut is prescribed before the run, not selected
// from the observed history. The clean script supplies independent bytes;
// the successor opening has its own independently derived administrative
// record, owed correction (if absent) and new-life deadline.
export interface Phase3Cut {
  readonly target:'correction'|'run-start';
  readonly present:boolean;
  readonly downtimeMs:number;
  readonly clockStepMs:number;
}
type SentPacket={readonly id:string;readonly release:string;readonly packet:string};
export interface Phase3FaultHistory extends ReleaseHistory {
  readonly cut:PhysicalStatePrefix;
  readonly reacquired:PhysicalStatePrefix;
  readonly attempted:readonly StoredCommit[];
  readonly packets:readonly SentPacket[];
}
export function phase3FaultScript(f:Fixture,genesis:string,fault:Phase3Cut):Phase3FaultHistory & {readonly cutAt:number} {
  if(f.next||f.current===f.previous)throw Error('phase-3 fault script requires a release change with no begun mechanical work');
  const clean=releaseHistoryScript(f,genesis);
  const cutAt=clean.seed.head.commit+(fault.target==='correction'?2:3);
  const retained=cutAt-(fault.present?0:1);
  const cut=clean.prefixes[retained-1]!;
  const physical=clean.prefixes.slice(0,retained);
  const attempted=clean.prefixes.slice(0,cutAt).map(p=>p.commits.at(-1)!);
  const report=clean.trace.indexOf('reported:'+cutAt+':3');
  if(report<0)throw Error('no prescribed cut in clean script');
  const trace=clean.trace.slice(0,report).filter(mark=>fault.present||mark!=='physical:'+cutAt+':3');
  trace.push('cut','acquire');
  let p=cut,phase:1|3=1;
  const append=(drafts:readonly Fields[],records:readonly Fields[])=>{
    const commit=p.head.commit+1,at=p.head.seq+drafts.length;
    let prev=sha(p.commits.flatMap(c=>c.entries).at(-1)?.text??genesis);
    const entries:StoredEntry[]=drafts.map((draft,i)=>{
      const seq=p.head.seq+i+1;
      const text=canonical({...draft,seq,prev,batch:p.head.seq+1,written});
      prev=sha(text);return {seq,text};
    });
    const rs=records.map((record,n)=>({text:canonical({...record,position:{commit,at,n}})}));
    const c:StoredCommit={commit,entries,records:rs,row:{text:canonical({commit,
      entries:entries.map(e=>[e.seq,sha(e.text)]),records:rs.map(r=>sha(r.text))})}};
    p={genesis,head:{commit,seq:at},commits:[...p.commits,c]};
    physical.push(p);attempted.push(c);
    for(const mark of ['hand-in','physical','reported'])trace.push(mark+':'+commit+':'+phase);
  };
  const first=f.runs[0]!,number=f.runs.filter(r=>r.key===first.key&&r.end==='failed').length+1;
  const oldRun={key:first.key,n:number,generation:1,life:f.life};
  const nextRun={...oldRun,life:f.life+1};
  const durableStart=fault.target==='run-start'&&fault.present;
  append([],[
    {kind:'opening',generation:1,life:f.life+1,release:ids[f.current]},
    ...(durableStart?[{kind:'run ended',run:oldRun,outcome:'interrupted'}]:[]),
  ]);
  trace.push('phase:2','phase:3');phase=3;
  // A missing correction remains owed even though the latest opening
  // already names the new release (§35); a present correction is never repeated.
  if(fault.target==='correction'&&!fault.present)append([{
    kind:'correction',writer:'steward',class:'patent',audience:{none:true},fiction:day,
    payload:{does:'release',release:ids[f.current],concerns:[],speaks_of:day,text:"From this day, a well is found by an hour's search, not a day's."},
  }],[]);
  const plannedStart=JSON.parse(clean.end.commits.at(-1)!.records[0]!.text) as Fields;
  if(plannedStart.kind!=='run started'||typeof plannedStart.deadline!=='string')throw Error('script lacks phase-3 run');
  const {position:_position,...planned}=plannedStart;
  append([],[{...planned,run:nextRun,deadline:new Date(Date.parse(plannedStart.deadline)+fault.downtimeMs+fault.clockStepMs).toISOString()}]);
  const id=rid(nextRun);
  trace.push('request:'+id,'end');
  return {cutAt,acquired:clean.seed,cut,reacquired:cut,attempted,physical,end:p,trace,
    packets:[{id,release:f.current,packet:f.prefix[f.current+':'+first.cutoff]!}]};
}
export function repeatedOpeningScript(f:Fixture,genesis:string,fault:RepeatedOpeningCut):RepeatedOpeningHistory {
  if(fault.openings.length<2)throw Error('repeated opening script requires at least two cuts');
  let elapsed=0;
  for(const scheduled of fault.openings){
    elapsed+=scheduled.downtimeMs+scheduled.clockStepMs;
    if(f.next&&elapsed>=90000)throw Error('repeated opening script requires begun search before its deadline');
  }
  const history=releaseHistoryScript(f,genesis,fault).repeatedHistory;
  if(history===undefined)throw Error('missing repeated opening script');
  return history;
}
export function checkRepeatedOpeningHistory(actual:RepeatedOpeningHistory,f:Fixture,genesis:string,fault:RepeatedOpeningCut):void {
  const want=repeatedOpeningScript(f,genesis,fault),schema=new SchemaInvariant();
  eq(actual.cuts.length,want.cuts.length,'P8-I2','repeated opening cut census differs');
  for(const [i,point] of actual.cuts.entries()){
    const expected=want.cuts[i]!;
    eq(point.cutAt,expected.cutAt,'P8-I2','repeated opening attempted cut differs at '+i);
    eq(point.cut,expected.cut,'P8-I1','repeated opening cut durable prefix differs at '+i);
    eq(point.reacquired,expected.reacquired,'P7-I1','repeated opening reacquisition differs at '+i);
    raw(point.cut,expected.cut,schema);
    raw(point.reacquired,expected.reacquired,schema);
  }
  checkCommonFaultHistory(actual,want,'repeated opening',schema);
}
export function openingFaultScript(f:Fixture,genesis:string,fault:OpeningCut):Phase3FaultHistory & {readonly cutAt:number} {
  if(f.next&&fault.downtimeMs+fault.clockStepMs>=90000)throw Error('opening cut script needs its begun search still before its deadline');
  const scripted=releaseHistoryScript(f,genesis,fault).faultHistory;
  if(scripted===undefined)throw Error('missing opening fault script');
  return scripted;
}
export function phase2FaultScript(f:Fixture,genesis:string,fault:Phase2Cut):Phase3FaultHistory & {readonly cutAt:number} {
  if(!f.next||f.current===f.previous||f.grants.length!==0||fault.downtimeMs+fault.clockStepMs>=90000)
    throw Error('phase-2 script requires begun search before its deadline under changed bundle');
  const scripted=releaseHistoryScript(f,genesis,fault).faultHistory;
  if(scripted===undefined)throw Error('missing phase-2 fault script');
  return scripted;
}
export function checkPhase2FaultHistory(actual:Phase3FaultHistory,f:Fixture,genesis:string,fault:Phase2Cut):void {
  checkFaultHistory(actual,phase2FaultScript(f,genesis,fault),'phase-2');
}
export function checkOpeningFaultHistory(actual:Phase3FaultHistory,f:Fixture,genesis:string,fault:OpeningCut):void {
  checkFaultHistory(actual,openingFaultScript(f,genesis,fault),'opening');
}
export function checkPhase3FaultHistory(actual:Phase3FaultHistory,f:Fixture,genesis:string,fault:Phase3Cut):void {
  checkFaultHistory(actual,phase3FaultScript(f,genesis,fault),'phase-3');
}
function checkFaultHistory(actual:Phase3FaultHistory,want:Phase3FaultHistory,label:string):void {
  const schema=new SchemaInvariant();
  eq(actual.acquired,want.acquired,'P7-I1',label+' acquisition differs');
  eq(actual.cut,want.cut,'P8-I1',label+' cut durable prefix differs');
  eq(actual.reacquired,want.reacquired,'P7-I1',label+' reacquisition differs from cut');
  raw(actual.cut,want.cut,schema);
  raw(actual.reacquired,want.reacquired,schema);
  checkCommonFaultHistory(actual,want,label,schema);
}
type CommonFaultHistory=Omit<Phase3FaultHistory,'cut'|'reacquired'>;
function checkCommonFaultHistory(actual:CommonFaultHistory,want:CommonFaultHistory,label:string,schema:SchemaInvariant):void {
  eq(actual.acquired,want.acquired,'P7-I1',label+' acquisition differs');
  eq(actual.attempted,want.attempted,'P8-I2',label+' attempted commit census differs');
  eq(actual.trace,want.trace,'P8-I2',label+' physical/report/request boundary census differs');
  eq(actual.packets,want.packets,'P8-I1',label+' request publication differs');
  eq(actual.physical.length,want.physical.length,'P8-I1',label+' physical write census differs');
  for(const [i,p] of actual.physical.entries()){
    eq(p,want.physical[i],'P7-I1',label+' physical prefix differs at '+(i+1));
    raw(p,want.physical[i]!,schema);
  }
  eq(actual.end,want.end,'P8-I1',label+' final history differs');
  raw(actual.end,want.end,schema);
}

// M1.24oze: one known failed phase-2 write, within one openEngine call.
// A known failure has the same absent durable prefix as the corresponding
// unknown-outcome cut, but requires an in-process restart, never a kill.
// A head/packet read alone is not an acquisition. Observe the whole
// successor check's actual genesis, head, complete range and tail returns,
// separately from the audit's own backing-store reads and pre-hand-in.
export type KnownAcquisitionRead =
  | {readonly kind:'genesis';readonly value:string}
  | {readonly kind:'head';readonly value:Head}
  | {readonly kind:'commits';readonly from:number;readonly to:number;readonly value:readonly StoredCommit[]}
  | {readonly kind:'tails';readonly value:readonly TailReport[]};
export interface KnownFailureHistory extends Phase3FaultHistory {
  readonly acquisition:readonly KnownAcquisitionRead[];
  readonly preOpening:PhysicalStatePrefix;
  readonly invocations:number;
  readonly kills:number;
  readonly failedReports:number;
}
export function knownFailureScript(f:Fixture,genesis:string,target:Phase2Cut['target']):Phase3FaultHistory & {readonly cutAt:number} {
  return phase2FaultScript(f,genesis,{target,present:false,downtimeMs:0,clockStepMs:0});
}
export function checkKnownFailureHistory(actual:KnownFailureHistory,f:Fixture,genesis:string,target:Phase2Cut['target']):void {
  eq(actual.invocations,1,'P8-I2','known failure must reopen inside one invocation');
  eq(actual.kills,0,'P8-I2','known failure must not kill');
  eq(actual.failedReports,1,'P8-I2','known failure report census');
  const want=knownFailureScript(f,genesis,target);
  checkFaultHistory(actual,want,'known failure');
  const expected:readonly KnownAcquisitionRead[]=[
    {kind:'genesis',value:want.cut.genesis},
    {kind:'head',value:want.cut.head},
    {kind:'commits',from:1,to:want.cut.head.commit,value:want.cut.commits},
    {kind:'tails',value:[]},
  ];
  eq(actual.acquisition,expected,'P8-I2','known failure whole acquisition reads differ');
  eq(actual.preOpening,want.cut,'P7-I1','known failure pre-opening prefix differs');
  raw(actual.preOpening,want.cut,new SchemaInvariant());
}

// The notice payload and position are scripted from the seed, not obtained
// from the observed ledger. At opening the out-of-band send is administrative:
// it must see the opening reported and precede the phase-3 release correction.
export interface OpeningNoticeObservation {
  readonly raised:unknown;
  readonly physical:PhysicalStatePrefix;
  readonly before:readonly string[];
  readonly now:number;
}
export function checkOpeningNoticeSends(actual:readonly OpeningNoticeObservation[],f:Fixture,genesis:string,fault?:OpeningCut):void {
  const clean=releaseHistoryScript(f,genesis);
  const script=fault===undefined?undefined:openingFaultScript(f,genesis,fault);
  const seed=clean.seed,opening=script===undefined?clean.prefixes[seed.head.commit]!:
    script.physical[script.cut.head.commit]!;
  const notices=(fault?.tailReport===undefined?seed:opening).commits.flatMap(c=>c.records.map(r=>JSON.parse(r.text) as Fields))
    .filter(r=>r.kind==='notice raised');
  if(f.next||notices.length!==1)throw Error('opening notice fixture requires one outstanding notice and no begun step');
  eq(actual.length,1,'P8-I1','opening notice send census');
  const sent=actual[0]!,n=notices[0]!;
  eq(sent.raised,{notice:n.notice,position:n.position},'P8-I1','opening notice payload');
  eq(sent.physical,opening,'P8-I1','opening notice durable prefix');
  const trace=script?.trace??clean.trace;
  const report=trace.lastIndexOf('reported:'+opening.head.commit+':1');
  const phase3=trace.indexOf('phase:3',report);
  if(report<0||phase3<0)throw Error('opening notice script lacks boundaries');
  // The phase callback is diagnostic, not a publication barrier. The
  // administrative send may occur synchronously as phase 2 is set up,
  // immediately before or after that marker. Require the exact prefix
  // through the reported opening and no phase-3 work before the send.
  const before=sent.before.at(-1)==='phase:2'?trace.slice(0,phase3):trace.slice(0,report+1);
  eq(sent.before,before,'P8-I1','opening notice send boundary');
  const elapsed=f.runs.filter(r=>r.end==='failed'&&r.why==='timed out').length*300000;
  eq(sent.now,start+elapsed+(fault===undefined?0:fault.downtimeMs+fault.clockStepMs),'P8-I1','opening notice send time');
  raw(sent.physical,opening,new SchemaInvariant());
}

// M1.24ozi: observe the release at each synthetic stage's actual store
// hand-in, including an unreported or lost write and repeated commit number.
// The expected census comes only from the independent attempted-write plan.
export interface StageWrite {
  readonly commit:number;
  readonly stage:'finding'|'end';
  readonly release:string;
}
export function checkStageWriteReleases(actual:readonly StageWrite[],f:Fixture,attempted:readonly StoredCommit[]):void {
  const want:StageWrite[]=[];
  // The independent attempted history names the release of every
  // opening, not just the fixture's first release. A lost opening
  // has no later stage until another opening; a stage's own lost
  // write is still an attempt in the life that handed it in.
  let active:string|undefined;
  if(f.next)for(const c of attempted){
    for(const r of c.records){
      const v=JSON.parse(r.text) as Fields;
      if(v.kind==='opening'){
        active=Object.keys(ids).find(name=>ids[name]===v.release);
        if(active===undefined)throw Error('stage script names an unknown opening release');
      }
    }
    for(const e of c.entries){
      const v=JSON.parse(e.text);
      const stage=v.kind==='shown'&&v.payload.text==='The well is found.'?'finding':
        v.kind==='shown'&&v.payload.text==='finished: the stand-in next'?'end':undefined;
      if(stage!==undefined){
        if(active===undefined)throw Error('stage script lacks its opening release');
        want.push({commit:c.commit,stage,release:active});
      }
    }
  }
  eq(actual,want,'P8-I2','attempted mechanical stage releases differ');
}

// M1.24ozh: a begun search's dependent run starts under the old release,
 // but no finding arrives before the wait deadline. The next's synthetic
 // end stays on that release; the next opening may adopt the new release,
 // restart the now-independent finding and rebuild its packet. Part 8
 // §§5,7–9,45, Part 11 §7. The input clocks are independent of the store.
export interface DeadlineReleaseSchedule {
  readonly first:number;
  readonly second:number;
  // Prescribed tail report first delivered at opening, after the wait.
  readonly tailReport?:TailReport;
  // A fresh synthetic step is left begun after the second life has
  // adopted the new release; a third opening must finish it there.
  readonly third?:number;
}
type DeadlineWrite={readonly commit:number;readonly at:number;readonly phase:1|2|3};
// Whole read-port acquisition before the opening hand-in, independently
// prescribed by the prefix that survived the preceding life. A backing
// snapshot (or a packet read) alone cannot establish this observation.
export interface DeadlineAcquisition {
  readonly opening:number;
  readonly reads:readonly KnownAcquisitionRead[];
  readonly before:PhysicalStatePrefix;
}
function deadlineAcquisition(p:PhysicalStatePrefix,tails:readonly TailReport[]=[]):DeadlineAcquisition {
  return {opening:p.head.commit+1,before:p,reads:[
    {kind:'genesis',value:p.genesis},
    {kind:'head',value:p.head},
    {kind:'commits',from:1,to:p.head.commit,value:p.commits},
    {kind:'tails',value:tails},
  ]};
}
function checkDeadlineAcquisitions(actual:readonly DeadlineAcquisition[],want:readonly DeadlineAcquisition[],schema:SchemaInvariant):void {
  eq(actual,want,'P8-I2','deadline whole acquisition census differs');
  for(const [i,a] of actual.entries())raw(a.before,want[i]!.before,schema);
}
export interface DeadlineReleaseHistory extends CommonFaultHistory {
  readonly acquisitions:readonly DeadlineAcquisition[];
  readonly firstEnd:PhysicalStatePrefix;
  readonly reacquired:PhysicalStatePrefix;
  readonly timing:readonly DeadlineWrite[];
  readonly stageRelease:readonly {readonly commit:number;readonly release:string}[];
  readonly early:readonly {readonly at:number;readonly physical:PhysicalStatePrefix}[];
  readonly stageWrites:readonly StageWrite[];
}
// Part 8 §§5, 8, 9 and 30: the owed start is eligible at phase 1's
// end. A deadline already due earlier wins; a tie goes to the owed
// occasion. Settle at the actual opening clock if already due.
function deadlineOpeningOrder(at:number,deadline:number):{retryInPhase2:boolean;settleAt:number;probeEarly:boolean}{
  return {retryInPhase2:at<=deadline,settleAt:Math.max(at,deadline),probeEarly:at<deadline};
}
export function deadlineReleaseScript(f:Fixture,genesis:string,schedule:DeadlineReleaseSchedule):DeadlineReleaseHistory {
  const old=f.runs.at(-1),failures=f.runs.slice(0,-1);
  if(!f.next||f.current===f.previous||old?.end!=='running'||old.number!==failures.length+1||
    failures.some(r=>r.end!=='failed'||r.key!==old.key||r.cutoff!==old.cutoff)||
    !Number.isSafeInteger(schedule.first)||schedule.first<0||
    !Number.isSafeInteger(schedule.second)||schedule.second<0||
    (schedule.third!==undefined&&(!Number.isSafeInteger(schedule.third)||schedule.third<0||f.notices.length>0)))
    throw Error('deadline release script requires a begun search, one running dependency and prescribed clocks');
  if(schedule.tailReport!==undefined&&(f.notices.length!==0||schedule.third!==undefined||schedule.first>=90000))
    throw Error('tail notice fixture needs a pre-deadline opening and no prior notice');
  const hasNotice=f.notices.length>0||schedule.tailReport!==undefined;
  const clean=releaseHistoryScript(f,genesis);
  const base=start+failures.filter(r=>r.why==='timed out').length*300000;
  const grant=f.grants.find(g=>g.id===old.grant&&g.number===old.number&&g.key===old.key);
  if((old.grant!==null)!==(grant!==undefined)||f.grants.length!==(grant===undefined?0:1))
    throw Error('deadline release script grant history');
  const grantRecord=grant===undefined?undefined:clean.seed.commits.flatMap(c=>c.records.map(r=>JSON.parse(r.text) as Fields))
    .find(r=>r.kind==='release granted'&&r.token==='steward-release-'+grant.id);
  if(grant!==undefined&&grantRecord===undefined)throw Error('deadline release script lacks independently seeded grant');
  let p=clean.seed,now=base+schedule.first,phase:1|2|3=1;
  const acquired=p,physical=clean.prefixes.slice(0,p.head.commit),attempted=physical.map(s=>s.commits.at(-1)!);
  const trace=['acquire'],packets:SentPacket[]=[],timing:DeadlineWrite[]=[],stageRelease:DeadlineReleaseHistory['stageRelease'][number][]=[];
  const early:DeadlineReleaseHistory['early'][number][]=[];
  const append=(drafts:readonly Fields[],records:readonly Fields[])=>{
    const commit=p.head.commit+1,at=p.head.seq+drafts.length;
    let prev=sha(p.commits.flatMap(c=>c.entries).at(-1)?.text??genesis);
    const entries:StoredEntry[]=drafts.map((d,i)=>{
      const seq=p.head.seq+i+1,text=canonical({...d,seq,prev,batch:p.head.seq+1,written});
      prev=sha(text);return {seq,text};
    });
    const rs=records.map((r,n)=>({text:canonical({...r,position:{commit,at,n}})}));
    const c:StoredCommit={commit,entries,records:rs,row:{text:canonical({commit,
      entries:entries.map(e=>[e.seq,sha(e.text)]),records:rs.map(r=>sha(r.text))})}};
    p={genesis,head:{commit,seq:at},commits:[...p.commits,c]};
    physical.push(p);attempted.push(c);timing.push({commit,at:now,phase});
    for(const mark of ['hand-in','physical','reported'])trace.push(mark+':'+commit+':'+phase);
  };
  const retry={...identity(old),life:f.life};
  const opening=(life:number,release:string,interrupted:ReturnType<typeof identity>)=>{
    const tail=life===f.life?schedule.tailReport:undefined;
    const cause={commit:p.head.commit+1,at:p.head.seq,n:1};
    append([],[
      {kind:'opening',generation:1,life,release:ids[release],...(tail===undefined?{}:{tails:[{report:tail.identity,bytes:tail.bytes}]})},
      ...(tail===undefined?[]:[{kind:'notice raised',notice:{campaign,generation:1,kind:'tail-dropped',cause,bytes:tail.bytes,report:tail.identity}}]),
      {kind:'run ended',run:interrupted,outcome:'interrupted'},
    ]);
  };
  const beginPhase=(n:2|3)=>{phase=n;trace.push('phase:'+n);};
  const run=(r:ReturnType<typeof identity>,release:string)=>{
    append([],[{kind:'run started',run:r,occasion_kind:kind(old.key),as_of:old.cutoff,
      deadline:new Date(now+300000).toISOString(),...(grantRecord===undefined?{}:{grant:grantRecord.position})}]);
    const id=rid(r);trace.push('request:'+id);
    packets.push({id,release,packet:f.prefix[release+':'+old.cutoff]!});
  };
  opening(f.life,f.previous,identity(old));beginPhase(2);
  const order=deadlineOpeningOrder(now,base+90000);
  if(order.retryInPhase2)run(retry,f.previous);
  if(order.probeEarly){
    early.push({at:now,physical:p});
    // The outstanding notice's resend is an administrative wake-up, not
    // the wait deadline. Probe its due time separately when strictly earlier.
    if(hasNotice&&now+60000<base+89999)early.push({at:now+60000,physical:p});
    if(now<base+89999)early.push({at:base+89999,physical:p});
  }
  now=order.settleAt;
  const step=f.bookThrough+2;
  append([],[{kind:'wait settled',token:search,settled:'waiting'},
    {kind:'receipt',token:search,generation:1,as_of:step,answer:'waiting',batches:[step],refers:[step]}]);
  append([shown('finished: the stand-in next')],[]);
  stageRelease.push({commit:p.head.commit,release:f.previous});
  beginPhase(3);
  if(!order.retryInPhase2)run(retry,f.previous);
  trace.push('end');
  const firstEnd=p,reacquired=p;
  now=base+schedule.second;phase=1;trace.push('acquire');
  opening(f.life+1,f.current,retry);beginPhase(2);beginPhase(3);
  append([{kind:'correction',writer:'steward',class:'patent',audience:{none:true},fiction:day,
    payload:{does:'release',release:ids[f.current],concerns:[],speaks_of:day,
      text:"From this day, a well is found by an hour's search, not a day's."}}],[]);
  const successor={...retry,life:f.life+1};
  run(successor,f.current);
  if(schedule.third!==undefined)append([shown('begun: the stand-in next')],[]);
  trace.push('end');
  const acquisitions=[deadlineAcquisition(acquired,schedule.tailReport===undefined?[]:[schedule.tailReport]),deadlineAcquisition(reacquired)];
  if(schedule.third!==undefined){
    // This is new mechanical work, begun after the correction; the
    // earlier wait has settled and does not hold back its retry.
    acquisitions.push(deadlineAcquisition(p));
    now=base+schedule.third;phase=1;trace.push('acquire');
    const fresh={...successor,life:f.life+2};
    opening(fresh.life,f.current,successor);beginPhase(2);
    append([shown('finished: the stand-in next')],[]);
    stageRelease.push({commit:p.head.commit,release:f.current});
    beginPhase(3);run(fresh,f.current);trace.push('end');
  }
  const stageWrites:StageWrite[]=stageRelease.map(s=>({...s,stage:'end'}));
  return {acquired,physical,attempted,trace,packets,end:p,firstEnd,reacquired,timing,stageRelease,early,stageWrites,acquisitions};
}
export function checkDeadlineReleaseHistory(actual:DeadlineReleaseHistory,f:Fixture,genesis:string,schedule:DeadlineReleaseSchedule):void{
  const want=deadlineReleaseScript(f,genesis,schedule),schema=new SchemaInvariant();
  checkCommonFaultHistory(actual,want,'deadline release',schema);
  eq(actual.firstEnd,want.firstEnd,'P8-I2','deadline release first life end differs');
  eq(actual.reacquired,want.reacquired,'P7-I1','deadline release successor acquisition differs');
  checkDeadlineAcquisitions(actual.acquisitions,want.acquisitions,schema);
  eq(actual.timing,want.timing,'P8-I6','deadline release actual hand-in times differ');
  eq(actual.stageRelease,want.stageRelease,'P8-I2','deadline release stages used wrong release');
  checkStageWriteReleases(actual.stageWrites,f,want.attempted);
  eq(actual.early,want.early,'P8-I6','deadline release pre-deadline prefixes differ');
  raw(actual.firstEnd,want.firstEnd,schema);
  raw(actual.reacquired,want.reacquired,schema);
  for(const [i,p] of actual.early.entries())raw(p.physical,want.early[i]!.physical,schema);
}


// M1.24ozi: the authorised dependency's outstanding notice is actually
// delivered, including the earlier timed resend. Its identity and allowed
// durable prefixes are independently scripted, not read from the live ledger.
// The initial administrative send may occur as phase 2 is set up, before
// its dependency is eligible, or after the dependency has started; neither
// possibility permits an end, release correction or unreported write.
export function checkDeadlineNoticeSends(actual:readonly OpeningNoticeObservation[],f:Fixture,genesis:string,schedule:DeadlineReleaseSchedule):void{
  const plan=deadlineReleaseScript(f,genesis,schedule),schema=new SchemaInvariant();
  const seedRecords=plan.acquired.commits.flatMap(c=>c.records.map(r=>JSON.parse(r.text) as Fields));
  const firstOpening=plan.attempted[plan.acquired.head.commit]!;
  const openingRecords=firstOpening.records.map(r=>JSON.parse(r.text) as Fields);
  const notices=[...seedRecords,...openingRecords].filter(r=>r.kind==='notice raised');
  const reverse=schedule.tailReport!==undefined;
  if(notices.length!==f.notices.length+Number(reverse)||notices.length>1)throw Error('deadline notice fixture needs zero or one outstanding notice');
  if(notices.length===0){eq(actual,[],'P8-I1','deadline notice send census');return;}
  const n=notices[0]!,base=start+f.runs.filter(r=>r.end==='failed'&&r.why==='timed out').length*300000;
  const first=plan.acquired.head.commit+1,firstWork=first+1,successor=plan.firstEnd.head.commit+1;
  // The initial administrative send may occur as phase 2 is set up,
  // before the dependency is eligible, or after the first eligible
  // dependency item: an owed start at/before the deadline, a wait
  // settlement if already overdue. Never after the mechanical end.
  const expected=[
    {at:base+schedule.first,commits:[first,firstWork]},
    ...(schedule.first+60000<=90000?[{at:base+schedule.first+60000,
      commits:[firstWork+(reverse&&schedule.first+60000===90000?1:0)]}]:[]),
    {at:base+schedule.second,commits:[successor]},
  ];
  // Part 8 §8: equally due timers are ordered by their durable positions.
  // Earlier exhaustion notices resend before settlement; a later tail
  // notice resends after the durable, reported settlement at the tie.
  if(schedule.first+60000===90000){
    const records=[...seedRecords,...openingRecords];
    const noticeAt=records.indexOf(n),waitAt=records.findIndex(r=>r.kind==='wait opened'&&r.token===search);
    if(noticeAt<0||waitAt<0||(reverse?waitAt>=noticeAt:noticeAt>=waitAt))throw Error('deadline tie fixture has wrong raising order');
  }
  eq(actual.length,expected.length,'P8-I1','deadline notice send census');
  for(const [i,send] of actual.entries()){
    const e=expected[i]!;
    eq(send.raised,{notice:n.notice,position:n.position},'P8-I1','deadline notice identity');
    eq(send.now,e.at,'P8-I1','deadline notice send time');
    eq(e.commits.includes(send.physical.head.commit),true,'P8-I1','deadline notice send durable boundary');
    const p=plan.physical[send.physical.head.commit-1]!;
    eq(send.physical,p,'P8-I1','deadline notice physical prefix');
    eq(send.before,plan.trace.slice(0,send.before.length),'P8-I1','deadline notice trace prefix');
    const lastReport=send.before.findLast(t=>t.startsWith('reported:'));
    eq(lastReport?.split(':')[1],String(p.head.commit),'P8-I1','deadline notice prior report');
    eq(send.before.filter(t=>t.startsWith('hand-in:')).length,send.before.filter(t=>t.startsWith('reported:')).length,
      'P8-I1','deadline notice during unreported write');
    raw(send.physical,p,schema);
  }
}


// M1.24ozi: the deadline settles the search while its dependent run
// survives. Cut the synthetic end at the store port. A lost end still
// holds the old release even if the wait is already settled; its
// successor finishes on the old release, starts independent work in
// phase 3, then another opening can adopt the new release. A present
// end frees the very next opening. No observation selects the cut.
export interface DeadlineEndCutSchedule {
  readonly first:number;
  readonly recovery:number;
  readonly third:number;
  readonly present:boolean;
  readonly target?:'end'|'settlement';
}
export interface DeadlineEndCutHistory extends CommonFaultHistory {
  readonly acquisitions:readonly DeadlineAcquisition[];
  readonly cut:PhysicalStatePrefix;
  readonly reacquired:PhysicalStatePrefix;
  readonly intermediate?:PhysicalStatePrefix;
  readonly timing:readonly DeadlineWrite[];
  readonly stageWrites:readonly StageWrite[];
  readonly stageRelease:DeadlineReleaseHistory['stageRelease'];
  readonly early:DeadlineReleaseHistory['early'];
}
export function deadlineEndCutScript(f:Fixture,genesis:string,s:DeadlineEndCutSchedule):DeadlineEndCutHistory & {readonly cutAt:number}{
  if(f.runs.length===0||
    !Number.isSafeInteger(s.recovery)||s.recovery<0||!Number.isSafeInteger(s.third)||s.third<0)
    throw Error('end cut fixture needs a dependency and prescribed clocks');
  const settlementCut=s.target==='settlement';
  if(s.first>=90000)throw Error('deadline cut fixture requires the first opening before the deadline');
  const clean=deadlineReleaseScript(f,genesis,{first:s.first,second:s.recovery});
  const cutAt=clean.firstEnd.head.commit-(settlementCut?1:0);
  const retained=cutAt-(s.present?0:1);
  const physical=clean.physical.slice(0,retained),attempted=clean.attempted.slice(0,cutAt);
  let p=physical.at(-1)!;
  const cut=p,reacquired=p;
  const report=clean.trace.indexOf('reported:'+cutAt+':2');
  if(report<0)throw Error('deadline end cut not in script');
  const trace=clean.trace.slice(0,report);
  if(!s.present)trace.pop();
  trace.push('cut','acquire');
  const packets=clean.packets.slice(0,1),timing=clean.timing.filter(t=>t.commit<=cutAt);
  const stageWrites:StageWrite[]=settlementCut?[]:[{commit:cutAt,stage:'end',release:f.previous}];
  const stageRelease:DeadlineReleaseHistory['stageRelease'][number][]=[];
  const early=[...clean.early];
  const base=start+f.runs.filter(r=>r.end==='failed'&&r.why==='timed out').length*300000;
  let now=base+s.recovery,phase:1|2|3=1;
  const append=(drafts:readonly Fields[],records:readonly Fields[])=>{
    const commit=p.head.commit+1,at=p.head.seq+drafts.length;
    let prev=sha(p.commits.flatMap(c=>c.entries).at(-1)?.text??genesis);
    const entries:StoredEntry[]=drafts.map((d,i)=>{
      const seq=p.head.seq+i+1,text=canonical({...d,seq,prev,batch:p.head.seq+1,written});
      prev=sha(text);return {seq,text};
    });
    const rs=records.map((r,n)=>({text:canonical({...r,position:{commit,at,n}})}));
    const c:StoredCommit={commit,entries,records:rs,row:{text:canonical({commit,
      entries:entries.map(e=>[e.seq,sha(e.text)]),records:rs.map(r=>sha(r.text))})}};
    p={genesis,head:{commit,seq:at},commits:[...p.commits,c]};
    physical.push(p);attempted.push(c);timing.push({commit,at:now,phase});
    for(const mark of ['hand-in','physical','reported'])trace.push(mark+':'+commit+':'+phase);
  };
  const old=f.runs.at(-1)!,retry={...identity(old),life:f.life};
  // The clean script has already checked the full history and grant.
  // The durable grant's position is the same across interrupted lives.
  const grant=f.grants.find(g=>g.id===old.grant&&g.number===old.number&&g.key===old.key);
  const grantRecord=grant===undefined?undefined:clean.acquired.commits.flatMap(c=>c.records.map(r=>JSON.parse(r.text) as Fields))
    .find(r=>r.kind==='release granted'&&r.token==='steward-release-'+grant.id);
  if(grant!==undefined&&grantRecord===undefined)throw Error('deadline cut lacks independently seeded grant');
  const opening=(life:number,release:string,interrupted:ReturnType<typeof identity>)=>append([],[
    {kind:'opening',generation:1,life,release:ids[release]},
    {kind:'run ended',run:interrupted,outcome:'interrupted'},
  ]);
  const beginPhase=(n:2|3)=>{phase=n;trace.push('phase:'+n);};
  const run=(r:ReturnType<typeof identity>,release:string)=>{
    append([],[{kind:'run started',run:r,occasion_kind:kind(old.key),as_of:old.cutoff,
      deadline:new Date(now+300000).toISOString(),...(grantRecord===undefined?{}:{grant:grantRecord.position})}]);
    const id=rid(r);trace.push('request:'+id);
    packets.push({id,release,packet:f.prefix[release+':'+old.cutoff]!});
  };
  let next={...retry,life:f.life+1},intermediate:PhysicalStatePrefix|undefined;
  const unfinished=settlementCut||!s.present;
  opening(next.life,unfinished?f.previous:f.current,retry);
  beginPhase(2);
  if(unfinished){
    // M1.24ozj: if the settlement itself was lost, the wait is still
    // open. Before or exactly at its deadline the owed retry precedes
    // settlement. Past the deadline, the earlier-eligible wait timer
    // removes that dependency: the retry becomes independent phase-3
    // work. A present settlement owes only the end, even after a
    // backward clock step.
    const stillWaiting=settlementCut&&!s.present;
    const order=deadlineOpeningOrder(now,base+90000);
    const retryInPhase2=stillWaiting&&order.retryInPhase2;
    if(stillWaiting){
      if(retryInPhase2)run(next,f.previous);
      if(order.probeEarly){
        early.push({at:now,physical:p});
        if(f.notices.length>0&&now+60000<base+89999)early.push({at:now+60000,physical:p});
        if(now<base+89999)early.push({at:base+89999,physical:p});
      }
      now=order.settleAt;
      const step=f.bookThrough+2;
      append([],[{kind:'wait settled',token:search,settled:'waiting'},
        {kind:'receipt',token:search,generation:1,as_of:step,answer:'waiting',batches:[step],refers:[step]}]);
    }
    append([shown('finished: the stand-in next')],[]);
    stageWrites.push({commit:p.head.commit,stage:'end',release:f.previous});
    stageRelease.push({commit:p.head.commit,release:f.previous});
    beginPhase(3);
    if(!retryInPhase2)run(next,f.previous);
    trace.push('end');
    intermediate=p;
    now=base+s.third;phase=1;trace.push('acquire');
    const prior=next;next={...next,life:next.life+1};
    opening(next.life,f.current,prior);beginPhase(2);
  }
  beginPhase(3);
  append([{kind:'correction',writer:'steward',class:'patent',audience:{none:true},fiction:day,
    payload:{does:'release',release:ids[f.current],concerns:[],speaks_of:day,
      text:"From this day, a well is found by an hour's search, not a day's."}}],[]);
  run(next,f.current);trace.push('end');
  return {cutAt,acquired:clean.acquired,cut,reacquired,physical,attempted,trace,packets,end:p,
    timing,stageWrites,stageRelease,early,
    acquisitions:[clean.acquired,reacquired,...(intermediate===undefined?[]:[intermediate])].map(p=>deadlineAcquisition(p)),
    ...(intermediate===undefined?{}:{intermediate})};
}
export function checkDeadlineEndCutHistory(actual:DeadlineEndCutHistory,f:Fixture,genesis:string,s:DeadlineEndCutSchedule):void{
  const want=deadlineEndCutScript(f,genesis,s),schema=new SchemaInvariant();
  eq(actual.cut,want.cut,'P8-I1','deadline end cut durable prefix differs');
  eq(actual.reacquired,want.reacquired,'P7-I1','deadline end cut reacquisition differs');
  eq(actual.intermediate,want.intermediate,'P8-I2','deadline end cut intermediate life differs');
  checkDeadlineAcquisitions(actual.acquisitions,want.acquisitions,schema);
  checkCommonFaultHistory(actual,want,'deadline end cut',schema);
  eq(actual.timing,want.timing,'P8-I6','deadline end cut actual hand-in times differ');
  checkStageWriteReleases(actual.stageWrites,f,want.attempted);
  eq(actual.stageRelease,want.stageRelease,'P8-I2','deadline end cut reported stage releases differ');
  eq(actual.early,want.early,'P8-I6','deadline end cut pre-deadline prefixes differ');
  raw(actual.cut,want.cut,schema);raw(actual.reacquired,want.reacquired,schema);
  if(actual.intermediate!==undefined)raw(actual.intermediate,want.intermediate!,schema);
  for(const [i,e] of actual.early.entries())raw(e.physical,want.early[i]!.physical,schema);
}

// M1.24ozk: a cut never acknowledges the outstanding notice. The
// first life, its recovery, and (if mechanical work remained begun)
// its successor each send it at opening. A before-deadline life also
// sends on the notice timer, including the equal-deadline position
// tie when the notice's seed position is earlier than the wait's.
// Check exact physical prefixes and reported boundaries even when a
// lost cut's commit number is reused in the following life.
export function checkDeadlineEndCutNoticeSends(actual:readonly OpeningNoticeObservation[],f:Fixture,genesis:string,s:DeadlineEndCutSchedule):void{
  const want=deadlineEndCutScript(f,genesis,s),schema=new SchemaInvariant();
  const seedRecords=want.acquired.commits.flatMap(c=>c.records.map(r=>JSON.parse(r.text) as Fields));
  const notices=seedRecords.filter(r=>r.kind==='notice raised');
  if(notices.length!==f.notices.length||notices.length>1)throw Error('deadline cut notice fixture needs zero or one outstanding notice');
  if(notices.length===0){eq(actual,[],'P8-I1','deadline cut notice send census');return;}
  const n=notices[0]!,base=start+f.runs.filter(r=>r.end==='failed'&&r.why==='timed out').length*300000;
  const waitAt=seedRecords.findIndex(r=>r.kind==='wait opened'&&r.token===search);
  if(waitAt<=seedRecords.indexOf(n))throw Error('deadline cut notice fixture requires notice before wait');
  const first=want.acquired.head.commit+1,recovery=want.reacquired.head.commit+1;
  const stillWaiting=s.target==='settlement'&&!s.present;
  const expected=[
    {at:base+s.first,commits:[first,first+1]},
    ...(s.first+60000<=90000?[{at:base+s.first+60000,commits:[first+1]}]:[]),
    {at:base+s.recovery,commits:stillWaiting?[recovery,recovery+1]:[recovery]},
    ...(stillWaiting&&s.recovery+60000<=90000?[{at:base+s.recovery+60000,commits:[recovery+1]}]:[]),
    ...(want.intermediate===undefined?[]:[{at:base+s.third,commits:[want.intermediate.head.commit+1]}]),
  ];
  eq(actual.length,expected.length,'P8-I1','deadline cut notice send census');
  for(const [i,send] of actual.entries()){
    const e=expected[i]!;
    eq(send.raised,{notice:n.notice,position:n.position},'P8-I1','deadline cut notice identity');
    eq(send.now,e.at,'P8-I1','deadline cut notice send time');
    eq(e.commits.includes(send.physical.head.commit),true,'P8-I1','deadline cut notice durable boundary');
    const p=want.physical[send.physical.head.commit-1]!;
    eq(send.physical,p,'P8-I1','deadline cut notice physical prefix');
    eq(send.before,want.trace.slice(0,send.before.length),'P8-I1','deadline cut notice trace prefix');
    // Unreported hand-ins from a killed life are not part of the new
    // life's outstanding work. Do not mistake a reused commit number
    // for the earlier life reporting its attempted write.
    const current=send.before.slice(send.before.lastIndexOf('acquire'));
    const lastReport=current.findLast(t=>t.startsWith('reported:'));
    eq(lastReport?.split(':')[1],String(p.head.commit),'P8-I1','deadline cut notice prior report');
    eq(current.filter(t=>t.startsWith('hand-in:')).length,current.filter(t=>t.startsWith('reported:')).length,
      'P8-I1','deadline cut notice during unreported write');
    raw(send.physical,p,schema);
  }
}


// M1.24ozm: a distinct actual traffic census, through reconnect, timers,
// two acknowledgement tokens, exact replay and another opening.  The
// script starts from the already independent release/occasion history;
// its notice identity, every new row, send and answer are prescribed
// without reading the engine's notice or receipt.
type NoticeTarget={readonly campaign:string;readonly generation:number;readonly cause:{readonly commit:number;readonly at:number;readonly n:number}};
export type NoticeTrafficStep={readonly at:number;readonly kind:'tick'|'reconnect'|'ack-first'|'ack-second'|'replay'|'mismatch'};
export interface NoticeTrafficSchedule {
  readonly first:readonly NoticeTrafficStep[];
  readonly reopen:number;
  readonly second:readonly NoticeTrafficStep[];
}
interface NoticeTrafficBoundary {
  readonly life:1|2;
  readonly index:number;
  readonly at:number;
  readonly prefix:PhysicalStatePrefix;
  readonly before:readonly string[];
  readonly sends:number;
  readonly answer?:unknown;
}
export interface NoticeTrafficHistory extends ReleaseHistory {
  readonly attempted:readonly StoredCommit[];
  readonly boundaries:readonly NoticeTrafficBoundary[];
  readonly noticeSends:readonly OpeningNoticeObservation[];
}
interface ExpectedNotice extends OpeningNoticeObservation {
  readonly opening:boolean;
}
const ackToken=(first:boolean)=>first?'traffic-ack-first-token-0001':'traffic-ack-second-token-0002';
export function noticeTrafficTarget(f:Fixture,genesis:string):NoticeTarget {
  const seed=releaseHistoryScript(f,genesis).seed;
  const ns=seed.commits.flatMap(c=>c.records.map(r=>JSON.parse(r.text) as Fields)).filter(r=>r.kind==='notice raised');
  if(f.next||ns.length!==1)throw Error('notice traffic requires one outstanding notice and no begun next');
  const notice=ns[0]!.notice as NoticeTarget;
  return {campaign:notice.campaign,generation:notice.generation,cause:notice.cause};
}
export function noticeTrafficScript(f:Fixture,genesis:string,s:NoticeTrafficSchedule):Omit<NoticeTrafficHistory,'noticeSends'> & {readonly noticeSends:readonly ExpectedNotice[]} {
  const clean=releaseHistoryScript(f,genesis),target=noticeTrafficTarget(f,genesis);
  const raisedRecord=clean.seed.commits.flatMap(c=>c.records.map(r=>JSON.parse(r.text) as Fields)).find(r=>r.kind==='notice raised')!;
  const raised={position:raisedRecord.position,notice:raisedRecord.notice};
  const base=start+f.runs.filter(r=>r.end==='failed'&&r.why==='timed out').length*300000;
  const prefixes=[...clean.prefixes],trace=clean.trace.slice(0,-1);
  const boundaries:NoticeTrafficBoundary[]=[],noticeSends:ExpectedNotice[]=[];
  let p=clean.end,acknowledged=false,due=base+60000,now=base;
  const replied=new Set<string>();
  const opening=clean.prefixes[clean.seed.head.commit]!;
  const report=trace.indexOf('reported:'+opening.head.commit+':1');
  if(report<0)throw Error('missing opening report in script');
  noticeSends.push({opening:true,raised,physical:opening,before:trace.slice(0,report+1),now});
  const write=(records:readonly Fields[],phase:1|3)=>{
    const commit=p.head.commit+1,at=p.head.seq;
    const rs=records.map((r,n)=>({text:canonical({...r,position:{commit,at,n}})}));
    const c:StoredCommit={commit,entries:[],records:rs,row:{text:canonical({commit,entries:[],records:rs.map(r=>sha(r.text))})}};
    p={genesis,head:{commit,seq:at},commits:[...p.commits,c]};
    prefixes.push(p);
    for(const mark of ['hand-in','physical','reported'])trace.push(mark+':'+commit+':'+phase);
  };
  const send=(isOpening=false)=>{
    noticeSends.push({opening:isOpening,raised,physical:p,before:[...trace],now});
    due=now+60000;
  };
  const reply=(token:string)=>({kind:'reply',body:canonical({token,generation:1,answer:'operational',done:'acknowledged'})});
  const runSteps=(steps:readonly NoticeTrafficStep[],life:1|2)=>{
    for(const [index,step] of steps.entries()){
      now=base+step.at;
      // Each clock change is allowed to settle before the named action.
      // A timer at the instant of a delivery is taken first (§8).
      if(!acknowledged&&now>=due)send();
      let answer:unknown;
      if(step.kind==='reconnect'&&!acknowledged)send();
      if(step.kind==='ack-first'||step.kind==='ack-second'){
        const token=ackToken(step.kind==='ack-first');
        if(replied.has(token))throw Error('schedule used a fresh token twice');
        const request={notice:target},operation='acknowledgement';
        const pos={commit:p.head.commit+1,at:p.head.seq,n:1};
        write([
          {kind:'admission',token,generation:1,operation,request,sender:{party:'steward',campaign},
            digest:sha(canonical({operation,payload:request}))},
          {kind:'notice acknowledged',raised:target.cause,token},
          {kind:'receipt',token,generation:1,as_of:p.head.seq,answer:'operational',records:[pos],reply:{done:'acknowledged'}},
        ],3);
        acknowledged=true;replied.add(token);answer=reply(token);
      }else if(step.kind==='replay'||step.kind==='mismatch'){
        const token=ackToken(true);
        if(!replied.has(token))throw Error('replay before its first reply');
        answer=step.kind==='replay'?reply(token):{kind:'status',status:'token-mismatch'};
      }
      boundaries.push({life,index,at:now,prefix:p,before:[...trace],sends:noticeSends.length,...(answer===undefined?{}:{answer})});
    }
  };
  runSteps(s.first,1);
  trace.push('end','acquire');now=base+s.reopen;
  // This named fixture has precisely one live authorised run.  The
  // script's own last record gives its original grant and cutoff; never
  // ask the engine whether an acknowledgement consumed the grant.
  const old=p.commits.flatMap(c=>c.records.map(r=>JSON.parse(r.text) as Fields)).filter(r=>r.kind==='run started').at(-1)!;
  const prior=old.run as {key:string;n:number;generation:number;life:number};
  write([{kind:'opening',generation:1,life:f.life+1,release:ids[f.current]},
    {kind:'run ended',run:prior,outcome:'interrupted'}],1);
  if(!acknowledged)send(true);
  trace.push('phase:2','phase:3');
  const run={...prior,life:f.life+1};
  write([{kind:'run started',run,occasion_kind:old.occasion_kind,as_of:old.as_of,
    deadline:new Date(now+300000).toISOString(),...(old.grant===undefined?{}:{grant:old.grant})}],3);
  trace.push('request:'+rid(run));
  runSteps(s.second,2);trace.push('end');
  return {acquired:clean.seed,physical:prefixes,attempted:prefixes.map(x=>x.commits.at(-1)!),
    end:p,trace,boundaries,noticeSends};
}
export function checkNoticeTraffic(actual:NoticeTrafficHistory,f:Fixture,genesis:string,s:NoticeTrafficSchedule):void {
  checkNoticeTrafficAgainst(actual,noticeTrafficScript(f,genesis,s));
}
function checkNoticeTrafficAgainst(actual:NoticeTrafficHistory,want:NoticeTrafficHistory & {readonly noticeSends:readonly ExpectedNotice[]}):void {
  const schema=new SchemaInvariant();
  eq(actual.acquired,want.acquired,'P7-I1','notice traffic acquisition');
  eq(actual.attempted,want.attempted,'P8-I1','notice traffic attempted writes');
  eq(actual.physical.length,want.physical.length,'P8-I1','notice traffic physical census');
  for(const [i,p] of actual.physical.entries()){
    eq(p,want.physical[i],'P7-I1','notice traffic physical prefix '+(i+1));
    raw(p,want.physical[i]!,schema);
  }
  eq(actual.trace,want.trace,'P8-I2','notice traffic phase and report census');
  eq(actual.boundaries,want.boundaries,'P8-I4','notice traffic step and answer census');
  eq(actual.end,want.end,'P8-I1','notice traffic end prefix');
  raw(actual.end,want.end,schema);
  eq(actual.noticeSends.length,want.noticeSends.length,'P8-I1','notice traffic send census');
  for(const [i,a] of actual.noticeSends.entries()){
    const w=want.noticeSends[i]!;
    eq(a.raised,w.raised,'P8-I1','notice traffic whole identity '+i);
    eq(a.now,w.now,'P8-I1','notice traffic send clock '+i);
    eq(a.physical,w.physical,'P8-I1','notice traffic send durable prefix '+i);
    // As in checkOpeningNoticeSends, phase 2's diagnostic callback
    // may precede the administrative opening send. No phase 3 may.
    const before=w.opening&&a.before.at(-1)==='phase:2'?[...w.before,'phase:2']:w.before;
    eq(a.before,before,'P8-I1','notice traffic send report boundary '+i);
    raw(a.physical,w.physical,schema);
  }
}


// Actual raising-write cuts: a third completed failure exhausts a
// granted finding, producing a second distinct notice. A lost write
// leaves the same grant and run number owed; a present unreported write
// exhausts it, but cannot publish until a successful opening reports.
export interface NoticeRaiseSchedule {
  readonly cause:'exit'|'timer';
  readonly cut:'clean'|'lost'|'present';
  readonly downtimeMs:number;
  readonly clockStepMs:number;
}
export interface NoticeRaiseHistory extends NoticeTrafficHistory {
  readonly firstEnd:PhysicalStatePrefix;
  readonly reacquired:PhysicalStatePrefix;
  readonly kills:number;
  readonly packets:readonly SentPacket[];
}
export function noticeRaiseScript(f:Fixture,genesis:string,s:NoticeRaiseSchedule):NoticeRaiseHistory & {
  readonly cutAt:number;readonly run:{key:string;n:number;generation:number;life:number};
  readonly firstTarget:NoticeTarget;readonly secondTarget:NoticeTarget;
  readonly noticeSends:readonly ExpectedNotice[];
} {
  const clean=releaseHistoryScript(f,genesis),firstTarget=noticeTrafficTarget(f,genesis);
  const firstRecord=clean.seed.commits.flatMap(c=>c.records.map(r=>JSON.parse(r.text) as Fields)).find(r=>r.kind==='notice raised')!;
  const first={position:firstRecord.position,notice:firstRecord.notice};
  const old=clean.end.commits.at(-1)!.records.map(r=>JSON.parse(r.text) as Fields).find(r=>r.kind==='run started')!;
  const run=old.run as {key:string;n:number;generation:number;life:number};
  if(run.n!==3||old.grant===undefined)throw Error('raising schedule requires a third authorised run');
  const base=start+f.runs.filter(r=>r.end==='failed'&&r.why==='timed out').length*300000;
  const cutAt=clean.end.head.commit+1;
  const cause={commit:cutAt,at:clean.end.head.seq,n:1};
  const secondTarget={campaign,generation:1,cause};
  const second={position:cause,notice:{...secondTarget,kind:'preparer-exhausted',concerns:{key:run.key,n:3}}};
  const prefixes=[...clean.prefixes],attempted=prefixes.map(x=>x.commits.at(-1)!),trace=clean.trace.slice(0,-1);
  const noticeSends:ExpectedNotice[]=[],boundaries:NoticeTrafficBoundary[]=[];
  let p=clean.end,now=base;
  const initialOpening=clean.prefixes[clean.seed.head.commit]!;
  const report=trace.indexOf('reported:'+initialOpening.head.commit+':1');
  noticeSends.push({opening:true,raised:first,physical:initialOpening,before:trace.slice(0,report+1),now});
  const send=(raised:unknown,opening=false)=>noticeSends.push({opening,raised,physical:p,before:[...trace],now});
  const write=(records:readonly Fields[],phase:1|3,cut:'clean'|'lost'|'present'='clean')=>{
    const commit=p.head.commit+1,at=p.head.seq;
    const rs=records.map((r,n)=>({text:canonical({...r,position:{commit,at,n}})}));
    const c:StoredCommit={commit,entries:[],records:rs,row:{text:canonical({commit,entries:[],records:rs.map(r=>sha(r.text))})}};
    attempted.push(c);trace.push('hand-in:'+commit+':'+phase);
    if(cut==='lost')return;
    p={genesis,head:{commit,seq:at},commits:[...p.commits,c]};prefixes.push(p);
    trace.push('physical:'+commit+':'+phase);
    if(cut==='clean')trace.push('reported:'+commit+':'+phase);
  };
  // At the run's deadline the old notice's resend has the earlier
  // ledger position. Both are due at 300000, so the old send precedes
  // even an attempted failure write (Part 8 §8).
  if(s.cause==='timer')for(let t=60000;t<=300000;t+=60000){now=base+t;send(first);}
  else now=base+10000;
  write([{kind:'run ended',run,outcome:'failed',failure:s.cause==='exit'?'preparer died':'timed out'},
    {kind:'notice raised',notice:second.notice}],3,s.cut);
  if(s.cut==='clean'){send(second);trace.push('end');}else trace.push('cut');
  const firstEnd=p;
  now+=s.downtimeMs+s.clockStepMs;
  const reopened=now;
  trace.push('acquire');
  write([{kind:'opening',generation:1,life:f.life+1,release:ids[f.current]},
    ...(s.cut==='lost'?[{kind:'run ended',run,outcome:'interrupted'}]:[])],1);
  send(first,true);if(s.cut!=='lost')send(second,true);
  trace.push('phase:2','phase:3');
  const packets:SentPacket[]=[{id:rid(run),release:f.current,packet:f.prefix[f.current+':'+old.as_of]!}];
  if(s.cut==='lost'){
    const retry={...run,life:f.life+1};
    write([{kind:'run started',run:retry,occasion_kind:old.occasion_kind,as_of:old.as_of,
      deadline:new Date(now+300000).toISOString(),grant:old.grant}],3);
    trace.push('request:'+rid(retry));
    packets.push({id:rid(retry),release:f.current,packet:f.prefix[f.current+':'+old.as_of]!});
  }
  const boundary=(answer?:unknown)=>boundaries.push({life:2,index:boundaries.length,at:now,prefix:p,
    before:[...trace],sends:noticeSends.length,...(answer===undefined?{}:{answer})});
  const acknowledge=(target:NoticeTarget,token:string)=>{
    const request={notice:target},operation='acknowledgement';
    const pos={commit:p.head.commit+1,at:p.head.seq,n:1};
    write([{kind:'admission',token,generation:1,operation,request,sender:{party:'steward',campaign},
      digest:sha(canonical({operation,payload:request}))},
      {kind:'notice acknowledged',raised:target.cause,token},
      {kind:'receipt',token,generation:1,as_of:p.head.seq,answer:'operational',records:[pos],reply:{done:'acknowledged'}}],3);
    boundary({kind:'reply',body:canonical({token,generation:1,answer:'operational',done:'acknowledged'})});
  };
  // At reconnect both notices retain their individual identity. The
  // first acknowledgement cannot suppress the other notice.
  send(first);if(s.cut!=='lost')send(second);boundary();
  now=reopened+1;acknowledge(firstTarget,ackToken(true));
  now=reopened+60000;if(s.cut!=='lost')send(second);boundary();
  if(s.cut!=='lost')send(second);boundary(); // a distinct reconnect
  if(s.cut!=='lost')acknowledge(secondTarget,ackToken(false));
  now=reopened+120000;boundary(); // neither may resend
  boundary(); // a final reconnect also sends nothing
  trace.push('end');
  return {acquired:clean.seed,firstEnd,reacquired:firstEnd,physical:prefixes,attempted,end:p,trace,
    boundaries,noticeSends,kills:s.cut==='clean'?0:1,packets,cutAt,run,firstTarget,secondTarget};
}
export function checkNoticeRaise(actual:NoticeRaiseHistory,f:Fixture,genesis:string,s:NoticeRaiseSchedule):void {
  const want=noticeRaiseScript(f,genesis,s),schema=new SchemaInvariant();
  eq(actual.acquired,want.acquired,'P7-I1','notice raise acquisition');
  eq(actual.firstEnd,want.firstEnd,'P8-I1','notice raise first-life durable prefix');
  eq(actual.reacquired,want.reacquired,'P7-I1','notice raise reacquired prefix');
  eq(actual.attempted,want.attempted,'P8-I1','notice raise attempted writes');
  eq(actual.physical.length,want.physical.length,'P8-I1','notice raise physical census');
  for(const [i,p] of actual.physical.entries()){
    eq(p,want.physical[i],'P7-I1','notice raise physical prefix '+(i+1));raw(p,want.physical[i]!,schema);
  }
  eq(actual.trace,want.trace,'P8-I2','notice raise phase and report census');
  eq(actual.kills,want.kills,'P8-I2','notice raise kill census');
  eq(actual.packets,want.packets,'P8-I3','notice raise run/packet census');
  eq(actual.boundaries,want.boundaries,'P8-I4','notice raise selective acknowledgement traffic');
  eq(actual.end,want.end,'P8-I1','notice raise end prefix');raw(actual.end,want.end,schema);
  eq(actual.noticeSends.length,want.noticeSends.length,'P8-I1','notice raise send census');
  for(const [i,a] of actual.noticeSends.entries()){
    const w=want.noticeSends[i]!;
    eq(a.raised,w.raised,'P8-I1','notice raise whole identity '+i);
    eq(a.now,w.now,'P8-I1','notice raise send clock '+i);
    eq(a.physical,w.physical,'P8-I1','notice raise send durable prefix '+i);
    // The exhausted successor (clean or present raising write) has
    // no owed run, release correction or other phase-3 commit. Its
    // two resends may straddle the diagnostic phase callbacks (§9,
    // step 7); neither may precede the opening's report or follow
    // another write. The exact physical prefix and notice order still
    // have to match. Do not extend this allowance to an opening with
    // an owed retry or to the first, release-changing life.
    const quiescentSuccessor=w.opening&&s.cut!=='lost'&&w.physical.head.commit===want.firstEnd.head.commit+1;
    const suffix=quiescentSuccessor&&a.before.at(-1)==='phase:3'?['phase:2','phase:3']:
      w.opening&&a.before.at(-1)==='phase:2'?['phase:2']:[];
    eq(a.before,[...w.before,...suffix],'P8-I1','notice raise send report boundary '+i);
    raw(a.physical,w.physical,schema);
  }
}

// M1.24ozo: acknowledgement handed in, killed before its report.
// Derive the two complete histories from the independent clean script,
// never from an observed attempt, receipt, notice state or restart.
export interface NoticeAckCut {
  readonly present:boolean;
  readonly known?:boolean;
  readonly at:number;
  readonly reopen:number;
}
export interface NoticeAckCutHistory extends NoticeTrafficHistory {
  readonly firstEnd:PhysicalStatePrefix;
  readonly reacquired:PhysicalStatePrefix;
  readonly interruptedReplies:readonly unknown[];
  readonly failedReports:number;
  readonly acquisitions:readonly DeadlineAcquisition[];
  readonly statusBefore:unknown;
  readonly statusPrefix:PhysicalStatePrefix;
  readonly kills:number;
}
export function noticeAckCutScript(f:Fixture,genesis:string,s:NoticeAckCut) {
  if(s.known&&s.present)throw Error('a known failed write must be absent');
  const tick={kind:'tick',at:s.at} as const;
  const ack={kind:'ack-first',at:s.at} as const;
  const second:NoticeTrafficStep[]=[
    ...(!s.present?[{kind:'ack-first',at:s.reopen} as const]:[]),
    {kind:'replay',at:s.reopen},{kind:'ack-second',at:s.reopen},
    {kind:'mismatch',at:s.reopen},{kind:'tick',at:s.reopen+60000},
    {kind:'reconnect',at:s.reopen+60001},
  ];
  const plan:NoticeTrafficSchedule={first:s.present?[tick,ack]:[tick],reopen:s.reopen,second};
  const clean=noticeTrafficScript(f,genesis,plan);
  // Compute the attempted acknowledgement even if physically absent.
  const withAck=noticeTrafficScript(f,genesis,{first:[tick,ack],reopen:s.reopen,
    second:[{kind:'replay',at:s.reopen}]});
  const pre=withAck.boundaries[0]!.prefix,post=withAck.boundaries[1]!.prefix;
  const attempted=post.commits.at(-1)!;
  const n=attempted.commit;
  const firstEnd=s.present?post:pre;
  const revise=(trace:readonly string[])=>{
    const r=[...trace],i=r.indexOf('end');
    // Every prefix taken before the interruption stays unchanged.
    if(i<0)return r;
    if(s.present){
      if(r[i-1]!=='reported:'+n+':3')throw Error('bad prescribed acknowledgement report');
      r.splice(i-1,2,'cut');
    }else r.splice(i,1,'hand-in:'+n+':3','cut');
    return r;
  };
  const attempts=[...clean.attempted];
  if(!s.present)attempts.splice(pre.head.commit,0,attempted);
  const want={...clean,attempted:attempts,trace:revise(clean.trace),
    boundaries:clean.boundaries.filter(b=>!(b.life===1&&b.index===1))
      .map(b=>({...b,before:revise(b.before)})),
    noticeSends:clean.noticeSends.map(b=>({...b,before:revise(b.before)}))};
  // At the successor opening the old token is answered iff the
  // acknowledgement was present. A lost admission is unknown.
  const statusPrefix=clean.physical[firstEnd.head.commit+1]!;
  return {want,cutAt:n,firstEnd,statusPrefix,second,
    statusBefore:s.present?{kind:'reply',body:canonical({token:ackToken(true),generation:1,
      answer:'operational',done:'acknowledged'})}:{kind:'token',state:'unknown'}};
}
export function checkNoticeAckCut(actual:NoticeAckCutHistory,f:Fixture,genesis:string,s:NoticeAckCut):void {
  const p=noticeAckCutScript(f,genesis,s);
  eq(actual.firstEnd,p.firstEnd,'P8-I1','ack cut first-life durable prefix');
  eq(actual.reacquired,p.firstEnd,'P7-I1','ack cut reacquisition');
  eq(actual.kills,s.known?0:1,'P8-I2','ack cut kill census');
  eq(actual.failedReports,s.known?1:0,'P8-I2','ack cut known failure census');
  eq(actual.interruptedReplies,s.known?[{kind:'status',status:'engine-fault'}]:[],'P8-I1','ack cut unreported answer');
  checkDeadlineAcquisitions(actual.acquisitions,[deadlineAcquisition(p.want.acquired),deadlineAcquisition(p.firstEnd)],new SchemaInvariant());
  eq(actual.statusBefore,p.statusBefore,'P8-I4','ack cut successor status');
  eq(actual.statusPrefix,p.statusPrefix,'P8-I4','ack cut status writes nothing');
  checkNoticeTrafficAgainst(actual,p.want);
}
