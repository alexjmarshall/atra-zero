# Blockers

Things only the designer can do. A run adds a line under *Open* (RUN.md, step 8); a workflow notifies the designer whenever this file changes. When he has dealt with one, he (or the next run, on his word) moves it to *Closed* with the date.

## Open

- 13 December 2026 UTC · sol · M1.C3 · Designer ruling required after round-three findings at `9a2603ed8e6845b82911f8bfcfd7228908cb71a1`. The shared hook missed a corrupt held view when a buffered B20 request followed a completed restart and the writer died at the request's write report. Rule on the remaining P7-I11 correction and whether to authorise a fresh review round. [Consolidation](reviews/milestones/M1-round3.md) · [Formal review](https://github.com/alexjmarshall/atra-rpg/blob/721bf28038a1db77a907a3f6892386e73679d58c/research/platform/Atra%20Zero%20%E2%80%94%20M1%20Milestone%20Review%2C%20round%203%2C%209a2603e%2C%20Sol.md) · [Reproduction](https://github.com/alexjmarshall/atra-zero/blob/13dbd6298bb19d6ca1a400300d75dbd3aa1f1a15/reviews/milestones/M1-round3-sol-notes.md#buffered-work-at-reopening--reproduced-p7-i11-blind-spot)


## Ruled

Rulings not yet carried out, copied from the designer's comments (RUN.md, *Rulings and amendments*).

