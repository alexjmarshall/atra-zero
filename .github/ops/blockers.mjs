// Reconcile current blockers, not a push's diff. Invoked under the ops concurrency group.
export function openBlockers(markdown) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.indexOf('## Open');
  if (start === -1 || lines.lastIndexOf('## Open') !== start) throw new Error('Expected one ## Open section');
  const end = lines.findIndex((line, i) => i > start && /^## /.test(line));
  if (end === -1) throw new Error('Unterminated ## Open section');
  return [...new Set(lines.slice(start + 1, end).map(line => line.trimEnd()).filter(line => line.startsWith('- ')))];
}

export function issueMatches(issue, line) {
  if (issue.pull_request || issue.user?.login !== 'github-actions[bot]' || !issue.title?.startsWith('Blocker:')) return false;
  // Legacy bodies can contain several blockers; only the first owns the issue.
  // Match its full original line, never the truncated title or task id alone.
  const first = (issue.body ?? '').split(/\r?\n/).map(l => l.trimEnd()).find(l => l.startsWith('- '));
  return first === line;
}

export function isRuling(comment, designer) {
  return comment.user?.login === designer && /^[*_ ]*Ruling:/i.test((comment.body ?? '').split(/\r?\n/)[0]);
}

export function issuePayload(line, repo, designer) {
  return {
    title: 'Blocker: ' + Array.from(line.slice(2)).slice(0, 88).join(''),
    body: `A run has asked for you in [BLOCKED.md](https://github.com/${repo}/blob/ops/BLOCKED.md):\n\n${line}\n\nThe task waits; other work goes on. Post a comment beginning Ruling: to settle it. Closing this issue without a ruling does not settle the blocker.`,
    assignees: [designer],
  };
}

export function reconcile(markdown, issues, api, repo, designer) {
  const actions = [];
  const errors = [];
  for (const line of openBlockers(markdown)) {
    try {
      const matches = issues.filter(issue => issueMatches(issue, line));
      if (matches.some(issue => issue.state === 'open')) continue;
      if (matches.some(issue => api.comments(issue.number).some(c => isRuling(c, designer)))) continue;
      if (matches.length) {
        const issue = matches.reduce((a,b) => a.number < b.number ? a : b);
        api.reopen(issue.number);
        actions.push({kind:'reopened', number:issue.number});
      } else {
        const issue = api.create(issuePayload(line, repo, designer));
        actions.push({kind:'created', number:issue.number});
      }
    } catch (error) {
      errors.push(new Error(`Could not reconcile ${line}`, {cause: error}));
    }
  }
  return {actions, errors};
}
