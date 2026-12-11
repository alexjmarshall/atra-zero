// frozen: source identity and distinct history-order controls; not execution coverage.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const read=(name:string)=>readFileSync(new URL('../census/m1/'+name,import.meta.url),'utf8');
type Slot={fixture:string;orders:string[]};
type Row={id:string;sourceCase:string;sourceAnchor:string;route:string;owner:string;fixtureAndOrder:string;whatMustHold:string;completeCasePrerequisite?:string};
const plan=JSON.parse(read('named-case-requirements.json')) as {caseRequirements:{case:string;fixtureIds:string[]}[];distinctHistorySlots:Slot[];matrixCoordinates:{fixture:string;coordinates:string}[]};
const rows=(JSON.parse(read('part8-fixtures-frozen.json')) as {rows:Row[]}).rows;
const source=read('source-part8-excerpt.md');
const sorted=(v:string[])=>[...v].sort();
function check(actual:Row[],slots:Slot[]=plan.distinctHistorySlots){
  const sourceCases=[...source.matchAll(/^\| (P8-L\d+) \|/gm)].map(m=>m[1]!);
  assert.deepEqual(sorted(plan.caseRequirements.map(c=>c.case)),sorted(sourceCases),'unmapped source case');
  const expected=plan.caseRequirements.flatMap(c=>c.fixtureIds);
  assert.equal(new Set(expected).size,expected.length);
  assert.deepEqual(sorted(actual.map(a=>a.id)),sorted(expected),'missing, duplicate or unexpected named fixture/order');
  const slotMap=new Map(slots.map(s=>[s.fixture,s]));
  assert.equal(slotMap.size,slots.length);
  assert.deepEqual(sorted([...slotMap.keys()]),sorted(plan.distinctHistorySlots.map(s=>s.fixture)),'missing or unexpected multi-history fixture');
  const executionIds:string[]=[];
  for(const a of actual){
    const sourceRow=source.split('\n').find(l=>l.startsWith('| '+a.sourceCase+' |'));
    assert(sourceRow?.includes(a.sourceAnchor),'authority clause missing');
    assert(a.id===a.sourceCase+'/'+a.fixtureAndOrder&&a.whatMustHold&&a.owner);
    assert(['base','special','mechanism','later'].includes(a.route));
    if(a.route==='mechanism'||a.route==='later')assert(a.completeCasePrerequisite,'missing later predicate boundary');
    if(a.id.startsWith('P8-L2/damage-')||a.id==='P8-L2/release-missing')assert.equal(a.route,'special','special oracle cannot become base');
    const s=slotMap.get(a.id);
    if(s)assert.deepEqual(sorted(s.orders),sorted(plan.distinctHistorySlots.find(x=>x.fixture===a.id)!.orders),'missing or duplicate distinct history order');
    if(a.route!=='later')executionIds.push(...(s?.orders??['own']).map(order=>a.id+'#'+order));
  }
  assert.equal(new Set(executionIds).size,executionIds.length,'one history claimed twice');
  for(const m of plan.matrixCoordinates)assert(actual.some(a=>a.id===m.fixture)&&m.coordinates);
  return executionIds;
}
test('named Part 8 source cases require every fixture/order and distinct history slot',()=>{check(rows);});
test('named case controls catch omission even where the manifest member stays represented',()=>{
  for(const id of ['P8-L11/mismatch-answered-after-restart','P8-L13/concurrent-barbara-then-lienhart','P8-L2/damage-glance-finding-receipt-later-commit','P8-L4/unknown-players-ba']){
    assert.throws(()=>check(rows.filter(r=>r.id!==id)),/missing, duplicate/);
  }
  assert.throws(()=>check([...rows,rows[0]!]),/missing, duplicate/);
  assert.throws(()=>check(rows.map(r=>r.id==='P8-L2/release-missing'?{...r,route:'base'}:r)),/special oracle/);
  assert.throws(()=>check(rows,plan.distinctHistorySlots.map(s=>s.fixture==='P8-L8/same-book-two-release-histories'?{...s,orders:s.orders.slice(0,1)}:s)),/distinct history/);
});


