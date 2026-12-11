// frozen O1 composite source and execution identity validation. No coverage status asserted.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
const read=(name:string)=>readFileSync(new URL('../census/m1/'+name,import.meta.url),'utf8');
const json=<T>(name:string)=>JSON.parse(read(name)) as T;
const sort=(x:string[])=>[...x].sort();
const same=(a:string[],b:string[],msg:string)=>assert.deepEqual(sort(a),sort(b),msg);
const live=(owner:string|null)=>!!owner&&/^M1\.24G(?:3a|3b|4a|4b|5)$/.test(owner);
type Member={milestone:string;needs?:string[];status?:string};
type Manifest={id:string;mechanism:{due:string}|null;run?:Member;members?:Record<string,Member>};
type Fixture={id:string;route?:string;kind?:string;owner:string;manifestIds?:string[];completeCasePrerequisite?:string};
type Binding={id:string;approvedClass:string;sourceScope:string;route:string;owner:string|string[]|null;fixtures:string[];completeCaseMilestone:string|null;prerequisites:string[];m1Predicates?:string[];credit:string};
type Exec={id:string;fixture:string;order:string;kind:string;owner:string;disposition:string;credit:string;actualHistoryId:string};
type Site={id:string;line:number;anchor:string;owner:string;kind:string;disposition:string;fixtureIdentity:{sourceRegistration:string;titleExpression:string;instance:string}};
type Driver={path:string;blob:string;family:string;owner:string;reason:string;sites:Site[]};
type Own={id:string;completeCase:{milestone:string;assertion:string;prerequisite:string};m1:{kind:string;links:string[];why:string}};
const census=json<{manifestRows:Binding[];setup:Fixture[];ownCompleteCases:Fixture[];plannedExecutions:Exec[];compatibleBindings:{obligation:string;execution:string;reason:string}[];physicalHistoryCount:number;sourceControlExclusions:{path:string;reason:string}[];censusOnlyTestFiles:string[];baselineTestFileAudit:{pin:string;paths:string[];rule:string}}>('domain-census-frozen.json');
const manifest=json<{rows:Manifest[]}>('source-manifest.json').rows;
const approved=json<{manifestProjection:{id:string;approvedClass:string;approvedOwner:string|null}[]}>('intake.json').manifestProjection;
const laterSource=json<{laterFamilyMembers:{id:string;completeCaseMilestone:string;prerequisites:string[];m1Mechanism:{owner:string;predicate:string}[]}[]}>('later-and-variants-frozen.json').laterFamilyMembers;
const routes:Record<string,string>={"M1 mechanism, full case M4":"owned-history","invariant":"common-invariant-gate","base scenario":"owned-history","special oracle (restore, copy)":"owned-history","special oracle (damage, missing release)":"owned-history","matrix":"matrix","broken engine":"broken-engine","passed":"prior-passed-control"};
const index=json<{checks:{id:string}[]}>('source-index.json').checks;
const named=json<{caseRequirements:{case:string;fixtureIds:string[]}[];distinctHistorySlots:{fixture:string;orders:string[]}[]}>('named-case-requirements.json');
const p1=json<{rows:Fixture[]}>('part1-mechanisms-frozen.json').rows;
const p8=json<{rows:Fixture[]}>('part8-fixtures-frozen.json').rows;
const variants=json<{rows:Fixture[]}>('variant-bindings-frozen.json').rows;
const s176=json<{rows:Own[];mechanisms:Fixture[]}>('s176-reconciliation-frozen.json');
const gap=json<{mechanisms:Fixture[]}>('s176-gap-bindings-frozen.json').mechanisms;
const drivers=json<{files:Driver[];pin:string}>('actual-driver-catalogue-frozen.json');
const sourceOwn=read('source-s176.csv').trimEnd().split('\n').slice(1).map(l=>[...l.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(m=>m[1]!.replace(/""/g,'"'))).filter(c=>c[2]==='own');
const known=new Map([...p1,...p8,...variants,...gap,...s176.mechanisms,...census.setup,...census.ownCompleteCases].map(x=>[x.id,x]));
function expectedManifest(){
  same(manifest.map(x=>x.id),index.map(x=>x.id),'manifest/index disagreement');
  const current:string[]=[],later:string[]=[];
  for(const m of manifest){
    if(m.members){for(const [k,v] of Object.entries(m.members)){
      if(v.milestone==='M1')current.push(m.id+'/'+k);
      else if(m.mechanism?.due==='M1')later.push(m.id+'/'+k);
    }}else if(m.run?.milestone==='M1'||m.mechanism?.due==='M1')current.push(m.id);
  }
  return {current,later};
}
const actual=(f:Fixture)=>['base','mechanism','special'].includes(f.route??'')||['mechanism','clean base','B0 setup'].includes(f.kind??'');
function checkBindings(bindings:Binding[],own:Own[]){
  const expected=expectedManifest();
  same(bindings.filter(x=>x.sourceScope==='M1 projection').map(x=>x.id),expected.current,'M1 projection omitted/duplicated');
  same(bindings.filter(x=>x.sourceScope==='later member of M1-mechanism family').map(x=>x.id),expected.later,'later family omitted/duplicated');
  assert.equal(bindings.length,expected.current.length+expected.later.length);
  for(const b of bindings){
    if(b.sourceScope==='M1 projection'){
      const a=approved.find(x=>x.id===b.id);
      assert(a&&b.approvedClass===a.approvedClass&&b.route===routes[a.approvedClass],'changed approved route '+b.id);
      assert.equal(b.owner,a.approvedOwner==='M1.24G3'?g3Owner(b.id):a.approvedOwner,'changed approved owner '+b.id);
    }else{
      const a=laterSource.find(x=>x.id===b.id);
      assert(a,'unknown later source '+b.id);
      assert.equal(b.route,a.m1Mechanism.length?'owned-mechanism-and-later-complete':'later-only','discarded later member mechanism '+b.id);
      assert.equal(b.completeCaseMilestone,a.completeCaseMilestone);
      assert.deepEqual(b.prerequisites,a.prerequisites);
      assert.deepEqual(b.m1Predicates,a.m1Mechanism.map(x=>x.predicate),'discarded M1 predicate '+b.id);
    }
    const fs=b.fixtures.map(id=>{const f=known.get(id);assert(f,'unknown fixture '+id);return f;});
    const required=[...p1,...p8].filter(f=>f.id===b.id||f.manifestIds?.includes(b.id)).map(f=>f.id);
    for(const id of required)assert(b.fixtures.includes(id),'missing linked fixture '+id);
    if(b.route==='owned-history'||b.route==='owned-mechanism-and-later-complete'){
      assert(fs.some(actual),'reference-only substitution '+b.id);
      const os=Array.isArray(b.owner)?b.owner:[b.owner];assert(os.length&&os.every(live),'missing live owner '+b.id);
      for(const f of fs.filter(actual))assert(live(f.owner),'fixture has no live owner '+f.id);
    }
    if(b.route==='later-only'||b.route==='owned-mechanism-and-later-complete')assert(b.completeCaseMilestone&&b.completeCaseMilestone!=='M1'&&b.prerequisites.length,'missing later prerequisite '+b.id);
    if(b.route==='matrix')assert.equal(b.owner,'M1.25o');
    if(b.route==='broken-engine')assert.equal(b.owner,'M1.26o');
    if(b.route==='common-invariant-gate')assert.equal(b.owner,'M1.24G6');
    if(b.route!=='prior-passed-control')assert.equal(b.credit,'none');
  }
  same(own.map(x=>x.id),sourceOwn.map(c=>c[0]!),'S176 own assertion omitted/duplicated');
  for(const x of own){
    assert(x.completeCase.prerequisite&&x.m1.why);
    if(x.m1.kind==='mechanism')assert(x.m1.links.some(id=>{const f=known.get(id);return f&&actual(f)&&live(f.owner);}), 'S176 reference-only substitution '+x.id);
  }
}
const extraSlots:Record<string,string[]>={
'P1-B1':['typed-write-refusal','existing-record-void-correction'],
'S176M/prepared-dispatch-atomic':['dated-missing-option-weights','invalid-presence'],
'S176M/bond-fixed-fields':['two-distinct-bonds'],
'S176M/two-keyed-findings':['one-then-other']
};
function checkCompleteCases(cases=census.ownCompleteCases,setup=census.setup){
  const expected=s176.rows.filter(x=>x.completeCase.milestone==='M1'||x.completeCase.milestone==='M0');
  same(cases.map(x=>x.id),expected.map(x=>'S157:'+x.id),'missing or duplicate S176 complete case');
  for(const x of expected){
    const c=cases.find(z=>z.id==='S157:'+x.id)!;
    if(x.completeCase.milestone==='M1')assert(c.kind==='clean base'&&live(c.owner),'M1 complete case lacks base owner');
    else assert(c.kind==='prior primitive; zero engine boundaries'&&c.owner==='M0','wrong prior primitive route');
  }
  same(setup.map(x=>x.id),['B0/setup-memory','B0/setup-node'],'missing B0 adapter setup');
  for(const x of setup)assert(x.kind==='B0 setup'&&live(x.owner));
}
function expectedExecutions(){
  const slots=new Map(named.distinctHistorySlots.map(x=>[x.fixture,x.orders]));
  const list=[...p8.filter(x=>x.route!=='later'),...p1,...variants.filter(x=>x.kind==='mechanism'),...gap.filter(x=>x.kind==='mechanism'),...s176.mechanisms.filter(x=>x.kind==='mechanism'),...census.setup,...census.ownCompleteCases.filter(x=>x.kind==='clean base')];
  return list.flatMap(x=>(slots.get(x.id)??extraSlots[x.id]??['own']).map(order=>x.id+'#'+order));
}
// Reviewed whole-predicate compatibility only: no sharing by common owner or similar name.
const allowedSharing=[
  [
    "V7/table-message-then-message#own",
    "P8-L3/two-messages-in-flight#own"
  ],
  [
    "V7/table-message-then-aside#own",
    "P8-L3/same-words-message-then-aside#own"
  ],
  [
    "V7/table-aside-then-message#own",
    "P8-L3/same-words-aside-then-message#own"
  ],
  [
    "V11/restored-notice-identity#own",
    "P8-L4/restore-notice-identities#own"
  ],
  [
    "S157:test/e2a-files.test.ts:11#own",
    "P8-L9/committed-book-reopened#own"
  ],
  [
    "S157:test/e2a-keys.test.ts:41#own",
    "P8-L9/message-commit-reply-lost#own"
  ],
  [
    "S176M/blind-distinct-salts#own",
    "S157:test/store.test.ts:133#own"
  ]
];
function checkExecutions(execs:Exec[],sharing=census.compatibleBindings){
  same(sharing.map(x=>x.obligation+' => '+x.execution),allowedSharing.map(x=>x[0]+' => '+x[1]),'incompatible fixture/order sharing');
  same(execs.map(x=>x.id),expectedExecutions(),'missing, duplicate or unknown required execution identity');
  const traceKeys=new Set<string>();
  const aliases=new Map(sharing.map(a=>[a.obligation,a]));
  const byId=new Map(execs.map(e=>[e.id,e]));
  assert.equal(aliases.size,sharing.length);
  for(const a of aliases.values()){
    const from=byId.get(a.obligation),to=byId.get(a.execution);
    assert(from&&to&&from.owner===to.owner&&a.reason&&a.obligation!==a.execution&&!aliases.has(a.execution),'invalid compatible binding');
    assert(from.fixture.startsWith('V')||from.fixture.startsWith('S157:')||from.fixture==='S176M/blind-distinct-salts','distinct named orders cannot share');
  }
  for(const e of execs){
    assert.equal(e.id,e.fixture+'#'+e.order,'execution shared across distinct fixture/order');
    assert(!traceKeys.has(e.id),'duplicate execution identity');traceKeys.add(e.id);
    const f=known.get(e.fixture);assert(f&&actual(f)&&live(e.owner),'unknown or nonactual planned execution');
    assert.equal(e.owner,f.owner);
    assert.equal(e.credit,'none');
    assert.equal(e.disposition,'live planned execution');
    assert.equal(e.actualHistoryId,aliases.get(e.id)?.execution??e.id,'unapproved shared history');
  }
  assert.equal(new Set(execs.map(e=>e.actualHistoryId)).size,census.physicalHistoryCount,'physical history count');
}
const source=(path:string)=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
const gitBlob=(s:string)=>{const b=Buffer.from(s,'utf8');return createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');};
const scan=(src:string)=>src.split('\n').map((s,i)=>({line:i+1,anchor:s.trim()})).filter(s=>/^(test|it)(?:\.(?:only|skip|todo))?\s*\(/.test(s.anchor));
function checkDrivers(files:Driver[], observed:Map<string,{line:number;anchor:string}[]>){
  same(files.map(f=>f.path),[...observed.keys()],'actual driver file unclassified');
  const ids=files.flatMap(f=>f.sites.map(s=>s.id));assert.equal(new Set(ids).size,ids.length,'duplicate driver registration');
  for(const f of files){
    assert(live(f.owner)&&f.reason&&f.sites.length);
    assert.deepEqual(f.sites.map(s=>({line:s.line,anchor:s.anchor})),observed.get(f.path),'actual registration site unclassified '+f.path);
    for(const s of f.sites){
      assert(live(s.owner)&&s.id.startsWith(f.family+'/')&&["actual-conformance-history","actual-control-with-baseline","component-control","focused-control","actual-adapter-history","focused-with-actual-setup"].includes(s.kind)&&s.disposition,'unclassified registration disposition '+s.id);
      assert.equal(s.fixtureIdentity.sourceRegistration,f.path+':'+s.line);
      assert.equal(s.fixtureIdentity.titleExpression,s.anchor);
      assert(s.fixtureIdentity.instance);
    }
  }
}
const expectedDriverPaths= [
  'test/oracles/supervisor-p5.test.ts',
  'test/unit/run-packet.test.ts',
  'test/oracles/ledger-invariants.test.ts',
  'test/unit/occasions-ledger.test.ts',
  'test/oracles/refusal-invariants.test.ts',
  'test/oracles/m1-boundary-invariants.test.ts',
  'test/oracles/m1-record-rebuild.test.ts',
  'test/oracles/m1-correction-forcing.test.ts',
  'test/oracles/m1-relay-forcing.test.ts',
  'test/oracles/m1-steward-forcing.test.ts',
  'test/unit/opening-damage-binding.test.ts',
  'test/unit/opening-recovery-binding.test.ts',
  'test/unit/release-occasion-binding.test.ts',
  'test/unit/release-opening-binding.test.ts',
  'test/unit/release-missing-binding.test.ts',
  'test/unit/steward-targets-binding.test.ts',
  'test/unit/session-copy-node.test.ts',
  'test/unit/session-anchor-node.test.ts',
  'test/unit/outbox-desk.test.ts',
  'test/unit/release-pin3.test.ts',
  'test/unit/engine-opening.test.ts',
  'test/unit/waits.test.ts',
  'test/unit/releases-notices.test.ts',
  'test/unit/requests.test.ts',
  'test/unit/messages.test.ts',
  'test/unit/corrections.test.ts',
  'test/unit/outbox.test.ts',
  'test/unit/recovery.test.ts',
  'test/unit/opening.test.ts',
  'test/unit/generations.test.ts',
  'test/unit/loop.test.ts',
  'test/unit/occasions.test.ts',
  'test/unit/owed.test.ts',
  'test/unit/writer.test.ts',
  'test/unit/node-store.test.ts',
  'test/oracles/generation-restore.test.ts',
  'test/oracles/store-crash.test.ts',
  'test/oracles/checked-copy.test.ts',
  'test/oracles/inspector-crash.test.ts',
  'test/oracles/journal-anchors.test.ts',
  'test/oracles/journal-installation.test.ts',
  'test/oracles/stale-wal.test.ts',
  'test/unit/genesis-barriers.test.ts',
  'test/unit/genesis.test.ts',
  'test/unit/durability.test.ts',
  'test/oracles/writer-checks-binding.test.ts',
  'test/oracles/session-anchor.test.ts',
  'test/oracles/play-genesis.test.ts',
  'test/unit/log-inspector.test.ts',
  'test/unit/node-supervisor.test.ts'
];
// The frozen catalogue remains immutable. Reconcile live bindings separately:
// an edited driver must retain every frozen registration, with unchanged identity
// and anchor, and name every additional control. Neither shifts nor new tests
// may grant coverage or erase a baseline judgment.
type DriverDelta = {path:string;frozenBlob:string;liveBlob:string;sites:{id:string;line:number}[];added:{line:number;anchor:string;kind:string;owner:string;disposition:string}[]};
const driverDeltas=json<{files:DriverDelta[]}>('driver-binding-delta.json').files;
function reconcileDriver(f:Driver, src:string, delta?:DriverDelta){
  const current=scan(src);
  if(!delta){assert.equal(gitBlob(src),f.blob,'driver source changed; reconcile actual history catalogue');return current;}
  assert.equal(delta.path,f.path);
  assert.equal(delta.frozenBlob,f.blob,'changed frozen source binding');
  assert.equal(gitBlob(src),delta.liveBlob,'changed live source binding');
  assert.deepEqual(delta.sites.map(s=>s.id),f.sites.map(s=>s.id),'missing or reordered frozen registration');
  const expected = f.sites.map((s,i)=>({line:delta.sites[i]!.line,anchor:s.anchor}));
  for(const a of delta.added)assert(a.kind==='actual-control-with-baseline'&&a.owner==='M1.24G2'&&a.disposition,'unclassified added control');
  const all=[...expected,...delta.added.map(({line,anchor})=>({line,anchor}))].sort((a,b)=>a.line-b.line);
  assert.equal(new Set(all.map(s=>s.line)).size,all.length,'duplicate live registration binding');
  assert.deepEqual(current,all,'actual registration site unclassified '+f.path);
  assert.deepEqual([...expected].sort((a,b)=>a.line-b.line),expected,'reordered frozen registration');
  return f.sites.map(({line,anchor})=>({line,anchor}));
}
function observeDrivers(deltas=driverDeltas){
  assert.equal(new Set(deltas.map(d=>d.path)).size,deltas.length,'duplicate driver binding delta');
  assert(deltas.every(d=>expectedDriverPaths.includes(d.path)),'unknown driver binding delta');
  return new Map(expectedDriverPaths.map(p=>[p,reconcileDriver(drivers.files.find(f=>f.path===p)!,source(p),deltas.find(d=>d.path===p))]));
}
const observed=observeDrivers();
test('G2 live driver binding retains all frozen registrations and refuses unclassified additions or source drift',()=>{
  const d=driverDeltas[0]!,f=drivers.files.find(f=>f.path===d.path)!,src=source(d.path);
  assert.throws(()=>reconcileDriver(f,src,{...d,sites:d.sites.slice(1)}),/missing or reordered frozen registration/);
  assert.throws(()=>reconcileDriver(f,src,{...d,added:[]}),/actual registration site unclassified/);
  assert.throws(()=>reconcileDriver(f,src,{...d,frozenBlob:'wrong'}),/changed frozen source binding/);
  assert.throws(()=>reconcileDriver(f,src+'\\n',d),/changed live source binding/);
});
test('O1 frozen: manifest, later-family, S176 and named execution identities are bound to live owners',()=>{
  checkBindings(census.manifestRows,s176.rows);checkCompleteCases();checkExecutions(census.plannedExecutions);
});
test('O1 frozen: existing driver source registration sites are all classified at the pinned engine revision',()=>{
  checkDrivers(drivers.files,observed);
  // observeDrivers already checked the exact frozen or explicitly bound live blob of every driver.
  // Detect any new/direct integrated execution site outside the driver catalogue. Explicit controls are not histories.
  const files=['oracles','unit'].flatMap(dir=>readdirSync(new URL('../'+dir+'/',import.meta.url)).filter(n=>n.endsWith('.test.ts')).map(n=>'test/'+dir+'/'+n));
  const excluded=new Set(census.sourceControlExclusions.map(x=>x.path));
  same([...expectedDriverPaths,...excluded],census.baselineTestFileAudit.paths,'unclassified or duplicate baseline test file');
  for(const p of census.baselineTestFileAudit.paths)assert(files.includes(p),'missing baseline test file '+p);
  assert(census.sourceControlExclusions.every(x=>x.reason),'unclassified control file');
  // These two tests are census/accounting validators themselves, not engine drivers.
  // Exact names only; never exempt a directory or arbitrary "census" prefix.
  same(census.censusOnlyTestFiles,['test/unit/m1-census-domain.test.ts','test/unit/m1-census-execution-accounting.test.ts'],'unexpected validator exclusion');
  const censusOnly=new Set(census.censusOnlyTestFiles);
  const suspicious=files.filter(p=>!expectedDriverPaths.includes(p)&&!excluded.has(p)&&!censusOnly.has(p)&&/\b(?:new\s+(?:BookWriter|RequestDesk)|BookWriter\.open\s*\(|openEngine(?:<[^>\n]+>)?\s*\(|play\s*\(\s*actual[A-Z]|createCampaign\s*\(|openActive\s*\()/.test(source(p)));
  assert.deepEqual(suspicious,[],'unclassified possible actual driver; inspect, do not assume focused');
});
test('O1 frozen controls reject missing mechanism owner, omitted later/own row, reference substitution, duplicate history and unclassified driver',()=>{
  assert.throws(()=>checkBindings(census.manifestRows.slice(1),s176.rows),/projection/);
  assert.throws(()=>checkBindings(census.manifestRows.map(x=>x.id==='P1-B1'?{...x,route:'later-only',owner:null}:x),s176.rows),/changed approved route/);
  assert.throws(()=>checkBindings(census.manifestRows.map(x=>x.id==='P8-M/B16'?{...x,route:'later-only',m1Predicates:[],fixtures:[]}:x),s176.rows),/discarded later member mechanism/);
  assert.throws(()=>checkCompleteCases(census.ownCompleteCases.slice(1)),/missing or duplicate S176 complete case/);
  assert.throws(()=>checkCompleteCases(census.ownCompleteCases,census.setup.slice(1)),/missing B0 adapter setup/);
  assert.throws(()=>checkBindings(census.manifestRows.filter(x=>x.id!=='P8-M/B16'),s176.rows),/later family/);
  assert.throws(()=>checkBindings(census.manifestRows,s176.rows.slice(1)),/S176 own/);
  assert.throws(()=>checkBindings(census.manifestRows.map(x=>x.id==='P1-B1'?{...x,owner:null}:x),s176.rows),/changed approved owner|live owner/);
  assert.throws(()=>checkBindings(census.manifestRows,s176.rows.map(x=>x.m1.kind==='mechanism'?{...x,m1:{...x.m1,links:['S176F/draw-calendar']}}:x)),/reference-only/);
  assert.throws(()=>checkExecutions(census.plannedExecutions.slice(1)),/execution identity/);
  assert.throws(()=>checkExecutions(census.plannedExecutions,census.compatibleBindings.map((a,i)=>i===1?{...a,execution:'P8-L3/same-words-aside-then-message#own'}:a)),/incompatible fixture\/order sharing/);
  assert.throws(()=>checkExecutions(census.plannedExecutions.map((x,i)=>i===0?{...x,fixture:census.plannedExecutions[1]!.fixture,order:census.plannedExecutions[1]!.order}:x)),/shared across/);
  assert.throws(()=>checkExecutions(census.plannedExecutions.map((x,i)=>i===0?{...x,actualHistoryId:census.plannedExecutions[1]!.id}:x)),/unapproved shared history/);
  assert.throws(()=>checkDrivers(drivers.files.slice(1),observed),/file unclassified/);
  assert.throws(()=>checkDrivers(drivers.files.map((f,i)=>i===0?{...f,sites:f.sites.map((s,j)=>j===0?{...s,kind:'unknown'}:s)}:f),observed),/unclassified registration disposition/);
  assert.throws(()=>checkDrivers(drivers.files.map((f,i)=>i===0?{...f,sites:f.sites.slice(1)}:f),observed),/site unclassified/);
});

const writerOrders=json<{rows:{id:string;owner:string;plannedExecutionIds:string[];candidateExistingSites:string[]}[]}>('writer-order-frozen.json').rows;
const variantDrivers=json<{rows:{id:string;kind:string;owner:string;driverAllocation?:{sites:string[];historyIds:string[];note:string}}[]}>('variant-bindings-frozen.json').rows;
function checkOrderAllocations(orders=writerOrders,driverRows=variantDrivers,execs=census.plannedExecutions){
  const expected=['owed-timer-delivery','owed-source-not-cutoff','timers-by-position','deliveries-and-report','late-confirmation','clock-back','commit-not-overtaken','earlier-delivery-not-starved','hold-admin'].map(x=>'P8-8/'+x);
  same(orders.map(x=>x.id),expected,'missing writer-order clause');
  const ids=new Set(execs.map(e=>e.id)),sites=new Set(drivers.files.flatMap(f=>f.sites.map(s=>s.id)));
  for(const o of orders){
    assert.equal(o.owner,'M1.24G4b');
    assert(o.plannedExecutionIds.length&&o.plannedExecutionIds.every(id=>ids.has(id)),'writer-order clause without execution');
    assert(o.candidateExistingSites.length&&o.candidateExistingSites.every(id=>sites.has(id)),'unknown candidate existing site');
  }
  const prefix='P8-L13/writer-order-ties-late-confirmation#';
  for(const order of ['owed-timer-delivery','owed-source-entry-order','tied-deliveries-report-first','late-confirmation-ended-run','clock-back-before-commit','hold-administrative-resend'])
    assert(ids.has(prefix+order),'missing distinct writer order '+order);
  const ds=driverRows.filter(x=>x.kind==='driver');
  same(ds.map(x=>x.id),['V5/owner-auto-recovery','V6/held-admission-traffic','V8/stage-release-per-life','V11/foreign-recipient'],'missing inherited driver capability');
  for(const v of ds){const a=v.driverAllocation;assert(live(v.owner)&&a&&a.note&&a.sites.length&&a.historyIds.length,'unassigned driver capability '+v.id);assert(a.sites.every(id=>sites.has(id))&&a.historyIds.every(id=>ids.has(id)),'unknown driver capability binding '+v.id);}
}
test('O1 frozen: direct writer-order and inherited driver obligations map to exact planned orders',()=>{
  checkOrderAllocations();
  assert.throws(()=>checkOrderAllocations(writerOrders.slice(1)),/missing writer-order clause/);
  assert.throws(()=>checkOrderAllocations(writerOrders,variantDrivers,census.plannedExecutions.filter(x=>!x.id.endsWith('#tied-deliveries-report-first'))),/writer-order clause without execution|missing distinct writer order/);
  assert.throws(()=>checkOrderAllocations(writerOrders,variantDrivers.map(x=>x.id==='V8/stage-release-per-life'?{id:x.id,kind:x.kind,owner:x.owner}:x)),/unassigned driver capability/);
});

// The designer's split is by planned fixture prefix, not by a judgement about a scenario's title.
test('frozen G4 split preserves exact planned ownership and counts',()=>{
  const a=(id:string)=>/^(P8-L(?:1|2|5|8|9|10|11)(?:\/|$)|V[12](?:\/|$)|S157:|S176M\/|B0\/|P8-47\/)/.test(id);
  const ea=census.plannedExecutions.filter(x=>x.owner==='M1.24G4a');
  const eb=census.plannedExecutions.filter(x=>x.owner==='M1.24G4b');
  assert.equal(ea.length,70);assert.equal(eb.length,65);
  assert(ea.every(x=>a(x.fixture)));assert(eb.every(x=>!a(x.fixture)));
  assert.equal(census.plannedExecutions.length,281);
  assert.equal(census.physicalHistoryCount,274);
});

// Ruling #100: only the former G3 ownership is divided; identity and credit remain frozen.
function g3Owner(id:string):string {
  return /^P8-L(?:3|4|10|11)(?:\/|#|$)|^V[67](?:\/|#|$)|^S176M\/fresh-party-gate(?:#|$)/.test(id)?'M1.24G3a':'M1.24G3b';
}
test('G3 split preserves planned execution and reuse ownership',()=>{
  const rows=json<{rows:{id:string;owner:string;disposition:string}[]}>('g2-history-reuse-wip.json').rows;
  for(const [owner,existing,fresh] of [['M1.24G3a',18,48],['M1.24G3b',11,40]] as const){
    const ps=census.plannedExecutions.filter(p=>p.owner===owner);
    assert.equal(ps.length,existing+fresh);
    assert(ps.every(p=>g3Owner(p.id)===owner));
    assert.equal(rows.filter(r=>r.owner===owner&&r.disposition==='existing').length,existing);
    assert.equal(rows.filter(r=>r.owner===owner&&r.disposition==='new').length,fresh);
  }
  assert.equal(rows.length,281);
  for(const p of census.plannedExecutions)assert.equal(rows.find(r=>r.id===p.id)?.owner,p.owner);
});
