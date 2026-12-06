// Regression tests for review-gate routing (M1.RGF), on temporary real Git
// repositories: a connected main history and a deliberately disconnected (orphan)
// ops history, as in atra-zero. No network, no status writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateGate, LEGACY_TARGETS, queueFiles, readApprovals, readQueuePins } from "./gate.mjs";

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
  // The invalid `target: ops` file has its commit re-judged for ops too, but only
  // as a non-success in review-gate/ops, never with a branch; main keeps HOLD.
  const results = batch(true).filter((x) => x.sha === sha);
  assert.deepEqual(results.map((x) => [x.context, x.state === "success", x.branch]).sort(),
    [["review-gate", true, "m1-book"], ["review-gate/ops", false, null]]);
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

// Round 1 (Sol): malformed headers, durable invalidation, merge contributors.

test("a present but malformed or repeated header never falls back to an absent one", () => fixture(({ commit, approve, pin, judge }) => {
  const sha = commit("README.md", "fix", "fix\n\nAgent: gemini");
  pin("M1.RGF", sha);
  const variants = {
    "": "success", // absent target: main
    "target: main\n": "success",
    "target: ops\n": "failure",
    "target: staging\n": "failure",
    "target: ops staging\n": "failure",
    "target:\n": "failure",
    "target:   \n": "failure",
    "target: main\ntarget: ops staging\n": "failure",
    "target: main\ntarget: main\n": "failure",
    "scope: M1.RGF extra\n": "failure",
    "agent:\n": "failure",
    " Target : ops staging\n": "failure",
  };
  for (const [extra, expected] of Object.entries(variants)) {
    approve(sha, "sol", "M1.RGF", extra, `${sha}-sol.md`);
    assert.equal(judge(sha).state === "success", expected === "success", JSON.stringify(extra)); // Sol's criterion: never success
  }
}));

test("an approval made invalid in place re-judges its commit in every context, each in its own", () => fixture(({ commit, approve, pin, batch }) => {
  const sha = commit("README.md", "fix", "fix\n\nAgent: gemini");
  pin("M1.RGF", sha);
  approve(sha, "sol", "M1.RGF", "target: main\n", `${sha}-sol.md`);
  assert.deepEqual(batch(true).map((r) => [r.context, r.state]), [["review-gate", "success"]]);
  for (const bad of ["target: staging\n", "target: ops staging\n", "target:\n"]) {
    approve(sha, "sol", "M1.RGF", bad, `${sha}-sol.md`);
    const all = batch(true);
    // Pending (the file counts for nothing) or failure (an unsupported target): never success.
    assert.deepEqual(all.map((r) => [r.context, r.state === "success"]).sort(), [["review-gate", false], ["review-gate/ops", false]], bad);
    assert.deepEqual(batch().map((r) => [r.context, r.state === "success"]), [["review-gate", false]]);
    assert.ok(all.every((r) => r.context === (r.target === "main" ? "review-gate" : "review-gate/ops") && r.branch === null));
  }
}));

test("a partially invalidated commit is re-judged for the destination it lost", () => fixture(({ approve, pin, batch, opsHead }) => {
  pin("M1.BHO", opsHead);
  approve(opsHead, "claude", "M1.BHO", "target: ops\n", `${opsHead}-claude.md`);
  approve(opsHead, "sol", "M1.BHO", "target: staging\n", `${opsHead}-sol.md`);
  assert.deepEqual(batch(true).map((r) => [r.target, r.state]).sort(), [["main", "failure"], ["ops", "success"]]);
}));

test("an approval deleted from ops's history still has its commit re-judged", () => fixture(({ ops, commit, approve, pin, batch }) => {
  const g = (...a) => execFileSync("git", a, { cwd: ops, encoding: "utf8" });
  g("init", "-q"); g("config", "user.name", "T"); g("config", "user.email", "t@example.invalid");
  const sha = commit("README.md", "fix", "fix\n\nAgent: gemini");
  pin("M1.RGF", sha);
  approve(sha, "sol", "M1.RGF", "", `${sha}-sol.md`);
  g("add", "-A"); g("commit", "-q", "-m", "approve");
  assert.deepEqual(batch().map((r) => r.state), ["success"]);
  unlinkSync(join(ops, "approvals", `${sha}-sol.md`));
  g("add", "-A"); g("commit", "-q", "-m", "delete");
  assert.deepEqual(batch().map((r) => [r.sha, r.context, r.state]), [[sha, "review-gate", "pending"]]);
}));

