# M1.RS — Consolidate RUN.md's core

Designer instruction, 5 December 2026. Author: Sol (runner sol). Agents: none; work inline. Proposal only; the independent reviewer chooses how to assess it. Adoption requires the designer's merge of [PR #64](https://github.com/alexjmarshall/atra-zero/pull/64) after its exact-revision ops gate passes.

**Authority and pins.** Baseline [ops at `26863834c88dcded7916219e0df0ca713a8fba58`](https://github.com/alexjmarshall/atra-zero/tree/26863834c88dcded7916219e0df0ca713a8fba58), RUN.md blob `32dd444214371b83a4f1bba46794e3a92d0f6c6d` (33155 bytes, 137 numbered lines including trailing blank). Candidate [`02ea8e8acbfc967efc9e1f4f766a9903c28f52ce`](https://github.com/alexjmarshall/atra-zero/commit/02ea8e8acbfc967efc9e1f4f766a9903c28f52ce) on `process/run-core`. The baseline already includes the adopted M1.MH reviewer-first ordinary merge and gated-reconciliation rules. The proposal is separately published on ops as task metadata; the PR diff changes only the five files listed below.

## Size and arrangement

Measured using UTF-8 byte counts, independently checked against both Git tree blob sizes. Use the stricter decimal 20,000-byte interpretation of 20 KB.

| File | Before (bytes) | After (bytes) |
|---|---:|---:|
| RUN.md | 33,155 | 19,618 |
| procedures/task-work.md | absent | 2,229 |
| procedures/merging.md | absent | 2,562 |
| procedures/chat-review.md | absent | 5,087 |
| procedures/recovery.md | absent | 3,687 |
| procedures/rulings.md (unchanged) | 8,547 | 8,547 |
| procedures/milestones.md (unchanged) | 7,948 | 7,948 |

Core decreases by 13,537 bytes (40.8%); 382 bytes remain below the cap. Core plus four new procedure files is 33,183 bytes: this is a reduction in mandatory reading, not deletion of operative requirements. The size rule is in the opening paragraph. Step 2 requires the relevant procedure in full before its work, with explicit routes for the four new files and existing procedures. Ordinary task work, integration/reconciliation, exceptional chat review/relay and recovery are separate so unrelated runs do not read them. Universal rules, claims, timing, selection, approvals, escalation and logs stay in the core.

## Change table: complete old RUN.md to new authority

Line numbers refer exclusively to the pinned baseline RUN.md. Every nonblank old line is covered; code blocks and the priority table are mapped as units or rows. The old text remains in the pinned baseline. A relocation is not a repeal. Where a rule was repeated, the table identifies the surviving statement. Relative Markdown destinations were corrected for relocated files; code-span paths are explicitly rooted at ops.

| Old lines | Rule or paragraph | New location | Treatment |
|---|---|---|---|
| 1 | Title | RUN.md, title | Verbatim. |
| 3 | Shared-state locations; code and dispatcher restriction | RUN.md, header | Condensed; all paths, switches and prohibitions retained. New designer-requested 20,000-byte limit. |
| 5 | Models, two Claude accounts, runner identities/default, wake and manual starts, specification authority | RUN.md, header | Condensed; all runner identities and default retained. Overlap remains permitted. |
| 7 | The rules that never bend | RUN.md, same heading | Verbatim. |
| 9 | Agents: none; parallel programs allowed | RUN.md, The rules that never bend | Verbatim. |
| 10 | No specification gap settled in code or by model agreement; delegated exception | RUN.md, The rules that never bend | Verbatim. |
| 11 | Read-only specification, Claude amendment authority, research publication and oracle ownership | RUN.md, The rules that never bend | Verbatim. |
| 12 | Independence, separate Claude runners, non-Claude amendments, one formal approval and manual milestone review | RUN.md, The rules that never bend | Verbatim. |
| 13 | All never-do prohibitions and permitted plain PR creation | RUN.md, The rules that never bend | Verbatim. |
| 15 | Between-milestone governance, stuck-work/explicit adoption exception, independent process review, M1.DP activation | RUN.md, This file changes between milestones | Condensed; queue proposal, independent review, adoption timing and specific activation retained. |
| 17 | Elective process/infrastructure parking, exemptions and nonblocking status | RUN.md, Elective process work waits until M1 merges | Condensed; all exemptions and review requirement retained. |
| 19 | A run, in order | RUN.md, same heading | Verbatim. |
| 21 | 0: start, fetch, switches, two repositories and adopted specification | RUN.md, step 0 | Verbatim. |
| 23 | 1: isolated checkout | RUN.md, step 1 | Verbatim. |
| 25 | 2: read queue, last five logs, task reviews/brief, PLAN, relevant procedures, adopted specification and Current Work restriction | RUN.md, step 2 | Condensed; four new mandatory, work-specific entry points added. Existing rulings/milestones entry points retained below. |
| 27 | 2a: Ruled comes first; claim carrying entry, push lock, full rulings procedure | RUN.md, step 2a | Verbatim. |
| 29 | 3: choose an open task | RUN.md, step 3 | Verbatim. |
| 31 | Eligibility by state, independent review, author findings, ordinary merge capability, special amendment/reconciliation authority | RUN.md, step 3, first bullet | Verbatim; includes adopted M1.MH. |
| 32 | Live/expired lease eligibility | RUN.md, step 3, second bullet | Verbatim. |
| 33 | All after prerequisites must be x | RUN.md, step 3, third bullet | Verbatim. |
| 34 | Area fence includes review, findings, approved and interrupted claims | RUN.md, step 3, fourth bullet | Verbatim. |
| 36 | Rulings then approved merges; work-kind/interrupted/queue ordering; preferences | RUN.md, step 3, paragraph before table | Condensed; folds in repeated preference sentence from old line 45. |
| 38–39 | Priority table heading and divider | RUN.md, step 3 | Verbatim. |
| 40 | Priority 1 for each model | RUN.md, step 3 table | Verbatim. |
| 41 | Priority 2 for each model | RUN.md, step 3 table | Verbatim. |
| 42 | Priority 3 for each model | RUN.md, step 3 table | Verbatim. |
| 43 | Priority 4 for each model | RUN.md, step 3 table | Verbatim. |
| 45 | Amend and consolidate ranks, named milestone reviewer, preference and Sol engine-code prohibition/exception | RUN.md, step 3, priority paragraphs | Condensed; preference now stated with old line 36. Sol's designated independent role and non-src exception retained. |
| 47 | Idle log and end; never invent work | RUN.md, step 3, last paragraph | Condensed; idle-cost rationale not an obligation. |
| 49 | 4: claim by/lease only, 50 minutes, legacy tilde, push lock, rejected push reset, no merge/rebase ops | RUN.md, step 4 | Condensed. Reopening on expiry also stated at step 3. Canonical YYYY-MM-DDTHH:MMZ form made explicit as requested; no parser or compatibility change. |
| 51 | A task's line: fields/markers/status, exact markers and pins, 1,500/500 targets, immutable briefs, x compaction, QUEUE-M0 | RUN.md, step 4, A task's line | All operative text retained; field order made explicit from QUEUE.md, with extra fields kept in position. Historical adoption citations recorded below. |
| 53 | Check claim before every push; lost lease stop, log and handoff; earlier same-runner claim is another run | RUN.md, step 4, Keep checking your claim | Verbatim. |
| 55 | Meaning of expired claim and interruption; no relaxed tests or correction round | RUN.md, step 4, Resuming an interrupted task; procedures/recovery.md, Resuming an interrupted task | Core keeps classification and fence; procedure keeps examples and fresh-claim entry. |
| 57 | Recover local uncommitted task work if eligible, WIP commit and push | procedures/recovery.md, resuming item 1 | Verbatim. |
| 58 | Read interrupted log and pushed branch; continue without discarding/force-push | procedures/recovery.md, resuming item 2 | Verbatim. |
| 59 | Fence interrupted predecessor | procedures/recovery.md, resuming item 3 | Verbatim rule; cross-reference now points to RUN.md step 4 rather than above. |
| 60 | Log resumed-from handoff | procedures/recovery.md, resuming item 4 | Verbatim. |
| 62 | Coherent and 40-minute WIP checkpoint; private task-scoped snapshots, isolation, no lease extension | RUN.md, step 4, Checkpoints; procedures/recovery.md, dispatcher snapshot paragraph | Checkpoint remains universal; snapshot permissions and restrictions moved. Historical date and explanatory warning about otherwise lost unpushed work removed, not a change in requirements. |
| 64 | Fresh recovery claim, ref inspection, manifest/payload, safe application and attribution, uncertainty/ruling, exact review and tests | procedures/recovery.md, Before recovering an interrupted task | Moved; cross-reference points to core step 4. Historical M1.RCA/PR #49 adoption clause removed, operative recovered-author requirement retained verbatim. |
| 66 | Local dispatched registration, notes, secrets prohibition, capture scope/timing, mandatory WIP | procedures/recovery.md, Local dispatched runs; RUN.md steps 2 and 4 | Moved verbatim; mandatory reading and registration pointer remains in core. |
| 68 | 5: 45-minute work limit, 50-minute finish, split long tasks | RUN.md, step 5 | Verbatim. |
| 70 | Build/oracle branch naming, paired code/tests, full check before commit, candidate CI, r/sha/release | procedures/task-work.md, Build or oracle task | Verbatim; step 2 makes reading mandatory. |
| 71 | Ordinary review, report and reviewed marker, approval publication, reviewer-first merge, release, findings | procedures/task-work.md, Review of a task | Moved; approval pointer now RUN.md step 6 and immediate merge links to merging.md. Otherwise verbatim. |
| 72 | Approved ordinary merge: approval and authority verification, exact SHA, conflict/CI/lease checks, integration recovery and release | procedures/merging.md, Merging an approved ordinary task | Moved verbatim except provenance date removed; M1.MH reviewer/author/other capability, no edit, before/after checks and protected merge authority all retained. |
| 73 | Non-milestone gated PR reconciliation, designer alone merges, exact target/gate/tests, pending release | procedures/merging.md, Reconciling approved gated PRs | Moved verbatim with relative link corrected. |
| 74 | Author answers findings, new CI/SHA/review; third round escalation | procedures/task-work.md, Findings | Verbatim. |
| 76 | Split-execution chat review conditions and limits | procedures/chat-review.md, Chat-mode task review | Moved; provenance date removed. |
| 78 | Claim, pin authority, full diff, derive expectations, adversarial execution, source correspondence | procedures/chat-review.md, first split-execution bullet | Verbatim. |
| 79 | Durable exact-revision full-suite evidence and requirements, missing/stale evidence, renewed review and merge checks | procedures/chat-review.md, second split-execution bullet | Verbatim. |
| 80 | Report separates execution, approval annotation, independent verdict, continuation of partial review | procedures/chat-review.md, third split-execution bullet | Verbatim. |
| 81 | Unchanged eligibility/gates, excluded review classes, reviewer controls, uncertainty, access-only release, connector non-force lock | procedures/chat-review.md, fourth split-execution bullet | Verbatim. |
| 83 | Manual Gemini relay, designer mediation, proxy claim, independent evidence, attribution, no extra approval/dispatcher authority, temporary scope | procedures/chat-review.md, Manual Gemini relay | Moved; provenance date removed, relative link corrected. Existing relay procedure unchanged. |
| 85 | 6: one independent approval, separate manual milestone review, rollout/old-count fence | RUN.md, step 6 and The rules that never bend | Formal approval rule stated once in the never-bend section and referenced in step 6. Rollout link and PR #49 conditional retained pending designer decision. |
| 87 | Approval file name and opening header introduction | RUN.md, step 6 | Verbatim apart from leading space. |
| 89–94 | Machine-readable approval header | RUN.md, step 6 | Verbatim. |
| 96 | Review report, task/milestone approval filenames and round, exact revision, gate status and main acceptance | RUN.md, step 6 | Verbatim. |
| 98 | 7: specification gap, delegated test, queue dependencies, options note/ruling, research publication and w/blocker | RUN.md, step 7 | Verbatim. |
| 100 | 8: blocker location/notification, causes and thresholds, routine progress excluded | RUN.md, step 8 | Verbatim. |
| 102 | 9: log filename/UTC start | RUN.md, step 9 | Verbatim. |
| 104–113 | Run log field template, including exact results example | RUN.md, step 9 | Verbatim. |
| 115 | Machine-readable results: schema, work/outcome enums, special task IDs, one final result per actual task, compatibility and corroboration | RUN.md, step 9, Machine-readable results | Verbatim except provenance date removed. |
| 117 | Commit log/queue together, retry with step 4, trailers on all branches | RUN.md, step 9 | Verbatim. |
| 119–124 | Agent, Runner, Model, Effort trailers | RUN.md, step 9 | Verbatim. |
| 126 | Task CI rejects missing recognised Agent trailer | RUN.md, step 9 | Verbatim. |
| 128 | Commit message states what and why | RUN.md, step 9 | Verbatim. |
| 130 | Rulings and amendments | RUN.md, same heading | Verbatim. |
| 132 | Mandatory rulings procedure entry points: carrying, amend work, gap decisions, delegated authority activation fence | RUN.md, Rulings and amendments; step 2 pointer | Condensed, all entry points and in-doubt reading retained. Existing procedure byte-identical. |
| 134 | Milestones | RUN.md, same heading | Verbatim. |
| 136 | Mandatory milestone procedure entry points: reviews, consolidation, close/planning/reassignment, non-milestone main or special ops PR work, designer-authorised post-gate handoff, switches | RUN.md, Milestones; step 2 pointer | Condensed, all entry points/roles and STOP/HOLD restriction retained; The review cycle named explicitly. Existing procedure byte-identical. |

### Removed: history only (and non-operative rationale)

| Old lines | Provenance or rationale removed from operative core | Reason |
|---|---|---|
| 3, 5 | Original 3 December 2026 authorship/rulings and second Claude account date; description of two or three runs often being live | Dates/background, not restrictions on runner identity, concurrency or authority. |
| 17, 51 | M1.LP section 5, sections 1 and 2 and section 1 adoption provenance (designer, 5 December) | All parking, compaction and preservation requirements remain. |
| 47, 49 | Idle runs cost little; explanation of how a dead run's claim reopens | Idle/lease rules remain in steps 3–4; rationale repeated no additional requirement. |
| 62 | 4 December snapshot authority date and explanatory warning that unpushed work is otherwise lost | Checkpoint and snapshot rules retained, including limitations. |
| 64 | M1.RCA/PR #49 adoption statement | Recovered contributor provenance and gate treatment remain requirements. |
| 72 | Designer instruction, 5 December (M1.MH) | Merge authority and conditions preserved in merging.md. |
| 76, 83 | Designer instructions, 4 December, authorising chat split execution and manual relay | Both operative procedures preserved with unchanged eligibility. |
| 85, 115 | 4 December one-formal-approval and structured-results dates | Policy remains; duplicate approval sentence consolidated with the verbatim never-bend rule. |
| 132, 136 | "Moved, unchanged, to" historical description | Current mandatory entry points retained. |

The five never-bend bullets are retained **byte for byte**, including their provenance wording. The already-adopted PR #49 transition is intentionally still present as a conditional, not silently retired; see reconsiderations below.

## Author checks and incoming references

These are preparation checks, not independent review or gate approval.

- Pinned Git-tree comparison: exactly RUN.md and the four new procedures changed. Existing rulings and milestones files, dispatcher, prompts, queue and review files are byte-identical in the candidate. Proposal and queue bookkeeping are separate from the PR.
- UTF-8 byte count and Git tree sizes agree. Checked all 11 step labels (0–9 plus 2a), all five original Markdown headings, all never-bend bullets, priority table, exact approval header, log example, commit trailers, Not by / approved by forms, sha, and canonical lease notation. The moved task-work, merge, chat and recovery rule text was checked against the baseline with only the documented provenance and link substitutions.
- Searched the pinned tree's 383 files under reviews/ (including historical scripts and task briefs), QUEUE.md, QUEUE-M0.md, BLOCKED.md, BLOCKED-closed.md, four prompts and both existing procedures by fetching their contents and scanning for RUN.md links and fragment references. No fetch failures. Plain links found in QUEUE.md, the two existing procedures, reviews/packets/M1.ADI-r0-gemini-fc4e240.md and a link literal in the historical reviews/process/M1.LPA/split.py. No RUN.md fragment reference found. Text references to steps/names in the queue, blockers and prompts remain valid. The original five actual Markdown headings have the same spelling/order and path; no citing-file edits are needed. Also read dispatcher.py's wake_text at current ops: Ruled, step 0, step 2a, Milestones, The review cycle remain valid. No dispatcher change.
- Resolved every local Markdown link in the five candidate files against its exact Git tree; all destinations exist. Read AGENTS.md, RUN.md, both existing procedures and main PLAN.md. The first combined connector output truncated the displayed AGENTS.md text; completed the omitted range and rechecked it before the final candidate revision.
- No local clone or live dispatcher execution was available in this connector session (container Git remote access failed). These are static content/structure checks; no Python or Node suite is claimed. The independent reviewer decides whether additional tests or traces are needed. No approval by Sol.

## Rules for the designer to reconsider separately

None of these has been changed by this consolidation.

1. **PR #49 transitional gate wording** in step 6 still says "Until PR #49 is adopted". The current gate is already the adopted one-approval gate; consider removing the obsolete transition and keeping its provenance in the rollout record. Retain the independent approval, target gate and protection rules regardless.
2. **M1.DP adoption exception and M1-specific elective-work parking.** The activation is already recorded and the elective moratorium is explicitly M1-bound. At the appropriate transition consider retiring only the completed rollout narrative, not the delegated-authority activation fence or the requirement for reviewed process adoption.
3. **Ruling-copy fallback in procedures/rulings.md.** The unchanged text still describes a fallback until M0.W is on main. Verify whether the workflow deployment has made this conditional obsolete, then decide whether to delete the fallback. No change proposed here.
4. **Sol's non-src build exception versus actual dispatcher scheduling.** RUN.md permits non-src builds by Sol, whereas the dispatcher intentionally never wakes Sol for build because a preference is not proof of source independence. Decide separately whether an explicit safe-task capability should be supported. No priority, eligibility or dispatcher change here.
5. **Rank table versus dispatcher detail.** The core table is the original relative role ordering, with approved merges before it. The dispatcher also has explicit close/process/reassignment ranks; any reconciliation of the finer priorities is a separate policy question, not a consolidation decision.

## Adoption

M1.RS is a process task under direct designer instruction. Independently review the exact PR head, with the ordinary one-approval ops gate and no self-approval. Preserve any concurrent ops changes; the designer alone merges the PR after approval/gate. The old core remains authoritative until then.

## Round 1 candidate update — 5 December 2026

The original size table and mapping above describe the round 0 candidate, `02ea8e8acbfc967efc9e1f4f766a9903c28f52ce`. [Claude's round 0 review](../M1.RS-r0-claude-a.md) found one blocking ambiguity in the step-2 route for task-work.md. The corrected [PR #64 head](https://github.com/alexjmarshall/atra-zero/commit/9555cb7a74ab77cfea61838a6b6f5f1ea4af5e71) changes only that bullet: all task-level build, oracle, review and findings work includes amendment and gated-PR tasks, with their specialised procedures also applying. This explicitly preserves the common findings and escalation requirements. Old line 25's mapping now points to this inclusive route. The core is 19,630 UTF-8 bytes (12 bytes more than round 0; 13,525 bytes/40.8% below the 33,155-byte baseline; 370 bytes below the 20,000-byte cap). Other file sizes are unchanged; core plus four new procedure files is 33,195 bytes. The original mapping, baseline and static verification remain applicable apart from this one documented route refinement. Exact Git tree size and one-file/one-line diff were checked; no runtime suite claimed.

The three non-blocking notes are recorded for separate designer consideration, not adopted here: moving local-dispatch registration/notes out of the recovery procedure to reduce routine reading; whether to impose procedure-file size limits; and repairing pre-existing citations to *The review cycle* (including dispatcher wake text, which is outside this PR's authority). The existing PR #49 transition text remains unchanged pending designer direction. No self-approval or merge. The revised candidate requires fresh independent review and the ops gate.

## Designer-authorised refinements — 5 December 2026

The designer accepted the three non-blocking recommendations in the preceding update. Current process candidate: [`d9368d2c6fc028090fe83902d7027f5786fdd9b3`](https://github.com/alexjmarshall/atra-zero/commit/d9368d2c6fc028090fe83902d7027f5786fdd9b3) on PR #64. This supersedes the round 1 candidate size/pin above; the mandatory common task-work route remains intact.

| File | Original baseline bytes | Revised candidate bytes |
|---|---:|---:|
| RUN.md | 33,155 | 19,896 |
| procedures/task-work.md | absent | 2,229 |
| procedures/merging.md | absent | 2,562 |
| procedures/chat-review.md | absent | 5,087 |
| procedures/recovery.md | absent | 2,925 |
| procedures/local-dispatch.md | absent | 1,030 |
| procedures/rulings.md | 8,547 | 8,547 |
| procedures/milestones.md | 7,948 | 7,948 |
| QUEUE.md (pinned candidate base, header citation only) | 62,080 | 62,126 |

Core reduction: 13,259 bytes (40.0%); 104 bytes below the decimal cap. For a fresh ordinary dispatched build the core plus task-work and local-dispatch files total 23,155 bytes, down from 25,546 bytes at the preceding candidate (2,391 bytes less). Other mandatory readings still apply as applicable; these are byte totals, not measured tokens.

Change-table amendments: old line 66 now lives verbatim in procedures/local-dispatch.md, with explicit routing in steps 2 and 4; recovery.md is required only for interrupted work or snapshot inspection. The header adds the authorised editorial discipline for procedure files (state each rule once, replace or shorten existing text where possible, keep only relevant work); no arbitrary per-file cap. The existing QUEUE.md citation now names and links procedures/milestones.md, *The review cycle*. The dispatcher citation is corrected in separately gated companion [PR #65](https://github.com/alexjmarshall/atra-zero/pull/65), exact `062a87bace71e8165cb5db3ff127ebff16428095`, task M1.RSC: the reassignment wake message explicitly directs the runner from RUN.md step 0 to procedures/milestones.md in full, applying the existing rule or adding its blocker. Separate PR avoids expanding #64's process-only diff. It changes only the prompt string; no scheduling semantics. The PR #49 transitional wording and other reconsiderations remain untouched.

Author checks: exact tree sizes, unchanged never-bend block, verbatim relocated local-dispatch paragraph, candidate diff scope (RUN.md, QUEUE.md header and five new procedures), correct dispatcher citation and GitHub-reported mergeability. Dispatcher CI was in progress at publication; no local runtime tests or self-approval. Both candidates need independent non-Sol review and their own ops gate before designer adoption. Concurrent queue entries are not changed by the header-only candidate diff.