/* Round 1: source-side reconciliation, not a census-derived expectation.
 * The clause interpretation is independently reviewable and frozen by the designer.
 */
type Disposition='fixture'|'outcome-predicate'|'later'|'context'|'writer-order'|'writer-and-fixture'|'opening-vector';
type SourceClause={key:string;text:string;disposition:Disposition;laterMilestone?:'M3';fixtures?:string[];writer?:string[];opening?:string[];note:string};
type SourceContract={clauses:SourceClause[];writerClauses:SourceClause[];openingClauses:SourceClause[];distinctHistorySlots:Slot[];matrixCoordinates:typeof plan.matrixCoordinates;writerExpected:{id:string;plannedExecutionIds:string[]}[];openingPositive:string[];openingNegative:string[]};
const authority=JSON.parse(read('part8-source-contract.json')) as SourceContract;
const domain=JSON.parse(read('domain-census-frozen.json')) as {plannedExecutions:{id:string;fixture:string}[];physicalHistoryCount:number};
const writer=JSON.parse(read('writer-order-frozen.json')) as {rows:{id:string;plannedExecutionIds:string[]}[]};
const opening=JSON.parse(read('opening-order-frozen.json')) as {positive:{id:string}[];negative:{id:string}[]};
function sourceSplit(s:string):string[]{
  let depth=0,start=0;const a:string[]=[];
  for(let i=0;i<s.length;i++){if(s[i]==='(')depth++;if(s[i]===')')depth--;if(s[i]===';'&&depth===0){a.push(s.slice(start,i).trim());start=i+1;}}
  a.push(s.slice(start).trim());return a;
}
function sourceLines(s:string):string[]{return s.split('\n').map(x=>x.trim()).filter(x=>x&&!x.startsWith('#')&&x!=='---'&&!x.startsWith('|---'));}
function sourceCases(){
  const out:{key:string;text:string}[]=[];
  for(const line of source.split('\n').filter(x=>/^\| P8-L\d+ \|/.test(x))){
    const [,id,scenario,outcome]=line.split('|').map(x=>x.trim());
    assert(id&&scenario&&outcome);
    sourceSplit(scenario).forEach((text,i)=>out.push({key:id+'/scenario/'+(i+1),text}));
    out.push({key:id+'/outcome',text:outcome});
  }
  return out;
}
// Exceptional non-history dispositions come from the source's structure and explicit M3 clause,
// not from whether the proposed contract happens to have an empty list. The two mixed obligations
// are separately identified; the source interpretation remains subject to the designer's freeze.
function expectedDisposition(key:string):Disposition {
  if(key==='P8-L3/scenario/13')return 'later';
  if(key==='P8-L4/outcome')return 'fixture'; // the repeated acknowledgement also needs a history
  if(key.endsWith('/outcome'))return 'outcome-predicate';
  if(key.startsWith('P8-L'))return 'fixture';
  if(key==='P8-8/clause/1')return 'writer-and-fixture';
  if(key.startsWith('P8-8/'))return ['P8-8/clause/9','P8-8/clause/10'].includes(key)?'context':'writer-order';
  assert(key.startsWith('P8-47/'),'unknown source clause section');
  return [1,2,3,10,11,12,13,14].some(i=>key==='P8-47/clause/'+i)?'context':'opening-vector';
}
// Designer-frozen multiplicities from the independently approved 063774b contract.
// A required single binding defaults to one; every reviewed multi-binding has its exact count.
const expectedMultiBindingCounts:Record<string,number>={
  "P8-L2/scenario/6/fixtures": 2,
  "P8-L2/scenario/10/fixtures": 4,
  "P8-L2/scenario/12/fixtures": 2,
  "P8-L2/scenario/15/fixtures": 3,
  "P8-L2/scenario/16/fixtures": 2,
  "P8-L2/scenario/17/fixtures": 2,
  "P8-L3/scenario/11/fixtures": 4,
  "P8-L3/scenario/12/fixtures": 2,
  "P8-L4/scenario/5/fixtures": 4,
  "P8-L4/scenario/10/fixtures": 2,
  "P8-L4/scenario/11/fixtures": 2,
  "P8-L4/scenario/14/fixtures": 3,
  "P8-L4/scenario/16/fixtures": 2,
  "P8-L4/scenario/17/fixtures": 2,
  "P8-L4/scenario/18/fixtures": 2,
  "P8-L4/scenario/19/fixtures": 2,
  "P8-L4/scenario/20/fixtures": 2,
  "P8-L4/scenario/21/fixtures": 2,
  "P8-L4/scenario/24/fixtures": 2,
  "P8-L5/scenario/3/fixtures": 2,
  "P8-L5/scenario/4/fixtures": 2,
  "P8-L6/scenario/2/fixtures": 5,
  "P8-L6/scenario/3/fixtures": 6,
  "P8-L6/scenario/6/fixtures": 5,
  "P8-L8/scenario/7/fixtures": 2,
  "P8-L8/scenario/9/fixtures": 2,
  "P8-L9/scenario/1/fixtures": 5,
  "P8-L9/scenario/5/fixtures": 3,
  "P8-L11/scenario/2/fixtures": 6,
  "P8-L11/scenario/3/fixtures": 4,
  "P8-L11/scenario/4/fixtures": 11,
  "P8-L12/scenario/5/fixtures": 4,
  "P8-L13/scenario/4/fixtures": 2,
  "P8-8/clause/2/writer": 2,
  "P8-8/clause/3/writer": 2,
  "P8-8/clause/4/writer": 2,
  "P8-8/clause/5/writer": 2,
  "P8-8/clause/7/writer": 6,
  "P8-47/clause/4/opening": 5,
  "P8-47/clause/5/opening": 5,
  "P8-47/clause/6/opening": 2,
  "P8-47/clause/7/opening": 4,
  "P8-47/clause/8/opening": 9,
  "P8-47/clause/9/opening": 3,
  "P8-47/clause/15/opening": 14,
  "P8-47/clause/21/opening": 2,
  "P8-47/clause/22/opening": 2,
  "P8-47/clause/23/opening": 3,
  "P8-47/clause/26/opening": 14
};
function checkDisposition(x:SourceClause){
  const kind=expectedDisposition(x.key);
  assert.equal(x.disposition,kind,'source clause disposition: '+x.key);
  assert.equal(x.laterMilestone,kind==='later'?'M3':undefined,'source clause milestone: '+x.key);
  if(kind==='later')assert(x.text.includes('(M3)'),'source later milestone absent');
  const required={fixtures:kind==='fixture'||kind==='writer-and-fixture',
    writer:kind==='writer-order'||kind==='writer-and-fixture',opening:kind==='opening-vector'};
  for(const field of ['fixtures','writer','opening'] as const){
    const links=x[field]??[];
    assert(Array.isArray(links)&&links.every(v=>typeof v==='string'&&v.length>0),'source clause binding type: '+x.key);
    assert.equal(links.length>0,required[field],'source clause binding: '+x.key+' '+field);
    assert.equal(new Set(links).size,links.length,'source clause duplicate binding: '+x.key+' '+field);
    assert.equal(links.length,expectedMultiBindingCounts[x.key+'/'+field]??(required[field]?1:0),'source clause binding count: '+x.key+' '+field);
  }
}
function checkSource(p=plan,actual=rows,d=domain,w=writer,o=opening,c=authority){
  const anchor=(a:SourceClause[],expected:{key:string;text:string}[])=>{
    assert.deepEqual(a.map(({key,text})=>({key,text})),expected,'source clause omission or change');
    assert(a.every(x=>x.note.trim()),'missing clause disposition');
    for(const x of a)checkDisposition(x);
  };
  anchor(c.clauses,sourceCases());
  anchor(c.writerClauses,sourceLines(read('source-part8-writer-order.md')).map((text,i)=>({key:'P8-8/clause/'+(i+1),text})));
  anchor(c.openingClauses,sourceLines(read('source-part8-opening-order.md')).map((text,i)=>({key:'P8-47/clause/'+(i+1),text})));
  const expected=sorted([...new Set([...c.clauses,...c.writerClauses].flatMap(x=>x.fixtures??[]))]);
  assert.deepEqual(sorted(actual.map(x=>x.id)),expected,'source fixture omission');
  assert.deepEqual(sorted(p.caseRequirements.flatMap(x=>x.fixtureIds)),expected,'source plan omission');
  assert.deepEqual(p.distinctHistorySlots,c.distinctHistorySlots,'source order omission');
  assert.deepEqual(p.matrixCoordinates,c.matrixCoordinates,'source matrix coordinate omission');
  const sm=new Map(c.distinctHistorySlots.map(x=>[x.fixture,x.orders]));
  const histories=sorted(actual.filter(x=>x.route!=='later').flatMap(x=>(sm.get(x.id)??['own']).map(order=>x.id+'#'+order)));
  assert.deepEqual(sorted(d.plannedExecutions.filter(x=>x.fixture.startsWith('P8-L')).map(x=>x.id)),histories,'source execution omission');
  assert.deepEqual(sorted([...new Set(c.writerClauses.flatMap(x=>x.writer??[]))]),sorted(c.writerExpected.map(x=>x.id)),'writer clause linkage');
  assert.deepEqual(w.rows.map(({id,plannedExecutionIds})=>({id,plannedExecutionIds})),c.writerExpected,'source writer order omission');
  for(const x of c.writerExpected.flatMap(x=>x.plannedExecutionIds))assert(d.plannedExecutions.some(e=>e.id===x),'source writer execution omission');
  assert.deepEqual(sorted([...new Set(c.openingClauses.flatMap(x=>x.opening??[]))]),sorted([...c.openingPositive,...c.openingNegative]),'opening clause linkage');
  assert.deepEqual(o.positive.map(x=>x.id),c.openingPositive,'source opening positive omission');
  assert.deepEqual(o.negative.map(x=>x.id),c.openingNegative,'source opening refusal omission');
}
test('source-side Part 8 clause reconciliation survives coordinated census changes',()=>{
  checkSource();
  for(const id of ['P8-L3/wrong-character-before-quotation','P8-L4/session-refused-between-valid']){
    const p={...plan,caseRequirements:plan.caseRequirements.map(x=>({...x,fixtureIds:x.fixtureIds.filter(v=>v!==id)}))};
    const d={...domain,plannedExecutions:domain.plannedExecutions.filter(x=>x.fixture!==id),physicalHistoryCount:domain.physicalHistoryCount-1};
    assert.throws(()=>checkSource(p,rows.filter(x=>x.id!==id),d),/source fixture omission/);
  }
  const fixture='P8-L8/same-book-two-release-histories';
  const p={...plan,distinctHistorySlots:plan.distinctHistorySlots.map(x=>x.fixture===fixture?{...x,orders:x.orders.slice(0,1)}:x)};
  const d={...domain,plannedExecutions:domain.plannedExecutions.filter(x=>x.id!==fixture+'#withheld-after-correction'),physicalHistoryCount:domain.physicalHistoryCount-1};
  assert.throws(()=>checkSource(p,rows,d),/source order omission/);
  assert.throws(()=>checkSource({...plan,matrixCoordinates:plan.matrixCoordinates.slice(1)}),/source matrix coordinate omission/);
  assert.throws(()=>checkSource(plan,rows,domain,{rows:writer.rows.slice(1)}),/source writer order omission/);
  assert.throws(()=>checkSource(plan,rows,domain,writer,{...opening,negative:opening.negative.slice(1)}),/source opening refusal omission/);
  assert.throws(()=>checkSource(plan,rows,domain,writer,opening,{...authority,clauses:authority.clauses.slice(1)}),/source clause omission/);
});

