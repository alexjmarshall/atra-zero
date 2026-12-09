// M1.24ow: B12/B21/B22 exact independent session/restore script.
// The physical snapshot includes both branches and the external journal,
// not the engine's chosen active generation or its journal fold.
import { createHash } from 'node:crypto';
import { deepStrictEqual } from 'node:assert/strict';
import type { StoredCommit, StoredEntry } from '../../src/core/ports/store.ts';
import type { Answer } from '../../src/core/ports/transport.ts';
import { checkBook, InvariantFailure } from './book-invariants.ts';
import { checkAudiences, checkWarrants } from './warrant-audience-invariants.ts';
import { SchemaInvariant, checkSchemaBoundary } from './schema-invariants.ts';
import { checkJournal, checkJournalProgress, decodeLedger, foldLedger, type JournalView } from './ledger-invariants.ts';
import type { PhysicalStatePrefix } from './m1-invariant-gate.ts';

export const restoreCuts = ['after-intent','mid-build','before-rename','after-rename','after-witness'] as const;
export type RestoreCut = typeof restoreCuts[number];
export type Cut = RestoreCut | 'clean' | 'refused';
type Copy = { identity: string; sourceGeneration: number; at: number; bytes: string };
export interface RestoreImage {
  readonly old: PhysicalStatePrefix;
  readonly staged: PhysicalStatePrefix | null;
  readonly installed: PhysicalStatePrefix | null;
  readonly journal: JournalView;
  readonly copies: readonly Copy[];
}
export interface RestorePoint {
  readonly label: string;
  readonly image: RestoreImage;
}
export interface ReplyPoint extends RestorePoint {
  readonly answer: Answer;
  readonly afterPoint: number;
}
type Fields = Record<string, unknown>;
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
function json(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(json).join(',') + ']';
  const fields = value as Fields;
  return '{' + Object.keys(fields).sort().map(k => JSON.stringify(k) + ':' + json(fields[k])).join(',') + '}';
}
function prefix(genesis: string, commits: readonly StoredCommit[]): PhysicalStatePrefix {
  return { genesis, head: { commit: commits.length, seq: commits.reduce((n,c)=>n+c.entries.length,0) }, commits };
}
function g4(p: PhysicalStatePrefix): string {
  return '{"genesis":'+p.genesis+'}\n'+p.commits.map(c=>'{"commit":'+c.commit+',"entries":['+c.entries.map(e=>e.text).join(',')+'],"records":['+c.records.map(r=>r.text).join(',')+']}\n').join('');
}
function digest(tag: 'copy'|'prefix', generation: number, p: PhysicalStatePrefix): string {
  return sha(json(['atra-zero:'+tag,generation,p.head.commit])+'\n'+g4(p));
}
function append(p: PhysicalStatePrefix, entries: readonly StoredEntry[], drafts: readonly Fields[]): PhysicalStatePrefix {
  const commit = p.head.commit + 1, at = p.head.seq + entries.length;
  const records = drafts.map((d,n)=>({text:json({...d,position:{commit,at,n}})}));
  return prefix(p.genesis,[...p.commits,{commit,entries,records,row:{text:json({
    commit, entries:entries.map(e=>[e.seq,sha(e.text)]), records:records.map(r=>sha(r.text)),
  })}}]);
}
const sender = {party:'steward',campaign:'session-copy'};
const moment = {day:'1495-09-16',minute:600};
const request = {players:['lienhart']};
const release = 'ab'.repeat(32);
const opening = (p: PhysicalStatePrefix,generation:number,life:number) =>
  append(p,[],[{kind:'opening',generation,life,release}]);
