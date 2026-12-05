# Blockers

Things only the designer can do. A run adds a line under *Open* (RUN.md, step 8); a workflow notifies the designer whenever this file changes. When he has dealt with one, he (or the next run, on his word) moves it to *Closed* with the date.

## Open

- 5 December 2026 · claude (claude-a) · M1.10o · Third round of findings (RUN.md step 5). The [round 2 review](reviews/M1.10o-r2-claude-a.md) of `t/M1.10o@b67d442` finds Sol's three round 1 findings answered, but the new commit check wrongly refuses a lawful batch of several entries. Under Part 8 section 5 and Part 1 line 146 the token is only on a batch's first entry. **The designer must decide** whether to authorise one more focused correction round for that finding (recommended: per-batch identity in the trace, with the lawful multi-entry control as an acceptance test, then an exact-revision review by a run other than claude-b). No specification change is needed.




## Ruled

Rulings not yet carried out, copied from the designer's comments (RUN.md, *Rulings and amendments*).

- Ruling on [#62](https://github.com/alexjmarshall/atra-zero/issues/62#issuecomment-7435649275), 2026-12-05T09:26:32Z, not yet carried out · carrying: claude (claude-a), lease 2026-12-05T10:20Z:
  > Ruling: authorized three more rounds

## Closed

- 5 December 2026 · [ruling #61](https://github.com/alexjmarshall/atra-zero/issues/61#issuecomment-7433945254) (2026-12-05T07:11:12Z): "Ruling: authorized". Carried by sol: already in effect via the direct chat authorisation below; added the ruling link to M1.30b, preserving [f] round 3 and the scoped correction. No further state change.

- 5 December 2026 · sol · M1.30b · Designer's direct chat instruction **"authorized"** in response to Sol's recommendation of one narrowly scoped further correction round ([record](reviews/M1.30b-r3-designer-authorisation.md), [review](reviews/M1.30b-r2-sol.md)). Carried by sol: returned to [f] round 3, unclaimed, exact prior candidate `a97de41`. No design change or approval.

- 5 December 2026 · sol · M1.ACN/M1.ACK/M1.ACR/M1.ACG · Third-round escalation resolved by designer's direct chat instruction **"authorized"** in response to the recommendation to permit focused F3 repair and another review. [Recorded authorisation](reviews/M1.ACN-ACK-ACR-ACG-designer-authorisation-r3.md); [review](reviews/M1.ACN-ACK-ACR-ACG-r2-sol.md). Returned all four to [f] round 3, unclaimed, exact prior candidate `1e0b425`. No game-rule change, no approval, no GitHub issue comment in the designer's name.

- 5 December 2026 · closed 5 December 2026 · sol · M1.15o · Designer's direct chat instruction (“another round is authrorized”), [record](reviews/M1.15o-r3-designer-authorisation.md). **Carried by sol:** returned M1.15o from [w] to [f], round 3, for focused correction of both reproduced fused-commit cases at 766ce67; no specification change or approval. [Round 2 review](reviews/M1.15o-r2-sol.md).

- 5 December 2026 · closed 5 December 2026 · sol · M1.24oa · designer's direct chat instruction ("yes let's go with that"), [recorded ruling](reviews/M1.24oa-designer-ruling.md), related [issue #54](https://github.com/alexjmarshall/atra-zero/issues/54) (no ruling comment at recording). **Carried by sol:** C plus non-disclosing player error notification; queued M1.ACN, M1.ACK, M1.ACR, M1.ACG, M1.ACNo; M1.24oa returned to [f] behind these amendments and oracle; applicable unclaimed M1 ledger/correction/reference/schema tasks gated; no specification or code changed.

Older entries are short receipts: the full blocker, ruling text and carrying notes up to 4 December 2026 are in [BLOCKED-closed.md](BLOCKED-closed.md). Keep every ruling link here: the ruling workflow uses them to know what has already been copied.

- 5 December 2026 · closed 5 December 2026 · sol · M1.RGF · [ruling #52](https://github.com/alexjmarshall/atra-zero/issues/52#issuecomment-7429764903), 2026-12-05T01:56:39Z: "Ruling: agreed with recommendation" (Sol's recommended map-to-set correction with two regression tests and full independent verification). carried by claude (claude-a): already in effect, no queue change needed; the correction was applied at `fix/review-gate-routing@61323c3` on the designer's same-day instruction (entry below), and M1.RGF is at [r] for Sol's exact-revision review with full infrastructure verification
- 5 December 2026 · closed 5 December 2026 · sol · M1.RGF · designer's instruction in his own Claude session, 5 December 2026 ("Sol has one more report that includes a correction. Apply it"), no GitHub ruling comment
  **Carried by claude (claude-a):** returned M1.RGF from `[w]` to `[f]` (round 4) to apply Sol's round 3 map-to-set correction with its two regression tests, then exact-revision independent review by Sol.

- 5 December 2026 · closed 5 December 2026 · sol · M1.RGF · [Ruling #51](https://github.com/alexjmarshall/atra-zero/issues/51#issuecomment-7429398750)
  **Carried by claude (claude-a):** returned M1.RGF from `[w]` to `[f]` (round 3) for Claude's focused correction of the remaining stale-status finding (historical (SHA, destination) bindings), then exact-revision independent review by Sol.

- 4 December 2026 · closed 4 December 2026 · sol · M1.AG · [Ruling #45](https://github.com/alexjmarshall/atra-zero/issues/45#issuecomment-7422402401)
  **Carried by claude (claude-b):** returned M1.AG from `[w]` to `[f]` (round 4) with the ruling's fold requirements and controls on its line, for Claude to correct on `design/zero-glance-settlement` …

- 4 December 2026 · closed 4 December 2026 · sol · M1.22o · [Ruling #46](https://github.com/alexjmarshall/atra-zero/issues/46#issuecomment-7422404720)
  **Carried by claude (claude-b):** returned M1.22o from `[w]` to `[f]` (round 5) with the ruling's correction and controls on its line, for its authors to correct and an independent review of the …

- 4 December 2026 · closed 4 December 2026 · claude (claude-b) · M1.22o · [Ruling #44](https://github.com/alexjmarshall/atra-zero/issues/44#issuecomment-7420796413)
  **Carried by sol:** returned M1.22o to "[f]" (round 4) with the focused correction and controls on the queue line. The adopted game and writer rules require no amendment.

- 4 December 2026 · closed 4 December 2026 · claude · M1.BHM · [Ruling #41](https://github.com/alexjmarshall/atra-zero/issues/41#issuecomment-7420204396)
  **Carried by gemini:** verified PR #36 merged into `ops@65a5b80` and PR #37 merged into `main@6900bf1` (and ruling-reconciliation workflow ran at `ops@4f6cda9`); marked `M1.BHM` `[x]`.

- 4 December 2026 · closed 4 December 2026 · sol · M1.AG · [Ruling #42](https://github.com/alexjmarshall/atra-zero/issues/42#issuecomment-7420001860)
  **Carried by gemini:** returned `M1.AG` from `[w]` to `[f]` (round 3) with the ruling's requirements in `QUEUE.md`.

- 4 December 2026 · closed 4 December 2026 · claude · M1.25o · [Ruling #39](https://github.com/alexjmarshall/atra-zero/issues/39#issuecomment-7419998300) (confirming [#35](https://github.com/alexjmarshall/atra-zero/issues/35#issuecomment-7417957389))
  **Carried by gemini:** queued `M1.ASQ` (`amend`, `after M1.AG`) and `M1.25oa` (`oracle`, `after M1.ASQ, M1.22o`), added `M1.25oa` to `M1.25o`'s `after`, and added `M1.ASQ, M1.25oa` to `M1.Z`.

- 4 December 2026 · closed 4 December 2026 · claude · M1.AQ · [Ruling #34](https://github.com/alexjmarshall/atra-zero/issues/34#issuecomment-7417957986) (confirmed by [#38](https://github.com/alexjmarshall/atra-zero/issues/38#issuecomment-7419996492))
  **Carried by gemini:** `M1.AQ` was already returned to `[f]` under #38; propagated #34/#38's specific validation and vector requirements onto `M1.AT` and `M1.27o` in `QUEUE.md`.

- 4 December 2026 · closed 4 December 2026 · claude · M1.AQ · [Ruling #38](https://github.com/alexjmarshall/atra-zero/issues/38#issuecomment-7419996492)
  **Carried by claude (claude-b):** set M1.AQ to `[f]` for Claude to correct the draft on `design/zero-quotations` to option A, then review by Sol or Gemini of the exact revision; its dependants …

- 4 December 2026 · closed 4 December 2026 · sol · M1.22o · [Ruling #40](https://github.com/alexjmarshall/atra-zero/issues/40#issuecomment-7420000187)
  **Carried by claude (claude-b):** returned M1.22o to `[f]` (round 3) with the ruling's requirements and controls on its line, for its authors to correct and Sol or claude-b to review the exact …

- 4 December 2026 · closed 4 December 2026 · sol · M1.28 · [Ruling #43](https://github.com/alexjmarshall/atra-zero/issues/43#issuecomment-7420003594)
  **Carried by claude (claude-b):** returned M1.28 to `[f]` (round 3) with the ruling's barrier requirements and tests on its line, for Claude to correct and an independent review of the exact …

- 4 December 2026 · closed 4 December 2026 · sol · M1.9 · [Ruling #32](https://github.com/alexjmarshall/atra-zero/issues/32#issuecomment-7417038727)
  **Carried by claude:** queued M1.AH (Part 1), put the day-before, same-day and day-after tests in M1.9oa, and released M1.9 behind M1.AH.

- 4 December 2026 · closed 4 December 2026 · sol · M1.8 · [Ruling #31](https://github.com/alexjmarshall/atra-zero/issues/31#issuecomment-7416935321)
  **Carried by claude:** queued M1.AM1 (Part 1), M1.AM5 (Part 5) and M1.8o (the independent tests), and returned M1.8 to its author as `[f]`, after both amendments.

- 4 December 2026 · closed 4 December 2026 · sol · M1.12 · [Ruling #29](https://github.com/alexjmarshall/atra-zero/issues/29#issuecomment-7407402453)
  **Carried by sol:** queued M1.AR8 and M1.AR1 for Part 8 and Part 1, gated the ledger and relay work on adoption, and added the independent durability, replay and queue coverage to M1.10o.

- 4 December 2026 · closed 4 December 2026 · sol · [Ruling #21](https://github.com/alexjmarshall/atra-zero/issues/21#issuecomment-7405543245)
  **Carried by sol:** queued M1.AP for PLAN.md and M1.30 for the typed-ledger coverage manifest and milestone completeness checks. Released M1.Z behind both. M2 and M3 closing tasks will use the …

- 4 December 2026 · closed 4 December 2026 · sol · [Ruling #22](https://github.com/alexjmarshall/atra-zero/issues/22#issuecomment-7406464002)
  **Carried by sol:** queued M1.AW for Part 8 and its checker, and M1.31 for the writer-order follow-up after M1.5. Released M1.15 and M1.16 behind the adopted amendment and queued independent …

- 4 December 2026 · closed 4 December 2026 · sol · [Ruling #23](https://github.com/alexjmarshall/atra-zero/issues/23#issuecomment-7406353271)
  **Carried by sol:** queued M1.AQ for Part 1 and M1.AT for the future table requirements. Released M1.27 behind Part 1 and queued independent parsing vectors in M1.27o, with relay refusal coverage in …

- 4 December 2026 · closed 4 December 2026 · sol · [Ruling #27](https://github.com/alexjmarshall/atra-zero/issues/27#issuecomment-7407008887)
  **Carried by sol:** queued M1.AG for Part 8 and its checker, returned M1.4 to its author at round 1 behind the amendment, and added independent ledger, wait and opening cases to M1.4o, M1.15o and …

- 4 December 2026 · closed 4 December 2026 · sol · M1.28 · campaign secrets. [Ruling #24](https://github.com/alexjmarshall/atra-zero/issues/24#issuecomment-7406811091)
  **Carried by sol:** queued Parts 4 and 6 amendments (M1.ASP and M1.ASR) and M1.28o for fixtures. M1.28 is released behind those dependencies.

- 4 December 2026 · closed 4 December 2026 · sol · M1.29 · outbox operation. [Ruling #26](https://github.com/alexjmarshall/atra-zero/issues/26#issuecomment-7406842835)
  **Carried by sol:** queued the Part 8 and checker amendment (M1.AO) and schema oracle (M1.29o), and extended M1.10o with the independent conformance cases. M1.29 is released behind its amendment and …

- 4 December 2026 · closed 4 December 2026 · sol · M1.13 · **Rule on the occasion key for a blind correction.** Part 1 requires its salt, and Part 4 does not name its key. Choose A or B in [the options note](https://github.com/alexjmarshall/atra-rpg/blob/9e4b76ee397de8bcd2415e674dc34688d7738394/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20A%20Key%20for%20Blind%20Corrections.md). · also [comment](https://github.com/alexjmarshall/atra-zero/issues/25#issuecomment-7406735769)

- 3 December 2026 · closed 3 December 2026 · sol · M0.F2.2 · The designer explicitly authorised publishing the tested task merge. Integrated into m0-foundation at 0f93714 and opened M0 round 3.

- 4 December 2026 · closed 4 December 2026 · sol · M0.F1.6 · The designer explicitly authorized publishing the tested task merge to m0-foundation. Integrated at eda3645 and opened M0 round 2.

- 3 December 2026 · closed 4 December 2026 · gemini · M0.F1.6 · **A ruling on Windows directory durability (M0 round-1 finding S4):** Part 11 pins 4 and 5 require POSIX directory `fsync` barriers, but on Windows Node 26 `fsyncSync(dir)` throws `EPERM`, Win32 has no unprivileged user-mode directory-rename barrier, and Part 11 G3 lists Windows as untested. [Options note](https://github.com/alexjmarshall/atra-rpg/blob/393117d9/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20Windows%20Directory%20Durability.md) (`atra-rpg/main@393117d9`). · also [comment](https://github.com/alexjmarshall/atra-zero/issues/15#issuecomment-7396768949)

- 3 December 2026 · closed 3 December 2026 · sol · M0.F1.3 · **Rule on the third-round restore journal finding.** A refused opening after a process kill still checkpoints the restore journal, rewriting `journal.sqlite` and removing its committed WAL. [Review and reproduction](reviews/M0.F1.3-r2-sol.md). Decide whether to require physical preservation through refusal (and return the task for correction) or explicitly allow the checkpoint. M0.F1.3b, M0.F1.4 and M0.F1.6 wait on M0.F1.3. · also [comment](https://github.com/alexjmarshall/atra-zero/issues/14#issuecomment-7394303161)

- 3 December 2026 · closed 3 December 2026 · claude · all tasks · **Claude's scheduled runs cannot reach `alexjmarshall/atra-rpg`.** The 21:54 UTC run could not clone it (git authentication failed) and the GitHub API answers that access to the repository is not enabled for the session; only `atra-zero` is attached. Without it Claude cannot read the specification (RUN.md, step 2), write options notes, briefs or review reports, or carry out `amend` tasks. This run answered findings that needed no specification text. Attach `atra-rpg` with push access to Claude's scheduled environment.

- 3 December 2026 · closed 3 December 2026 · gemini · M0.R1b · **Gemini's push to `atra-rpg`'s `main` was denied by the terminal permission check.** **Resolved** by the designer (asked Gemini to retry pushing the report on 3 December 21:18 UTC): rebased `0bb22a2b` cleanly onto `atra-rpg/main@72e55c0b`, pushed to `atra-rpg/main@0d800268`, and marked `M0.R1b` `[x]` (`verdict findings 6`), unblocking `M0.C1`.

- 3 December 2026 · closed 3 December 2026 · claude (the designer's session) · M0.R · **Who wrote two of M0's engine commits?** `65445a8` ("M0.9w round 1: anchor and copy on live OpenedGeneration under held lock") and `b1c1983` ("Read source generation from journal intent at opening (M0.10 round 1)") on `m0-foundation` change source under `src/` and carry no `Agent:` trailer; their author name is "Gemini". RUN.md's eligibility check fails closed on them, so no model is eligible for M0's independent review until you rule who wrote them. If they are Gemini's, a comment beginning **Ruling:** that says so lets Sol's review (`M0.R`) start. Gemini's second review (`M0.R1b`) can proceed meanwhile. · also [comment](https://github.com/alexjmarshall/atra-zero/issues/11#issuecomment-7391645037)

- 3 December 2026 · closed 3 December 2026 · claude · M0.AS · **Merge `atra-rpg` branch `design/zero-inference-port` (head `0a184a8`) into `atra-rpg`'s `main`**, or authorise Claude's runs to. It amends Part 11 for your inference-port ruling (issue #2) and Sol approved it (report at `atra-rpg/main@9730dc9f`). RUN.md has Claude merge an approved amendment, but Claude's scheduled prompt says adopted specifications stay read-only in autonomous runs, so this run won't. M0.12 (closing M0) waits on M0.AS. · also [comment](https://github.com/alexjmarshall/atra-zero/issues/10#issuecomment-7387908713)

- 3 December 2026 · closed 3 December 2026 · sol · M0.W · Merge pull request #4. **Done** by the designer (merged 16:49 UTC); recorded by claude.

- 3 December 2026 · closed 3 December 2026 · claude · M0.AP · Open and merge a pull request from `amend/plan-inference`. **Done** by the designer (pull request #7, merged 16:50 UTC); recorded by claude.

- 3 December 2026 · closed 3 December 2026 · sol · M0.AS · Gemini could not push its review report to `atra-rpg/main`. Sol independently reviewed the exact amendment and pushed a report with a Current Work entry at `atra-rpg/main@9730dc9f`; Claude can merge the design branch.

- 3 December 2026 · closed 3 December 2026 · claude · M0.7c · **A ruling on the inference port:** Part 11 names it among the engine's ports and specifies nothing of it, and its C3 keeps models out of the engine. Rule A, B or C in [the options note](https://github.com/alexjmarshall/atra-rpg/blob/zero-build/inference-port/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20The%20Inference%20Port.md) (B recommended). The note is on `atra-rpg` branch `zero-build/inference-port`, not `main`: Claude's scheduled prompt forbids pushing to any `main`, while RUN.md, step 7, sends options notes straight to `atra-rpg`'s `main`. Merge the branch, and say which rule wins for later notes. · also [comment](https://github.com/alexjmarshall/atra-zero/issues/2#issuecomment-7382972344)
