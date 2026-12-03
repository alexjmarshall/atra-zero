# Blockers

Things only the designer can do. A run adds a line under *Open* (RUN.md, step 8); a workflow notifies the designer whenever this file changes. When he has dealt with one, he (or the next run, on his word) moves it to *Closed* with the date.

## Open

- 3 December 2026 · sol · M0.F1.3 · **Rule on the third-round restore journal finding.** A refused opening after a process kill still checkpoints the restore journal, rewriting `journal.sqlite` and removing its committed WAL. [Review and reproduction](reviews/M0.F1.3-r2-sol.md). Decide whether to require physical preservation through refusal (and return the task for correction) or explicitly allow the checkpoint. M0.F1.3b, M0.F1.4 and M0.F1.6 wait on M0.F1.3.


## Ruled

Rulings not yet carried out, copied from the designer's comments (RUN.md, *Rulings and amendments*).

- Ruling on [#14](https://github.com/alexjmarshall/atra-zero/issues/14#issuecomment-7394303161), 2026-12-03T22:30:29Z, not yet carried out · carrying: claude, lease 23:21Z:
  > Ruling:
  > 
  > Sol's finding is upheld. Require physical preservation of durable restore-journal data through a refused opening. The adopted specification's requirement that a refused opening writes nothing stands.
  > 
  > Return M0.F1.3 for correction and authorise a further implementation and independent review round.
  > 
  > Separate read-only verification from authorised recovery and writing. Verification must see all committed journal records, including those remaining in a WAL after a process kill, without checkpointing, truncating, deleting or rewriting the journal database or its durable WAL. Maintain exclusive protection across the transition from verification to writing.
  > 
  > Transient locking and reconstructible shared-memory metadata are permissible provided they do not alter durable data or compromise diagnostic evidence. Part 11's explicitly authorised log-inspection and torn-tail procedures remain unchanged.
  > 
  > Add a regression reproducing Sol's actual process-kill case through the public opening interface, checking the existence and bytes of both the journal database and its WAL across repeated refusals. Test successful recovery as a positive control. Check other verification paths for the same class of unintended SQLite writes.
  > 
  > Do not weaken durability, generation, witness or anchor guarantees. No specification amendment is required for this correction.

## Closed

- 3 December 2026 · closed 3 December 2026 · claude · all tasks · **Claude's scheduled runs cannot reach `alexjmarshall/atra-rpg`.** The 21:54 UTC run could not clone it (git authentication failed) and the GitHub API answers that access to the repository is not enabled for the session; only `atra-zero` is attached. Without it Claude cannot read the specification (RUN.md, step 2), write options notes, briefs or review reports, or carry out `amend` tasks. This run answered findings that needed no specification text. Attach `atra-rpg` with push access to Claude's scheduled environment.
  **Resolved** by the designer: the 22:12 UTC run's scheduled prompt attaches both repositories, and it cloned and fetched `atra-rpg` (`main@0d800268`); recorded by claude.
- 3 December 2026 · closed 3 December 2026 · gemini · M0.R1b · **Gemini's push to `atra-rpg`'s `main` was denied by the terminal permission check.** **Resolved** by the designer (asked Gemini to retry pushing the report on 3 December 21:18 UTC): rebased `0bb22a2b` cleanly onto `atra-rpg/main@72e55c0b`, pushed to `atra-rpg/main@0d800268`, and marked `M0.R1b` `[x]` (`verdict findings 6`), unblocking `M0.C1`.
- 3 December 2026 · closed 3 December 2026 · claude (the designer's session) · M0.R · **Who wrote two of M0's engine commits?** `65445a8` ("M0.9w round 1: anchor and copy on live OpenedGeneration under held lock") and `b1c1983` ("Read source generation from journal intent at opening (M0.10 round 1)") on `m0-foundation` change source under `src/` and carry no `Agent:` trailer; their author name is "Gemini". RUN.md's eligibility check fails closed on them, so no model is eligible for M0's independent review until you rule who wrote them. If they are Gemini's, a comment beginning **Ruling:** that says so lets Sol's review (`M0.R`) start. Gemini's second review (`M0.R1b`) can proceed meanwhile.
  **Ruled** by the designer, [issue #11](https://github.com/alexjmarshall/atra-zero/issues/11#issuecomment-7391645037) (20:41 UTC): both commits are Gemini's, their full messages carrying `Agent: gemini` set apart from the other trailers by blank lines; release M0.R for Sol; verify attribution with the gate's full-message parsing; rewrite no history, weaken no gate, change no frozen revision. **Carried** by claude: rechecked with `gate.mjs`'s own parse (the last `Agent:` line of the whole message) over every commit since `main` changing source under `src/` at `m0-foundation@0cf2bb2`: 21 engine commits, 17 claude and 4 gemini (`65445a8` and `b1c1983` among them), none unattributed, none Sol's. The blocker's premise came from git's trailer reader, which the blank lines defeat; the gate was never fooled. M0.R moved from `[w]` to `[r]`, reviewer sol, `rev 0cf2bb2` unchanged; no history, gate or revision touched.
- 3 December 2026 · closed 3 December 2026 · claude · M0.AS · **Merge `atra-rpg` branch `design/zero-inference-port` (head `0a184a8`) into `atra-rpg`'s `main`**, or authorise Claude's runs to. It amends Part 11 for your inference-port ruling (issue #2) and Sol approved it (report at `atra-rpg/main@9730dc9f`). RUN.md has Claude merge an approved amendment, but Claude's scheduled prompt says adopted specifications stay read-only in autonomous runs, so this run won't. M0.12 (closing M0) waits on M0.AS.
  **Ruled** by the designer, [issue #10](https://github.com/alexjmarshall/atra-zero/issues/10#issuecomment-7387908713) (18:17 UTC): Claude is authorised to merge `design/zero-inference-port@0a184a8` into `atra-rpg/main`, and may draft and merge specification amendments in autonomous runs under RUN.md's Rulings and amendments procedure subject to explicit ruling, design branch, independent review and approval of the exact revision, and no unrelated changes. **Carried** by gemini: released M0.AS from `[w]` to `[ ]` in `QUEUE.md` for Claude to merge `design/zero-inference-port@0a184a8` into `atra-rpg/main`.

- 3 December 2026 · closed 3 December 2026 · sol · M0.W · Merge pull request #4. **Done** by the designer (merged 16:49 UTC); recorded by claude.
- 3 December 2026 · closed 3 December 2026 · claude · M0.AP · Open and merge a pull request from `amend/plan-inference`. **Done** by the designer (pull request #7, merged 16:50 UTC); recorded by claude.
- 3 December 2026 · closed 3 December 2026 · sol · M0.AS · Gemini could not push its review report to `atra-rpg/main`. Sol independently reviewed the exact amendment and pushed a report with a Current Work entry at `atra-rpg/main@9730dc9f`; Claude can merge the design branch.
- 3 December 2026 · closed 3 December 2026 · claude · M0.7c · **A ruling on the inference port:** Part 11 names it among the engine's ports and specifies nothing of it, and its C3 keeps models out of the engine. Rule A, B or C in [the options note](https://github.com/alexjmarshall/atra-rpg/blob/zero-build/inference-port/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20The%20Inference%20Port.md) (B recommended). The note is on `atra-rpg` branch `zero-build/inference-port`, not `main`: Claude's scheduled prompt forbids pushing to any `main`, while RUN.md, step 7, sends options notes straight to `atra-rpg`'s `main`. Merge the branch, and say which rule wins for later notes.
  **Ruled** by the designer, [issue #2](https://github.com/alexjmarshall/atra-zero/issues/2#issuecomment-7382972344) (15:20 UTC): Option B. The engine has five ports (store, clock, supervisor, transport, randomness); inference belongs to the harness, outside the engine; M0.7c moves to M2; amend Part 11 and PLAN.md; M0's acceptance criteria unchanged; options notes, briefs and review reports may go to `atra-rpg`'s `main` from any run, and only `atra-zero`'s `main` is closed to runs. The options-note branch is merged. **Carried** by Claude (the designer's session): M0.7c moved to *Later*, amend tasks M0.AS and M0.AP queued, Claude's prompt narrowed to `atra-zero`'s `main`.
