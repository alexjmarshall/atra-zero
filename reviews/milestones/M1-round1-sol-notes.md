# M1 round 1 · Sol · working notes

Formal review of 4926eeb922f86bd088b11a2e1f77cb2246714813 from 372f11fd3ee3a0cd25b748462fd3bbfa77ee37c0. S211 and specification pin atra-rpg 841c60866c34dcb0a7372d03679f448f3106b0e7. No other round judgement consulted. Designer release verified at ops 6220677, M1.Z archived, R1a assigned, switches absent. No changes to either engine or specification.

## Independence

Compared main and frozen head via GitHub, walked the 689 commits above the merge base. Applied main's .github/gate/agent.mjs authorsFromMessage including recovered provenance to src history minus base history. Of 104 non-merges, Claude 97, Gemini 7, Sol and unknown zero. Checked the nine Sol merges and the unattributed 02c4bc6 against parent/base trees. Each Sol merge has the unchanged side or identical source trees. The unattributed merge matches the disjoint automatic result by blob. No Sol or unknown engine contribution. Used GitHub objects and the gate's attribution function, no synthetic approval or status post.

Next, audit Parts 1 and 8 against the implementation, probe faults and inspect the hook, matrix, broken engines, coverage and all thirteen amendment diffs. No verdict yet.

## Executed probes and open findings

Fetched the pinned tree through GitHub and checked 353 local code/test/config/data blobs by Git SHA-1. Node 26.14.0. No npm registry here. Ran using the lock versions from their upstream source tags (cfworker 4.1.7, noble-hashes 2.4.0, canonicalize 5.1.0), transpiled locally, not an npm ci reproduction. Exact CI 48923269788 read, 11/11 jobs successful. Local suites in progress.

- Part 8 §8, I6. Using the m1-crash-message.test.ts actual desk wiring, FakeClock, a blocked B12 anchor and loop.add of an earlier delivery writing a shown entry, then a message through the desk, release anchor. Commits were opening, world, said, shown. Also setHold with empty dependencies, message before lifting it, seq already 1. Life.request (engine-opening.ts:624–637) via loop.exclusive (loop.ts:138–157,247–255) bypasses the order and hold.
- §10 A73, B12. Same opening, omit anchor and copy as the B12 sweep does. Session commits and returns wrote, no anchor. Guard at engine-opening.ts:346 only rules out copy without anchor. Distinguish test ports from a safe composed path.
- Done line 1(a), P8-I2. Reused smoke's sound store and shown entry. Harness.boundary opening acquired, checked, write, rebuilt, phase 2 ended. Accepted with seq 1 and no administrative record. Before checked, same write rejected. harness.ts:400–426 calls checkOpeningRelations which stops short at durability-invariants.ts:325–344. Check other missing hook inputs and matrix phase coverage.
- Strict reader experiment (not counting as a transport defect without a canonical input): raw extra 1e16 in a message gives engine-fault, no admission, unlike 1e15 and 1e21. Transport promises canonical bytes. Do not generalise.
- All thirteen named approvals and merge second parents found. AMW explicitly cites rulings rather than recording delegated eligibility. Checking scope and controls against adoption.

No verdict recorded. No new tasks or changes in scope.
