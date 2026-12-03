# M0 Milestone Review — Round 1 Working Notes (Gemini)

- **Task:** `M0.R1b` (brief S205, round 1 second review)
- **Reviewed commit:** `m0-foundation@0cf2bb28c4dc74e2bb0a826c1f51342096a400e8` (merge base with `main`: `d7d854fe902722598f5fdf5e0d7f531c95cf9b1e`)
- **Specification commit:** `atra-rpg/main@f872cb5cd800d104bf24ad4d8c94a94af5d920fe` (schemas/vectors pinned at `2612a8a259f5c9e228ba790d620fc5b771a62948`; no schema changes between `2612a8a2` and `f872cb5c`)
- **Status:** Review complete (**revise first**, 6 findings). Report written and committed locally in Gemini's `atra-rpg` clone at `main@0bb22a2b` (`research/platform/Atra Zero — M0 Milestone Review, round 1, 0cf2bb2, Gemini.md` + `guide/Current Work.md`), **blocked on pushing to `atra-rpg/main`** by an unsandboxed command permission denial (logged in `BLOCKED.md`). Did not read Sol's round-1 notes or report.

## What was read and run

- **Read:** Part 11, Part 8 (sections 0–5, 8–13, 16–27, A71–A74, S1–S11), Part 4 (sections 7–9), `PLAN.md`, brief S205; every file in `src/core/`, `src/adapters/node/`, `scripts/schemas.ts`, `test/oracles/`, `test/support/journal-driver.ts`, `test/vectors/json/make_raw.py`, and core/adapter unit tests.
- **Ran on Node v26.14.0 (Windows):**
  - `npm run check` (`tsc --noEmit`, `tsc --project tsconfig.core.json`, `node --test "test/**/*.test.ts"`): type checks clean; **251 tests, 245 pass, 0 fail, 6 skipped** (Linux-only skips on `win32`: P1b `strace`, P3b stale-WAL, 2 P5 D engine-kill oracle tests, 2 `node-supervisor.test.ts` engine-kill unit tests).
  - Platform-boundary grep on `src/core/**/*.ts`: clean (no `node:*`, `Date.`, `Math.random`, `process.`, `Buffer`, `globalThis`, or `crypto` calls).
  - Ten targeted adversarial probes against `NodeStore`, `NodeJournal`, `generations.ts`, and `log-inspector.ts` in temp directories; all 6 findings below reproduced directly.

## Findings (6; revise first; none requires a designer ruling)

1. **`src/adapters/node/store.ts:209-239` — `NodeStore.commits(from, to)` fails with `TypeError` or silently returns a gapped sequence on a damaged store.**
   - Repro: deleting commit 2 from a 3-commit store makes `commits(1, 3)` throw `TypeError: Cannot read properties of undefined (reading 'entries')` when commit 3 has entries/records, and silently return `[1, 3]` when commit 3 has none.
   - Spec: Part 8 S2 (whole and in order) and R2 (fail closed with `StoreDamaged`).
   - Fix: verify `rows.length === (to >= from ? to - from + 1 : 0)` and `rows[i].n === from + i` before indexing, throwing `StoreDamaged` on any gap.

2. **`src/adapters/node/generations.ts:445-465` — `openVerifiedGeneration` commits the journal witness before checking `latestAnchor`.**
   - Repro: an unwitnessed installed `g2` with a conflicting pre-existing anchor for `g2` in `journal.sqlite` advances `latestWitness` from `1` to `2` in `journal.sqlite` before refusing with `BookDamaged('anchor', ...)`.
   - Spec: Part 8, section 9, step 2 & R2 (*writes nothing at all* on any refusal).
   - Fix: run `latestAnchor` verification before calling `journal.recordWitness(pendingIntent)`.

