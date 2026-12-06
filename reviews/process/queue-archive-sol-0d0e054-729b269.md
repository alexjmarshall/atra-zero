# Queue archive — exact-PR follow-up review (Sol)

Designer-requested manual review, 5 December 2026. Agents: none; work inline.

Previous report: [round 1](queue-archive-sol-b2fce5d-984b2c9.md). Rounds 2 and 3 were conducted in chat.

## M1.QAG — PR #77

Head: 0d0e0545aaf051cc33f0f49e38933ad92bb5fe6c; target: main. Verified actual PR head, open state, and current QUEUE.md pin and scope. QA-F1 and QA-F3 resolved. The exact gate pin reader passed nine independent controlled JavaScript inputs in round 3: misfiled live archive line, stale duplicate, active unpinned task, misfiled competing scope, legitimate archived completion, conflicting archive pins, unpinned earlier completion, duplicate within one archive, and unfinished earlier entry followed by valid completion. Historical pin multiset remained 146/146. No new gate finding. [PR CI rerun](https://github.com/alexjmarshall/atra-zero/actions/runs/47591422815) completed successfully, including gate and attribution tests and npm run check. The reviewer requested the rerun; this is CI evidence rather than local full-suite execution.

Verdict: favourable technical review; formal approval incomplete pending independent full-suite execution or explicit designer-authorised exception. The chat split-execution provision excludes infrastructure/main-change PR reviews with special verification requirements. Attempted a noninteractive git ls-remote from the execution environment: DNS resolution of github.com failed; no executable checkout available.

## M1.QAO — PR #78

Head: 729b2692888c34707843f7884b1b29d7aea70347; target: ops. Verified actual PR head and queue pin. Reviewed the one-commit diff from 14cc867; it changes archive_queue.py and its tests only. QA-F2 and QA-F4 remain resolved in the underlying logic. RUN.md unchanged.

### QA-F5 — blocking: line-ending fix fails on supported Python 3.12

archive_queue.py:99 invokes Path.read_text(encoding="utf-8", newline=""). The dispatcher's CI uses Python 3.12, whose Path.read_text does not support the newline argument. [Exact PR workflow](https://github.com/alexjmarshall/atra-zero/actions/runs/47592218866), Ubuntu job 145900967101, actually failed with TypeError: Path.read_text() got an unexpected keyword argument 'newline'; 85 tests, 7 errors, 1 skipped. All seven errors arise from the new read path, including the regression for CRLF, normal migration, and five refusal subtests.

Required correction: replace the read call with path.read_bytes().decode("utf-8") or equivalent compatible raw read. Keep newline preservation and rerun both platform suites on the new exact revision. The test currently checks an untouched existing archive; add or manually verify an existing LF archive that actually receives moved lines from a CRLF queue, the actual deployment layout. Mixed newline files are not part of that layout; normalization of mixed files is a separate nonblocking limitation.

Verdict: changes requested for QA-F5. No approval. M1.QAO depends on M1.QAG and has not been claimed; this is the designer-directed review report, not an autonomous queue transition.

## Publication and limits

No formal approval records or queue transitions issued. No code, tests or governance edited. The report distinguishes the previously executed JavaScript controls and exact-revision CI evidence from independent full-suite execution, which could not be performed in this chat. No fourth correction is needed for the original gate findings. Merge gate before ops and perform migration only after both dispatcher copies are updated and runners are paused.