// A patch branch with a Gemini commit, and main moved on under Claude.
function divergent({ git, commit, mainBase }, file = "gate.txt", conflict = true) {
  git("checkout", "-q", "-b", "patch", mainBase);
  commit(file, "patch", "patch\n\nAgent: gemini");
  git("checkout", "-q", "main");
  const mainTip = commit(conflict ? file : "other.txt", "main", "main moves\n\nAgent: claude");
  git("update-ref", "refs/remotes/origin/main", mainTip);
  git("checkout", "-q", "patch");
}
const mergeMain = (git) => { try { git("merge", "--no-ff", "--no-commit", "main"); } catch { /* conflict: resolved by the caller */ } };

test("a mechanical merge does not make its merger a patch author", () => fixture((f) => {
  const { git, approve, pin, judge } = f;
  divergent(f, "gate.txt", false);
  git("merge", "--no-ff", "-q", "-m", "merge main\n\nAgent: sol", "main");
  const sha = git("rev-parse", "HEAD");
  pin("M1.RGF", sha); approve(sha, "sol", "M1.RGF");
  const r = judge(sha);
  assert.equal(r.state, "success", r.description);
}));

test("a conflict resolution authored only in a merge makes its author a contributor", () => fixture((f) => {
  const { repo, git, approve, pin, judge } = f;
  divergent(f);
  mergeMain(git);
  writeFileSync(join(repo, "gate.txt"), "unique resolution authored only by sol");
  git("add", "gate.txt"); git("commit", "-q", "-m", "merge main\n\nAgent: sol");
  const sha = git("rev-parse", "HEAD");
  pin("M1.RGF", sha); approve(sha, "sol", "M1.RGF");
  assert.equal(judge(sha).reason, "needs-independent-approval");
  approve(sha, "claude", "M1.RGF"); // claude wrote only main's side, outside merge-base..sha
  assert.equal(judge(sha).state, "success");
}));

test("an unattributed substantive merge, or a change hidden in a clean merge, fails closed or counts", () => fixture((f) => {
  const { repo, git, approve, pin, judge } = f;
  divergent(f);
  mergeMain(git);
  writeFileSync(join(repo, "gate.txt"), "resolved");
  git("add", "gate.txt"); git("commit", "-q", "-m", "merge main");
  const anon = git("rev-parse", "HEAD");
  pin("M1.RGF", anon); approve(anon, "sol", "M1.RGF");
  assert.equal(judge(anon).reason, "unknown-author");
}));

test("an evil merge (clean, plus a change of its own) counts its author", () => fixture((f) => {
  const { repo, git, approve, pin, judge } = f;
  divergent(f, "gate.txt", false);
  git("merge", "--no-ff", "--no-commit", "main");
  writeFileSync(join(repo, "extra.txt"), "slipped in");
  git("add", "extra.txt"); git("commit", "-q", "-m", "merge main\n\nAgent: sol");
  const sha = git("rev-parse", "HEAD");
  pin("M1.RGF", sha); approve(sha, "sol", "M1.RGF");
  assert.equal(judge(sha).reason, "needs-independent-approval");
}));

test("milestone: a merge's engine-source resolution counts; a mechanical task merge does not", () => fixture(({ repo, git, commit, approve, judge, mainBase }) => {
  git("checkout", "-q", "-b", "m1-book", mainBase);
  commit("src/a.ts", "export const a = 0;", "a\n\nAgent: claude");
  git("checkout", "-q", "-b", "t/x");
  commit("src/b.ts", "export const b = 1;", "b\n\nAgent: gemini");
  git("checkout", "-q", "m1-book");
  git("merge", "--no-ff", "-q", "-m", "merge t/x\n\nAgent: sol", "t/x"); // mechanical
  let head = git("rev-parse", "HEAD");
  git("update-ref", "refs/remotes/origin/m1-book", head);
  approve(head, "sol", "M1");
  assert.equal(judge(head).state, "success", "a mechanical merge is not engine authorship");
  git("checkout", "-q", "-b", "t/y", "HEAD~1");
  commit("src/a.ts", "export const a = 2;", "y\n\nAgent: gemini");
  git("checkout", "-q", "m1-book");
  commit("src/a.ts", "export const a = 3;", "a3\n\nAgent: claude");
  try { git("merge", "--no-ff", "--no-commit", "t/y"); } catch { /* conflict */ }
  writeFileSync(join(repo, "src/a.ts"), "export const a = 23;");
  git("add", "src/a.ts"); git("commit", "-q", "-m", "merge t/y\n\nAgent: sol");
  head = git("rev-parse", "HEAD");
  git("update-ref", "refs/remotes/origin/m1-book", head);
  approve(head, "sol", "M1");
  assert.equal(judge(head).reason, "needs-independent-approval");
}));

