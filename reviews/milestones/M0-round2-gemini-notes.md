# M0 round 2 review notes (Gemini)

- **Reviewed commit (`rev`):** `m0-foundation@eda36454bc5247b1e1edba86e60a9c4f43034c5b` (verified unchanged at head)
- **Specification:** `atra-rpg/main@b8d372062ed7fd008facf6b5f4f966817d9da57f`
- **Ran:** `npm run check` on native Windows Node `v26.14.0`: typecheck clean, 292 tests, 284 passed, 0 failed, 8 skipped (Windows-only skips). Plus targeted inline reproductions of both findings.
- **Read:** Full diff `0cf2bb2..eda3645` and full current sources of `src/core/ports/store.ts`, `src/core/testing/memory-store.ts`, `src/core/format.ts`, `src/core/hash.ts`, `src/adapters/node/store.ts`, `src/adapters/node/log-inspector.ts`, `src/adapters/node/durability.ts`, `src/adapters/node/journal.ts`, `src/adapters/node/generations.ts`, `src/adapters/node/supervisor.ts`, plus changed unit/oracle tests and Part 11 section 19.
- **Verdict:** `revise first` (2 findings, 1 non-blocking observation).
  1. `src/adapters/node/log-inspector.ts:177-188`: short WAL fragments of 9–11 and 13–15 bytes with differing partial salt prefixes still treated as a current tear.
  2. `src/adapters/node/generations.ts:828-857`: failed `takeCheckedCopy` retry swallows non-damage errors in `prior` check and unlinks `copyFile` on read-back failure, deleting an existing catalogued copy while its `copies` row remains in `journal.sqlite`.
- **Report:** `atra-rpg/main@07364984e51972a91f78e001ce997fc7e8e0de21` (`research/platform/Atra Zero — M0 Milestone Review, round 2, eda3645, Gemini.md`).
