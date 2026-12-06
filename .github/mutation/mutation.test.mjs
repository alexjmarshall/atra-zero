import { test } from "node:test";
import assert from "node:assert/strict";
import { changedRanges, isEngineSource, summarize } from "./mutation.mjs";

test("changed ranges come from the new side of each hunk; deletions add nothing", () => {
  const diff = [
    "diff --git a/src/core/a.ts b/src/core/a.ts",
    "--- a/src/core/a.ts", "+++ b/src/core/a.ts",
    "@@ -10,2 +10,3 @@ x", "@@ -40 +41 @@ y", "@@ -50,4 +52,0 @@ z",
    "diff --git a/src/core/gone.ts b/src/core/gone.ts", "--- a/src/core/gone.ts", "+++ /dev/null", "@@ -1,9 +0,0 @@",
    "diff --git a/src/core/new.ts b/src/core/new.ts", "--- /dev/null", "+++ b/src/core/new.ts", "@@ -0,0 +1,12 @@",
  ].join("\n");
  assert.deepEqual(changedRanges(diff), { "src/core/a.ts": [[10, 12], [41, 41]], "src/core/new.ts": [[1, 12]] });
});

test("only engine source is mutated", () => {
  assert.ok(isEngineSource("src/adapters/node/journal.ts"));
  assert.ok(!isEngineSource("src/core/testing/fake.ts"));
  assert.ok(!isEngineSource("src/core/ports/types.d.ts"));
  assert.ok(!isEngineSource("test/unit/draw.test.ts"));
});

test("the summary lists survivors and uncovered mutants on changed lines only", () => {
  const planned = { base: "refs/remotes/origin/m1-book", mergeBase: "a".repeat(40), head: "b".repeat(40),
    files: ["src/core/draw.ts"], lines: { "src/core/draw.ts": [[140, 150]] } };
  const at = (line, status, extra = {}) => ({ status, mutatorName: "ConditionalExpression", location: { start: { line } }, replacement: "false", ...extra });
  const source = Array.from({ length: 200 }, (_, i) => (i === 142 ? "if (total === 0) throw new DrawError('every weight is 0');" : "x"));
  const report = { files: { "src/core/draw.ts": { source: source.join("\n"), mutants: [
    at(143, "Survived"), at(145, "NoCoverage"), at(146, "Killed"), at(147, "Timeout"), at(10, "Survived"), at(148, "CompileError"),
  ] } } };
  const md = summarize(planned, report);
  assert.match(md, /Survived on changed lines \(1\)/);
  assert.match(md, /src\/core\/draw\.ts:143 \| ConditionalExpression \| `if \(total === 0\) throw new DrawError\('every weight is 0'\);` \| `false` \|/);
  assert.match(md, /No coverage on changed lines \(1\)/);
  assert.match(md, /6 mutants, 2 killed or timed out/);
  assert.match(md, /1 more survivor\(s\)/);
});
