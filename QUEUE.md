# The queue

How to read and change it: [RUN.md](RUN.md), steps 3 to 6. **Current milestone: M1** (PLAN.md on `main`). Milestone branch: `m1-book`.

**States:** `[ ]` to build · `[r]` awaiting review · `[f]` findings to answer · `[a]` approved, awaiting authorised merge (ordinary tasks: any merge-capable runner) · `[x]` merged into the milestone branch · `[w]` waiting on the designer · `[-]` parked for a later milestone, never open until that milestone is planned.
**Fields,** in order: state, id, kind, preference, `after` (tasks that must be `[x]` first), `area` (no two live tasks share one), `by` and `lease` (the claim), `sha` and `round` (once reviewed), then what it is. A task is claimed while `by` names a model and its `lease` hasn't run out; there is no claimed state. Change the fields and replace the status clause; keep the live markers and the brief link (RUN.md, *A task's line*); keep each task on one line, aiming for under 1,500 characters.

**Kinds:** `build` is engine code and its unit tests; `oracle` is test material independent of the engine (vectors, reference implementations, crash and conformance tests), written preferably by a model that isn't building the code it tests; `review` is a milestone review; `consolidate` gathers a review round's findings ([procedures/milestones.md](procedures/milestones.md), *The review cycle*); `amend` changes an adopted text a ruling asks to change (RUN.md, *Rulings and amendments*); `process` proposes a change to RUN.md for after the milestone; `close` closes a milestone, changes no code, and goes to `[x]` when done; the milestone closure task first waits at `[w]` for the designer under [Before the first review](procedures/milestones.md#milestones). Engine tasks name their oracle partner; an engine task's code must pass its partner's tests once both are `[x]`.

## M1, the book and its writer

Merged tasks: [QUEUE-M1.md](QUEUE-M1.md).


**What M1 leaves to later milestones** (planned by Claude, 4 December 2026). M2 has the narrator's calls and posts, the placing of speech, and each reader's streams, releases and recovery seed (Part 8, section 10), as PLAN.md gives them to it. M3 has `next`, the fight's steps, and what the preparer submits. M1 builds the writer, ledger and opening that these plug into, and tests them with made-up operations that no shipped code includes.

- [ ] M1.F2.1 · oracle · prefer sol · after M1.C2, M1.F1.5 · area oracle-matrix · by sol · lease 2026-12-13T05:16Z · sha — · round 0 · **Round-two correction: bind the shared held-state checks at settled restarts and refusals.** [Brief](reviews/tasks/M1.F2.1.md) and [consolidation](reviews/milestones/M1-round2.md).
- [ ] M1.R3a · review · reviewer sol (recheck gate attribution at the pinned head) · after M1.F2.1 · area milestone · by — · lease — · rev — · round 3 · **Round 3, independent review of milestone M1.** Pin only after the correction merges and exact integrated CI passes. Check the correction and its consequences against [the round-two consolidation](reviews/milestones/M1-round2.md) and [S211](https://github.com/alexjmarshall/atra-rpg/blob/main/research/briefs/Brief%20S211%20-%20Atra%20Zero%20M1%2C%20the%20Book%20and%20its%20Writer%2C%20Milestone%20Review.md).
- [ ] M1.C3 · consolidate · any model · after M1.R3a · area milestone-c · by — · lease — · rev — · round 3 · **Consolidate round 3** into `reviews/milestones/M1-round3.md`. Follow [milestone procedure](procedures/milestones.md#milestones), including the designer stop if round three has findings.



## M0, the foundation

M0's merged tasks are archived in full in [QUEUE-M0.md](QUEUE-M0.md) (4 December 2026, designer's instruction). Lines kept here are still open or are named in an open task's `after`.

## Parked for later milestones

- [-] M1.24G3a · oracle · prefer sol · after M1.24G2 · area oracle-gate-desk · by — · lease — · sha — · round 0 · **Superseded, not completed,** by the designer's [done-line ruling](reviews/M1-done-line-designer-ruling.md) of 11 December 2026; its obligations are retired from M1 or carried as `due M2` (ruling, sections 2 and 3) · **Desk, request, outbox and correction rows.** [Brief](reviews/tasks/M1.24G3a.md).
- [-] M1.24G3b · oracle · prefer sol · after M1.24G2 · area oracle-gate-records · by — · lease — · sha — · round 0 · **Superseded, not completed,** by the designer's [done-line ruling](reviews/M1-done-line-designer-ruling.md) of 11 December 2026; its obligations are retired from M1 or carried as `due M2` (ruling, sections 2 and 3) · **Committed record, audience and projection rows.** [Brief](reviews/tasks/M1.24G3b.md).
- [-] M1.24G4a · oracle · prefer sol · after M1.24G2, M1.AN13 · area oracle-gate-opening · by — · lease — · sha — · round 0 · **Superseded, not completed,** by the designer's [done-line ruling](reviews/M1-done-line-designer-ruling.md) of 11 December 2026; its obligations are retired from M1 or carried as `due M2` (ruling, sections 2 and 3) · **Openings, damage, releases and recovery rows.** [Brief](reviews/tasks/M1.24G4a.md).
- [-] M1.24G4b · oracle · prefer sol · after M1.24G2 · area oracle-gate-occasions · by — · lease — · sha — · round 0 · **Superseded, not completed,** by the designer's [done-line ruling](reviews/M1-done-line-designer-ruling.md) of 11 December 2026; its obligations are retired from M1 or carried as `due M2` (ruling, sections 2 and 3) · **Occasions, waits and writer-order rows.** [Brief](reviews/tasks/M1.24G4b.md).
- [-] M1.24G5 · oracle · prefer sol · after M1.24G2 · area oracle-gate-restore · by — · lease — · sha — · round 0 · **Superseded, not completed,** by the designer's [done-line ruling](reviews/M1-done-line-designer-ruling.md) of 11 December 2026; its obligations are retired from M1 or carried as `due M2` (ruling, sections 2 and 3) · **Restore, copy, session and Node rows.** [Brief](reviews/tasks/M1.24G5.md).
- [-] M1.24R · oracle · prefer sol · after M1.24G2 · area oracle-refusal · by — · lease — · sha — · round 0 · **Superseded, not completed,** by the designer's [done-line ruling](reviews/M1-done-line-designer-ruling.md) of 11 December 2026; its obligations are retired from M1 or carried as `due M2` (ruling, sections 2 and 3) · **Refusal conformance for M1's refusals.** [Brief](reviews/tasks/M1.24R.md).
- [-] M1.24G6 · oracle · prefer sol · after M1.24G3a, M1.24G3b, M1.24G4a, M1.24G4b, M1.24G5, M1.24R · area oracle-invariant-gate · by — · lease — · sha — · round 0 · **Superseded, not completed,** by the designer's [done-line ruling](reviews/M1-done-line-designer-ruling.md) of 11 December 2026; its obligations are retired from M1 or carried as `due M2` (ruling, sections 2 and 3) · **Gate closure: set equality, all fourteen, no residual.** [Brief](reviews/tasks/M1.24G6.md).

- [-] M1.TU · review · prefer sol · after — · area dispatcher-usage · needs 1 · by — · lease — · sha 4ac15ee · round 1 · Not by Claude; · reviewed sol · **Parked until after M1 merges** on the designer's instruction, 5 December 2026; resume at [f], round 1, with five blocking findings ([review](reviews/M1.TU-r0-sol.md)); Claude to correct [PR #66](https://github.com/alexjmarshall/atra-zero/pull/66), exact reviewed `4ac15eec69f9ccd60addb04767053ce556203cea`; [brief](reviews/tasks/M1.TU.md). Claude takeover on designer instruction; Sol WIP unused. Designer merges after independent approval and gate · **Record token usage per dispatched run.**

- [-] M0.7c · build · prefer claude · after M0.7b · area core-inference · by — · lease — · sha — · round 0 · **Brief:** [reviews/tasks/M0.7c.md](reviews/tasks/M0.7c.md), read before any work on this task (instructions, status history and provenance) · links: [2#issuecomment-7382972344](https://github.com/alexjmarshall/atra-zero/issues/2#issuecomment-7382972344) · **The inference port**
