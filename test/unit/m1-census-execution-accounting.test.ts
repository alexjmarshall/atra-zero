import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { reconcileExecutions, type Site, type Plan, type Observed, type Binding } from '../census/m1/execution-accounting.ts';
// Independently specified tiny controls: these are observer inputs, NOT claimed actual engine evidence.
const s:Site[]=[{id:'desk/001',path:'test/desk.test.ts',line:10,kind:'actual-conformance-history',owner:'M1.24G3'},{id:'reference/001',path:'test/reference.test.ts',line:12,kind:'focused-control',owner:'M1.24G3'}];
const p:Plan[]=[{id:'A#forward',actualHistoryId:'A#forward',owner:'M1.24G3',kind:'base'},{id:'V#forward',actualHistoryId:'A#forward',owner:'M1.24G3',kind:'mechanism'},{id:'A#reverse',actualHistoryId:'A#reverse',owner:'M1.24G3',kind:'base'}];
const o:Observed[]=[{traceId:'t1',siteId:'desk/001',path:'test/desk.test.ts',line:10,title:'forward',parameters:'message/aside',ordinal:1,kind:'conforming',actual:true},{traceId:'t2',siteId:'desk/001',path:'test/desk.test.ts',line:10,title:'reverse',parameters:'aside/message',ordinal:1,kind:'conforming',actual:true},{traceId:'r1',siteId:'reference/001',path:'test/reference.test.ts',line:12,title:'reference',parameters:'own',ordinal:1,kind:'focused',actual:false}];
const b:Binding[]=[{traceId:'t1',siteId:'desk/001',obligations:['A#forward','V#forward']},{traceId:'t2',siteId:'desk/001',obligations:['A#reverse']},{traceId:'r1',siteId:'reference/001',obligations:[]}];
test('census accounting accepts distinct orders, compatible assertions, and retained focused control',()=>{
  assert.deepEqual(reconcileExecutions(s,p,o,b),{observed:3,claimed:3,unexecuted:[]});
  assert.deepEqual(reconcileExecutions(s,p,o.slice(0,1),b.slice(0,1)).unexecuted,['A#reverse']);
});
test('census accounting refuses an unclassified actual invocation, missing trace, forged observation and collapsed orders',()=>{
  assert.throws(()=>reconcileExecutions(s,p,[...o,{...o[0]!,traceId:'new',ordinal:2}],b),/unclassified observed trace/);
  assert.throws(()=>reconcileExecutions(s,p,[...o,{...o[0]!,traceId:'new',siteId:'not-catalogued',ordinal:2}],b),/unclassified observed invocation/);
  assert.throws(()=>reconcileExecutions(s,p,o,b.slice(1)),/unclassified observed trace/);
  assert.throws(()=>reconcileExecutions(s,p,o.slice(1),b),/no independent observation/);
  assert.throws(()=>reconcileExecutions(s,p,o,b.map(x=>x.traceId==='t1'?{...x,obligations:['A#forward','A#reverse']}:x.traceId==='t2'?{...x,obligations:[]}:x)),/distinct required histories/);
  assert.throws(()=>reconcileExecutions(s,p,[...o,{...o[0]!,traceId:'new'}],b),/duplicate or empty runtime invocation/);
  assert.throws(()=>reconcileExecutions(s,p,o,b.map(x=>x.traceId==='r1'?{...x,obligations:['A#reverse']}:x)),/non-conforming trace/);
  assert.throws(()=>reconcileExecutions(s,p,o.map(x=>x.traceId==='r1'?{...x,kind:'conforming',actual:true}:x),b),/reference\/focused substitute/);
  assert.throws(()=>reconcileExecutions(s,p,o,b.map(x=>x.traceId==='t2'?{...x,obligations:['V#forward']}:x)),/obligation claimed twice/);
  assert.throws(()=>reconcileExecutions(s,p,o.map(x=>x.traceId==='t1'?{...x,kind:'focused'}:x),b.map(x=>x.traceId==='t1'?{...x,obligations:[]}:x)),/actual execution disguised/);
  assert.throws(()=>reconcileExecutions(s,p,o.map(x=>x.traceId==='t1'?{...x,actual:false}:x),b),/actual execution disguised/);
});
