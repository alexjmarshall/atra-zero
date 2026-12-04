# Dispatcher review — Sol

**Date:** 3 December 2026  
**Reviewed:** [ops@cfcbccb9a99375efbbddbcf30aab4dcab97f9408](https://github.com/alexjmarshall/atra-zero/commit/cfcbccb9a99375efbbddbcf30aab4dcab97f9408)  
**Verdict:** Revise before unattended deployment.  
**Scope:** Static review of dispatcher.py, dispatcher.example.json, dispatcher/README.md, RUN.md, QUEUE.md, BLOCKED.md and the three standing prompts. This is an operational review, not a task or milestone approval.

## Overall assessment

The architecture is sound: a small deterministic local dispatcher, GitHub as the authoritative shared state, and the existing push-to-claim protocol retained. A two-minute polling interval is sufficient; there is no need for distributed event infrastructure or model calls to determine eligibility. Keep the dispatcher read-only with respect to both repositories.

The implementation is not yet reliable enough to replace the hourly schedules. Several faults could silently stall work, lose conversation records or permit overlapping runs in the same checkout.

All dispatcher.py line references below refer to [the frozen reviewed source](https://github.com/alexjmarshall/atra-zero/blob/cfcbccb9a99375efbbddbcf30aab4dcab97f9408/dispatcher/dispatcher.py), not necessarily the current branch head.

## High-priority findings

### D1 — Codex timeout does not work (high)

Lines 558–570, 442–451. The Sol path consumes stdout until EOF before calling proc.wait(timeout=...). A hung Codex process that keeps stdout open never reaches the timeout. After the lock's age exceeds the configured timeout plus five minutes, run_active discards it even if the wrapper remains alive, permitting another run in the same working directory.

Make the timeout independent of output consumption, using a monotonic deadline. Account for the process tree on termination and confirm it is stopped before releasing the lock. Test a child that keeps stdout open without producing output.

### D2 — Local run lock is not atomic (high)

Lines 442–451, 542–547, 570. Checking for a lock and writing it are separate operations. Overlapping ticks or delayed terminal starts can allow two wrappers to pass the check. An older wrapper's unconditional unlink can also remove a newer wrapper's lock. GitHub's task claim prevents competing claims on the same task, not simultaneous use of a local checkout.

Use an atomic runner lock, a separate tick lock, and ownership-aware release. Cover the launch-to-lock interval and avoid reclaiming an overdue lock while its process tree remains active.

### D3 — Failed launches can permanently suppress eligible work (high)

Lines 415–419, 529–539. A wake is recorded before successful process launch. The same model/task/ops-commit combination is then suppressed indefinitely. A failed terminal launch, authentication failure, temporary usage limit or interruption before publishing a claim can leave work stranded if nothing else changes ops.

Replace permanent suppression with bounded retry/backoff, distinguishing launch failure, successful start and completion without progress. Lease expiry must trigger reconsideration even without a new ops commit.

### D4 — Concurrent runs overwrite conversation records (high)

Lines 64–68, 548–577. Each wrapper reads sessions.json at run start and saves its modified copy at run end. If two models overlap, the later write can erase the earlier model's newly recorded session. Atomic replacement alone does not prevent lost updates; the shared temporary filename is also a race.

Use separate per-runner state files or a locked read-modify-write transaction with unique temporary files. Persist a confirmed conversation identity as soon as practicable rather than waiting until normal completion.

### D5 — No explicit milestone-transition wake (high)

Lines 248–344, 371–422; RUN.md, final paragraph. After the designer merges a milestone and removes HOLD, Claude must plan the next milestone. The dispatcher only wakes for an eligible existing task or ruling. If all queue entries are completed or parked, nobody is woken to populate the next milestone.

Add an explicit, idempotent transition/planning wake condition, checking that the prior milestone really was merged and HOLD is gone. This is immediately relevant to the M0/M1 transition.

### D6 — Interrupted rulings do not recover (high)

Lines 362–366; RUN.md step 2a. rulings_pending rejects any entry containing carrying: without evaluating its lease. A crash after claiming a ruling can render it permanently invisible to the dispatcher.

Parse the whole ruling entry and its claim, including continuation lines, and apply the same lease-expiry/recovery policy as ordinary tasks.

## Task selection and workflow fidelity

### D7 — No wake for milestone reviewer reassignment (medium)

Lines 288–295, 371–422; RUN.md, The review cycle. RUN.md permits reassignment when a named reviewer has logged no run for three hours or STOP-<model> exists. A dispatcher that only wakes the assigned reviewer provides no opportunity for another model to carry out the reassignment when no other work is open. Add an explicit wake for the existing reassignment/blocker procedure; do not relax the independence requirements.

### D8 — Priorities diverge from RUN.md (medium)

Lines 231–235, 335–340. Preference is subordinate to work type, and resuming one's own interrupted task precedes every other work type. RUN.md puts interrupted tasks first within a kind and ranks consolidation alongside review. Some differences may be desirable, but reconcile the priority rules explicitly rather than leaving two implementations with different interpretations. The blanket exclusion of Sol from build tasks is conservative but omits RUN.md's exception for non-engine tasks such as toolchain work; do not remove the engine-source restriction.

### D9 — Area conflicts within one tick (medium)

Lines 251–267, 386–422. Existing area holders are considered, but newly selected candidates reserve only task IDs, not areas. Two fresh tasks in one area can be selected in the same tick. GitHub's claim protocol should prevent conflicting claims, but unnecessary sessions will be launched. Reserve areas as well as task IDs when planning a tick.

### D10 — Incomplete authorship detection (medium)

Lines 182–207, 288–328. Attribution relies on t/<id> relative to the milestone branch; amendment branches are in atra-rpg, administrative PRs use different branch names, and integrated commits can disappear from this comparison. Preference is not evidence of authorship. The actual run and the gate must remain authoritative for independent review. Resolve the exact reviewed revision and its relevant author identities, including runner versus model, and explicitly handle unknown attribution.

### D11 — Process tasks unsupported (medium)

Lines 231–235, 274–286. QUEUE.md recognises process as a task kind; neither candidate selection nor the priority lists support it.

### D12 — Suppression hides alternative eligible tasks (medium)

Lines 411–419. If a model's best task is suppressed, the dispatcher skips the model instead of considering its next eligible candidate. Apply backoff when selecting among eligible candidates, without starving alternatives.

### D13 — Conversation association can be incorrect (medium)

Lines 273–340, 462–477, 517–577. The dispatcher stores a conversation against the intended task, while its wake prompt permits the model to claim different work. The interrupted-claim logic also replaces review-specific session keys with ordinary task keys. This can lose review context or resume the wrong conversation. Associate the session with the actual claimed task, runner and review role, and ensure that reassigned reviewers do not inherit the displaced reviewer's conversation or draft.

## Visibility and supervision

All three launches are noninteractive CLI runs displayed in terminal tabs: Claude uses claude -p, Sol uses codex exec --json, and Gemini uses agy -p. This is not equivalent to normal interactive Claude Code, Codex or Antigravity sessions.

Sol's renderer (lines 584–605) discards many event types, including completed command output. Claude's text output mode is not configured for detailed execution-event streaming. There is no explicit keep-open mechanism after the wrapper exits, despite the README promising the tab stays open; actual terminal behaviour depends on local configuration.

Retain complete local execution transcripts alongside readable live output, with an appropriate retention policy. Verify that session resume and tab behaviour actually meet the designer's expectations on the installed clients.

## Two Claude accounts

Keep the two-computer design and the distinction between model identity and runner identity. The existing GitHub claim protocol is a reasonable arbiter across computers. The README's claim that nothing is wasted if both Claude instances wake for the same task is optimistic: the loser may find nothing else to do and consume tokens for an idle run. Occasional collisions are an acceptable cost of simplicity; do not introduce distributed locking solely to eliminate them.

## Additional concerns

- Lines 90–94: show() treats every Git command failure as a missing file. Safety switches should fail closed when their presence cannot be determined.
- Lines 371–389: read the queue, switches and blockers at the exact fetched ops commit, not a moving origin/ops ref.
- Lines 121–125: lease parsing discards seconds.
- Lines 608–615: Gemini's last-conversation cache is not an unambiguous record of the launched session.
- Lines 571–572: a new Claude session ID is saved even if Claude failed before creating that session.
- prompts/claude.md assumes an empty cloud session and fresh clones, not a persistent local working copy.
- Existing hourly schedules and manual sessions do not participate in the dispatcher's local locking. Avoid concurrent use of the same working tree during migration and manual intervention.
- Prefer narrowly scoped unattended command permissions to blanket permission bypasses.

## Acceptance tests before unattended deployment

The core dispatcher is small enough for deterministic tests without any model calls. Use fake clocks, temporary repositories/state directories and stub subprocesses as appropriate.

- [ ] Fresh build, review, findings and merge handoffs.
- [ ] Expired task and ruling leases without a new Git commit.
- [ ] STOP, HOLD and per-model pauses, including unreadable safety-switch state.
- [ ] Milestone reviewer reassignment.
- [ ] Milestone merge followed by removal of HOLD and next-milestone planning.
- [ ] Launch failure and temporary usage-limit recovery, including alternatives under backoff.
- [ ] Hard timeout while stdout remains open, with termination of descendants.
- [ ] Overlapping ticks and atomic runner locks.
- [ ] Concurrent conversation record updates.
- [ ] Conversation continuation when actual claimed work differs from intended work.
- [ ] Two Claude runners and independent-review eligibility.
- [ ] Recorded M0 queue replay.

Replay the historical M0 queue states with recorded timestamps and compare scheduling decisions with RUN.md's expected behaviour. This directly exercises the rapid review handoffs that motivated the dispatcher. In addition, smoke-test actual Windows launch, timeout, permissions and session resumption with the installed CLI versions before cutover.

## Deployment recommendation

1. Fix D1–D6, reconcile selection with RUN.md, and add tests.
2. Replay M0 without model calls.
3. Observe live dry-run decisions alongside the existing schedules.
4. Replace one schedule at a time, provisionally Claude A, then Sol, Gemini and Claude B. Do not run both scheduling mechanisms against the same working copy concurrently.

There is no need for a full architectural rewrite or another expensive frontier-model review cycle. These are ordinary process-management, concurrency and scheduling defects amenable to automated testing. Preserve the small, standard-library-only dispatcher, GitHub's authoritative queue, and the existing safety and review gates.

## Review limitations

This was a static read-only inspection of the pinned revision, not a Windows runtime test. The installed CLI versions, actual session visibility and permissions were not verified. No automated suite was run; dispatcher test files were not found at the paths checked. Severity assignments and rollout order are Sol's recommendations, not designer rulings. The original review changed neither repository. This report is subsequently added at the designer's explicit request, without modifying the dispatcher, queue or protocol.
