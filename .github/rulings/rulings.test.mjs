import test from 'node:test';
import assert from 'node:assert/strict';
import { trustedBlocker, authorizedRuling, collectRulings, appendRulings } from './rulings.mjs';
const repo='alexjmarshall/atra-zero', designer='alexjmarshall';
const doc='# Blockers\n\n## Open\n- a\n- b\n\n## Ruled\n\n## Closed\n- historical\n';
const issue=(n,login='github-actions[bot]')=>({number:n,title:'Blocker: test',user:{login},state:'closed'});
const comment=(n,id,body='Ruling: yes',login=designer)=>({id,body,user:{login},created_at:'2026-12-04T12:00:00Z',html_url:`https://github.com/${repo}/issues/${n}#issuecomment-${id}`});
test('missed event, multiple issues, open and closed, and repeated scans',()=>{
  const issues=[{...issue(31),state:'open'},issue(32)];
  const {rulings,errors}=collectRulings(issues,n=>[comment(n,100+n)],designer);
  assert.equal(errors.length,0);
  const first=appendRulings(doc,rulings,repo);
  assert.equal(first.count,2);
  assert.match(first.markdown,/Ruling on \[#31\]/);
  assert.match(first.markdown,/Ruling on \[#32\]/);
  assert.deepEqual(appendRulings(first.markdown,rulings,repo),{markdown:first.markdown,count:0});
});
test('outsider issues, PRs, outsider comments and non-ruling first lines are ignored',()=>{
  const issues=[issue(31,'outsider'),{...issue(32),pull_request:{}},issue(33),{...issue(34),title:'Milestone ready: x'}];
  const calls=[];
  const result=collectRulings(issues,n=>{
    calls.push(n);
    return [comment(n,1,'Ruling: no','outsider'),comment(n,2,'text\nRuling: no'),comment(n,3,'> Ruling: no'),comment(n,4,' **ruling:** yes')];
  },designer);
  assert.deepEqual(calls,[33]);
  assert.deepEqual(result.rulings.map(c=>c.id),[4]);
});
test('carried history and edited copies never replay; distinct new comments are carried',()=>{
  const carried=doc+'- carried '+comment(31,1).html_url+'\n';
  const first=appendRulings(carried,[{issue:31,...comment(31,1,'Ruling: edited')},{issue:31,...comment(31,2)}],repo);
  assert.equal(first.count,1);
  assert.doesNotMatch(first.markdown,/Ruling: edited/);
  assert.match(first.markdown,/issuecomment-2/);
  assert.equal(appendRulings(first.markdown,[{issue:31,...comment(31,2)}],repo).count,0);
});
test('one failed comment lookup does not stop successful rulings',()=>{
  const result=collectRulings([issue(31),issue(32)],n=>{
    if(n===31)throw Error('API failed');
    return [comment(n,2)];
  },designer);
  assert.equal(result.errors.length,1);
  assert.equal(appendRulings(doc,result.rulings,repo).count,1);
});
test('retry recomputes on latest ledger after a concurrent carry or unrelated edit',()=>{
  const a={issue:31,...comment(31,1)}, b={issue:32,...comment(32,2)};
  const concurrent=appendRulings(doc,[a],repo).markdown.replace('- b','- b\n- new blocker');
  const result=appendRulings(concurrent,[a,b],repo);
  assert.equal(result.count,1);
  assert.match(result.markdown,/- new blocker/);
  assert.equal((result.markdown.match(/issuecomment-1\b/g)||[]).length,1);
});
test('quote multiline comments without creating headings; support legacy missing Ruled',()=>{
  const legacy=doc.replace('## Ruled\n\n','');
  const result=appendRulings(legacy,[{issue:31,...comment(31,1,'Ruling: yes\r\n## Closed\r\n- fake')}],repo);
  assert.match(result.markdown,/  > ## Closed\n  > - fake/);
  assert.equal(result.markdown.split('\n').filter(l=>l==='## Closed').length,1);
  assert.equal(result.markdown.split('\n').filter(l=>l==='## Ruled').length,1);
});
test('fail closed on malformed ledger or forged comment metadata',()=>{
  assert.throws(()=>appendRulings(doc.replace('## Closed','## Open'),[],repo));
  assert.throws(()=>appendRulings(doc,[{issue:31,...comment(31,1),html_url:'https://example.com'}],repo));
});