test('source clause dispositions prevent coordinated omission from the contract itself',()=>{
  const change=(group:'clauses'|'writerClauses'|'openingClauses',key:string,patch:Partial<SourceClause>):SourceContract=>
    ({...authority,[group]:authority[group].map(x=>x.key===key?{...x,...patch}:x)});
  const id='P8-L7/fresh-ask-still-waiting',key='P8-L7/scenario/5';
  const p={...plan,caseRequirements:plan.caseRequirements.map(x=>({...x,fixtureIds:x.fixtureIds.filter(v=>v!==id)}))};
  const d={...domain,plannedExecutions:domain.plannedExecutions.filter(x=>x.fixture!==id),physicalHistoryCount:domain.physicalHistoryCount-1};
  const a=rows.filter(x=>x.id!==id);
  assert.throws(()=>checkSource(p,a,d,writer,opening,change('clauses',key,{fixtures:[]})),/source clause binding/);
  assert.throws(()=>checkSource(p,a,d,writer,opening,change('clauses',key,{fixtures:[],disposition:'context'})),/source clause disposition/);
  assert.throws(()=>checkSource(p,a,d,writer,opening,change('clauses',key,{fixtures:[],disposition:'later',laterMilestone:'M3'})),/source clause disposition/);
  // Apply the same removal at every required clause link, including each mixed obligation and
  // the explicit scenario in L4's outcome. A shared binding surviving elsewhere is not enough.
  for(const group of ['clauses','writerClauses','openingClauses'] as const){
    for(const clause of authority[group]){
      for(const field of ['fixtures','writer','opening'] as const){
        if(!clause[field]?.length)continue;
        const changed=change(group,clause.key,{[field]:[]});
        assert.throws(()=>checkSource(plan,rows,domain,writer,opening,changed),/source clause binding/);
        const disguised=change(group,clause.key,{[field]:[],disposition:'context'});
        assert.throws(()=>checkSource(plan,rows,domain,writer,opening,disguised),/source clause disposition/);
      }
    }
  }
  assert.throws(()=>checkSource(plan,rows,domain,writer,opening,change('clauses','P8-L3/scenario/13',{laterMilestone:undefined})),/source clause milestone/);
});

// N4: delete one fixture while retaining another and adjust every downstream census count.
test('frozen multi-fixture binding counts reject the coordinated L3 tap omission',()=>{
  const key='P8-L3/scenario/12', id='P8-L3/tap-alone-waits-other';
  const c={...authority,clauses:authority.clauses.map(x=>x.key===key?{...x,fixtures:x.fixtures!.filter(v=>v!==id)}:x)};
  const p={...plan,caseRequirements:plan.caseRequirements.map(x=>({...x,fixtureIds:x.fixtureIds.filter(v=>v!==id)}))};
  const d={...domain,plannedExecutions:domain.plannedExecutions.filter(x=>x.fixture!==id),physicalHistoryCount:domain.physicalHistoryCount-1};
  assert.throws(()=>checkSource(p,rows.filter(x=>x.id!==id),d,writer,opening,c),/source clause binding count: P8-L3\/scenario\/12 fixtures/);
  for(const x of [...authority.clauses,...authority.writerClauses,...authority.openingClauses])for(const field of ['fixtures','writer','opening'] as const){
    const links=x[field]??[];
    if(links.length>1)for(const v of links)assert.throws(()=>checkDisposition({...x,[field]:links.filter(y=>y!==v)}),/source clause binding count/);
  }
});
