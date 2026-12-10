# Convergence rules for M2

10 December 2026 · Claude (claude.ai session at the designer's request, not one of the build runners) · agents: none · status: **proposal for the designer**. Meant for `M2-RUN.md`, which M2-PROCESS.md's *Transition*, step 2, has a Claude session write. It is reviewed like any process change.

## Why

**M1's process checks every piece of work closely and never checks whether a line of work is converging.** The M1.24o chain shows the gap ([*Atra Zero Build — The Invariant Gate Chain*](https://github.com/alexjmarshall/atra-rpg/blob/main/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20The%20Invariant%20Gate%20Chain.md), in `atra-rpg`):

- M1.24oh has been split 36 times since 7 December.
- Every slice passed review, the last 31 at round 0.
- The remainder grew, and a review note, once written, bound every later slice.
- No rule asked whether the scope was right, and no runner could restate it.

**M2's review rules make this more likely, not less.** *"If blocking findings remain after round 2, the task is split"* (M2-PROCESS.md, section 8). Splitting is right when a task is too big. It is wrong when a task's scope is wrong, and nothing now tells the two apart.

**Reviewing the ledger needs its own mandate, not only another model.** Claude runners reviewed every slice of the chain, and none of them raised convergence: each brief asked them to judge the slice, not the chain. A reviewer from another model helps against blind spots the models share. But the question it is asked matters more than which model asks it.

## The rules

**1. A split is counted, and its remainder is countable.** A split records `split-of #<n>` and its depth (`split 3`). The remainder is a numbered list of the obligations still owed, each with its source: a specification section, a ruling or a finding's id. The split states how many there were before it and how many are left.

**2. A third split is a decision, not a sizing problem.** **Trigger:** the third split in one line of work, or any split after which the remainder is no shorter. The lead then posts a convergence note to the next digest. It is one screen, with the recommended answer first, and it says:

- what is done;
- what remains;
- whether the remainder shrank;
- whether any of it belongs to another task or milestone by the specification's own allocation;
- what the designer should decide.

One more slice may proceed while the note waits. At the fifth split without a ruling, the line parks *(both numbers judgment)*.

**3. Review notes don't bind unless the reviewer says so, with a reason.** A reviewer puts each point in one of three classes:

- *blocking*, as now;
- *obligation*: it joins the remainder, and must cite the section or ruling that requires it;
- *note*: kept in the review and not carried forward.

A point the reviewer doesn't class is a note.

**4. Every task carries a current statement.** The issue opens with a statement of at most a page: the obligations still live, numbered as in rule 1. History stays below it and in git, never edited. Each split rewrites the current statement. **Moving or dropping an obligation** needs a reason citing the specification, and the reviewer checks it. Anything that narrows what a guarantee's tests cover goes to the designer.

**5. A ledger review at each milestone, and when rule 2 fires.** Before the milestone's formal review, at the designer's pre-review stop, a reviewer reads the ledger, not the code. It must have done none of the milestone's work, and should be a model other than the lead's where budget allows. The order is:

- Gemini when it has quota;
- otherwise Sol, in place of a day's spot checks;
- otherwise a Claude session that contributed nothing to the milestone.

The ledger is:

- open issues and their current statements;
- splits;
- rulings and amendments;
- the frozen interfaces' records (rule 6).

The brief starts the reviewer with five questions, labelled as a start, not a scope (`atra-rpg` AGENTS.md section 5):

- Which lines of work aren't converging?
- Which obligations sit somewhere the specification doesn't put them?
- Which agent-made decisions now rest on workarounds, or have a revisit trigger that has fired?
- What can be cut?
- What should the designer decide?

The report goes to the digest. Its findings are proposals, not gate inputs. The designer may also call a ledger review at any time.

**6. Frozen interfaces carry revisit triggers.** M2's interfaces task records three things for each interface:

- whether it is *settled* or *provisional*;
- what it rests on;
- what would reopen it, stated so that it can be observed. For example: a second adapter wrapped around it; a stream needing a field it lacks; two amendments touching it.

A fired trigger lets any lead open an `amend` issue and put it in the digest. The bar for changing the interface stays as M2-PROCESS.md section 2 sets it. The trigger only makes the question legitimate.

**7. Convergence is measured.** M2-PROCESS.md section 10's weekly measures gain three: splits per line of work, remainder length over time, and notes carried per task.

## Costs and risks

- **The digest.** Each convergence note is a digest item, within section 9's eight. Rule 2 fires only on lines of work already in trouble.
- **Losing an obligation in a rewrite.** Rule 4's mitigations: a cited reason for each move, a reviewer who checks it, and the designer for anything that narrows a guarantee's tests. The full history stays in git.
- **A note left unclassed that should have bound.** The reviewer can still make it an obligation, and the ledger review is a second chance to catch it.
- **Review budget.** One ledger review per milestone costs less than one more slice of a chain that isn't converging.
- **More process text.** Rules 3 and 4 replace the carry-everything sentences that each brief now repeats.

## Changes to adopted texts

- **`M2-RUN.md`:**
  - the issue lifecycle (rules 1, 2 and 4);
  - review rules (rule 3);
  - the digest (rule 2);
  - a new section for the ledger review (rule 5).
- **M2-PROCESS.md:** section 2 (rule 6) and section 10 (rule 7), by the usual pull request.
- **M1:** nothing changes, unless the designer applies rule 2 to the M1.24o chain now. That is the [companion note](https://github.com/alexjmarshall/atra-rpg/blob/main/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20The%20Invariant%20Gate%20Chain.md)'s question.

## Decisions

1. **Adopt rules 1 to 7, or which of them?** Recommended: all. Rules 2 and 5 do the most.
2. **The thresholds:** recommended, three splits to trigger and five to park.
3. **The ledger reviewer's order:** recommended, Gemini, then Sol, then a non-contributing Claude session.
4. **Make the milestone ledger review part of the pre-review stop?** Recommended: yes, so that it lands before the formal review rather than competing with it.
