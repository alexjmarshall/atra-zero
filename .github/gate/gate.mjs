// The review gate (ops RUN.md, step 6): one exact-revision, independently authored
// approval, bound to the destination it approves and the scope under review.
//
// Every approval is bound, once and for all, to one destination:
//   - an explicit `target: main` or `target: ops` header;
//   - otherwise a verified legacy binding (LEGACY_TARGETS, from merged PR records);
//   - otherwise `main` (the semantics the deployed gate has always had).
// A milestone scope (`M1`) binds only to main; an unknown target, or a milestone
// scope targeted elsewhere, makes the approval count for nothing. Pull-request
// metadata never routes an approval: retargeting a PR, or opening another PR with
// the same head, cannot move an approval to another destination.
//
// A candidate (commit, destination) is judged against the scope expected of it,
// taken from trusted metadata, never from the approvals themselves:
//   - main, at a milestone branch head (`m<n>-*`): scope `M<n>`; only this case
//     reports a `branch`, and so only this case can raise HOLD;
//   - otherwise: the one queue task on ops (QUEUE.md, QUEUE-M0.md) whose `sha`
//     field pins this exact revision; none, or several, fails closed.
//
// Independence: for a milestone, the approver wrote no engine source (src/) in
// merge-base..sha; for any other scope, the approver wrote or contributed to no
// commit in merge-base..sha (recovered contributors included). Unknown
// attribution fails closed.
//
//   main: status context "review-gate", ancestry against origin/main.
//   ops:  status context "review-gate/ops", ancestry against origin/ops (a
//         disconnected history). Never a branch, never HOLD, never "review-gate".
//
// Prints one JSON object per judged candidate:
//   {sha, target, context, state, reason, description, branch, scope}
//
// Usage:
//   node gate.mjs --repo <clone> --ops <ops checkout> [--sha <sha> [--target main|ops]]
//                 [--include-all-targets]
// With --sha, judges that commit for --target (default main). Without it, judges
// every (commit, destination) named by a current or superseded approval, so a
// superseded approval's earlier success is overwritten; main only, unless
// --include-all-targets (the legacy ops.yml posts every result as "review-gate").
// `--prs <file>` is accepted for the companion ops.yml and ignored.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { AGENTS, authorsFromMessage } from "./agent.mjs";

export const SUPPORTED_TARGETS = new Set(["main", "ops"]);
export const MILESTONE_SCOPE = /^M\d+$/;
export const REVIEW_SCOPE = /^M\d+\.[A-Z]+$/;
const SHA = /^[0-9a-f]{40}$/;

// Approvals written before `target:` existed, whose destination is verified from
// the merged pull request: PR #36 (M1.BHO) merged fix/blocker-notification into ops.
export const LEGACY_TARGETS = Object.freeze({
  "38861bbfd6fc1b6893662361c6c370f6bfcc59b1": "ops",
});

export const contextForTarget = (t) => (t === "main" ? "review-gate" : t === "ops" ? "review-gate/ops" : null);
const baseRefForTarget = (t) => `origin/${t}`;

function runGit(repo, args) {
  const res = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  return { status: res.status, stdout: (res.stdout ?? "").trim(), stderr: (res.stderr ?? "").trim(), error: res.error ?? null };
}

function approvalFiles(dir, recursive) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { if (recursive) out.push(...approvalFiles(path, true)); continue; }
    if (name.endsWith(".md") && name !== "README.md") out.push({ name, path });
  }
  return out;
}

