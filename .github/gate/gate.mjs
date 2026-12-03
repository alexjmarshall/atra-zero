// The review gate (ops RUN.md, step 6). Reads the approvals on the ops branch and
// decides, for each milestone commit someone has approved (or for one commit given
// with --sha), whether it may enter main:
//   - at least two distinct agents approve that exact commit, and
//   - at least one of them wrote none of the milestone's engine code
//     (commits since main that change source files under src/, by their
//     "Agent:" trailer; test oracles live outside src/ and don't count).
// Any approval of the commit counts, whatever its scope, so a change to main
// that isn't a milestone (a workflow fix, say) passes the same way. Only a
// milestone branch's head is held for the designer (ops.yml).
// Prints one JSON object per commit: {sha, state, description, branch}.
// Usage: node gate.mjs --repo <clone with origin/* fetched> --ops <ops checkout> [--sha <sha>]
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith("--") ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []),
);
const repo = args.repo ?? ".";
const opsDir = args.ops ?? "ops";
const AGENTS = new Set(["claude", "sol", "gemini"]);

const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim();

function readApprovals() {
  const dir = join(opsDir, "approvals");
  const out = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".md") || name === "README.md") continue;
    const fields = {};
    for (const line of readFileSync(join(dir, name), "utf8").split("\n").slice(0, 8)) {
      const m = line.match(/^(sha|agent|scope|verdict):\s*(\S+)/i);
      if (m) fields[m[1].toLowerCase()] = m[2].trim();
    }
    const agent = (fields.agent ?? "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(fields.sha ?? "") || !AGENTS.has(agent) || fields.verdict !== "approve") continue;
    if (!name.startsWith(fields.sha)) continue; // the file name must name the commit it approves
    out.push({ sha: fields.sha, agent, scope: fields.scope ?? "" });
  }
  return out;
}

function engineAuthors(sha) {
  const base = git("merge-base", sha, "origin/main");
  // Engine code is source under src/; placeholders and notes there don't make an author.
  const code = ["ts", "mts", "cts", "tsx", "js", "mjs", "cjs"].map((ext) => `:(glob)src/**/*.${ext}`);
  const log = git("log", "--no-merges", "--format=%H%x1f%(trailers:key=Agent,valueonly,separator=%x2c)%x1e", `${base}..${sha}`, "--", ...code);
  const authors = new Set();
  for (const rec of log.split("\x1e")) {
    const [hash, trailer] = rec.trim().split("\x1f");
    if (!hash) continue;
    const name = (trailer ?? "").trim().split(/[\s,(]/)[0].toLowerCase();
    authors.add(AGENTS.has(name) ? name : "unknown");
  }
  return authors;
}

function branchesAt(sha) {
  return git("for-each-ref", "--format=%(refname:short)", "--points-at", sha, "refs/remotes/origin")
    .split("\n")
    .map((b) => b.replace(/^origin\//, ""))
    .filter((b) => /^m\d+-/.test(b));
}

function judge(sha, approvals) {
  const approvers = new Set(approvals.filter((a) => a.sha === sha).map((a) => a.agent));
  let authors;
  try {
    authors = engineAuthors(sha);
  } catch {
    return { sha, state: "failure", description: "commit not found in the repository", branch: null };
  }
  const independent = [...approvers].filter((a) => !authors.has(a));
  const branch = branchesAt(sha)[0] ?? null;
  const who = `approved by ${[...approvers].join(", ") || "nobody"}; engine code by ${[...authors].join(", ") || "nobody"}`;
  if (approvers.size >= 2 && independent.length >= 1) return { sha, state: "success", description: who.slice(0, 140), branch };
  const need = approvers.size < 2 ? "needs two approvals" : "needs one approval from a model with no engine code here";
  return { sha, state: approvers.size ? "failure" : "pending", description: `${need}: ${who}`.slice(0, 140), branch };
}

const approvals = readApprovals();
const shas = args.sha ? [args.sha] : [...new Set(approvals.map((a) => a.sha))];
for (const sha of shas) console.log(JSON.stringify(judge(sha, approvals)));
