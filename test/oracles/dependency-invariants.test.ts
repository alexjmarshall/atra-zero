import { deepStrictEqual, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { holdFor, takeNext, type Item } from '../../src/core/order.ts';
import type { LedgerCommit } from './ledger-invariants.ts';
import { checkDependencies, type CommitMoment, type NextObligation } from './dependency-invariants.ts';
const data=JSON.parse(readFileSync(new URL('../vectors/ledger/ledger.json',import.meta.url),'utf8')) as {cases:{name:string;commits:LedgerCommit[]}[]};
function fixture(name:string):LedgerCommit[]{const c=data.cases.find(c=>c.name===name);if(!c)throw Error(name);return structuredClone(c.commits);}
const original=fixture("a next's wait settled by its deadline, then its end with its receipt");
const next=original[1]!.entries[0]!.request!;
const wait=original.flatMap(c=>c.records).find(r=>(r as {kind:string}).kind==='wait opened') as {occasion:string;token:string;deadline:string;position:{commit:number}};
const settled=original.find(c=>c.records.some(r=>(r as {kind:string}).kind==='wait settled'))!.commit;
const end=original.length;
const deadline=Date.parse(wait.deadline);
const moments:CommitMoment[]=original.map(c=>({commit:c.commit,handed:c.commit===settled?deadline:c.commit===end?deadline+5:deadline-90_000-(wait.position.commit-c.commit)*10,durable:c.commit===settled?deadline+5:c.commit===end?deadline+10:deadline-90_000-(wait.position.commit-c.commit)*10+5}));
const obligation:NextObligation={token:next,head:2,end,by:deadline+20,dependencies:[{created:wait.position.commit,occasion:wait.occasion,wait:wait.token,by:deadline+5}],stages:original.filter(c=>c.entries[0]?.request===next).map(c=>c.commit)};
test('P8-I6 synthetic staged next: own stages, wait timer at deadline, end after its settlement',()=>{
  checkDependencies(original,moments,[obligation],deadline+10);
  const prefix=original.slice(0,-1);
  checkDependencies(prefix,moments.slice(0,-1),[{...obligation,end:undefined,stages:obligation.stages.slice(0,-1)}],deadline+5);
  throws(()=>checkDependencies(prefix,moments.slice(0,-1),[obligation],deadline+10),/missing expected next end/);
  throws(()=>checkDependencies(prefix,moments.slice(0,-1),[{...obligation,end:undefined,stages:obligation.stages.slice(0,-1)}],deadline+21),/still open past/);
});
test('P8-I6 broken early timer, late timer, omitted dependency, unrelated ledger and world work',()=>{
  const early=moments.map(m=>m.commit===settled?{...m,handed:deadline-1}:m);
  throws(()=>checkDependencies(original,early,[obligation],deadline+10),/before deadline/);
  const late=moments.map(m=>m.commit===settled?{...m,durable:deadline+6}:m);
  throws(()=>checkDependencies(original,late,[obligation],deadline+10),/dependency exceeded/);
  throws(()=>checkDependencies(original,moments,[{...obligation,dependencies:[]}],deadline+10),/unaccounted next wait/);
  const mutate=(commit:number,change:(c:LedgerCommit)=>LedgerCommit)=>original.map(c=>c.commit===commit?change(c):c);
  const unrelated=mutate(settled,c=>({...c,records:[...c.records,{kind:'admission',token:'unrelated',operation:'message'}]}));
  throws(()=>checkDependencies(unrelated,moments,[obligation],deadline+10),/unrelated ledger/);
  // X15: the same independent hold oracle must also reject an admission
  // specifically identified as a submission for a different run.
  const foreign=mutate(settled,c=>({...c,records:[...c.records,{kind:'admission',token:'foreign-submission',operation:'submission',
    request:{from:{run:{key:'other-occasion',n:1,life:1,generation:1},ordinal:1}}}]}));
  throws(()=>checkDependencies(foreign,moments,[obligation],deadline+10),/P8-I6.*unrelated ledger/);
  const world=mutate(settled,c=>({...c,entries:[{seq:99,batch:99,kind:'said',request:'unrelated',payload:{text:'I act.'}}]}));
  throws(()=>checkDependencies(world,moments,[obligation],deadline+10),/unrelated world/);
  const wrong=mutate(settled,c=>({...c,records:[...c.records,{kind:'notice raised',notice:{kind:'copy-failed'}}]}));
  throws(()=>checkDependencies(wrong,moments,[obligation],deadline+10),/unrelated ledger/);
  const removed=mutate(settled,c=>({...c,records:[]}));
  throws(()=>checkDependencies(removed,moments,[obligation],deadline+10),/live dependency/);
});
test('P8-I6 actual M1 order mechanism: transitive ruling, wait closure, admin exemption and timer tie',()=>{
  const pass={occasion:'pass',ended:true,brings:[{occasion:'ruling',ended:false}]};
  const search={occasion:'finding',wait:next,ended:false};
  const held=holdFor([pass,search]);
  deepStrictEqual([...held.occasions].sort(),['finding','ruling']);
  deepStrictEqual([...held.waits],[next]);
  const items:Item[]=[
    {kind:'delivery',at:0,arrival:1,occasion:'unrelated'},
    {kind:'delivery',at:1,arrival:2,occasion:'pass'},
    {kind:'owed',at:2,entry:3,occasion:'ruling'},
    {kind:'timer',at:2,position:{commit:3,n:0},wait:next},
    {kind:'delivery',at:2,arrival:3,occasion:'finding'},
    {kind:'delivery',at:3,arrival:4,administrative:true},
  ];
  strictEqual(takeNext(items,2,held),items[2]);
  strictEqual(takeNext(items.filter(i=>i!==items[2]),2,held),items[3]);
  strictEqual(takeNext(items.filter(i=>i!==items[2]&&i!==items[3]&&i!==items[4]),3,held),items[5]);
  const after=holdFor([pass,{...search,ended:true}]);
  strictEqual(takeNext([items[0]!,items[1]!,items[3]!,items[4]!],100,after),undefined);
  strictEqual(takeNext([items[0]!,items[1]!,items[3]!,items[4]!],100),items[0]);
});

test('P8-I6 finding wins within the held next; five-minute run deadline and late finding after settled wait',()=>{
  const log=fixture("a next's wait settled by its finding, then its end with its receipt");
  // Independent script: hand-in times are operational times, not book timestamps.
  const start=Date.parse('2026-12-01T20:00:00Z');
  const at=[0,10_000,20_000,30_000,40_000,50_000];
  const clocks=at.map((t,i)=>({commit:i+1,handed:start+t,durable:start+t+5}));
  const o:NextObligation={token:'narr-request-000001',head:2,end:6,by:start+60_000,
    dependencies:[{created:3,occasion:'["z1","exam",2]',wait:'narr-request-000001',by:start+110_005}],stages:[2,3,6]};
  checkDependencies(log,clocks,[o],start+50_005);
  const changed=log.map(c=>c.commit===4?{...c,records:c.records.map(r=>({...r as object,deadline:'2026-12-01T20:05:31Z'}))}:c);
  throws(()=>checkDependencies(changed,clocks,[o],start+50_005),/five minutes/);
  const timedOut=log.map(c=>c.commit===5?{...c,records:c.records.map(r=>(r as {kind:string}).kind==='run ended'?{...r as object,outcome:'failed',failure:'timed out'}:r)}:c);
  throws(()=>checkDependencies(timedOut,clocks,[o],start+50_005),/run timer committed before/);
  // Settle the search first, then let a late finding try to commit before the next ends.
  const late=[...log.slice(0,4),{commit:5,entries:[],records:[{kind:'wait settled',token:o.token,settled:'waiting'}]},
    {...log[4]!,commit:6},{...log[5]!,commit:7}];
  const lateTimes=[...clocks.slice(0,4),{commit:5,handed:start+110_000,durable:start+110_005},
    {commit:6,handed:start+110_006,durable:start+110_011},{commit:7,handed:start+110_012,durable:start+110_017}];
  throws(()=>checkDependencies(late,lateTimes,[{...o,end:7,by:start+120_000,stages:[2,3,7]}],start+110_017),/unrelated ledger/);
});
test('P8-I6 recovery retains the original wait deadline and the head ownership',()=>{
  const log=fixture("a next's wait kept across a reopening, then settled, and its end");
  const start=Date.parse('2026-12-01T20:00:00Z');
  const at=[0,10_000,20_000,105_000,110_000,110_010];
  const clocks=at.map((t,i)=>({commit:i+1,handed:start+t,durable:start+t+5}));
  const o:NextObligation={token:'narr-request-000001',head:2,end:6,by:start+120_000,
    dependencies:[{created:3,occasion:'["z1","exam",2]',wait:'narr-request-000001',by:start+110_005}],stages:[2,3,6]};
  checkDependencies(log,clocks,[o],start+110_015);
  const early=clocks.map(m=>m.commit===5?{...m,handed:start+109_999}:m);
  throws(()=>checkDependencies(log,early,[o],start+110_015),/before deadline/);
});
