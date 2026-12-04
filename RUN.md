# How a run works

3 December 2026, by Claude, on the designer's rulings of the same night. This branch (`ops`) holds the build's shared state: this protocol, the [queue](QUEUE.md), the run log (`log/`), task reviews (`reviews/`), approvals (`approvals/`), blockers ([BLOCKED.md](BLOCKED.md)) and the two switches (`STOP`, `HOLD`). Code never lives here, and nothing here lives on a code branch. The one exception is `dispatcher/`, the tool on the designer's computer that wakes runs when they have work; runs never edit it.

Three models run the build: **Claude**, **Sol** and **Gemini**. Claude runs as two instances on two accounts, `claude-a` and `claude-b` (the designer, 3 December 2026); each run's **runner** name says which. Sol's runner is `sol`, Gemini's `gemini`. The dispatcher's wake message tells a run its runner name. A Claude run not woken by the dispatcher (a scheduled task, or a session the designer starts) is `claude-a` unless he says otherwise. Each starts a run every hour, Claude at :07, Sol at :27 and Gemini at :47 (Edmonton time), so two or three runs are often live at once. The rules below keep them out of each other's way. `atra-rpg`'s `AGENTS.md` applies throughout; its specification (`zero/spec/`) governs the code.

## The rules that never bend

- **Agents: none.** One model, inline, in sequence, within each run. No subagents, no parallel model workers, no tool that spawns them (Antigravity's and Codex's included). Parallel processes such as tests are fine.
- **Never settle a gap or contradiction in the specification in code,** and never decide one by agreement between models. Write an options note (step 7) and work elsewhere. Two models agreeing settles nothing; the designer rules. The one exception, after the activation fence below has been passed, is a **delegated technical amendment** (*Rulings and amendments*, below): a purely technical gap closed in the specification itself, never in code, under the designer's standing authority of 4 December 2026. That is his ruling applied in advance, not a vote.
- **The specification is read-only.** No run edits `atra-rpg`'s `zero/spec/`, its modules or its rules, except Claude in an `amend` task carrying out a ruling or, after activation, making a delegated technical amendment (*Rulings and amendments*, below), and then only on a `design/` branch until it is reviewed and approved. `atra-rpg`'s `main` takes options notes, briefs, review reports and their Current Work lines from any run (the designer, 3 December 2026). In this repository, a builder never edits material taken from the specification to make its code pass: `schemas/`, `test/vectors/` and `test/oracles/` change only in oracle tasks, and an engine task that needs them changed asks through a blocker or a new oracle task.
- **Nobody approves their own work.** A task is approved by a run that didn't write it: a different model, or the other Claude instance (`claude-b` may review `claude-a`'s task and the reverse, each in its own conversation, never the author's). Two places need a different *model*: an `amend` task is reviewed by a model other than Claude (Sol or Gemini; neither Claude runner), and a milestone needs two approvals from two models, at least one from a model that wrote none of its engine code (test oracles don't count as engine code).
- **Never:** force-push anything, in either repository; push to `atra-zero`'s `main` (only the designer merges into it); comment on, close, approve or edit a GitHub issue or pull request's conversation, or open an issue (Sol and Gemini push with the designer's account, so anything a run wrote there could pass for his word). Opening a pull request with a plain description is allowed where this file calls for one (*A change to `main`*, the `amend` procedure); merge a milestone; delete anything outside this repository; change repository settings, secrets or branch protection; deploy, create accounts or keys, or spend money. Each of these is a blocker for the designer.

**This file changes between milestones.** During a milestone it changes only to unblock work that is actually stuck, or under an explicit designer instruction to adopt a reviewed process change during that milestone, and says so in the commit. Any other change to how runs work is proposed as a queue task of kind `process` (a proposal in `reviews/process/`), reviewed by a model other than its author, and applied when the milestone has merged. The designer has authorised M1.DP's adoption during M1, not after M1 merges; follow its reviewed activation record.

## A run, in order

**0. Start and check the switches.** Note the start time. Clone `alexjmarshall/atra-zero` (or fetch, if your checkout persists) and read `ops` at `origin/ops`. If `STOP` or `STOP-<you>` exists (`STOP-claude`, `STOP-sol`, `STOP-gemini`), end the run at once, writing nothing. If `HOLD` exists, a milestone is waiting for the designer: end the run at once, writing nothing. You need `alexjmarshall/atra-rpg` for the specification and for options notes and briefs; read the specification at `atra-rpg`'s `main`.

**1. Work in your own checkout.** Never share a working tree with another run. On the designer's computer, Sol and Gemini each keep their own clone in their own folder (or a Codex worktree), never the same one.

**2. Read** this file, [QUEUE.md](QUEUE.md), the last five files in `log/` (by name, which sorts by time), any file in `reviews/` about the task you take, and PLAN.md on `main`. Before relying on a part of the specification, read its adopted text in full, its tables and change records included. Don't read `atra-rpg`'s `guide/Current Work.md` whole (it is large); add your line to it.

**2a. Rulings first.** Read `BLOCKED.md`'s *Ruled* section. An entry there is the designer's ruling on a blocker, copied from his GitHub comment with its link. Until it is carried out, carrying it out comes before any task, for whichever model sees it: claim the entry by adding `carrying: <you>, lease <UTC +50 min>` to it and pushing (step 4's lock), then follow *Rulings and amendments*, below.

**3. Choose a task.** A task is *open* when:

- its state is `[ ]` (to build); or `[r]` (to review) and you didn't write it (by runner: a commit's `Runner:` trailer, or for older commits without one, its `Agent:`); or `[f]` (findings to answer) or `[a]` (approved, to merge) and your model wrote it, and you aren't the runner that reviewed it;
- nobody holds a live claim on it (a claim is live until its lease runs out; a claim whose lease has run out is an interrupted run's, and the task is open to resume);
- every task named in its `after` is `[x]`;
- no other task in the same `area` has a claim, live or run out, or is awaiting review (`[r]`, `[f]`). An interrupted task keeps its area until someone resumes and finishes it, so no new work starts on top of its half-done branch.

Take the first open task by your priority list. Within a kind of work, an interrupted task comes before a fresh one; otherwise take the earliest in the queue. A preference (`prefer`) is a priority, not a fence: when nothing on your list is open, take any open task you may take.

| Priority | Claude (lead implementer) | Sol (lead reviewer; test oracles) | Gemini (second implementer) |
|---|---|---|---|
| 1 | Findings on your own work (`[f]`) | Reviews (`[r]`, milestone reviews) | Findings on your own work (`[f]`) |
| 2 | Building (`build`) | Oracles and adversarial tests (`oracle`) | Reviews (`[r]`) |
| 3 | Reviews (`[r]`) | Findings on your own work (`[f]`) | Building (`build`) |
| 4 | Oracles (`oracle`) | Building (`build`) | Oracles (`oracle`) |

`amend` tasks are Claude's, taken before building; the others review them. `consolidate` tasks rank with reviews on every model's list; a milestone review task is open only to the reviewer it names. A task marked `prefer sol`, `prefer claude` and so on goes first on that model's list; the others take it only when nothing else they may take is open. **Sol takes no task that writes source files under `src/`** (engine code), even when nothing else is open: a milestone needs one approver who wrote none of its engine code, and Sol is that approver. Sol may build tasks that touch no source under `src/`, such as the toolchain.

If nothing is open, write an idle log file (step 9) and end the run. An idle run costs little; never invent work.

**4. Claim it.** Edit the task's line: set `by <you>` and `lease <UTC time 50 minutes from now>`, and leave its state as it is. A claim is only `by` and `lease`; no state means "claimed", so a run that dies leaves a task that reopens by itself when its lease runs out. (A `[~]` left by a run under the older protocol counts as `[ ]`; set it back to `[ ]` when you touch its line.) Commit (`claim M0.2`), push to `origin ops`. **The push is the lock.** If it is rejected, another run pushed first: run `git fetch origin ops && git reset --hard origin/ops`, read the queue again from step 3, and claim again. Never merge or rebase onto `ops`; always reset and redo your edit.

**Keep checking your claim.** Before every push after you claim (task branch, milestone branch or `ops`), fetch `ops` and read your task's line. If someone else now holds it (your lease ran out and another run took it over), stop: push nothing more, log the run with outcome `lease lost`, and say in the handoff what you had done and where it is. An earlier run of your own model is someone else: if the queue shows your model's name on a claim you didn't make, treat it as another run's.

**Resuming an interrupted task.** A claim whose lease ran out means its run stopped without finishing: a usage limit, a crash or a timeout. That is an ordinary interruption, not a failed run, not a review round, and never a reason to weaken a test or a criterion. To resume:

1. If your checkout persists (Sol's and Gemini's clones on the designer's computer), first look in it for uncommitted work on that task's branch. If it is there and the claim is yours to take, commit it to the task branch as `WIP: recovered from an interrupted run` and push it.
2. Read the interrupted run's log, if it wrote one, and the task branch (`t/<id>`) as pushed. Continue from its last pushed commit; never discard it, and never force-push over it.
3. The interrupted run is fenced: if it is still alive, it checks its claim before every push and stops when it sees yours (*Keep checking your claim*, above).
4. Log the run as `resumed from <agent>'s interrupted run` in the handoff.

**Checkpoints.** Push your task branch whenever the work reaches a coherent point, and at 40 minutes at the latest, finished or not (commit message beginning `WIP:`; its test run may fail). Work that was never pushed is lost to every other model if your run dies.

**5. Do the work.** Stop working at 45 minutes from the start, whatever state you're in, and finish by 50. A task too large for one run is split in the queue: do its first part, and add the rest as new tasks.

- **Build or oracle task.** The milestone branch (`m0-foundation`, `m1-book`, `m2-interface`, `m3-procedures`, `m4-content`, `m5-acceptance`) is made from `main` when first needed. Your task branch is `t/<id>` (for example `t/M0.2`), made from the milestone branch's head. Write the code and its unit tests together. Run the whole test suite and the type check (`npm run check`); both must pass before a commit. Push the task branch. Wait for its GitHub test run (`test`) to pass. Set the task to `[r]` with `sha <the task branch's head, 7 characters>` and release the lease (`by —`, `lease —`).
- **Review of a task (`[r]`).** Read the task's diff against the milestone branch, the specification it names, and its tests; run the tests. Look for anything wrong, and above all for any place where the code settles what the specification leaves open. Write `reviews/<id>-r<round>-<you>.md`: the commit reviewed, what you read, findings (each numbered, with file and line), and your verdict. Record `reviewed <your runner>` on the task's line. **Approve:** write an approval (below) and set the task to `[a]`, keeping its `sha`; the author merges it. *Except* a task Sol wrote: its reviewer merges it at once, as below, since Codex's own safety checks block Sol from merging. **Findings:** set the task to `[f]`, round +1, `by —`.
- **Merging an approved task (`[a]`),** by its author's model. Merge exactly the approved commit: fetch the task branch and the milestone branch, check that the task branch's head is still the `sha` on the line (if it isn't, it needs a new review: set `[r]`), `git merge --no-ff` it into the milestone branch, run `npm run check` on the result, push the milestone branch, set the task to `[x]`. If the merge conflicts or the check fails, don't push: set the task to `[f]` with a note in the review file. Merging an approved task into its milestone branch is routine work, not merging a milestone.
- **Findings (`[f]`) on your own task.** Answer each finding on the task branch, or explain in the review file why you think it isn't real. Push; when the test run passes, set `[r]` with the new `sha` and release. A task whose findings reach a **third round** goes to the designer instead: add a blocker (step 8) and mark the task `[w]`.

**Chat-mode task review: split execution from judgement (designer's instruction, 4 December 2026).** While Sol or Gemini is manually reviewing in chat because CLI access/usage is unavailable, a missing executable checkout need not prevent a task-level approval. For ordinary build, oracle and specification amendment reviews only, the independent reviewer may use Claude's full-suite execution evidence (or exact-revision CI evidence) instead of personally repeating the entire suite. This is an exception to personal full-suite execution, not to any required check, independent reviewer, accepted authority, or merge condition.

- The reviewer still claims the task, pins the full candidate SHA and governing authorities, reads the whole diff, relevant specification and tests, derives expected results independently, and executes targeted positive, negative and adversarial controls suitable to the changed behaviour in the available environment. Check that retrieved/transcribed inputs match the pinned source, state what could not be executed, and judge whether the evidence is enough. A green run alone, a static skim, or an author's judgement never suffices.
- Full-suite evidence must be durable and attributable: a committed run log/report or CI run tied unambiguously to the exact full candidate SHA (a short SHA is acceptable only if resolved and verified), naming each required suite/check and its result, including failures, skips/TODOs and counts where applicable. Prefer commands, environment, exit codes and output or artifact links in new evidence reports. An existing committed log that explicitly identifies the revision and confirms the required suites and their results may be used; do not rerun merely to duplicate sufficient evidence. If missing, stale, ambiguous, failed or inconsistent, ask Claude for an exact-revision evidence run/report, not an approval, and leave the review open. Any new candidate or changed governing authority needs renewed review/evidence as applicable. Preserve all required CI and merge-result checks.
- The report distinguishes evidence executed by the reviewer (with reproducible controls/results) from evidence executed by Claude/CI (with pinned links and limitations); record `execution: split (chat review)` and the evidence references in the normal approval record. The independent reviewer alone decides the verdict; Claude supplying evidence does not approve its own amendment or replace an independent oracle. Existing partial reviews can be completed by the same reviewing model in a fresh chat, explicitly referencing its earlier committed work and verifying the exact revision, evidence and any intervening changes. Do not alter the original partial report.
- The delegated-amendment eligibility and independent checker-expectation requirements, ordinary author/runner independence, exact-revision approvals, correction rounds, full pre-merge and post-merge checks, milestone and main-change review requirements, HOLD, and all specification/engine guarantees remain unchanged. This exception does not apply to milestone reviews or infrastructure/main-change PR reviews with special verification requirements. A reviewer may always require further independent execution, including reviewer-authored probes executed by a checkout-capable runner and reported verbatim. Do not approve if the remaining uncertainty is material. If review remains incomplete only because of access, release the claim at [r] without consuming a correction round. Use the normal lock, logs and STOP/HOLD protocol; a chat connector may substitute an expected-parent, non-force Git ref update for the local push lock.

**6. Approvals.** An approval is a file `approvals/<full commit sha>-<you>.md` that begins:

```
sha: <full 40-character commit>
agent: <claude | sol | gemini>
scope: <task id, or milestone such as M0>
verdict: approve
```

followed by one line naming the review report. A task approval is named `approvals/<full sha>-<you>.md`; a milestone approval adds its round, `approvals/<full sha>-<you>-<M>r<n>.md`, and a `round: <n>` line (*The review cycle*). An approval binds that exact commit; any later change to code or tests means a new commit and a new approval. On every push to `ops`, a workflow checks each milestone approval against the milestone's commits and posts the `review-gate` status on that commit; `main` accepts a milestone only when `test` and `review-gate` both pass.

**7. When the specification is silent or contradicts itself** (or contradicts an approved module): don't choose in code. If delegated technical amendment authority is active and the gap is purely technical and plainly meets every condition of a delegated technical amendment (*Rulings and amendments*), add an `amend` task for it instead (any model may add one; Claude drafts it), put that task's id in your task's `after`, release your task, and take another if time allows. Otherwise, and whenever in doubt, write an options note to `atra-rpg`'s `research/proposals/Atra Zero Build — <topic>.md` (two or three options, what each costs, one recommended), commit it straight to `atra-rpg`'s `main` with a line in its `guide/Current Work.md`, mark the task `[w]` with the note's name, add a blocker (step 8), and take another task if time allows.

**8. Blockers.** Add a line to `BLOCKED.md` under *Open*: date, your name, the task, and what the designer must do. A workflow notifies him when the file changes. Blockers are: a ruling needed; a disputed finding after two rounds; three failed runs in a row on the same task (a run that logged no progress; an interrupted run doesn't count); the milestone branch's test run failing in a way one run can't repair; anything needing his hand (credentials, permissions, an irreversible step). Routine progress is never a blocker.

**9. Log, then end.** Write `log/<UTC start, as 2026-12-03T0907Z>-<you>.md`:

```
agent: <you>   runner: <your runner>   model: <model id>   effort: <setting>
dispatch: <the id the dispatcher gave you, or none>
start: <UTC>   end: <UTC>   minutes: <n>
task: <id and kind, or idle>   outcome: <done | review approved | findings | split | waiting | idle | lease lost>
commits: <branch@sha, ...>   tests: <passing count, or n/a>
findings raised: <n>   findings answered: <n>
handoff: <what the next run on this task must know, in two or three sentences>
```

Commit (with the queue changes you've made) and push to `ops`, resetting and redoing on rejection as in step 4. Every commit, on any branch, ends with these trailers (after any attribution lines your session requires):

```
Agent: <claude | sol | gemini>
Runner: <claude-a | claude-b | sol | gemini>
Model: <model id>
Effort: <setting>
```

GitHub's test run refuses a commit on a task branch that has no recognised `Agent:` trailer.

Commit messages say what changed and why.

## Rulings and amendments

**Only the designer rules, and only in words.** A ruling is a comment from the `alexjmarshall` account on a blocker's GitHub issue whose first line begins `Ruling:` (bold or not). A workflow copies each one into `BLOCKED.md` under *Ruled*. Closing an issue without such a comment settles nothing: the blocker stays *Open*. Until that workflow is on `main` (it is pull request M0.W), a run that can read GitHub's REST API (Claude's can; `gh api repos/alexjmarshall/atra-zero/issues?state=all`) checks the issues of the blockers still *Open* for a ruling comment and copies it into *Ruled* itself: the comment's link, its date, and its text quoted in full.

**Carrying out a ruling,** in one run where it fits:

1. Change the queue as the ruling says: move, split, drop or add tasks; mark each affected line with the ruling's link. Tasks that wait on the ruling (`[w]`) are released or moved.
2. Where the ruling asks for the specification, PLAN.md or another adopted text to change, add an `amend` task for each document, preferring Claude. Never build against the change until its amendment is merged; until then the adopted text governs.
3. Move the blocker from *Open*, and its *Ruled* entry, to *Closed*: date, the ruling's link, and what was done (`carried by <you>: …`). Push with step 4's lock; if another run has already carried it, don't do it twice.

**An `amend` task** is drafted by Claude and reviewed by another model:

- **The specification** (`atra-rpg`'s `zero/spec/`): Claude writes the change on an `atra-rpg` branch `design/zero-<topic>`, following `atra-rpg`'s AGENTS.md: the change only the ruling asks for or the delegated procedure permits, an entry in the part's change record naming the ruling or standing authority, status labels kept honest. The task goes to `[r]`; the reviewer reads it against the ruling or delegated eligibility criteria and the parts it touches, writes a review report to `atra-rpg`'s `research/` on `main`, and approves or raises findings in the queue as usual. Once approved, Claude merges the branch into `atra-rpg`'s `main` (AGENTS §5) and marks the task `[x]`. The designer's [ruling of 3 December 2026](https://github.com/alexjmarshall/atra-zero/issues/10) authorises these merges in autonomous runs on four conditions: the amendment carries out an explicit ruling of his (or, after activation, qualifies as a delegated technical amendment, below, under his standing authority of 4 December 2026); it is drafted on a design branch; another model approves its exact revision (merge that commit, not a later one); and it contains no unrelated change. Outside this procedure the specification stays read-only.
- **PLAN.md or anything else on `atra-zero`'s `main`**: a branch and a pull request, as *A change to `main`*, below. The task's own id ends in letters (`M0.AP`), so its two approvals carry `scope: <id>` and count toward the gate. The designer merges.

**Activation fence for delegated authority.** M1.DP must be `[x]` on the current `ops` snapshot, following the independently reviewed cross-repository adoption procedure in `reviews/process/delegated-amendments.md`. Until then, all previous designer-ruling requirements govern, even if a governance document or prompt has already changed. A run that started under the previous policy cannot exercise delegated authority: fetch and read the adopted governance afresh in a new conversation. The designer must ensure old runs are stopped and old conversation mappings are not resumed on activation. The activation is not a delegated amendment and does not authorise future governance changes.

**Delegated technical amendments** *(the designer, 4 December 2026)*. Once activated, Claude may resolve a technical omission, ambiguity or contradiction in the specification (`atra-rpg`'s `zero/spec/` and its checker) without a separate ruling, through an ordinary `amend` task, provided the amendment:

- preserves every adopted game rule and design decision;
- changes no intended player-facing behaviour or fictional outcome;
- preserves the fundamental architecture, confidentiality, authority boundaries and every existing guarantee;
- weakens no acceptance criterion and relaxes no test;
- expands no scope, authorises no expenditure and changes no governance.

Missing persistence fields, canonical identifiers, serialization conventions, deterministic operational tie-breakers, and edge-case handling mechanically necessary and consistent with established requirements are the kind meant. It reaches only the specification: PLAN.md, the modules, the rules and anything on `atra-zero`'s `main` still need a ruling.

1. **The task.** An `amend` task whose description begins **Delegated technical amendment** and says, in a few sentences: the gap, the proposed resolution, the rationale, the authorities it touches (parts, sections, schemas, the checker), and why it meets each condition above. No options note or blocker is needed. Tasks that need it name it in their `after`.
2. **The draft.** Claude writes it on an `atra-rpg` branch `design/zero-<topic>`, as for any amendment, with the same record in the part's change record, naming this standing authority in place of a ruling. Status labels stay honest.
3. **The review.** Sol or Gemini, never either Claude runner or anyone who contributed to the amendment, reviews both the technical correctness and the eligibility, against the conditions above and the parts the amendment touches, and writes its report to `atra-rpg`'s `research/` on `main`, as for any amendment. An approval is a file `approvals/<full atra-rpg commit>-<you>.md` (step 6) with `scope: <task id>` and a line `eligibility: delegated technical amendment, confirmed`, naming the report; it binds that exact revision. For any changed specification checker case or expected result, the reviewer independently derives the expected behaviour from the governing requirements, checks relevant positive and negative cases, and records that reasoning in the report; a passing checker or agreement with current engine output is not sufficient. Correctness findings go through the ordinary `[f]` rounds.
4. **Escalation.** If the reviewer doubts eligibility, or Claude and the reviewer disagree on any substantive point, the models settle nothing: Claude (or the reviewer) writes an options note and a blocker (steps 7 and 8), marks the task `[w]`, and the designer rules under the ordinary process. There is no majority vote, and nobody amends alone.
5. **The merge.** Once approved, Claude verifies the full revision, task scope, approving model's independence, eligibility line and named review report, checks that the branch head is still that exact commit, and merges only that commit into `atra-rpg`'s `main` under this standing authority. A changed revision, conflict requiring a change, or intervening change to a governing authority that invalidates the review needs renewed review before merge. Record the merge commit and mark the task `[x]`. Nothing is built against the amendment until then; until then the adopted text governs.
6. **Test oracles stay independent.** The amendment changes only the specification. Anything it requires of `schemas/`, `test/vectors/` or `test/oracles/` is an ordinary oracle task, preferring a model that isn't building the code it tests. Name the amendment as a prerequisite of those tasks and the applicable oracle task as a prerequisite of implementation; never let implementation proceed on stale test material.
7. **Reporting.** Each milestone's closing report (the review brief, *Milestones*, below) lists every delegated technical amendment merged during the milestone, with links to its `atra-rpg` revision and its approvals. The milestone's reviewers examine each one's eligibility and correctness, and their cumulative effect.

## Milestones

**Closing one.** When every task of a milestone is `[x]` and PLAN.md's *Done when* for it is met with the tests it names, the run that merged the last task:

1. writes a review brief in `atra-rpg`'s `research/briefs/` with the next free S-number, checked across every branch of `atra-rpg` (claim it by pushing the brief to `main` first; if the push is rejected, fetch and take the next number). The brief names the milestone branch and its head commit, says *Agents: none; work inline*, says where the report goes (`atra-rpg`'s `research/platform/`), lists every delegated technical amendment merged during the milestone with links to its revision and its approvals, asks the reviewers to examine their eligibility, correctness and cumulative effect, and lists any delegated decisions escalated to the designer, and otherwise leaves the reviewer free: what to read and where to write, never what to find (`atra-rpg` AGENTS §5). Add a line to Current Work;
2. adds round 1 to the queue (*The review cycle*, below): two review tasks with their reviewers named, and a consolidation task, naming the brief and the milestone branch's head as `rev`.

**A change to `main` that isn't a milestone** (a fix to a workflow or to the gate) goes the same way: a branch, a pull request, and a queue task of kind `review`, `needs 2`, naming the pull request. Its two approvals are files in `approvals/` as above. The designer merges it.

**The review cycle.** A milestone is reviewed in rounds. Each round looks at one frozen commit, `rev`, by two assigned reviewers, and is closed by a consolidation.

**The round's tasks.** Round `n` of milestone `M` has three lines (round 1 of M0 calls its first review `M0.R`):

- **`<M>.R<n>a`, the independent review,** with `reviewer <model>`: a model that wrote none of the milestone's engine code (no commit changing a source file under `src/` since `main`, by its `Agent:` trailer, as the gate reads it). Normally Sol. **This check fails closed:** if any such commit lacks a recognised `Agent:` trailer (`claude`, `sol` or `gemini`), no model is eligible, whatever the commit's author name says. Add a blocker listing those commits, mark the independent review `[w]`, and wait for the designer's ruling on who wrote them; his ruling, carried into the queue, settles eligibility.
- **`<M>.R<n>b`, the second review,** with `reviewer <model>`: any other model.
- **`<M>.C<n>`, consolidation** (kind `consolidate`, `after` both reviews): any model.

**Assignment comes before any claim.** The run that creates a round (closing the milestone for round 1, consolidation for later rounds) names both reviewers on the lines, checking the independent one's eligibility against the branch's commits, and naming two different models; where it can, it keeps the previous round's reviewers. Only the named reviewer may claim a review task. **Reassignment** applies only to a review whose task isn't yet `[x]`. If its named reviewer's model has logged no run for three hours, or `STOP-<model>` exists, any run may reassign it: the independent review only to another model with no engine code in the milestone (if there is none, add a blocker and leave it), the second review to any model other than the independent reviewer. In one push, name the new reviewer, clear `by` and `lease` (so any claim of the displaced reviewer is void), and record `reassigned from <model>: <reason>, <UTC>`. A displaced reviewer publishes nothing more: before every push, to either repository, a reviewer checks that the line still names it, and if it doesn't, it pushes no report, verdict, notes or approval (as *Keep checking your claim*). Any milestone approval from a model the round doesn't name counts for nothing: the next run that sees one moves it to `approvals/superseded/<M>-round<n>/`. The new reviewer starts afresh: it reads neither the displaced reviewer's notes nor its draft.

How a round runs:

1. **The milestone branch is frozen** from the moment a round's `rev` is set (its prerequisites met: corrections `[x]`, rulings carried out) until both its review tasks are `[x]`: nothing is merged into it. A round whose `rev` is still `—` freezes nothing, so corrections can merge while it waits. A reviewer first checks that the branch's head is still `rev`; if it isn't, it stops and adds a blocker.
2. **Each reviewer works alone.** Don't read the other reviewer's notes or report for this round until your own report is written.
   - **Checkpoints.** Keep your working notes (what you've read and run, findings so far) in `reviews/milestones/<M>-round<n>-<you>-notes.md` on `ops`, and push them at each coherent point and by 40 minutes. If your run is interrupted, your next run (and only a run of your model) resumes from them rather than starting over.
   - **The report** goes to `atra-rpg`'s `main` as `research/platform/Atra Zero — <M> Milestone Review, round <n>, <rev, 7 characters>, <You>.md`. Once its verdict is recorded it is never edited: a correction is a new file that names it. Earlier rounds' reports stay where they are.
   - **The verdict** goes on your task line (`verdict approve` or `verdict findings <n>`, with the report's link at its `atra-rpg` commit), and the task becomes `[x]`. If you approve, also write `approvals/<full rev>-<you>-<M>r<n>.md` (step 6) with `scope: <M>` and a `round: <n>` line, naming the report by its `atra-rpg` commit.
3. **Consolidation** adds no judgement of its own, and does all of its work in **one commit, pushed once**, so it either happens whole or not at all. First it checks whether it has already happened (round `n+1`'s tasks or any `<M>.F<n>.<k>` already in the queue); if so, it only marks itself `[x]`. Otherwise:
   - **Both approved:** nothing to consolidate; the gate passes on `rev`. Mark `<M>.C<n>` `[x]`.
   - **Findings:** write `reviews/milestones/<M>-round<n>.md`: every finding from both reports, each with its source; where the reviewers disagree, both positions, side by side. Move every milestone approval of this and earlier rounds into `approvals/superseded/<M>-round<n>/`, so that no approval from a finished round can combine with a later one, even for the same commit (the gate reads only files directly in `approvals/`). Add one correction task per finding or coherent group (`<M>.F<n>.<k>`, kind `build` or `oracle`, `after —`, ahead of all other work). Findings that contradict each other, or that one reviewer rejects outright, are not settled by the models: put them in one blocker for the designer and correct only the rest. Add round `n+1`'s three tasks with their reviewers named, `after` every correction task, `[w]` while a blocker of this round waits on a ruling, `rev —`. Mark `<M>.C<n>` `[x]`. Push.
4. **Corrections are ordinary tasks**: task branches from the milestone branch, built and tested, reviewed by a model that didn't write them, merged into the milestone branch. Sol still writes no engine source. The author may dispute a finding through the ordinary `[f]` path. A ruling that needs no code change is carried out in the queue alone (step 2a), and the next round then reviews the same commit afresh.
5. **The next round** opens when every correction is `[x]` and any ruling is carried out: the first of its reviewers to claim sets `rev` to the milestone branch's head on all three lines. Its reviewers review the whole difference since the last `rev`, its consequences anywhere in the milestone, and each finding against its correction or ruling. Only this round's approvals count.
6. **Two correction rounds, then the designer.** If round 3 still has findings, consolidation still writes the round's report and moves its approvals to `approvals/superseded/` (step 3), but adds a blocker with the report instead of correction tasks, and the milestone waits for his ruling. **When he rules,** the run that carries it out (step 2a) adds the corrections he orders as `<M>.F3.<k>` tasks (none, if he rules the code stands) and round 4's tasks after them, as step 3 would. Round 4 reviews the commit then at the head, which may be the same commit as round 3's; its approvals alone count, since round 3's were already moved. If round 4 has findings, they go straight back to him unless his ruling said otherwise.
7. **Nothing of the next milestone starts** (no planning, no tasks) until the gate has passed, the designer has merged the milestone into `main`, and `HOLD` is gone.

A [paper trace](reviews/milestone-cycle-trace.md) walks this cycle through its cases.

**When the gate passes** on a milestone branch's head, the workflow on this branch writes `HOLD` (recording the commit in `held.txt`, so it holds each commit once) and notifies the designer, with a link to open the pull request into `main`. Every run then ends at step 0 until he merges and removes `HOLD`. The first task of the next milestone is Claude's: break it into tasks in this queue, from PLAN.md and the specification.
