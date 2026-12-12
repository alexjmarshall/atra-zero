# M1 — closure record (M1.Z)

12 December 2026 · Claude (`claude-a`, Opus 5.5) · Agents: none. This is evidence for the designer's pre-review stop and for the reviewers. It is context, not a scope. The review brief is [S211](https://github.com/alexjmarshall/atra-rpg/blob/main/research/briefs/Brief%20S211%20-%20Atra%20Zero%20M1%2C%20the%20Book%20and%20its%20Writer%2C%20Milestone%20Review.md) (`atra-rpg` `841c6086`).

## The frozen head

`m1-book` at **`4926eeb922f86bd088b11a2e1f77cb2246714813`** (the M1.30c merge), on `main`'s head `372f11fd3ee3a0cd25b748462fd3bbfa77ee37c0`, which is also the merge base.

- **Exact CI on the head:** [run 48923269788](https://github.com/alexjmarshall/atra-zero/actions/runs/48923269788). Every job succeeded: plan, suite, the eight crash-sweep shards, and the aggregate `test`.
- **Locally at the head:** the typecheck passes; `node scripts/coverage.ts close M1` reports "M1: nothing due is missing"; every non-sweep test file gives 3390 tests, 3382 pass, 8 Windows skips and 0 fail. The crash sweeps were left to CI's shards.

## The done line, item by item

The designer's [done-line ruling](../M1-done-line-designer-ruling.md), section 1:

| Item | Task | On `m1-book` | Independent approval |
|---|---|---|---|
| (a) The invariant hook | M1.24G2 | `ba1c7ed` | claude-a ([review](../M1.24G2-r0-claude-a.md)); author Sol |
| (b) The crash matrix over M1's commit kinds | M1.25o | `7eab190` | claude-a ([review](../M1.25o-r0-claude-a.md)); author Sol |
| (c) The broken engines M1 can show | M1.26o | `8d999a0` | claude-a ([review](../M1.26o-r0-claude-a.md)); author Sol |
| (d) The coverage manifest | M1.30c | `4926eeb` | Sol ([round 0](../M1.30c-r0-sol.md), [round 1](../M1.30c-r1-sol.md)); author claude-a |
| (e) M1.Z's closure, then the designer's stop, then review | M1.Z | this record | the designer's authorisation, then round 1 |

All 166 tasks that M1.Z waits on are `[x]` in `QUEUE-M1.md`. The ruling parks M1.24G3a, G3b, G4a, G4b, G5, R and G6 at `[-]`, superseded by it, not completed.

M1.26o shows 14 of Part 8's broken engines and defers eight. Seven of the fourteen (X3–X6, X12, X15, X16) are shown against the synthetic occasion reference rather than the actual engine's matrix (M1.26o review, note 1).

## Deferred to M2 by ruling

The done-line ruling's sections 2 and 3 retire or defer the following. They are not checked here, and none is discharged:

- **Retired as M1 acceptance (section 2):** the frozen census (M1.24o-O1); census binding and execution accounting (O2, O12, and O4 beyond the hook); per-checker broken controls beyond the existing unit tests and the hook's smoke check (O6); per-commit-shape intrinsic contracts (O5); the finite restore and session checklist (O8, O9); the bespoke ingress and delivery bindings (O10, O11); per-member acceptance beyond 1(d) (O13). The census and every merged test stay in the repository as reference and regressions.
- **Deferred to M2 (section 3):**
  - The new case-member histories. The manifest at the head records **71 case members due M2** with the reason "deferred by the done-line ruling of 11 December 2026":
    - P8-L2: 25; P8-L6: 12; P8-L3: 8; P8-L13: 7;
    - P8-L4: 6; P8-L11: 6; P8-L12: 5; P8-L9: 2.

    They include P8-L6/preparer-lost-to-deadline, which is deliberately not credited, since its clean scenario was composed after the ruling. Sol's round-1 review accepted this.
  - Refusal conformance, M1.24o-O14, which also covers ruling #29's independent refusal and malformed-message conformance. The index has no row for O14, so the manifest records it as P7-RF's mechanism due M2; P7-RF's 34 members keep M4. The existing malformed-refusal and refusal-invariant tests stay as regressions and credit nothing.
- **Other manifest rows moved later, with reasons:**
  - P1-B8's mechanism is due M2, because nothing in M1 reads a typed ruling or price.
  - P8-L10's mechanism is due M2, because the narrator's harness and its seed are M2's.
  - P7-I13's run is due M2, on the built MCP server artifact (the designer, M1.24o-T10).
- **Not M1 at all:** the physical power-loss suite (Part 8 §21) is required at M5's Phase 3 gate. Simulated power cuts or kills never count towards it.

To list every manifest row due M2 at the head, run `git show 4926eeb922f86bd088b11a2e1f77cb2246714813:coverage/manifest.json` and look for `"due":"M2"` and `"milestone":"M2"`.

## Delegated technical amendments

Thirteen were merged during M1 (M1.ARC, ADI, AMP, AMC, AMQ, AMR, AMS, AMW, AMX, AMY, AMZ, AMV, AN12). Each was approved by Sol at its exact revision. They are listed with revisions and approvals in [S211](https://github.com/alexjmarshall/atra-rpg/blob/main/research/briefs/Brief%20S211%20-%20Atra%20Zero%20M1%2C%20the%20Book%20and%20its%20Writer%2C%20Milestone%20Review.md), *Delegated technical amendments merged during M1*, for the milestone review to examine.

## Reviewer eligibility

The gate's `authorsFromMessage` (`.github/gate/agent.mjs` at the head) attributes the 104 non-merge commits touching `src/` from merge base to head: 97 Claude's, 7 Gemini's, none Sol's, none unknown. So Sol is eligible as M1's formal reviewer. The gate remains the authority on this.
