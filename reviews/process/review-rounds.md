# Process proposal: fewer review round trips

5 December 2026. Drafted by Claude (claude-a) in the designer's chat, at his request. Task: `M1.RR`. Revision 2 answers Sol's [round 0 review](../M1.RR-r0-sol.md) (findings F1 to F4); the [response](../M1.RR-r0-claude-response.md) maps each finding to its change. Revision 3 fits the text to M1.RS as approved at `d9368d2` (PR #64): the reading rule moves from RUN.md's step 2 into `procedures/task-work.md`, because the core has only 104 bytes left under its 20,000-byte cap. Revision 4 answers Sol's [round 1 review](../M1.RR-r1-sol.md): the split rule now fences each piece behind the narrowed original and its prerequisites, and maps scope and exclusions; two integration notes from that review are written into the oracle and escalation text. No agents spawned. No approval claimed.

## Why

Of the 212 runs logged between the dispatcher's start (4 December, 16:55Z) and 5 December, about 14:40Z, 67 ended in findings. Every one of those meant at least one more correction run and one more review run. Some tasks took 7 to 10 runs each: M1.RGF, M1.30b, M1.ACNo, M1.15o, M1.22o and M1.18od.

Four habits drive this:

- every finding sends a task back, including naming and style;
- each later round reviews the whole task again, even when nothing it relied on has changed;
- authors hand over tasks whose own oracle tests would have caught the finding;
- every run on a task reads every earlier review of it, and a task that keeps failing review keeps returning whole.

This proposal changes none of the independence, approval, gate, lease or escalation rules. It changes which findings send a task back, when a later round may review only the change, what an author checks before handing over, which history a run reads, and when a task may be split.

## Where the text goes

After M1.RS merges (approved at `d9368d2`), *Review of a task* and *Findings on your own task* live in `procedures/task-work.md`. RUN.md's step 2 sends every task-level build, oracle, review or findings run there, `amend` and gated-PR tasks included, so the rules below reach every task review. The review paragraphs replace the review bullet's **Findings:** sentence and follow that bullet; the reading rule is a new paragraph at the top of `task-work.md`. The RUN.md core changes by one clause in step 2, 32 bytes longer than the text it replaces, inside the 104 bytes of headroom M1.RS leaves.

## The change

### Review of a task

> **Findings, in one pass.** Report every finding in one review, each with a stable ID (`<task>-r<round>-F<n>`) and marked **blocking** or **non-blocking**. A finding is blocking when the task is wrong against the specification, a ruling or its own statement; settles a gap the specification leaves open; lacks a test its behaviour needs, or has inadequate tests; fails a check; breaks a rule that never bends; has a problem of authority, provenance, attribution or confidentiality; or would make later work build on something wrong. Such a problem is blocking even if it looks like wording or structure. Everything else is non-blocking: naming, style, comments, structure, extra tests beyond what the behaviour needs, wording. When unsure, mark it blocking and say why in one sentence.
>
> **Only blocking findings send a task back.** Approve only when there is no blocking finding *and* every condition for approval holds: an eligible independent reviewer, the required reading and execution or evidence, exact-revision checks, and any special eligibility. A review you can't complete (missing access or evidence) is released at `[r]` as incomplete: neither an approval nor a correction round. Non-blocking findings go in the review under *Notes*. They are never fixed after approval, since the approval binds the exact commit. The author may queue one follow-up task for the notes worth doing; the milestone review reads them. If any finding is blocking, set `[f]`, round +1, `by —`. A third round still goes to the designer. For a delegated amendment, any doubt about eligibility and any substantive disagreement go straight to him under `procedures/rulings.md`, not through correction rounds. Special procedures, such as the reading and execution rules in `procedures/chat-review.md`, are unchanged.
>
> **A later round may review the change.** From the first correction review on, a reviewer may focus on the diff from the previously reviewed `sha` and on each blocking finding's resolution, but only if:
>
> - the earlier review pinned its candidate and recorded what it examined; and
> - nothing it relied on has changed since: the specification parts, rulings, milestone base, dependencies, oracle and interfaces.
>
> Otherwise, examine the affected code, or the whole task, independently. Do the same if you didn't do the earlier examination yourself, or can't verify it: a new reviewer uses earlier reports as a map, not as its own judgement. Widen wherever the change's reach or your own doubt calls for it, unchanged code included; when you raise a finding on code unchanged since the last round, say briefly why it is new. Exact-revision tests and every required check run as before.
>
> **Authors check before asking.** Before setting `[r]` on a `build` task with an oracle partner, run the partner's tests against your exact candidate. Do it in a disposable integration of your candidate with the oracle's exact revision (its merged revision if it is `[x]`, its head if it is under review), bringing in only the oracle's test material and keeping your candidate's engine code. Never change authoritative tests to do it. Record both revisions, the command and the results in the status clause or your response. If the partner isn't built yet, or covers mechanisms not yet built, say which coverage is deferred and why; don't wait for it, and don't skip a required test. If you think the oracle is wrong, raise it with its owner (a finding on the oracle task, or a blocker) rather than handing over against a failure you haven't explained. Oracle, `amend`, `process` and PR tasks keep their own required checks and get no invented partner.

### Findings on your own task

"Answer each finding" becomes "Answer each blocking finding". Then add:

> **Split rather than bounce** (`build` and `oracle` tasks only; amendments and gated PRs keep their own procedures). If round 2's blocking findings show the task is too large to settle in one more round, you may split it: narrow the task to a part that can be reviewed and merged on its own, and queue the rest as new tasks, all in one push.
>
> - Record in the task's brief how the original scope, tests and findings are divided among the pieces.
> - Each new piece starts `[ ]` with the original's round count, `area`, ruling links, oracle partner, contributor attribution and live exclusions (`Not by <Model>`). Its `after` names the narrowed original and every prerequisite of the original that the piece still needs.
> - Add the pieces to the `after` of every task that already named the original, `close` included. Keep the graph acyclic.
>
> No piece may defer anything an earlier piece needs to be correct, and splitting never resets the round count or avoids escalation. If no sound split exists, answer the findings or escalate as usual.

### Reading a task's history (`procedures/task-work.md`, first paragraph)

> **What to read about a task.** Read in full the `reviews/` files that set or change what the task must do: its brief, ruling links, designer instructions, and special-procedure and recovery records. Of its review history, read the latest review and its response, plus an older review where they refer to it or where you need its evidence. A response carries forward each unresolved or deferred finding by stable ID, with its report link, substance and disposition.

### Step 2 (RUN.md core)

In step 2, "all `reviews/` files about the task you take (including its linked `reviews/tasks/<id>.md` brief before any work)" becomes:

> the `reviews/` files about the task you take (its linked `reviews/tasks/<id>.md` brief before any work; review history as task-work.md limits it)

This is 145 bytes against 113, so the core grows by 32 bytes, to about 19,928.

Not included: reading only the specification sections a task names. RUN.md asks a run to read in full any part of the specification it relies on, and that full reading is how most of M1's gaps were found. Whether to narrow it waits for M1.TU's usage figures.

## Scope

These rules apply to task reviews: `build`, `oracle` and `amend` tasks, and gated pull requests reviewed as `review` tasks, with any special procedure also applying. They do not apply to milestone reviews, which keep the review cycle in `procedures/milestones.md`.

## What is not proposed

- No change to who may review or approve, the exact-commit approval, the gate, `needs` counts, leases, areas, delegated-amendment eligibility, or the third-round escalation to the designer.
- No fix-after-approval path: a non-blocking note never changes an approved commit.
- No limit on catching real defects: a reviewer may always widen, and may raise a blocking finding on any code.
- No way round the third-round escalation: split pieces keep their round count.

## Risks for the reviewer to weigh

- *Non-blocking may hide real problems.* The definition of blocking now names authority, provenance and test adequacy, and its fallback is "when unsure, blocking"; notes stay visible to the milestone review.
- *Change-only review may miss a regression outside the diff.* It is allowed only when the earlier examination is pinned and nothing it relied on changed; the reviewer widens wherever reach or doubt calls for it; the full tests still run.
- *Reading less history can drop an earlier decision.* Briefs, rulings and special records are still read in full; unresolved findings are carried forward by stable ID with their substance.
- *Splitting adds tasks and lines.* It is optional and limited to `build` and `oracle` tasks. Each piece waits for the narrowed original and the prerequisites it needs, and existing dependents wait for every piece, so nothing proceeds on a part-done whole, even while the original is waiting on the designer.
