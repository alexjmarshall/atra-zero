import test from 'node:test';
import assert from 'node:assert/strict';
import { openBlockers, reconcile, issuePayload } from './blockers.mjs';

const a = '- 4 December 2026 · claude · M1.AQ · **Quotation.** Details';
const b = '- 4 December 2026 · sol · M1.9 · **History.** Details';
const c = '- 4 December 2026 · claude · M1.AQ · **Another question.** Details';
const doc = (...lines) => ['# Blockers','## Open',...lines,'## Ruled','- not a blocker','## Closed',c].join('\n');
const designer = 'alexjmarshall', repo = 'alexjmarshall/atra-zero';
function fixture(issues = [], comments = {}) {
  const api = {
    comments: n => comments[n] ?? [],
    reopen: n => { issues.find(i => i.number === n).state = 'open'; },
    create: payload => { const issue = {...payload, number: 100 + issues.length, state:'open', user:{login:'github-actions[bot]'}}; issues.push(issue); return issue; },
  };
  return {issues, run: markdown => { const result = reconcile(markdown, issues, api, repo, designer); assert.equal(result.errors.length,0); return result.actions; }};
}
const existing = (line, number, state='open') => ({...issuePayload(line,repo,designer), number, state, user:{login:'github-actions[bot]'}});

test('parse only Open, deduplicate and refuse malformed section', () => {
  assert.deepEqual(openBlockers(doc(a,b,a)), [a,b]);
  assert.throws(() => openBlockers('## Closed\n'));
  assert.throws(() => openBlockers('## Open\n'+a));
});
test('missed pushes and multiple blockers converge, retries do not duplicate', () => {
  const f = fixture();
  assert.equal(f.run(doc(a,b,c)).length,3);
  assert.equal(f.run(doc(a,b,c)).length,0);
  assert.equal(f.issues.length,3);
  assert.deepEqual(f.issues.map(i=>i.assignees),[[designer],[designer],[designer]]);
});
test('legacy exact body matches, truncated title and same task do not conflate', () => {
  const legacy = {...existing(a,31), title:'Blocker: truncated',body:'Old notification\n\n'+a+'\n\nClose this issue.'};
  const f = fixture([legacy]);
  assert.equal(f.run(doc(a,c)).length,1);
  assert.equal(f.issues.length,2);
});
test('legacy grouped issue belongs only to its first blocker', () => {
  const grouped = {...existing(a,31),body:'Old notification\n\n'+a+'\n'+b};
  const f = fixture([grouped]);
  assert.equal(f.run(doc(a,b)).length,1);
  assert.equal(f.run(doc(a,b)).length,0);
});
test('closed without designer ruling reopens; closed with ruling waits for carry', () => {
  const f = fixture([existing(a,31,'closed'),existing(b,32,'closed')],{
    31:[{user:{login:'someone-else'},body:'Ruling: no'}],
    32:[{user:{login:designer},body:'**Ruling:** approved'}],
  });
  assert.deepEqual(f.run(doc(a,b)),[{kind:'reopened',number:31}]);
  assert.equal(f.issues[1].state,'closed');
  assert.equal(f.run(doc(a,b)).length,0);
});
test('PRs are not issues; empty Open never creates or closes anything', () => {
  const f = fixture([{...existing(a,31),pull_request:{}}]);
  assert.equal(f.run(doc()).length,0);
  assert.equal(f.run(doc(a)).length,1);
});
test('partial failure is safe to retry against freshly fetched issues', () => {
  const issues = [];
  const api = {comments:()=>[],reopen:()=>{},create:payload=>{
    if (payload.body.includes(b)) throw Error('API failed');
    const issue={...payload,state:'open',number:31,user:{login:'github-actions[bot]'}};issues.push(issue);return issue;
  }};
  const result = reconcile(doc(a,b),issues,api,repo,designer);
  assert.equal(result.actions.length,1);
  assert.equal(result.errors.length,1);
  const f=fixture(issues);
  assert.equal(f.run(doc(a,b)).length,1);
  assert.equal(f.issues.length,2);
});

test('empty bullets are ignored and cannot generate duplicate issues', () => {
  const f = fixture();
  const blanks = ['-', '- ', '-   ', '- \t'];
  assert.deepEqual(openBlockers(doc(...blanks)), []);
  assert.deepEqual(f.run(doc(...blanks)), []);
  const mixed = doc(...blanks, a + '  ', '- ').replaceAll('\n', '\r\n');
  assert.deepEqual(openBlockers(mixed), [a]);
  assert.equal(f.run(mixed).length, 1);
  assert.equal(f.run(mixed).length, 0);
  assert.equal(f.issues.length, 1);
});
test('ignore blank bullets before the first real legacy blocker', () => {
  const legacy = {...existing(a,31),body:'Old notification\n\n- \n-   \n'+a+'\n'+b};
  const f = fixture([legacy]);
  assert.equal(f.run(doc(a,b)).length, 1);
  assert.equal(f.run(doc(a,b)).length, 0);
  assert.equal(f.issues.length, 2);
});

test('a persistent first failure does not block later blockers; next retry converges', () => {
  const issues = [];
  let fail = true;
  const api = {comments:()=>[],reopen:()=>{},create:payload=>{
    if (fail && payload.body.includes(a)) throw Error('API failed');
    const issue={...payload,state:'open',number:100+issues.length,user:{login:'github-actions[bot]'}};
    issues.push(issue); return issue;
  }};
  const run = () => reconcile(doc(a,b,c),issues,api,repo,designer);
  let result = run();
  assert.equal(result.actions.length,2);
  assert.equal(result.errors.length,1);
  result = run();
  assert.equal(result.actions.length,0);
  assert.equal(result.errors.length,1);
  fail = false;
  result = run();
  assert.equal(result.actions.length,1);
  assert.equal(result.errors.length,0);
  assert.equal(run().actions.length,0);
});
test('outsider issue cannot suppress a notification or supply a ruling', () => {
  const outsider = {...existing(a,31),user:{login:'outsider'}};
  const f = fixture([outsider,{...outsider,number:32,state:'closed'}],{
    32:[{user:{login:designer},body:'Ruling: ignored outsider issue'}],
  });
  assert.equal(f.run(doc(a)).length,1);
  assert.equal(f.run(doc(a)).length,0);
  assert.equal(f.issues.length,3);
});
test('comment lookup failure on one blocker still permits another to be notified', () => {
  const issues = [existing(a,31,'closed')];
  const api = {comments:()=>{throw Error('read failed')},reopen:()=>{throw Error('must not reopen')},create:payload=>{
    const issue={...payload,state:'open',number:32,user:{login:'github-actions[bot]'}};issues.push(issue);return issue;
  }};
  const result = reconcile(doc(a,b),issues,api,repo,designer);
  assert.equal(result.actions.length,1);
  assert.equal(result.errors.length,1);
  assert.equal(issues[0].state,'closed');
});
