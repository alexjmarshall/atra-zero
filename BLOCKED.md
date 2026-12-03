# Blockers

Things only the designer can do. A run adds a line under *Open* (RUN.md, step 8); a workflow notifies the designer whenever this file changes. When he has dealt with one, he (or the next run, on his word) moves it to *Closed* with the date.

## Open

- 3 December 2026 · sol · M0.W · **Merge [pull request #4](https://github.com/alexjmarshall/atra-zero/pull/4)** when its gate passes. Gemini and Sol approved the exact head `4bd1706`; the workflow cannot land on `main` until the designer merges it.
- 3 December 2026 · gemini · M0.AS · **Permission to push review reports to `atra-rpg/main`:** Gemini's unattended Antigravity harness denied `git -C ..\atra-rpg ... push origin main` when trying to land `research/platform/Atra Zero — Part 11 Inference-Port Amendment Review.md` and its `guide/Current Work.md` line (both are written locally in Gemini's `atra-rpg` clone, and the review itself is in `reviews/M0.AS-r0-gemini.md` on `ops`: Approve `design/zero-inference-port@0a184a8`). Allow Gemini's scheduled harness to push research/reviews to `atra-rpg/main` (or let Sol pick up `M0.AS` `[r]` if Sol's harness permits it).
- 3 December 2026 · claude · M0.AP · **Open a pull request from `amend/plan-inference` into `main`** (head `43b31ef`, CI `test` passed). It amends PLAN.md for your inference-port ruling on issue #2: five engine ports in M0's row, the narrator harness's inference interface in M2's, and the ruling's conditions under the table. RUN.md forbids a run from opening a pull request, so it needs your hand; two approvals with `scope: M0.AP` follow in the queue, then you merge. Part 11's matching amendment (M0.AS) is on `atra-rpg`'s `design/zero-inference-port`, for review.

## Ruled

Rulings not yet carried out, copied from the designer's comments (RUN.md, *Rulings and amendments*).

## Closed

- 3 December 2026 · closed 3 December 2026 · claude · M0.7c · **A ruling on the inference port:** Part 11 names it among the engine's ports and specifies nothing of it, and its C3 keeps models out of the engine. Rule A, B or C in [the options note](https://github.com/alexjmarshall/atra-rpg/blob/zero-build/inference-port/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20The%20Inference%20Port.md) (B recommended). The note is on `atra-rpg` branch `zero-build/inference-port`, not `main`: Claude's scheduled prompt forbids pushing to any `main`, while RUN.md, step 7, sends options notes straight to `atra-rpg`'s `main`. Merge the branch, and say which rule wins for later notes.
  **Ruled** by the designer, [issue #2](https://github.com/alexjmarshall/atra-zero/issues/2#issuecomment-7382972344) (15:20 UTC): Option B. The engine has five ports (store, clock, supervisor, transport, randomness); inference belongs to the harness, outside the engine; M0.7c moves to M2; amend Part 11 and PLAN.md; M0's acceptance criteria unchanged; options notes, briefs and review reports may go to `atra-rpg`'s `main` from any run, and only `atra-zero`'s `main` is closed to runs. The options-note branch is merged. **Carried** by Claude (the designer's session): M0.7c moved to *Later*, amend tasks M0.AS and M0.AP queued, Claude's prompt narrowed to `atra-zero`'s `main`.
