import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { collectRulings, appendRulings } from './rulings.mjs';

const { REPO, DESIGNER } = process.env;
if (!REPO || !DESIGNER) throw new Error('REPO and DESIGNER are required');
const ops = process.argv[2] || 'ops';
function git(...args) {
  return execFileSync('git', ['-C', ops, ...args], {encoding:'utf8', stdio:['ignore','pipe','inherit']});
}
function pages(path) {
  return JSON.parse(execFileSync('gh',['api',path,'--paginate','--slurp'],{
    encoding:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','inherit'],
  })).flat();
}
const issues = pages(`repos/${REPO}/issues?state=all&per_page=100`);
const {rulings, errors} = collectRulings(issues, n=>pages(`repos/${REPO}/issues/${n}/comments?per_page=100`),DESIGNER);
let settled = false;
for (let attempt=1; attempt<=5; attempt++) {
  git('fetch','--quiet','origin','ops');
  git('reset','--quiet','--hard','origin/ops');
  const path = ops+'/BLOCKED.md';
  const result = appendRulings(readFileSync(path,'utf8'),rulings,REPO);
  if (!result.count) { settled=true; break; }
  writeFileSync(path,result.markdown);
  git('add','BLOCKED.md');
  git('-c','user.name=github-actions[bot]','-c','user.email=41898282+github-actions[bot]@users.noreply.github.com',
    'commit','--quiet','-m',`Ruled: reconcile ${result.count} authorised designer comment(s)`,
    '-m','The next run carries them out first (RUN.md, step 2a).');
  try {
    git('push','--quiet','origin','HEAD:ops');
    console.log(`Copied ${result.count} ruling(s)`); settled=true; break;
  } catch (error) {
    // A concurrent carrier or queue writer may have advanced ops. Re-read before retrying.
    console.error(`ops push attempt ${attempt} failed; reread before retrying`);
    if (attempt<5) await delay(5000);
  }
}
if (!settled) errors.push(new Error('Could not reconcile rulings after five attempts'));
if (errors.length) throw new AggregateError(errors,'Some rulings could not be reconciled');
