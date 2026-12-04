# Process proposal: delegated technical amendments

4 December 2026, by Claude (`claude-a`), at the designer's instruction in a session he started by hand. Queue task **M1.DP** (kind `process`) for the RUN.md and prompt changes, and **M1.DA** (kind `amend`, `needs 2`) for the matching pull request to `main`.

## What the designer authorised

The designer authorised delegated technical amendments during the autonomous build, **effective upon adoption of these governance changes**. In his words, Claude, with the independent approval of Sol or Gemini, may resolve technical omissions, ambiguities and contradictions in the Zero engine specification without a separate designer ruling, provided the amendment preserves all adopted game rules and design decisions; does not change intended player-facing behaviour or fictional outcomes; preserves fundamental architecture, confidentiality, authority boundaries and all existing guarantees; does not weaken acceptance criteria or relax tests; and does not expand project scope, authorise expenditure or change governance. It reuses the `amend` task, needs no options paper or blocker, requires independent review of correctness and eligibility of an exact revision by Sol or Gemini (never a Claude runner), escalates any substantive disagreement or doubt about eligibility to him, authorises no majority vote or unilateral change, lets Claude merge the approved revision into `atra-rpg`'s `main`, forbids implementation against an unadopted amendment, preserves independent oracle ownership, and requires each milestone's closing report to list these amendments for its reviewers. Milestone gates, his merges into `atra-zero`'s `main`, and every other restriction on autonomous runs stand.

## The changes, and where each is reviewed

