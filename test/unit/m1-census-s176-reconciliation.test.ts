// frozen S176 disposition: checks exact source identities and honest classification; not whole O1 acceptance.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const read = (name:string) => readFileSync(new URL('../census/m1/'+name,import.meta.url),'utf8');
type Fixture = {id:string;kind?:string;route?:string;owner:string;authority?:string;api?:string;fixture?:string;predicate?:string;limitation?:string;credit?:string};
type Resolution = {id:string;sourceOrdinal:number;completeCase:{milestone:string;prerequisite:string;assertion:string;priorProposedMilestone:string};m1:{kind:string;links:string[];why:string};credit:string};
const doc=JSON.parse(read('s176-reconciliation-frozen.json')) as {rows:Resolution[];mechanisms:Fixture[]};
const getRows=(name:string,key='rows'):Fixture[]=>JSON.parse(read(name))[key] as Fixture[];
const external=[...getRows('part1-mechanisms-frozen.json'),...getRows('part8-fixtures-frozen.json'),...getRows('variant-bindings-frozen.json'),...getRows('s176-gap-bindings-frozen.json','mechanisms')];
const own=read('source-s176.csv').trimEnd().split('\n').slice(1).map(l=>[...l.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(m=>m[1]!.replace(/""/g,'"'))).filter(c=>c[2]==='own');
const isMechanism=(x:Fixture)=>x.kind==='mechanism'||['mechanism','base','special'].includes(x.route??'');
function check(rows:Resolution[], supplemental:Fixture[]){
  assert.equal(own.length,208);
  assert.deepEqual(rows.map(r=>r.id).sort(),own.map(c=>c[0]).sort(),'missing or duplicate S176 source disposition');
  const fixtures=[...external,...supplemental];
  const known=new Map(fixtures.map(f=>[f.id,f]));
  assert.equal(known.size,fixtures.length,'duplicate candidate identity');
  const used=new Set<string>();
  for(const x of rows){
    const source=own[x.sourceOrdinal];
    assert(source && source[0]===x.id && source[5]===x.completeCase.assertion,'changed source assertion');
    assert(/^M[0-5]$/.test(x.completeCase.milestone)&&x.completeCase.prerequisite&&x.m1.why,'missing prerequisite or rationale');
    assert.equal(x.credit,'none');
    assert.equal(new Set(x.m1.links).size,x.m1.links.length,'duplicate candidate link');
    const links=x.m1.links.map(id=>{const f=known.get(id);assert(f,'unknown candidate '+id);used.add(id);return f;});
    if(x.m1.kind==='mechanism'){
      assert(links.some(isMechanism),'reference/focused-only substitution');
      for(const f of links.filter(isMechanism))assert(/^M1\.24G(?:3a|3b|4a|4b|5)$/.test(f.owner),'missing live mechanism owner');
    }else if(x.m1.kind==='focused') assert(links.length>0&&links.every(f=>f.kind==='focused'),'wrong focused classification');
    else {assert.equal(x.m1.kind,'later-only');assert.equal(links.length,0,'later-only row claims a mechanism');}
    if(x.completeCase.milestone==='M1')assert.equal(x.m1.kind,'mechanism','M1 actual case lacks mechanism owner');
    if(x.completeCase.milestone==='M0')assert.equal(x.m1.kind,'focused','prior primitive not a gated history');
  }
  for(const f of supplemental){assert(used.has(f.id),'unbound supplemental mechanism '+f.id);assert(f.authority&&f.api&&f.fixture&&f.predicate&&f.limitation&&f.credit==='none');}
  const byOrdinal=(n:number)=>rows.find(x=>x.sourceOrdinal===n)!;
  for(const n of [95,107,136,176])assert(byOrdinal(n).m1.links.includes('S176M/fresh-party-gate'),'foreign token is not a fresh role gate');
  for(const n of [119,171])assert(byOrdinal(n).m1.links.includes('S176M/two-keyed-findings'),'two keys require independent keyed settlement');
  for(const n of [203,206])assert(byOrdinal(n).m1.links.includes('S176M/close-entry-projection'),'correction ack is not a close read');
  assert(byOrdinal(170).m1.links.includes('S176M/next-disconnect-orders'),'missing no-resend order');
  assert.equal(byOrdinal(17).completeCase.milestone,'M0');
  assert.equal(byOrdinal(205).completeCase.milestone,'M1');
  assert.equal(byOrdinal(139).completeCase.milestone,'M3','registration draw failure not a store write');
}
test('frozen S176 disposition covers all source assertions and proposed live mechanisms',()=>check(doc.rows,doc.mechanisms));
test('frozen S176 reconciliation rejects omission, duplicated source, altered assertion and focused substitute',()=>{
  assert.throws(()=>check(doc.rows.slice(1),doc.mechanisms),/missing or duplicate/);
  assert.throws(()=>check([...doc.rows,doc.rows[0]!],doc.mechanisms),/missing or duplicate/);
  assert.throws(()=>check(doc.rows.map((x,i)=>i===0?{...x,completeCase:{...x.completeCase,assertion:'changed'}}:x),doc.mechanisms),/changed source/);
  assert.throws(()=>check(doc.rows.map(x=>x.sourceOrdinal===0?{...x,m1:{...x.m1,links:['S176F/julian-easter']}}:x),doc.mechanisms),/focused-only/);
  assert.throws(()=>check(doc.rows.map(x=>x.sourceOrdinal===119?{...x,m1:{...x.m1,links:['P8-L7/finding-committed-before-reply']}}:x),doc.mechanisms),/two keys|unbound/);
  assert.throws(()=>check(doc.rows,doc.mechanisms.map(x=>x.id==='S176M/bond-fixed-fields'?{...x,owner:'M1.30c'}:x)),/missing live mechanism owner/);
});