function session(p:PhysicalStatePrefix,generation:number,token:string,number:number):PhysicalStatePrefix {
  const seq=p.head.seq+1, prev=sha(p.commits.flatMap(c=>c.entries).at(-1)?.text??p.genesis);
  const entry={seq,text:json({seq,prev,batch:seq,kind:'world',writer:'engine',class:'patent',audience:{none:true},
    fiction:moment,scene:null,written:'2026-12-08T12:00:00Z',request:token,payload:{what:'session',fields:{session:number,players:['lienhart']}}})};
  return append(p,[entry],[
    {kind:'admission',token,generation,sender,operation:'session',digest:sha(json({operation:'session',payload:request})),request},
    {kind:'receipt',token,generation,as_of:seq,answer:'wrote',batches:[seq]},
  ]);
}
function catalogue(p:PhysicalStatePrefix,generation:number):Copy {
  return {identity:digest('copy',generation,p),sourceGeneration:generation,at:p.head.commit,bytes:g4(p)};
}
function copied(p:PhysicalStatePrefix,generation:number,c:Copy):PhysicalStatePrefix {
  return append(p,[],[{kind:'copy',generation,copy:c.identity,session:p.head.seq,holds:{commit:p.head.commit,at:p.head.seq,n:1}}]);
}
function anchor(p:PhysicalStatePrefix,generation:number) {
  return {generation,commit:p.head.commit,digest:digest('prefix',generation,p)};
}
const wrote = (token:string,generation:number):Answer => ({kind:'reply',body:json({token,generation,answer:'wrote',batches:[]})});
const gc:Answer={kind:'status',status:'generation-changed'};
const unknown:Answer={kind:'token',state:'unknown'};
const sortedCopies=(copies:readonly Copy[])=>[...copies].sort((a,b)=>a.identity.localeCompare(b.identity));
export interface RestorePlan {
  readonly points: readonly RestorePoint[];
  readonly replies: readonly {label:string;answer:Answer;anchor?:{generation:number;commit:number};active:'old'|'installed';prefixLabels:readonly string[];journalLabel:string;exactCopies:boolean}[];
  readonly active: 1|2;
  readonly freshSession: number;
}
/** The independent schedule supplies the genesis, tokens, mode and cut.
 * Only the unprescribed intent identity is bound at the actual external
 * journal reservation; no stored entry, receipt or outcome supplies the script.
 * Relative reply/copy ordering is allowed:
 * B12's reply may precede B21, but cannot precede the anchor. */
