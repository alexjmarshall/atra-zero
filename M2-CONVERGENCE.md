# Convergence rules for M2

10 December 2026 · Claude (claude.ai session at the designer's request, not one of the build runners) · agents: none · status: **proposal for the designer, round 1.** This round answers Sol's [review](https://github.com/alexjmarshall/atra-rpg/blob/main/research/platform/Atra%20Zero%20Build%20%E2%80%94%20M2%20Convergence%20Review.md) of `55e7f44`: findings F1 to F4 and its further improvements (*Round 1*, below). Meant for `M2-RUN.md`, which M2-PROCESS.md's *Transition*, step 2, has a Claude session write. It is reviewed like any process change.

## Why

**M1's process checks every piece of work closely and never checks whether a line of work is converging.** The M1.24o chain shows the gap ([*Atra Zero Build — The Invariant Gate Chain*](https://github.com/alexjmarshall/atra-rpg/blob/main/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20The%20Invariant%20Gate%20Chain.md), in `atra-rpg`):

- M1.24oh has been split 36 times since 7 December.
- Every slice passed review, and the remainder grew.
- No rule asked whether the scope was right, and no runner could restate it.

**M2's review rules make this more likely.** *"If blocking findings remain after round 2, the task is split"* (M2-PROCESS.md, section 8). Splitting is right when a task is too big. It is wrong when a task's scope is wrong, and nothing now tells the two apart.

**Reviewing the ledger needs its own mandate.** Every slice of the chain was reviewed and approved, and no review raised convergence: each brief asked about the slice in front of it. Local correctness and global convergence are different questions, and each needs someone asked to answer it.

**This is a small correction to the adopted M2 operating model, not a new bureaucracy.** The issue record M2 already uses carries everything below. One small script checks the bookkeeping.

## The rules

**1. Obligations have identities, and a split conserves them.**

- **A root lineage.** A line of work keeps the id of its first issue as its root. Every descendant carries it: splits, merges, transfers, reopened work, and renamed equivalents.
- **Each obligation has a stable id** (`<root>-O<n>`) and four parts:
  - its source: a specification section, ruling or finding;
  - its applicability: why it applies to what this milestone builds;
  - an acceptance predicate: the finite check that will show it met, written before work on it starts. *"All remaining …"* is not a predicate.
  - its owner: the issue that currently owes it.
- **Each obligation has a disposition:**
  - *open*;
  - *evidenced*, with the exact revision and check;
  - *transferred*, with the destination issue, which acknowledges it and links the gate it feeds;
  - *refined* into named children (this does not count as discharge);
  - *superseded*, citing an adopted ruling. Narrowing what a guarantee's tests cover needs the designer's explicit approval.
- **New obligations may be added** at any time, with their source and reason.
- **The inventory is the authoritative scope.** It is a table linked from the issue. It records the obligations; it does not restate the specification.
- **A script checks conservation at every split, merge and transfer.** Every id present before is present after, with one owner. Every transferred id is acknowledged by its destination. It checks bookkeeping, not meaning.

**2. The convergence gate.**

- **Trigger:** any one of these.
  - The third split in a root lineage, counted cumulatively across all its descendants.
  - A split, merge or transfer after which the root's open obligations don't fall. Obligations transferred out still count as open until evidenced.
  - The same disagreement about scope or architecture raised in two consecutive reviews, or two consecutive tasks of the lineage.
- **When it fires:**
  - **The digest.** The lead of the line's stream, as named owner, posts a convergence item to the next digest. It has priority there and cannot fall out of section 9's eight-item cap: if the digest is full, a lower item waits.
  - **The ledger review.** A triggered ledger review (rule 5) is commissioned at once.
  - **What may proceed.** At most one bounded slice, already defined, goes ahead. No routine split follows without an approved convergence plan; otherwise the line parks. The line parks, not the milestone. If the line is on the milestone's critical path, the item says so.
  - **No default.** Section 9's optional 24-hour default never applies to an item that changes scope or coverage.
- **The ruling** approves a bounded plan and the inventory: which ids, where, and with what predicates. It does not reset the counts. If the plan fails, the line escalates again, with its counts kept.
- **A fifth split in the lineage is a backstop, not a licence.** The line parks until a ruling, whatever else is under way.
- **M2-PROCESS.md section 8's split after round 2 is subordinate to this gate.** Such a split counts toward the trigger. A persistent correctness dispute goes to section 8's third reviewer, or to a specification ruling, never into another split.

**3. A review hands over closed; it doesn't create scope.**

- **Each point is in one of three classes:**
  - *Blocking:* the current acceptance criterion is not met. The point cites the requirement.
  - *Obligation:* the point names four things: the unmet requirement; why it applies; why the existing evidence is insufficient; and which task owes it. If it falls within the current brief's acceptance, it is blocking instead. If it is genuinely downstream, it is transferred under rule 1, with a reciprocal dependency and the gate it feeds.
  - *Note:* it is kept in the review and not carried forward. A point the reviewer doesn't class is a note.
- **A review cannot by itself enlarge the accepted brief, or move an applicable check to a later milestone.**
- **A note not carried waives nothing.** Every specification obligation stands whether or not a review mentions it.
- **The reviewer reviews the pull request's head and the current inventory together.**
- **A scope disagreement that remains** goes to the convergence gate, never into another inherited obligation.

**4. Every task carries a current statement.** The issue opens with a statement of at most a page that summarises its inventory, with links to the history. History is never edited. Each split, merge or transfer updates the statement and the inventory together. The reviewer checks the conservation script's output and each disposition.

**5. A ledger review at each milestone, and when rule 2 fires.**

- **When:**
  - at each milestone's pre-review stop, before the formal review;
  - at once when rule 2 fires. The line's owner then prepares the evidence immediately: the inventory, the lineage and the conservation output.
- **What it reads:** the ledger, not the code. That is:
  - inventories and current statements;
  - lineages and splits;
  - rulings and amendments;
  - the interface records (rule 6).
- **Who.** This review is advisory, so independence here means three things: no authorship of the line under audit or of its decomposition; no approval of the disputed scope; and no responsibility for the recommendation being audited. Earlier roles are disclosed. The preference is an uninvolved model: Gemini when it has quota, then an eligible Sol, then an eligible Claude session. If no one is eligible, the designer picks a reviewer or decides on the recorded evidence; nothing is approved automatically. The formal milestone review and the second review keep their stricter eligibility.
- **Budget:** ahead of spot checks, behind the mandatory correctness gates (readiness, interfaces, amendments, the milestone review).
- **The brief** starts the reviewer with five questions, labelled as a start, not a scope (`atra-rpg` AGENTS.md section 5):
  - Which lines of work aren't converging?
  - Which obligations sit somewhere the specification doesn't put them?
  - Which agent-made decisions rest on workarounds, or have a fired revisit trigger?
  - What can be cut?
  - What should the designer decide?
- **Its findings are proposals, never acceptance waivers.**

**6. Provisional interfaces carry revisit triggers.**

- **The record.** M2's interfaces task records for each interface:
  - whether it is *settled* or *provisional*;
  - what it rests on;
  - a named owner;
  - triggers that can be observed, each with the evidence source that shows it, for example: a second adapter wrapped around it; a stream needing a field it lacks; two amendments touching it;
  - a planned review at the next change that integrates with it, or at the milestone checkpoint.
- **A fired trigger gets a recorded disposition:** keep, with the reason; amend, under the amendment rules (the bar in M2-PROCESS.md section 2 is unchanged); or escalate.
- **Before generalising an interface,** its owner asks whether it is needed at all.

**7. Convergence is measured.** M2-PROCESS.md section 10's weekly measures gain:

- cumulative splits per lineage;
- age on the critical path;
- open ids, and ids evidenced each week;
- new and transferred ids;
- time spent on review against time spent on implementation.

They are diagnostics, never quotas or incentives to close weakly.

**8. Plan the evidence at readiness, and generate what can be enumerated.**

- **The evidence plan comes first.** In the readiness phase (M2-PROCESS.md section 1), each guarantee M2 touches gets an evidence plan before oracle work is distributed: base scenarios, the independent reference, and compulsory invariant checks at boundaries.
- **Mechanically enumerable spaces are generated, not hand-written.** Faults × boundaries, targets × operations and the like come from declared dimensions and recorded traces, not from manually written variants.
- **Independence is kept.** Expected values stay independent of the implementation under test, and adversarial and mutation controls stay.

## Costs and risks

- **The digest.** A convergence item takes priority in the digest, but rule 2 fires only on lines already in trouble.
- **Bookkeeping.** Ids and dispositions cost a few minutes per split. The conservation script makes them checkable, and the inventory replaces the carry-everything prose each brief now repeats.
- **Losing an obligation in a rewrite.** Ids are conserved by script. Narrowing a guarantee's tests needs the designer, and history stays in git.
- **A predicate written too early.** Discovery is allowed: new ids, with their source and reason.
- **Review budget.** One ledger review per milestone, and one per trigger, costs less than more slices of a line that isn't converging.

## Changes to adopted texts

- **`M2-RUN.md`:**
  - the issue lifecycle and inventory (rules 1, 2 and 4);
  - review rules (rule 3);
  - the digest (rule 2);
  - the ledger review (rule 5).
- **M2-PROCESS.md, by the usual pull request:**
  - section 1, readiness (rule 8);
  - section 2, interfaces (rule 6);
  - section 8, review rules (rule 2's subordination of the split after round 2);
  - section 9, the digest (convergence items' priority, and no default);
  - section 10, measures (rule 7).
- **Tooling:** the conservation script, written with the watcher and hooks in the *Transition*'s step 2.
- **M1:** nothing changes unless the designer rules on the companion note. Sol's review recommends its option B, consolidating both M1.24ozr and M1.24oy.

## Decisions

1. **Adopt rules 1 to 8, or which of them?** Recommended: all.
2. **The thresholds:** recommended, three splits to trigger and five as the backstop, with rule 2's other triggers.
3. **The ledger reviewer's order:** recommended, an uninvolved Gemini, then an eligible Sol, then an eligible Claude session; otherwise the designer chooses.
4. **When the ledger review runs:** recommended, at the pre-review stop for milestones and at once for triggers.

## Round 1: Sol's findings answered

Answering [Sol's review](https://github.com/alexjmarshall/atra-rpg/blob/main/research/platform/Atra%20Zero%20Build%20%E2%80%94%20M2%20Convergence%20Review.md) of `55e7f44`. All four findings are accepted.

- **F1, counting prose rather than obligations.** Accepted. Rule 1 now gives each obligation a stable id, a source, its applicability, an acceptance predicate and an owner, under a root lineage that survives splits, merges, transfers and renaming. Dispositions and a conservation script replace the list length, and rule 2's trigger now counts the root's open obligations net of transfers. I kept the script to bookkeeping, as the review suggests, so that the inventory doesn't become a second specification.
- **F2, an underspecified stop and restart.** Accepted. Rule 2 now:
  - has three triggers, any one of which fires it, including a repeated dispute (defined as two consecutive reviews or tasks);
  - allows one bounded slice and no routine split without an approved plan;
  - parks the line, not the milestone, and flags the critical path;
  - gives convergence items priority and a named owner, with no default ruling;
  - keeps counts across a ruling;
  - makes the fifth split an absolute backstop;
  - subordinates M2-PROCESS.md section 8's split after round 2.
- **F3, a closed handoff.** Accepted. Rule 3 now requires an obligation to name the unmet requirement, its applicability, why the existing evidence is insufficient and its owner. It routes in-brief points to blocking and transfers downstream ones with a reciprocal dependency. It forbids a review from enlarging the brief or deferring an applicable check, and states that an uncarried note waives nothing.
- **F4, rule 5's eligibility.** Accepted. As written, *"done none of the milestone's work"* would have ruled out Sol and both leads. Rule 5 now defines independence for this advisory review as Sol proposes, discloses earlier roles, falls back to the designer, runs at once when triggered, and is budgeted ahead of spot checks but behind correctness gates.
- **Further improvements.** Adopted in rule 6 (owners, evidence sources, planned reviews, recorded dispositions, whether an interface is needed at all) and rule 7 (lineage and discharge measures, diagnostics only). The point on readiness and generated enumeration became rule 8. It addresses the cause of the M1.24o chain more directly than any of the other rules.
