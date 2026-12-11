# Designer ruling — M1 completion and convergence

11 December 2026 · direct designer instruction in Sol's chat, not a GitHub blocker comment. Sol proposed the text below; the designer replied verbatim, "agreed. Implement it". Agents: none; work inline. This is explicit designer authority to adopt the ruling during M1.

## Adopted text

The remaining M1 work shall converge on the approved M1.24CI inventory, frozen census, authorised task allocations and proportionate acceptance ruling.

Effective immediately:

1. Checkpoint and resume unfinished tasks. The exhaustion of a run's time, context or token budget is not grounds for splitting a task. This overrides contrary general instructions in RUN.md for the remainder of M1.
2. No further decomposition, expansion or transfer of the approved scope without my authorisation. Newly discovered defects and missing specification obligations must be reported, not concealed or silently deferred.
3. Implement the simplest adequate means of satisfying each frozen acceptance predicate. Reuse existing adequate tests, observers and infrastructure. Before introducing new abstractions or verification machinery, identify the existing acceptance predicate that requires them and explain why existing machinery is insufficient.
4. Do not duplicate evidence. Apply the proportionate acceptance ruling strictly. Generate systematic fault variations through the crash matrix rather than bespoke per-member histories.
5. Reviewers shall assess convergence and proportionality alongside correctness. Every blocking finding must identify the applicable adopted requirement or acceptance predicate. Desirable improvements outside the current scope are non-blocking notes.
6. Every substantive run shall record obligations advanced and discharged, required histories newly implemented or bound, scope changes, and the next concrete acceptance target. Administrative work, additional tests and commits do not by themselves constitute discharge.
7. Three consecutive substantive implementation runs without discharging an obligation or producing a required executable history trigger a mandatory convergence assessment and designer ruling before further implementation of that task. Repeated architectural disputes shall likewise be escalated rather than resolved through further splitting.
8. At G2's completion, independently assess whether the common gate is sufficient and proportionate for the remaining frozen histories. Do not undertake another consolidation exercise unless I specifically authorise it.

All adopted guarantees, independent review requirements, existing tests and milestone acceptance criteria remain in force.

Incorporate this ruling into RUN.md and the applicable remaining task briefs, with precedence over conflicting general procedures. Use the existing inventory and run logs. Do not create a new administrative subsystem to enforce this ruling.

## Carrying it out

- **Scope.** The [approved inventory](M1.24CI-designer-approval.md), [freeze](M1.24G1-designer-freeze.md), [proportionate acceptance](M1.24-proportionality-designer-ruling.md) and subsequent rulings stand, including the authorised G3a/G3b split ([#100](https://github.com/alexjmarshall/atra-zero/issues/100#issuecomment-7612736877), [amendment](https://github.com/alexjmarshall/atra-zero/issues/100#issuecomment-7612847069)). Report genuine unmet adopted obligations and engine defects with source and evidence; preserve failing evidence and seek a ruling on new scope/ownership. Correct defects already within scope. Transfers and refinements are not discharge.
- **Before new machinery.** In the existing task record or checkpoint/log, name the specific frozen predicate (or adopted requirement outside the inventory) and explain why existing machinery cannot satisfy it. No speculative generalisation or abstraction merely for uniformity.
- **Reviews.** Independently examine the full governing requirements. State whether implementation is proportionate, reuses adequate evidence, discharges its allocation and introduces only necessary complexity. Cite the violated requirement or predicate for each blocking finding, including violations of this ruling. Notes cannot automatically create new work. Discoveries outside the allocation are reported with source, applicability and missing evidence for a designer ruling, not waived. Repeated architectural disagreement in two consecutive reviews of a task or its lineage triggers escalation. Correctness, provenance, independence and exact-revision checks remain intact; independent reviewers may challenge anything.
- **Run log.** Each substantive M1 run adds three concise lines to the existing RUN.md step 9 log, using existing obligation/history IDs or adopted brief acceptance targets outside the inventory:
  - `convergence: advanced <ids and concrete progress>; discharged <ids, revision/check, or none>; newly implemented/bound required histories <ids, evidence/status, or none>; scope changes <ruling or none>`
  - `next acceptance target: <specific predicate or required history>`
  - `consecutive substantive implementation runs without discharge or required executable history: <n>; concern: <none or reason>`
  WIP is not discharge. A required executable history must be identifiable and demonstrated at its exact revision, not merely a new control, planned binding or test count. An existing history newly bound to the mandatory gate counts when demonstrated. Record pending checks as pending; shared physical histories count once. No early milestone coverage credit.
- **Circuit breaker.** Count prospectively from adoption, across runners and chats for the same task, inspecting its recent logs before resumption (not just the five most recent global logs). Administrative, idle, review-only and genuinely interrupted-before-substantive-work runs neither increment nor reset. A substantive run that checkpoints counts even if stopped by context limits. Reset only on actual discharge or demonstration of a required executable history, with evidence. At three, publish a checkpoint, release the claim at [w], add a step 8 blocker linking the three logs with the impediment, options and recommendation, and stop implementation of that task until the designer rules. Preserve the streak history and the terms of any resumption ruling. Likewise escalate repeated architectural disputes and any proposed further decomposition, expansion or transfer; other eligible work may continue.
- **G2 completion.** G2's ordinary independent exact-revision review explicitly assesses whether its common gate and driver are sufficient and proportionate for the remaining frozen histories and matrix. This is part of that review, not a new task or formal approval. Do not merge G2 without the assessment; cite blocking deficiencies or escalate a scope/architecture decision. If later family work exposes a substantial additional infrastructure layer, reassess against frozen predicates and seek a ruling for changes to approved scope.
- **Duration.** Governs remaining M1 work, closure and review; overrides conflicting general split, review follow-up and logging procedures. M2's adopted process is unchanged.

## Adoption

Carried by Sol in the guarded ops commit containing the RUN.md and review-procedure cross-references and remaining task brief instructions. No task state, allocation, dependency, branch, census, specification, engine, tests or gate changed.
