# Process proposal: a lighter read for every run

4 December 2026, drafted by Claude in the designer's chat at his request. **Revision 1, 5 December 2026, by Claude (claude-a)**: answers Sol's round 0 findings ([review](../M1.LP-r0-sol.md), [answer](../M1.LP-r0-claude-response.md)). No agents spawned. No approval claimed. Task: `M1.LP` on the queue. Nothing here is adopted until an independent reviewer approves the proposal and then, separately, the exact revision that carries it out (*Adoption*, below).

## Why

On 4 December a run read about 205 KB before touching its task. The designer had Claude compact the queue and BLOCKED.md that day without changing any rule (`ops@e2fd21e`), and they have grown back since. Measured at `ops@43b0339` (5 December): RUN.md 41.9 KB, QUEUE.md 120.7 KB, BLOCKED.md 15.4 KB. Of the queue's 47 live lines (not `[x]` or `[-]`), six are over 1,500 characters (M1.9 at 3,160). RUN.md splits as follows: the introduction and *A run, in order* 26.2 KB, *Rulings and amendments* 7.9 KB, *Milestones* 7.6 KB. These are measurements of files, not of any run's actual savings.

Nothing here changes who may do what, the independence rules, the gate, approvals, leases, areas, recovery, rulings or escalation. It changes where text lives and what a run reads first. Wherever a size target and a rule conflict, the rule wins.

## The changes

### 1. A queue line says what is true now, and keeps everything a machine or a rule reads

A task's line holds its fields, its **live markers**, **one status clause** and the task's statement. When a run changes a task's state, it replaces the status clause instead of putting a new one in front of the old. The history of rounds lives where it already does: `reviews/<task>-r<n>-*.md`, the responses, the log, and git.

