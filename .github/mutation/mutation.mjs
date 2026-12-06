// Advisory mutation testing for a task's changed engine code (process proposal
// "Cheaper, better reviews", part 5). It never decides anything: the reviewer reads
// the survivors as leads. `plan` finds the candidate's base and the engine lines it
// changes; `summary` turns Stryker's report into a list a reviewer can read.
//
//   node .github/mutation/mutation.mjs plan [base-ref]   > plan.json
//   node .github/mutation/mutation.mjs summary plan.json reports/mutation/mutation.json
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });

// Engine source that mutation testing covers. Test helpers under src/core/testing are not engine code.
export const isEngineSource = (path) =>
  /^src\/.+\.ts$/.test(path) && !path.endsWith(".d.ts") && !path.startsWith("src/core/testing/");

// `git diff -U0` output -> { file: [[start, end], ...] } of new-side changed lines.
export function changedRanges(diff) {
  const ranges = {};
  let file = null;
  for (const line of diff.split("\n")) {
    const target = line.match(/^\+\+\+ (?:b\/(.+)|\/dev\/null)$/);
    if (target) { file = target[1] ?? null; continue; }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (hunk && file) {
      const start = Number(hunk[1]), count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      if (count > 0) (ranges[file] ??= []).push([start, start + count - 1]);
    }
  }
  return ranges;
}

// The base a task branch was cut from: of main and the milestone branches, the one
// whose merge base with HEAD leaves the fewest commits on HEAD.
function findBase() {
  const candidates = ["refs/remotes/origin/main",
    ...git("for-each-ref", "--format=%(refname)", "refs/remotes/origin/m[0-9]*").trim().split("\n")]
    .filter(Boolean);
  let best = null;
  for (const ref of candidates) {
    let mb;
    try { mb = git("merge-base", "HEAD", ref).trim(); } catch { continue; }
    const ahead = Number(git("rev-list", "--count", `${mb}..HEAD`).trim());
    if (!best || ahead < best.ahead) best = { ref, mb, ahead };
  }
  if (!best) throw new Error("no base found: fetch origin/main and the milestone branches first");
  return best;
}

export function plan(baseRef) {
  const base = baseRef
    ? { ref: baseRef, mb: git("merge-base", "HEAD", baseRef).trim() }
    : findBase();
  const ranges = changedRanges(git("diff", "-U0", "--no-color", "--diff-filter=AM", base.mb, "HEAD", "--", "src"));
  const files = Object.keys(ranges).filter(isEngineSource).sort();
  return {
    base: base.ref, mergeBase: base.mb, head: git("rev-parse", "HEAD").trim(), files,
    lines: Object.fromEntries(files.map((f) => [f, ranges[f]])),
  };
}

const inRanges = (line, ranges = []) => ranges.some(([a, b]) => line >= a && line <= b);

// Stryker's mutation-testing-report JSON + plan -> markdown for the job summary.
export function summarize(planned, report) {
  const rows = { changed: [], other: 0, noCoverage: [], killed: 0, total: 0 };
  for (const [file, { mutants, source }] of Object.entries(report.files ?? {})) {
    const src = (source ?? "").split("\n");
    for (const m of mutants) {
      rows.total++;
      if (m.status === "Killed" || m.status === "Timeout") { rows.killed++; continue; }
      if (m.status !== "Survived" && m.status !== "NoCoverage") continue;
      const line = m.location.start.line;
      const entry = { file, line, mutator: m.mutatorName, original: (src[line - 1] ?? "").trim(), replacement: m.replacement ?? "" };
      if (!inRanges(line, planned.lines[file])) { rows.other++; continue; }
      (m.status === "Survived" ? rows.changed : rows.noCoverage).push(entry);
    }
  }
  const cell = (s) => "`" + String(s).replace(/`/g, "'").replace(/\|/g, "\\|").slice(0, 120) + "`";
  const table = (list) => ["| Where | Mutation | Line | Becomes |", "|---|---|---|---|",
    ...list.map((e) => `| ${e.file}:${e.line} | ${e.mutator} | ${cell(e.original)} | ${cell(e.replacement)} |`)].join("\n");
  const out = [
    `## Mutation testing (advisory)`,
    ``,
    `Candidate \`${planned.head}\` against \`${planned.base}\` (merge base \`${planned.mergeBase.slice(0, 7)}\`). ` +
      `${planned.files.length} changed engine file(s); ${rows.total} mutants, ${rows.killed} killed or timed out.`,
    ``,
    `Each row is a change to the engine that **no test noticed**, on a line this task changed. ` +
      `Some are equivalent (the program means the same thing) or unreachable by design; the rest are untested behaviour. ` +
      `This is a lead for the reviewer, never a finding by itself.`,
    ``,
  ];
  out.push(`### Survived on changed lines (${rows.changed.length})`, "", rows.changed.length ? table(rows.changed) : "None.", "");
  out.push(`### No coverage on changed lines (${rows.noCoverage.length})`, "",
    `No test reached these lines **in the test runner's own process**. Code reached only from a child process ` +
      `(the crash and kill tests spawn writers) is reported here even when those tests exercise it, so check by hand before calling it untested.`, "",
    rows.noCoverage.length ? table(rows.noCoverage) : "None.", "");
  if (rows.other) out.push(`${rows.other} more survivor(s) or uncovered mutant(s) sit on lines this task did not change; they are not this task's to answer. The full report is in the job's artifact.`, "");
  return out.join("\n");
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === "plan") console.log(JSON.stringify(plan(a), null, 2));
  else if (cmd === "summary") console.log(summarize(JSON.parse(readFileSync(a, "utf8")), JSON.parse(readFileSync(b, "utf8"))));
  else { console.error("usage: mutation.mjs plan [base-ref] | summary <plan.json> <mutation.json>"); process.exit(2); }
}
