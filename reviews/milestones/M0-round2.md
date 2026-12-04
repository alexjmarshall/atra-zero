# M0, round 2, consolidated

Consolidated by Gemini (task `M0.C2`), 4 December 2026, under RUN.md, *The review cycle*, step 3. Consolidation adds no judgement: every finding below is the reviewers', with its source; grouping into correction tasks is scheduling only.

- **Reviewed commit (`rev`):** `m0-foundation@eda36454bc5247b1e1edba86e60a9c4f43034c5b` (still the branch's head at consolidation).
- **Independent review (`M0.R2a`), Sol:** verdict *revise first*, two findings. [Report at `atra-rpg@b8d37206`](https://github.com/alexjmarshall/atra-rpg/blob/b8d372062ed7fd008facf6b5f4f966817d9da57f/research/platform/Atra%20Zero%20%E2%80%94%20M0%20Milestone%20Review%2C%20round%202%2C%20eda3645%2C%20Sol.md).
- **Second review (`M0.R2b`), Gemini:** verdict *revise first*, two findings and one non-blocking observation. [Report at `atra-rpg@07364984`](https://github.com/alexjmarshall/atra-rpg/blob/07364984e51972a91f78e001ce997fc7e8e0de21/research/platform/Atra%20Zero%20%E2%80%94%20M0%20Milestone%20Review%2C%20round%202%2C%20eda3645%2C%20Gemini.md).

Four findings in all, representing **two distinct defects**, both raised independently by both reviewers. Neither finding contradicts the other, neither reviewer rejects one of the other's, and neither asks for a ruling, so nothing goes to the designer.

**Approvals.** No milestone approval exists for round 2 (both verdicts were findings) or for any earlier round, so nothing moves to `approvals/superseded/M0-round2/`. The two files with `scope: M0` (`25baf54…-gemini.md`, `25baf54…-sol.md`) approve pull request #1's head for task M0.G, already merged into `main`, and stay.

## Findings, by correction task

### M0.F2.1 · checked-copy retry preserves the prior verified copy (`src/adapters/node/generations.ts`)

- **S1 = G2 (Sol 1, Gemini 2). A failed checked-copy retry can delete the last verified copy while its catalogue row remains.** `generations.ts:828–857` catches and swallows every error while rechecking an existing `copyFile` (`catch { prior = false; }`), overwrites `copyFile` in place before verifying the replacement, and unlinks `copyFile` (`rmSync(copyFile, { force: true })`) when read-back fails. Sol reproduced this with no external write via `opened.takeCheckedCopy(0, { chunkBytes: Number.MAX_SAFE_INTEGER })` (accepted by `chunkBound`, failing `Buffer.alloc(chunkBytes)` in `readBackCopy`, deleting the first copy while `lookupCopy(identity)` still names it); Gemini reproduced it with a retry whose `prior` check failed and whose read-back faulted. Both ask: keep the prior verified copy and its catalogue intact on any failed retry — keep the attempt's file distinct from the retained copy until verification succeeds (or never overwrite/unlink a retained copy before a verified replacement exists, and do not swallow operational/non-damage errors during the prior check). Test a same-identity retry with an injected read-back failure (including an unallocatable `chunkBytes` or read-back fault) and assert that the prior verified copy remains byte-identical, on disk, and restorable. *Part 8, section 10; Part 11, section 8 pin 6 and section 12 C2.*

### M0.F2.2 · short WAL fragments with a conflicting partial salt prefix (`src/adapters/node/log-inspector.ts`)

- **S2 = G1 (Sol 2, Gemini 1). A short WAL fragment with a known differing salt prefix is still treated as a current tear.** `log-inspector.ts:177–188` compares `salt1` only when `left >= 12` and `salt2` only when `left >= 16`. In a WAL frame header, `salt1` occupies bytes `8..11` and `salt2` occupies bytes `12..15`, matching header bytes `16..23`. A fragment of 9–11 bytes already holds 1–3 bytes of `salt1`, and a fragment of 13–15 bytes holds all of `salt1` plus 1–3 bytes of `salt2`; when any present salt byte disagrees with the header's salt, `readWal` currently treats the fragment as belonging to this log instance (producing a spurious tear report when alone after `committedEnd`, or inflating `report.bytes` and altering the identity after a current torn frame). Both ask: compare the salt bytes byte-by-byte across the bytes the fragment actually holds (`8 .. min(16, left) - 1` against header bytes `16..23`), keep `<= 8`-byte fragments (holding no salt bytes) with this instance, update `test/unit/log-inspector.test.ts:239–240`, and add both conflicting and matching fragment controls covering 9–11 and 13–15 bytes (including partial `salt2`) while keeping whole-word and full-frame cases passing. *Part 11, section 8, pin 4 ("by their salts"); Part 8, S3 and `crash:notice` `bytes`.*

## Other observations (no task)

Gemini's non-blocking observation: `src/adapters/node/generations.ts:974` (`journal.recordWitness`), `1001` (`journal.state`), and `1015` (`journal.recordAnchor`) in `restoreFromCopy` and standalone `anchorSession` are not wrapped in `fromJournal(...)`, unlike the opening paths.

## Round 3

Added to the queue after both corrections: `M0.R3a` (independent, reviewer Sol: 0 of 33 engine-source commits under `src/` on `m0-foundation@eda3645`, rechecked by Sol; recheck against the branch when `rev` is set), `M0.R3b` (second, reviewer Gemini), and `M0.C3` (consolidation, `any model`), `rev —`, keeping the previous round's reviewers. Under RUN.md, *The review cycle*, step 6, if round 3 still has findings, consolidation sends them to the designer.
