import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateGate, readApprovals, resolveAncestry } from "./gate.mjs";

const GATE_CLI = fileURLToPath(new URL("./gate.mjs", import.meta.url));

function setupFixture() {
  const root = mkdtempSync(join(tmpdir(), "atra-gate-"));
  const repo = join(root, "repo");
  const opsDir = join(root, "ops");
  mkdirSync(repo, { recursive: true });
  mkdirSync(join(opsDir, "approvals"), { recursive: true });

  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");

  function writeAndCommit(relPath, content, message) {
    const full = join(repo, relPath);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content, "utf8");
    git("add", relPath);
    git("commit", "-m", message);
    return git("rev-parse", "HEAD");
  }

  // Connected main history
  const mainBase = writeAndCommit("README.md", "# main\n", "Initial main\n\nAgent: claude");
  git("update-ref", "refs/remotes/origin/main", mainBase);

  // Deliberately disconnected orphan ops history (mirrors real atra-zero ops branch)
  git("checkout", "--orphan", "ops");
  git("rm", "-rf", ".");
  const opsBase = writeAndCommit("QUEUE.md", "# queue\n", "Initial ops\n\nAgent: claude");
  git("update-ref", "refs/remotes/origin/ops", opsBase);

  // Return to main
  git("checkout", "main");

  function addApproval(filename, { sha, agent, scope, verdict = "approve", target = null, extra = "" }) {
    const lines = [
      `sha: ${sha}`,
      `agent: ${agent}`,
      `scope: ${scope}`,
      `verdict: ${verdict}`,
    ];
    if (target !== null) lines.push(`target: ${target}`);
    if (extra) lines.push(extra);
    writeFileSync(join(opsDir, "approvals", filename), `${lines.join("\n")}\n`, "utf8");
  }

  function writePrs(prs) {
    const p = join(root, "prs.json");
    writeFileSync(p, JSON.stringify(prs, null, 2), "utf8");
    return p;
  }

  function runCli(extraArgs) {
    const res = spawnSync(process.execPath, [GATE_CLI, "--repo", repo, "--ops", opsDir, ...extraArgs], {
      encoding: "utf8",
    });
    assert.equal(res.status, 0, `gate.mjs failed: ${res.stderr}`);
    return res.stdout
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }

  function cleanup() {
    rmSync(root, { recursive: true, force: true });
  }

  return { root, repo, opsDir, git, mainBase, opsBase, writeAndCommit, addApproval, writePrs, runCli, cleanup };
}

test("PR #36-shaped disconnected ops commit passes only ops and fails main with no-common-ancestor", () => {
  const fx = setupFixture();
  try {
    fx.git("checkout", "-b", "fix/blocker-hardening", "ops");
    const opsSha = fx.writeAndCommit(
      ".github/ops/blockers.mjs",
      "export const hardened = true;\n",
      "Harden blocker notifications\n\nAgent: sol\nRunner: sol",
    );
    fx.git("update-ref", "refs/remotes/origin/fix/blocker-hardening", opsSha);

    // Historical PR #36 approvals had no target: field and relied on verified PR metadata
    fx.addApproval(`${opsSha}-claude.md`, { sha: opsSha, agent: "claude", scope: "M1.BHO" });
    fx.addApproval(`${opsSha}-gemini.md`, { sha: opsSha, agent: "gemini", scope: "M1.BHO" });
    const prs = [{ number: 36, headSha: opsSha, baseRef: "ops", state: "open" }];

    // PR-event mode targeting ops passes with ops-specific context and no HOLD branch
    const [opsRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: opsSha, target: "ops", prs });
    assert.equal(opsRes.state, "success");
    assert.equal(opsRes.target, "ops");
    assert.equal(opsRes.context, "review-gate/ops");
    assert.equal(opsRes.branch, null);
    assert.equal(opsRes.scope, "M1.BHO");

    // Evaluating the same commit against main fails with no-common-ancestor (NOT commit-not-found)
    const [mainRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: opsSha, target: "main" });
    assert.equal(mainRes.state, "failure");
    assert.equal(mainRes.reason, "no-common-ancestor");
    assert.equal(mainRes.context, "review-gate");
    assert.match(mainRes.description, /no common ancestor with origin\/main/i);
    assert.doesNotMatch(mainRes.description, /commit not found/i);

    // Batch mode with verified PR metadata routes to ops and never triggers HOLD
    const batch = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, prs, includeAllTargets: true });
    assert.equal(batch.length, 1);
    assert.equal(batch[0].state, "success");
    assert.equal(batch[0].target, "ops");
    assert.equal(batch[0].context, "review-gate/ops");
    assert.equal(batch[0].branch, null);
  } finally {
    fx.cleanup();
  }
});

