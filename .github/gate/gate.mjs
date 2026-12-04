// The review gate (ops RUN.md, step 6). Reads the approvals on the ops branch and
// decides, for each gated commit someone has approved (or for one commit given
// with --sha), whether it may enter its intended target branch (main or ops):
//
//   main (status context "review-gate", base origin/main):
//     - commit must exist and share a common ancestor with origin/main;
//     - at least two distinct agents approve that exact commit in the same gated scope
//       (a milestone `M0`, or a review task `M1.BHR` whose id ends in letters);
//     - approvals explicitly targeted at `ops` never count toward `main`;
//     - at least one approver wrote none of the commit range's engine code
//       (non-merge commits since merge-base that change source files under src/,
//       by their "Agent:" line; an engine commit naming no known agent fails closed).
//     - only a milestone branch head (`m<n>-*`) passing on `main` with a milestone
//       scope reports a non-null `branch` eligible for HOLD.
//
//   ops (status context "review-gate/ops", base origin/ops):
//     - commit must exist and share a common ancestor with origin/ops;
//     - at least two distinct agents approve that exact commit in the same review-task
//       scope (`M1.BHO`, etc.; milestone scopes never apply to `ops`);
//     - approvals explicitly targeted at `main` never count toward `ops`;
//     - at least two approvers are independent of every non-merge commit in
//       `merge-base..sha` (neither author nor contributor approves their own ops patch;
//       an ops commit naming no known agent fails closed);
//     - `branch` is always null: ops evaluations never trigger HOLD and never write
//       to the `review-gate` status context.
//
// Routing metadata:
//   - Approvals may declare an explicit `target: main` or `target: ops` header line.
//   - Historical approvals without `target:` remain readable without silently broadening
//     them: milestone scopes (`M0`) implicitly target `main`; untargeted review-task
//     scopes (`M1.BHO`, `M1.BHR`) bind only via verified PR metadata (`--target` from
//     a pull_request workflow event, or `--prs <json>` from GitHub PR records).
//   - Missing, unsupported or conflicting targets fail closed with context null.
//
// Prints one JSON object per evaluated commit:
//   {sha, target, context, state, reason, description, branch, scope}
//
// Usage:
//   node gate.mjs --repo <clone> --ops <ops checkout>
//     [--sha <sha>] [--target <main|ops>] [--scope <scope>]
//     [--prs <prs.json>] [--include-all-targets]
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { AGENTS, agentFromMessage } from "./agent.mjs";

export const SUPPORTED_TARGETS = new Set(["main", "ops"]);
export const MILESTONE_SCOPE = /^M\d+$/;
export const REVIEW_TASK_SCOPE = /^M\d+\.[A-Z]+$/;
export const GATED_SCOPE = /^M\d+(\.[A-Z]+)?$/;

export function contextForTarget(target) {
  if (target === "main") return "review-gate";
  if (target === "ops") return "review-gate/ops";
  return null;
}

export function baseRefForTarget(target) {
  if (target === "main") return "origin/main";
  if (target === "ops") return "origin/ops";
  return null;
}

function runGit(repo, args) {
  const res = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  return {
    status: res.status,
    stdout: (res.stdout ?? "").trim(),
    stderr: (res.stderr ?? "").trim(),
    error: res.error ?? null,
  };
}

export function readApprovals(opsDir) {
  const dir = join(opsDir, "approvals");
  const out = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".md") || name === "README.md") continue;
    const fields = {};
    for (const line of readFileSync(join(dir, name), "utf8").split(/\r?\n/).slice(0, 12)) {
      const m = line.match(/^(sha|agent|scope|verdict|target):\s*(\S+)/i);
      if (m) fields[m[1].toLowerCase()] = m[2].trim();
    }
    const sha = (fields.sha ?? "").toLowerCase();
    const agent = (fields.agent ?? "").toLowerCase();
    const verdict = (fields.verdict ?? "").toLowerCase();
    const scope = fields.scope ?? "";
    if (!/^[0-9a-f]{40}$/.test(sha) || !AGENTS.has(agent) || verdict !== "approve") continue;
    if (!name.toLowerCase().startsWith(sha)) continue; // the file name must name the commit it approves
    if (!GATED_SCOPE.test(scope)) continue; // a task's approval, or no scope: not the gate's
    const rawTarget = fields.target ? fields.target.toLowerCase() : null;
    const targetInvalid =
      rawTarget !== null && (!SUPPORTED_TARGETS.has(rawTarget) || (MILESTONE_SCOPE.test(scope) && rawTarget !== "main"));
    out.push({ sha, agent, scope, target: rawTarget, targetInvalid, file: name });
  }
  return out;
}