test("an ordinary task's approval (an ungated scope) is not put before the gate", () => fixture(({ commit, approve, batch }) => {
  const sha = commit("README.md", "task", "task\n\nAgent: gemini");
  approve(sha, "sol", "M1.13o");
  approve(sha, "claude", "M1.4", "", `${sha}-claude-M1.4.md`);
  assert.deepEqual(batch(true), []);
  approve(sha, "sol", "M1.RGF extra", "", `${sha}-sol-bad.md`); // unreadable as ungated: re-judged
  assert.deepEqual(batch(true).map((r) => r.target).sort(), ["main", "ops"]);
}));

// Round 2 (Sol): bindings remembered from the contents of ops's history.
function trackOps(ops) {
  const g = (...a) => execFileSync("git", a, { cwd: ops, encoding: "utf8" });
  g("init", "-q"); g("config", "user.name", "T"); g("config", "user.email", "t@example.invalid");
  return (msg) => { g("add", "-A"); g("commit", "-q", "--allow-empty", "-m", msg); };
}
const mainNonSuccess = (results, sha) => results.some((r) => r.sha === sha && r.context === "review-gate" && r.state !== "success");

for (const [label, rewrite] of [
  ["retargeted to ops", "target: ops\n"],
  ["re-scoped to an ordinary task", "SCOPE"],
  ["re-scoped with a duplicate gated scope", "DUP"],
]) {
  test(`a committed main approval ${label} is re-judged for main`, () => fixture(({ ops, commit, pin, judge, batch }) => {
    const save = trackOps(ops);
    const sha = commit("README.md", "fix", "fix\n\nAgent: gemini");
    pin("M1.RGF", sha);
    const file = join(ops, "approvals", `${sha}-sol.md`);
    writeFileSync(file, `sha: ${sha}\nagent: sol\nscope: M1.RGF\nverdict: approve\ntarget: main\n`);
    save("approve");
    assert.ok(batch(true).some((r) => r.sha === sha && r.context === "review-gate" && r.state === "success"));
    const scope = rewrite === "SCOPE" ? "M1.13o" : rewrite === "DUP" ? "M1.13o\nscope: M1.RGF" : "M1.RGF";
    writeFileSync(file, `sha: ${sha}\nagent: sol\nscope: ${scope}\nverdict: approve\n${rewrite.includes(":") ? rewrite : "target: main\n"}`);
    save("rewrite");
    assert.notEqual(judge(sha).state, "success");
    assert.ok(mainNonSuccess(batch(true), sha), "all targets");
    assert.ok(mainNonSuccess(batch(), sha), "default main-only batch");
  }));
}

test("a committed ops approval retargeted to main is re-judged for ops, only in review-gate/ops", () => fixture(({ ops, pin, batch, opsHead }) => {
  const save = trackOps(ops);
  pin("M1.BHO", opsHead);
  const file = join(ops, "approvals", `${opsHead}-claude.md`);
  writeFileSync(file, `sha: ${opsHead}\nagent: claude\nscope: M1.BHO\nverdict: approve\ntarget: ops\n`);
  save("approve");
  assert.deepEqual(batch(true).map((r) => [r.context, r.state]), [["review-gate/ops", "success"]]);
  writeFileSync(file, `sha: ${opsHead}\nagent: claude\nscope: M1.BHO\nverdict: approve\ntarget: main\n`);
  save("retarget");
  const all = batch(true).filter((r) => r.sha === opsHead);
  assert.deepEqual(all.map((r) => [r.context, r.state, r.branch]).sort(), [["review-gate", "failure", null], ["review-gate/ops", "failure", null]]);
}));