test("connected main candidate (PR #37-shaped and milestone) passes main and preserves HOLD", () => {
  const fx = setupFixture();
  try {
    // PR #37-shaped main infrastructure PR (no src/ changes)
    fx.git("checkout", "-b", "fix/ruling-reconciliation", "main");
    const pr37Sha = fx.writeAndCommit(
      ".github/rulings/reconcile.mjs",
      "export const ok = true;\n",
      "Harden ruling reconciliation\n\nAgent: sol",
    );
    fx.addApproval(`${pr37Sha}-claude.md`, { sha: pr37Sha, agent: "claude", scope: "M1.BHR", target: "main" });
    fx.addApproval(`${pr37Sha}-gemini.md`, { sha: pr37Sha, agent: "gemini", scope: "M1.BHR", target: "main" });

    const [pr37Res] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: pr37Sha, target: "main" });
    assert.equal(pr37Res.state, "success");
    assert.equal(pr37Res.context, "review-gate");
    assert.equal(pr37Res.branch, null);
    assert.equal(pr37Res.scope, "M1.BHR");

    // Milestone branch head with engine code by claude, approved by gemini and sol
    fx.git("checkout", "-b", "m1-book", "main");
    const m1Sha = fx.writeAndCommit("src/core/book.ts", "export const book = 1;\n", "Build book\n\nAgent: claude");
    fx.git("update-ref", "refs/remotes/origin/m1-book", m1Sha);
    fx.addApproval(`${m1Sha}-gemini-M1r1.md`, { sha: m1Sha, agent: "gemini", scope: "M1" });
    fx.addApproval(`${m1Sha}-sol-M1r1.md`, { sha: m1Sha, agent: "sol", scope: "M1" });

    const [m1Res] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: m1Sha, target: "main" });
    assert.equal(m1Res.state, "success");
    assert.equal(m1Res.context, "review-gate");
    assert.equal(m1Res.branch, "m1-book");
    assert.equal(m1Res.scope, "M1");

    // Connected main commit evaluated against ops fails with no-common-ancestor
    const [wrongBase] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: pr37Sha, target: "ops" });
    assert.equal(wrongBase.state, "failure");
    assert.equal(wrongBase.reason, "no-common-ancestor");
    assert.equal(wrongBase.context, "review-gate/ops");
  } finally {
    fx.cleanup();
  }
});