// One approval: {sha, agent, scope, target, file}. Malformed files are skipped;
// they can never count. `target` is the bound destination, or null if invalid.
export function readApprovals(opsDir, { superseded = false } = {}) {
  const dir = superseded ? join(opsDir, "approvals", "superseded") : join(opsDir, "approvals");
  const out = [];
  for (const { name, path } of approvalFiles(dir, superseded)) {
    const fields = {};
    let duplicate = false;
    for (const line of readFileSync(path, "utf8").split(/\r?\n/).slice(0, 12)) {
      const m = line.match(/^(sha|agent|scope|verdict|target):\s*(\S+)\s*$/i);
      if (!m) continue;
      const key = m[1].toLowerCase();
      if (Object.hasOwn(fields, key)) duplicate = true;
      fields[key] = m[2];
    }
    if (duplicate) continue;
    const sha = (fields.sha ?? "").toLowerCase();
    const agent = (fields.agent ?? "").toLowerCase();
    const scope = fields.scope ?? "";
    if (!SHA.test(sha) || !AGENTS.has(agent) || (fields.verdict ?? "").toLowerCase() !== "approve") continue;
    if (!name.toLowerCase().startsWith(sha)) continue; // the file must name the commit it approves
    if (!MILESTONE_SCOPE.test(scope) && !REVIEW_SCOPE.test(scope)) continue;
    let target = fields.target !== undefined ? fields.target.toLowerCase() : (LEGACY_TARGETS[sha] ?? "main");
    if (!SUPPORTED_TARGETS.has(target) || (MILESTONE_SCOPE.test(scope) && target !== "main")) target = null;
    out.push({ sha, agent, scope, target, file: name });
  }
  return out;
}

// Queue tasks pinned to a revision: [{id, sha}] from each line's `· sha <hex> ·` field.
export function readQueuePins(opsDir) {
  const pins = [];
  for (const file of ["QUEUE.md", "QUEUE-M0.md"]) {
    const path = join(opsDir, file);
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
      const m = line.match(/^- \[.\] (M\d+(?:\.[A-Za-z0-9]+)*) · .*?· sha ([0-9a-f]{7,40}) ·/);
      if (m) pins.push({ id: m[1], sha: m[2] });
    }
  }
  return pins;
}

