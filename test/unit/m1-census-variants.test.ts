// frozen variant decomposition checks, not engine execution evidence.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const read = (name: string) => readFileSync(new URL('../census/m1/' + name, import.meta.url), 'utf8');
type Row = { id: string; kind: string; owner: string; authority: string; api: string; fixture: string; predicate: string; candidatePart8Links: string[]; later: string | null; credit: string };
const data = (JSON.parse(read('variant-bindings-frozen.json')) as {rows: Row[]}).rows;
const source = read('source-inventory-variants.md');
const p8 = new Set((JSON.parse(read('part8-fixtures-frozen.json')) as {rows:{id:string}[]}).rows.map(x=>x.id));
function check(rows: Row[]) {
  assert.equal(new Set(rows.map(r=>r.id)).size, rows.length, 'duplicate variant fixture');
  const variants = [...source.matchAll(/^\| (V\d+) \|/gm)].map(x=>x[1]).sort();
  assert.deepEqual([...new Set(rows.map(r=>r.id.split('/')[0]))].sort(), variants);
  for (const r of rows) {
    assert(r.owner && r.authority && r.api && r.fixture && r.predicate, 'missing owner or predicate');
    assert.equal(r.credit,'none');
    for (const id of r.candidatePart8Links) assert(p8.has(id),'unknown Part 8 link');
    if(r.kind==='mechanism'||r.kind==='driver'||r.kind==='special-link') assert(/^M1\.24G(?:3a|3b|4a|4b|5)$/.test(r.owner),'missing live gate owner');
    if(r.kind==='later') assert(r.later && /^M[23]$/.test(r.owner));
    if(r.kind==='matrix') assert.equal(r.owner,'M1.25o');
  }
  const expected: string[] = [];
  for (const [role,ops] of [['table',['message','aside']],['steward',['correction','session','release','acknowledgement']]] as const)
    for (const a of ops) for (const b of ops) expected.push('V7/'+role+'-'+a+'-then-'+b);
  assert.deepEqual(rows.filter(r=>/^V7\/(table|steward)-/.test(r.id)).map(r=>r.id).sort(),expected.sort(),'missing ordered operation pair');
  for (const id of ['V1/first-opening-equal','V1/first-opening-overdue','V4/wait-before-notice-tie','V5/owner-auto-recovery','V8/stage-release-per-life','V9/a-closed-b-outstanding','V9/b-closed-a-outstanding',...['owed','running','closed','authorised'].map(s=>'V11/release-'+s)])
    assert(rows.some(r=>r.id===id),'missing required variant: '+id);
  assert.deepEqual(rows.filter(r=>r.kind==='special-link').map(r=>r.id).sort(),['V2/book-damaged','V2/release-missing']);
}
test('frozen inherited variant bindings retain named shapes, routes and candidate links',()=>check(data));
test('frozen variant controls reject missing pair, missing owner, duplicate and missing reverse timer order',()=>{
  assert.throws(()=>check(data.filter(r=>r.id!=='V7/steward-release-then-session')), /ordered operation pair/);
  assert.throws(()=>check(data.map((r,i)=>i===0?{...r,owner:''}:r)), /missing owner/);
  assert.throws(()=>check([...data,data[0]!]), /duplicate/);
  assert.throws(()=>check(data.filter(r=>r.id!=='V4/wait-before-notice-tie')));
});
