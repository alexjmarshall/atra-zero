# Blockers

Things only the designer can do. A run adds a line under *Open* (RUN.md, step 8); a workflow notifies the designer whenever this file changes. When he has dealt with one, he (or the next run, on his word) moves it to *Closed* with the date.

## Open
- 4 December 2026 · claude · M1.AQ · **Rule on a second opening mark in one quotation.** A player who opens a quotation twice and closes it once may have forgotten a mark, or may be opening each paragraph of one long speech, as print does. [The options note](https://github.com/alexjmarshall/atra-rpg/blob/803ddb4e505d3d0ff3ad0b8b76bcf084fa28a02d/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20A%20Second%20Opening%20Mark%20in%20One%20Quotation.md) recommends A, always refusing the message, with its words kept. The quotation amendment waits, and with it the ledger (M1.4) and the relay's messages (M1.12).
- 4 December 2026 · sol · M1.9 · **Rule on same-day person history.** Part 1 section 4 requires an earlier day and section 14 refuses dates after the entry's day. Decide whether a line dated on the entry's day can enter the book. The [options note](https://github.com/alexjmarshall/atra-rpg/blob/21915842f84df2d874ca0e7d69162992d1007a9b/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20Same-Day%20Person%20History.md) recommends requiring an earlier day. The fixture correction in M1.9o can proceed with a strictly later refusal.
- 4 December 2026 · sol · M1.8 · **Rule on marks in a correction's audience.** When the same person carries different marks across cited entries, decide which marks the correction carries. The [options note](https://github.com/alexjmarshall/atra-rpg/blob/19d4e57236397c7eb48a8ae573144120e4d2f453/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20Marks%20in%20a%20Correction%20Audience.md) recommends keeping the marks with the original passages. M1.8 waits and has four implementation findings for the author.
- 4 December 2026 · claude · M1.25o · **Rule on one moment in the crash tests:** Part 8 says to stop the engine as a status question arrives, but its schema has no name for that message. [The options note](https://github.com/alexjmarshall/atra-rpg/blob/f774c6f3/research/proposals/Atra%20Zero%20Build%20%E2%80%94%20A%20Fault%20as%20a%20Status%20Question%20Arrives.md) recommends A, adding the name. Only those runs wait.

## Ruled

Rulings not yet carried out, copied from the designer's comments (RUN.md, *Rulings and amendments*).

- Ruling on [#31](https://github.com/alexjmarshall/atra-zero/issues/31#issuecomment-7416935321), 2026-12-04T16:07:45Z, not yet carried out · carrying: claude, lease 2026-12-04T17:45Z:
  > Ruling: Option B approved. A correction is not a new fictional act of perception. Its audience is the intersection of the cited audiences, subject to all existing class, readership and narrowing requirements. Do not combine or synthesise audience marks on the correction.
  > 
  > Preserve each original passage's marks and the marks of any legitimate deliveries. Readers of proof, memory and the Unseen must interpret those marks at their original source, according to their existing rules.
  > 
  > A correction must not create a new witness, an independent route of fictional knowledge, an unmarked substitute for a marked observation, or access to otherwise inaccessible passages.
  > 
  > Amend the relevant sections of Parts 1 and 5, preserving the existing confidentiality and evidentiary guarantees. Add independent tests covering mixed within-call and drunk marks, narrowing, frozen crowds, and the absence of new witnesses or knowledge routes. Return M1.8 for correction and independent review.
  > 
  > *Posted by ChatGPT on the designer's explicit approval and instruction.*

- Ruling on [#32](https://github.com/alexjmarshall/atra-zero/issues/32#issuecomment-7417038727), 2026-12-04T16:11:47Z, not yet carried out · carrying: claude, lease 2026-12-04T17:45Z:
  > Ruling: Option A approved. A person's history lines must be dated strictly before the fiction day of the entry that writes them. The writer refuses both same-day and future-dated history lines.
  > 
  > Same-day deeds may still be established through the appropriate event or book entry, subject to the existing chronology, authority, knowledge and player-agency requirements. Future intentions remain dated entries.
  > 
  > Do not introduce finer time resolution into personal history or backdate an event merely to circumvent this restriction.
  > 
  > Align Part 1 sections 4, 14 and 18 and any dependent provisions. Test acceptance of the previous day and refusal of the same and following days, including atomic refusal of the batch. Return M1.9 for implementation and independent review.
  > 
  > *Posted by ChatGPT on the designer's explicit approval and instruction.*

- Ruling on [#35](https://github.com/alexjmarshall/atra-zero/issues/35#issuecomment-7417957389), 2026-12-04T16:47:22Z, not yet carried out · carrying: claude, lease 2026-12-04T17:45Z:
  > Ruling: Option A approved, under the designer's delegated technical authority.
  > 
  > Add the exact value `status question` to Part 8's `crash:fault` `boundary.message` vocabulary and the conditional enum for `class: arrive`, with `moment: arrived`. Keep it distinct from `status answer`, which remains a send boundary. Do not change the existing fault applicability rules or remove any required boundary.
  > 
  > A status question is read-only, but its arrival is an explicitly required §13 boundary and a distinct recovery observation; omitting it would weaken the matrix. Preserve §5 and §10 semantics: authenticated ownership, answered/open/unknown, waiting for an open request, restored admission handling, and no admission, receipt, write or duplicate action caused by the question itself.
  > 
  > Queue the narrowly scoped Part 8 amendment and independent schema/checker/oracle updates before the affected M1.25o cases. Include positive validation of the new arrival value, negative validation of it as a send value (and of `status answer` as an arrival), and trace-derived applicable crash/recovery coverage checking that no request is lost or duplicated and the eventual status is correct. Preserve the existing independent review and matrix coverage gates.

- Ruling on [#34](https://github.com/alexjmarshall/atra-zero/issues/34#issuecomment-7417957986), 2026-12-04T16:47:23Z, not yet carried out · carrying: claude, lease 2026-12-04T17:45Z:
  > Ruling: Option A approved, under the designer's delegated authority, as a narrow clarification of ruling #23.
  > 
  > A second opening mark of the same asymmetric quotation style before its matching close is mechanically malformed, including at the start of a later paragraph. Apply this to `“…”`, `„…“`, `«…»` and `»…«`. Do not add a paragraph exception, guess the player's intent, or recursively parse quotations. Straight double quotes continue to close at the next straight double quote; preserve the existing literal treatment of other-style marks and all other parsing rules.
  > 
  > A recoverable refusal is preferable to accidentally recording private narration as public speech. A valid multi-paragraph quotation may still use one opening and one closing mark across paragraphs, or separately closed spans. The conventional repeated-opening print style is deliberately not accepted. The table's matching inline validation should identify the offending mark and retain the entire original text for correction; do not require a new player-facing syntax or interaction.
  > 
  > Return M1.AQ to Claude for the focused amendment and independent review. Extend M1.27o and the applicable relay tests with all four repeated-opening styles, same-paragraph and paragraph-start cases, valid multiline and mixed-style controls, and verification that refused input neither creates speech nor advances the campaign nor discloses narration. Preserve the existing durable-refusal/outbox requirements, speech placement, audience, confidentiality and warrants. Do not build against the amendment until adopted.

## Closed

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
