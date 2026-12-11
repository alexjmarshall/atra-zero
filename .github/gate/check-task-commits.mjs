// Check task commits not already reachable from main or a milestone branch.
// Run from the code checkout after fetching origin's branches.
import { execFileSync } from "node:child_process";
import { authorsFromMessage } from "./agent.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const milestones = git("for-each-ref", "--format=%(refname)", "refs/remotes/origin/m[0-9]*")
  .trim().split("\n").filter(Boolean);
const commits = git("rev-list", "--no-merges", "HEAD", "--not", "origin/main", ...milestones)
  .trim().split("\n").filter(Boolean);
for (const sha of commits) {
  if (authorsFromMessage(git("show", "-s", "--format=%B", sha)).has("unknown")) {
    console.error(`::error::${sha} has missing or unrecognised Agent/recovered-runner attribution`);
    process.exitCode = 1;
  }
}