test("one reviewer, duplicate reviewer, stale SHA, and wrong/mismatched scopes fail closed", () => {
  const fx = setupFixture();
  try {
    fx.git("checkout", "-b", "feat/check", "main");
    const parentSha = fx.writeAndCommit("src/a.ts", "export const a = 1;\n", "First\n\nAgent: claude");
    const headSha = fx.writeAndCommit("src/a.ts", "export const a = 2;\n", "Second\n\nAgent: claude");

    // Stale approvals on parentSha do not satisfy headSha
    fx.addApproval(`${parentSha}-gemini.md`, { sha: parentSha, agent: "gemini", scope: "M1.TST", target: "main" });
    fx.addApproval(`${parentSha}-sol.md`, { sha: parentSha, agent: "sol", scope: "M1.TST", target: "main" });
    const [staleRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: headSha, target: "main" });
    assert.equal(staleRes.state, "pending");
    assert.equal(staleRes.reason, "needs-approvals");

    // One reviewer fails
    fx.addApproval(`${headSha}-sol.md`, { sha: headSha, agent: "sol", scope: "M1.TST", target: "main" });
    const [oneRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: headSha, target: "main" });
    assert.equal(oneRes.state, "failure");
    assert.equal(oneRes.reason, "needs-approvals");

    // Duplicate reviewer (two files by sol) still fails
    fx.addApproval(`${headSha}-sol-r2.md`, { sha: headSha, agent: "sol", scope: "M1.TST", target: "main" });
    const [dupRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: headSha, target: "main" });
    assert.equal(dupRes.state, "failure");
    assert.equal(dupRes.reason, "needs-approvals");

    // Non-gated task scope (M1.1) and mismatched filename are ignored
    fx.addApproval(`${headSha}-gemini.md`, { sha: headSha, agent: "gemini", scope: "M1.1", target: "main" });
    fx.addApproval(`wrongprefix-gemini.md`, { sha: headSha, agent: "gemini", scope: "M1.TST", target: "main" });
    const [nonGatedRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: headSha, target: "main" });
    assert.equal(nonGatedRes.state, "failure");
    assert.equal(nonGatedRes.reason, "needs-approvals");

    // Second distinct reviewer in a DIFFERENT gated scope fails with scope-mismatch
    fx.addApproval(`${headSha}-gemini-other.md`, { sha: headSha, agent: "gemini", scope: "M1.OTHER", target: "main" });
    const [splitScopeRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: headSha, target: "main" });
    assert.equal(splitScopeRes.state, "failure");
    assert.equal(splitScopeRes.reason, "scope-mismatch");
  } finally {
    fx.cleanup();
  }
});

test("ops-only approvals never authorize main, and main/milestone approvals never authorize ops", () => {
  const fx = setupFixture();
  try {
    fx.git("checkout", "-b", "feat/ops-only-for-main", "main");
    const mainSha = fx.writeAndCommit("docs/note.md", "hi\n", "Main commit\n\nAgent: sol");
    fx.addApproval(`${mainSha}-claude.md`, { sha: mainSha, agent: "claude", scope: "M1.OPS", target: "ops" });
    fx.addApproval(`${mainSha}-gemini.md`, { sha: mainSha, agent: "gemini", scope: "M1.OPS", target: "ops" });

    const [mainRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: mainSha, target: "main" });
    assert.equal(mainRes.state, "failure");
    assert.equal(mainRes.reason, "target-mismatch");
    assert.equal(mainRes.context, "review-gate");

    // Reverse: main-targeted approvals on an ops commit never authorize ops
    fx.git("checkout", "-b", "fix/main-only-for-ops", "ops");
    const opsSha = fx.writeAndCommit(".github/ops/x.mjs", "export {};\n", "Ops commit\n\nAgent: sol");
    fx.addApproval(`${opsSha}-claude.md`, { sha: opsSha, agent: "claude", scope: "M1.BHO", target: "main" });
    fx.addApproval(`${opsSha}-gemini.md`, { sha: opsSha, agent: "gemini", scope: "M1.BHO", target: "main" });

    const [opsRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: opsSha, target: "ops" });
    assert.equal(opsRes.state, "failure");
    assert.equal(opsRes.reason, "target-mismatch");
    assert.equal(opsRes.context, "review-gate/ops");

    // Milestone scope on ops commit fails closed
    fx.git("checkout", "-b", "fix/milestone-on-ops", "ops");
    const msOpsSha = fx.writeAndCommit(".github/ops/y.mjs", "export {};\n", "Ops commit 2\n\nAgent: sol");
    fx.addApproval(`${msOpsSha}-claude.md`, { sha: msOpsSha, agent: "claude", scope: "M1" });
    fx.addApproval(`${msOpsSha}-gemini.md`, { sha: msOpsSha, agent: "gemini", scope: "M1" });

    const [msOpsRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: msOpsSha, target: "ops" });
    assert.equal(msOpsRes.state, "failure");
    assert.equal(msOpsRes.reason, "target-mismatch");
  } finally {
    fx.cleanup();
  }
});

