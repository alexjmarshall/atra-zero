# M1.LPA: phase 1 of M1.LP, the candidate and its evidence

5 December 2026, by Claude (claude-a). Carries out phase 1 of the [approved proposal](../lighter-process.md), under [Sol's round 1 acceptance details](../../M1.LP-r1-sol.md). **Not adopted.** The old RUN.md stays authoritative until an independent non-author review approves this exact revision under the ops gate and the designer merges it.

## What the branch does

Two generated commits on `fix/lighter-process`, made from `ops@acf7d05`:

1. **Queue compaction and briefs** ([compact.py](compact.py), [report](compact-report.tsv): task, old length, new length). 54 task lines whose text after the first ` · **` is longer than 500 characters move that text **verbatim** to `reviews/tasks/<id>.md`, with provenance. Each line keeps:
   - everything before the delimiter, untouched;
   - every `Not by`/`approved by` phrase in any case, verbatim and in order;
   - every GitHub issue, comment and PR link;
   - every revision pin, meaning any 7 to 40 character hex token containing a letter, wherever it appears (so atra-rpg pins outside backticks stay too);
   - its first status clause, when 600 characters or fewer;
   - its title.

   Nothing on a line is summarised or reworded. The queue header's rule is the one other edit. `QUEUE-M0.md` is not touched. QUEUE.md goes from 120.7 KB to 57.5 KB, and the longest compacted line is 1,470 characters.
2. **RUN.md split and the new rules** ([split.py](split.py)). *Rulings and amendments* and *Milestones* move whole to `procedures/rulings.md` and `procedures/milestones.md`. The edits are only:
   - 11 declared spans, each listed in `EDITS` and tagged: (a) cross-references, (c) step 2's reading list, (d) the schedule sentence;
   - the generic (b) rewrite of relative links in moved text, which affects two links in `milestones.md`;
   - 8 declared new paragraphs in `ADDED`: a header in each procedure file; *A task's line* after step 4 (sections 1 and 2); the elective-work pause after *This file changes between milestones* (section 5); and, at the end of RUN.md, stub sections under the old headings *Rulings and amendments* and *Milestones*, listing every mandatory entry point (section 3).

   The old headings stay in RUN.md, so the dispatcher's wake text ("under *Milestones*", "under *The review cycle*") still leads a run to the right file.

Both scripts refuse rather than guess. A declared span or anchor that isn't found exactly once, or a brief that already exists, stops the run.

## Evidence ([check.py](check.py), [report](check-report.txt))

`check.py` imports the deployed `dispatcher/dispatcher.py` as is and uses its own `parse_queue`, `current_milestone`, `milestone_branch` and `approvers_named`. It applies `candidates()`'s `Not by (\w+)` match exactly as written; that expression is inlined there, so it is the only transcription. It runs `main`'s `.github/gate/gate.mjs` `readQueuePins` with node, extracted from `origin/main` at `93816a5`. Against `ops@acf7d05`:

- **Queue:** 103 tasks in the same order, each with the same state, kind, every parsed field, `Not by` set and `approvers_named` set. The same 101 gate pins come from QUEUE.md and QUEUE-M0.md. The milestone and branch headers are equal. Every non-task line is unchanged apart from the declared header edit. For each of the 54 compacted lines: the text before the delimiter is identical, the brief is the old text verbatim, and every marker, issue link, pin and hex token with a letter is still on the line.
- **RUN.md:** reversing the 11 declared edits, the link rewrite and the 8 additions turns the three new files back into the old RUN.md's 63 paragraphs, unchanged and in order.
- **Links:** every relative link in RUN.md, both procedure files and QUEUE.md resolves, including the 54 brief links. Each of `reviews/process/one-formal-approval.md`, `manual-gemini-relay.md`, `delegated-amendments.md` and `reviews/milestone-cycle-trace.md` exists and is still referenced.
- **Result: pass, 0 failures.** The 13 notes are legacy markers kept verbatim, below.

**Negative controls** (each applied to the migrated tree, checked, then reverted):
- Dropping `Not by Gemini` from M1.RGO fails twice: the dispatcher's `Not by` set changes, and the marker is missing.
- Rewording one RUN.md paragraph fails the paragraph comparison.
- Dropping pin `93816a5` from M1.RGO fails the pin and hex checks.

An earlier run of the same script, with a narrower pin rule (backticked, `@` or commit-URL hashes only), passed. It noted that some hashes outside backticks, such as atra-rpg `f932a6b1` on M1.25oa, had left their lines. I widened the rule and made such a loss a failure before generating this candidate, to meet Sol's stricter requirement that relied-on pins stay on the line.

**Regression suites:** `.github/ops/blockers.test.mjs` 12/12 and the dispatcher's `test_dispatcher` OK (1 skipped), both run locally on Windows against this tree. No CI workflow runs on this pull request: `dispatcher-tests.yml` triggers only on `dispatcher/**`, which is unchanged. The pull request already conflicts with `ops`, as expected (see *Concurrency and adoption*). No dispatcher, prompt, workflow or BLOCKED.md file is changed.

## For the reviewer to adjudicate one by one (not changed by the migration)

These exclusion and approval phrases are written in forms the dispatcher does not match today. Each is kept verbatim on its line. Making one an exact `Not by <Model>` would change whom the dispatcher wakes, so none was normalised. See `NOTE` lines in [check-report.txt](check-report.txt): M1.18o, M1.27o (`not by claude`); M1.30b (`not by Gemini`); M1.RCD (`not by Claude`); M1.ASQ (`Approved by`); and the others listed there.

## Concurrency and adoption

The queue changes under every run. This candidate is generated at `ops@acf7d05`, and `ops` will have moved by the time it is reviewed. Sol's condition applies: before adoption, verify the candidate still applies losslessly to current `ops`. If it doesn't, regenerate with the same scripts on the latest `ops`, re-run `check.py`, and obtain a renewed exact-revision review. Alternatively the designer can pause runs (`STOP`) for the final regeneration and merge. Nothing in the old RUN.md, the dispatcher or the gate changes until then. Phase 2, the dispatcher wake brief, is a separate later pull request.
