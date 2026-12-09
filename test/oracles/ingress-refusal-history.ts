// M1.24oz: actual B20 refusal histories, Part 8 §§4–5, 9, 11, 19,
// 36–43; P7-I1/I3/I8/I12/I13, P4-T17, P8-I1/I4/I5, P9-I1.
// The independent script fixes the seed shape, the write and reply census
// and B20's exact physical suffix. No production writer or fold is used.
import { createHash } from 'node:crypto';
import { deepStrictEqual } from 'node:assert/strict';
import type { PhysicalStatePrefix } from './m1-invariant-gate.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import { checkBook, InvariantFailure } from './book-invariants.ts';
import { checkWarrants, checkAudiences } from './warrant-audience-invariants.ts';
import { SchemaInvariant, checkSchemaBoundary } from './schema-invariants.ts';
import { decodeLedger, foldLedger } from './ledger-invariants.ts';
import { canonical } from './written-ack-vectors.ts';
import type { RefusalObligation } from './refusal-invariants.ts';

type Seed = 'correction' | 'relay' | 'steward';
export interface IngressHistory {
  readonly acquired: PhysicalStatePrefix;
  readonly physical: readonly PhysicalStatePrefix[];
  readonly points: readonly { readonly label: string; readonly prefix: PhysicalStatePrefix }[];
}
const labels = ['before','reply','resend','status','token-mismatch'] as const;
const shapes: Readonly<Record<Seed,readonly (readonly string[])[]>> = {
  correction:[[]], relay:[],
  steward:[['opening'],['run started'],['run ended'],['run started'],['run ended','notice raised']],
};
const sha=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
let schemas:SchemaInvariant|undefined;
function eq(actual:unknown,want:unknown,id:string,why:string):void {
  try { deepStrictEqual(actual,want); }
  catch { throw new InvariantFailure(id,why); }
}
function row(commit:StoredCommit):string {
  return canonical({commit:commit.commit,entries:commit.entries.map(e=>[e.seq,sha(e.text)]),
    records:commit.records.map(r=>sha(r.text))});
}
export function expectedB20(commit:number,at:number,want:RefusalObligation):StoredCommit {
  const {token,generation,sender,operation,payload,reply}=want;
  const records=[
    {text:canonical({kind:'admission',position:{commit,at,n:0},token,generation,sender,operation,
      request:payload,digest:sha(canonical({operation,payload}))})},
    {text:canonical({kind:'receipt',position:{commit,at,n:1},token,generation,as_of:at,answer:'refused',reply})},
  ];
  return {commit,entries:[],records,row:{text:canonical({commit,entries:[],records:records.map(r=>sha(r.text))})}};
}
/** Raw state at each actual boundary. The steward's seed uses real occasions
 * but is a focused fixture, not a complete preparer/delivery conformance case. */
function raw(p:PhysicalStatePrefix,seed:Seed,genesis:string,commit:number,want:RefusalObligation):void {
  const hasSeedEntry=seed==='correction'&&commit>=1;
  const seq=hasSeedEntry?1:0;
  eq(p.head,{commit,seq},'P7-I1','ingress head differs from script');
  eq(p.genesis,genesis,'P7-I1','ingress genesis differs from script');
  const expectedRecords=[...shapes[seed],['admission','receipt']].slice(0,commit);
  eq(p.commits.map(c=>c.records.map(r=>JSON.parse(r.text).kind)),expectedRecords,'P8-I5','ingress record census differs');
  for(const c of p.commits)eq(c.row.text,row(c),'P7-I1','ingress physical row differs');
  checkBook(p.genesis,p.commits,{genesis,batches:hasSeedEntry?[{commit:1,entries:['shown'],
    moment:{day:'1495-09-16',minute:1439}}]:[]});
  checkWarrants(p.commits,{players:{},entries:hasSeedEntry?[{seq:1,signature:'shown',acts:[]}]:[]});
  checkAudiences(p.commits,{players:{},written:hasSeedEntry?[{seq:1,audience:{present:[{who:'lienhart'},{who:'barbara'}]}}]:[]},[]);
  const schema=schemas??=new SchemaInvariant();
  checkSchemaBoundary(schema,{id:'ingress',commits:p.commits,views:{}},{id:'ingress',commit,views:{}});
  foldLedger(decodeLedger(p.commits),{validRecord:r=>schema.validate('urn:atra:zero:crash:record',r).valid,
    readable:commit>shapes[seed].length?{[want.token]:[]}:{}});
}
export function checkIngressHistory(actual:IngressHistory,seed:Seed,genesis:string,want:RefusalObligation):void {
  const n=shapes[seed].length;
  eq(actual.points.map(p=>p.label),labels,'P8-I4','ingress reply boundary census differs');
  eq(actual.physical.map(p=>p.head.commit),Array.from({length:n+1},(_,i)=>i+1),'P8-I1','ingress physical write census differs');
  raw(actual.acquired,seed,genesis,0,want);
  const before=actual.points[0]!.prefix;
  raw(before,seed,genesis,n,want);
  const suffix=expectedB20(n+1,seed==='correction'?1:0,want);
  const final={genesis,head:{commit:n+1,seq:seed==='correction'?1:0},commits:[...before.commits,suffix]};
  for(const [i,p] of actual.physical.entries()){
    raw(p,seed,genesis,i+1,want);
    eq(p.commits,final.commits.slice(0,i+1),'P8-I1','ingress physical prefix differs from exact refusal history');
  }
  for(const p of actual.points.slice(1)){
    eq(p.prefix,final,'P8-I4','ingress reply or replay changes exact refusal history at '+p.label);
    raw(p.prefix,seed,genesis,n+1,want);
  }
}
