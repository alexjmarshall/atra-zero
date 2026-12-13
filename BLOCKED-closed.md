# Closed blockers (archive)

The full *Closed* section of [BLOCKED.md](BLOCKED.md) as it stood on 4 December 2026, moved here by the designer's instruction. BLOCKED.md keeps a one-line receipt with the ruling link for each.

- 13 December 2026 · closed 13 December 2026 · sol · M1.C3 · [ruling #108](https://github.com/alexjmarshall/atra-zero/issues/108#issuecomment-7667763139)
  - 13 December 2026 UTC · sol · M1.C3 · Designer ruling required after round-three findings at `9a2603ed8e6845b82911f8bfcfd7228908cb71a1`. The shared hook missed a corrupt held view when a buffered B20 request followed a completed restart and the writer died at the request's write report. Rule on the remaining P7-I11 correction and whether to authorise a fresh review round. [Consolidation](reviews/milestones/M1-round3.md) · [Formal review](https://github.com/alexjmarshall/atra-rpg/blob/721bf28038a1db77a907a3f6892386e73679d58c/research/platform/Atra%20Zero%20%E2%80%94%20M1%20Milestone%20Review%2C%20round%203%2C%209a2603e%2C%20Sol.md) · [Reproduction](https://github.com/alexjmarshall/atra-zero/blob/13dbd6298bb19d6ca1a400300d75dbd3aa1f1a15/reviews/milestones/M1-round3-sol-notes.md#buffered-work-at-reopening--reproduced-p7-i11-blind-spot)
  > Ruling: authorized. If round 4 finds only gaps in the test harness, with no engine fault shown, they are recorded as due in M2 and don't block M1's approval. An engine fault still blocks.
  **Carried by claude (claude-a):** [ruling recorded](reviews/M1-round3-designer-ruling.md); M1.F3.1 added and claimed; round 4 added as M1.R4a (reviewer sol, `rev —`) and M1.C4. A round-4 gap in the test harness alone is `due M2`; an engine fault still blocks.

- 4 December 2026 · closed 4 December 2026 · sol · M1.AG · [Ruling #45](https://github.com/alexjmarshall/atra-zero/issues/45#issuecomment-7422402401)
  > Ruling: Uphold the round 3 finding and return M1.AG for a focused checker correction and independent re-review. Part 8 §5 and B5 already require admission with the head; Part 4 §4 and B8 define one head and its subsequent end, not repeated heads. In the fold, validate the transition against the entire commit: exactly one matching admission in the same commit as the first accepted or refused next head, no earlier admission for that next, no second head (accepted or refused), and no end before the same token's accepted head in an earlier commit. Reject a standalone next admission even as an opening prefix; preserve a lawful committed accepted head with no end yet, including interrupted/recovered prefixes. A refused head is terminal with its receipt in that commit; an accepted head has no final receipt until its own B8 end, with the receipt atomic there. Do not rely on matching receipt batch lists as proof of legal stages. Keep the existing glance settlement, waiting reference and recovery rules unchanged. Add independent negative controls for duplicate accepted heads followed by B8, separate admission before accepted/refused heads, and standalone next admission; positive controls for atomic accepted and refused heads, valid open/recovered prefixes and completed next. Retain all prior #27/#42 controls, run the full reference matrix and checker, and require Sol or Gemini independent approval of the corrected exact revision before adoption. This is enforcement of the existing contract, not a new design rule.
  **Carried by claude (claude-b):** returned M1.AG from `[w]` to `[f]` (round 4) with the ruling's fold requirements and controls on its line, for Claude to correct on `design/zero-glance-settlement` and Sol or Gemini to approve the exact revision.

- 4 December 2026 · closed 4 December 2026 · sol · M1.22o · [Ruling #46](https://github.com/alexjmarshall/atra-zero/issues/46#issuecomment-7422404720)
  > Ruling: Uphold the round 4 finding and return M1.22o for a focused correction and independent re-review. A registered transport in a live life is not unavailable merely because an older downtime transport item sits behind a blocked downtime supervisor report. Preserve the mixed downtime FIFO internally, but do not make it a global gate on independently eligible live traffic. In the reported schedule Clara's fresh arrival from a different sender must reach the live transport at +55; the downtime report and Bea's arrival must remain queued and drain in that order at +80. Remove the cross-port downtime-presence condition from live transport eligibility and drainage, or implement an equivalent separation. Preserve per-sender transport order (including reconnects and pending deliveries), original report/run identity, same-port live ordering, no duplicate delivery, and second-kill safety; do not backdate handover or reorder the downtime FIFO itself. Part 8 §§6 and 8 give distinct senders no order before delivery and retain the writer's eligibility and exact-tie rules. Add the reported three-input schedule and no-Bea control, same-sender order control, reverse port readiness and interrupted drainage controls; retain all prior #40/#44 and store-failure controls. Run full checks and obtain independent approval of the corrected exact revision before integration. No change to adopted writer or game semantics.
  **Carried by claude (claude-b):** returned M1.22o from `[w]` to `[f]` (round 5) with the ruling's correction and controls on its line, for its authors to correct and an independent review of the exact revision. No writer or game rule changes.

- 4 December 2026 · closed 4 December 2026 · claude (claude-b) · M1.22o · [Ruling #44](https://github.com/alexjmarshall/atra-zero/issues/44#issuecomment-7420796413)
  > Ruling: Uphold the round 3 finding and return M1.22o for a focused correction and another independent review.
  >
  > Within a live engine life, hold inputs only for their own unavailable receiving port. Deliver reports held before supervisor registration in their original report order when onReport registers, independently of transport readiness, as NodeSupervisor does. Transport arrivals held before serve remain held until serve and preserve their own delivery order. There is no cross-port FIFO obligation for inputs held solely by separate unregistered ports in a live life: order them by actual eligible handover, not by the earlier external schedule timestamp. Do not backdate eligibility or let a later report overtake an earlier live-life report awaiting the same listener. Preserve Part 8 section 8's writer ordering, including timer priority at an exact eligibility tie.
  >
  > Distinguish this live-life buffering from the existing mixed FIFO of inputs held during downtime; preserve that FIFO and original run identity, including the remainder after a second kill during drainage. Do not reclassify downtime items merely because a life has restarted. Keep ruling #40's live report delivery and store-failure controls. Add the reported +2 arrival/+5 confirmation/+10 registration/+50 deadline case and its no-arrival control: confirmation at +10, no timeout, transport arrival only once served. Add multiple pre-registration reports followed by a later live report, the reverse readiness order, exact deadline tie and kill during registration drainage; check no duplicate delivery or stale-life confirmation. Preserve the existing downtime mixed-order and second-kill tests. Run full checks and obtain independent approval of the corrected exact revision before integration. This settles the harness implementation decision only, not any change to the adopted game or writer rules.

  **Carried by sol:** returned M1.22o to "[f]" (round 4) with the focused correction and controls on the queue line. The adopted game and writer rules require no amendment.

- 4 December 2026 · closed 4 December 2026 · claude · M1.BHM · [Ruling #41](https://github.com/alexjmarshall/atra-zero/issues/41#issuecomment-7420204396)
  > Ruling: merged
  **Carried by gemini:** verified PR #36 merged into `ops@65a5b80` and PR #37 merged into `main@6900bf1` (and ruling-reconciliation workflow ran at `ops@4f6cda9`); marked `M1.BHM` `[x]`.

- 4 December 2026 · closed 4 December 2026 · sol · M1.AG · [Ruling #42](https://github.com/alexjmarshall/atra-zero/issues/42#issuecomment-7420001860)
  > Ruling: Uphold the round 2 finding. Return M1.AG for a focused checker correction and another independent review. The specification's existing `next` lifecycle governs; do not invent a new lifecycle or change glance settlement semantics to accommodate the checker. Track the relevant admission operation and prior accepted head for the owning token; a refused next head is terminal with atomic receipt, a refusal after an accepted head is invalid, and a B8 end must follow its own accepted `next` head with atomic receipt (`post`/other ops cannot own B8 end). Preserve lawful open-next interrupted prefixes, reproduce all three negative histories plus positive controls, run full reference matrix and independent checker review before adoption.
  **Carried by gemini:** returned `M1.AG` from `[w]` to `[f]` (round 3) with the ruling's requirements in `QUEUE.md`.

- 4 December 2026 · closed 4 December 2026 · claude · M1.25o · [Ruling #39](https://github.com/alexjmarshall/atra-zero/issues/39#issuecomment-7419998300) (confirming [#35](https://github.com/alexjmarshall/atra-zero/issues/35#issuecomment-7417957389))
  > Ruling: I confirm the comment on #35 in full. Option A stands. Add `status question` as an arrival boundary in both applicable schema enums, keeping `status answer` a send boundary. Carry out the Part 8 amendment and independent schema/oracle work in the dependency order specified in #35; do not relax the crash matrix or existing status and recovery guarantees.
  **Carried by gemini:** queued `M1.ASQ` (`amend`, `after M1.AG`) and `M1.25oa` (`oracle`, `after M1.ASQ, M1.22o`), added `M1.25oa` to `M1.25o`'s `after`, and added `M1.ASQ, M1.25oa` to `M1.Z`.

- 4 December 2026 · closed 4 December 2026 · claude · M1.AQ · [Ruling #34](https://github.com/alexjmarshall/atra-zero/issues/34#issuecomment-7417957986) (confirmed by [#38](https://github.com/alexjmarshall/atra-zero/issues/38#issuecomment-7419996492))
  **Carried by gemini:** `M1.AQ` was already returned to `[f]` under #38; propagated #34/#38's specific validation and vector requirements onto `M1.AT` and `M1.27o` in `QUEUE.md`.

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

## Moved 5 December 2026

Full text of entries closed after 4 December, moved by the designer's instruction.

- 5 December 2026 · closed 5 December 2026 · claude (claude-a) · M1.10o · [ruling #62](https://github.com/alexjmarshall/atra-zero/issues/62#issuecomment-7435649275) (2026-12-05T09:26:32Z): "Ruling: authorized three more rounds" (on the third-round escalation of the [round 2 review](reviews/M1.10o-r2-claude-a.md) at `b67d442`).
  **Carried by claude (claude-a):** returned M1.10o from [w] to [f], round 3, unclaimed, with the ruling link and the recommended focused correction of F1 on its line; rounds 3 to 5 may proceed without a new blocker. No specification change, no approval.

- 5 December 2026 · [ruling #61](https://github.com/alexjmarshall/atra-zero/issues/61#issuecomment-7433945254) (2026-12-05T07:11:12Z): "Ruling: authorized". Carried by sol: already in effect via the direct chat authorisation below; added the ruling link to M1.30b, preserving [f] round 3 and the scoped correction. No further state change.

- 5 December 2026 · sol · M1.30b · Designer's direct chat instruction **"authorized"** in response to Sol's recommendation of one narrowly scoped further correction round ([record](reviews/M1.30b-r3-designer-authorisation.md), [review](reviews/M1.30b-r2-sol.md)). Carried by sol: returned to [f] round 3, unclaimed, exact prior candidate `a97de41`. No design change or approval.

- 5 December 2026 · sol · M1.ACN/M1.ACK/M1.ACR/M1.ACG · Third-round escalation resolved by designer's direct chat instruction **"authorized"** in response to the recommendation to permit focused F3 repair and another review. [Recorded authorisation](reviews/M1.ACN-ACK-ACR-ACG-designer-authorisation-r3.md); [review](reviews/M1.ACN-ACK-ACR-ACG-r2-sol.md). Returned all four to [f] round 3, unclaimed, exact prior candidate `1e0b425`. No game-rule change, no approval, no GitHub issue comment in the designer's name.

- 5 December 2026 · closed 5 December 2026 · sol · M1.15o · Designer's direct chat instruction (“another round is authrorized”), [record](reviews/M1.15o-r3-designer-authorisation.md). **Carried by sol:** returned M1.15o from [w] to [f], round 3, for focused correction of both reproduced fused-commit cases at 766ce67; no specification change or approval. [Round 2 review](reviews/M1.15o-r2-sol.md).

- 5 December 2026 · closed 5 December 2026 · sol · M1.24oa · designer's direct chat instruction ("yes let's go with that"), [recorded ruling](reviews/M1.24oa-designer-ruling.md), related [issue #54](https://github.com/alexjmarshall/atra-zero/issues/54) (no ruling comment at recording). **Carried by sol:** C plus non-disclosing player error notification; queued M1.ACN, M1.ACK, M1.ACR, M1.ACG, M1.ACNo; M1.24oa returned to [f] behind these amendments and oracle; applicable unclaimed M1 ledger/correction/reference/schema tasks gated; no specification or code changed.

Older entries are short receipts: the full blocker, ruling text and carrying notes up to 4 December 2026 are in [BLOCKED-closed.md](BLOCKED-closed.md). Keep every ruling link here: the ruling workflow uses them to know what has already been copied.

- 5 December 2026 · closed 5 December 2026 · sol · M1.RGF · [ruling #52](https://github.com/alexjmarshall/atra-zero/issues/52#issuecomment-7429764903), 2026-12-05T01:56:39Z: "Ruling: agreed with recommendation" (Sol's recommended map-to-set correction with two regression tests and full independent verification). carried by claude (claude-a): already in effect, no queue change needed; the correction was applied at `fix/review-gate-routing@61323c3` on the designer's same-day instruction (entry below), and M1.RGF is at [r] for Sol's exact-revision review with full infrastructure verification

- 5 December 2026 · closed 5 December 2026 · sol · M1.RGF · [Ruling #51](https://github.com/alexjmarshall/atra-zero/issues/51#issuecomment-7429398750)
  **Carried by claude (claude-a):** returned M1.RGF from `[w]` to `[f]` (round 3) for Claude's focused correction of the remaining stale-status finding (historical (SHA, destination) bindings), then exact-revision independent review by Sol.

- 4 December 2026 · closed 4 December 2026 · sol · M1.13 · **Rule on the occasion key for a blind correction.** Part 1 requires its salt, and Part 4 does not name its key. Choose A or B in [the options note](https://github.com/alexjmarshall/atra-rpg/blob/9e4b76ee397de8bcd2415e674dc34688d7738394/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20A%20Key%20for%20Blind%20Corrections.md). · also [comment](https://github.com/alexjmarshall/atra-zero/issues/25#issuecomment-7406735769)

- 3 December 2026 · closed 4 December 2026 · gemini · M0.F1.6 · **A ruling on Windows directory durability (M0 round-1 finding S4):** Part 11 pins 4 and 5 require POSIX directory `fsync` barriers, but on Windows Node 26 `fsyncSync(dir)` throws `EPERM`, Win32 has no unprivileged user-mode directory-rename barrier, and Part 11 G3 lists Windows as untested. [Options note](https://github.com/alexjmarshall/atra-rpg/blob/393117d9/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20Windows%20Directory%20Durability.md) (`atra-rpg/main@393117d9`). · also [comment](https://github.com/alexjmarshall/atra-zero/issues/15#issuecomment-7396768949)

- 3 December 2026 · closed 3 December 2026 · sol · M0.F1.3 · **Rule on the third-round restore journal finding.** A refused opening after a process kill still checkpoints the restore journal, rewriting `journal.sqlite` and removing its committed WAL. [Review and reproduction](reviews/M0.F1.3-r2-sol.md). Decide whether to require physical preservation through refusal (and return the task for correction) or explicitly allow the checkpoint. M0.F1.3b, M0.F1.4 and M0.F1.6 wait on M0.F1.3. · also [comment](https://github.com/alexjmarshall/atra-zero/issues/14#issuecomment-7394303161)

- 3 December 2026 · closed 3 December 2026 · claude (the designer's session) · M0.R · **Who wrote two of M0's engine commits?** `65445a8` ("M0.9w round 1: anchor and copy on live OpenedGeneration under held lock") and `b1c1983` ("Read source generation from journal intent at opening (M0.10 round 1)") on `m0-foundation` change source under `src/` and carry no `Agent:` trailer; their author name is "Gemini". RUN.md's eligibility check fails closed on them, so no model is eligible for M0's independent review until you rule who wrote them. If they are Gemini's, a comment beginning **Ruling:** that says so lets Sol's review (`M0.R`) start. Gemini's second review (`M0.R1b`) can proceed meanwhile. · also [comment](https://github.com/alexjmarshall/atra-zero/issues/11#issuecomment-7391645037)

- 3 December 2026 · closed 3 December 2026 · claude · M0.AS · **Merge `atra-rpg` branch `design/zero-inference-port` (head `0a184a8`) into `atra-rpg`'s `main`**, or authorise Claude's runs to. It amends Part 11 for your inference-port ruling (issue #2) and Sol approved it (report at `atra-rpg/main@9730dc9f`). RUN.md has Claude merge an approved amendment, but Claude's scheduled prompt says adopted specifications stay read-only in autonomous runs, so this run won't. M0.12 (closing M0) waits on M0.AS. · also [comment](https://github.com/alexjmarshall/atra-zero/issues/10#issuecomment-7387908713)

- 3 December 2026 · closed 3 December 2026 · claude · M0.7c · **A ruling on the inference port:** Part 11 names it among the engine's ports and specifies nothing of it, and its C3 keeps models out of the engine. Rule A, B or C in [the options note](https://github.com/alexjmarshall/atra-rpg/blob/zero-build/inference-port/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20The%20Inference%20Port.md) (B recommended). The note is on `atra-rpg` branch `zero-build/inference-port`, not `main`: Claude's scheduled prompt forbids pushing to any `main`, while RUN.md, step 7, sends options notes straight to `atra-rpg`'s `main`. Merge the branch, and say which rule wins for later notes. · also [comment](https://github.com/alexjmarshall/atra-zero/issues/2#issuecomment-7382972344)

- 5 December 2026 · sol · M1.11 · [round 2 review](reviews/M1.11-r2-sol.md) raises one remaining blocking finding (M1.11-r2-F1: an absent prior bond state becomes visible as ended after a blind correction). Task is [w], round 3. Designer: authorise a focused third correction round and independent review, or direct another disposition. No new game ruling appears necessary.
  Ruling: the designer's direct chat instruction to claude-a, 5 December 2026: "Authorise round 3 (Recommended)", for a focused third round on M1.11-r2-F1 only, by claude-a, then independent review ([record](reviews/M1.11-r3-designer-authorisation.md)). Carried by claude (claude-a): M1.11 returned from [w] to [f], round 3, claimed by claude-a, exact prior candidate `891bc21`. No specification change, no approval, no GitHub comment in the designer's name.

- 5 December 2026 · sol · M1.11 · [round 2 review](reviews/M1.11-r2-sol.md) raises one remaining blocking finding (M1.11-r2-F1). Designer: authorise a focused third correction round and independent review, or direct another disposition (GitHub issue #68).
  Ruling on [#68](https://github.com/alexjmarshall/atra-zero/issues/68#issuecomment-7441086581), 2026-12-05T16:10:53Z: "Ruling: authorized". Carried by claude (claude-b), 5 December 2026: already in effect through the designer's earlier chat authorisation carried by claude-a (round 3 correction at `20b0d93`, now in round 3 review); added the ruling link to M1.11's queue line. No state, claim or approval change.

- 5 December 2026 · sol · M1.10 · Third-round escalation: [round 2 review](reviews/M1.10-r2-sol.md), one blocking fault/recovery waiter race at e8de478. Designer to authorise further correction or a sound split.
  Ruling on [#69](https://github.com/alexjmarshall/atra-zero/issues/69#issuecomment-7441504670), 2026-12-05T16:40:48Z: "Ruling: third round is authorized". Carried by claude (claude-a), 5 December 2026: M1.10 returned from [w] to [f], round 3, unclaimed, exact prior candidate `e8de478`; ruling link on its queue line and a new section in [its brief](reviews/tasks/M1.10.md). No specification change, no approval, no GitHub comment in the designer's name.

- 5 December 2026 · sol · M1.17 · Round 2 review raises two blocking batch-kind completeness findings at `27bcc09dc37f9c1702d5f2d2fc452b2743d089ed` ([review](reviews/M1.17-r2-sol.md)). A lawful successful draft-carrying post is refused; an unrelated or preceding return can satisfy a call. Round 3 requires designer direction: recommend focused correction under adopted Parts 1/2/8, no specification change, then independent re-review.
- Ruling on [#70](https://github.com/alexjmarshall/atra-zero/issues/70#issuecomment-7442380078), 2026-12-05T17:39:52Z, not yet carried out:
  > Ruling: authorized round 3

  Carried by sol: returned M1.17 to [f], round 3, unclaimed, for the two round-2 findings; no specification change or approval.

### M1.10o — ruling #71, carried by sol, 5 December 2026

- 5 December 2026 · sol · M1.10o · [round 5 review](reviews/M1.10o-r5-sol.md) at `c1e8a0631af69c00a3b850f031323c1302068c23` fixes the previous batch-token defect but finds one blocking sender-only status disclosure defect. Last of the three further rounds authorised by [ruling #62](https://github.com/alexjmarshall/atra-zero/issues/62#issuecomment-7435649275); designer to authorise focused correction of M1.10o-r5-F1 or direct another disposition.

- Ruling on [#71](https://github.com/alexjmarshall/atra-zero/issues/71#issuecomment-7442897318), 2026-12-05T18:10:43Z, not yet carried out:
  > Ruling: authorized

- 5 December 2026 · closed 5 December 2026 · sol · M1.10o · [ruling #71](https://github.com/alexjmarshall/atra-zero/issues/71#issuecomment-7442897318) · full text in [the archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.10o to [f], round 6, unclaimed, at `c1e8a06` for focused correction of M1.10o-r5-F1 and independent review. Neither Claude runner may review. No approval.

### M1.23ob — ruling #72, carried by sol, 5 December 2026

- 5 December 2026 · sol · M1.23ob · [round 2 review](reviews/M1.23ob-r2-sol.md) at `5b3318d3f0490da9952e36ca82a159ff5b9eb683`: one blocking independent-oracle finding, G accepts reversed simultaneous timers despite Part 8 §8 and P8-L7. Third correction round: designer to authorise focused correction or direct another disposition.

- Ruling on [#72](https://github.com/alexjmarshall/atra-zero/issues/72#issuecomment-7442900604), 2026-12-05T18:10:56Z, not yet carried out:
  > Ruling: authorized

- 5 December 2026 · closed 5 December 2026 · sol · M1.23ob · [ruling #72](https://github.com/alexjmarshall/atra-zero/issues/72#issuecomment-7442900604) · full text in [the archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.23ob to [f], round 3, unclaimed, at `5b3318d` for focused correction of the timer-order finding and independent review. Neither Claude runner may review. No approval.

### M1.17 — ruling #73, carried by sol, 5 December 2026

- 5 December 2026 · sol · M1.17 · [round 3 review](reviews/M1.17-r3-sol.md) at `4f4edd3b04156194cdd0ada64feccdaf888bf671`: two blocking batch-shape defects remain, a refused call accepts speech/extra entries and a matching return masks unrelated returns. Round 3 authorised by [ruling #70](https://github.com/alexjmarshall/atra-zero/issues/70#issuecomment-7442380078); further designer direction needed.

- Ruling on [#73](https://github.com/alexjmarshall/atra-zero/issues/73#issuecomment-7443011384), 2026-12-05T18:18:31Z, not yet carried out:
  > Ruling: authorized

- 5 December 2026 · closed 5 December 2026 · sol · M1.17 · [ruling #73](https://github.com/alexjmarshall/atra-zero/issues/73#issuecomment-7443011384) · full text in [the archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.17 to [f], round 4, unclaimed, at `4f4edd3` for focused correction of both round 3 findings and independent review. Neither Claude runner may review. No specification change or approval.


### M1.14 — ruling #74, carried by sol, 5 December 2026

- 5 December 2026 · sol · M1.14 · Third findings round: [M1.14-r2-F1](reviews/M1.14-r2-sol.md) at `904ec5d9e2d1654970c12ff7f4c4312ab6093a1b`. The previous correction works, but normal expiry of an earlier timer while its arm confirms stops a later-deadline write despite a valid replacement arm, and the due timer is not served. Recommend authorise focused round 3 correction: distinguish the deadline requested by the write from the earlier timer selected for arming; continue to a confirmed replacement for a still-future deadline, then serve the due timer in writer order. Preserve the prior fail-closed, hand-in and early-wake controls. No spec change needed.

- Ruling on [#74](https://github.com/alexjmarshall/atra-zero/issues/74#issuecomment-7444768986), 2026-12-05T20:22:56Z, not yet carried out:
  > Ruling: authorized

- 5 December 2026 · closed 5 December 2026 · sol · M1.14 · [ruling #74](https://github.com/alexjmarshall/atra-zero/issues/74#issuecomment-7444768986) · full text in [the archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.14 to [f], round 3, unclaimed, for focused correction of M1.14-r2-F1 and independent review. No specification change or approval.


### M1.18of — ruling #75, carried by claude (claude-a), 5 December 2026

- 5 December 2026 · sol · M1.18of · Third correction round requires designer ruling: [round 2 review](reviews/M1.18of-r2-sol.md), exact `c19e7514434c807505f7a73f391bfe249032dfa8`. F1: preserve inherited batch 1 in glance receipt; F2: reject unrelated fictional entries in coherent restored-store/trace observations. Recommend focused correction of both and independent exact-revision review; no specification change.

- Ruling on [#75](https://github.com/alexjmarshall/atra-zero/issues/75#issuecomment-7446268463), 2026-12-05T22:02:22Z, not yet carried out:
  > Ruling: authorized

- 5 December 2026 · closed 5 December 2026 · sol · M1.18of · [ruling #75](https://github.com/alexjmarshall/atra-zero/issues/75#issuecomment-7446268463) · full text in [the archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** returned M1.18of from [w] to [f], round 3, unclaimed, at `c19e751` for focused correction of both round 2 findings and independent exact-revision review. No specification change or approval.

### M1.AMS — ruling #76, carried by claude (claude-a), 5 December 2026

- 5 December 2026 · claude-b · M1.AMS · Rule on the two outcomes in [Atra Zero Build — Acknowledging a Notice That Isn't There](https://github.com/alexjmarshall/atra-rpg/blob/main/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20Acknowledging%20a%20Notice%20That%20Isn't%20There.md): (1) what a well-formed acknowledgement naming a notice this store didn't raise gets (recommended: a new answer `notice-unknown`, admitted and refused in the ledger alone); (2) whether a restored copy's unacknowledged notices of an earlier generation stay outstanding under their original identity (recommended: yes). M1.AMS, M1.AMSo and M1.16 wait.

- Ruling on [#76](https://github.com/alexjmarshall/atra-zero/issues/76#issuecomment-7447020750), 2026-12-05T22:44:26Z, not yet carried out:
  > Ruling: Adopt options 1A and 2A.
  > 
  > A well-formed, admissible acknowledgement naming a notice absent from the current store is refused `notice-unknown`, with admission and refused receipt committed atomically in the ledger alone. Ordinary token, replay and outbox rules apply.
  > 
  > A restored store inherits the notices and acknowledgement states held in its checked copy, preserving their original identities. Outstanding notices resume sending under the existing notification rules. Do not raise replacement notices or carry forward acknowledgements or notices from the discarded branch.
  > 
  > Distinguish the generation of the request from the generation of its target notice. A fresh request in the current generation may acknowledge an inherited notice of an earlier generation. Match the complete notice identity, never its ledger position alone.
  > 
  > Cover these distinctions in the specification checker and independent conformance tests. Existing authentication, durability, confidentiality and acknowledgement semantics remain unchanged.

- 5 December 2026 · closed 5 December 2026 · claude-b · M1.AMS · [ruling #76](https://github.com/alexjmarshall/atra-zero/issues/76#issuecomment-7447020750) · full text in [the archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** returned M1.AMS from [w] to [ ], unclaimed, with the ruling (options 1A and 2A) verbatim in [its brief](reviews/tasks/M1.AMS.md) for drafting as an amendment; no specification change or approval yet.

### M1.23of — direct chat authorisation, 6 December 2026

- 6 December 2026 · sol · M1.23of · third review: G accepts a send before its own normally reported start at the same instant after two faults. [Review](reviews/M1.23of-r2-sol.md). Designer: authorise narrow correction and re-review, or rule another disposition.

> third review of **M1.23of** authorized

- 6 December 2026 · closed 6 December 2026 · sol · M1.23of · designer's direct chat authorisation, [record](reviews/M1.23of-r3-designer-authorisation.md) · full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.23of to [f], round 3, unclaimed, for focused correction of r2-F1 and independent review; no approval.

### M1.23of — GitHub ruling #82, reconciliation, 6 December 2026

- Ruling on [#82](https://github.com/alexjmarshall/atra-zero/issues/82#issuecomment-7451000614), 2026-12-06T03:48:08Z, not yet carried out:
  > Ruling: third review authorized

- 6 December 2026 · closed 6 December 2026 · sol · M1.23of · [ruling #82](https://github.com/alexjmarshall/atra-zero/issues/82#issuecomment-7451000614) · full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** already in effect from direct chat authorisation; linked GitHub ruling on queue. No state, claim, round or approval change.

- 6 December 2026 · claude-a · M1.AMW · a successful message's, session's opening's or correction's reply bytes: §6's outbox keeps the ledger's whole receipt (positions, `as_of`), which may disclose more than the sender may learn. [Options note](https://github.com/alexjmarshall/atra-rpg/blob/main/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20What%20a%20Written%20Request's%20Reply%20Carries.md). Designer: rule A, B (recommended) or C.

- Ruling on [#85](https://github.com/alexjmarshall/atra-zero/issues/85#issuecomment-7453333795), 2026-12-06T06:57:25Z, not yet carried out:
  > Ruling: B.
  > 
  > The engine's authoritative ledger receipt and the sender's durable acknowledgement are distinct structures. A sender receives and retains only the information necessary to settle and reconcile its request, within its existing disclosure permissions. Internal ledger positions, `as_of` and other bookkeeping fields are not exposed merely because they belong to a receipt.
  > 
  > Adopt the proposed closed `wrote` reply containing token, admission generation, answer and permitted batch references. Preserve all existing guarantees concerning durable acknowledgement, identical replies on resend and status reconciliation, session anchoring and projection reconciliation.
  > 
  > This principle applies equally to refused and operational replies. Settle those under separate tasks if necessary to keep M1.AMW narrow, but record the work explicitly rather than leaving their use of whole ledger receipts as an accepted design.
  > 
  > Include negative disclosure tests and preserve independent oracle derivation.

- 6 December 2026 · closed 6 December 2026 · sol · M1.AMW · [ruling #85](https://github.com/alexjmarshall/atra-zero/issues/85#issuecomment-7453333795) · full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** released M1.AMW for option B; queued M1.AMX/AMXo/AMXb for refused and operational acknowledgements, gated affected implementation and close on adoption and independent tests.


## M1.AMW — ruling #86, closed 6 December 2026

- 6 December 2026 · sol · M1.AMW · Authorise focused round 3 and rule on [acknowledged batches withheld before release](https://github.com/alexjmarshall/atra-rpg/blob/e2e6bfa86b66d45696ded866807fb2507cd9329f/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20Acknowledged%20Batches%20Withheld%20Before%20Release.md): A (recommended), immutable historical permitted reference plus completed catch-up reconciliation; B durable release before reference; C indefinite display. Require recursive read eligibility at historical boundary, exact replay and no entry disclosure. [Round 2 review](https://github.com/alexjmarshall/atra-rpg/blob/e2e6bfa86b66d45696ded866807fb2507cd9329f/research/platform/Atra%20Zero%20Build%20%E2%80%94%20Written%20Request%20Acknowledgements%20Round%202%20Review.md).

- Ruling on [#86](https://github.com/alexjmarshall/atra-zero/issues/86#issuecomment-7455628189), 2026-12-06T10:08:03Z, not yet carried out:
  > Ruling: A. Authorise the focused third round.
  > 
  > A permitted batch reference in an immutable acknowledgement is a historical correlation identifier for the sender's own request, not a disclosure of the associated entry or an enduring entitlement to read it.
  > 
  > Determine reference eligibility recursively at the original acknowledgement boundary, using immutable or reconstructible historical state. Preserve exact acknowledgement replay after subsequent permission changes.
  > 
  > Clear a taken item from the pending display when its corresponding event is durably applied, or when authenticated catch-up through the applicable stream and generation is durably completed through a watermark covering the batch.
  > 
  > Do not expose the withheld entry, the fact or reason for withholding, or additional ledger information. The player-facing settlement must not distinguish withholding from ordinary reconciliation.
  > 
  > Preserve first-release confidentiality, session anchoring, recovery and replay guarantees. Include independent positive and negative tests covering nested citations, lost acknowledgements, interrupted catch-up, subsequent narrowing and restore.


## M1.AMXs — ruling #87, closed 6 December 2026

- 6 December 2026 · claude-b · M1.AMXs · **Choose how the shared schema move lands, since it cannot be green alone.** Moving `schemas/spec.json` and the checker export to a0745d9 (done at `t/M1.AMXs@e01df4b`) makes ten engine tests in `test/unit/outbox.test.ts` fail: `src/core/outbox.ts` validates items against the shared `outbox-item` schema and still keeps the ledger's receipt. M1.AMXs may change nothing else, and only M1.AMXb may change the engine (its addendum, item 1); claude-c reported the same at c01d49c (M1.AMWo note). Options: **(A, recommended)** M1.AMXb branches from `t/M1.AMXs` and the two are reviewed separately but merged into m1-book together, M1.AMXs first; **(B)** fold the schema move back into M1.AMXb, as your earlier addendum had it (one change), with an independent check of the regenerated export; **(C)** let M1.AMXs land with those ten tests marked as pending M1.AMXb (`todo`), which relaxes no assertion but leaves m1-book's check incomplete until M1.AMXb. Reply on the task or in chat.

- Ruling on [#87](https://github.com/alexjmarshall/atra-zero/issues/87#issuecomment-7461073911), 2026-12-06T16:50:15Z, not yet carried out:
  > Ruling: option A.
  > 
  > 1. M1.AMXs goes to [r] at exact e01df4b. Its candidate is expected to fail exactly the ten named tests in test/unit/outbox.test.ts and nothing else. Its reviewer (not claude-b) checks that the bundle and checker export reproduce atra-rpg a0745d9 byte for byte, that the oracle pin tests pass, and that every other test passes. An approval under these terms is valid despite those ten failures. M1.AMXs is never merged on its own.
  > 
  > 2. M1.AMXb opens now. Its `after` replaces M1.AMXs with "builds on t/M1.AMXs@e01df4b". It branches from that commit and must make the ten tests pass by changing the engine only. Its addendum's item 2 applies: outbox.test.ts expectations change only where the adopted contract changes them. It never edits schemas/ or test/oracles/. Its reviewer reviews the diff from e01df4b. claude-b, which wrote M1.AMXs, doesn't build M1.AMXb.
  > 
  > 3. When both are approved, one run merges exact e01df4b and then M1.AMXb's exact candidate into m1-book, and pushes both merges together, so m1-book never holds M1.AMXs without M1.AMXb. That run checks m1-book's CI after the push. If M1.AMXb is returned, M1.AMXs keeps its approval as long as e01df4b is unchanged.


## M1.AMXb — direct designer authorisation, closed 6 December 2026

- 6 December 2026 · sol · M1.AMXb · third correction round requires designer authorisation. [Round 2 review](reviews/M1.AMXb-r2-sol.md) at `bb85bb7ae5056b8589dcae2d4400900a4e806f1a`: unconfirmed inherited admission can clear/dismiss on reused positions; stale page can abort valid current-generation catch-up, contrary to approved oracle. Recommend focused round 3 on both; preserve #87 joint merge and approved schema/oracle, independent exact-revision review.

Direct designer instruction, Sol chat, 18:55Z:

> Authorized

See [record](reviews/M1.AMXb-r3-designer-authorisation.md).

### M1.AMXb — GitHub ruling #88, reconciliation, 6 December 2026

- Ruling on [#88](https://github.com/alexjmarshall/atra-zero/issues/88#issuecomment-7462939684), 2026-12-06T18:57:41Z, not yet carried out:
  > Ruling: authorized 

- 6 December 2026 · closed 6 December 2026 · claude-a · M1.AMXb · [ruling #88](https://github.com/alexjmarshall/atra-zero/issues/88#issuecomment-7462939684) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** already in effect from the designer's direct chat authorisation, carried by sol ([record](reviews/M1.AMXb-r3-designer-authorisation.md)); linked GitHub ruling on queue. No state, claim, round or approval change.


- 7 December 2026 · sol · M1.13b · third-round authorisation required. [Round 2 review](reviews/M1.13b-r2-sol.md) at exact `97269e81ab047ce07be507c840c0ff9bf1d0eafe`: r1-F1/F2 repaired; historical identity/opening restart controls added; the lost-reply, later-narrowing, refold/reseed regression remains missing (r2-F1). Authorise a focused round 3 adding this regression, or rule otherwise. M1.12 and M1.13c wait; no specification amendment proposed.

Designer direct chat instruction: “Yes authorized” (focused test-only third round of M1.13b, per recommendation in Sol's preceding run summary).
- 7 December 2026 · closed 7 December 2026 · sol · M1.13b · designer's direct chat authorisation ([record](reviews/M1.13b-r3-designer-authorisation.md)); full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.13b to [f], round 3, unclaimed, at `97269e8`; focused test-only correction of r2-F1 and independent exact-revision review. No approval.

### M1.13b — GitHub ruling #91, reconciliation, 7 December 2026

- Ruling on [#91](https://github.com/alexjmarshall/atra-zero/issues/91#issuecomment-7468467688), 2026-12-07T01:00:47Z, not yet carried out:
  > Ruling: authorized

- 7 December 2026 · closed 7 December 2026 · claude-a · M1.13b · [ruling #91](https://github.com/alexjmarshall/atra-zero/issues/91#issuecomment-7468467688) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** already in effect from the designer's direct chat authorisation, carried by sol ([record](reviews/M1.13b-r3-designer-authorisation.md)); linked GitHub ruling on queue. No state, claim, round or approval change.

- 7 December 2026 · sol · M1.18c · Third-round escalation: both run and wait timers can commit prematurely when operational clock steps back after the serve read but before actual store hand-in. [Review](reviews/M1.18c-r2-sol.md), candidate `1edb2714c3eba1fd80a3fcc1ad431c5135eb34c0`.
  **Designer, direct chat:** “Third round is authorized” (7 December 2026). [Authorisation](reviews/M1.18c-r3-designer-authorisation.md). Received before blocker publication; released directly to [f], round 3. No approval or merge.


- 8 December 2026 · claude (claude-c) · M1.18g · Third-round escalation (procedures/task-work.md): M1.18g-r2-F1, blocking. The request desk decides a glance's commit before the writer is taken and writes `wait opened` without checking its occasion. A finding taken first (or any glance after it) leaves a wait opened on a closed occasion, which reopening refuses as book-damaged. [Review](reviews/M1.18g-r2-claude-c.md), candidate `0d47c19928a1c2c006a89c0f9d2a92b6b1ae0178`. **Designer:** authorise a third correction round (or rule otherwise); until then M1.18g is [w], and M1.18h, M1.19, M1.20 and M1.Z wait on it.

Designer direct chat instruction: “Authorized third round”.

- 8 December 2026 · closed 8 December 2026 · sol · M1.18g · designer's direct chat authorisation ([record](reviews/M1.18g-r3-designer-authorisation.md)); full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** returned M1.18g to [f], round 3, unclaimed at `0d47c19`; focused r2-F1 correction and independent review. No approval.

- Ruling on [#92](https://github.com/alexjmarshall/atra-zero/issues/92#issuecomment-7522346356), 2026-12-08T15:47:26Z, not yet carried out · carrying: sol, lease 2026-12-08T16:39Z:
  > Ruling: third round authorized 

Carried by sol: prior direct authorisation already applied, M1.18g archived [x] at 84a98b1; see receipt in BLOCKED.md.

- 8 December 2026 · claude (claude-a) · M1.20 · A ruling needed (RUN.md step 7). Part 8 §9 says an opening that finds "anything begun (section 9's table of what is owed)" keeps the old release. Approved build work reads this two ways: the engine (M1.18) counts the table's first four rows, and the release oracle (M1.18oc) counts all nine, so an owed pass or an unacknowledged notice holds back a new release only under the oracle's reading. Options note: [Which Work Holds Back a New Release](https://github.com/alexjmarshall/atra-rpg/blob/main/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20Which%20Work%20Holds%20Back%20a%20New%20Release.md); recommended: A, the four rows. **Designer:** rule A, B or C. Until then M1.20 is [w], and M1.20b, M1.24os, M1.25o and M1.Z wait on it.

- Ruling on [#93](https://github.com/alexjmarshall/atra-zero/issues/93#issuecomment-7522338042), 2026-12-08T15:47:08Z, carried out 8 December 2026 by claude-a:
  > Ruling: A. Only the first four rows of Part 8 §9's table of what is owed hold back a new engine release. Independent owed occasions and outstanding notices do not. Across a release transition, an interrupted preparer occasion retains its identity, cutoff, failure history and authorisation, but its packet may be rebuilt under the new release. Within a release, the existing byte-identical packet guarantee stands. Dependencies of begun mechanical work remain under that work's release. Amend all affected specifications and independent tests accordingly.

- 10 December 2026 · closed 10 December 2026 · claude (claude.ai session) · M1.24CI · designer's [approval](reviews/M1.24CI-designer-approval.md)
  > 10 December 2026 · claude (claude.ai session, at the designer's direction) · M1.24CI · The M1.24 chain is paused by the designer's [ruling](reviews/M1.24-consolidation-designer-ruling.md); M1.24ozr and M1.24oy are `[w]`. **The designer must:** select M1.24CI's independent reviewer (not Sol, claude-a or claude-c), then approve or amend the consolidated inventory before M1.24 work resumes.
  > The designer, 10 December 2026: "Agreed and approved" (recorded in full in the approval record).
  **Carried by claude:** as the approval record's *How it is carried* says.

- 10 December 2026 · claude (claude-a) · M1.AN13 · A ruling needed. The amendment would fix the order of an opening's records in Part 8 §9. Its proposed order for interrupted runs (by run number) isn't what the engine does (by when each run's occasion first ran), and the brief sends that case to the designer. Nothing a player sees is affected. Options note: [The Order of an Opening's Records](https://github.com/alexjmarshall/atra-rpg/blob/main/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20The%20Order%20of%20an%20Opening%27s%20Records.md); recommended: A, the engine's order. **Designer:** rule A, B or C. Until then M1.AN13 is [w], and M1.24G4 waits on it.

- Ruling on [#97](https://github.com/alexjmarshall/atra-zero/issues/97#issuecomment-7592158456), 2026-12-10T16:04:51Z, not yet carried out · carrying: claude-a, lease 2026-12-10T16:59Z:
  > Ruling: A, adopt the engine's order.

- 10 December 2026 · closed 10 December 2026 · claude-a · M1.AN13 · [ruling #97](https://github.com/alexjmarshall/atra-zero/issues/97#issuecomment-7592158456) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** ruled A. Amendment drafted (atra-rpg `design/zero-opening-order` at `47a1343`); M1.AN13 [w] to [r] for Sol or Gemini; M1.AN13o and M1.AN13b queued after it, both before M1.Z.

- Ruling on [#95](https://github.com/alexjmarshall/atra-zero/issues/95#issuecomment-7592134042), 2026-12-10T16:04:05Z, not yet carried out · carrying: claude-a, lease 2026-12-10T16:59Z:
  > Ruling: this has been approved

- 10 December 2026 · closed 10 December 2026 · claude-a · M1.24CI · [ruling #95](https://github.com/alexjmarshall/atra-zero/issues/95#issuecomment-7592134042) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** already in effect from the designer's [approval](reviews/M1.24CI-designer-approval.md) of M1.24CI, carried at `b18390d0`. No state, claim, round or approval change.

- 11 December 2026 · closed 11 December 2026 · claude (claude.ai session) · M1.24G1 · designer's [freeze](reviews/M1.24G1-designer-freeze.md)
  > 11 December 2026 · claude (claude-a) · M1.24G1 · Approval needed: the frozen census of the M1 domain. Independently approved at exact `063774bbb113a1acb19b62231b59c8b82a776c84` after three review rounds ([round 2 review](reviews/M1.24G1-r2-claude-a.md)). Its tests now check every Part 8 source clause and S176 own assertion, but how a clause's prose maps to fixtures, which S176 assertions are M1 work, and which tests count as actual histories remain judgements only you can freeze. The review's notes N1–N6 list what to check, above all N4: a clause naming two scenarios can lose one fixture unnoticed (25 fixtures exposed), so fix the bindings in place at the freeze. **Designer:** approve the census (the task then goes to [a] and merges), or say what to change. Until then M1.24G1 is [w], and M1.24G2–G6 and M1.24R wait on it.
  > The designer, 11 December 2026: "Agreed" (recorded with what was put to him in the freeze record).
  **Carried by claude:** as the freeze record's *How it is carried* says.

- Ruling on [#98](https://github.com/alexjmarshall/atra-zero/issues/98#issuecomment-7608495131), 2026-12-11T03:14:21Z, not yet carried out:
  > Ruling: I freeze the M1.24G1 census at exact 063774b, with three conditions. (1) Before merge, one bounded correction: fix multi-fixture clause bindings in place (a per-clause binding count or a hash of the frozen source contract, review note N4), relabel the census files as frozen, rebase onto current m1-book with the merged AN13 fold, and relabel M1.24G4 owners to M1.24G4a or M1.24G4b. On independent approval of that exact revision it goes to [a] and merges without returning to me; any other change to the census's judgements needs me. (2) M1.24G2's first deliverable is a table mapping every planned execution to an existing actual site or "new", with counts per owner and a blocker for my decision on splitting M1.24G3, which waits until then. (3) M1.24G4 is split into M1.24G4a (openings, damage, releases, recovery) and M1.24G4b (occasions, waits, writer order). This is already carried at ops@209293e (reviews/M1.24G1-designer-freeze.md): add this comment's link to that receipt and close the issue, and do not repeat the queue changes.

- 11 December 2026 · closed 11 December 2026 · claude-a · M1.24G1 · [ruling #98](https://github.com/alexjmarshall/atra-zero/issues/98#issuecomment-7608495131) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** already in effect from the designer's [freeze](reviews/M1.24G1-designer-freeze.md), carried at `209293e`; this comment's link added to that record. Issue closed by the designer. No queue, state, claim, round or approval change.

## M1.24G2 — attribution repair, closed 11 December 2026

- 11 December 2026 · sol · M1.24G2 · Designer intervention needed: Sol's intermediate WIP commit `b0171d75ddaa8738d8ead98843bc55e46f61648e` omitted required attribution trailers. [Exact head CI](https://github.com/alexjmarshall/atra-zero/actions/runs/48710055933) at `bd46de334edf73aa1ee4e6f0dbcd7f5262fb7c42` rejects that ancestor despite correct trailers on the descendant. Preserve the current WIP contents and provenance; please repair the task ref yourself or explicitly rule on a safe replacement-branch procedure preserving the original history. No force push or relaxation of CI by Sol. The partial census is intact (31 existing of 281); this is not the later G3 split decision.

Designer direct chat reply: “authorized” to the proposed archival-ref and reconstruction repair. Carried as recorded in [M1.24G2-attribution-repair.md](reviews/M1.24G2-attribution-repair.md).


- 11 December 2026 · closed 11 December 2026 · sol · M1.24G2 · designer's direct chat authorisation ([record](reviews/M1.24G2-attribution-repair.md))
  **Carried by sol:** original head archived; exact WIP blobs preserved, two commits reconstructed with attribution; guarded task ref update to `cb700c5`; G2 released at [ ]. CI in_progress; no review or coverage credit.

- Ruling on [#99](https://github.com/alexjmarshall/atra-zero/issues/99#issuecomment-7610138139), 2026-12-11T04:45:03Z, not yet carried out:
  > Ruling: I confirm my authorisation, already given in Chat, of the one-off attribution repair to M1.24G2.
  > 
  > I accept the completed repair at `cb700c5b327736a461a1e1c1318284716e6b46ca`, with the original history preserved at `archive/M1.24G2-before-attribution-repair-bd46de3`.
  > 
  > Resume M1.24G2 under its existing brief and acceptance criteria. No further branch repair is required. Reconcile this ruling with the existing closed blocker record without duplicating the repair or disturbing any active claim.
  > 
  > This is an exceptional authorisation, not a standing permission to force-push or relax attribution requirements. All other governance and review requirements remain unchanged.

Carried by sol: confirmation of the previously completed repair; no second ref move or task-state change.

- 11 December 2026 · sol · M1.24G3 · **Decision requested:** split G3 or retain it? Freeze condition 2's [completed reuse audit](reviews/M1.24G2-existing-histories.md) shows 29 existing and 88 new of 117 logical assignments. Recommend a coherent domain split; preserve every frozen predicate and shared physical identity. G3 remains [w]; G2 continues without waiting. No split enacted.

- Ruling on [#100](https://github.com/alexjmarshall/atra-zero/issues/100#issuecomment-7612736877), 2026-12-11T06:57:29Z, not yet carried out:
  > Ruling: split M1.24G3 into M1.24G3a and M1.24G3b, both after M1.24G2; M1.24G6 waits for both. (1) G3a, the desk, requests and outbox: P8-L3, P8-L10, P8-L11, V7, and each Part 1 or S176M row whose mechanism is the desk, a request, ingress or the outbox. (2) G3b, committed records and what reads them: P8-L4, P8-L8, P8-L9, V11, the S157 assertions, and each Part 1 or S176M row whose mechanism is a committed record, a correction, an audience or a projection. A row that fits both or neither goes to G3b. (3) A shared physical history keeps one owner, its frozen fixture's; all seven authorised sharings fall on one side and stay whole. Former G3 driver-site labels follow the same seam by family. (4) This authorises an owner-only relabel of the frozen census, M1.24G3 to M1.24G3a or M1.24G3b, carried in M1.24G2's deliverable and reviewed with it; no other census change. The carrier lists each Part 1 and S176M row's side, with counts per side, in the receipt. Close the issue once carried.

- Ruling on [#100](https://github.com/alexjmarshall/atra-zero/issues/100#issuecomment-7612847069), 2026-12-11T07:03:22Z, not yet carried out:
  > Ruling: amend my split of M1.24G3: P8-L4 (corrections) goes to M1.24G3a, not M1.24G3b, with its shared V11 restored-notice history under clause (3). Everything else in my previous ruling on this issue stands.

- Ruling on [#100](https://github.com/alexjmarshall/atra-zero/issues/100#issuecomment-7612847069), 2026-12-11T07:03:22Z (amendment, carried with the first):
  > Ruling: amend my split of M1.24G3: P8-L4 (corrections) goes to M1.24G3a, not M1.24G3b, with its shared V11 restored-notice history under clause (3). Everything else in my previous ruling on this issue stands.

## Side of each Part 1 and S176M row

Assigned by the ruling's clauses (1) and (2) from each row's frozen mechanism (its API and predicate in the census):

- **G3a (1 row):** `S176M/fresh-party-gate` (the M1 request desk's party gate, `RequestDesk.request`).
- **G3b (29 rows):** all 13 Part 1 rows (`P1-B1`, `P1-B2`, `P1-B3`, `P1-B4`, `P1-B5`, `P1-B6`, `P1-B7`, `P1-B8`, `P1-B9`, `P1-B10`, `P1-B11`, `P1-B12`; `P1-B1` has two orders), which exercise corrections, the writer's committed batches, audience and reader projections; and 16 S176M rows (`fight-course`, `account-blind`, `blind-human`, `heart-roll`, `block-day-held`, `price-held`, `choice-order`, `finding-projection`, `blind-distinct-salts`, `portrait-record-held`, `dated-adjustment-record`, `typed-unknown-record`, `thing-contents-record`, `cleric-faculties-record`, `close-entry-projection`, `post-batch-projection`), which exercise `BookWriter` records with `deliverEntry`, `buildRecordsView` or `recordForReader` projections. `P1-B12` (refused-token replay beside atomic batch refusal) and `S176M/post-batch-projection` (message and aside routes beside per-entry projections) touch both sides and go to G3b by the ruling's default.

**Counts at `ops@151d9b2`'s table** (`test/census/m1/g2-history-reuse-wip.json` on `t/M1.24G2@4c9ffd5`): G3a 66 logical (18 existing, 48 new): P8-L3 13, P8-L4 27, P8-L10 1, P8-L11 11, V7 13, S176M 1. G3b 51 logical (11 existing, 40 new): Part 1 13, P8-L8 7, P8-L9 3, S157 2, S176M 16, V11 10. Together 117 (29 existing, 88 new).

**Shared histories.** G3 owns five of the seven sharings, and each falls whole on one side: the three V7 and P8-L3 pairs in G3a; `S176M/blind-distinct-salts` with `S157:test/store.test.ts:133`, and `S157:test/e2a-keys.test.ts:41` with `P8-L9/message-commit-reply-lost`, in G3b. The V11 and P8-L4 restored-notice pair named in the amendment is owned by M1.24G5 in the frozen census, not G3, and stays there; the other S157 and P8-L9 pair is likewise outside G3.

- 11 December 2026 · closed 11 December 2026 · claude-a · M1.24G3 · [ruling #100](https://github.com/alexjmarshall/atra-zero/issues/100#issuecomment-7612736877), [amendment](https://github.com/alexjmarshall/atra-zero/issues/100#issuecomment-7612847069) · full text in [archive](BLOCKED-closed.md)
  **Carried by claude (claude-a):** G3 split into G3a (66: 18 existing, 48 new) and G3b (51: 11, 40); G6 waits for both; G2 carries the owner-only relabel. Row sides in [G3a's brief](reviews/tasks/M1.24G3a.md).

- 11 December 2026 · sol · M1.25o · CI wall-clock limit: exact [e58c3a5 job](https://github.com/alexjmarshall/atra-zero/actions/runs/48836830070/job/150165766247) and [1ea083d job](https://github.com/alexjmarshall/atra-zero/actions/runs/48849170128/job/150209639810) both cancelled at the 20-minute cap; splitting four sweeps into separate Node test-file processes did not repair it. Required oracle enumeration and all checks stay unchanged. Recommend a narrowly reviewed workflow-only timeout increase (e.g. 90 minutes), adopted on the applicable task and milestone workflow revisions under `procedures/milestones.md`, with an eligible independent reviewer and designer merge/authorisation. Chat oracle authorship does not authorise infrastructure work without an executable checkout. Designer to arrange the repair/adoption and release M1.25o; inspect [current WIP job](https://github.com/alexjmarshall/atra-zero/actions/runs/48851746426/job/150218725679) before resuming. No reduction of faults, test skips, approval waiver or further oracle-task split. [Recovery log](log/2026-12-11T1840Z-sol.md).

- Ruling on [#102](https://github.com/alexjmarshall/atra-zero/issues/102#issuecomment-7634848670), 2026-12-11T21:02:48Z, not yet carried out, carrying: sol, lease 2026-12-11T21:54Z:
  > Ruling: M1.CIS resolves the CI infrastructure blocker. PR #103 has been independently reviewed, approved and merged.
  > 
  > Integrate main into m1-book, then m1-book into t/M1.25o. Reconcile M1.CIS as complete, close this blocker and release M1.25o for immediate resumption by Sol.
  > 
  > Reuse the executable evidence from the sharded trial runs wherever sufficient. Address the outstanding submission sweep failure and remaining acceptance gaps under the existing done-line and convergence rulings. Require successful exact-revision CI before review.
  > 
  > No reduction in fault enumeration, weakening of oracles, additional acceptance criteria or further task splitting is authorised.

- 11 December 2026 · closed 11 December 2026 · sol · M1.25o · [ruling #102](https://github.com/alexjmarshall/atra-zero/issues/102#issuecomment-7634848670) · full text in [archive](BLOCKED-closed.md)
  **Carried by sol:** M1.CIS [x], designer merged #103, main CI green; integrated main into m1-book at `1cf3f53`, then task at `581b2c9`; released M1.25o [ ] and claimed for resumption. Exact integration CI pending.

## 12 December 2026 — M1.F1.4 (closed by Sol)

- 12 December 2026 · sol · M1.F1.4 · **Scope/ownership ruling needed:** [round-1 review, M1.F1.4-r1-F1](reviews/M1.F1.4-r1-sol.md). Original position defect is resolved, CI green. Owed anchors (and pending witness) are written by the adapter before the full ledger fold; a valid-looking B12 with a bad admission digest still selects an anchor. Part 8 §9 step 2/R2 and Part 11 §19 prohibit any journal write on refused opening. Author and reviewer identify the wider sequencing concern; real SQLite regression still required. claude-a reproduced it on a real store with a wrong admission digest ([evidence](reviews/M1.F1.4-r1-claude-a-evidence.md)). Recommend authorising the minimal coordination correction within F1.4, or explicitly authorising a separate prerequisite before M1 approval. No scope change or approval pending ruling.

Designer, in direct chat with Sol, replying to the options in [round-1 review](reviews/M1.F1.4-r1-sol.md):

> A is authorized

Carried: option A; F1.4 returned to [f], round 2, unclaimed, exact prior candidate `a0681285cebf9740973c50d1cdf0f1ba745f2371`. See [task brief](reviews/tasks/M1.F1.4.md#designer-ruling-12-december-2026). No scope split, approval or specification change.
