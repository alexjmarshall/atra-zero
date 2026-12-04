// Formal gate: one exact-revision, independently authored approval.
// Milestone scope: the reviewer wrote no engine source in the milestone.
// Other main-change scopes: the reviewer did not contribute to the patch.
// The designer separately verifies Gemini's milestone review before merging.
// Operational target routing remains M1.RGF/RGO's responsibility.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AGENTS, authorsFromMessage } from "./agent.mjs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith("--") ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []),
);
const repo = args.repo ?? ".";
const opsDir = args.ops ?? "ops";
const MILESTONE_SCOPE = /^M\d+$/;
const REVIEW_SCOPE = /^M\d+\.[A-Z]+$/;
const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim();

function readApprovals() {
  const out = [];
  for (const name of readdirSync(join(opsDir, "approvals"))) {
    if (!name.endsWith(".md") || name === "README.md") continue;
    const fields = {};
    let invalid = false;
    for (const line of readFileSync(join(opsDir, "approvals", name), "utf8").split(/\r?\n/).slice(0, 12)) {
      const m = line.match(/^(sha|agent|scope|verdict|target):\s*(\S+)\s*$/i);
      if (!m) continue;
      const key = m[1].toLowerCase();
      if (Object.hasOwn(fields, key)) invalid = true;
      fields[key] = m[2].trim();
    }
    if (invalid) continue;
    const {sha, scope, verdict, target} = fields;
    const agent = (fields.agent ?? "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(sha ?? "") || !AGENTS.has(agent) || verdict !== "approve") continue;
    if (!name.startsWith(sha)) continue;
    if (!MILESTONE_SCOPE.test(scope ?? "") && !REVIEW_SCOPE.test(scope ?? "")) continue;
    if (target !== undefined && target !== "main") continue;
    out.push({sha, agent, scope});
  }
  return out;
}

function authorsBetween(base, sha, milestone) {
  const code = ["ts", "mts", "cts", "tsx", "js", "mjs", "cjs"].map(ext => `:(glob)src/**/*.${ext}`);
  const log = git("log", "--no-merges", "--format=%H%x1f%B%x1e", `${base}..${sha}`, ...(milestone ? ["--", ...code] : []));
  const authors = new Set();
  for (const rec of log.split("\x1e")) {
    const [hash, body] = rec.trim().split("\x1f");
    if (!hash) continue;
    for (const author of authorsFromMessage(body ?? "")) authors.add(author);
  }
  return authors;
}

function milestoneBranchesAt(sha) {
  return git("for-each-ref", "--format=%(refname:short)", "--points-at", sha, "refs/remotes/origin")
    .split("\n").map(b => b.replace(/^origin\//, "")).filter(b => /^m\d+-/.test(b));
}

function judge(sha, approvals) {
  const result = (state, description, branch = null) => ({sha, state, description: description.slice(0, 140), branch});
  const candidates = approvals.filter(a => a.sha === sha);
  if (!/^[0-9a-f]{40}$/.test(sha)) return result("failure", "invalid commit SHA");
  let base, branches;
  try {
    base = git("merge-base", sha, "origin/main");
    if (!base) return result("failure", "no common ancestor with main");
    branches = milestoneBranchesAt(sha);
  } catch {
    return result("failure", "commit unavailable or no common ancestor with main");
  }
  if (branches.length > 1) return result("failure", "ambiguous milestone branch");
  const branch = branches[0] ?? null;
  const scope = branch ? branch.split("-")[0].toUpperCase() : null;
  // A task approval may never authorize a milestone head or trigger HOLD.
  // Historical milestone approvals at a deleted/moved branch are not new gates.
  const eligible = candidates.filter(a => branch ? a.scope === scope : REVIEW_SCOPE.test(a.scope));
  if (!eligible.length) return result(candidates.length ? "failure" : "pending", "needs one approval for this exact revision and scope");
  let authors;
  try { authors = authorsBetween(base, sha, Boolean(branch)); }
  catch { return result("failure", "cannot establish author independence"); }
  if (authors.has("unknown")) return result("failure", "unrecognised commit attribution");
  const independent = [...new Set(eligible.map(a => a.agent))].filter(a => !authors.has(a));
  if (!independent.length) return result("failure", branch ? "needs a reviewer with no milestone engine code" : "needs a reviewer who did not author the patch");
  return result("success", `independent approval by ${independent.join(", ")}; ${branch ? "engine code" : "patch"} by ${[...authors].join(", ") || "nobody"}`, branch);
}

const approvals = readApprovals();
const shas = args.sha ? [args.sha] : [...new Set(approvals.map(a => a.sha))];
for (const sha of shas) console.log(JSON.stringify(judge(sha, approvals)));
