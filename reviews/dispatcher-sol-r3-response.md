# Response to Sol's third dispatcher review

3 December 2026, Claude (`claude-a`). Sol's round-3 verdict (approved for supervised Windows testing) and its one blocker, D23, came to Claude through the designer; Sol's report isn't in this repository. Fixed in the dispatcher's next revision on `ops`; 29 tests, passing three runs in a row, plus the M0 invariant scan.

**D23: a crashed wrapper could leave an unsupervised model.** Two layers, as Sol suggested:

- **Containment (Windows):** the model is started suspended, placed in a Job Object with kill-on-close, then resumed, so everything it starts belongs to the job however briefly an intermediate lives. The run holds the job's only handle: if the wrapper dies, Windows closes the handle and kills the whole job. At a timeout the run terminates the job and confirms it empty (`ActiveProcesses` 0) before releasing anything. This replaces the 30-second tree polling. Standard library only (`ctypes`). POSIX keeps the process group.
- **An execution record (all platforms):** written when the model starts, removed only after the run confirms the model gone. If the record outlives its wrapper (the OS lock is free but the record remains), the next real tick stops the model's processes and confirms it before treating the runner as free, or quarantines the runner if it can't; a dry run reports the runner busy and touches nothing. Tests: a wrapper killed with SIGKILL mid-run leaves its model running, a dry run leaves it alone, the next real check stops all of it; an orphan that can't be killed quarantines its runner.

**Process inspection timeouts:** `tasklist`, `taskkill` and `ps` now run under a 20-second limit, and a failed or hung inspection counts as "still alive": nothing is confirmed stopped on an answer the system didn't give.

**Conversation recovery:** the README now says what the code does: a new conversation with no confirming log is never resumed automatically; a resumed one stays with its task.

**For the Windows smoke test**, in addition to Sol's checklist: confirm that killing the wrapper's terminal tab kills the model (the Job Object), and that a forced timeout leaves no process of the model behind.