3. **`src/adapters/node/generations.ts:180-263, 399-475` — `openVerifiedGeneration` silently skips corrupt ledger JSON and leaks raw `StrictJsonError` / `RangeError` / `ERR_SQLITE_ERROR` instead of `BookDamaged`.**
   - Repro: (a) a tampered `generation` record with duplicate JSON keys in `g1` is silently skipped (`parseRecordJson` returns `null`) and `openActive` succeeds; (b) duplicate-key JSON in an entry under an anchor leaks raw `StrictJsonError` (`failed = undefined`); (c) a non-SQLite `g1/store.sqlite` leaks raw `ERR_SQLITE_ERROR` (`failed = undefined`).
   - Spec: Part 8, section 9, step 2 & section 19 (`book-damaged`); Part 11 pin 11.
   - Fix: fail closed with `BookDamaged('schema', ...)` on invalid JSON/non-object ledger records; map `StrictJsonError`/`RangeError`/`StoreDamaged` from `commits`/`exportPrefixBytes` and SQLite corruption errors in `openInspected` to `BookDamaged('schema' | 'gap', ...)` (preserving `test/oracles/checked-copy.test.ts:276`'s unanchored-entry contract).

4. **`src/adapters/node/generations.ts:584-625, 684-704` — `restoreFromCopy` and standalone `anchorSession` create an empty `journal.sqlite` when missing, and `anchorSession` anchors superseded or witnessless generations.**
   - Repro: deleting `journal.sqlite` and calling `restoreFromCopy` creates a counter=0 `journal.sqlite` on disk before throwing; calling `anchorSession` creates a counter=0 witnessless `journal.sqlite` and succeeds; calling `anchorSession(root, genesis, 1, 1)` after `g2` is witnessed succeeds and anchors superseded `g1`.
   - Spec: Part 8 S7 and A73.
   - Fix: check `existsSync(journalPath(root))` in both before opening `NodeJournal`; in `anchorSession`, verify `journal.state().latestWitness?.generation === generation`.

5. **`src/adapters/node/log-inspector.ts:339-364`, `src/adapters/node/generations.ts:381-513`, `src/adapters/node/store.ts:241-243` — `opened.store.tails()` returns `[]` even when pending torn-tail reports exist.**
   - Repro: placing a 10-byte torn WAL header in `g1/store.sqlite-wal` and calling `openActive` yields `opened.pendingTails = [{ identity: "wal:none:0+10:bf52943413e4b2e6", bytes: 10 }]` while `await opened.store.tails()` returns `[]`.
   - Spec: Part 8 S3/S5/A71, Part 11 pin 4, `Store.tails()` contract (`src/core/ports/store.ts:111-112`).
   - Fix: wire `store.tails()` on inspected `OpenedGeneration` instances to return live pending `TailReport[]` (updating on `forgetRecorded`/`forgetRecordedTails`).

6. **`src/adapters/node/log-inspector.ts:165-171, 188-195` — On a reused WAL, `readWal` counts leftover frames from an earlier WAL salt into a current tear's `bytes` and `identity`.**
   - Repro: a WAL with committed current-salt frames + 1 torn current-salt frame (`4120` B) + 2 leftover earlier-salt frames (`8240` B) reports `bytes: 12360` and hashes the earlier-salt frames into `report.identity`.
   - Spec: Part 11 pin 4 (tell current log's torn tail from earlier log's frames by salts); Part 8 `crash:notice` `bytes`.
   - Fix: bound the torn slice passed to `tear()` to contiguous current-salt frames/fragments starting at `committedEnd`, while still truncating the WAL to `committedEnd`.

## Non-blocking observations

- M1 opening phase-1 seam (`generations.ts:445-474`): M1 will need full book/ledger/fold checks to run before `openActive` writes witnesses or owed anchors.
- Pin 6 local read-back (`generations.ts:529-565`): `verifyAndWriteCheckedCopy` checks in memory/scratch before `writeFileDurable`, not by reading back `copyFile` after write.
- `NodeSupervisor.start` (`supervisor.ts:56-75`): should freeze a shallow copy of `run` so later caller mutation cannot alter reported identity.
- Oracle coverage notes: CI `store-crash.test.ts` defaults to 12 kills / 2 tears; `supervisor-p5.test.ts` tests single live run per supervisor (multi-run covered by unit tests); `FakeTransport` will need a restore-return hook in M1.
