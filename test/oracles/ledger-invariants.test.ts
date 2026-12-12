import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';
import { createCampaign, openActive, takeCheckedCopy, restoreFromCopy } from '../../src/adapters/node/generations.ts';
import { deepStrictEqual, strictEqual, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { foldLedger, LedgerFailure, checkJournal, checkJournalProgress, decodeLedger, prefixDigest, type LedgerCommit, type JournalView } from './ledger-invariants.ts';
const data = JSON.parse(readFileSync(new URL('../vectors/ledger/ledger.json',import.meta.url),'utf8')) as {
  cases: {name:string;commits:LedgerCommit[];refused?:{commit:number;rule:string;also:string[]}}[];
};
const schemas=new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json',import.meta.url),'utf8')) as SchemaBundle);
const options={validRecord:(r:unknown)=>schemas.validate('urn:atra:zero:crash:record',r).valid};
for(const c of data.cases) test('P8-I5 ledger prefix: '+c.name,()=>{
  // The independently generated specification vectors retain the pinned
  // checker's verdict. S2 requires these three damaged prefixes to fail
  // earlier: at the incomplete/malformed B1 or B12, not its later copy
  // or refusal. Do not give them a pass until that later commit.
  const earlier: Record<string,{commit:number;rule:string}> = {
    'a message written, then refused in a later commit': {commit:2,rule:'desk-receipt'},
    'a copy holding a session receipt committed apart from its entry': {commit:2,rule:'desk-receipt'},
    'a copy holding a session batch with a second entry': {commit:2,rule:'desk-batch'},
  };
  const obligation=earlier[c.name]??c.refused;
  const last=obligation?.commit??c.commits.length+1;
  for(let n=0;n<last;n++) foldLedger(c.commits.slice(0,n),options);
  if(obligation) throws(()=>foldLedger(c.commits.slice(0,last),options),(e:unknown)=>e instanceof LedgerFailure&&e.commit===last&&[obligation.rule,...(earlier[c.name]?[]:c.refused!.also)].includes(e.rule),JSON.stringify(obligation));
});
function fixture(name:string):LedgerCommit[]{const c=data.cases.find(c=>c.name===name);if(!c||c.refused)throw Error(name);return structuredClone(c.commits);}
test('P8-I5 fold returns outstanding requests, waits, runs and completed failures',()=>{
  const waiting=fixture('a glance waiting, as a kill before its settlement leaves it');
  const a=foldLedger(waiting,options);strictEqual(a.openTokens.length,1);deepStrictEqual(a.waits,a.openTokens);
  const ended=foldLedger(fixture('a third failure, exhausted again, and a fresh release for the fourth'),options);
  deepStrictEqual(Object.values(ended.failures),[3]);strictEqual(ended.running[0]?.n,4);strictEqual(ended.waits.length,0);
});
const genesis='{"confessional_key":"'+'cd'.repeat(32)+'","seed":"'+'ab'.repeat(32)+'"}';
const source=fixture('a message admitted and answered with its batch');
const id=prefixDigest('copy',1,genesis,source);
const install:LedgerCommit={commit:source.length+1,entries:[],records:[{kind:'generation',position:{commit:source.length+1,at:1,n:0},generation:3,counter:3,intent:'install-3',copy:id}]};
const image=[...source,install];
const sessionTemplate=fixture('a session opened, and its copy recorded')[1]!;
const session:LedgerCommit={commit:4,entries:sessionTemplate.entries.map(e=>({...e,seq:2,batch:2})),records:sessionTemplate.records.map((r,n)=>({...r as object,generation:3,position:{commit:4,at:2,n},...((r as TestRecord).kind==='receipt'?{as_of:2,batches:[2]}:{})}))};
const anchored=[...image,session];
const journal:JournalView={counter:3,intents:[{intent:'abandoned-2',generation:2,counter:2,copy:id,sourceGeneration:1},{intent:'install-3',generation:3,counter:3,copy:id,sourceGeneration:1}],witnesses:[{generation:1,counter:1,intent:null,copy:null},{generation:3,counter:3,intent:'install-3',copy:id}],anchors:[{generation:3,commit:anchored.length,digest:prefixDigest('prefix',3,genesis,anchored)}]};
test('P8-I5 journal: gap in reservations, matched witnessed installation, anchor, and pending latest installation',()=>{
  checkJournal(genesis,anchored,journal);
  checkJournal(genesis,image,{...journal,witnesses:journal.witnesses.slice(0,1),anchors:[]});
  throws(()=>checkJournal(genesis,source,journal),/behind-witness/);
  throws(()=>checkJournal(genesis,image,{...journal,counter:2}),/journal-counter/);
  throws(()=>checkJournal(genesis,image,{...journal,intents:[...journal.intents,{intent:'later-4',generation:4,counter:4,copy:id,sourceGeneration:1}],counter:4,witnesses:journal.witnesses.slice(0,1)}),/not-latest-intent/);
  const changed=structuredClone(image);changed[1]={...changed[1]!,entries:changed[1]!.entries.map(e=>({...e,payload:{...e.payload,text:'Changed.'}}))};
  throws(()=>checkJournal(genesis,changed,journal),/installation-prefix/);
  throws(()=>checkJournal(genesis,image,{...journal,anchors:[{generation:3,commit:image.length,digest:'00'.repeat(32)}]}),/anchor-digest/);
  throws(()=>checkJournal(genesis,image,{...journal,anchors:[{generation:3,commit:image.length,digest:prefixDigest('prefix',3,genesis,image)}]}),/anchor-session/);
  throws(()=>checkJournal(genesis,image,{...journal,anchors:[{generation:3,commit:image.length+1,digest:'00'.repeat(32)}]}),/behind-anchor/);
});

/** Read the separate journal, not the adapter's verdict about its store. */
function journalAt(root:string):JournalView {
  const db=new DatabaseSync(join(root,'journal.sqlite'),{readOnly:true});
  try{
    return {counter:Number(db.prepare('SELECT v FROM counter WHERE k=0').get()!.v),
      intents:db.prepare('SELECT id AS intent, generation, counter, copy, source_generation AS sourceGeneration FROM intents ORDER BY generation').all() as unknown as JournalView['intents'],
      witnesses:db.prepare('SELECT generation, counter, intent, copy FROM witnesses ORDER BY generation').all() as unknown as JournalView['witnesses'],
      anchors:db.prepare('SELECT generation, commit_n AS "commit", digest FROM anchors ORDER BY generation, commit_n').all() as unknown as JournalView['anchors']};
  }finally{db.close();}
}
test('P8-I5 actual local adapter: session prefix, checked copy, abandoned reservation and two restores of same copy',async()=>{
  const root=mkdtempSync(join(tmpdir(),'atra-ledger-invariant-'));
  const path=join(root,'campaign');
  try{
    createCampaign(path,genesis);
    const initial=journalAt(path);checkJournal(genesis,[],initial);
    // Rechain the independent session fixture to this campaign genesis.
    const log=fixture('a session opened, and its copy recorded').slice(0,2);
    let prev=createHash('sha256').update(genesis).digest('hex');
    const plans=log.map(c=>({commit:c.commit,row:{text:'{}'},records:c.records.map(r=>({text:canonicalize(r)!})),
      entries:c.entries.map(e=>{const text=canonicalize({...e,prev})!;prev=createHash('sha256').update(text).digest('hex');return {seq:e.seq,text};})}));
    const observed=decodeLedger(plans);
    const o=await openActive(path,genesis);
    try{for(const plan of plans)await o.store.commit(plan);await o.anchorSession(2);}finally{o.close();}
    const sessionJournal=journalAt(path);checkJournal(genesis,observed,sessionJournal);
    strictEqual(sessionJournal.anchors[0]?.digest,prefixDigest('prefix',1,genesis,observed));
    const copy=await takeCheckedCopy(path,genesis,2);
    strictEqual(copy.identity,prefixDigest('copy',1,genesis,observed));
    await (async()=>{try{await restoreFromCopy(path,genesis,copy,step=>{if(step==='after-intent')throw Error('cut after intent');});}catch(e){if((e as Error).message!=='cut after intent')throw e;return;}throw Error('restore did not stop');})();
    const abandoned=journalAt(path);checkJournalProgress(sessionJournal,abandoned);strictEqual(abandoned.counter,2);
    checkJournal(genesis,observed,abandoned);
    let last=abandoned;
    for(const expected of [3,4]){
      await restoreFromCopy(path,genesis,copy);
      const opened=await openActive(path,genesis);
      try{
        strictEqual(opened.generation,expected);
        const held=decodeLedger(await opened.store.commits(1,opened.head.commit));
        const j=journalAt(path);checkJournalProgress(last,j);checkJournal(genesis,held,j);
        strictEqual(held.at(-1)?.records.some(r=>(r as {kind:string;generation:number}).kind==='generation'&&(r as {generation:number}).generation===expected),true);
        strictEqual(j.counter,expected);last=j;
      }finally{opened.close();}
    }
    throws(()=>checkJournalProgress(last,abandoned),/history rolled back/);
  }finally{rmSync(root,{recursive:true,force:true});}
});

type TestRecord=Record<string,unknown>;
function changeRecord(log:LedgerCommit[],commit:number,kind:string,change:(r:TestRecord)=>TestRecord|null):void{
  const c=log[commit-1]!;
  const records=c.records.flatMap(raw=>{
    const r=raw as TestRecord;
    const changed=r.kind===kind?change(r):r;
    return changed===null?[]:[changed];
  }).map((r,n)=>({...r,position:{...r.position as object,n}}));
  log[commit-1]={...c,records};
}
function changeRequest(r:TestRecord,operation:string,request:object):TestRecord{
  return {...r,operation,request,digest:createHash('sha256').update(canonicalize({operation,payload:request})!).digest('hex')};
}
function rejectsAt(log:LedgerCommit[],commit:number,rule:string):void{
  for(const c of log.slice(0,commit)) for(const r of c.records) strictEqual(options.validRecord(r),true,JSON.stringify(r));
  foldLedger(log.slice(0,commit-1),options);
  throws(()=>foldLedger(log.slice(0,commit),options),(e:unknown)=>e instanceof LedgerFailure&&e.commit===commit&&e.rule===rule,rule);
}
test('P8-I5 §40 grant binds same-commit release admission, target and operational receipt',()=>{
  const name='a third failure, exhausted again, and a fresh release for the fourth';
  foldLedger(fixture(name).slice(0,8),options);
  for(const [kind,edit,rule] of [
    ['admission',(r:TestRecord)=>changeRequest(r,'release',{occasion:'another-finding'}),'grant-target'],
    ['admission',(r:TestRecord)=>changeRequest(r,'acknowledgement',{}),'grant-unadmitted'],
    ['receipt',()=>null,'grant-receipt'],
    ['receipt',(r:TestRecord)=>({...r,records:[{commit:8,at:2,n:0}]}),'grant-receipt'],
    ['receipt',(r:TestRecord)=>({...r,reply:{done:'acknowledged'}}),'grant-receipt'],
  ] as const){
    const log=fixture(name);changeRecord(log,8,kind,edit);rejectsAt(log,8,rule);
  }
});
test('P8-I5 §40 notice identity includes at, campaign and generation, and the acknowledgement owns its receipt',()=>{
  const name='one notice acknowledged by two requests';
  foldLedger(fixture(name),options);
  const raised={commit:7,at:2,n:1};
  const identity={campaign:'p05',generation:1,cause:raised};
  for(const [target,rule] of [
    [{...identity,cause:{...raised,at:1}},'notice-target'],
    [{...identity,generation:2},'notice-target'],
    [{...identity,campaign:'other'},'notice-target'],
  ] as const){
    const log=fixture(name);
    changeRecord(log,8,'admission',r=>changeRequest(r,'acknowledgement',{notice:target}));
    rejectsAt(log,8,rule);
  }
  const sameWrong=fixture(name), wrong={...raised,at:1};
  changeRecord(sameWrong,8,'admission',r=>changeRequest(r,'acknowledgement',{notice:{...identity,cause:wrong}}));
  changeRecord(sameWrong,8,'notice acknowledged',r=>({...r,raised:wrong}));
  rejectsAt(sameWrong,8,'notice-unraised');
  const wrongGen=fixture(name);
  changeRecord(wrongGen,7,'notice raised',r=>({...r,notice:{...r.notice as object,generation:2}}));
  rejectsAt(wrongGen,7,'notice-generation');
  for(const [kind,edit,rule] of [
    ['admission',(r:TestRecord)=>changeRequest(r,'release',{occasion:'any'}),'notice-unadmitted'],
    ['receipt',()=>null,'notice-receipt'],
    ['receipt',(r:TestRecord)=>({...r,records:[{commit:8,at:2,n:0}]}),'notice-receipt'],
    ['receipt',(r:TestRecord)=>({...r,reply:{done:'granted'}}),'notice-receipt'],
  ] as const){
    const log=fixture(name);changeRecord(log,8,kind,edit);rejectsAt(log,8,rule);
  }
});

test('P8-I5 §40 operational receipt cannot name a nonexistent steward record',()=>{
  for(const [name,kind] of [
    ['a third failure, exhausted again, and a fresh release for the fourth','release granted'],
    ['one notice acknowledged by two requests','notice acknowledged'],
  ] as const){
    const log=fixture(name);
    changeRecord(log,8,kind,()=>null);
    rejectsAt(log,8,'operational-record');
  }
});
test('P8-I5 §40 steward admissions require their answer in the same ledger-only commit; refusals stand alone',()=>{
  for(const [name,kind,op,request,reason,path] of [
    ['a third failure, exhausted again, and a fresh release for the fourth','release granted','release',{occasion:'unknown-finding'},'release-pending','/occasion'],
    ['one notice acknowledged by two requests','notice acknowledged','acknowledgement',{notice:{campaign:'other',generation:1,cause:{commit:7,at:2,n:1}}},'notice-unknown','/notice'],
  ] as const){
    const accepted=fixture(name).slice(0,8);
    foldLedger(accepted,options);
    const bare=structuredClone(accepted);
    changeRecord(bare,8,kind,()=>null);
    changeRecord(bare,8,'receipt',()=>null);
    rejectsAt(bare,8,'steward-receipt');
    const refused=structuredClone(accepted);
    changeRecord(refused,8,'admission',r=>changeRequest(r,op,request));
    changeRecord(refused,8,kind,()=>null);
    changeRecord(refused,8,'receipt',r=>{
      const {records:_records,...rest}=r;
      return {...rest,answer:'refused',reply:{refused:[{code:reason,path,stands_if:'a corrected target, as a new item'}]}};
    });
    for(const raw of refused[7]!.records) strictEqual(options.validRecord(raw),true,JSON.stringify(raw));
    deepStrictEqual(foldLedger(refused,options).openTokens,[]);
    const mixed=structuredClone(refused), c=mixed[7]!;
    mixed[7]={...c,records:[...c.records,{kind:'released',position:{commit:8,at:2,n:2},generation:1,reader:{party:'table',player:'dorle'},stream:'book',from:'start',through:{at:1,n:0},withheld:[]}]};
    rejectsAt(mixed,8,'steward-refusal');
    const double=structuredClone(refused), d=double[7]!;
    double[7]={...d,records:[...d.records,...d.records.map((raw,n)=>({...raw as TestRecord,token:'steward-request-999999',position:{commit:8,at:2,n:n+2}}))]};
    rejectsAt(double,8,'steward-refusal');
  }
});
test('P8-I5 §46 anchor must identify one complete B12, even with matching prefix digest',()=>{
  for(const edit of [
    (log:LedgerCommit[])=>changeRecord(log,4,'receipt',r=>({...r,batches:[1]})),
    (log:LedgerCommit[])=>changeRecord(log,4,'receipt',()=>null),
    (log:LedgerCommit[])=>changeRecord(log,4,'admission',r=>({...r,generation:1})),
    (log:LedgerCommit[])=>{const c=log[3]!;log[3]={...c,entries:[...c.entries,{...c.entries[0]!,seq:3}]};},
  ]){
    const log=structuredClone(anchored);edit(log);
    throws(()=>checkJournal(genesis,log,{...journal,anchors:[{generation:3,commit:4,digest:prefixDigest('prefix',3,genesis,log)}]}),/anchor-session/);
  }
});