export function resolveAncestry(repo, sha, baseRef) {
  const obj = runGit(repo, ["cat-file", "-t", sha]);
  if (obj.error) return { ok: false, reason: "git-error", description: `git failure checking commit: ${obj.error.message}` };
  if (obj.status !== 0) {
    const err = obj.stderr.toLowerCase();
    if (/could not get object info|not a valid object name|bad file/.test(err)) return { ok: false, reason: "commit-not-found", description: "commit not found in the repository" };
    return { ok: false, reason: "git-error", description: `git failure checking commit: ${obj.stderr || `exit ${obj.status}`}` };
  }
  if (obj.stdout !== "commit") return { ok: false, reason: "commit-not-found", description: `object is not a commit (${obj.stdout})` };
  const base = runGit(repo, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`]);
  if (base.error) return { ok: false, reason: "git-error", description: `git failure checking ${baseRef}: ${base.error.message}` };
  if (base.status !== 0) return { ok: false, reason: "missing-base", description: `base ref ${baseRef} not found in the repository` };
  const mb = runGit(repo, ["merge-base", sha, baseRef]);
  if (mb.error) return { ok: false, reason: "git-error", description: `git merge-base failed: ${mb.error.message}` };
  if (mb.status === 1 && !mb.stderr) return { ok: false, reason: "no-common-ancestor", description: `no common ancestor with ${baseRef}` };
  if (mb.status !== 0 || !mb.stdout) return { ok: false, reason: "git-error", description: `git merge-base failed for ${baseRef}: ${mb.stderr || `exit ${mb.status}`}` };
  return { ok: true, base: mb.stdout };
}

function authorsInRange(repo, base, sha, engineOnly) {
  const code = ["ts", "mts", "cts", "tsx", "js", "mjs", "cjs"].map((ext) => `:(glob)src/**/*.${ext}`);
  const res = runGit(repo, ["log", "--no-merges", "--format=%H%x1f%B%x1e", `${base}..${sha}`, ...(engineOnly ? ["--", ...code] : [])]);
  if (res.error || res.status !== 0) return null;
  const authors = new Set();
  for (const rec of res.stdout.split("\x1e")) {
    const [hash, body] = rec.trim().split("\x1f");
    if (hash) for (const a of authorsFromMessage(body ?? "")) authors.add(a);
  }
  return authors;
}

function milestoneBranchesAt(repo, sha) {
  const res = runGit(repo, ["for-each-ref", "--format=%(refname:short)", "--points-at", sha, "refs/remotes/origin"]);
  if (res.error || res.status !== 0) return null;
  return res.stdout.split(/\r?\n/).map((b) => b.replace(/^origin\//, "")).filter((b) => /^m\d+-/.test(b));
}

export function judge(repo, sha, target, approvals, pins) {
  sha = String(sha).toLowerCase();
  const context = contextForTarget(target);
  const result = (state, reason, description, extra = {}) =>
    ({ sha, target, context, state, reason, description: description.slice(0, 140), branch: null, scope: null, ...extra });
  if (!context) return result("failure", "unsupported-target", `unsupported target branch: ${target}`);
  if (!SHA.test(sha)) return result("failure", "invalid-sha", "invalid commit SHA");
  const ancestry = resolveAncestry(repo, sha, baseRefForTarget(target));
  if (!ancestry.ok) return result("failure", ancestry.reason, ancestry.description);

  // The scope expected of this candidate, from trusted metadata.
  let scope, branch = null;
  if (target === "main") {
    const branches = milestoneBranchesAt(repo, sha);
    if (branches === null) return result("failure", "git-error", "cannot list milestone branches");
    if (branches.length > 1) return result("failure", "ambiguous-scope", `ambiguous milestone branch: ${branches.join(", ")}`);
    if (branches.length) { branch = branches[0]; scope = branch.split("-")[0].toUpperCase(); }
  }
  if (!scope) {
    const ids = [...new Set(pins.filter((p) => sha.startsWith(p.sha)).map((p) => p.id))].filter((id) => REVIEW_SCOPE.test(id));
    if (ids.length > 1) return result("failure", "ambiguous-scope", `several queue tasks pin this revision: ${ids.join(", ")}`);
    if (!ids.length) return result("failure", "no-expected-scope", "no review task in the ops queue pins this exact revision");
    scope = ids[0];
  }

  const forSha = approvals.filter((a) => a.sha === sha);
  const eligible = forSha.filter((a) => a.target === target && a.scope === scope);
  if (!eligible.length) {
    return forSha.length
      ? result("failure", "no-eligible-approval", `needs one ${target} approval in scope ${scope} for this exact revision`, { scope })
      : result("pending", "needs-approval", `needs one ${target} approval in scope ${scope} for this exact revision`, { scope });
  }
  const milestone = MILESTONE_SCOPE.test(scope);
  const authors = authorsInRange(repo, ancestry.base, sha, milestone);
  if (!authors) return result("failure", "git-error", "cannot establish author independence", { scope });
  if (authors.has("unknown")) return result("failure", "unknown-author", "unrecognised commit attribution", { scope });
  const independent = [...new Set(eligible.map((a) => a.agent))].filter((a) => !authors.has(a));
  const kind = milestone ? "engine code" : "patch";
  if (!independent.length) {
    return result("failure", "needs-independent-approval",
      milestone ? "needs a reviewer with no milestone engine code" : "needs a reviewer who did not author the patch", { scope });
  }
  return result("success", "approved", `independent approval by ${independent.join(", ")}; ${kind} by ${[...authors].join(", ") || "nobody"}`,
    { scope, branch: target === "main" && milestone ? branch : null });
}

export function evaluateGate({ repo = ".", opsDir = "ops", sha = null, target = null, includeAllTargets = false }) {
  const approvals = readApprovals(opsDir);
  const pins = readQueuePins(opsDir);
  if (sha) return [judge(repo, sha, (target ?? "main").toLowerCase(), approvals, pins)];
  const candidates = new Map();
  for (const a of [...approvals, ...readApprovals(opsDir, { superseded: true })]) {
    if (a.target === null || (!includeAllTargets && a.target !== "main")) continue;
    candidates.set(`${a.sha} ${a.target}`, [a.sha, a.target]);
  }
  return [...candidates.values()].map(([s, t]) => judge(repo, s, t, approvals, pins));
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--include-all-targets") args.includeAllTargets = true;
    else if (argv[i].startsWith("--")) args[argv[i].slice(2)] = argv[++i];
  }
  const results = evaluateGate({
    repo: args.repo ?? ".", opsDir: args.ops ?? "ops", sha: args.sha ?? null,
    target: args.target ?? null, includeAllTargets: Boolean(args.includeAllTargets),
  });
  for (const r of results) console.log(JSON.stringify(r));
}
