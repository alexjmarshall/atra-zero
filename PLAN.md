# Phase 3: the vertical slice

3 December 2026, by Claude, on the designer's approval of the plan the same night. **Scope:** only what P05's fortnight needs (the Roadmap's Phase 3; the specification's README, *P05: what full covers*). **The gate:** every guarantee's test passes and the crash matrix holds; Atra One's four regression cases pass; Roder's Michaelmas choice behaves as Stage 1 found; a quiet household scene runs with no call until `next`; a model player plays the fortnight end to end, and a reader finds no wrong outcome the old engine would have got right.

## Milestones

Each milestone is built on its own branch (`m0-…` to `m5-…`) and merged to `main` only when its tests pass. Each owes the tests named, from Part 7's typed index (`zero/spec/ledger/index.json`) and its own part.

| | What it builds | Done when |
|---|---|---|
| **M0** | The toolchain (Node 26, strict TypeScript, ES modules); the ports (store, clock, supervisor, transport, randomness, inference); RFC 8785 canonical JSON, SHA-256 and HMAC, the strict JSON reader; schemas generated from the specification's JSON blocks, pinned to its commit, with a validator that compiles nothing at run time; the local SQLite store (commit plans, `synchronous=FULL`, the log inspector, generation directories, the restore journal); the campaign format (Part 11, G4) | The store's tests, with Part 11's local probes (P1, P1b, P3, P3b, P5) rerun against this code; Part 4's draw vectors; the checker's samples validating identically |
| **M1** | The book and its writer (Part 1): envelope, entries, classes, audiences, the warrant rule, corrections, records as views. The request ledger, request life, receipts, outboxes' contract, the writer's order and opening in three phases (Part 8). The conformance harness: scripted parties, a fake clock, staged concurrency, the observer, fault injection at the store and transport | Parts 1 and 8's cases and invariants; the crash matrix over M1's commit kinds |
| **M2** | The narrator's tools (Part 2) as an MCP server, with its returns, refusals and the return contract; the relay; the knowledge service (Part 5): reach, pages, the packet, openings, the player's book, streams and releases | Parts 2 and 5's cases |
| **M3** | Draws and the scheduler (Part 4); episodes: the fight, care, the confession, the sitting (Part 3); the preparer's interface (Part 6); the cross-module seams (Part 10); the ninety defects' answers (Part 9) | Parts 3, 4, 6, 9 and 10's cases |
| **M4** | P05's content: the Strasbourg kit registered through the preparer's interface; the rule modules' data the slice reaches | The fortnight runs end to end with scripted inputs |
| **M5** | Acceptance: Part 7's whole ledger; Atra One's four regression cases; the crash matrix in full; then a model player plays the fortnight | The Phase 3 gate above |

**The hosted adapter** (a Durable Object per campaign and its journal object; Part 11's pins) follows M1 and passes the same store tests. The Phase 3 gate needs only the local engine.

## Rules for the build

- **Part 11's twelve pins** (its section 8) are acceptance criteria, each with its named test.
- **A gap or contradiction in the specification is never settled in code.** It is written up as an options note for the designer (in `atra-rpg`'s `research/proposals/`), and work goes on elsewhere until he rules.
- **Agents: none by default** (`atra-rpg`'s AGENTS §5): one model works inline, in sequence. Parallel processes are fine.
