// frozen source and order decomposition. No engine execution or O1 credit.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const read = (name: string) => readFileSync(new URL('../census/m1/' + name, import.meta.url), 'utf8');
const opening = JSON.parse(read('opening-order-frozen.json')) as {positive: {id:string;anchor:string;tails:string[];starts:string[];open:string[];expected:string[];causes:number[]}[];negative:{id:string;anchor:string;predicate:string}[]};
const source47=read('source-part8-opening-order.md');
const source8=read('source-part8-writer-order.md');
const writer=(JSON.parse(read('writer-order-frozen.json')) as {rows:{id:string;anchor:string;owner:string;predicate:string}[]}).rows;
const part8=(JSON.parse(read('part8-fixtures-frozen.json')) as {rows:{id:string;route:string;whatMustHold:string;completeCasePrerequisite?:string}[]}).rows;
function checkOpening(positives:typeof opening.positive, negatives:typeof opening.negative) {
  const ids=['two-tails-reverse-lexical','tail-open-run','two-same-number','first-occasion-run-two','three-open-earlier-life'].map(s=>'P8-47/'+s).sort();
  assert.deepEqual(positives.map(x=>x.id).sort(),ids,'missing §47 positive shape');
  assert.deepEqual(negatives.map(x=>x.id).sort(),['swap-records','wrong-cause','missing-one','missing-all','extra-beside','substitution','unlisted-with-no-tails','duplicate','wrong-kind'].map(s=>'P8-47/'+s).sort(),'missing §47 negative shape');
  for(const x of [...positives,...negatives]) assert(source47.includes(x.anchor),'unbacked §47 clause');
  for(const x of positives){
    const byKey=new Map(x.open.map(r=>[r.split('/')[0],r]));
    assert.equal(byKey.size,x.open.length);
    assert.deepEqual([...new Set(x.starts)].sort(),[...byKey.keys()].sort());
    assert.deepEqual(x.expected,['opening',...x.tails,...x.starts.map(k=>byKey.get(k))],'opening records violate authority');
    assert.deepEqual(x.causes,x.tails.map((_,i)=>i+1),'tail cause not its own position');
  }
}
function checkDesk(data:typeof part8) {
  const wanted:string[]=[];
  for(const k of ['foreign','mismatch']) for(const s of ['open','answered']) for(const life of ['','-after-restart']) wanted.push('P8-L11/'+k+'-'+s+life);
  assert.deepEqual(data.filter(x=>/^P8-L11\/(foreign|mismatch)-/.test(x.id)).map(x=>x.id).sort(),wanted.sort(),'missing named desk order');
  for(const id of ['P8-L4/correction-outbox','P8-L4/amend-second-third-refuse','P8-L4/correction-still-blind-then-opened','P8-L4/correction-later-narrowing']){
    const row=data.find(x=>x.id===id);
    assert(row?.route==='mechanism' && row.completeCasePrerequisite,'absent route counted as full case');
  }
  for(const id of ['P8-L5/opening-idle-twice','P8-L5/opening-pass-running-twice'])assert(data.find(x=>x.id===id)?.route==='base','executable named opening shape omitted');
}
test('frozen adopted opening order: named §47 fixtures and controls, not independent actual execution',()=>checkOpening(opening.positive,opening.negative));
test('frozen named desk orders and writer-order clauses remain distinct',()=>{
  assert(read('source-part8-excerpt.md').includes('open or answered, before or after the restart'));
  checkDesk(part8);
  assert.equal(new Set(writer.map(x=>x.id)).size,writer.length);
  for(const x of writer)assert(source8.includes(x.anchor)&&x.owner==='M1.24G4b'&&x.predicate);
});
test('frozen opening order and desk controls reject omissions, changed order, wrong cause and false base',()=>{
  assert.throws(()=>checkOpening(opening.positive.slice(1),opening.negative),/missing §47 positive/);
  assert.throws(()=>checkOpening(opening.positive,opening.negative.slice(1)),/missing §47 negative/);
  assert.throws(()=>checkOpening(opening.positive.map((x,i)=>i===0?{...x,expected:['opening',...x.tails.slice().reverse()]}:x),opening.negative),/records violate/);
  assert.throws(()=>checkOpening(opening.positive.map((x,i)=>i===0?{...x,causes:[2,1]}:x),opening.negative),/cause not/);
  assert.throws(()=>checkDesk(part8.filter(x=>x.id!=='P8-L11/foreign-open-after-restart')),/missing named desk order/);
  assert.throws(()=>checkDesk(part8.map(x=>x.id==='P8-L4/correction-outbox'?{...x,route:'base'}:x)),/absent route/);
});
