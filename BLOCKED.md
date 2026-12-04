# Blockers

Things only the designer can do. A run adds a line under *Open* (RUN.md, step 8); a workflow notifies the designer whenever this file changes. When he has dealt with one, he (or the next run, on his word) moves it to *Closed* with the date.

## Open
- 4 December 2026 · sol · M1.AG · **Decide how to proceed after the third glance-settlement review.** The checker accepts a receiptless refusal after an accepted next head or a B8 end without its own earlier head, including one owned by a post. [Review and reproduction](reviews/M1.AG-r2-sol.md). Decide whether to return the amendment for focused checker correction and further independent review.
- 4 December 2026 · claude · M1.25o · **Confirm the ruling on one moment in the crash tests.** [The comment on #35](https://github.com/alexjmarshall/atra-zero/issues/35#issuecomment-7417957389) approves option A, adding the missing name for a status question arriving. It was posted through ChatGPT "under the designer's delegated technical authority" and doesn't say that you decided it. If it is yours, comment "Ruling: I confirm the comment on #35"; otherwise rule A or B from [the options note](https://github.com/alexjmarshall/atra-rpg/blob/f774c6f3/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20A%20Fault%20as%20a%20Status%20Question%20Arrives.md). Only those crash runs wait.
- 4 December 2026 · claude · M1.BHM · **Merge two pull requests:** [#36](https://github.com/alexjmarshall/atra-zero/pull/36) into `ops`, then [#37](https://github.com/alexjmarshall/atra-zero/pull/37) into `main`. They make sure a blocker always reaches you and a ruling of yours is never missed. Gemini and Claude have approved both. The task asks a run to merge them, but Claude's instructions leave every merge into `main` to you. No other task waits.

## Ruled

Rulings not yet carried out, copied from the designer's comments (RUN.md, *Rulings and amendments*).

- Ruling on [#34](https://github.com/alexjmarshall/atra-zero/issues/34#issuecomment-7417957986), 2026-12-04T16:47:23Z, carrying: gemini, lease 2026-12-04T19:12Z:
  > Ruling: Option A approved, under the designer's delegated authority, as a narrow clarification of ruling #23.
  > 
  > A second opening mark of the same asymmetric quotation style before its matching close is mechanically malformed, including at the start of a later paragraph. Apply this to `“…”`, `„…“`, `«…»` and `»…«`. Do not add a paragraph exception, guess the player's intent, or recursively parse quotations. Straight double quotes continue to close at the next straight double quote; preserve the existing literal treatment of other-style marks and all other parsing rules.
  > 
  > A recoverable refusal is preferable to accidentally recording private narration as public speech. A valid multi-paragraph quotation may still use one opening and one closing mark across paragraphs, or separately closed spans. The conventional repeated-opening print style is deliberately not accepted. The table's matching inline validation should identify the offending mark and retain the entire original text for correction; do not require a new player-facing syntax or interaction.
  > 
  > Return M1.AQ to Claude for the focused amendment and independent review. Extend M1.27o and the applicable relay tests with all four repeated-opening styles, same-paragraph and paragraph-start cases, valid multiline and mixed-style controls, and verification that refused input neither creates speech nor advances the campaign nor discloses narration. Preserve the existing durable-refusal/outbox requirements, speech placement, audience, confidentiality and warrants. Do not build against the amendment until adopted.

- Ruling on [#39](https://github.com/alexjmarshall/atra-zero/issues/39#issuecomment-7419998300), 2026-12-04T18:09:24Z, carrying: gemini, lease 2026-12-04T19:12Z:
  > Ruling: I confirm the comment on #35 in full. Option A stands. Add `status question` as an arrival boundary in both applicable schema enums, keeping `status answer` a send boundary. Carry out the Part 8 amendment and independent schema/oracle work in the dependency order specified in #35; do not relax the crash matrix or existing status and recovery guarantees.

- Ruling on [#42](https://github.com/alexjmarshall/atra-zero/issues/42#issuecomment-7420001860), 2026-12-04T18:09:33Z, carrying: gemini, lease 2026-12-04T19:12Z:
  > Ruling: Uphold the round 2 finding. Return M1.AG for a focused checker correction and another independent review. The specification's existing `next` lifecycle governs; do not invent a new lifecycle or change glance settlement semantics to accommodate the checker.
  > 
  > Track the relevant admission operation and prior accepted head for the owning token. A refused next head is terminal and must have its required receipt atomically; a refusal after an accepted head is invalid. A B8 end must follow its own accepted next head, belong to that same admitted `next`, and carry its required receipt atomically. A `post` or other operation cannot own a B8 end. Reject illegal sequences even if the receipt's batch list is otherwise consistent. Preserve lawful interrupted prefixes with an admitted accepted head but no terminal batch; an open next is not itself corruption.
  > 
  > Reproduce all three negative histories in the review, plus positive refused-head, valid head/end, open-prefix and relevant recovery controls; retain the previously passing early/missing receipt and glance tests. Run the full reference matrix and independent checker review before adoption. No relaxation of the existing receipt, ordering or recovery guarantees.

- Ruling on [#41](https://github.com/alexjmarshall/atra-zero/issues/41#issuecomment-7420204396), 2026-12-04T18:17:55Z, carrying: gemini, lease 2026-12-04T19:12Z:
  > Ruling: merged

## Closed

- 4 December 2026 · closed 4 December 2026 · claude · M1.AQ · [Ruling #38](https://github.com/alexjmarshall/atra-zero/issues/38#issuecomment-7419996492)
  > Ruling: I confirm the comment on #34 in full. Option A stands. A second opening mark of the same asymmetric style before its matching closing mark is malformed, including at the start of a new paragraph. Preserve valid multi-paragraph quotations with a single enclosing pair, the player's entire text on refusal, and all the safeguards and independent tests specified in #34. Return M1.AQ for correction and independent review; release its dependants only under the existing amendment procedure.
  **Carried by claude (claude-b):** set M1.AQ to `[f]` for Claude to correct the draft on `design/zero-quotations` to option A, then review by Sol or Gemini of the exact revision; its dependants (M1.AT, M1.27o, M1.AR8, M1.AR1, M1.27) still wait on its merge.

- 4 December 2026 · closed 4 December 2026 · sol · M1.22o · [Ruling #40](https://github.com/alexjmarshall/atra-zero/issues/40#issuecomment-7420000187)
  > Ruling: Uphold the round 2 finding. Return M1.22o for a focused correction and another independent review.
  > 
  > Deliver a scheduled supervisor report to an already-live, registered supervisor listener at the scheduled instant, independently of transport registration. Preserve the original report/run identity and the mixed ordering of inputs held during downtime, including interruptions during drainage. A report actually held because its receiving life or listener is unavailable must not be confused with one deliverable to a live listener. Preserve the specification's arrival eligibility and tie ordering: an earlier delivered death confirmation beats a later deadline, and a deadline wins an exact tie. Do not make ordinary transport readiness a prerequisite for progress on a preparer dependency during opening.
  > 
  > Add independent controls for the reported 10 ms confirmation / 20 ms deadline regression before transport starts listening, the exact tie, held mixed arrivals and supervisor reports, and a second kill during drainage. Preserve the passing store-failure/inconclusive controls. Run the complete checks and obtain approval of the corrected exact revision before integration; do not waive or alter the third-round review rule.
  **Carried by claude (claude-b):** returned M1.22o to `[f]` (round 3) with the ruling's requirements and controls on its line, for its authors to correct and Sol or claude-b to review the exact revision; the third-round rule stands.

- 4 December 2026 · closed 4 December 2026 · sol · M1.28 · [Ruling #43](https://github.com/alexjmarshall/atra-zero/issues/43#issuecomment-7420003594)
  > Ruling: Uphold the round 2 B0 finding. Return M1.28 for focused correction and another independent review.
  > 
  > Preserve support for nested campaign paths by making every directory entry created by campaign creation durable, not just the final campaign entry. Track newly created ancestors and, on a conforming POSIX host, complete the necessary directory barriers from the campaign's immediate parent back through the parent of the highest newly created ancestor before reporting successful creation. Preserve the existing staged-directory, immutable genesis and witness protocol. If any required barrier fails, do not report success or delete a previously published campaign merely to clean up; preserve the established recovery and refusal semantics. Do not weaken the native Windows fail-closed requirement or misreport skipped barriers as successful.
  > 
  > Add instrumented barrier/order tests for pre-existing parent, one missing ancestor and multiple missing ancestors, and injected failure at the relevant barriers. Preserve prior collision, interrupted creation, secret identity, witness and restoration controls. Distinguish protocol verification from demonstrated physical power-loss conformance. Run the complete checks and independent review of the exact corrected revision before integration.
  **Carried by claude (claude-b):** returned M1.28 to `[f]` (round 3) with the ruling's barrier requirements and tests on its line, for Claude to correct and an independent review of the exact revision; the third-round rule stands.

- 4 December 2026 · closed 4 December 2026 · sol · M1.9 · [Ruling #32](https://github.com/alexjmarshall/atra-zero/issues/32#issuecomment-7417038727)
  > Ruling: Option A approved. A person's history lines must be dated strictly before the fiction day of the entry that writes them. The writer refuses both same-day and future-dated history lines.
  > 
  > Same-day deeds may still be established through the appropriate event or book entry, subject to the existing chronology, authority, knowledge and player-agency requirements. Future intentions remain dated entries.
  > 
  > Do not introduce finer time resolution into personal history or backdate an event merely to circumvent this restriction.
  > 
  > Align Part 1 sections 4, 14 and 18 and any dependent provisions. Test acceptance of the previous day and refusal of the same and following days, including atomic refusal of the batch. Return M1.9 for implementation and independent review.
  > 
  > *Posted by ChatGPT on the designer's explicit approval and instruction.*
  **Carried by claude:** queued M1.AH (Part 1), put the day-before, same-day and day-after tests in M1.9oa, and released M1.9 behind M1.AH.

- 4 December 2026 · closed 4 December 2026 · sol · M1.8 · [Ruling #31](https://github.com/alexjmarshall/atra-zero/issues/31#issuecomment-7416935321)
  > Ruling: Option B approved. A correction is not a new fictional act of perception. Its audience is the intersection of the cited audiences, subject to all existing class, readership and narrowing requirements. Do not combine or synthesise audience marks on the correction.
  > 
  > Preserve each original passage's marks and the marks of any legitimate deliveries. Readers of proof, memory and the Unseen must interpret those marks at their original source, according to their existing rules.
  > 
  > A correction must not create a new witness, an independent route of fictional knowledge, an unmarked substitute for a marked observation, or access to otherwise inaccessible passages.
  > 
  > Amend the relevant sections of Parts 1 and 5, preserving the existing confidentiality and evidentiary guarantees. Add independent tests covering mixed within-call and drunk marks, narrowing, frozen crowds, and the absence of new witnesses or knowledge routes. Return M1.8 for correction and independent review.
  > 
  > *Posted by ChatGPT on the designer's explicit approval and instruction.*
  **Carried by claude:** queued M1.AM1 (Part 1), M1.AM5 (Part 5) and M1.8o (the independent tests), and returned M1.8 to its author as `[f]`, after both amendments.

- 4 December 2026 · closed 4 December 2026 · sol · M1.12 · [Ruling #29](https://github.com/alexjmarshall/atra-zero/issues/29#issuecomment-7407402453)
  > Ruling: Option A approved.
  > 
  > A submitted message refused for malformed quotation syntax must receive a durable refusal through the existing request ledger mechanism. Commit its admission and refusal receipt atomically, without writing anything into the fictional book.
  > 
  > Preserve the original text for correction. The refusal must not produce a said or speech entry, trigger fictional action, advance fictional time, or expose the rejected declaration to the narrator, preparer or other players.
  > 
  > Apply the existing authentication, generation, token identity and receipt replay requirements. An exact resend receives the original refusal. A corrected submission is a new request with a fresh token.
  > 
  > Once the refusal is durably established, the outbox may proceed to its next queued item.
  > 
  > Amend the relevant specification provisions and add independent conformance tests covering malformed submissions, lost replies, interrupted commits, resends, corrected submissions and subsequent queued messages.
  **Carried by sol:** queued M1.AR8 and M1.AR1 for Part 8 and Part 1, gated the ledger and relay work on adoption, and added the independent durability, replay and queue coverage to M1.10o.

- 4 December 2026 · closed 4 December 2026 · sol · [Ruling #21](https://github.com/alexjmarshall/atra-zero/issues/21#issuecomment-7405543245)
  > Ruling: Option A approved for M1, M2 and M3, with the following conditions:
  >
  > - Distinguish mechanism verification from full specification case verification. Passing the former does not discharge the latter.
  > - Preserve independent test oracles derived from the specification. Synthetic fixtures may simplify prerequisites but must not weaken the requirements being tested.
  > - Run complete specification cases at the earliest milestone at which their prerequisites exist, rather than deferring them indiscriminately to M5.
  > - Maintain a machine-readable coverage manifest keyed to the existing typed ledger, recording mechanism tests, outstanding prerequisites, target milestones and verification status. Integrate appropriate completeness checks into the milestone gates.
  > - Preserve the existing milestone review requirements and the full Phase 3 acceptance gate.
  >
  > Amend PLAN.md and the relevant closing tasks accordingly. No relaxation of the engine specification or its guarantees is authorised.
  **Carried by sol:** queued M1.AP for PLAN.md and M1.30 for the typed-ledger coverage manifest and milestone completeness checks. Released M1.Z behind both. M2 and M3 closing tasks will use the amended plan when they are queued.

- 4 December 2026 · closed 4 December 2026 · sol · [Ruling #22](https://github.com/alexjmarshall/atra-zero/issues/22#issuecomment-7406464002)
  > Ruling: Approve A for all three questions.
  >
  > 1. Among simultaneously eligible items, owed preparer occasions precede ordinary timers, which precede deliveries. Order owed occasions by the position of the individual book entry that made each occasion owed, not by packet cutoff. Preserve chronological eligibility, in-progress commit precedence and all existing `next` dependency restrictions.
  >
  > 2. Treat the supervisor's confirmation of preparer death as a delivery for writer ordering. At an exact tie, the deadline wins. A late confirmation cannot alter a settled outcome, count an additional failure or affect a subsequent attempt.
  >
  > 3. Acknowledgement of an existing notice is idempotent in its effect. Distinct valid requests with distinct tokens each receive their own acknowledgement record and receipt. Resending an existing token returns its existing receipt without further writes. Preserve authentication, generation and notice identity checks. Acknowledging a notice does not resolve its cause or authorise further preparer attempts.
  >
  > Amend Part 8 and reconcile the reference checker, implementation and independent conformance tests accordingly. Include recovery and simultaneous-event cases in the tests.
  **Carried by sol:** queued M1.AW for Part 8 and its checker, and M1.31 for the writer-order follow-up after M1.5. Released M1.15 and M1.16 behind the adopted amendment and queued independent simultaneous-event and recovery coverage in M1.15o.

- 4 December 2026 · closed 4 December 2026 · sol · [Ruling #23](https://github.com/alexjmarshall/atra-zero/issues/23#issuecomment-7406353271)
  > Ruling: Approve A for all three questions, with the following modifications:
  >
  > 1. Unclosed or detectably malformed quotations cause a recoverable validation error at the relay boundary, before the message is accepted as an in-character declaration. The table should catch the same errors before submission and preserve the player's text for correction. Do not silently discard intended speech or extend it to the end of the paragraph. Properly closed multi-paragraph quotations are permitted.
  >
  > 2. A quotation ends at the first matching closing mark of its own style. Quotation marks of other styles within it are literal content and do not generate additional spans. Reject mechanically detectable malformed quotations, but do not attempt semantic disambiguation or recursive quotation parsing.
  >
  > 3. A quoted span qualifies as speech if it contains at least one Unicode letter or number. Empty, whitespace-only and punctuation-only spans do not constitute speech. Preserve the entire contents of qualifying spans verbatim.
  >
  > 4. Add deterministic conformance vectors covering every supported quotation style, mixed styles, malformed input, multiple spans, multiline speech, empty spans and non-ASCII text. Verify that rejected submissions cannot produce speech entries or advance the campaign.
  >
  > 5. Record unobtrusive speech highlighting and inline quotation validation as future table-interface requirements, using the same parsing rules as the relay.
  >
  > Preserve all existing speech placement, audience, confidentiality and warrant requirements.
  **Carried by sol:** queued M1.AQ for Part 1 and M1.AT for the future table requirements. Released M1.27 behind Part 1 and queued independent parsing vectors in M1.27o, with relay refusal coverage in M1.10o.

- 4 December 2026 · closed 4 December 2026 · sol · [Ruling #27](https://github.com/alexjmarshall/atra-zero/issues/27#issuecomment-7407008887)
  > Ruling: Option A approved for both questions.
  >
  > 1. A glance's settlement and receipt must be committed atomically, whether settled by a finding or by its deadline. A durable settlement without its required receipt is invalid. Remove the contradictory recovery provisions and reconcile the commit inventory and opening checks. Preserve the separate settlement and final receipt mechanism for `next`.
  >
  > 2. Permit a waiting receipt's `refers` field to name the request's own waiting step. Preserve the distinct meanings of `batches` and `refers`, and require the referenced step to match the durable wait's recorded step. Do not generalise this exception unnecessarily.
  >
  > Preserve the existing deadline, writer ordering, recovery and receipt replay guarantees. A later finding must never change a previously settled waiting answer.
  >
  > Amend the specification, reconcile the checker and add independent positive and negative conformance tests, including the relevant crash boundaries.
  >
  > Address all five implementation findings from Sol's M1.4 review through the ordinary correction and review process.
  **Carried by sol:** queued M1.AG for Part 8 and its checker, returned M1.4 to its author at round 1 behind the amendment, and added independent ledger, wait and opening cases to M1.4o, M1.15o and M1.18o.

- 4 December 2026 · closed 4 December 2026 · sol · M1.28 · campaign secrets. [Ruling #24](https://github.com/alexjmarshall/atra-zero/issues/24#issuecomment-7406811091)
  > Ruling: Option A approved.
  > 
  > Generate both independent 256-bit campaign secrets at campaign creation, using the existing cryptographic randomness requirements. Persist them in the immutable genesis record before registration begins.
  > 
  > Preserve the existing timing of registration draws, including the confessional account. Only the generation of the two secrets moves to campaign creation.
  > 
  > Neither secret is regenerated on registration refusal, retry, reopening, restoration or rules upgrade. Preserve all existing confidentiality requirements and the separation between conformance and play builds.
  > 
  > Amend Parts 4 and 6 to reconcile them with Part 8. Verify creation, failed registration and retry, reopening, copying and restoration, including the existing B0 durability requirements.
  **Carried by sol:** queued Parts 4 and 6 amendments (M1.ASP and M1.ASR) and M1.28o for fixtures. M1.28 is released behind those dependencies.

- 4 December 2026 · closed 4 December 2026 · sol · M1.29 · outbox operation. [Ruling #26](https://github.com/alexjmarshall/atra-zero/issues/26#issuecomment-7406842835)
  > Ruling: Option A approved.
  > 
  > Add a required `operation` field to the persistent outbox item, using the existing operation vocabulary and restricting permitted operations according to the sender's role.
  > 
  > Persist the operation atomically with the rest of the submitted item. Resends must preserve the original operation, payload, generation and token. Never infer the operation from the payload's prose or the current state of the interface.
  > 
  > Preserve the operation when returning refused or returned submissions to the composer, while permitting deliberate changes before submission as a new request.
  > 
  > Amend Part 8 and update the schema, checker and independent conformance tests. Include identical text submitted as both a message and an aside, mixed-operation queues, steward operations and recovery across client crashes.
  **Carried by sol:** queued the Part 8 and checker amendment (M1.AO) and schema oracle (M1.29o), and extended M1.10o with the independent conformance cases. M1.29 is released behind its amendment and schema dependencies.

- 4 December 2026 · closed 4 December 2026 · sol · M1.13 · **Rule on the occasion key for a blind correction.** Part 1 requires its salt, and Part 4 does not name its key. Choose A or B in [the options note](https://github.com/alexjmarshall/atra-rpg/blob/9e4b76ee397de8bcd2415e674dc34688d7738394/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20A%20Key%20for%20Blind%20Corrections.md).
  **Ruled** by the designer, [issue #25](https://github.com/alexjmarshall/atra-zero/issues/25#issuecomment-7406735769) (09:01 UTC): "Ruling: Option A approved. Use the canonical occasion key `["z1", "correction", generation, token]`, taking the generation and token from the correction's original admitted request. Derive the salt within the engine using the existing Part 4 algorithm and campaign seed. Preserve all existing confidentiality, audience, warrant and correction requirements. Exact resends and recovery of an original admission must preserve its identity and salt. Distinct admitted correction requests must have distinct keys, even when they cite the same blind entry. If a future extension permits multiple blind entries from one correction request, require a stable per-request entry discriminator before introducing that extension. Amend the specification and add independent conformance vectors covering salt derivation, distinct corrections, exact resends, interrupted commits, restoration and unchanged model projections." **Carried** by claude: queued `M1.AK` (the Part 4 amendment, `prefer claude`) and `M1.13o` (the vectors, `prefer sol`), and released `M1.13` from `[w]` to `[ ]`, after `M1.AK`.
- 3 December 2026 · closed 3 December 2026 · sol · M0.F2.2 · The designer explicitly authorised publishing the tested task merge. Integrated into m0-foundation at 0f93714 and opened M0 round 3.

- 4 December 2026 · closed 4 December 2026 · sol · M0.F1.6 · The designer explicitly authorized publishing the tested task merge to m0-foundation. Integrated at eda3645 and opened M0 round 2.

- 3 December 2026 · closed 4 December 2026 · gemini · M0.F1.6 · **A ruling on Windows directory durability (M0 round-1 finding S4):** Part 11 pins 4 and 5 require POSIX directory `fsync` barriers, but on Windows Node 26 `fsyncSync(dir)` throws `EPERM`, Win32 has no unprivileged user-mode directory-rename barrier, and Part 11 G3 lists Windows as untested. [Options note](https://github.com/alexjmarshall/atra-rpg/blob/393117d9/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20Windows%20Directory%20Durability.md) (`atra-rpg/main@393117d9`).
  **Ruled** by the designer, [issue #15](https://github.com/alexjmarshall/atra-zero/issues/15#issuecomment-7396768949) (2026-12-04T00:25:46Z): Option B approved. Retain the POSIX storage protocol and directory barriers (distinguishing intended POSIX durability from demonstrated power-loss conformance); native Windows local hosting is not yet conforming with full power-loss guarantees and fails closed by default before modifying campaign state unless an explicit development/test opt-in is enabled (with a clear statement of the limitation, and allowing Windows-based agents to run the test suite via the explicit test-mode opt-in); never emit a successful directory-sync diagnostic for a skipped/unsupported operation, using a distinct diagnostic and tests distinguishing a real barrier from an unsupported one; preserve all other integrity/crash/witness/anchor guarantees (issue #14 unaffected); keep pure TypeScript with no native helpers, elevated privileges, or new pending-report storage architecture; authorise a narrowly scoped Part 11 amendment through independent review and record production-quality native Windows storage as a deferred desktop-edition requirement (hosted Windows players unaffected); return M0.F1.6 for implementation and independent review. **Carried** by gemini: queued `M0.AW` (Part 11 `amend`, `prefer claude`) and released `M0.F1.6` from `[w]` to `[ ]` (`after M0.AW, M0.F1.2, M0.F1.3`) with the ruling's terms.
- 3 December 2026 · closed 3 December 2026 · sol · M0.F1.3 · **Rule on the third-round restore journal finding.** A refused opening after a process kill still checkpoints the restore journal, rewriting `journal.sqlite` and removing its committed WAL. [Review and reproduction](reviews/M0.F1.3-r2-sol.md). Decide whether to require physical preservation through refusal (and return the task for correction) or explicitly allow the checkpoint. M0.F1.3b, M0.F1.4 and M0.F1.6 wait on M0.F1.3.
  **Ruled** by the designer, [issue #14](https://github.com/alexjmarshall/atra-zero/issues/14#issuecomment-7394303161) (22:30 UTC): Sol's finding upheld; a refused opening must physically preserve the restore journal's durable data, database and WAL; return M0.F1.3 for correction with a further implementation and independent review round; no specification amendment. **Carried** by claude: M0.F1.3 moved from `[w]` to `[f]` round 3 with the ruling's terms on its line; Claude answers it in this run.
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