test("a surviving independent approval in the same context keeps its success after another is withdrawn", () => fixture(({ ops, commit, approve, pin, batch }) => {
  const save = trackOps(ops);
  const sha = commit("README.md", "fix", "fix\n\nAgent: gemini");
  pin("M1.RGF", sha);
  approve(sha, "sol", "M1.RGF", "", `${sha}-sol.md`);
  approve(sha, "claude", "M1.RGF", "", `${sha}-claude.md`);
  save("approve");
  approve(sha, "sol", "M1.RGF", "target: ops\n", `${sha}-sol.md`);
  save("retarget sol");
  const r = batch(true).filter((x) => x.sha === sha);
  assert.deepEqual(r.map((x) => [x.context, x.state]).sort(), [["review-gate", "success"], ["review-gate/ops", "failure"]]);
}));

test("a committed ordinary task approval adds nothing, and never erased a gated binding", () => fixture(({ ops, commit, approve, batch }) => {
  const save = trackOps(ops);
  const sha = commit("README.md", "task", "task\n\nAgent: gemini");
  approve(sha, "sol", "M1.13o", "", `${sha}-sol.md`);
  save("task approval");
  assert.deepEqual(batch(true), []);
}));

// Round 3 (Sol): identical approval bytes under a wrong, then a corrected, file name.
for (const ending of ["deleted", "renamed back to the wrong name", "superseded"]) {
  test(`a corrected file name, later ${ending}, still re-judges the approved commit`, () => fixture(({ ops, commit, pin, judge, batch, opsHead }) => {
    const save = trackOps(ops);
    const sha = commit("README.md", "fix", "fix\n\nAgent: gemini");
    pin("M1.RGF", sha); pin("M1.BHO", opsHead);
    const body = `sha: ${sha}\nagent: sol\nscope: M1.RGF\nverdict: approve\ntarget: main\n`;
    const wrong = join(ops, "approvals", `${opsHead}-sol.md`), right = join(ops, "approvals", `${sha}-sol.md`);
    writeFileSync(wrong, body); save("approve under the wrong name");
    renameSync(wrong, right); save("correct the name");
    assert.ok(batch(true).some((r) => r.sha === sha && r.context === "review-gate" && r.state === "success"));
    if (ending === "deleted") unlinkSync(right);
    else if (ending === "superseded") { mkdirSync(join(ops, "approvals", "superseded", "M1-round1"), { recursive: true }); renameSync(right, join(ops, "approvals", "superseded", "M1-round1", `${sha}-sol.md`)); }
    else renameSync(right, wrong);
    save(ending);
    assert.notEqual(judge(sha).state, "success");
    assert.ok(mainNonSuccess(batch(true), sha), "all targets");
    assert.ok(mainNonSuccess(batch(), sha), "default main-only batch");
  }));
}

test("a task moved to a milestone archive keeps its pin; other files don't count", () => fixture(({ ops, commit, approve, judge }) => {
  const sha = commit("README.md", "fix", "fix\n\nAgent: gemini");
  approve(sha, "claude", "M1.MH");
  writeFileSync(join(ops, "QUEUE.md"), "# The queue\n");
  assert.equal(judge(sha).reason, "no-expected-scope");
  writeFileSync(join(ops, "QUEUE-M1.md"), `- [x] M1.MH · review · after — · sha ${sha.slice(0, 7)} · round 1 · merged\n`);
  assert.equal(judge(sha).state, "success");
  writeFileSync(join(ops, "QUEUE-M1.md.bak"), `- [x] M1.RS · review · after — · sha ${sha.slice(0, 7)} · round 1 · stray\n`);
  assert.deepEqual(readQueuePins(ops).map((p) => p.id), ["M1.MH"]);
  writeFileSync(join(ops, "QUEUE-M10.md"), ""); writeFileSync(join(ops, "QUEUE-M2.md"), "");
  assert.deepEqual(queueFiles(ops), ["QUEUE.md", "QUEUE-M1.md", "QUEUE-M2.md", "QUEUE-M10.md"]);
}));

