// Regression tests for review-gate routing (M1.RGF), on temporary real Git
// repositories: a connected main history and a deliberately disconnected (orphan)
// ops history, as in atra-zero. No network, no status writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateGate, LEGACY_TARGETS, readApprovals } from "./gate.mjs";

const CLI = fileURLToPath(new URL("./gate.mjs", import.meta.url));

function fixture(fn) {
  const root = mkdtempSync(join(tmpdir(), "atra-gate-"));
  const repo = join(root, "repo"), ops = join(root, "ops");
  mkdirSync(repo); mkdirSync(join(ops, "approvals"), { recursive: true });
  const git = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8" }).trim();
  const commit = (file, body, message) => {
    mkdirSync(join(repo, file, ".."), { recursive: true });
    writeFileSync(join(repo, file), body); git("add", file); git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const approve = (sha, agent, scope, extra = "", name = `${sha}-${agent}-${scope}.md`) =>
    writeFileSync(join(ops, "approvals", name), `sha: ${sha}\nagent: ${agent}\nscope: ${scope}\nverdict: approve\n${extra}`);
  const queue = [];
  const pin = (id, sha) => { queue.push(`- [r] ${id} · review · after — · sha ${sha.slice(0, 7)} · round 0 · test`); writeFileSync(join(ops, "QUEUE.md"), queue.join("\n") + "\n"); };
  const judge = (sha, target = "main") => evaluateGate({ repo, opsDir: ops, sha, target })[0];
  const batch = (includeAllTargets = false) => evaluateGate({ repo, opsDir: ops, includeAllTargets });
  const cli = (...a) => execFileSync(process.execPath, [CLI, "--repo", repo, "--ops", ops, ...a], { encoding: "utf8" })
    .trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  try {
    git("init", "-q", "-b", "main"); git("config", "user.name", "Test"); git("config", "user.email", "t@example.invalid");
    const mainBase = commit("README.md", "main", "base\n\nAgent: claude");
    git("update-ref", "refs/remotes/origin/main", mainBase);
    git("checkout", "-q", "--orphan", "ops"); git("rm", "-q", "-rf", ".");
    const opsBase = commit("QUEUE.md", "queue", "ops base\n\nAgent: claude");
    git("update-ref", "refs/remotes/origin/ops", opsBase);
    git("checkout", "-q", "-b", "fix/ops-patch");
    const opsHead = commit("ops.yml", "patch", "ops patch\n\nAgent: gemini"); // a PR #36-shaped ops candidate
    git("checkout", "-q", "main");
    fn({ root, repo, ops, git, commit, approve, pin, judge, batch, cli, mainBase, opsHead });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("a disconnected ops candidate with a valid ops approval passes only ops", () => fixture(({ approve, pin, judge, opsHead }) => {
  pin("M1.BHO", opsHead);
  approve(opsHead, "claude", "M1.BHO", "target: ops\n");
  const ops = judge(opsHead, "ops");
  assert.deepEqual([ops.state, ops.context, ops.branch, ops.scope], ["success", "review-gate/ops", null, "M1.BHO"]);
  const main = judge(opsHead, "main");
  assert.deepEqual([main.state, main.reason, main.context], ["failure", "no-common-ancestor", "review-gate"]);
}));

test("ops: self-approval, main-bound and untargeted approvals cannot pass ops", () => fixture(({ approve, pin, judge, opsHead }) => {
  pin("M1.BHO", opsHead);
  approve(opsHead, "gemini", "M1.BHO", "target: ops\n");
  assert.equal(judge(opsHead, "ops").reason, "needs-independent-approval");
  approve(opsHead, "sol", "M1.BHO"); // untargeted binds to main, never to ops
  approve(opsHead, "claude", "M1.BHO", "target: main\n");
  assert.equal(judge(opsHead, "ops").state, "failure");
}));

test("a connected main candidate: one valid approval passes; none, author-only, ops-bound and wrong scope fail", () => fixture(({ commit, approve, pin, judge }) => {
  const sha = commit("README.md", "fix", "workflow fix\n\nAgent: gemini");
  pin("M1.RGF", sha);
  assert.equal(judge(sha).state, "pending");
  approve(sha, "gemini", "M1.RGF"); // a workflow-only main change: the patch author is not independent
  assert.equal(judge(sha).reason, "needs-independent-approval");
  approve(sha, "sol", "M1.RGF", "target: ops\n");
  approve(sha, "claude", "M1.RGO"); // a complete approval for another review task at the same head and destination
  assert.equal(judge(sha).state, "failure");
  approve(sha, "sol", "M1.RGF");
  const r = judge(sha);
  assert.deepEqual([r.state, r.context, r.branch, r.scope], ["success", "review-gate", null, "M1.RGF"]);
}));

test("the expected scope comes from the queue: none or several pins fail closed", () => fixture(({ commit, approve, pin, judge }) => {
  const sha = commit("README.md", "fix", "fix\n\nAgent: gemini");
  approve(sha, "sol", "M1.RGF");
  assert.equal(judge(sha).reason, "no-expected-scope");
  pin("M1.RGF", sha);
  assert.equal(judge(sha).state, "success");
  pin("M1.RGO", sha);
  assert.equal(judge(sha).reason, "ambiguous-scope");
}));

test("stale or wrong revision, missing commit and unrelated history fail", () => fixture(({ commit, approve, pin, judge, git }) => {
  const old = commit("README.md", "v1", "v1\n\nAgent: gemini");
  pin("M1.RGF", old); approve(old, "sol", "M1.RGF");
  const head = commit("README.md", "v2", "v2\n\nAgent: gemini");
  assert.equal(judge(head).state, "failure"); // the approval binds the old revision, the queue pins it
  assert.equal(judge("0".repeat(40)).reason, "commit-not-found");
  assert.equal(judge("not-a-sha").reason, "invalid-sha");
  git("checkout", "-q", "--orphan", "stray"); git("rm", "-q", "-rf", ".");
  const stray = commit("x", "x", "stray\n\nAgent: gemini");
  pin("M1.RGO", stray); approve(stray, "sol", "M1.RGO");
  assert.equal(judge(stray).reason, "no-common-ancestor");
  assert.equal(judge(stray, "elsewhere").reason, "unsupported-target");
  assert.equal(judge(stray, "elsewhere").context, null);
}));

test("unknown or malformed attribution fails closed; recovered contributors count as authors", () => fixture(({ commit, approve, pin, judge }) => {
  const anon = commit("README.md", "a", "no trailer");
  pin("M1.RGF", anon); approve(anon, "sol", "M1.RGF");
  assert.equal(judge(anon).reason, "unknown-author");
  const rec = commit("README.md", "b", "recover\n\nAgent: claude\nRecovered-From-Runner: sol");
  pin("M1.RGO", rec); approve(rec, "sol", "M1.RGO");
  assert.equal(judge(rec).reason, "unknown-author"); // the unattributed commit is still in merge-base..sha
}));

test("recovered contributors count as patch authors", () => fixture(({ commit, approve, pin, judge }) => {
  const rec = commit("README.md", "b", "recover\n\nAgent: claude\nRecovered-From-Runner: sol");
  pin("M1.RGO", rec); approve(rec, "sol", "M1.RGO");
  assert.equal(judge(rec).reason, "needs-independent-approval");
  approve(rec, "gemini", "M1.RGO");
  assert.equal(judge(rec).state, "success");
}));

test("milestone: scope from the branch, HOLD branch only on main, task and ops-bound approvals ignored", () => fixture(({ git, commit, approve, pin, judge, batch }) => {
  const sha = commit("src/engine.ts", "export {};", "engine\n\nAgent: claude");
  git("update-ref", "refs/remotes/origin/m1-book", sha);
  pin("M1.RGF", sha); // a queue pin cannot replace the milestone scope
  approve(sha, "sol", "M1.RGF");
  approve(sha, "gemini", "M1", "target: ops\n");
  approve(sha, "claude", "M1");
  assert.equal(judge(sha).state, "failure");
  assert.equal(judge(sha, "ops").branch, null);
  approve(sha, "sol", "M1");
  const r = judge(sha);
  assert.deepEqual([r.state, r.scope, r.branch, r.context], ["success", "M1", "m1-book", "review-gate"]);
  const results = batch(true).filter((x) => x.sha === sha);
  assert.deepEqual(results.map((x) => x.target), ["main"]); // never routed to ops, whatever else exists
  git("update-ref", "refs/remotes/origin/m2-ui", sha);
  assert.equal(judge(sha).reason, "ambiguous-scope");
}));

test("batch: main-only by default; ops results only in review-gate/ops, never with a branch", () => fixture(({ commit, approve, pin, batch, opsHead }) => {
  const sha = commit("README.md", "fix", "fix\n\nAgent: gemini");
  pin("M1.RGF", sha); approve(sha, "sol", "M1.RGF");
  pin("M1.BHO", opsHead); approve(opsHead, "claude", "M1.BHO", "target: ops\n");
  assert.deepEqual(batch().map((r) => [r.sha, r.context]), [[sha, "review-gate"]]);
  const all = batch(true);
  assert.equal(all.length, 2);
  const ops = all.find((r) => r.sha === opsHead);
  assert.deepEqual([ops.state, ops.context, ops.branch], ["success", "review-gate/ops", null]);
  assert.ok(all.every((r) => r.context === (r.target === "main" ? "review-gate" : "review-gate/ops")));
}));

test("PR metadata cannot reroute or suppress a result (a PR into ops with a main or milestone head)", () => fixture(({ root, git, commit, approve, cli }) => {
  const sha = commit("src/engine.ts", "export {};", "engine\n\nAgent: claude");
  git("update-ref", "refs/remotes/origin/m1-book", sha);
  approve(sha, "sol", "M1");
  const prs = join(root, "prs.json");
  writeFileSync(prs, JSON.stringify([{ number: 1, head: { sha }, base: { ref: "ops" } }, { number: 2, head: { sha }, base: { ref: "m1-book" } }]));
  const [r] = cli("--prs", prs, "--include-all-targets");
  assert.deepEqual([r.state, r.target, r.context, r.branch], ["success", "main", "review-gate", "m1-book"]);
  assert.deepEqual(cli("--sha", sha, "--target", "main").map((x) => x.state), ["success"]);
}));

test("a base change at the same head cannot rebind an approval", () => fixture(({ commit, approve, pin, judge }) => {
  const sha = commit("README.md", "fix", "fix\n\nAgent: gemini");
  pin("M1.RGF", sha); approve(sha, "sol", "M1.RGF");
  assert.equal(judge(sha, "main").state, "success");
  const asOps = judge(sha, "ops"); // the same head judged for ops, as if its PR were retargeted
  assert.equal(asOps.state, "failure");
  assert.equal(asOps.context, "review-gate/ops");
}));

test("superseding an approval re-judges the candidate, overwriting its earlier success", () => fixture(({ ops, commit, approve, pin, batch }) => {
  const sha = commit("README.md", "fix", "fix\n\nAgent: gemini");
  pin("M1.RGF", sha);
  approve(sha, "sol", "M1.RGF", "", `${sha}.md`);
  assert.deepEqual(batch().map((r) => [r.sha, r.state]), [[sha, "success"]]);
  mkdirSync(join(ops, "approvals", "superseded", "M1-round1"), { recursive: true });
  renameSync(join(ops, "approvals", `${sha}.md`), join(ops, "approvals", "superseded", "M1-round1", `${sha}.md`));
  assert.deepEqual(batch().map((r) => [r.sha, r.context, r.state]), [[sha, "review-gate", "pending"]]);
}));

test("approval files: invalid targets, duplicates and misnamed files never count; legacy bindings are explicit", () => fixture(({ ops, approve }) => {
  const sha = "a".repeat(40);
  approve(sha, "sol", "M1.RGF", "target: staging\n", `${sha}-1.md`);
  approve(sha, "sol", "M1", "target: ops\n", `${sha}-2.md`);
  approve(sha, "sol", "M1.RGF", "agent: claude\n", `${sha}-3.md`);
  approve(sha, "sol", "M1.RGF", "", `${"b".repeat(40)}-4.md`);
  approve(sha, "sol", "M1.RGF", "", `${sha}-5.md`);
  const read = readApprovals(ops).sort((x, y) => x.file.localeCompare(y.file));
  assert.deepEqual(read.map((a) => [a.file, a.target]), [[`${sha}-1.md`, null], [`${sha}-2.md`, null], [`${sha}-5.md`, "main"]]);
  const legacy = Object.keys(LEGACY_TARGETS)[0];
  approve(legacy, "claude", "M1.BHO", "", `${legacy}-claude.md`);
  assert.equal(readApprovals(ops).find((a) => a.sha === legacy).target, "ops");
}));
