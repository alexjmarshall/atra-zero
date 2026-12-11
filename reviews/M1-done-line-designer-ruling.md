# Designer ruling — M1's done line

11 December 2026, about 07:30 UTC · the designer's direct instruction in a claude.ai session with Claude (not a build runner). Agents: none; work inline.

## What was put to him

Claude audited M1's progress from `ops` and `m1-book`. In short:

- The engine was essentially complete on 8 December. Since then, `src/` has changed only for specification amendments and cleanup (M1.AN12b, M1.AN13b, M1.CU1). A scan of the run logs since 9 December found no engine defect raised by the gate work.
- From 9 to 11 December almost all runner time went to the M1.24 lineage: about 1,160 logged minutes of gate work, against 69 of build. That lineage began as one oracle task and became 42 merged slices, then the M1.24CI inventory, then G1 to G6 and R, then further splits.
- What remained was 195 new physical histories, each to be observed through a common gate that was still being built. After that came G6, the crash matrix, the broken engines, the manifest, closure and review. Claude estimated two to three weeks.
- The cause is the acceptance bar, not the split rule. It had become a proof obligation over the test suite itself: a frozen census, binding tables, execution accounting, and a control for every checker. Each review can always find that apparatus incomplete. Some of it also binds behaviour that the play-first cuts withdraw (Roadmap, *M1–M2 checkpoint*, item (a): A30's lifecycle and M1's quotation refusal).

Claude recommended redrawing M1's done line. Keep what rules out silent corruption and a forked history: the invariants checked on every book, and the crash matrix. Drop the apparatus that only proves the paperwork. Defer the new case-member histories to M2.

## His answer, word for word

> do it

## The ruling

**1. M1 is done when all of the following hold:**

- **(a) The invariant hook.** All fourteen invariant checkers run on every book that a test writes through the shared harness or drivers, at the end of each test and after each restart within it. The checkers are the gate's ten, plus `checkOpening`/`checkOpeningPrefix`, `checkDependencies`, `checkRefusal` on the held state, and `checkRejectedIngress`. A test that writes a book outside the harness is listed with a one-line reason; it is not rewritten. `npm run check` passes with the hook on.
- **(b) The crash matrix over M1's commit kinds** (M1.25o). It covers every boundary Part 8 names for M1's commits, faulted on clean scenarios that already exist as actual executions. Each faulted run is judged by the reference, by G9's relations, by the hook's invariants, and by the case's own what-must-hold where the scenario is a case member.
- **(c) The broken engines** (M1.26o) that M1 can show.
- **(d) The coverage manifest** (M1.30c), recorded honestly:
  - A mechanism row passes when its mechanism tests run under the hook.
  - A case member passes only when an existing actual execution of its clean scenario runs under the hook and the matrix faults it.
  - Every other case member is `due M2`, with the reason "deferred by the done-line ruling of 11 December 2026".
- **(e) M1.Z's closure,** then the designer's mandatory pre-review stop, then a milestone review.

**2. Retired from M1:**

- the frozen census as an acceptance artefact (M1.24o-O1);
- the binding and execution-accounting obligations (O2 as census binding, O12, and O4 beyond what the hook observes);
- per-checker broken controls beyond the checkers' existing unit tests and one smoke check that the hook fires (O6);
- per-commit-shape intrinsic contracts beyond what the hook's checkers already assert (O5);
- the finite restore and session checklist beyond existing tests (O8, O9);
- the bespoke ingress and delivery bindings (O10, O11);
- per-member acceptance beyond (1)(d) (O13);
- the refusal-conformance table (O14).

These are not discharged. Each one the manifest needs is carried as `due M2`, and the census, its tables and all merged tests stay in the repository as reference and regressions. No merged test is removed.

**3. Deferred to M2:**

- **The new case-member histories.** They are written in M2, after the readiness phase settles the play-first cuts. A history whose obligation a cut retires is never written; a test is retired only with the obligation it served.
- **Refusal conformance (O14).** This moves to M2, where Part 2's return contract carries refusals to the narrator.

**4. The queue:**

- M1.24G2 is rescoped to (1)(a) and keeps its claim, branch and work in progress. Whatever in the WIP serves the hook or the matrix's driver is reused; the rest is left on the branch.
- M1.24G3a, M1.24G3b, M1.24G4a, M1.24G4b, M1.24G5, M1.24R and M1.24G6 are parked at `[-]` as superseded by this ruling, not completed.
- M1.25o, M1.26o, M1.30c and M1.Z wait on M1.24G2 in their place.

**5. Process during M1's tail:**

- The [convergence ruling](M1-convergence-designer-ruling.md) stays in force: no splitting, checkpoint and resume, the circuit breaker, proportionate review, and its log lines. Where it binds the work to the inventory, the frozen census or G2's sufficiency assessment, this ruling replaces it.
- A blocking finding must cite (1), or an adopted guarantee the change breaks. Anything else is a non-blocking note.
- **The designer's own action:** run M1's tail with Sol and `claude-a` only, pausing `claude-b`, `claude-c` and Gemini in the dispatcher until M1 merges. Each task is still reviewed by a model or runner that did not write it.

**6. PLAN.md.** A pull request to `main` amends M1's *Done when* and *Mechanisms and cases* for M1 only. The designer merges it. M2 to M5 are unchanged: the crash matrix in full and the Phase 3 gate are as before.

## Unchanged

Every adopted guarantee and the specification; every merged test; the independence of review; exact-revision CI; the designer's pre-review stop and merge; and the physical power-loss suite at M5.
