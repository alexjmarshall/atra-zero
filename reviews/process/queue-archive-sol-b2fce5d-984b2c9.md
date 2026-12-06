# Queue archive change — independent review (Sol)

Date: 5 December 2026. Agents: none; work inline. Designer-requested manual review and publication; no queue task was identified on current ops.

## Revisions and verdict

- main base: 93816a5a2f51002787225ac521bbe82d443e9f31; fix/gate-queue-archives: b2fce5ddc2b97afd2386c20ece6d513c4a078d88 — **changes requested**.
- ops base: 96ce1c9f7276acf71ded9dd7201b8b72fcfe083a; fix/queue-archive: 984b2c94726e8f730cc63a431be7fccafa2b6d9a, including 9b35ca474a976f4c62655e64a156c748e2498260 — **changes requested** (procedure; dispatcher implementation passes inspection).

Both comparisons contain exactly the named commits, no unrelated changes. Reviewed the patches, surrounding gate and dispatcher implementation, actual queue and M0 archive at the ops base, AGENTS.md, RUN.md and relevant procedure provisions, including the ops workflow that loads the gate from main.

## Blocking findings

### QA-F1 — Gate trusts archive entries ignored by dispatcher

[gate.mjs lines 130–140](https://github.com/alexjmarshall/atra-zero/blob/b2fce5d/.github/gate/gate.mjs#L130-L140); scope selection lines 225–229.

The gate's pin regex accepts any task state in every archive. It also does not give the active queue precedence when a task ID occurs in both places. The dispatcher accepts only archived [x] lines and suppresses archived IDs present in the active queue.

Independently exercised the actual gate pin regex and scope-selection expression in JavaScript on these adversarial inputs (each line uses the normal queue syntax, with the indicated state, ID and SHA prefix):

| Input | SHA prefix judged | Actual scope IDs | Expected |
|---|---|---|---|
| Archive only: [r] M1.MH abcdef0 | abcdef0 | M1.MH | none |
| Queue: [r] M1.MH 1234567; archive: [x] M1.MH abcdef0 | abcdef0 | M1.MH | none from stale archive |
| Queue: [r] M1.MH abcdef0; archive: [r] M1.RS abcdef0 | abcdef0 | M1.MH, M1.RS | M1.MH |

The first can supply a scope for an otherwise unpinned approval; the second can leave an obsolete approval eligible when the current task has a different revision; the third can cause an ambiguous-scope failure for a legitimate approval. These are scope-selection controls, not executions of the entire gate; actual approval additionally requires its normal target and independence checks.

Required: align gate archive authority with dispatcher semantics: only [x] archive entries; ignore archive IDs present in QUEUE.md, even where the active entry has no SHA. Test these three cases and the no-SHA variant. Preserve all existing valid pins.

### QA-F2 — Manual dependency rule lacks live queue precedence

[RUN.md step 3, line 40](https://github.com/alexjmarshall/atra-zero/blob/984b2c9/RUN.md#L40).

“every task named in its `after` is `[x]`, here or in an archive (`QUEUE-M<n>.md`);” permits a manual runner to treat a dependency as satisfied by an archived [x] duplicate while the active line is unfinished. The dispatcher correctly rejects this.

Required: state that the active queue wins, e.g. “every `after` task is `[x]` in the queue or, if absent there, in a `QUEUE-M<n>.md` archive;”. Keep the core below 20,000 UTF-8 bytes. Clarify that other completion lookups (notably M1.DP's delegated-authority activation fence) must recognise archived completed control tasks; do not narrow authority or bypass its other conditions.

## Checks that passed

**Pin preservation:** fetched QUEUE.md and QUEUE-M0.md at 96ce1c9. Using the exact gate regex, extracted and sorted the (ID, SHA-prefix) multiset before and after simulating an atomic relocation of all active [x] lines unchanged to QUEUE-M1.md. Old 146 pins (106 queue, 40 M0 archive); new 146 pins (5 queue, 40 M0 archive, 101 M1 archive). No lost or altered pairs; 43 pins have gate-eligible task IDs. This establishes equivalence of pin inventories under a clean migration, not an end-to-end replay of every approval. The migration itself was not part of the reviewed commits.

**Dispatcher:** inspected join_queue, archive_names, queue_at, recovery_queue_at and all changed readers. Only [x] archive lines are appended; parsed active IDs suppress duplicates; candidates and area claims exclude completed tasks. The archived [x] dependencies satisfy after. Reads share one ops commit, including recovery and historical progress comparison. Moving a line unchanged preserves its parsed line identity and does not count as progress. Backup filenames are excluded. No blocking dispatcher-code finding.

**RUN.md:** independently counted 19,995 UTF-8 bytes at the reviewed revision. The shortened step 2a and 7 instructions still point to the section requiring the rulings procedure in full. Required fields, pins, ruling links and approval markers are preserved. The archive move is in the same commit and archived lines are immutable. Aside from QA-F2, no unrelated rule change identified.

## Rollout

1. Correct and independently review gate; designer merges into main first, because the ops workflow uses main's gate.
2. Correct and review RUN.md; designer merges the ops change.
3. Update dispatcher copies on both computers before moving any completed lines.
4. Move existing completed lines atomically and preserve their pins and fields.
5. Verify identical pin inventory, equivalent gate verdicts, and unchanged dispatcher eligibility on the actual migrated snapshot.

## Execution and publication limits

Exact source and diff inspection, independent JavaScript pin-inventory comparison and adversarial pin/scope controls, and UTF-8 byte count were performed in chat. The full gate and dispatcher suites were not independently run. The author's reported gate count is 40; dispatcher count is 82 (the dispatcher commit also records one skipped test). Full infrastructure-review execution requirements remain in force; this findings report is not an approval. No approval record, queue transition, merge or source changes are authorised by this report. Published as a standalone process review at the designer's express request.