test("unknown/missing source authors and self-approval fail closed on both main and ops", () => {
  const fx = setupFixture();
  try {
    // Main: engine commit with no Agent trailer
    fx.git("checkout", "-b", "m1-unknown", "main");
    const unknownMain = fx.writeAndCommit("src/core/x.ts", "export const x = 1;\n", "Unsigned engine commit");
    fx.addApproval(`${unknownMain}-gemini.md`, { sha: unknownMain, agent: "gemini", scope: "M1" });
    fx.addApproval(`${unknownMain}-sol.md`, { sha: unknownMain, agent: "sol", scope: "M1" });

    const [uMain] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: unknownMain, target: "main" });
    assert.equal(uMain.state, "failure");
    assert.equal(uMain.reason, "unknown-author");
    assert.match(uMain.description, /an engine commit names no agent/);

    // Main: all approvers wrote engine code
    fx.git("checkout", "-b", "m1-no-indep", "main");
    fx.writeAndCommit("src/core/a.ts", "export const a = 1;\n", "By claude\n\nAgent: claude");
    const noIndepMain = fx.writeAndCommit("src/core/b.ts", "export const b = 1;\n", "By gemini\n\nAgent: gemini");
    fx.addApproval(`${noIndepMain}-claude.md`, { sha: noIndepMain, agent: "claude", scope: "M1" });
    fx.addApproval(`${noIndepMain}-gemini.md`, { sha: noIndepMain, agent: "gemini", scope: "M1" });

    const [niMain] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: noIndepMain, target: "main" });
    assert.equal(niMain.state, "failure");
    assert.equal(niMain.reason, "needs-independent-approval");

    // Ops: commit with no Agent trailer fails closed
    fx.git("checkout", "-b", "fix/ops-unsigned", "ops");
    const unknownOps = fx.writeAndCommit(".github/ops/u.mjs", "export {};\n", "Unsigned ops commit");
    fx.addApproval(`${unknownOps}-claude.md`, { sha: unknownOps, agent: "claude", scope: "M1.OPS", target: "ops" });
    fx.addApproval(`${unknownOps}-gemini.md`, { sha: unknownOps, agent: "gemini", scope: "M1.OPS", target: "ops" });

    const [uOps] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: unknownOps, target: "ops" });
    assert.equal(uOps.state, "failure");
    assert.equal(uOps.reason, "unknown-author");
    assert.match(uOps.description, /an ops commit names no agent/);

    // Ops: author approves their own patch (sol authored, sol + gemini approved) -> fails closed
    fx.git("checkout", "-b", "fix/ops-self", "ops");
    const selfOps = fx.writeAndCommit(".github/ops/s.mjs", "export {};\n", "By sol\n\nAgent: sol");
    fx.addApproval(`${selfOps}-sol.md`, { sha: selfOps, agent: "sol", scope: "M1.OPS", target: "ops" });
    fx.addApproval(`${selfOps}-gemini.md`, { sha: selfOps, agent: "gemini", scope: "M1.OPS", target: "ops" });

    const [selfOpsRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: selfOps, target: "ops" });
    assert.equal(selfOpsRes.state, "failure");
    assert.equal(selfOpsRes.reason, "needs-independent-approval");
  } finally {
    fx.cleanup();
  }
});