export function readPullRequests(prsPath) {
  if (!prsPath) return [];
  const raw = JSON.parse(readFileSync(prsPath, "utf8"));
  if (!Array.isArray(raw)) throw new Error(`Expected JSON array in ${prsPath}`);
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const headSha = String(item.headSha ?? item.head?.sha ?? "").toLowerCase();
    const baseRef = String(item.baseRef ?? item.base?.ref ?? "").trim();
    if (!/^[0-9a-f]{40}$/.test(headSha) || !baseRef) continue;
    out.push({
      number: item.number ?? null,
      headSha,
      baseRef,
      state: item.state ?? null,
    });
  }
  return out;
}

export function prsForSha(prs, sha) {
  const needle = sha.toLowerCase();
  return prs.filter((p) => p.headSha === needle);
}

export function resolveAncestry(repo, sha, baseRef) {
  const obj = runGit(repo, ["cat-file", "-t", sha]);
  if (obj.error) {
    return { ok: false, reason: "git-error", description: `git failure checking commit: ${obj.error.message}` };
  }
  if (obj.status !== 0) {
    const err = obj.stderr.toLowerCase();
    if (obj.status === 128 && (err.includes("could not get object info") || err.includes("not a valid object name") || err.includes("bad file"))) {
      return { ok: false, reason: "commit-not-found", description: "commit not found in the repository" };
    }
    return { ok: false, reason: "git-error", description: `git failure checking commit: ${obj.stderr || `exit ${obj.status}`}` };
  }
  if (obj.stdout !== "commit") {
    return { ok: false, reason: "commit-not-found", description: `object is not a commit (${obj.stdout})` };
  }

  const baseCheck = runGit(repo, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`]);
  if (baseCheck.error) {
    return { ok: false, reason: "git-error", description: `git failure checking ${baseRef}: ${baseCheck.error.message}` };
  }
  if (baseCheck.status !== 0) {
    return { ok: false, reason: "missing-base", description: `base ref ${baseRef} not found in the repository` };
  }

  const mb = runGit(repo, ["merge-base", sha, baseRef]);
  if (mb.error) {
    return { ok: false, reason: "git-error", description: `git merge-base failed: ${mb.error.message}` };
  }
  if (mb.status === 1 && !mb.stderr) {
    return { ok: false, reason: "no-common-ancestor", description: `no common ancestor with ${baseRef}` };
  }
  if (mb.status !== 0 || !mb.stdout) {
    return { ok: false, reason: "git-error", description: `git merge-base failed for ${baseRef}: ${mb.stderr || `exit ${mb.status}`}` };
  }

  return { ok: true, base: mb.stdout };
}

function readAuthorsInRange(repo, base, sha, pathspecs = []) {
  const args = ["log", "--no-merges", "--format=%H%x1f%B%x1e", `${base}..${sha}`];
  if (pathspecs.length > 0) args.push("--", ...pathspecs);
  const res = runGit(repo, args);
  if (res.error || res.status !== 0) {
    return {
      ok: false,
      reason: "git-error",
      description: `git log failed reading commit authors: ${res.error?.message || res.stderr || `exit ${res.status}`}`,
    };
  }
  const authors = new Set();
  for (const rec of res.stdout.split("\x1e")) {
    const [hash, body] = rec.trim().split("\x1f");
    if (!hash) continue;
    authors.add(agentFromMessage(body ?? ""));
  }
  return { ok: true, authors };
}

export function engineAuthors(repo, base, sha) {
  // Engine code is source under src/; placeholders and notes there don't make an author.
  const code = ["ts", "mts", "cts", "tsx", "js", "mjs", "cjs"].map((ext) => `:(glob)src/**/*.${ext}`);
  return readAuthorsInRange(repo, base, sha, code);
}

export function opsAuthors(repo, base, sha) {
  // Operational PRs have no src/; every non-merge commit in the PR counts as an author.
  return readAuthorsInRange(repo, base, sha, []);
}

export function branchesAt(repo, sha) {
  const res = runGit(repo, ["for-each-ref", "--format=%(refname:short)", "--points-at", sha, "refs/remotes/origin"]);
  if (res.error || res.status !== 0 || !res.stdout) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((b) => b.replace(/^origin\//, ""))
    .filter((b) => /^m\d+-/.test(b));
}

function isApprovalEligible(a, target, { verifiedPrTarget = null, explicitTarget = null, scopeFilter = null } = {}) {
  if (a.targetInvalid) return false;
  if (scopeFilter && a.scope !== scopeFilter) return false;
  if (MILESTONE_SCOPE.test(a.scope)) {
    if (target !== "main") return false;
    return a.target === null || a.target === "main";
  }
  // Review-task scope (M<n>.<LETTERS>)
  if (a.target !== null) return a.target === target;
  if (verifiedPrTarget !== null) return verifiedPrTarget === target;
  if (explicitTarget !== null) return explicitTarget === target;
  return false;
}

export function judgeForTarget(repo, sha, target, approvals, options = {}) {
  const normalizedSha = sha.toLowerCase();
  if (!SUPPORTED_TARGETS.has(target)) {
    return {
      sha: normalizedSha,
      target,
      context: null,
      state: "failure",
      reason: "unsupported-target",
      description: `unsupported target branch: ${target}`.slice(0, 140),
      branch: null,
      scope: null,
    };
  }

  const context = contextForTarget(target);
  const baseRef = baseRefForTarget(target);
  const allForSha = approvals.filter((a) => a.sha === normalizedSha);

  const invalidApproval = allForSha.find((a) => a.targetInvalid);
  if (invalidApproval) {
    return {
      sha: normalizedSha,
      target,
      context,
      state: "failure",
      reason: "invalid-target",
      description: `approval ${invalidApproval.file} has invalid target "${invalidApproval.target}" for scope ${invalidApproval.scope}`.slice(0, 140),
      branch: null,
      scope: null,
    };
  }

  const ancestry = resolveAncestry(repo, normalizedSha, baseRef);
  if (!ancestry.ok) {
    return {
      sha: normalizedSha,
      target,
      context,
      state: "failure",
      reason: ancestry.reason,
      description: ancestry.description.slice(0, 140),
      branch: null,
      scope: null,
    };
  }

  const authorRes = target === "main"
    ? engineAuthors(repo, ancestry.base, normalizedSha)
    : opsAuthors(repo, ancestry.base, normalizedSha);
  if (!authorRes.ok) {
    return {
      sha: normalizedSha,
      target,
      context,
      state: "failure",
      reason: authorRes.reason,
      description: authorRes.description.slice(0, 140),
      branch: null,
      scope: null,
    };
  }

  const authors = authorRes.authors;
  const authorKind = target === "main" ? "engine code" : "ops commits";
  const requiredIndependent = target === "main" ? 1 : 2;

  const eligible = allForSha.filter((a) => isApprovalEligible(a, target, options));
  const byScope = new Map();
  for (const a of eligible) {
    if (!byScope.has(a.scope)) byScope.set(a.scope, new Set());
    byScope.get(a.scope).add(a.agent);
  }

  const milestoneBranch = target === "main" ? (branchesAt(repo, normalizedSha)[0] ?? null) : null;

  // Check whether any single scope satisfies the target's requirements.
  for (const [scope, approvers] of byScope.entries()) {
    const independent = authors.has("unknown") ? [] : [...approvers].filter((a) => !authors.has(a));
    if (approvers.size >= 2 && independent.length >= requiredIndependent) {
      const who = `approved by ${[...approvers].join(", ")}; ${authorKind} by ${[...authors].join(", ") || "nobody"}`;
      const branch = target === "main" && MILESTONE_SCOPE.test(scope) ? milestoneBranch : null;
      return {
        sha: normalizedSha,
        target,
        context,
        state: "success",
        reason: "approved",
        description: who.slice(0, 140),
        branch,
        scope,
      };
    }
  }

  // No single scope passed: classify the failure precisely.
  if (eligible.length === 0) {
    if (allForSha.length > 0) {
      const otherTargets = [...new Set(allForSha.map((a) => a.target ?? (MILESTONE_SCOPE.test(a.scope) ? "main" : "untargeted")))];
      const msg = options.scopeFilter
        ? `needs two ${target} approvals in scope ${options.scopeFilter}`
        : `needs two ${target} approvals (found only ${otherTargets.join(", ")}-targeted approvals)`;
      return {
        sha: normalizedSha,
        target,
        context,
        state: "failure",
        reason: options.scopeFilter ? "scope-mismatch" : "target-mismatch",
        description: msg.slice(0, 140),
        branch: null,
        scope: null,
      };
    }
    const who = `approved by nobody; ${authorKind} by ${[...authors].join(", ") || "nobody"}`;
    return {
      sha: normalizedSha,
      target,
      context,
      state: "pending",
      reason: "needs-approvals",
      description: `needs two approvals: ${who}`.slice(0, 140),
      branch: null,
      scope: null,
    };
  }

  // Pick the strongest eligible scope for reporting.
  let bestScope = null;
  let bestApprovers = new Set();
  for (const [scope, approvers] of byScope.entries()) {
    if (approvers.size > bestApprovers.size) {
      bestScope = scope;
      bestApprovers = approvers;
    }
  }

  const allEligibleAgents = new Set(eligible.map((a) => a.agent));
  if (bestApprovers.size < 2 && allEligibleAgents.size >= 2) {
    const scopes = [...byScope.keys()].join(", ");
    return {
      sha: normalizedSha,
      target,
      context,
      state: "failure",
      reason: "scope-mismatch",
      description: `needs two approvals in the same scope (split across ${scopes})`.slice(0, 140),
      branch: null,
      scope: null,
    };
  }

  const who = `approved by ${[...bestApprovers].join(", ") || "nobody"}; ${authorKind} by ${[...authors].join(", ") || "nobody"}`;
  let reason;
  let need;
  if (bestApprovers.size < 2) {
    reason = "needs-approvals";
    need = "needs two approvals";
  } else if (authors.has("unknown")) {
    reason = "unknown-author";
    need = target === "main" ? "an engine commit names no agent" : "an ops commit names no agent";
  } else {
    reason = "needs-independent-approval";
    need =
      target === "main"
        ? "needs one approval from a model with no engine code here"
        : "needs two independent approvals from models that did not author this ops change";
  }

  return {
    sha: normalizedSha,
    target,
    context,
    state: "failure",
    reason,
    description: `${need}: ${who}`.slice(0, 140),
    branch: target === "main" && bestScope && MILESTONE_SCOPE.test(bestScope) ? milestoneBranch : null,
    scope: bestScope,
  };
}

export function resolveBatchTarget(sha, approvals, prs) {
  const normalizedSha = sha.toLowerCase();
  const shaApprovals = approvals.filter((a) => a.sha === normalizedSha);

  const invalidApproval = shaApprovals.find((a) => a.targetInvalid);
  if (invalidApproval) {
    return {
      ok: false,
      reason: "invalid-target",
      description: `approval ${invalidApproval.file} has invalid target "${invalidApproval.target}" for scope ${invalidApproval.scope}`,
    };
  }

  const explicitTargets = new Set(shaApprovals.filter((a) => a.target !== null).map((a) => a.target));
  const hasMilestone = shaApprovals.some((a) => MILESTONE_SCOPE.test(a.scope));
  const matchingPrs = prsForSha(prs, normalizedSha);
  const prBases = new Set(matchingPrs.map((p) => p.baseRef));

  if (prBases.size > 1) {
    return {
      ok: false,
      reason: "ambiguous-target",
      description: `ambiguous PR targets for commit: ${[...prBases].join(", ")}`,
    };
  }
  if (prBases.size === 1) {
    const [prBase] = prBases;
    if (!SUPPORTED_TARGETS.has(prBase)) {
      return {
        ok: false,
        reason: "unsupported-target",
        description: `unsupported PR target branch: ${prBase}`,
      };
    }
    if (explicitTargets.size > 1) {
      return {
        ok: false,
        reason: "ambiguous-target",
        description: `conflicting target metadata in approvals: ${[...explicitTargets].join(", ")}`,
      };
    }
    // PR base is verified; if approvals target a different branch, judgeForTarget will fail closed with target-mismatch.
    return { ok: true, target: prBase, verifiedPrTarget: prBase };
  }

  if (explicitTargets.size > 1) {
    return {
      ok: false,
      reason: "ambiguous-target",
      description: `conflicting target metadata in approvals: ${[...explicitTargets].join(", ")}`,
    };
  }
  if (explicitTargets.size === 1) {
    const [target] = explicitTargets;
    if (hasMilestone && target !== "main") {
      return {
        ok: false,
        reason: "ambiguous-target",
        description: `milestone scope cannot target ${target}`,
      };
    }
    return { ok: true, target, verifiedPrTarget: null };
  }

  if (hasMilestone) {
    return { ok: true, target: "main", verifiedPrTarget: null };
  }

  return {
    ok: false,
    reason: "missing-target",
    description: "target branch unknown: specify target in approval or provide verified PR metadata",
  };
}

export function evaluateGate({ repo = ".", opsDir = "ops", sha = null, target = null, scope = null, prs = [], includeAllTargets = false }) {
  const approvals = readApprovals(opsDir);

  if (sha) {
    const normalizedSha = sha.toLowerCase();
    if (target) {
      const matchingPrs = prsForSha(prs, normalizedSha);
      const prBases = new Set(matchingPrs.map((p) => p.baseRef));
      const verifiedPrTarget = prBases.size === 1 && SUPPORTED_TARGETS.has([...prBases][0]) ? [...prBases][0] : null;
      return [
        judgeForTarget(repo, normalizedSha, target.toLowerCase(), approvals, {
          verifiedPrTarget,
          explicitTarget: target.toLowerCase(),
          scopeFilter: scope,
        }),
      ];
    }
    const resolved = resolveBatchTarget(normalizedSha, approvals, prs);
    if (!resolved.ok) {
      return [
        {
          sha: normalizedSha,
          target: null,
          context: null,
          state: "failure",
          reason: resolved.reason,
          description: resolved.description.slice(0, 140),
          branch: null,
          scope: null,
        },
      ];
    }
    return [
      judgeForTarget(repo, normalizedSha, resolved.target, approvals, {
        verifiedPrTarget: resolved.verifiedPrTarget,
        explicitTarget: null,
        scopeFilter: scope,
      }),
    ];
  }

  // Batch mode over all gated approvals.
  const shas = [...new Set(approvals.map((a) => a.sha))];
  const results = [];
  for (const s of shas) {
    const resolved = resolveBatchTarget(s, approvals, prs);
    if (!resolved.ok) {
      if (includeAllTargets) {
        results.push({
          sha: s,
          target: null,
          context: null,
          state: "failure",
          reason: resolved.reason,
          description: resolved.description.slice(0, 140),
          branch: null,
          scope: null,
        });
      }
      continue;
    }
    if (!includeAllTargets && resolved.target !== "main") {
      // Legacy callers (e.g. pre-rollout ops.yml) hardcode context=review-gate;
      // never emit non-main results unless the caller opts in with --include-all-targets.
      continue;
    }
    results.push(
      judgeForTarget(repo, s, resolved.target, approvals, {
        verifiedPrTarget: resolved.verifiedPrTarget,
        explicitTarget: null,
        scopeFilter: scope,
      }),
    );
  }
  return results;
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--include-all-targets") {
      args.includeAllTargets = true;
    } else if (a.startsWith("--")) {
      args[a.slice(2)] = argv[i + 1];
      i++;
    }
  }
  return args;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  const prs = args.prs ? readPullRequests(args.prs) : [];
  const results = evaluateGate({
    repo: args.repo ?? ".",
    opsDir: args.ops ?? "ops",
    sha: args.sha ?? null,
    target: args.target ?? null,
    scope: args.scope ?? null,
    prs,
    includeAllTargets: Boolean(args.includeAllTargets),
  });
  for (const r of results) console.log(JSON.stringify(r));
}