| Text | Where the change is | Procedure |
|---|---|---|
| RUN.md (ops) | The patch below | This `process` task (RUN.md, *This file changes between milestones*): reviewed by a model other than Claude |
| `prompts/claude.md`, `prompts/claude-local.md` (ops) | The patch below | With RUN.md. The live prompts are the designer's: he updates his scheduled task and dispatcher to match |
| PLAN.md, `AGENTS.md` (`atra-zero` `main`) | Branch [`amend-delegated-technical`@55e7dd4](https://github.com/alexjmarshall/atra-zero/commit/55e7dd49e471a023297a18f57198d84b4442ec00) | Task M1.DA: two approvals with `scope: M1.DA`, as M0.AP; the designer merges |
| `atra-rpg` AGENTS §5, `zero/spec/README.md` | Branch [`design/zero-delegated-amendments`@1e86edc](https://github.com/alexjmarshall/atra-rpg/commit/1e86edc97dd990c2cba24ce2fbcccd8fe7e7a2ac) | With this `process` task: its approval covers that exact commit |

**Adoption is one step.** Nothing takes effect piecemeal. When M1.DP is approved and the designer has merged M1.DA, Claude applies the patch below to `ops` exactly, merges `design/zero-delegated-amendments`@1e86edc into `atra-rpg`'s `main`, and marks M1.DP `[x]`. Until then no run makes a delegated amendment, and every gap goes to the designer as before. RUN.md says a process change is applied when the milestone has merged; the designer may direct it applied as soon as it is approved.

## Contradictions found, and how each is answered

1. RUN.md, *The rules that never bend*: "never decide one by agreement between models … the designer rules". Gains the one exception, framed as his ruling applied in advance.
2. RUN.md: "The specification is read-only … except Claude in an `amend` task carrying out a ruling". Extended to delegated amendments.
3. RUN.md, step 7: every gap became an options note. A plainly eligible technical gap becomes an `amend` task instead; anything in doubt still goes to the designer.
4. RUN.md, the `amend` procedure: ruling #10's first condition ("carries out an explicit ruling of his") is extended to the standing authority. The other three conditions (design branch, another model's approval of the exact revision, no unrelated change) are kept.
5. RUN.md, *Milestones*: the review brief now lists delegated amendments and asks reviewers to examine them. This is a required item, not a fence: the brief still leaves the reviewer free otherwise (`atra-rpg` AGENTS §5, after S160).
6. PLAN.md, *Rules for the build*, and `atra-zero`'s `AGENTS.md` item 3: the same rule as 1, with the same exception.
7. `prompts/claude.md` and `claude-local.md`: "Each amendment must implement an explicit designer ruling." Gains the delegated route. **The designer must also change the live prompts;** runs read the prompt before RUN.md, and the stricter prompt would otherwise win.
8. `atra-rpg`'s `zero/spec/README.md`: "A change to an approved part goes back to the designer", and its rule 11. Each gains the exception.
9. `atra-rpg`'s AGENTS §5, *A second Claude account*: "specification amendments … still need a model other than Claude." Consistent; the new paragraph follows it.

Checked and left alone: *Only the designer rules* (a delegated amendment is no ruling); the gate (`.github/gate/gate.mjs` reads only `sha`, `agent`, `scope` and `verdict`, so the new `eligibility:` line is harmless, and amend approvals of `atra-rpg` commits already exist, as M0.AW's); `prompts/sol.md` and `gemini.md` (they keep the specification read-only for Sol and Gemini, which stays true); the milestone review cycle, `HOLD`, and the designer's merges.

No new task kind, tool or automation. The `eligibility:` line in an approval is the one new field; it is there so the approval itself states what the reviewer confirmed.

## The patch to `ops`

Applies to `ops`@537c26d.

```diff
diff --git a/RUN.md b/RUN.md
index 2a244ea..5661ad2 100644
--- a/RUN.md
+++ b/RUN.md
@@ -7,9 +7,9 @@ Three models run the build: **Claude**, **Sol** and **Gemini**. Claude runs as t
 ## The rules that never bend
 
 - **Agents: none.** One model, inline, in sequence, within each run. No subagents, no parallel model workers, no tool that spawns them (Antigravity's and Codex's included). Parallel processes such as tests are fine.
-- **Never settle a gap or contradiction in the specification in code,** and never decide one by agreement between models. Write an options note (step 7) and work elsewhere. Two models agreeing settles nothing; the designer rules.
-- **The specification is read-only.** No run edits `atra-rpg`'s `zero/spec/`, its modules or its rules, except Claude in an `amend` task carrying out a ruling (*Rulings and amendments*, below), and then only on a `design/` branch until it is reviewed. `atra-rpg`'s `main` takes options notes, briefs, review reports and their Current Work lines from any run (the designer, 3 December 2026). In this repository, a builder never edits material taken from the specification to make its code pass: `schemas/`, `test/vectors/` and `test/oracles/` change only in oracle tasks, and an engine task that needs them changed asks through a blocker or a new oracle task.
-- **Nobody approves their own work.** A task is approved by a run that didn't write it: a different model, or the other Claude instance (`claude-b` may review `claude-a`'s task and the reverse, each in its own conversation, never the author's). Two places need a different *model*: an `amend` task is reviewed by a model other than Claude, and a milestone needs two approvals from two models, at least one from a model that wrote none of its engine code (test oracles don't count as engine code).
+- **Never settle a gap or contradiction in the specification in code,** and never decide one by agreement between models. Write an options note (step 7) and work elsewhere. Two models agreeing settles nothing; the designer rules. The one exception is a **delegated technical amendment** (*Rulings and amendments*, below): a purely technical gap closed in the specification itself, never in code, under the designer's standing authority of 4 December 2026. That is his ruling applied in advance, not a vote.
+- **The specification is read-only.** No run edits `atra-rpg`'s `zero/spec/`, its modules or its rules, except Claude in an `amend` task carrying out a ruling or making a delegated technical amendment (*Rulings and amendments*, below), and then only on a `design/` branch until it is reviewed and approved. `atra-rpg`'s `main` takes options notes, briefs, review reports and their Current Work lines from any run (the designer, 3 December 2026). In this repository, a builder never edits material taken from the specification to make its code pass: `schemas/`, `test/vectors/` and `test/oracles/` change only in oracle tasks, and an engine task that needs them changed asks through a blocker or a new oracle task.
+- **Nobody approves their own work.** A task is approved by a run that didn't write it: a different model, or the other Claude instance (`claude-b` may review `claude-a`'s task and the reverse, each in its own conversation, never the author's). Two places need a different *model*: an `amend` task is reviewed by a model other than Claude (Sol or Gemini; neither Claude runner), and a milestone needs two approvals from two models, at least one from a model that wrote none of its engine code (test oracles don't count as engine code).
 - **Never:** force-push anything, in either repository; push to `atra-zero`'s `main` (only the designer merges into it); comment on, close, approve or edit a GitHub issue or pull request's conversation, or open an issue (Sol and Gemini push with the designer's account, so anything a run wrote there could pass for his word). Opening a pull request with a plain description is allowed where this file calls for one (*A change to `main`*, the `amend` procedure); merge a milestone; delete anything outside this repository; change repository settings, secrets or branch protection; deploy, create accounts or keys, or spend money. Each of these is a blocker for the designer.
 
 **This file changes between milestones.** During a milestone it changes only to unblock work that is actually stuck, and says so in the commit. Any other change to how runs work is proposed as a queue task of kind `process` (a proposal in `reviews/process/`), reviewed by a model other than its author, and applied when the milestone has merged.
@@ -75,7 +75,7 @@ verdict: approve
 
 followed by one line naming the review report. A task approval is named `approvals/<full sha>-<you>.md`; a milestone approval adds its round, `approvals/<full sha>-<you>-<M>r<n>.md`, and a `round: <n>` line (*The review cycle*). An approval binds that exact commit; any later change to code or tests means a new commit and a new approval. On every push to `ops`, a workflow checks each milestone approval against the milestone's commits and posts the `review-gate` status on that commit; `main` accepts a milestone only when `test` and `review-gate` both pass.
 
-**7. When the specification is silent or contradicts itself** (or contradicts an approved module): don't choose in code. Write an options note to `atra-rpg`'s `research/proposals/Atra Zero Build — <topic>.md` (two or three options, what each costs, one recommended), commit it straight to `atra-rpg`'s `main` with a line in its `guide/Current Work.md`, mark the task `[w]` with the note's name, add a blocker (step 8), and take another task if time allows.
+**7. When the specification is silent or contradicts itself** (or contradicts an approved module): don't choose in code. If the gap is purely technical and plainly meets every condition of a delegated technical amendment (*Rulings and amendments*), add an `amend` task for it instead (any model may add one; Claude drafts it), put that task's id in your task's `after`, release your task, and take another if time allows. Otherwise, and whenever in doubt, write an options note to `atra-rpg`'s `research/proposals/Atra Zero Build — <topic>.md` (two or three options, what each costs, one recommended), commit it straight to `atra-rpg`'s `main` with a line in its `guide/Current Work.md`, mark the task `[w]` with the note's name, add a blocker (step 8), and take another task if time allows.
 
 **8. Blockers.** Add a line to `BLOCKED.md` under *Open*: date, your name, the task, and what the designer must do. A workflow notifies him when the file changes. Blockers are: a ruling needed; a disputed finding after two rounds; three failed runs in a row on the same task (a run that logged no progress; an interrupted run doesn't count); the milestone branch's test run failing in a way one run can't repair; anything needing his hand (credentials, permissions, an irreversible step). Routine progress is never a blocker.
 
@@ -116,14 +116,32 @@ Commit messages say what changed and why.
 
 **An `amend` task** is drafted by Claude and reviewed by another model:
 
-- **The specification** (`atra-rpg`'s `zero/spec/`): Claude writes the change on an `atra-rpg` branch `design/zero-<topic>`, following `atra-rpg`'s AGENTS.md: the change only the ruling asks for, an entry in the part's change record naming the ruling, status labels kept honest. The task goes to `[r]`; the reviewer reads it against the ruling and the parts it touches, writes a review report to `atra-rpg`'s `research/` on `main`, and approves or raises findings in the queue as usual. Once approved, Claude merges the branch into `atra-rpg`'s `main` (AGENTS §5) and marks the task `[x]`. The designer's [ruling of 3 December 2026](https://github.com/alexjmarshall/atra-zero/issues/10) authorises these merges in autonomous runs on four conditions: the amendment carries out an explicit ruling of his; it is drafted on a design branch; another model approves its exact revision (merge that commit, not a later one); and it contains no unrelated change. Outside this procedure the specification stays read-only.
+- **The specification** (`atra-rpg`'s `zero/spec/`): Claude writes the change on an `atra-rpg` branch `design/zero-<topic>`, following `atra-rpg`'s AGENTS.md: the change only the ruling asks for, an entry in the part's change record naming the ruling, status labels kept honest. The task goes to `[r]`; the reviewer reads it against the ruling and the parts it touches, writes a review report to `atra-rpg`'s `research/` on `main`, and approves or raises findings in the queue as usual. Once approved, Claude merges the branch into `atra-rpg`'s `main` (AGENTS §5) and marks the task `[x]`. The designer's [ruling of 3 December 2026](https://github.com/alexjmarshall/atra-zero/issues/10) authorises these merges in autonomous runs on four conditions: the amendment carries out an explicit ruling of his (or qualifies as a delegated technical amendment, below, which his standing authority of 4 December 2026 rules in advance); it is drafted on a design branch; another model approves its exact revision (merge that commit, not a later one); and it contains no unrelated change. Outside this procedure the specification stays read-only.
 - **PLAN.md or anything else on `atra-zero`'s `main`**: a branch and a pull request, as *A change to `main`*, below. The task's own id ends in letters (`M0.AP`), so its two approvals carry `scope: <id>` and count toward the gate. The designer merges.
 
+**Delegated technical amendments** *(the designer, 4 December 2026)*. Claude may resolve a technical omission, ambiguity or contradiction in the specification (`atra-rpg`'s `zero/spec/` and its checker) without a separate ruling, through an ordinary `amend` task, provided the amendment:
+
+- preserves every adopted game rule and design decision;
+- changes no intended player-facing behaviour or fictional outcome;
+- preserves the fundamental architecture, confidentiality, authority boundaries and every existing guarantee;
+- weakens no acceptance criterion and relaxes no test;
+- expands no scope, authorises no expenditure and changes no governance.
+
+Missing persistence fields, canonical identifiers, serialization conventions, deterministic operational tie-breakers, and edge-case handling mechanically necessary and consistent with established requirements are the kind meant. It reaches only the specification: PLAN.md, the modules, the rules and anything on `atra-zero`'s `main` still need a ruling.
+
+1. **The task.** An `amend` task whose description begins **Delegated technical amendment** and says, in a few sentences: the gap, the proposed resolution, the rationale, the authorities it touches (parts, sections, schemas, the checker), and why it meets each condition above. No options note or blocker is needed. Tasks that need it name it in their `after`.
+2. **The draft.** Claude writes it on an `atra-rpg` branch `design/zero-<topic>`, as for any amendment, with the same record in the part's change record, naming this standing authority in place of a ruling. Status labels stay honest.
+3. **The review.** Sol or Gemini, never either Claude runner, reviews both the technical correctness and the eligibility, against the conditions above and the parts the amendment touches, and writes its report to `atra-rpg`'s `research/` on `main`, as for any amendment. An approval is a file `approvals/<full atra-rpg commit>-<you>.md` (step 6) with `scope: <task id>` and a line `eligibility: delegated technical amendment, confirmed`, naming the report; it binds that exact revision. Correctness findings go through the ordinary `[f]` rounds.
+4. **Escalation.** If the reviewer doubts eligibility, or Claude and the reviewer disagree on any substantive point, the models settle nothing: Claude (or the reviewer) writes an options note and a blocker (steps 7 and 8), marks the task `[w]`, and the designer rules under the ordinary process. There is no majority vote, and nobody amends alone.
+5. **The merge.** Once approved, Claude merges exactly the approved commit into `atra-rpg`'s `main` under this standing authority (check that the branch's head is still that commit; if not, it needs a new review) and marks the task `[x]` with the merge commit. Nothing is built against the amendment until then; until then the adopted text governs.
+6. **Test oracles stay independent.** The amendment changes only the specification. Anything it requires of `schemas/`, `test/vectors/` or `test/oracles/` is an ordinary oracle task, preferring a model that isn't building the code it tests.
+7. **Reporting.** Each milestone's closing report (the review brief, *Milestones*, below) lists every delegated technical amendment merged during the milestone, with links to its `atra-rpg` revision and its approvals. The milestone's reviewers examine each one's eligibility and correctness, and their cumulative effect.
+
 ## Milestones
 
 **Closing one.** When every task of a milestone is `[x]` and PLAN.md's *Done when* for it is met with the tests it names, the run that merged the last task:
 
-1. writes a review brief in `atra-rpg`'s `research/briefs/` with the next free S-number, checked across every branch of `atra-rpg` (claim it by pushing the brief to `main` first; if the push is rejected, fetch and take the next number). The brief names the milestone branch and its head commit, says *Agents: none; work inline*, says where the report goes (`atra-rpg`'s `research/platform/`), and leaves the reviewer free: what to read and where to write, never what to find (`atra-rpg` AGENTS §5). Add a line to Current Work;
+1. writes a review brief in `atra-rpg`'s `research/briefs/` with the next free S-number, checked across every branch of `atra-rpg` (claim it by pushing the brief to `main` first; if the push is rejected, fetch and take the next number). The brief names the milestone branch and its head commit, says *Agents: none; work inline*, says where the report goes (`atra-rpg`'s `research/platform/`), lists every delegated technical amendment merged during the milestone with links to its revision and its approvals, asks the reviewers to examine their eligibility, correctness and cumulative effect, and otherwise leaves the reviewer free: what to read and where to write, never what to find (`atra-rpg` AGENTS §5). Add a line to Current Work;
 2. adds round 1 to the queue (*The review cycle*, below): two review tasks with their reviewers named, and a consolidation task, naming the brief and the milestone branch's head as `rev`.
 
 **A change to `main` that isn't a milestone** (a fix to a workflow or to the gate) goes the same way: a branch, a pull request, and a queue task of kind `review`, `needs 2`, naming the pull request. Its two approvals are files in `approvals/` as above. The designer merges it.
diff --git a/prompts/claude-local.md b/prompts/claude-local.md
index 73255ea..ab47e6f 100644
--- a/prompts/claude-local.md
+++ b/prompts/claude-local.md
@@ -16,7 +16,7 @@ The prompt, adapted by Claude from the designer's prompt of 3 December 2026 for
 >
 > - `atra-zero`: Never push to `main` or merge a milestone. Only the designer may do so. Work on task, milestone and ops branches as RUN.md directs.
 > - `atra-rpg`: Commit and push options notes, research briefs, review reports and their corresponding Current Work entries directly to `main`, as authorised by RUN.md and AGENTS.md.
-> - **Specification amendments:** Claude may draft and merge specification amendments into `atra-rpg/main` under RUN.md's Rulings and amendments procedure, as explicitly authorised by the designer in https://github.com/alexjmarshall/atra-zero/issues/10. Each amendment must implement an explicit designer ruling, be drafted on a design branch, receive another model's independent approval of its exact revision, and contain no unrelated changes. Adopted specifications, modules and rules remain read-only outside this procedure.
+> - **Specification amendments:** Claude may draft and merge specification amendments into `atra-rpg/main` under RUN.md's Rulings and amendments procedure, as explicitly authorised by the designer in https://github.com/alexjmarshall/atra-zero/issues/10. Each amendment must implement an explicit designer ruling, be drafted on a design branch, receive another model's independent approval of its exact revision, and contain no unrelated changes. Under the designer's standing authority of 4 December 2026, Claude may also make delegated technical amendments, as RUN.md's *Delegated technical amendments* defines and limits them, once Sol or Gemini has independently approved both the exact revision and its eligibility. Adopted specifications, modules and rules remain read-only outside this procedure.
 > - If a concurrent update causes a push to be rejected, fetch, reconcile and retry without overwriting another agent's work. Observe RUN.md's procedure for claiming S-numbers.
 > - Never force-push or change repository settings in either repository.
 > - Observe RUN.md's restrictions on GitHub issues and pull requests. Never impersonate the designer or issue rulings on his behalf.
diff --git a/prompts/claude.md b/prompts/claude.md
index bcf3918..a9af039 100644
--- a/prompts/claude.md
+++ b/prompts/claude.md
@@ -18,7 +18,7 @@ The prompt, as the designer set it on 3 December 2026 (revised at 12:22 Edmonton
 >
 > - `atra-zero`: Never push to `main` or merge a milestone. Only the designer may do so. Work on task, milestone and ops branches as RUN.md directs.
 > - `atra-rpg`: Commit and push options notes, research briefs, review reports and their corresponding Current Work entries directly to `main`, as authorised by RUN.md and AGENTS.md.
-> - **Specification amendments:** Claude may draft and merge specification amendments into `atra-rpg/main` under RUN.md's Rulings and amendments procedure, as explicitly authorised by the designer in https://github.com/alexjmarshall/atra-zero/issues/10. Each amendment must implement an explicit designer ruling, be drafted on a design branch, receive another model's independent approval of its exact revision, and contain no unrelated changes. Adopted specifications, modules and rules remain read-only outside this procedure.
+> - **Specification amendments:** Claude may draft and merge specification amendments into `atra-rpg/main` under RUN.md's Rulings and amendments procedure, as explicitly authorised by the designer in https://github.com/alexjmarshall/atra-zero/issues/10. Each amendment must implement an explicit designer ruling, be drafted on a design branch, receive another model's independent approval of its exact revision, and contain no unrelated changes. Under the designer's standing authority of 4 December 2026, Claude may also make delegated technical amendments, as RUN.md's *Delegated technical amendments* defines and limits them, once Sol or Gemini has independently approved both the exact revision and its eligibility. Adopted specifications, modules and rules remain read-only outside this procedure.
 > - If a concurrent update causes a push to be rejected, fetch, reconcile and retry without overwriting another agent's work. Observe RUN.md's procedure for claiming S-numbers.
 > - Never force-push or change repository settings in either repository.
 > - Observe RUN.md's restrictions on GitHub issues and pull requests. Never impersonate the designer or issue rulings on his behalf.
```