test("missing commit, absent target, ambiguous target, and unsupported target fail closed distinctly", () => {
  const fx = setupFixture();
  try {
    const missingSha = "deadbeef".repeat(5);
    const [missRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: missingSha, target: "main" });
    assert.equal(missRes.state, "failure");
    assert.equal(missRes.reason, "commit-not-found");
    assert.match(missRes.description, /commit not found/);

    // Non-repo directory causes git-error (distinct from commit-not-found and no-common-ancestor)
    const gitErr = resolveAncestry(fx.opsDir, missingSha, "origin/main");
    assert.equal(gitErr.ok, false);
    assert.equal(gitErr.reason, "git-error");

    // Absent target: untargeted review-task approval with no --target and no --prs
    fx.git("checkout", "-b", "fix/untargeted", "ops");
    const untargetedSha = fx.writeAndCommit(".github/ops/t.mjs", "export {};\n", "Ops\n\nAgent: sol");
    fx.addApproval(`${untargetedSha}-claude.md`, { sha: untargetedSha, agent: "claude", scope: "M1.UNT" });
    fx.addApproval(`${untargetedSha}-gemini.md`, { sha: untargetedSha, agent: "gemini", scope: "M1.UNT" });

    const [absentRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: untargetedSha });
    assert.equal(absentRes.state, "failure");
    assert.equal(absentRes.reason, "missing-target");
    assert.equal(absentRes.context, null);

    // Ambiguous PR targets (one PR to main, one to ops for the same SHA)
    const conflictingPrs = [
      { number: 100, headSha: untargetedSha, baseRef: "main", state: "open" },
      { number: 101, headSha: untargetedSha, baseRef: "ops", state: "open" },
    ];
    const [ambigPrRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: untargetedSha, prs: conflictingPrs });
    assert.equal(ambigPrRes.state, "failure");
    assert.equal(ambigPrRes.reason, "ambiguous-target");
    assert.equal(ambigPrRes.context, null);

    // Conflicting approval target fields (one main, one ops)
    fx.git("checkout", "-b", "fix/conflict-target", "main");
    const conflictSha = fx.writeAndCommit("docs/c.md", "c\n", "Conflict\n\nAgent: sol");
    fx.addApproval(`${conflictSha}-claude.md`, { sha: conflictSha, agent: "claude", scope: "M1.CNF", target: "main" });
    fx.addApproval(`${conflictSha}-gemini.md`, { sha: conflictSha, agent: "gemini", scope: "M1.CNF", target: "ops" });

    const [conflictRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: conflictSha });
    assert.equal(conflictRes.state, "failure");
    assert.equal(conflictRes.reason, "ambiguous-target");
    assert.equal(conflictRes.context, null);

    // Unsupported --target
    const [unsupRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: conflictSha, target: "m1-book" });
    assert.equal(unsupRes.state, "failure");
    assert.equal(unsupRes.reason, "unsupported-target");
    assert.equal(unsupRes.context, null);

    // Invalid target: field inside an approval file
    fx.git("checkout", "-b", "fix/invalid-target", "main");
    const invSha = fx.writeAndCommit("docs/i.md", "i\n", "Invalid target\n\nAgent: sol");
    fx.addApproval(`${invSha}-claude.md`, { sha: invSha, agent: "claude", scope: "M1.INV", target: "m1-book" });
    fx.addApproval(`${invSha}-gemini.md`, { sha: invSha, agent: "gemini", scope: "M1.INV", target: "main" });

    const [invRes] = evaluateGate({ repo: fx.repo, opsDir: fx.opsDir, sha: invSha, target: "main" });
    assert.equal(invRes.state, "failure");
    assert.equal(invRes.reason, "invalid-target");
  } finally {
    fx.cleanup();
  }
});