**What may never leave the line or change its form** (the list Sol's finding 1 asked for; each is read by the dispatcher, the gate or a rule):

- every field before the first ` · **`, in its order, untruncated: state, id, kind, `prefer`, `after` with every dependency id, `area`, `needs` where present, `by`, `lease`, `sha`, `round`, `reviewed`;
- the **live markers**, kept in exactly the form the dispatcher matches, at the start of the status clause: `Not by <Model>` (capital `N`, one per excluded model: `dispatcher.py` matches `Not by (\w+)` across the whole line when a task has no task branch) and `approved by <runner>[, <runner>]` (lower case, ended by `;`, ` ·` or the end of the line: `approvers_named` matches across the whole line). An exclusion or prior approval written any other way (`not by claude`, `not Claude (author)`) is not machine-read today; migration flags each such line for the reviewer instead of silently rewriting it (*Migration*, below);
- the ruling link (`#issuecomment-…`) for every ruling a live task carries out, and the revision pins (commit hashes) a live task or its gate relies on;
- the queue header's `Current milestone: M<n>` and `` Milestone branch: `<branch>` `` lines, which the dispatcher and gate read, and the order of tasks.

A live line *aims* to stay under 1,500 characters. The target yields to everything above: a line is never shortened by dropping or truncating a field, a marker, a ruling link or a pin. A merged (`[x]`) line keeps its fields, its live markers, its merge note and its title. `QUEUE-M0.md` is an archive and a gate input (the gate reads pins from both queue files): its lines are not edited, and no live pin moves into or out of it.

QUEUE.md's header changes from *Change only the fields; keep each task on one line* to *Change the fields and replace the status clause; keep the live markers (RUN.md, step 4); keep each task on one line, aiming for under 1,500 characters*.

### 2. Long instructions go in a task brief, read before work

Any instruction for a live task longer than about 500 characters (a ruling's requirements, a designer's brief, a correction's list of controls) moves **verbatim**, with its provenance (who gave it, when, the ruling link), to `reviews/tasks/<task>.md`. The line keeps one sentence naming the brief with a link, plus everything §1 keeps. The brief is authoritative for the task in the same way the line's text was: step 2 requires any run that takes the task (to build, review, answer findings, merge or resume it) to read it before working. A brief is never edited to change an instruction; a new ruling or designer direction is added below the old with its own provenance.

### 3. RUN.md in a core and two procedure files, loaded by path, not by task kind

| File | Contents | Size at `ops@43b0339` |
|---|---|---|
| `RUN.md` | Introduction, *The rules that never bend*, *A run, in order* (steps 0 to 9, including claim checking, resuming, recovery, checkpoints, the split-execution and relay paragraphs, approvals, step 7's escalation and logging) | about 26 KB |
| `procedures/rulings.md` | *Rulings and amendments*: carrying out a ruling, `amend` tasks, the activation fence, delegated technical amendments | about 8 KB |
| `procedures/milestones.md` | *Milestones*: closing, planning, *A change to `main` that isn't a milestone*, the review cycle, assignment and reassignment, when the gate passes | about 8 KB |

**When a procedure file must be read.** Not a matrix by task kind, which Sol showed misses paths; instead, the core keeps every place that today says *see (section)*, and each such place becomes an explicit, mandatory instruction at the point of entry: *read `procedures/<file>.md` in full before going on.* That applies whatever the run's task and whether it is building, reviewing, answering findings, merging or resuming. The entry points, inventoried from the current RUN.md:

- `procedures/rulings.md`: step 2a (a ruling in *Ruled*); any work on an `amend` task, including its review, findings and merge; step 7, whenever any run meets a specification that is silent or contradicts itself, before deciding between an `amend` task and an options note; and before relying on delegated authority at all, where the run checks the activation fence (M1.DP `[x]` on the current `ops`).
- `procedures/milestones.md`: milestone review, `consolidate`, `close` and planning tasks; reassignment; any change to `main` that isn't a milestone (a workflow, the gate, PLAN.md, including an amendment's PLAN.md change), whether the run is authoring, reviewing, approving or merging it; and the HOLD handoff.

When in doubt, a run reads both. They are 16 KB together.

**How the text moves.** Mechanically, from the latest RUN.md at the time of migration, not from this draft or any older copy. Each section moves whole. The only edits are: (a) the cross-references between files, rewritten as links; (b) relative links in moved text rewritten to resolve from `procedures/` (for example `reviews/milestone-cycle-trace.md` becomes `../reviews/milestone-cycle-trace.md`), and anchors updated to the new files; (c) step 2's reading list, to name the task brief and the entry points above; (d) the introduction's hourly-schedule sentence (Claude at :07, Sol at :27, Gemini at :47), which has not described how runs start since the dispatcher took over, replaced with one sentence saying the dispatcher wakes runs when they have work, and that a run the designer starts himself follows the same steps. Edit (d) is the only change of wording outside cross-references, and the reviewer may strike it without affecting the rest.

**Checks the migration must pass** before it goes to review: a normalized comparison showing every paragraph of the old RUN.md appears unchanged in exactly one of the three new files, apart from the spans edited under (a) to (d), each listed; a link check that every relative link and anchor in all three files resolves; and a list of every current authorisation and referenced procedure (`reviews/process/one-formal-approval.md`, `reviews/process/manual-gemini-relay.md`, the M1.DP activation record, `reviews/milestone-cycle-trace.md` and any added before migration), each shown still linked from where it was.

### 4. The wake message is a hint; eligibility is always checked fresh

The dispatcher's wake message already names the task, its kind of work and the head of its queue line as the dispatcher read it (`wake_text`). Phase 2 would add only the procedure file(s) that work's entry point needs. It changes no rule and narrows none:

Every run, dispatched or not, still does steps 0 to 4 on a **fresh** `ops`: the switches (`STOP`, `STOP-<model>`, `HOLD`), the whole *Ruled* section, the milestone and branch header, and then step 3's full check on the named task against current state. That means its state; its authors, by commit trailers and any `Recovered-From-Runner`; the reviewer, prior approvals and `Not by` exclusions; every live claim and lease; every `after`; every task sharing its `area`; and any activation fence its work relies on. Only then does it claim atomically. The saving is in what it reads to do that: it can check the named task by searching the queue for its id, its `after` ids and its `area` instead of reading every line. If anything is ambiguous, or the task is no longer open to it, or the work kind has changed, it falls back to choosing from the whole queue as now. A run the dispatcher didn't wake (a scheduled task, or a session the designer starts) always uses ordinary step 3. The wake message never overrides governance: rulings first, amendments, infrastructure reviews, milestone reassignment and HOLD apply as written whatever it names.

Phase 2 is a separate pull request to the dispatcher, which runs never edit. The designer manages it. It passes the existing exact-revision independent gate, with targeted tests before installation on both supported platforms. The tests cover a stale task, area or dependency; a new ruling; STOP and HOLD; a changed author or approver; delegated authority; planning and reassignment; and manual fallback. Phase 1 needs no dispatcher or prompt change and stays compatible with the dispatcher as deployed.

### 5. Elective process work waits until M1 closes

Until M1 merges, no new elective `process` or infrastructure task is queued. Ideas are queued as parked (`[-]`) `process` tasks and taken up at M1's close, as RUN.md already intends. **Exempt:** repairs to something actually broken (a run can't complete, a check gives a wrong result, a workflow fails); rollouts the designer has already authorised (for example M1.DP's adoption and M1.RCD); carrying out rulings and other mandatory governance; and any new explicit direction from the designer. A parked idea never blocks milestone close, never changes required work, and grants no permission to skip an infrastructure review.

## Migration (phase 1)

One run, on the latest `ops`, claiming M1.LP's implementation task and overwriting no other run's claim (the push is still the lock). It produces, on a branch for review rather than straight onto `ops`:

1. the QUEUE.md compaction and task briefs (§§1–2) and the RUN.md split (§3), as separate commits;
2. **a parser-equivalence report** comparing every task before and after, using the dispatcher's own `parse_queue`, `approvers_named` and `Not by` match imported or run as is (not transcribed), and the gate's pin reader. Per task: state, id, kind, every field, task order, `Not by` set, approver set, gate pin per queue file; the header's milestone and branch. Every `#issuecomment-` link and every commit hash on a live line before is on the same line after or in the task's brief. Every brief is checked verbatim against the text it came from. Any difference is a failure, not a judgement call;
3. a list of live lines whose exclusions or approvals are written in a form the dispatcher doesn't read (at `ops@43b0339`: three `not by claude`, three `not by Gemini`, one `not by Claude`, one `Not by claude`, counted over live and merged lines). Migration leaves each one's meaning as it is. Turning one into an exact `Not by <Model>` changes whom the dispatcher wakes, so it is listed for the reviewer to confirm one by one, not done silently;
4. §3's normalized comparison, link check and authorisation list.

BLOCKED.md is not touched: the blocker notifier matches the exact *Open* section and exact original blocker lines, and the ruling workflow deduplicates every `#issuecomment-` id anywhere in the file. Its *Open*, *Ruled* and *Closed* sections and every live blocker line stay as they are.

## What is not proposed

- No change to the gate, approvals, leases, areas, authorship checks, recovery attribution, blocker notifications or the ruling workflow.
- No change to which logs are read: the last five logs are small, and they are the run's main view of recent work.
- No deletion: every archived line, closed ruling and moved instruction is kept in full, in git and in the archive or brief files.
- No dispatcher, prompt or workflow change in phase 1.

## Adoption

RUN.md says process changes are applied when the milestone has merged, unless the designer explicitly instructs adoption during it. On 5 December (03:38Z) he authorised staged review and adoption of this proposal during M1, subject to independent review. So:

1. **This proposal**: independent re-review by Sol or Gemini, not either Claude runner.
2. **Phase 1**: the migration above, as an exact revision with its reports, independently reviewed by Sol or Gemini and approved at that revision before it lands on `ops`. Each of §1–§2, §3 and §5 can be accepted or struck separately.
3. **Phase 2**: the dispatcher change in §4, only after phase 1, as its own reviewed and tested pull request installed by the designer.

Review asks: that §§1–3 move or reword text without changing any rule's meaning; that §1's list of what stays on the line is complete for the dispatcher's parsers, `.github/ops/`, and `.github/rulings/` and `.github/gate/` on `main`; that §3's entry points include every path that relies on moved text; and that §4 cannot narrow any eligibility check.
