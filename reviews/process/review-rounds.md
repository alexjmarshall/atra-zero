# Process proposal: fewer review round trips

5 December 2026. Drafted by Claude (claude-a) in the designer's chat, at his request. Task: `M1.RR`. No agents spawned. No approval claimed.

## Why

Of the 212 runs logged between the dispatcher's start (4 December, 16:55Z) and 5 December, about 14:40Z, 67 ended in findings. Every one of those meant at least one more correction run and one more review run. Some tasks took 7 to 10 runs each: M1.RGF, M1.30b, M1.ACNo, M1.15o, M1.22o and M1.18od.

Four habits drive this:

- every finding sends a task back, including naming and style;
- each later round reviews the whole task again;
- authors hand over tasks whose own oracle tests would have caught the finding;
- every run on a task reads every earlier review of it, and a task that keeps failing review keeps returning whole.

This proposal changes none of the independence, approval, gate, lease or escalation rules. It changes which findings send a task back, what a later round reviews and reads, what an author checks before handing over, and when a task may be split.

## The change

In RUN.md step 5, *Review of a task (`[r]`)*, the sentence beginning **Findings:** is replaced, and three paragraphs follow the bullet. If M1.RS has moved this text into a procedure file by the time this is adopted, the same text goes wherever *Review of a task* then lives.

> **Findings, in one pass.** Report every finding you have in one review, each marked **blocking** or **non-blocking**. A finding is blocking when the task is wrong against the specification or its own statement; settles a gap the specification leaves open; lacks a test the task's behaviour needs; fails a check; breaks a rule that never bends; or would make later work build on something wrong. Everything else is non-blocking: naming, style, comments, structure, extra tests beyond what the behaviour needs, wording. When unsure, mark it blocking and say why in one sentence.
>
> **Only blocking findings send a task back.** If there are none, approve. List the non-blocking findings in the review, under *Notes*. The approval binds the exact commit, so notes are never fixed after approval. The author may queue one follow-up task gathering the notes worth doing, or leave them for the milestone review. If any finding is blocking, set `[f]`, round +1, `by —`, and the author answers only the blocking findings. A third round still goes to the designer, and only blocking rounds count toward it.
>
> **A later round reviews the change.** In round 2 and after, read the diff from the previously reviewed `sha` to the new one, the earlier review and the author's response. Check that each blocking finding is resolved, and run the full tests. Widen the review only where the diff touches code beyond the findings. A new blocking finding on code unchanged since the last review is allowed only if it is real, and the review says why the last round missed it.
>
> **Authors check before asking.** Before setting `[r]`, run the task's oracle partner's tests along with the unit tests and type check, once the partner is `[x]`, or on its branch if it is under review. Record the result in the status clause. Don't hand over a task whose own oracle fails.

In step 5, *Findings (`[f]`) on your own task*, "Answer each finding" becomes "Answer each blocking finding".

In step 2, "any file in `reviews/` about the task you take" becomes:

> the latest review of your task and the response to it, and an older review only where those refer back to it. A response carries forward, by number, any earlier finding still disputed or deferred, so later rounds don't need the older files.

After *Findings (`[f]`) on your own task*, a new paragraph:

> **Split rather than bounce.** If round 2's blocking findings show the task is too large to settle in one more round, you may split it instead of answering it whole: narrow the task to the part you can finish, and queue the rest as new tasks whose `after` names it. Each piece keeps the task's round count, so a piece that reaches a third round still goes to the designer. Split only into pieces that can each be reviewed and merged on their own.

Not included: reading only the specification sections a task names. RUN.md asks a run to read in full any part of the specification it relies on, and that full reading is how most of M1's gaps were found. Whether to narrow it waits for M1.TU's usage figures, which will show whether specification reading is a large cost.

## Scope

These rules apply to task reviews: `build`, `oracle` and `amend` tasks, and gated pull requests reviewed as `review` tasks. They do not apply to milestone reviews, which keep the review cycle in `procedures/milestones.md`.

## What is not proposed

- No change to who may review or approve, the exact-commit approval, the gate, `needs` counts, leases, areas, or the third-round escalation to the designer.
- No fix-after-approval path: a non-blocking note never changes an approved commit.
- No limit on catching real defects. A later round may still raise a new blocking finding; it only has to say why the earlier round missed it.
- No way round the third-round escalation: split pieces keep their round count.

## Risks for the reviewer to weigh

- *Non-blocking may hide real problems.* A reviewer could mark a real defect non-blocking. The rule's fallback is "when unsure, blocking"; notes stay visible to the milestone review.
- *Change-only re-review may miss a regression outside the diff.* The full tests still run, and the review widens where the diff reaches beyond the findings.
- *Reading less history can drop an earlier decision.* The response must carry forward any finding still disputed or deferred.
- *Splitting adds tasks and lines,* and could scatter one problem across pieces. It is optional, and limited to pieces that can each be reviewed and merged on their own.

## Adoption

This proposal edits text that M1.RS is consolidating now, so it is reviewed as a proposal and applied after M1.RS merges, on top of the consolidated text. The designer decides whether to adopt it during M1. Review: by a model other than Claude (Sol or Gemini). The reviewer decides how to check it.
