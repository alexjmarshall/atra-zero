# M1 Milestone Review, Round 1 — Working Notes (Gemini, Second Reviewer)

- **Role:** Independent second reviewer (directly authorised by the designer; Gemini authored 7 `src/` commits on `m1-book` and is ineligible for formal review). No approval file and no queue edit.
- **Frozen head verified:** `atra-zero` `m1-book@4926eeb922f86bd088b11a2e1f77cb2246714813` (merge base with `main`: `372f11fd3ee3a0cd25b748462fd3bbfa77ee37c0`).
- **Specification read:** `atra-rpg` `main@1c4d8181ea9ed63ac668988c2e6a54ef5f27ce8c` (latest commit touching `zero/spec/`: `150d89ca`).
- **Independence note:** During pre-review check 1, `git log origin/ops -n 15 --oneline` displayed Sol's `M1.R1a` checkpoint commit subject lines, and `guide/Current Work.md` was opened to add this review's index line. Neither Sol's report nor Sol's notes were read before Gemini's report was finalised and pushed.

## 1. Local Executions vs Read-Only Checks

### Executed locally on Windows (`Node.js v26.14.0`, `m1-book@4926eeb`):
- `npm.cmd run typecheck` (`tsc --noEmit && tsc --project tsconfig.core.json`): **passed** (exit 0).
- `node scripts/coverage.ts close M1`: **passed** (`M1: nothing due is missing`, exit 0).
- Gate suite (`.github/gate/*.test.*`): **passed** (`44/44`, exit 0).
- All 145 non-sweep test files (`test/**/*.test.ts` excluding `m1-crash-*.test.ts`, run with `--import ./test/support/durability-opt-in.ts`): **passed** (`3390` total: `3382` pass, `0` fail, `8` skipped POSIX/Linux-only durability/pipe tests: `P1b`, `P3b`, `P5 D`, POSIX directory sync; exit 0).
- Standalone read-only reproduction script (`verify-findings.ts`, run from scratch directory against `m1-book@4926eeb`): reproduced Findings F1, F2, F3, F4, F5 with positive controls, and confirmed `steward.ts` `schemaFaults` matched `refusal-paths.ts` `schemaFaults` across 16 malformed steward request payloads (`0` diffs).
- Crash-sweep suite (8 `m1-crash-*.test.ts` files): started locally; `m1-crash-matrix.test.ts` and `m1-crash-admitted-glance.test.ts` X9 control passed before the heavy double-fault sweeps ran long (>5m on Windows). CI / Linux crash-sweep results recorded in `M1-closing.md` were **only read**, not reproduced in full locally.

### Read only (not executed locally):
- Linux POSIX durability / pipe-EOF tests (`8` skipped on Windows).
- Full double-fault completion of the 8 `m1-crash-*.test.ts` files (only started locally; full results in `M1-closing.md` read only).
- `atra-rpg` Python specification checker (`check_spec.py`) — not executed; spec check claims in amendment records read only.

## 2. Verified Findings (with Executable Proofs)

### F1 — `LedgerFold` and independent oracle `foldLedger` omit Part 8 §9/§40 (`M1.AMS`) request-to-record matching and `committed-empty` entry matching; `foldLedger` also drops `at` in `position()` and skips `notice.generation`
- **Files & lines:**
  - `src/core/ledger-fold.ts`: lines 571, 593–599, 629–630, 649–651.
  - `test/oracles/ledger-invariants.ts`: lines 37, 187–193, 250–257.
- **Specification:** Part 8 §9 step 2 and §40 (`M1.AMS`, including round-0 `M1.AMS-r0-F1` and round-1 `M1.AMS-r1-F1`):
  - A `release granted` record's `occasion` must equal its admission's `request.occasion`.
  - A `notice raised` record's `notice.generation` must equal the store's current generation at that record.
  - A `notice acknowledged` record's `raised` and its admission's `request.notice.cause` must both be the whole position (`commit`, `at`, `n`) of a `notice raised` in the store whose `notice.campaign` and `notice.generation` match `request.notice`.
  - A `committed-empty` notice's `concerns.entry` must match the empty close's `batch`.
