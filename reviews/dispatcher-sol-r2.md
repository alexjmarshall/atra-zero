# Dispatcher review — Sol, round 2

**Date:** 3 December 2026  
**Reviewed:** [ops@941e212a19d818cdd5d9052787eb342fc5f5ae27](https://github.com/alexjmarshall/atra-zero/commit/941e212a19d818cdd5d9052787eb342fc5f5ae27)  
**Previous review:** [dispatcher-sol.md](dispatcher-sol.md)  
**Author's response:** [dispatcher-sol-response.md](dispatcher-sol-response.md)  
**Verdict:** Revise once more, then proceed to Windows smoke testing.  
**Scope:** Complete revised dispatcher, acceptance tests, historical M0 test, documentation, example configuration and Claude's local prompt. Static review; not a task or milestone approval.

## Overall assessment

A substantial improvement. Claude has addressed every original finding to some degree. The replacement of permanent suppression with backoff, per-runner session files, explicit milestone planning wake, and local Claude prompt are all good changes. The dispatcher is now close to usable; another broad architectural review is unnecessary.

Remaining defects are concentrated in exceptional concurrency and process-management paths. Unattended operation needs reliable recovery in precisely these circumstances.

## Original findings

| Finding | Status |
|---|---|
| D1 — Hard timeout | Partial; D15 |
| D2 — Atomic locking | Partial; D14 |
| D3 — Permanent wake suppression | Resolved |
| D4 — Concurrent session storage | Resolved |
| D5 — Milestone transition | Resolved for M0/M1; general boundary cases remain |
| D6 — Interrupted rulings | Resolved |
| D7 — Reviewer reassignment | Partial; D17 |
| D8 — Task priorities and eligibility | Partial; D16 |
| D9 — Area reservations | Resolved |
| D10 — Authorship detection | Partial; D22 |
| D11 — Process tasks | Resolved |
| D12 — Suppression of alternatives | Resolved |
| D13 — Conversation association | Partial; D18 |

Six resolved, seven partially resolved (counting D5 conservatively), none wholly unaddressed.

All dispatcher.py line references below refer to [the frozen reviewed source](https://github.com/alexjmarshall/atra-zero/blob/941e212a19d818cdd5d9052787eb342fc5f5ae27/dispatcher/dispatcher.py).

## Remaining high-priority findings

### D14 — Tick lock still has a race condition (high; D2 follow-up)

Lines 560–568, 1007–1018. O_EXCL makes creation atomic, but creating the file and writing its contents are separate operations. Tick A can create an empty lock and be descheduled before writing its metadata. Tick B reads that empty file, treats it as stale because there is no valid PID, deletes it, creates its own lock and proceeds. Tick A writes to its original file handle and also proceeds. Both believe they acquired the lock.

Additionally, a tick older than ten minutes can have its lock removed even when its process is still alive.

The current tests exercise contention against an already populated lock, not contention during creation or recovery.

**Required correction:** make acquisition, ownership and stale-lock recovery genuinely mutually exclusive. Consider an OS-backed lock rather than continuing to refine a bespoke file-lock protocol. Test overlapping acquisition during initialization and stale-lock recovery.

### D15 — Timed-out runs can still release their locks while alive (high; D1 follow-up)

Lines 964–993. The output-reading thread fixes the original Codex timeout defect. However, after attempting to kill the process tree, the wrapper waits 30 seconds; if the process remains alive, it catches TimeoutExpired, does nothing and proceeds to release the lock. The Windows kill_tree implementation also ignores taskkill's result.

A failed termination can therefore permit another run in the same checkout. There is a related case where the immediate CLI process exits but leaves descendants running: the wrapper waits briefly for the reader thread and releases its lock without establishing that those descendants are gone.

**Required correction:** do not release the runner's lock until the associated execution has genuinely stopped. If termination cannot be confirmed, quarantine the runner and report the problem. The new timeout test demonstrates successful termination of an ordinary POSIX process tree, not this stronger guarantee. Test failed termination and descendants surviving the immediate parent's exit, as well as native Windows behaviour.

### D16 — Preference is not proof a task contains no engine code (high; D8 follow-up)

Lines 402–405. Sol is now offered build tasks marked prefer sol, on the assumption that these tasks contain no engine work. Preference (who should undertake work) and eligibility (who is permitted to undertake it) are different concepts. Sol's independence from engine code is a structural milestone-review requirement, not a scheduling preference.

The acceptance test enshrines this assumption instead of testing the underlying constraint.

**Required correction:** either retain the conservative prohibition on Sol taking build tasks or introduce an explicit machine-readable designation for non-engine builds. Sol recommends the former for now because such tasks are rare. This is not a demonstrated review-gate bypass: the actual run and gate retain their protections. Nevertheless, the dispatcher should not encode an unsupported eligibility invariant.

## Remaining medium-priority findings

### D17 — Reassignment can be requested prematurely (medium)

Lines 461–476. Reassignment does not check review prerequisites, so a reviewer can be reassigned while preceding correction tasks are unfinished. No historical log is also treated as immediate evidence of three hours' inactivity.

Distinguish an unavailable reviewer from one who has not yet had an opportunity to undertake the review. Retain the existing RUN.md independence and reassignment requirements.

### D18 — Conversation attribution remains ambiguous (medium)

Lines 884–914, 990–992. Actual run logs are an improvement, but attribution still uses approximate timestamps, runner names and the task recorded at run end. If a conversation for task A is resumed but actually works on B, the same conversation can remain associated with both. If the task ID remains unchanged but work changes from implementation to review, the original key is retained without checking the role. A run that dies before publishing its log is inherently ambiguous under this scheme.

Recommend a unique dispatch/run identifier in the wake prompt and run log, so association does not have to be inferred from timestamps. Do not treat an unconfirmed association as authoritative.

### D19 — Dry runs can kill real processes (medium; correct before unattended deployment)

Lines 587–615, 620–635, 1027–1034. Planning invokes runner_busy(), which can terminate overdue processes and remove their locks. Dry-run mode uses the same planner and also prunes old files. Thus tick --dry-run is not strictly observational. This is particularly undesirable during migration, when dry runs should be a safe way to inspect scheduling.

Separate observation from recovery actions. A dry run should neither terminate another process nor remove its lock or prune its files. Test with an overdue live runner.

### D20 — Gemini transcripts are not captured (medium)

Lines 934–963. The README promises full output for each run in state/transcripts/, but Gemini bypasses capture because piping reportedly makes agy hang. The wrapper prints a transcript path for Gemini without creating it.

Accurately document the limitation and avoid announcing a nonexistent transcript. Full Gemini capture can be deferred if it is difficult to implement without compromising normal CLI operation.

### D21 — M0 replay does not test scheduling decisions (medium)

[test_dispatcher.py:410–439](https://github.com/alexjmarshall/atra-zero/blob/941e212a19d818cdd5d9052787eb342fc5f5ae27/dispatcher/test_dispatcher.py#L410-L439). The historical test checks two invariants: Sol receives no build without prefer sol, and no model other than the named reviewer is offered a milestone review. It does not exercise the actual planning algorithm, compare decisions against expected choices, or reconstruct historical switches, rulings, backoff, area reservations or transitions. Attribution also depends on present-day task branch heads instead of fully reconstructed historical states.

Describe this as a historical queue invariant scan rather than a scheduling replay. A richer replay is desirable but not a blocker for initial supervised deployment.

### D22 — Unknown authorship still falls back to guesses (medium)

Lines 423–449. Runner/model attribution has improved, but missing or unknown authorship still results in guesses from preference or prose such as Not by Claude. These do not establish the author of an exact revision, especially for amendments and administrative PRs.

The run and gate remain authoritative. Acceptable as an initial scheduling limitation, provided the dispatcher never purports to certify review independence.

## Assessment of tests

**Good coverage:** ordinary handoffs, task and ruling lease expiry, stop switches, milestone transition, launch failure, backoff, alternate candidates, concurrent session files and basic runner identity.

**Incomplete coverage:** lock creation races, stale-lock reclamation, failed termination, orphaned descendants, ambiguous conversation attribution and reassignment before prerequisites are met.

**Unverified:** native Windows process management, actual CLI launch and resume syntax, terminal behaviour, permissions and Windows Task Scheduler interaction.

Specific smoke-test concern: Task Scheduler is instructed to launch pythonw.exe, and the dispatcher starts its terminal wrapper with sys.executable. This could select pythonw.exe for the supposedly visible wrapper too. Verify actual terminal stdout/stdin behaviour and use the console interpreter for terminal children if necessary.

## Deployment recommendation

The dispatcher should not become a development project in its own right. Its purpose is to accelerate Atra Zero.

**Correct before unattended use:**
- [ ] D14 — Reliable lock ownership and recovery.
- [ ] D15 — Confirm termination before releasing locks.
- [ ] D16 — Preserve Sol's engine-code independence.
- [ ] D19 — Make dry-run planning observational.

**During supervised rollout:**
- [ ] Actual Windows launches for all three tools.
- [ ] Timeout and interrupted-run recovery.
- [ ] Conversation resumption.
- [ ] Terminal visibility, including pythonw.exe versus console interpreter, and permissions.

**May be refined after deployment:** more precise reviewer reassignment, unique run identifiers for conversation attribution, better historical replay, Gemini transcript capture and more complete authorship hints. Correct misleading documentation where a feature is deferred.

After the four required corrections and Windows smoke testing, begin a supervised Claude-only rollout before switching the other schedules. No need to insist every secondary issue be resolved first or commission another broad frontier-model review.

## Review limitations

Sol independently inspected the revised implementation and test assertions, but did not execute the suite or independently verify Claude's reported passing results. Windows-specific concerns require testing on the designer's machine. Severity classifications and the proposed phased rollout are recommendations, not designer rulings. The re-review was originally read-only; this report is added subsequently at the designer's explicit request without changing the dispatcher, queue or protocol.
