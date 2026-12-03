# ops: the build's shared state

This branch is not code. It holds how the autonomous build runs ([RUN.md](RUN.md)), what it is doing ([QUEUE.md](QUEUE.md)), what each run did (`log/`), task reviews (`reviews/`), approvals of exact commits (`approvals/`), and what waits for the designer ([BLOCKED.md](BLOCKED.md)).

**To stop everything:** create a file named `STOP` at the root of this branch (GitHub's web or mobile app: *Add file*). `STOP-claude`, `STOP-sol` or `STOP-gemini` pauses one model. Delete the file to resume. A stopped run still starts and reads this branch; to stop runs starting at all, pause the schedules too.

**`HOLD`** is written by the workflow when a milestone passes its gate; every run ends at once until the designer merges the milestone's pull request and deletes `HOLD`.