- **Probe 1 output:**
  - `1a`: `release granted` naming `find-A` with admission `request: { occasion: 'find-OTHER' }`: `LedgerFold` returned `[]` (0 faults); `foldLedger` returned `ACCEPTED`.
  - `1b`: `notice acknowledged` naming `{commit:5, at:0, n:1}` with admission `request: { notice: { campaign: 'WRONG-CAMPAIGN', generation: 99, cause: { commit: 1, at: 99, n: 9 } } }`: `LedgerFold` returned `[]` (0 faults); `foldLedger` returned `ACCEPTED`.
  - `1c`: `notice acknowledged` with wrong `at` (`{commit:5, at:999, n:1}`) and no admission/receipt: `foldLedger` returned `ACCEPTED` because `position(p)` on line 37 drops `p.at` (`canon([p.commit, p.n])`) and line 257 checks neither admission nor receipt.
  - `1d`: `notice raised` with `generation: 99` in a generation-1 store (`M1.AMS-r1-F1`): `foldLedger` returned `ACCEPTED`.
  - `1e`: `committed-empty` notice with `concerns: { entry: 999 }` beside empty close `batch: 1`: `LedgerFold` returned `[]` (0 faults).

### F2 — `findOwedSessionCommits` in `src/adapters/node/generations.ts` anchors refused `session` openings on reopen (Part 8 §5, §9 step 2, §10 A73, §36)
- **File & lines:** `src/adapters/node/generations.ts`: lines 371–396.
- **Specification:** Part 8 §10 (*The anchor*, A73) and §36 (`M1.AMP`): *"Only B12 is anchored: a session's opening refused in the ledger alone (section 5) wrote no session entry, so it has no anchor and no copy."*
- **Defect:** `findOwedSessionCommits` matches any `receipt` whose token appeared in a `session` `admission` without verifying `obj.answer === 'wrote'` or that the commit carries the single B12 `world:session` entry. (It also scans records in one forward loop, so a commit with `receipt` before `admission` under §28 would be missed.)
- **Probe 2 output:**
  - Created real campaign with `createPlayCampaign`, committed a `B20` refused `session` opening (`answer: 'refused'`, 0 entries), closed, reopened with `openActive`.
  - `journal.sqlite` gained anchor `{ generation: 1, commit: 1, digest: '5a356e83...' }`.
  - Independent oracle `checkJournal` (`test/oracles/ledger-invariants.ts` lines 315–317) immediately threw `InvariantFailure: P8-I5: anchor-session`.

### F3 — Correction `payload.writes[*].cites` omitted from book check, reader check, and independent P7-I8 oracle (Part 1 §10, Part 8 §37 `M1.AMC`)
- **Files & lines:**
  - `src/core/checks.ts`: lines 301–318 (`checkCorrection`).
  - `src/core/audience.ts`: lines 656–677 (`citedSequenceNumbers`).
  - `test/oracles/warrant-audience-invariants.ts`: lines 270–290 (`checkAudienceHistory`).
- **Specification:** Part 1 §10 (amended by `M1.AMC`): *"The entries a correction cites, for every rule here and in section 7, are every entry its payload names: its `concerns`, its narrowing's `entry`, and each entry any of its `writes` cites."*
- **Defect:** `corrections.ts` checks `writes[*].cites` on steward requests, but `checks.ts` and `audience.ts` read only `entry.cites`, `payload.concerns`, and `payload.narrows.entry`. Worse, `warrant-audience-invariants.ts` reads only `p.concerns` and `e.cites`, omitting **both** `p.narrows.entry` and `p.writes[*].cites`.
- **Probe 3 output:**
  - Patent correction entry 3 (`concerns: [1]`, `writes: [{ shape: 'deal', cites: [2], fields: {} }]`, where entry 2 is `sealed`, `audience: { none: true }`):
    - `checkBatch` accepted (`undefined`; positive control with `concerns: [1, 2]` threw `ChecksRefused: correction-visibility: the correction's class must be "sealed"`).
    - `canReadEntry` returned `true` for player `lienhart`.
    - `checkWrittenAudiences` returned `ACCEPTED`.
  - Narrowing correction with `concerns: []`, `narrows: { entry: 2, to: [] }`: `checkWrittenAudiences` returned `ACCEPTED`.

