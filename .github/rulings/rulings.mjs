// Whole-state reconciliation: GitHub issues are the source, BLOCKED.md is the durable receipt.
export function trustedBlocker(issue) {
  return !issue.pull_request && issue.user?.login === 'github-actions[bot]' && issue.title?.startsWith('Blocker:');
}

export function authorizedRuling(comment, designer) {
  return comment.user?.login === designer && /^[*_ ]*Ruling:/i.test((comment.body ?? '').split(/\r?\n/)[0]);
}

export function collectRulings(issues, comments, designer) {
  const rulings = [], errors = [];
  for (const issue of issues.filter(trustedBlocker)) {
    try {
      for (const comment of comments(issue.number)) {
        if (authorizedRuling(comment, designer)) rulings.push({issue:issue.number, ...comment});
      }
    } catch (error) {
      errors.push(new Error(`Could not read rulings on #${issue.number}`, {cause:error}));
    }
  }
  rulings.sort((a,b)=>a.created_at.localeCompare(b.created_at) || a.id-b.id);
  return {rulings,errors};
}

export function appendRulings(markdown, rulings, repo) {
  // Preserve the old ledger format and URL-based identity, including Closed history.
  // Do not rewrite already copied comments on edit: a new ruling needs a new comment.
  const lines = markdown.split(/\r?\n/);
  const open = lines.indexOf('## Open'), ruled = lines.indexOf('## Ruled'), closed = lines.indexOf('## Closed');
  if (open < 0 || closed <= open || lines.lastIndexOf('## Open') !== open ||
      lines.lastIndexOf('## Closed') !== closed ||
      (ruled >= 0 && (ruled <= open || ruled >= closed || lines.lastIndexOf('## Ruled') !== ruled))) {
    throw new Error('Malformed BLOCKED.md sections');
  }
  let added = [];
  const seen = new Set([...markdown.matchAll(/#issuecomment-(\d+)\b/g)].map(m=>m[1]));
  for (const c of rulings) {
    const url = `https://github.com/${repo}/issues/${c.issue}#issuecomment-${c.id}`;
    if (!Number.isSafeInteger(c.id) || c.id <= 0 || !Number.isSafeInteger(c.issue) || c.issue <= 0 ||
        c.html_url !== url || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(c.created_at)) {
      throw new Error(`Malformed ruling metadata on issue #${c.issue}`);
    }
    if (seen.has(String(c.id))) continue;
    seen.add(String(c.id));
    added.push(`- Ruling on [#${c.issue}](${url}), ${c.created_at}, not yet carried out:\n` +
      c.body.split(/\r?\n/).map(line=>'  > '+line).join('\n'));
  }
  if (!added.length) return {markdown, count:0};
  const head = lines.slice(0,closed).join('\n').trimEnd();
  const tail = lines.slice(closed).join('\n');
  const result = head+(ruled<0?'\n\n## Ruled':'')+'\n\n'+added.join('\n\n')+'\n\n'+tail;
  return {markdown:result,count:added.length};
}