test("archive pins follow the dispatcher: only [x] lines, and the active queue wins (QA-F1)", () => fixture(({ ops, commit, approve, judge }) => {
  const sha = commit("README.md", "fix", "fix\n\nAgent: gemini");
  const p7 = sha.slice(0, 7);
  const files = (queue, archive) => {
    writeFileSync(join(ops, "QUEUE.md"), queue.map((l) => l + "\n").join(""));
    writeFileSync(join(ops, "QUEUE-M1.md"), archive.map((l) => l + "\n").join(""));
  };
  approve(sha, "claude", "M1.MH");
  // 1. A live-state line misfiled in an archive supplies no scope.
  files([], [`- [r] M1.MH · review · after — · sha ${p7} · round 0 · misfiled`]);
  assert.equal(judge(sha).reason, "no-expected-scope");
  // 2. A stale archived duplicate of a task the queue pins elsewhere supplies no scope.
  files([`- [r] M1.MH · review · after — · sha 1234567 · round 1 · current`],
        [`- [x] M1.MH · review · after — · sha ${p7} · round 0 · stale`]);
  assert.equal(judge(sha).reason, "no-expected-scope");
  // 2b. Nor when the active line carries no pin at all.
  files([`- [ ] M1.MH · review · after — · sha — · round 0 · reopened`],
        [`- [x] M1.MH · review · after — · sha ${p7} · round 0 · stale`]);
  assert.equal(judge(sha).reason, "no-expected-scope");
  assert.deepEqual(readQueuePins(ops), []);
  // 3. A misfiled archive line cannot make a legitimate pin ambiguous.
  files([`- [r] M1.MH · review · after — · sha ${p7} · round 0 · live`],
        [`- [r] M1.RS · review · after — · sha ${p7} · round 0 · misfiled`]);
  assert.equal(judge(sha).state, "success");
  assert.deepEqual(readQueuePins(ops).map((p) => p.id), ["M1.MH"]);
  // A merged task present only in the archive keeps its pin.
  files([], [`- [x] M1.MH · review · after — · sha ${p7} · round 1 · merged`]);
  assert.equal(judge(sha).state, "success");
}));

test("a task archived twice keeps only its first archive's pin, as in the dispatcher (QA-F3)", () => fixture(({ ops, commit, approve, judge }) => {
  const first = commit("README.md", "one", "one\n\nAgent: gemini");
  const second = commit("README.md", "two", "two\n\nAgent: gemini");
  approve(first, "claude", "M1.MH");
  approve(second, "claude", "M1.MH");
  writeFileSync(join(ops, "QUEUE.md"), "# The queue\n");
  writeFileSync(join(ops, "QUEUE-M1.md"), `- [x] M1.MH · review · after — · sha ${first.slice(0, 7)} · round 0 · first\n`);
  writeFileSync(join(ops, "QUEUE-M2.md"), `- [x] M1.MH · review · after — · sha ${second.slice(0, 7)} · round 0 · later\n`);
  assert.deepEqual(readQueuePins(ops).map((p) => p.sha), [first.slice(0, 7)]);
  assert.equal(judge(first).state, "success");
  assert.equal(judge(second).reason, "no-expected-scope");
  // A first archived line without a pin still shadows a later pinned one.
  writeFileSync(join(ops, "QUEUE-M1.md"), `- [x] M1.MH · review · after — · sha — · round 0 · first\n`);
  assert.deepEqual(readQueuePins(ops), []);
  // So does a duplicate later in the same archive.
  writeFileSync(join(ops, "QUEUE-M1.md"), `- [x] M1.MH · review · after — · sha ${first.slice(0, 7)} · round 0 · first\n` +
    `- [x] M1.MH · review · after — · sha ${second.slice(0, 7)} · round 0 · repeat\n`);
  writeFileSync(join(ops, "QUEUE-M2.md"), "");
  assert.deepEqual(readQueuePins(ops).map((p) => p.sha), [first.slice(0, 7)]);
}));

test("Claude C recovered work disqualifies every Claude from gated approval", () => fixture(({ commit, approve, pin, judge }) => {
  const sha = commit("README.md", "c", "recover\n\nAgent: gemini\nRunner: gemini\nRecovered-From-Runner: claude-c");
  pin("M1.CG", sha);
  approve(sha, "claude", "M1.CG");
  assert.equal(judge(sha).reason, "needs-independent-approval");
  approve(sha, "sol", "M1.CG");
  assert.equal(judge(sha).state, "success");
}));