### F4 — `openEngine` never enqueues `OwedStart` when a `release granted` commits live
- **File & lines:** `src/core/engine-opening.ts`: lines 461–475 (`write`).
- **Specification:** Part 8 §7 (*The steward's release*) & §8 (*The writer's order*): granting a release makes the exhausted finding owed again, eligible from the commit that granted it.
- **Defect:** `write()` calls `occasions.observe(w)` (which marks the finding owed in `occasions.owed()`), enqueues `copyOwed`, wait timers, and `noticeTimer`, but never calls `loop.add(owedStart(...))` for a committed `release granted` (compare `fail()` at lines 497–498, which does enqueue `owedStart`). Existing tests (`m1-steward-forcing.test.ts` lines 408–413, `m1-crash-run-deadline.test.ts` lines 23–35) hid this by committing `release granted` on a seeded store before opening `openEngine`.
- **Probe 4 output:**
  - Live `release` request through `RequestDesk` on running `openEngine`: returned `{ answer: 'operational', done: 'granted', ... }`, `life.occasions.owed()` held the finding, `onRunStarted` received `[]`.
  - Reopening `openEngine` on the same store immediately started run `n: 3`.

### F5 — Intra-commit record-order sensitivity in `Waits.observe` and `Occasions.observe` (Part 8 §28)
- **Files & lines:** `src/core/waits.ts` lines 71–86; `src/core/occasions.ts` lines 120–172.
- **Specification:** Part 8 §28: the order of records within a single commit decides nothing (except an opening's administrative commit under §47).
- **Probe 6 output:**
  - `Waits.from([wait opened BEFORE admission])`: threw `RangeError: a wait opened for w1, never admitted`.
  - `Occasions.from([4 commits with receipt BEFORE admission])`: `onRefused(run1, 5)` returned `undefined` instead of failing the run on the 5th refusal (normal order returned the failure).

### F6 — `coverage/manifest.json` falsely credits `P8-I3` (`run`) to tests that never execute `P8-I3`
- **Files & lines:** `coverage/manifest.json` line 298; `test/support/harness.ts` lines 400–427.
- **Defect:** `coverage/manifest.json` marks `P8-I3` `run.status: "passed"` citing `m1-invariant-hook.test.ts`, `m1-crash-message.test.ts`, and `m1-crash-run-deadline.test.ts`. None of those tests (nor `Harness.#checkBookPrefix`) invokes `checkRebuild`, `checkM1StatePrefix`, or any `P8-I3` ledger-canary check (`P7-I11` on line 176 correctly cites `m1-boundary-invariants.test.ts`, which actually invokes `checkM1StatePrefix` / `checkRebuild`).

### F7 — Half of M1's broken-engine controls (`X3`–`X6`, `X12`, `X15` R-check, `X16`) run only against a synthetic transition machine, not the real M1 engine
- **Files & lines:** `test/oracles/m1-broken-engines.md` lines 9–18; `test/oracles/request-occasions-reference.test.ts`; `coverage/manifest.json` lines 264–277.
- **Defect:** Although `Occasions`, `stewardOperations`, `RequestDesk`, and `openEngine` are built in M1, controls `X4`, `X5`, `X12`, and `X16` (as well as `X3`, `X6`, and `X15`'s primary R control; and `X2` on `request-reference.test.ts`) only test a synthetic reference model. Wiring `X16` to a live `openEngine` release would have exposed F4.

## 3. Audit of the Thirteen Delegated Technical Amendments (S211)
- Activation verified: `M1.DP` landed on `ops` at `51e84762` (4 Dec 2026 03:03 -0700); earliest delegated merge on `atra-rpg` was `M1.ADI` (`7b2d9239`, 4 Dec 2026 20:38 -0600).
- All 13 merge commits in `atra-rpg` have exact Sol-approved SHAs as their second parent; no undisclosed spec merges outside S211 and designer-ruled amendments (`M1.AN8`/`AN6`/`AN11`/`AN13`, plus rulings #23/#25/#29/#31/#32/#34/#76/#85/#86/#93/#97).
- Procedural observation: S211 lists `M1.AMW` in both the delegated table and "Escalated to the designer instead"; its final approval (`fb8ee7d4…-sol.md`) cites designer rulings #85 and #86 (superseding pure delegation). `M1.AMS` and `M1.AMX` similarly combine designer rulings (#76, #85) with delegated technical serialization.
- Substantive eligibility, correctness, and cumulative effect: all 13 are eligible, preserve game rules, architecture, confidentiality, and guarantees, and cumulatively tighten rather than relax checks — **but** three of them (`M1.AMS`, `M1.AMC`, `M1.AMP`) were only partially carried into engine and/or oracle code (F1, F2, F3 above).

## 4. Verdict
**revise first**
