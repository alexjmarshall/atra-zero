import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { reconcile } from './blockers.mjs';

const { REPO, DESIGNER } = process.env;
if (!REPO || !DESIGNER) throw new Error('REPO and DESIGNER are required');
function gh(args, input) {
  return JSON.parse(execFileSync('gh', ['api', ...args], {
    encoding: 'utf8', input, maxBuffer: 32 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'inherit'],
  }));
}
function pages(path) {
  return gh([path, '--paginate', '--slurp']).flat();
}
const markdown = readFileSync('BLOCKED.md', 'utf8');
const issues = pages(`repos/${REPO}/issues?state=all&per_page=100`);
const api = {
  comments: number => pages(`repos/${REPO}/issues/${number}/comments?per_page=100`),
  reopen: number => gh([`repos/${REPO}/issues/${number}`, '--method', 'PATCH', '--input', '-'], JSON.stringify({state:'open'})),
  create: payload => gh([`repos/${REPO}/issues`, '--method', 'POST', '--input', '-'], JSON.stringify(payload)),
};
const {actions, errors} = reconcile(markdown, issues, api, REPO, DESIGNER);
for (const action of actions) {
  console.log(`${action.kind} blocker issue #${action.number}`);
}

if (errors.length) throw new AggregateError(errors, 'Some blockers could not be reconciled');