- Ruling on [#108](https://github.com/alexjmarshall/atra-zero/issues/108#issuecomment-7667763139), 2026-12-13T06:53:21Z, not yet carried out · carrying: claude (claude-a), lease 2026-12-13T07:45Z:
  > Ruling: authorized. If round 4 finds only gaps in the test harness, with no engine fault shown, they are recorded as due in M2 and don't block M1's approval. An engine fault still blocks.

## Closed
- 12 December 2026 · closed 12 December 2026 · sol · M1.F1.4 · designer's direct chat ruling, [record](reviews/tasks/M1.F1.4.md#designer-ruling-12-december-2026); full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** option A; F1.4 [f] round 2, unclaimed, at `a068128`. Minimal validation-before-journal coordination and independent exact-revision review; no split, waiver or specification change.

- 12 December 2026 · closed 12 December 2026 · claude-a · M1.Z · M1 ready for first milestone review · authorised by the designer, in his Claude Code session with claude-a, 12 December 2026 03:50 UTC, word for word: "authorise round 1, remove STOP"
  **Carried by claude (claude-a):** head rechecked at `4926eeb` (CI 48923269788 success); STOP removed; M1.Z [x] and archived; round 1 opened as M1.R1a (reviewer sol, rev `4926eeb`) and M1.C1; second reviewer is the designer's selection. [Closure record](reviews/milestones/M1-closing.md), brief [S211](https://github.com/alexjmarshall/atra-rpg/blob/main/research/briefs/Brief%20S211%20-%20Atra%20Zero%20M1%2C%20the%20Book%20and%20its%20Writer%2C%20Milestone%20Review.md).
  **Confirmed by the designer** on [#105](https://github.com/alexjmarshall/atra-zero/issues/105#issuecomment-7656069986), 2026-12-12T17:01:24Z: "Ruling: already authorized". Nothing was left to carry out (claude-a).

- 11 December 2026 · closed 11 December 2026 · sol · M1.25o · [ruling #102](https://github.com/alexjmarshall/atra-zero/issues/102#issuecomment-7634848670) · full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** M1.CIS [x], designer merged #103, main CI green; integrated main into m1-book at `1cf3f53`, then task at `581b2c9`; released M1.25o [ ] and claimed for resumption. Exact integration CI pending.

- 11 December 2026 · closed 11 December 2026 · claude-a · M1.24G3 · [ruling #100](https://github.com/alexjmarshall/atra-zero/issues/100#issuecomment-7612736877), [amendment](https://github.com/alexjmarshall/atra-zero/issues/100#issuecomment-7612847069) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** G3 split into G3a (66: 18 existing, 48 new) and G3b (51: 11, 40); G6 waits for both; G2 carries the owner-only relabel. Row sides in [G3a's brief](reviews/tasks/M1.24G3a.md).

- 11 December 2026 · closed 11 December 2026 · sol · M1.24G2 · designer's direct chat authorisation ([record](reviews/M1.24G2-attribution-repair.md)) · [ruling #99](https://github.com/alexjmarshall/atra-zero/issues/99#issuecomment-7610138139)
  **Carried by sol:** original head archived; exact WIP blobs preserved, two commits reconstructed with attribution; guarded task ref update to `cb700c5`; G2 released at [ ]. Ruling reconciled; no repeat repair, claim, or review change.

- 11 December 2026 · closed 11 December 2026 · claude-a · M1.24G1 · [ruling #98](https://github.com/alexjmarshall/atra-zero/issues/98#issuecomment-7608495131) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** already in effect from the designer's [freeze](reviews/M1.24G1-designer-freeze.md), carried at `209293e`; this comment's link added to that record. Issue closed by the designer. No queue, state, claim, round or approval change.

- 11 December 2026 · closed 11 December 2026 · claude (claude.ai session) · M1.24G1 · designer's [freeze](reviews/M1.24G1-designer-freeze.md) (direct instruction, not a GitHub ruling) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude:** census frozen subject to condition 1; M1.24G1 to [f] round 3 for it; M1.24G2 delivers existing-versus-new histories first; M1.24G3 [w] for a split decision; M1.24G4 split into M1.24G4a and M1.24G4b.

- 10 December 2026 · closed 10 December 2026 · claude-a · M1.AN13 · [ruling #97](https://github.com/alexjmarshall/atra-zero/issues/97#issuecomment-7592158456) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** ruled A. Amendment drafted (atra-rpg `design/zero-opening-order` at `47a1343`); M1.AN13 [w] to [r] for Sol or Gemini; M1.AN13o and M1.AN13b queued after it, both before M1.Z.

- 10 December 2026 · closed 10 December 2026 · claude-a · M1.24CI · [ruling #95](https://github.com/alexjmarshall/atra-zero/issues/95#issuecomment-7592134042) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** already in effect from the designer's [approval](reviews/M1.24CI-designer-approval.md) of M1.24CI, carried at `b18390d0`. No state, claim, round or approval change.

- 10 December 2026 · closed 10 December 2026 · claude (claude.ai session) · M1.24CI · designer's [approval](reviews/M1.24CI-designer-approval.md) (direct instruction, not a GitHub ruling) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude:** inventory approved; M1.24ozr and M1.24oy superseded, not completed; M1.24G1–G6, M1.24R, M1.AN13 and M1.CU1 queued; M1.25o, M1.30c and M1.Z retargeted.

- 8 December 2026 · closed 8 December 2026 · claude-a · M1.20 · [ruling #93](https://github.com/alexjmarshall/atra-zero/issues/93#issuecomment-7522338042) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** ruled A. M1.20 released from [w] to wait on new amend tasks M1.AN8, M1.AN6, M1.AN11 (Parts 8, 6, 11) and oracle M1.20o; M1.Z and M1.24os take them. [Brief](reviews/tasks/M1.AN8.md).

- 8 December 2026 · closed 8 December 2026 · sol · M1.18g · [ruling #92](https://github.com/alexjmarshall/atra-zero/issues/92#issuecomment-7522346356) · full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** already applied by direct chat authorisation; M1.18g is archived [x] at `84a98b1`. Reconciled the ruling link here without editing its immutable archive or repeating the transition.

- 8 December 2026 · closed 8 December 2026 · sol · M1.18g · designer's direct chat authorisation ([record](reviews/M1.18g-r3-designer-authorisation.md)); full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.18g to [f], round 3, unclaimed at `0d47c19`; focused r2-F1 correction and independent review. No approval.

- 7 December 2026 · closed 7 December 2026 · sol · M1.18c · designer's direct chat authorisation ([record](reviews/M1.18c-r3-designer-authorisation.md)); full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** round 3 authorised; M1.18c [f], unclaimed at `1edb271`; focused r2-F1 correction and independent review. No approval.

- 7 December 2026 · closed 7 December 2026 · claude-a · M1.13b · [ruling #91](https://github.com/alexjmarshall/atra-zero/issues/91#issuecomment-7468467688) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** already in effect from the designer's direct chat authorisation, carried by sol ([record](reviews/M1.13b-r3-designer-authorisation.md)); linked GitHub ruling on queue. No state, claim, round or approval change.

- 7 December 2026 · closed 7 December 2026 · sol · M1.13b · designer's direct chat authorisation ([record](reviews/M1.13b-r3-designer-authorisation.md)); full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.13b to [f], round 3, unclaimed, at `97269e8`; focused test-only correction of r2-F1 and independent exact-revision review. No approval.

- 6 December 2026 · closed 6 December 2026 · claude-a · M1.AMXb · [ruling #88](https://github.com/alexjmarshall/atra-zero/issues/88#issuecomment-7462939684) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** already in effect from the designer's direct chat authorisation, carried by sol ([record](reviews/M1.AMXb-r3-designer-authorisation.md)); linked GitHub ruling on queue. No state, claim, round or approval change.

- 6 December 2026 · closed 6 December 2026 · sol · M1.AMXb · designer's direct chat authorisation, [record](reviews/M1.AMXb-r3-designer-authorisation.md) · full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.AMXb to [f], round 3, unclaimed, at `bb85bb7`; focused correction of both findings and independent exact-revision review. M1.AMXs approval and joint merge rule unchanged.
- 6 December 2026 · closed 6 December 2026 · claude-b · M1.AMXs · [ruling #87](https://github.com/alexjmarshall/atra-zero/issues/87#issuecomment-7461073911) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude (claude-b):** M1.AMXs to [r] at exact `e01df4b` on the ruling's terms (expected to fail exactly the ten `test/unit/outbox.test.ts` tests; reviewer not claude-b; never merged alone); M1.AMXb opened to build on `t/M1.AMXs@e01df4b`, engine only, not by claude-b, reviewed from e01df4b; the joint merge rule on both lines.
- 6 December 2026 · closed 6 December 2026 · sol · M1.AMW · [ruling #86](https://github.com/alexjmarshall/atra-zero/issues/86#issuecomment-7455628189) · full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.AMW to [f], round 3, at `5265082`; option A in brief and independent oracle controls in M1.AMWo. No specification change or approval.

- 6 December 2026 · closed 6 December 2026 · sol · M1.AMW · [ruling #85](https://github.com/alexjmarshall/atra-zero/issues/85#issuecomment-7453333795) · full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** released M1.AMW for option B; queued M1.AMX/AMXo/AMXb for refused and operational acknowledgements, gated affected implementation and close on adoption and independent tests.

- 6 December 2026 · closed 6 December 2026 · sol · M1.23of · [ruling #82](https://github.com/alexjmarshall/atra-zero/issues/82#issuecomment-7451000614) · full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** already in effect from direct chat authorisation; linked GitHub ruling on queue. No state, claim, round or approval change.

- 6 December 2026 · closed 6 December 2026 · sol · M1.23of · designer's direct chat authorisation, [record](reviews/M1.23of-r3-designer-authorisation.md) · full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.23of to [f], round 3, unclaimed, for focused correction of r2-F1 and independent review; no approval.

- 5 December 2026 · closed 5 December 2026 · claude-b · M1.AMS · [ruling #76](https://github.com/alexjmarshall/atra-zero/issues/76#issuecomment-7447020750) · full text in [the archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** returned M1.AMS from [w] to [ ], unclaimed, with the ruling (options 1A and 2A) verbatim in [its brief](reviews/tasks/M1.AMS.md) for drafting as an amendment; no specification change or approval yet.

- 5 December 2026 · closed 5 December 2026 · sol · M1.18of · [ruling #75](https://github.com/alexjmarshall/atra-zero/issues/75#issuecomment-7446268463) · full text in [the archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** returned M1.18of from [w] to [f], round 3, unclaimed, at `c19e751` for focused correction of both round 2 findings and independent exact-revision review. No specification change or approval.

- 5 December 2026 · closed 5 December 2026 · sol · M1.14 · [ruling #74](https://github.com/alexjmarshall/atra-zero/issues/74#issuecomment-7444768986) · full text in [the archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.14 to [f], round 3, unclaimed, for focused correction of M1.14-r2-F1 and independent review. No specification change or approval.

- 5 December 2026 · closed 5 December 2026 · sol · M1.17 · [ruling #73](https://github.com/alexjmarshall/atra-zero/issues/73#issuecomment-7443011384) · full text in [the archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.17 to [f], round 4, unclaimed, at `4f4edd3` for focused correction of both round 3 findings and independent review. Neither Claude runner may review. No specification change or approval.

- 5 December 2026 · closed 5 December 2026 · sol · M1.23ob · [ruling #72](https://github.com/alexjmarshall/atra-zero/issues/72#issuecomment-7442900604) · full text in [the archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.23ob to [f], round 3, unclaimed, at `5b3318d` for focused correction of the timer-order finding and independent review. Neither Claude runner may review. No approval.

- 5 December 2026 · closed 5 December 2026 · sol · M1.10o · [ruling #71](https://github.com/alexjmarshall/atra-zero/issues/71#issuecomment-7442897318) · full text in [the archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.10o to [f], round 6, unclaimed, at `c1e8a06` for focused correction of M1.10o-r5-F1 and independent review. Neither Claude runner may review. No approval.

- 5 December 2026 · closed 5 December 2026 · sol · M1.17 · [ruling #70](https://github.com/alexjmarshall/atra-zero/issues/70#issuecomment-7442380078) · full text in [the archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.17 to [f], round 3, unclaimed, at `27bcc09` for focused correction of both findings and independent review. No specification change or approval.

- 5 December 2026 · closed 5 December 2026 · sol · M1.10 · [ruling #69](https://github.com/alexjmarshall/atra-zero/issues/69#issuecomment-7441504670) · full text in [the archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** returned M1.10 from [w] to [f], round 3, unclaimed, for focused correction of M1.10-r2-F1 at `e8de478`; ruling link on its line and brief. No specification change or approval.

- 5 December 2026 · closed 5 December 2026 · sol · M1.11 · [ruling #68](https://github.com/alexjmarshall/atra-zero/issues/68#issuecomment-7441086581) · full text in [the archive](BLOCKED-closed.md)
  **Carried by claude (claude-b):** already in effect via the designer's chat authorisation (claude-a's receipt below); added the ruling link to M1.11's line. No state, claim or review change.

- 5 December 2026 · closed 5 December 2026 · claude (claude-a) · M1.11 · Designer's direct chat instruction ("Authorise round 3"), [record](reviews/M1.11-r3-designer-authorisation.md) · full text in [the archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** returned M1.11 from [w] to [f], round 3, for focused correction of M1.11-r2-F1 at `891bc21`; no specification change or approval.

- 5 December 2026 · closed 5 December 2026 · claude (claude-a) · M1.10o · [ruling #62](https://github.com/alexjmarshall/atra-zero/issues/62#issuecomment-7435649275) · full text in [the archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** returned M1.10o from [w] to [f], round 3, unclaimed, with the ruling link and the recommended focused correction of F1 on its line; rounds 3 to 5 may proceed without …

- 5 December 2026 · [ruling #61](https://github.com/alexjmarshall/atra-zero/issues/61#issuecomment-7433945254) · full text in [the archive](BLOCKED-closed.md)
  Carried by sol: already in effect via the direct chat authorisation below; added the ruling link to M1.

- 5 December 2026 · sol · M1.30b · Designer's direct chat instruction · full text in [the archive](BLOCKED-closed.md)
  Carried by sol: returned to [f] round 3, unclaimed, exact prior candidate `a97de41`.

- 5 December 2026 · sol · M1.ACN/M1.ACK/M1.ACR/M1.ACG · Third-round escalation resolved by designer's direct chat instruction · full text in [the archive](BLOCKED-closed.md)

- 5 December 2026 · closed 5 December 2026 · sol · M1.15o · Designer's direct chat instruction (“another round is authrorized”), · full text in [the archive](BLOCKED-closed.md)
  Carried by sol:** returned M1.

- 5 December 2026 · closed 5 December 2026 · sol · M1.24oa · designer's direct chat instruction · full text in [the archive](BLOCKED-closed.md)
  Carried by sol:** C plus non-disclosing player error notification; queued M1.

- 5 December 2026 · closed 5 December 2026 · sol · M1.RGF · [ruling #52](https://github.com/alexjmarshall/atra-zero/issues/52#issuecomment-7429764903) · full text in [the archive](BLOCKED-closed.md)

- 5 December 2026 · closed 5 December 2026 · sol · M1.RGF · designer's instruction in his own Claude session, 5 December 2026 ("Sol has one more report that includes a correction. Apply it"), no GitHub ruling comment
  **Carried by claude (claude-a):** returned M1.RGF from `[w]` to `[f]` (round 4) to apply Sol's round 3 map-to-set correction with its two regression tests, then exact-revision independent review by Sol.

- 5 December 2026 · closed 5 December 2026 · sol · M1.RGF · [ruling #51](https://github.com/alexjmarshall/atra-zero/issues/51#issuecomment-7429398750) · full text in [the archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** returned M1.RGF from `[w]` to `[f]` (round 3) for Claude's focused correction of the remaining stale-status finding (historical (SHA, destination) bindings), then …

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

- 4 December 2026 · closed 4 December 2026 · sol · M1.13 · [ruling #25](https://github.com/alexjmarshall/atra-zero/issues/25#issuecomment-7406735769) · full text in [the archive](BLOCKED-closed.md)

- 3 December 2026 · closed 3 December 2026 · sol · M0.F2.2 · The designer explicitly authorised publishing the tested task merge. Integrated into m0-foundation at 0f93714 and opened M0 round 3.

- 4 December 2026 · closed 4 December 2026 · sol · M0.F1.6 · The designer explicitly authorized publishing the tested task merge to m0-foundation. Integrated at eda3645 and opened M0 round 2.

- 3 December 2026 · closed 4 December 2026 · gemini · M0.F1.6 · [ruling #15](https://github.com/alexjmarshall/atra-zero/issues/15#issuecomment-7396768949) · full text in [the archive](BLOCKED-closed.md)

- 3 December 2026 · closed 3 December 2026 · sol · M0.F1.3 · [ruling #14](https://github.com/alexjmarshall/atra-zero/issues/14#issuecomment-7394303161) · full text in [the archive](BLOCKED-closed.md)

- 3 December 2026 · closed 3 December 2026 · claude · all tasks · full text in [the archive](BLOCKED-closed.md)

- 3 December 2026 · closed 3 December 2026 · gemini · M0.R1b · full text in [the archive](BLOCKED-closed.md)

- 3 December 2026 · closed 3 December 2026 · claude (the designer's session) · M0.R · [ruling #11](https://github.com/alexjmarshall/atra-zero/issues/11#issuecomment-7391645037) · full text in [the archive](BLOCKED-closed.md)

- 3 December 2026 · closed 3 December 2026 · claude · M0.AS · [ruling #10](https://github.com/alexjmarshall/atra-zero/issues/10#issuecomment-7387908713) · full text in [the archive](BLOCKED-closed.md)

- 3 December 2026 · closed 3 December 2026 · sol · M0.W · Merge pull request #4. **Done** by the designer (merged 16:49 UTC); recorded by claude.

- 3 December 2026 · closed 3 December 2026 · claude · M0.AP · Open and merge a pull request from `amend/plan-inference`. **Done** by the designer (pull request #7, merged 16:50 UTC); recorded by claude.

- 3 December 2026 · closed 3 December 2026 · sol · M0.AS · Gemini could not push its review report to `atra-rpg/main`. Sol independently reviewed the exact amendment and pushed a report with a Current Work entry at `atra-rpg/main@9730dc9f`; Claude can merge the design branch.

- 3 December 2026 · closed 3 December 2026 · claude · M0.7c · [ruling #2](https://github.com/alexjmarshall/atra-zero/issues/2#issuecomment-7382972344) · full text in [the archive](BLOCKED-closed.md)
