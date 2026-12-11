import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const gate = fileURLToPath(new URL("./gate.mjs", import.meta.url));
function fixture(fn) {
  const root = mkdtempSync(join(tmpdir(), "atra-single-review-"));
  const repo = join(root, "repo"), ops = join(root, "ops");
  mkdirSync(repo); mkdirSync(join(ops, "approvals"), {recursive: true});
  const git = (...a) => execFileSync("git", a, {cwd: repo, encoding: "utf8"}).trim();
  const commit = (file, content, author) => {
    writeFileSync(join(repo, file), content); git("add", file); git("commit", "-m", author);
    return git("rev-parse", "HEAD");
  };
  const approve = (sha, agent, scope, extra = "") => writeFileSync(join(ops, "approvals", `${sha}-${agent}-${scope}.md`), `sha: ${sha}\nagent: ${agent}\nscope: ${scope}\nverdict: approve\n${extra}`);
  const pin = (id, sha) => writeFileSync(join(ops, "QUEUE.md"), `- [r] ${id} · review · after — · sha ${sha.slice(0, 7)} · round 0 · test\n`);
  const judge = sha => JSON.parse(execFileSync(process.execPath, [gate, "--repo", repo, "--ops", ops, "--sha", sha], {encoding: "utf8"}));
  try {
    git("init", "-b", "main"); git("config", "user.name", "Test"); git("config", "user.email", "test@example.invalid");
    commit("README.md", "base", "base"); git("update-ref", "refs/remotes/origin/main", "HEAD");
    mkdirSync(join(repo, "src"));
    fn({git, commit, approve, judge, pin});
  } finally { rmSync(root, {recursive: true, force: true}); }
}

test("milestone: one non-engine-author approval passes, no approval or wrong scope fails", () => fixture(({git,commit,approve,judge}) => {
  const sha = commit("src/engine.ts", "export {};", "Engine\n\nAgent: claude");
  git("update-ref", "refs/remotes/origin/m1-book", sha);
  assert.equal(judge(sha).state, "pending");
  approve(sha, "claude", "M1"); assert.equal(judge(sha).state, "failure");
  approve(sha, "sol", "M2"); assert.equal(judge(sha).state, "failure");
  approve(sha, "sol", "M1.RCA"); assert.equal(judge(sha).state, "failure");
  approve(sha, "sol", "M1", "target: ops\n"); assert.equal(judge(sha).state, "failure");
  approve(sha, "sol", "M1"); assert.equal(judge(sha).state, "success"); assert.equal(judge(sha).branch, "m1-book");
  const next = commit("src/engine.ts", "export const x = 1;", "Change\n\nAgent: claude");
  git("update-ref", "refs/remotes/origin/m1-book", next);
  assert.equal(judge(next).state, "pending"); assert.equal(judge(sha).branch, null);
}));

test("main change: one non-author approval passes, self-approval and ops target do not", () => fixture(({commit,approve,judge,pin}) => {
  const sha = commit("README.md", "fix", "Fix\n\nAgent: sol");
  pin("M1.RCA", sha); // the queue task under review pins this exact revision (M1.RGF)
  approve(sha, "sol", "M1.RCA"); assert.equal(judge(sha).state, "failure");
  approve(sha, "claude", "M1.RCA", "target: ops\n"); assert.equal(judge(sha).state, "failure");
  approve(sha, "claude", "M1.RCA"); assert.equal(judge(sha).state, "success"); assert.equal(judge(sha).branch, null);
}));

test("recovered authors and malformed provenance cannot supply independent milestone approval", () => fixture(({git,commit,approve,judge}) => {
  const sha = commit("src/engine.ts", "export {};", "Recover\n\nAgent: claude\nRecovered-From-Runner: sol");
  git("update-ref", "refs/remotes/origin/m1-book", sha);
  approve(sha, "sol", "M1"); assert.equal(judge(sha).state, "failure");
  approve(sha, "gemini", "M1"); assert.equal(judge(sha).state, "success");
  const next = commit("src/engine.ts", "export const x = 1;", "Recover\n\nAgent: claude\nRecovered_From_Runner: sol");
  git("update-ref", "refs/remotes/origin/m1-book", next);
  approve(next, "gemini", "M1"); assert.equal(judge(next).state, "failure");
}));
