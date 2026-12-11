# Phase 3: the vertical slice

3 December 2026, by Claude, on the designer's approval of the plan the same night. **Scope:** only what P05's fortnight needs (the Roadmap's Phase 3; the specification's README, *P05: what full covers*). **The gate:** every guarantee's test passes and the crash matrix holds; Atra One's four regression cases pass; Roder's Michaelmas choice behaves as Stage 1 found; a quiet household scene runs with no call until `next`; a model player plays the fortnight end to end, and a reader finds no wrong outcome the old engine would have got right.

## Milestones

Each milestone is built on its own branch (`m0-foundation` to `m5-acceptance`), task by task on task branches, and merged to `main` by the designer only when its tests pass and its review gate holds (below). Each owes the tests named, from Part 7's typed index (`zero/spec/ledger/index.json`) and its own part.

| | What it builds | Done when |
|---|---|---|
| **M0** | The toolchain (Node 26, strict TypeScript, ES modules); the engine's five ports (store, clock, supervisor, transport, randomness); RFC 8785 canonical JSON, SHA-256 and HMAC, the strict JSON reader; schemas generated from the specification's JSON blocks, pinned to its commit, with a validator that compiles nothing at run time; the local SQLite store (commit plans, `synchronous=FULL`, the log inspector, generation directories, the restore journal); the campaign format (Part 11, G4) | The store's tests, with Part 11's local probes (P1, P1b, P3, P3b, P5) rerun against this code; Part 4's draw vectors; the checker's samples validating identically |
| **M1** | The book and its writer (Part 1): envelope, entries, classes, audiences, the warrant rule, corrections, records as views. The request ledger, request life, receipts, outboxes' contract, the writer's order and opening in three phases (Part 8). The conformance harness: scripted parties, a fake clock, staged concurrency, the observer, fault injection at the store and transport | Parts 1 and 8's mechanism tests; the invariants over what M1 builds, checked on every book the tests write; the crash matrix over M1's commit kinds; the broken engines M1 can show. Case members without an existing actual execution are due in M2 (*M1's done line*, below) |
| **M2** | The narrator's tools (Part 2) as an MCP server, with its returns, refusals and the return contract; the narrator harness's inference interface, built from its actual requirements (below); the relay; the knowledge service (Part 5): reach, pages, the packet, openings, the player's book, streams and releases | Parts 2 and 5's mechanism tests; every case that can run; **P7-I13's packaged-artifact check** on the built MCP server: no forcing implementation in its module graph or bundle, no raw store or forcing APIs in its exports |
| **M3** | Draws and the scheduler (Part 4); episodes: the fight, care, the confession, the sitting (Part 3); the preparer's interface (Part 6); the cross-module seams (Part 10); the ninety defects' answers (Part 9) | Parts 3, 4, 6, 9 and 10's mechanism tests; every case that can run; the packaged-artifact check re-run on each play surface built |
| **M4** | P05's content: the Strasbourg kit registered through the preparer's interface; the rule modules' data the slice reaches | The fortnight runs end to end with scripted inputs |
| **M5** | Acceptance: Part 7's whole ledger; Atra One's four regression cases; the crash matrix in full; then a model player plays the fortnight | The Phase 3 gate above, including the store's physical power-loss suite (Part 8 §21; Part 11 §10), run once here, before launch: the local adapter under a fault-injecting file system or switched socket, on each supported operating system and file system, cut during and after every commit kind; and the packaged-artifact check on every play artifact |

**Power loss and the play artifact** *(the designer's [approval](https://github.com/alexjmarshall/atra-zero/blob/ops/reviews/M1.24CI-designer-approval.md) and [ruling](https://github.com/alexjmarshall/atra-zero/blob/ops/reviews/M1.24-proportionality-designer-ruling.md), 10 December 2026)*. No probe has cut power, and a process kill or a simulated power cut is never physical proof (Part 11 §§5, 10). So the store's own power-loss suite runs once, before launch, at M5's gate ([ruling](https://github.com/alexjmarshall/atra-zero/blob/ops/reviews/M1.24-proportionality-designer-ruling.md)): simulated faults find the logic bugs throughout, and physical power loss validates SQLite and the operating system, which are already well tested. The hosted adapter rests on Cloudflare's documented confirmation, and production Windows storage stays with the desktop edition, as Part 11 says. P7-I13's "the forcing code is not built in" is checked on the first play artifact, M2's MCP server, and on every one after it; source checks alone are not artifact proof.

**Mechanisms and cases** *(the designer's [ruling](https://github.com/alexjmarshall/atra-zero/issues/21#issuecomment-7405543245), 4 December 2026)*. Many of the specification's cases start from fixtures or use tools that a later milestone builds. So M1, M2 and M3 each close on two things:

- **Mechanism tests.** Each rule the milestone builds is tested on a small made-up campaign. The expected results come from the specification, independently of the engine. The campaign may simplify what leads up to a test, never what the test requires.
- **Complete cases.** A case runs whole at the earliest milestone where everything it needs exists, not left for M5. So does each member of a family (one case repeated over a list), even if the others must wait. **Passing a mechanism test never counts as passing the case.**

**M1's done line** *(the designer's [ruling](https://github.com/alexjmarshall/atra-zero/blob/ops/reviews/M1-done-line-designer-ruling.md), 11 December 2026)*. For M1 only, the complete-cases rule above is narrowed:

- The invariants are checked by a hook in the shared harness, which runs all fourteen checkers on every book a test writes.
- A case member passes in M1 only if an existing actual execution of its clean scenario runs under the hook and the crash matrix faults it.
- Every other member, and refusal conformance, is recorded as due in M2. Members are written after M2's readiness phase settles the play-first cuts, and never for an obligation a cut retires.

M2 to M5 are unchanged.

**A coverage manifest keeps count.** It is a machine-readable file with a row for every check in Part 7's typed index, whatever its kind. Each row records the check's mechanism tests, what it still needs, the milestone that will run it, and whether it has passed.

- **A family** lists every member, each with its own record, and passes only when all of them have.
- **An invariant** is checked on every book the tests write and everything delivered from it, from the milestone that builds what it reads.
- **An audit** waits for a run with a real narrator, and gates where Part 7 says it does.

Each of these milestones' gates checks that no check or family member is missing from the manifest, and that nothing due has been missed.

The Phase 3 gate and the specification's guarantees are unchanged; the designer's later one-formal-approval policy in RUN.md governs the milestone review mechanics.

**Inference is the harnesses', not the engine's** *(the designer's [ruling](https://github.com/alexjmarshall/atra-zero/issues/2#issuecomment-7382972344), 3 December 2026; Part 11, section 18)*. The interface is built in M2 from the narrator harness's actual requirements and generalised only as later harnesses establish shared needs; no universal model interface is frozen before then. Shared inference infrastructure shares no role credentials, conversation state, tool authority or campaign knowledge. Provider-specific failures remain outside the mechanical engine, and the engine stays fully executable and testable without live model inference. M0's *Done when* is unchanged.

**The hosted adapter** (a Durable Object per campaign and its journal object; Part 11's pins) follows M1 and passes the same store tests. The Phase 3 gate needs only the local engine.

## Who builds, and who checks

*The designer's rulings, 3 December 2026.* Three models run the build, each starting a run every hour, twenty minutes apart. How a run works, the queue and the log live on the `ops` branch ([RUN.md](https://github.com/alexjmarshall/atra-zero/blob/ops/RUN.md), [QUEUE.md](https://github.com/alexjmarshall/atra-zero/blob/ops/QUEUE.md)).

- **Claude** is lead implementer and owns the engine's architecture (the ports, the store, the book). **Gemini** is second implementer. **Sol** is lead reviewer and writes the test oracles: vectors, independent reference implementations, crash injection, the crash matrix, property and conformance tests, so the tests that judge the engine are not written by the model that wrote it. These are priorities, not fences: any model may take any open task it is allowed to.
- **A task** joins its milestone branch when its GitHub test run passes and a model that didn't write it approves that exact commit.
- **A milestone** enters `main` only through a pull request the designer merges, when the `test` check passes and the `review-gate` check holds: one approval of the milestone branch's exact head from a model that wrote none of its engine code. Before merging, the designer also verifies a second independent milestone review of that exact revision, by a reviewer he selects who is distinct from the formal reviewer: Gemini, an eligible Claude runner that contributed nothing to the milestone where its independence is established, or another independent reviewer he supplies (relayed by Sol when necessary). Gemini is never the only reviewer allowed *(the designer's instruction, 6 December 2026)*. The two reviewers form their judgements independently; this second review is manual, not a GitHub gate input or an automatic queue dependency. Findings get two rounds, then go to the designer. When the gate passes, every run stops (`HOLD`) and the designer is notified.
- **Measured, then adjusted:** each run logs its model, effort, minutes, findings, rework and idle runs; at the end of M0 and M1 Claude summarises them, and the designer may change the split.

## Rules for the build

- **Part 11's twelve pins** (its section 8) are acceptance criteria, each with its named test.
- **The adopted specification governs implementation.** Refer gaps and contradictions to the designer via an options note unless the delegated technical amendment procedure in RUN.md is active (M1.DP is `[x]`) and the change clearly falls within its limits. Under the designer's standing authority of 4 December 2026, Claude may then draft a technical specification amendment for independent review of both substance and eligibility by Sol or Gemini; only the exact approved revision may be merged into `atra-rpg`'s `main`, before implementation relies on it. The amendment must preserve adopted game rules, decisions, intended player-facing behaviour, fictional outcomes, fundamental architecture, confidentiality, authority boundaries and guarantees; it must weaken no acceptance criterion, relax no test, expand no scope, authorise no expenditure and change no governance. Doubt or substantive disagreement requires a designer ruling. Report these amendments and their cumulative effects at milestone review; independent oracle ownership and all milestone gates remain unchanged.
- **Agents: none** within any run (`atra-rpg`'s AGENTS §5): each model works inline, in sequence. The three models' overlapping runs are the designer's approved arrangement (AGENTS §5, 3 December 2026), not a licence for more. Parallel processes are fine.
- **Test material taken from the specification** (`schemas/`, `test/vectors/`, `test/oracles/`) changes only in oracle tasks, never to make engine code pass.
