// frozen S176 reconciliation, not conformance evidence.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const read = (name: string) => JSON.parse(readFileSync(new URL('../census/m1/' + name, import.meta.url), 'utf8'));
type Fixture = { id: string; owner: string; kind: string; authority: string; api: string; fixture: string; predicate: string; limitation: string; credit: string };
type Binding = { sourceId: string; mechanismIndex: number; authority: string; assertion: string; priorPredicate: string; disposition: string; mechanismIds: string[]; m1Portion: string; completePrerequisite: string; credit: string };
type Mapping = { id: string; authority: string; assertion: string; m1Mechanisms: { fixtureCandidates: string[]; predicate: string; gapReconciliation?: { sourceId: string; mechanismIndex: number; disposition: string } }[] };
const mapping = read('s176-mapping-frozen.json').rows as Mapping[];
const fixtures = read('s176-gap-bindings-frozen.json').mechanisms as Fixture[];
const bindings = read('s176-gap-bindings-frozen.json').bindings as Binding[];
const other = new Set([...read('part1-mechanisms-frozen.json').rows, ...read('part8-fixtures-frozen.json').rows].map((r:{id:string})=>r.id));
function key(id:string, index:number) { return id+'#'+index; }
function check(bs:Binding[], fs:Fixture[]) {
  const gapRows = mapping.flatMap(r=>r.m1Mechanisms.map((m,i)=>({r,m,i})).filter(x=>x.m.fixtureCandidates.length===0));
  const expected = gapRows.map(x=>key(x.r.id,x.i)).sort();
  assert.equal(expected.length,40);
  assert.deepEqual(bs.map(b=>key(b.sourceId,b.mechanismIndex)).sort(),expected,'missing or duplicate S176 gap binding');
  assert.equal(new Set(fs.map(f=>f.id)).size,fs.length,'duplicate supplemental fixture');
  const lookup = new Map(fs.map(f=>[f.id,f]));
  for(const f of fs) {
    assert(f.authority && f.api && f.fixture && f.predicate && f.limitation);
    assert.equal(f.credit,'none');
    assert(['mechanism','focused'].includes(f.kind));
    if(f.kind==='mechanism') assert(/^M1\.24G(?:3a|3b|4a|4b|5)$/.test(f.owner),'missing live owner');
    else assert(['M0','M1.24G3b'].includes(f.owner));
  }
  for(const b of bs) {
    const x=gapRows.find(x=>x.r.id===b.sourceId && x.i===b.mechanismIndex)!;
    assert.deepEqual([b.authority,b.assertion,b.priorPredicate],[x.r.authority,x.r.assertion,x.m.predicate],'changed source assertion');
    assert.deepEqual([x.m.gapReconciliation?.sourceId,x.m.gapReconciliation?.mechanismIndex,x.m.gapReconciliation?.disposition],[b.sourceId,b.mechanismIndex,b.disposition],'missing mapping pointer');
    assert(b.m1Portion && b.completePrerequisite);
    assert.equal(b.credit,'none');
    assert.equal(new Set(b.mechanismIds).size,b.mechanismIds.length);
    for(const id of b.mechanismIds) assert(lookup.has(id)||other.has(id),'unknown mechanism reference');
    if(b.disposition==='mechanism') assert(b.mechanismIds.some(id=>lookup.get(id)?.kind==='mechanism'||other.has(id)),'focused-only evidence cannot bind a mechanism');
    else if(b.disposition==='focused') assert(b.mechanismIds.length>0 && b.mechanismIds.every(id=>lookup.get(id)?.kind==='focused'));
    else {assert.equal(b.disposition,'later-only');assert.deepEqual(b.mechanismIds,[]);}
  }
  assert.deepEqual([...new Set(bs.flatMap(b=>b.mechanismIds).filter(id=>lookup.has(id)))].sort(),[...lookup.keys()].sort(),'orphan supplemental fixture');
}
test('frozen S176 individually reconciles each formerly unbound mechanism without claiming execution',()=>check(bindings,fixtures));
test('frozen S176 rejects omitted binding, false focused substitute, changed assertion and orphan fixture',()=>{
  assert.throws(()=>check(bindings.slice(1),fixtures),/missing or duplicate/);
  assert.throws(()=>check([...bindings,bindings[0]!],fixtures),/missing or duplicate/);
  assert.throws(()=>check(bindings.map((b,i)=>i===0?{...b,mechanismIds:['S176F/warrant-predicate']}:b),fixtures),/focused-only/);
  assert.throws(()=>check(bindings.map((b,i)=>i===0?{...b,assertion:'changed'}:b),fixtures),/changed source assertion/);
  assert.throws(()=>check(bindings,[...fixtures,{...fixtures[0]!,id:'S176M/orphan'}]),/orphan supplemental/);
  assert.throws(()=>check(bindings,fixtures.map((f,i)=>i===0?{...f,owner:'M1.30c'}:f)),/missing live owner/);
});