export function sessionRestorePlan(cut:Cut,genesis:string,tokens:readonly [string,string,string],intentIdentity='scripted-opaque-intent',mode:'live'|'process'='live'):RestorePlan {
  if(typeof intentIdentity!=='string'||intentIdentity.length<8)throw new InvariantFailure('P8-I5','missing durable restore intent identity');
  const [first,second,fresh]=tokens;
  const empty=prefix(genesis,[]), opened=opening(empty,1,1);
  const a=session(opened,1,first,1), ca=catalogue(a,1), b=copied(a,1,ca);
  const c=session(b,1,second,2), cc=catalogue(c,1), d=copied(c,1,cc);
  const w1={generation:1,counter:1,intent:null,copy:null};
  const i2={generation:2,counter:2,intent:intentIdentity,copy:ca.identity,sourceGeneration:1};
  const w2={generation:2,counter:2,intent:i2.intent,copy:ca.identity};
  const g2=append(a,[],[{kind:'generation',generation:2,counter:2,copy:ca.identity,intent:i2.intent}]);
  const a1=anchor(a,1), a2=anchor(c,1);
  const points:RestorePoint[]=[];
  const j=(counter:number,intents:JournalView['intents'],witnesses:JournalView['witnesses'],anchors:JournalView['anchors']):JournalView=>({counter,intents,witnesses,anchors});
  const add=(label:string,old:PhysicalStatePrefix,journal:JournalView,copies:readonly Copy[],staged:PhysicalStatePrefix|null=null,installed:PhysicalStatePrefix|null=null)=>{
    points.push({label,image:{old,staged,installed,journal,copies:sortedCopies(copies)}});
  };
  const initial=j(1,[],[w1],[]);
  add('acquire',empty,initial,[]);
  add('old:write:1',opened,initial,[]);
  add('old:write:2',a,initial,[]);
  add('old:write:3',b,j(1,[],[w1],[a1]),[ca]);
  add('old:write:4',c,j(1,[],[w1],[a1]),[ca]);
  add('old:write:5',d,j(1,[],[w1],[a1,a2]),[ca,cc]);
  const pre=j(1,[],[w1],[a1,a2]);
  add('pre-restore',d,pre,[ca,cc]);
  const fixed=(label:string)=>({prefixLabels:[label],journalLabel:label,exactCopies:true});
  const b12=(receipt:string,copy:string)=>({prefixLabels:[receipt,copy],journalLabel:copy,exactCopies:false});
  const firstReply=wrote(first,1), secondReply=wrote(second,1);
  const initialReplies:RestorePlan['replies']=[
    {label:'first',answer:firstReply,anchor:{generation:1,commit:2},active:'old',...b12('old:write:2','old:write:3')},
    {label:'second',answer:secondReply,anchor:{generation:1,commit:4},active:'old',...b12('old:write:4','old:write:5')},
    {label:'old-status',answer:secondReply,anchor:{generation:1,commit:4},active:'old',...fixed('old:write:5')},
  ];
  if(cut==='refused'){
    for(const label of ['refused-identity','refused-position','refused-source','refused-genesis'])add(label,d,pre,[ca,cc]);
    const f=session(d,1,fresh,3),cf=catalogue(f,1),end=copied(f,1,cf);
    const final=j(1,[],[w1],[a1,a2,anchor(f,1)]);
    add('old:write:6',f,pre,[ca,cc]);
    add('old:write:7',end,final,[ca,cc,cf]);
    add('end',end,final,[ca,cc,cf]);
    return {points,active:1,freshSession:3,replies:[...initialReplies,
      {label:'fresh',answer:wrote(fresh,1),anchor:{generation:1,commit:6},active:'old',...b12('old:write:6','old:write:7')},
      {label:'fresh-status',answer:wrote(fresh,1),anchor:{generation:1,commit:6},active:'old',...fixed('old:write:7')},
    ]};
  }
  const pending=j(2,[i2],[w1],[a1,a2]), witnessed=j(2,[i2],[w1,w2],[a1,a2]);
  const layouts:readonly (readonly [RestoreCut,PhysicalStatePrefix|null,PhysicalStatePrefix|null,JournalView])[]=[
    ['after-intent',null,null,pending],['mid-build',a,null,pending],['before-rename',g2,null,pending],
    ['after-rename',null,g2,pending],['after-witness',null,g2,witnessed],
  ];
  for(const [label,staged,installed,journal] of layouts){
    add(label,d,journal,[ca,cc],staged,installed);
    if(label===cut)break;
  }
  const active= cut==='clean'||cut==='after-rename'||cut==='after-witness'?2:1;
  // At these named mid-installation cuts the Node adapter retains the staged
  // image. It is observed separately and is never treated as active.
  const staged = cut==='mid-build'?a:cut==='before-rename'?g2:null;
  const stable=active===2?witnessed:pending;
  const openedAgain=opening(active===2?g2:d,active,2);
  const freshNumber=active===2?2:3;
  const f=session(openedAgain,active,fresh,freshNumber), cf=catalogue(f,active), end=copied(f,active,cf);
  const activeLabel=active===2?'new':'old';
  const phase=(label:string,p:PhysicalStatePrefix,journal:JournalView,copies:readonly Copy[])=>{
    add(label,active===1?p:d,journal,copies,staged,active===2?p:null);
  };
  // At reopening the journal may add the missing witness. The discarded
  // staged image is observed separately at the cut, not treated as installed.
  const atCut=points.at(-1)!.image;
  points.push({label:'before-reacquire',image:atCut});
  phase('reacquire',active===2?g2:d,stable,[ca,cc]);
  phase(activeLabel+':write:'+openedAgain.head.commit,openedAgain,stable,[ca,cc]);
  phase(activeLabel+':write:'+f.head.commit,f,stable,[ca,cc]);
  const finalJournal=j(2,[i2],active===2?[w1,w2]:[w1],[a1,a2,anchor(f,active)]);
  phase(activeLabel+':write:'+end.head.commit,end,finalJournal,[ca,cc,cf]);
  phase('end',end,finalJournal,[ca,cc,cf]);
  const route=active===2?'installed':'old';
  const fence=cut==='clean'?'after-witness':cut;
  const openedLabel=activeLabel+':write:'+openedAgain.head.commit;
  const freshLabel=activeLabel+':write:'+f.head.commit, endLabel=activeLabel+':write:'+end.head.commit;
  const replies:RestorePlan['replies']=[...initialReplies,
    {label:'fenced-status',answer:gc,active:'old',...fixed(fence)},
    {label:'fenced-resend',answer:gc,active:'old',...fixed(fence)},
    {label:'copied-status',answer:firstReply,anchor:{generation:1,commit:2},active:route,...fixed(openedLabel)},
    {label:'displaced-status',answer:active===2?gc:secondReply,...(active===1?{anchor:{generation:1,commit:4}}:{}),active:route,...fixed(openedLabel)},
    {label:'fresh-unknown',answer:unknown,active:route,...fixed(openedLabel)},
    {label:'fresh',answer:wrote(fresh,active),anchor:{generation:active,commit:f.head.commit},active:route,...b12(freshLabel,endLabel)},
    {label:'fresh-status',answer:wrote(fresh,active),anchor:{generation:active,commit:f.head.commit},active:route,...fixed(endLabel)},
  ];
  return {points,active,freshSession:freshNumber,replies:replies.filter(r=>mode==='live'||!r.label.startsWith('fenced-'))};
}

