# How a run works

On `ops` live the build's shared state: this protocol, the [queue](QUEUE.md), run logs (`log/`), task reviews (`reviews/`), approvals (`approvals/`), blockers ([BLOCKED.md](BLOCKED.md)) and switches (`STOP`, `HOLD`). Code never lives here, nor this state on a code branch, except `dispatcher/`, the designer's tool for waking runs; runs never edit it. **Core size:** RUN.md stays at 20 KB or less (20,000 UTF-8 bytes); a change that would exceed this replaces or shortens existing text instead of adding to it. Apply the same editorial discipline to procedures: state each rule once, replace or shorten existing text where possible, and keep only relevant work in each file.

**Claude**, **Sol** and **Gemini** run the build. Claude has three instances on separate accounts. Runner names are `claude-a`, `claude-b`, `claude-c`, `sol` and `gemini`; Claude C starts only after the M1.C3 governance and both infrastructure PRs are merged and local smoke checks pass; the dispatcher's wake message identifies the runner. Claude defaults to `claude-a` when not dispatched, unless the designer says otherwise. Dispatched, scheduled and manually initiated runs follow the same steps; runs may overlap. `atra-rpg`'s `AGENTS.md` applies throughout; `zero/spec/` governs the code.

## The rules that never bend

- **Agents: none.** One model, inline, in sequence, within each run. No subagents, no parallel model workers, no tool that spawns them (Antigravity's and Codex's included). Parallel processes such as tests are fine.
- **Never settle a gap or contradiction in the specification in code,** and never decide one by agreement between models. Write an options note (step 7) and work elsewhere. Two models agreeing settles nothing; the designer rules. The one exception, after the activation fence (in [procedures/rulings.md](procedures/rulings.md)) has been passed, is a **delegated technical amendment** (*Rulings and amendments*, [procedures/rulings.md](procedures/rulings.md)): a purely technical gap closed in the specification itself, never in code, under the designer's standing authority of 4 December 2026. That is his ruling applied in advance, not a vote.
- **The specification is read-only.** No run edits `atra-rpg`'s `zero/spec/`, its modules or its rules, except Claude in an `amend` task carrying out a ruling or, after activation, making a delegated technical amendment (*Rulings and amendments*, [procedures/rulings.md](procedures/rulings.md)), and then only on a `design/` branch until it is reviewed and approved. `atra-rpg`'s `main` takes options notes, briefs, review reports and their Current Work lines from any run (the designer, 3 December 2026). In this repository, a builder never edits material taken from the specification to make its code pass: `schemas/`, `test/vectors/` and `test/oracles/` change only in oracle tasks, and an engine task that needs them changed asks through a blocker or a new oracle task.
- **Nobody approves their own work.** A task is approved by a run that didn't write it: a different model, or a distinct Claude runner (each in its own conversation, never the author's; no contributing runner may review). An `amend` task is reviewed by a model other than Claude (Sol or Gemini; no Claude runner). Under the designer's instruction of 4 December 2026, one eligible independent approval is the entire formal requirement for any gated change. A milestone's formal reviewer must have written none of its engine code (test oracles don't count as engine code); the designer separately obtains and verifies Gemini's second milestone review before merging. That second review is not an approval file, a dispatcher task or a gate input.
- **Never:** force-push anything, in either repository; push to `atra-zero`'s `main` (only the designer merges into it); comment on, close, approve or edit a GitHub issue or pull request's conversation, or open an issue (Sol and Gemini push with the designer's account, so anything a run wrote there could pass for his word). Opening a pull request with a plain description is allowed where this file calls for one (*A change to `main`* in [procedures/milestones.md](procedures/milestones.md), the `amend` procedure in [procedures/rulings.md](procedures/rulings.md)); merge a milestone; delete anything outside this repository; change repository settings, secrets or branch protection; deploy, create accounts or keys, or spend money. Each of these is a blocker for the designer.

**This file changes between milestones.** During a milestone, change it only to unblock work actually stuck or on explicit designer instruction to adopt a reviewed process change; say so in the commit. Otherwise add a queue task of kind `process`, with a proposal in `reviews/process/`; another model reviews it, and it is applied after the milestone merges. M1.DP is authorised for adoption during M1; follow its reviewed activation record.

**Elective process work waits until M1 merges.** Park new elective `process` or infrastructure ideas as `[-]` `process` tasks for M1's close; exempt repairs to broken runs, checks or workflows, authorised rollouts, rulings and mandatory governance, and new explicit designer direction. Parked ideas never block milestone close, change required work or permit skipping infrastructure review.

## A run, in order

**0. Start and check the switches.** Note the start time. Clone `alexjmarshall/atra-zero` (or fetch, if your checkout persists) and read `ops` at `origin/ops`. If `STOP`, `STOP-<you>` (`STOP-claude`, `STOP-sol`, `STOP-gemini`) or `HOLD` (a milestone waiting for the designer) exists, end the run at once, writing nothing. You need `alexjmarshall/atra-rpg` for the specification and for options notes and briefs; read the specification at `atra-rpg`'s `main`.

**1. Work in your own checkout.** Never share a working tree with another run. On the designer's computer, Sol and Gemini each keep their own clone in their own folder (or a Codex worktree), never the same one.

**2. Read** this file, [QUEUE.md](QUEUE.md), the last five files in `log/` by name (time order), the `reviews/` files about the task you take (its linked `reviews/tasks/<id>.md` brief before any work; review history as task-work.md limits it), and PLAN.md on `main`. Read each relevant procedure in full before entering its work; read the adopted text of any relied-on specification part in full, including tables and change records. Don't read all of `atra-rpg`'s `guide/Current Work.md`; add your line to it.

- [procedures/task-work.md](procedures/task-work.md): all task-level build, oracle, review or findings work, including `amend` and gated-PR tasks; their specialised procedures also apply.
- [procedures/merging.md](procedures/merging.md): ordinary approved-task merges (including immediate reviewer merges) or non-milestone approved review/process reconciliation.
- [procedures/chat-review.md](procedures/chat-review.md): task-level split-execution chat review, Sol's chat oracle authorship or manual Gemini relay.
- [procedures/recovery.md](procedures/recovery.md): resuming an interrupted task or inspecting recovery snapshots.
- [procedures/local-dispatch.md](procedures/local-dispatch.md): every local dispatched run (registration and recovery notes).
- For [procedures/rulings.md](procedures/rulings.md) and [procedures/milestones.md](procedures/milestones.md), see *Rulings and amendments* and *Milestones* below.

**2a. Rulings first.** Read `BLOCKED.md`'s *Ruled* section. An entry there is the designer's ruling on a blocker, copied from his GitHub comment with its link. Until it is carried out, carrying it out comes before any task, for whichever model sees it: claim the entry by adding `carrying: <you>, lease <UTC +50 min>` to it and pushing (step 4's lock), then follow *Rulings and amendments* below.

**3. Choose a task.** A task is *open* when:

- its state is `[ ]` (to build); or `[r]` (to review) and you didn't write it (by runner: a commit's `Runner:` trailer, or for older commits without one, its `Agent:`); or `[f]` (findings to answer) and your model wrote it, and you aren't the runner that reviewed it; or `[a]` (approved ordinary `build`/`oracle` task, to merge) and you can perform the merge and all required checks, regardless of author or reviewer identity. Specification amendments retain their separate merge authority; approved non-milestone `review`/`process` tasks are open to the author model (or preferred model if authorship cannot be established), excluding the reviewing runner, solely to verify a designer-performed merge and reconcile the queue;
- nobody holds a live claim on it (a claim is live until its lease runs out; a claim whose lease has run out is an interrupted run's, and the task is open to resume);
- every task named in its `after` is `[x]`;
- no other task in the same `area` has a claim, live or run out, or is awaiting review, correction or merge (`[r]`, `[f]`, `[a]`). An interrupted task keeps its area until someone resumes and finishes it, so no new work starts on top of its half-done branch.

After rulings, approved merges you are authorised and equipped to perform rank before the table. Take the first open task by your priority list. Within a kind, interrupted tasks precede fresh ones; otherwise use queue order. `prefer` is a priority, not a fence: tasks preferring your model go first, and others take them only when nothing else eligible is open.

| Priority | Claude (lead implementer) | Sol (lead reviewer; test oracles) | Gemini (second implementer) |
|---|---|---|---|
| 1 | Findings on your own work (`[f]`) | Reviews (`[r]`, milestone reviews) | Findings on your own work (`[f]`) |
| 2 | Building (`build`) | Oracles and adversarial tests (`oracle`) | Reviews (`[r]`) |
| 3 | Reviews (`[r]`) | Findings on your own work (`[f]`) | Building (`build`) |
| 4 | Oracles (`oracle`) | Building (`build`) | Oracles (`oracle`) |

`amend` tasks are Claude's, before building; the others review them. `consolidate` ranks with reviews; milestone review is open only to its named reviewer. **Sol takes no task that writes source files under `src/`** (engine code), even when nothing else is open: a milestone needs one approver who wrote none of its engine code, and Sol is that approver. Sol may build tasks touching no source under `src/`, such as the toolchain.

If nothing is open, log idle (step 9) and end. Never invent work.

**4. Claim it.** Set `by <you>` and `lease <UTC time 50 minutes from now>` (`YYYY-MM-DDTHH:MMZ`); leave the state unchanged. Only `by` and `lease` constitute a claim. Legacy `[~]` counts as `[ ]`; reset it to `[ ]` when touching its line. Commit (`claim M0.2`) and push to `origin ops`. **The push is the lock.** On rejection, run `git fetch origin ops && git reset --hard origin/ops`, reread the queue from step 3 and claim again. Never merge or rebase onto `ops`; reset and redo your edit.

**A task's line.** Keep the queue field order: state, id, kind, preference, `after`, `area`, `by`, `lease`, `sha`, `round`, preserving any additional existing fields in their positions, then live markers, one status clause and the task's statement. When you change a task's state, replace the status clause; don't put a new one in front of the old. History lives in `reviews/`, the log and git. Never drop, truncate or reorder a field (every `after` id included), and keep on the line, in the exact form the dispatcher matches: `Not by <Model>` (capital `N`, one per excluded model), `approved by <model>[, <model>]` (ended by `;`, ` ·` or the end of the line), every ruling link (`#issuecomment-…`) and every revision pin the task or its gate relies on. Aim for under 1,500 characters; that target yields to all of the above. An instruction longer than about 500 characters (a ruling's requirements, a designer's brief, a correction's controls) goes verbatim, with its provenance, in `reviews/tasks/<id>.md`, which the line links in one sentence; a brief is never edited, and a new instruction is added below the old with its own provenance. **When you set a task `[x]`, cut its line** to its fields, a one-clause merge note (what was merged, where, at which commit) and its title, keeping every item listed above, and in the same commit move it to the end of the current milestone's archive (`QUEUE-M<n>.md`). Never edit an archived line. **Archives:** a task in the queue counts only by its queue line; one absent from it counts as `[x]` if a `QUEUE-M<n>.md` archive has it `[x]`, wherever this file or a procedure asks (`after`, M1.DP's fence).

**Keep checking your claim.** Before every push after you claim (task branch, milestone branch or `ops`), fetch `ops` and read your task's line. If someone else now holds it (your lease ran out and another run took it over), stop: push nothing more, log the run with outcome `lease lost`, and say in the handoff what you had done and where it is. An earlier run of your own model is someone else: if the queue shows your model's name on a claim you didn't make, treat it as another run's.

**Resuming an interrupted task.** A lease that has run out is an ordinary interruption, not a failed run or a review round. Obtain a fresh claim and follow [procedures/recovery.md](procedures/recovery.md); never weaken a test or criterion because of interruption.

**Checkpoints.** Push your task branch at coherent points, and by 40 minutes at the latest, finished or not (`WIP:` commit; its tests may fail). Recovery snapshots do not replace this rule. **Local dispatched runs:** follow [procedures/local-dispatch.md](procedures/local-dispatch.md) after claiming, including worktree registration and recovery notes.

**5. Do the work.** Stop working at 45 minutes from the start, whatever state you're in, and finish by 50. A task too large for one run is split in the queue: do its first part, and add the rest as new tasks.

Follow step 2's procedures for task work, merging and reconciliation, chat-mode review, oracle authorship and manual Gemini relay, rulings, amendments and milestones.

**6. Approvals.** **One formal approval.** Apply *The rules that never bend* above, including the designer's separate manual milestone review. See [rollout](reviews/process/one-formal-approval.md). Any earlier procedure requiring a second formal approval is superseded by this express instruction; historical review reports and approval records remain evidence.

An approval is a file `approvals/<full commit sha>-<you>.md` that begins:

```
sha: <full 40-character commit>
agent: <claude | sol | gemini>
scope: <task id, or milestone such as M0>
verdict: approve
```

followed by one line naming the review report. A milestone approval adds its round, `approvals/<full sha>-<you>-<M>r<n>.md`, and a `round: <n>` line (*The review cycle*, [procedures/milestones.md](procedures/milestones.md)). An approval binds that exact commit; any later change to code or tests means a new commit and a new approval. On every push to `ops`, a workflow checks each milestone approval against the milestone's commits and posts the `review-gate` status on that commit; `main` accepts a milestone only when `test` and `review-gate` both pass.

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
results: {"version":1,"results":[{"task":"M1.1","work":"build","outcome":"review_pending"}]}
```

**Machine-readable results.** For every dispatched run, add exactly one `results:` line with a single JSON object in the above version-1 format. Keep the ordinary prose fields for humans. List actual tasks in order of completion, one final entry per task, with `task`, `work` and `outcome` and no extra keys. Work is one of `build`, `oracle`, `amend`, `review`, `findings`, `merge`, `consolidate`, `close`, `process`, `reassign`, `plan`, `ruling`, `idle`. Outcome is one of `done`, `review_pending` (published candidate ready for independent review), `review_approved`, `findings`, `split`, `waiting` (blocked, not awaiting ordinary review), `idle`, `lease_lost`, `failed`. Use `{"task":"RULING","work":"ruling","outcome":"done"}` for rulings, `{"task":"PLAN-after-M1","work":"plan","outcome":"done"}` for planning, and only `{"task":"idle","work":"idle","outcome":"idle"}` for an idle run. Do not assert success for unpublished work. A missing field uses the old prose parser for compatibility; a malformed field does not. The dispatcher still corroborates progress and process cleanup; this is not a review, approval or gate.

**Verify the handoff before ending.** On `origin/ops`, confirm the required review, approval, queue transition, claim release and run log are published. A verdict alone is unfinished work. If you cannot merge an approved ordinary task, release it at `[a]`.

Commit (with the queue changes you've made) and push to `ops`, resetting and redoing on rejection as in step 4. Every commit, on any branch, ends with these trailers (after any attribution lines your session requires):

```
Agent: <claude | sol | gemini>
Runner: <claude-a | claude-b | claude-c | sol | gemini>
Model: <model id>
Effort: <setting>
```

GitHub's test run refuses a commit on a task branch that has no recognised `Agent:` trailer.

Commit messages say what changed and why.

## Rulings and amendments

Read [procedures/rulings.md](procedures/rulings.md) in full before carrying out a ruling (2a), any `amend` work (including review, findings, merge or resumption), choosing between an amendment and an options note for a specification gap or contradiction (step 7), or relying on delegated authority (first check M1.DP `[x]` on current `ops`). When in doubt, read it.

## Milestones

Read [procedures/milestones.md](procedures/milestones.md) in full for milestone review, `consolidate`, `close`, planning or reassignment; any non-milestone change to `main` (workflow, gate, PLAN.md including amendments); special infrastructure PRs to `ops` (workflow, dispatcher, protocol or queue migration); or a designer-authorised post-gate handoff. This includes authoring, review, findings, approval, merge and resumption. See *The review cycle*. Step 0's `HOLD`, `STOP` and `STOP-<model>` still end runs: no permission to read on or work under them without explicit designer authorisation. When in doubt, read it.