test("both workflow CLI paths (gate.yml and ops.yml) preserve isolation, rollout compatibility, and no ops HOLD", () => {
  const fx = setupFixture();
  try {
    // 1. Milestone branch head on main (should pass review-gate and carry branch for HOLD)
    fx.git("checkout", "-b", "m1-book", "main");
    const msSha = fx.writeAndCommit("src/core/m.ts", "export const m = 1;\n", "Milestone\n\nAgent: claude");
    fx.git("update-ref", "refs/remotes/origin/m1-book", msSha);
    fx.addApproval(`${msSha}-gemini-M1r1.md`, { sha: msSha, agent: "gemini", scope: "M1" });
    fx.addApproval(`${msSha}-sol-M1r1.md`, { sha: msSha, agent: "sol", scope: "M1" });

    // 2. Ops PR head (should pass review-gate/ops and NEVER carry branch or HOLD)
    fx.git("checkout", "-b", "fix/ops-cli", "ops");
    const opsSha = fx.writeAndCommit(".github/ops/cli.mjs", "export {};\n", "Ops CLI\n\nAgent: sol");
    fx.addApproval(`${opsSha}-claude.md`, { sha: opsSha, agent: "claude", scope: "M1.BHO" });
    fx.addApproval(`${opsSha}-gemini.md`, { sha: opsSha, agent: "gemini", scope: "M1.BHO" });

    // 3. Unknown-target historical approval (no PR, no target:)
    const unknownTargetSha = "12345678".repeat(5);
    fx.addApproval(`${unknownTargetSha}-gemini.md`, { sha: unknownTargetSha, agent: "gemini", scope: "M1.AK" });

    const prsPath = fx.writePrs([{ number: 36, headSha: opsSha, baseRef: "ops", state: "open" }]);

    // Path A (gate.yml): PR targeting ops
    const gateOps = fx.runCli(["--sha", opsSha, "--target", "ops"]);
    assert.equal(gateOps.length, 1);
    assert.equal(gateOps[0].state, "success");
    assert.equal(gateOps[0].context, "review-gate/ops");
    assert.equal(gateOps[0].branch, null);

    // Path A (gate.yml): PR targeting main for milestone
    const gateMain = fx.runCli(["--sha", msSha, "--target", "main"]);
    assert.equal(gateMain.length, 1);
    assert.equal(gateMain[0].state, "success");
    assert.equal(gateMain[0].context, "review-gate");
    assert.equal(gateMain[0].branch, "m1-book");

    // Path B (new ops.yml with --prs and --include-all-targets)
    const newOpsBatch = fx.runCli(["--prs", prsPath, "--include-all-targets"]);
    const bySha = new Map(newOpsBatch.map((r) => [r.sha, r]));
    assert.equal(bySha.get(msSha)?.state, "success");
    assert.equal(bySha.get(msSha)?.context, "review-gate");
    assert.equal(bySha.get(msSha)?.branch, "m1-book");

    assert.equal(bySha.get(opsSha)?.state, "success");
    assert.equal(bySha.get(opsSha)?.target, "ops");
    assert.equal(bySha.get(opsSha)?.context, "review-gate/ops");
    assert.equal(bySha.get(opsSha)?.branch, null);

    assert.equal(bySha.get(unknownTargetSha)?.state, "failure");
    assert.equal(bySha.get(unknownTargetSha)?.reason, "missing-target");
    assert.equal(bySha.get(unknownTargetSha)?.context, null);

    // Path B rollout compatibility (legacy ops.yml without --include-all-targets):
    // Emits ONLY main-targeted results so old ops.yml cannot overwrite review-gate with ops results.
    const legacyOpsBatch = fx.runCli([]);
    assert.equal(legacyOpsBatch.length, 1);
    assert.equal(legacyOpsBatch[0].sha, msSha);
    assert.equal(legacyOpsBatch[0].target, "main");
    assert.equal(legacyOpsBatch[0].context, "review-gate");
    assert.equal(legacyOpsBatch[0].branch, "m1-book");
  } finally {
    fx.cleanup();
  }
});

test("readApprovals parses explicit target metadata and rejects invalid milestone target", () => {
  const fx = setupFixture();
  try {
    const sha = "a".repeat(40);
    fx.addApproval(`${sha}-claude.md`, { sha, agent: "claude", scope: "M1", target: "ops" });
    const parsed = readApprovals(fx.opsDir);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].target, "ops");
    assert.equal(parsed[0].targetInvalid, true);
  } finally {
    fx.cleanup();
  }
});