function eq(a:unknown,b:unknown,id:string,why:string):void {
  try{deepStrictEqual(a,b);}catch{throw new InvariantFailure(id,why);}
}
function raw(p:PhysicalStatePrefix,want:PhysicalStatePrefix,schema:SchemaInvariant,id:string):void {
  const batches=want.commits.filter(c=>c.entries.length).map(c=>({commit:c.commit,entries:['world:session'],moment}));
  const entries=want.commits.flatMap(c=>c.entries).map(e=>({seq:e.seq,signature:'world:session',acts:[]}));
  // This fixture's steward plays no character and reads no patent entries.
  const readable=Object.fromEntries(want.commits.flatMap(c=>c.entries).map(e=>[JSON.parse(e.text).request,[]]));
  checkBook(p.genesis,p.commits,{genesis:want.genesis,batches});
  checkWarrants(p.commits,{players:{},entries});
  checkAudiences(p.commits,{players:{},written:entries.map(e=>({seq:e.seq,audience:{none:true}}))},[]);
  checkSchemaBoundary(schema,{id,commits:p.commits,views:{}},{id,commit:want.head.commit,views:{}});
  foldLedger(decodeLedger(p.commits),{validRecord:r=>schema.validate('urn:atra:zero:crash:record',r).valid,readable});
}
export function checkRestorePoints(actual:readonly RestorePoint[],plan:RestorePlan):void {
  eq(actual.map(x=>x.label),plan.points.map(x=>x.label),'P8-I5','restore physical/journal census differs');
  let previous:JournalView|undefined;
  const schema=new SchemaInvariant();
  for(const [n,point] of actual.entries()){
    const want=plan.points[n]!.image, got=point.image;
    eq(got.old,want.old,'P7-I1','displaced physical history differs at '+point.label);
    eq(got.staged,want.staged,'P7-I1','staged physical history differs at '+point.label);
    eq(got.installed,want.installed,'P7-I1','installed physical history differs at '+point.label);
    eq(got.journal,want.journal,'P8-I5','journal intent, witness or anchor census differs at '+point.label);
    eq(got.copies,want.copies,'P8-I5','checked copy catalogue/bytes differ at '+point.label);
    if(previous!==undefined)checkJournalProgress(previous,got.journal);
    previous=got.journal;
    for(const branch of ['old','staged','installed'] as const){
      const p=got[branch], expected=want[branch];
      if(p!==null&&expected!==null)raw(p,expected,schema,point.label+':'+branch);
    }
    // Before witness an installed image is legal but not yet publishable;
    // never ask the acquisition checker to open the displaced predecessor.
    const active=got.installed??got.old;
    checkJournal(active.genesis,decodeLedger(active.commits),got.journal);
  }
}
export function checkRestoreReplies(actual:readonly ReplyPoint[],plan:RestorePlan):void {
  eq(actual.map(x=>x.label),plan.replies.map(x=>x.label),'P8-I4','restore reply census differs');
  for(const [n,point] of actual.entries()){
    const want=plan.replies[n]!, got=point.image, p=got[want.active];
    eq(point.answer,want.answer,'P8-I4','restore answer differs at '+point.label);
    if(p===null)throw new InvariantFailure('P8-I1','reply has no active physical image');
    // Every reply is evaluated against the appropriate branch's scripted
    // prefix (not a commit at the same number in its displaced predecessor).
    const at=plan.points[point.afterPoint-1];
    if(at===undefined||!want.prefixLabels.includes(at.label))throw new InvariantFailure('P8-I1','reply at wrong physical boundary');
    eq(got.old,at.image.old,'P8-I1','reply changed old physical prefix');
    eq(got.installed,at.image.installed,'P8-I1','reply changed installed physical prefix');
    eq(got.staged,at.image.staged,'P8-I1','reply changed staged physical prefix');
    if(want.anchor!==undefined){
      const {generation,commit}=want.anchor;
      const held=prefix(p.genesis,p.commits.slice(0,commit));
      if(p.head.commit<commit||!got.journal.anchors.some(a=>a.generation===generation&&a.commit===commit&&a.digest===digest('prefix',generation,held)))
        throw new InvariantFailure('P8-I1','session reply precedes exact durable anchor at '+point.label);
      const generationNow=want.active==='installed'?2:1;
      if(!got.journal.witnesses.some(w=>w.generation===generationNow))
        throw new InvariantFailure('P8-I1','reply precedes active witness');
    }
    const after=plan.points.find(x=>x.label===want.journalLabel)!.image;
    eq(got.journal,after.journal,'P8-I5','reply journal differs from independent obligation');
    if(want.exactCopies)eq(got.copies,after.copies,'P8-I1','reply changed checked copies');
    else if(![at.image.copies,after.copies].some(copies=>{try{deepStrictEqual(got.copies,copies);return true;}catch{return false;}}))
      throw new InvariantFailure('P8-I1','reply has unexpected checked copies');
  }
}
