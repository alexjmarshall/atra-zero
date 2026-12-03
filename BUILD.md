# The build log

**Current milestone: M0.** **State: running.** *(A file named `STOP` at the repository's root halts every run before it does anything.)*

The designer's settings (3 December 2026): a run every hour; **Sol reviews each milestone** before it merges, the designer relaying the brief; **notifications for blockers only.**

## Protocol

Every run, in order:

1. **Set up.** Attach and clone `alexjmarshall/atra-zero` (push) and `alexjmarshall/atra-rpg` (push, for options notes and briefs; read its `zero/spec/` at `main`). Attach `alexjmarshall/atra-engine` read-only only when a task ports from it. If `STOP` exists, end the run at once, writing nothing.
2. **Read** PLAN.md, this file, the specification parts the next task names, and Part 11's section 8 (the twelve pins). Read a part's adopted text in full before relying on it, its tables and change records included.
3. **Take one task:** the first unchecked task of the current milestone that isn't marked *waiting*. If a review of an earlier milestone has landed on `atra-rpg`'s `main`, answering it comes first.
4. **Do it,** on the milestone's branch (`m0-foundation`, `m1-book`, `m2-interface`, `m3-procedures`, `m4-content`, `m5-acceptance`), created from `main` when first needed. Write the code and its tests together. Run the whole test suite and the type check; both must pass before a commit. Keep one task to about an hour; split a larger one in this file and do its first part.
5. **If the specification is silent, contradicts itself, or contradicts an approved module:** don't choose in code. Write an options note to `atra-rpg`'s `research/proposals/Atra Zero Build — <topic>.md` (two or three options, what each costs, one recommended), commit it straight to `atra-rpg`'s `main` with a line in its `guide/Current Work.md`, mark the task *waiting on the designer: <note>*, **send the designer a notification**, and take the next task instead.
6. **Commit and push** the branch, with a message saying what changed and why. **Update this file:** tick the task, add a line to *Log* (date, task, commit, tests passing), add any new tasks it showed. Commit and push that too.
7. **At a milestone's end** (every task ticked; its *Done when* in PLAN.md met, with the tests named): write a Sol review brief in `atra-rpg`'s `research/briefs/` with the next free S-number across every branch, *Agents: none; work inline*, leaving the reviewer free (`atra-rpg` AGENTS §5), naming the branch and commit; add a line to its Current Work; set this file's state to *waiting on Sol's review of Mn*; **notify the designer** that the brief is ready to relay. Meanwhile later runs begin the next milestone on a branch made from the reviewed one. When the review lands, answer every finding first (or write up, for the designer, any you think isn't real); once answered, merge the milestone to `main` and say so in the log.
8. **Notify only for blockers:** a ruling needed, a review brief ready to relay, the build failing in a way one run can't repair, or anything needing the designer's hand (credentials, permissions, an irreversible step). Routine progress goes in the log, not in a notification.
9. **Never:** spawn agents; change `atra-rpg`'s specification, modules or rules (only options notes, briefs and Current Work lines); delete anything outside this repository; force-push `main`.

## M0, the foundation

- [ ] **M0.1 Toolchain.** `package.json` (ES modules), TypeScript strict, Node 26 as the target (`engines`), a test runner (Node's built-in `node:test` unless a task shows a need), `tsc --noEmit` as the type check, a `check` script running both. Folders: `src/core` (imports no platform), `src/adapters/node`, `src/adapters/cloudflare` (later), `test/`.
- [ ] **M0.2 Canonical JSON and hashing.** RFC 8785 (`canonicalize`), SHA-256 and HMAC-SHA256 synchronous (`@noble/hashes`), in `src/core`. Vectors: `atra-rpg`'s `design/zero-runtime-probes/run` inputs regenerated with `vectors.py`, and Part 4's T8 draw vectors.
- [ ] **M0.3 The strict JSON reader.** Refuses duplicate keys, integers past 2⁵³ − 1, lone surrogates, non-finite numbers; raw-boundary vectors written in both TypeScript and Python (the checker's `rfc8785`), compared.
- [ ] **M0.4 The draw.** Part 4, section 7: keys, the number below *m*, weighted picks in hundredths read from decimal text, salts, the confessional key; the checker's vectors.
- [ ] **M0.5 Julian dates and the clock.** Integer Julian day numbers, Easter, the minute clock; the probes' 33,306-day vectors.
- [ ] **M0.6 Schemas from the specification.** A generator reading every fenced JSON block in `zero/spec/*.md` at a pinned `atra-rpg` commit into `schemas/`, recording the commit; a validator with no run-time compilation (`@cfworker/json-schema`); the checker's exported samples (`export_samples.py`) validating identically.
- [ ] **M0.7 The ports.** Typed interfaces for store, clock, supervisor, transport, randomness, inference; a fake clock; a memory store for tests.
- [ ] **M0.8 The local store.** Node's built-in SQLite: book and ledger tables, a commit as a built plan written in one closed transaction (pin 1), WAL with `synchronous=FULL` (pin 2), as-of reads; the probes' P1 and P1b rerun against it.
- [ ] **M0.9 The log inspector.** Part 11's pin 4, in full: lock, page-size check, salts, fail closed, pending reports in a list kept by temporary file, fsync and rename, cleared only after recording; its crash tests.
- [ ] **M0.10 Generations and the journal.** Generation directories installed by rename (pin 5), the restore journal with intents, witnesses and anchors (Part 8, A73); P3 and P3b rerun; A73's cases that need no engine above the store.
- [ ] **M0.11 The campaign format.** Part 11's G4 exactly: export, import, copy identity, anchor digest; a checked copy (pin 6, local part).
- [ ] **M0.12 M0's review brief** (step 7).

## Log

- 3 December 2026: the plan and this protocol written (Claude, by hand). Next: M0.1.
