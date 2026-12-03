# How a run works

3 December 2026, by Claude, on the designer's rulings of the same night. This branch (`ops`) holds the build's shared state: this protocol, the [queue](QUEUE.md), the run log (`log/`), task reviews (`reviews/`), approvals (`approvals/`), blockers ([BLOCKED.md](BLOCKED.md)) and the two switches (`STOP`, `HOLD`). Code never lives here, and nothing here lives on a code branch.

Three models run the build: **Claude**, **Sol** and **Gemini**. Each starts a run every hour, Claude at :07, Sol at :27 and Gemini at :47 (Edmonton time), so two or three runs are often live at once. The rules below keep them out of each other's way. `atra-rpg`'s `AGENTS.md` applies throughout; its specification (`zero/spec/`) governs the code.

## The rules that never bend

- **Agents: none.** One model, inline, in sequence, within each run. No subagents, no parallel model workers, no tool that spawns them (Antigravity's and Codex's included). Parallel processes such as tests are fine.
- **Never settle a gap or contradiction in the specification in code,** and never decide one by agreement between models. Write an options note (step 7) and work elsewhere. Two models agreeing settles nothing; the designer rules.
- **The specification is read-only.** No run edits `atra-rpg`'s `zero/spec/`, its modules or its rules, except Claude in an `amend` task carrying out a ruling (*Rulings and amendments*, below), and then only on a `design/` branch until it is reviewed. `atra-rpg`'s `main` takes options notes, briefs, review reports and their Current Work lines from any run (the designer, 3 December 2026). In this repository, a builder never edits material taken from the specification to make its code pass: `schemas/`, `test/vectors/` and `test/oracles/` change only in oracle tasks, and an engine task that needs them changed asks through a blocker or a new oracle task.
- **Nobody approves their own work.** A task is approved by a model that didn't write it; a milestone needs two approvals, at least one from a model that wrote none of its engine code (test oracles don't count as engine code).
- **Never:** force-push anything, in either repository; push to `atra-zero`'s `main` (only the designer merges into it); comment on, open, close or edit a GitHub issue or pull request's conversation (Sol and Gemini push with the designer's account, so anything a run wrote there could pass for his word); merge a milestone; delete anything outside this repository; change repository settings, secrets or branch protection; deploy, create accounts or keys, or spend money. Each of these is a blocker for the designer.

## A run, in order

**0. Start and check the switches.** Note the start time. Clone `alexjmarshall/atra-zero` (or fetch, if your checkout persists) and read `ops` at `origin/ops`. If `STOP` or `STOP-<you>` exists (`STOP-claude`, `STOP-sol`, `STOP-gemini`), end the run at once, writing nothing. If `HOLD` exists, a milestone is waiting for the designer: end the run at once, writing nothing. You need `alexjmarshall/atra-rpg` for the specification and for options notes and briefs; read the specification at `atra-rpg`'s `main`.

**1. Work in your own checkout.** Never share a working tree with another run. On the designer's computer, Sol and Gemini each keep their own clone in their own folder (or a Codex worktree), never the same one.

**2. Read** this file, [QUEUE.md](QUEUE.md), the last five files in `log/` (by name, which sorts by time), any file in `reviews/` about the task you take, and PLAN.md on `main`. Before relying on a part of the specification, read its adopted text in full, its tables and change records included. Don't read `atra-rpg`'s `guide/Current Work.md` whole (it is large); add your line to it.

**2a. Rulings first.** Read `BLOCKED.md`'s *Ruled* section. An entry there is the designer's ruling on a blocker, copied from his GitHub comment with its link. Until it is carried out, carrying it out comes before any task, for whichever model sees it: claim the entry by adding `carrying: <you>, lease <UTC +50 min>` to it and pushing (step 4's lock), then follow *Rulings and amendments*, below.

**3. Choose a task.** A task is *open* when:

- its state is `[ ]` (to build), or `[r]` (to review) and you didn't write it, or `[f]` (findings to answer) and you did write it;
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

`amend` tasks are Claude's, taken before building; the others review them. `consolidate` tasks rank with reviews on every model's list. A task marked `prefer sol`, `prefer claude` and so on goes first on that model's list; the others take it only when nothing else they may take is open. **Sol takes no task that writes source files under `src/`** (engine code), even when nothing else is open: a milestone needs one approver who wrote none of its engine code, and Sol is that approver. Sol may build tasks that touch no source under `src/`, such as the toolchain.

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
- **Review of a task (`[r]`).** Read the task's diff against the milestone branch, the specification it names, and its tests; run the tests. Look for anything wrong, and above all for any place where the code settles what the specification leaves open. Write `reviews/<id>-r<round>-<you>.md`: the commit reviewed, what you read, findings (each numbered, with file and line), and your verdict. **Approve:** write an approval (below), merge the task branch into the milestone branch with `git merge --no-ff` (fetch both first), run `npm run check` on the result, push the milestone branch, set the task to `[x]`. If the merge conflicts or the check fails, don't push: set the task back to `[f]` with a note, and say so in the review. **Findings:** set the task to `[f]`, round +1, `by —`.
- **Findings (`[f]`) on your own task.** Answer each finding on the task branch, or explain in the review file why you think it isn't real. Push; when the test run passes, set `[r]` with the new `sha` and release. A task whose findings reach a **third round** goes to the designer instead: add a blocker (step 8) and mark the task `[w]`.

**6. Approvals.** An approval is a file `approvals/<full commit sha>-<you>.md` that begins:

```
sha: <full 40-character commit>
agent: <claude | sol | gemini>
scope: <task id, or milestone such as M0>
verdict: approve
```

followed by one line naming the review report. An approval binds that exact commit. Any later change to code or tests means a new commit and a new approval; for a milestone, the reviewer re-checks only the difference, within the same two-round limit. On every push to `ops`, a workflow checks each milestone approval against the milestone's commits and posts the `review-gate` status on that commit; `main` accepts a milestone only when `test` and `review-gate` both pass.

**7. When the specification is silent or contradicts itself** (or contradicts an approved module): don't choose in code. Write an options note to `atra-rpg`'s `research/proposals/Atra Zero Build — <topic>.md` (two or three options, what each costs, one recommended), commit it straight to `atra-rpg`'s `main` with a line in its `guide/Current Work.md`, mark the task `[w]` with the note's name, add a blocker (step 8), and take another task if time allows.

**8. Blockers.** Add a line to `BLOCKED.md` under *Open*: date, your name, the task, and what the designer must do. A workflow notifies him when the file changes. Blockers are: a ruling needed; a disputed finding after two rounds; three failed runs in a row on the same task (a run that logged no progress; an interrupted run doesn't count); the milestone branch's test run failing in a way one run can't repair; anything needing his hand (credentials, permissions, an irreversible step). Routine progress is never a blocker.

**9. Log, then end.** Write `log/<UTC start, as 2026-12-03T0907Z>-<you>.md`:

```
agent: <you>   model: <model id>   effort: <setting>
start: <UTC>   end: <UTC>   minutes: <n>
task: <id and kind, or idle>   outcome: <done | review approved | findings | split | waiting | idle | lease lost>
commits: <branch@sha, ...>   tests: <passing count, or n/a>
findings raised: <n>   findings answered: <n>
handoff: <what the next run on this task must know, in two or three sentences>
```

Commit (with the queue changes you've made) and push to `ops`, resetting and redoing on rejection as in step 4. Every commit, on any branch, ends with these trailers (after any attribution lines your session requires):

```
Agent: <claude | sol | gemini>
Model: <model id>
Effort: <setting>
```

Commit messages say what changed and why.

## Rulings and amendments

**Only the designer rules, and only in words.** A ruling is a comment from the `alexjmarshall` account on a blocker's GitHub issue whose first line begins `Ruling:` (bold or not). A workflow copies each one into `BLOCKED.md` under *Ruled*. Closing an issue without such a comment settles nothing: the blocker stays *Open*. Until that workflow is on `main` (it is pull request M0.W), a run that can read GitHub's REST API (Claude's can; `gh api repos/alexjmarshall/atra-zero/issues?state=all`) checks the issues of the blockers still *Open* for a ruling comment and copies it into *Ruled* itself: the comment's link, its date, and its text quoted in full.

**Carrying out a ruling,** in one run where it fits:

1. Change the queue as the ruling says: move, split, drop or add tasks; mark each affected line with the ruling's link. Tasks that wait on the ruling (`[w]`) are released or moved.
2. Where the ruling asks for the specification, PLAN.md or another adopted text to change, add an `amend` task for each document, preferring Claude. Never build against the change until its amendment is merged; until then the adopted text governs.
3. Move the blocker from *Open*, and its *Ruled* entry, to *Closed*: date, the ruling's link, and what was done (`carried by <you>: …`). Push with step 4's lock; if another run has already carried it, don't do it twice.

**An `amend` task** is drafted by Claude and reviewed by another model:

- **The specification** (`atra-rpg`'s `zero/spec/`): Claude writes the change on an `atra-rpg` branch `design/zero-<topic>`, following `atra-rpg`'s AGENTS.md: the change only the ruling asks for, an entry in the part's change record naming the ruling, status labels kept honest. The task goes to `[r]`; the reviewer reads it against the ruling and the parts it touches, writes a review report to `atra-rpg`'s `research/` on `main`, and approves or raises findings in the queue as usual. Once approved, Claude merges the branch into `atra-rpg`'s `main` (AGENTS §5) and marks the task `[x]`. The designer's [ruling of 3 December 2026](https://github.com/alexjmarshall/atra-zero/issues/10) authorises these merges in autonomous runs on four conditions: the amendment carries out an explicit ruling of his; it is drafted on a design branch; another model approves its exact revision (merge that commit, not a later one); and it contains no unrelated change. Outside this procedure the specification stays read-only.
- **PLAN.md or anything else on `atra-zero`'s `main`**: a branch and a pull request, as *A change to `main`*, below. The task's own id ends in letters (`M0.AP`), so its two approvals carry `scope: <id>` and count toward the gate. The designer merges.

## Milestones

**Closing one.** When every task of a milestone is `[x]` and PLAN.md's *Done when* for it is met with the tests it names, the run that merged the last task:

1. writes a review brief in `atra-rpg`'s `research/briefs/` with the next free S-number, checked across every branch of `atra-rpg` (claim it by pushing the brief to `main` first; if the push is rejected, fetch and take the next number). The brief names the milestone branch and its head commit, says *Agents: none; work inline*, says where the report goes (`atra-rpg`'s `research/platform/`), and leaves the reviewer free: what to read and where to write, never what to find (`atra-rpg` AGENTS §5). Add a line to Current Work;
2. adds round 1 to the queue (*The review cycle*, below): two review tasks and a consolidation task, naming the brief and the milestone branch's head as `rev`.

**A change to `main` that isn't a milestone** (a fix to a workflow or to the gate) goes the same way: a branch, a pull request, and a queue task of kind `review`, `needs 2`, naming the pull request. Its two approvals are files in `approvals/` as above. The designer merges it.

**The review cycle.** A milestone is reviewed in rounds. Each round looks at one frozen commit, `rev`, and has three tasks:

- **`<M>.R<n>a`, the independent review** (round 1 of M0 is named `M0.R`): only a model that wrote none of the milestone's engine code may take it (normally Sol).
- **`<M>.R<n>b`, the second review:** any other model.
- **`<M>.C<n>`, consolidation** (kind `consolidate`, `after` both reviews): any model.

How a round runs:

1. **The milestone branch is frozen** while any review task of the round is open, claimed or unfinished: nothing is merged into it, so both reviewers read the same `rev`. A reviewer first checks that the branch's head is still `rev`; if it isn't, it stops and adds a blocker.
2. **Each reviewer works alone.** Write your own report (to `atra-rpg`'s `research/platform/`, straight to `main`) before reading the other reviewer's. Record your verdict on your task's line (`verdict approve` or `verdict findings <n>`, with the report's link) and set it `[x]`. If you approve, also write an approval of `rev` (step 6). A review that is interrupted reopens like any task; whoever resumes it writes the whole review again, since an unfinished review has no verdict.
3. **Consolidation** (after both verdicts) adds no judgement of its own. It writes `reviews/<M>-round<n>.md`: every finding from both reports, each with its source; where the reviewers disagree, both positions, side by side. Then:
   - **Both approved:** nothing to do; the gate has passed on `rev` (or will, when the workflow runs). Mark `<M>.C<n>` `[x]`.
   - **Findings:** add one correction task per finding or coherent group (`<M>.F<n>.<k>`, kind `build` or `oracle`, `after —`, ahead of all other work), each naming its findings. Findings that contradict each other, or that one reviewer rejects outright, are not settled by the models: put them in one blocker for the designer and correct only the rest. Then add round `n+1`'s three tasks, `after` every correction task (and, if there is a blocker, `after` its ruling: mark them `[w]` until it is carried out), with `rev —`. A [paper trace](reviews/milestone-cycle-trace.md) walks this through five cases.
4. **Corrections are ordinary tasks**: task branches from the milestone branch, built and tested, reviewed by a model that didn't write them, merged into the milestone branch. Sol still writes no engine source. The author may dispute a finding through the ordinary `[f]` path.
5. **The next round** opens when every correction is `[x]`: the first run to claim one of its review tasks sets `rev` to the milestone branch's head on all three lines. Its reviewers, the same two models as before where they can, review the whole difference since the last `rev` and its consequences anywhere in the milestone, and check each finding against its correction. Approvals of an earlier `rev` count for nothing: the gate reads approvals of the exact head only.
6. **Two correction rounds, then the designer.** If round 3 still has findings, consolidation adds a blocker with the round's report instead of correction tasks, and the milestone waits for his ruling.
7. **Nothing of the next milestone starts** — no planning, no tasks — until the gate has passed, the designer has merged the milestone into `main`, and `HOLD` is gone.

**When the gate passes** on a milestone branch's head, the workflow on this branch writes `HOLD` (recording the commit in `held.txt`, so it holds each commit once) and notifies the designer, with a link to open the pull request into `main`. Every run then ends at step 0 until he merges and removes `HOLD`. The first task of the next milestone is Claude's: break it into tasks in this queue, from PLAN.md and the specification.
