import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { agentFromMessage, authorsFromMessage } from "./agent.mjs";

test("shared parser preserves milestone gate attribution semantics", () => {
  const cases = [
    ["Ordinary\n\nAgent: claude\nRunner: claude-a", "claude"],
    ["No agent", "unknown"],
    ["Agent: somebody", "unknown"],
    ["M0 commit\n\nAgent: gemini\n\nModel: unspecified\n\nEffort: unspecified", "gemini"],
    ["Agent: claude\n\nAgent: sol", "sol"],
    ["Agent: sol\n\nAgent: somebody", "unknown"],
    ["aGeNt:\tGEMINI", "gemini"],
  ];
  for (const [message, expected] of cases) assert.equal(agentFromMessage(message), expected, message);
});

test("task CI exempts inherited history but checks every new non-merge commit", () => {
  const cwd = mkdtempSync(join(tmpdir(), "atra-agent-"));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const commit = (message) => git("commit", "--allow-empty", "-m", message);
  const checker = fileURLToPath(new URL("./check-task-commits.mjs", import.meta.url));
  const check = () => spawnSync(process.execPath, [checker], { cwd, encoding: "utf8" });
  try {
    git("init", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    commit("Historical unsigned main");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    commit("Historical unsigned milestone");
    git("update-ref", "refs/remotes/origin/m1-book", "HEAD");
    git("switch", "-c", "t/M1.1");
    commit("Task work\n\nAgent: gemini\n\nModel: unspecified\n\nEffort: unspecified");
    assert.equal(check().status, 0);
    commit("Unknown\n\nAgent: nobody");
    const bad = git("rev-parse", "HEAD");
    commit("Valid later commit\n\nAgent: claude");
    const result = check();
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(bad), result.stderr);
    assert.equal(result.stderr.split("::error::").length - 1, 1, result.stderr);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("recovered contributors count as authors without replacing the committer", () => {
  assert.deepEqual([...authorsFromMessage("Agent: gemini\nRunner: gemini\nRecovered-From-Runner: claude-b\nRecovered-From-Runner: sol")],
    ["gemini", "claude", "sol"]);
  assert.deepEqual([...authorsFromMessage("Agent: claude\nRunner: claude-a\nRecovered-From-Runner: claude-b")], ["claude"]);
  assert.deepEqual([...authorsFromMessage("Agent: gemini\nRecovered-From-Runner: bogus")], ["gemini", "unknown"]);
  assert.deepEqual([...authorsFromMessage("Recovered-From-Runner: sol")], ["unknown", "sol"]);
  assert.deepEqual([...authorsFromMessage("Agent: sol\nRecovered-From-Runner:\nRunner: sol")], ["sol", "unknown"]);
});


test("malformed recovery provenance keys fail closed", () => {
  for (const key of [" Recovered-From-Runner", "Recovered-From-Runners", "Recovered_From_Runner", "Recovered From Runner"]) {
    assert.deepEqual([...authorsFromMessage("Agent: gemini\n" + key + ": sol")], ["gemini", "unknown"], key);
  }
});

test("Claude C recovery is Claude authorship, not a fourth model", () => {
  assert.deepEqual([...authorsFromMessage("Agent: gemini\nRunner: gemini\nRecovered-From-Runner: claude-c")], ["gemini", "claude"]);
  assert.deepEqual([...authorsFromMessage("Agent: claude\nRunner: claude-c\nRecovered-From-Runner: claude-a")], ["claude"]);
  assert.deepEqual([...authorsFromMessage("Agent: sol\nRecovered-From-Runner: claude-d")], ["sol", "unknown"]);
});
