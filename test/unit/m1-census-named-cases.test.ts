// WIP: source identity and distinct history-order controls; not execution coverage.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const read=(name:string)=>readFileSync(new URL('../census/m1/'+name,import.meta.url),'utf8');
type Slot={fixture:string;orders:string[]};
type Row={id:string;sourceCase:string;sourceAnchor:string;route:string;owner:string;fixtureAndOrder:string;whatMustHold:string;completeCasePrerequisite?:string};
const plan=JSON.parse(read('named-case-requirements.json')) as {caseRequirements:{case:string;fixtureIds:string[]}[];distinctHistorySlots:Slot[];matrixCoordinates:{fixture:string;coordinates:string}[]};
const rows=(JSON.parse(read('part8-fixtures-draft.json')) as {rows:Row[]}).rows;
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
