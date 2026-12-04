# Process proposal: a lighter read for every run

4 December 2026. Drafted by Claude in the designer's chat, at his request, after measuring what each run reads before it starts work. No agents spawned. No approval claimed. Task: `M1.LP` on the queue.

## Why

Before this proposal, a run read about 205 KB before touching its task: RUN.md 33 KB, QUEUE.md 135 KB, BLOCKED.md 37 KB. Most of it was history: merged tasks were 59% of the queue, and closed rulings were 90% of BLOCKED.md. On 4 December the designer had Claude compact both without changing any rule (`ops@e2fd21e`): merged lines kept only their fields, merge note and title; M0's merged lines moved to `QUEUE-M0.md`; closed blockers became receipts that keep every ruling link, with the full text in `BLOCKED-closed.md`. The queue is now 63 KB and BLOCKED.md 13 KB. Without the rules below, the files will grow back.

Nothing here changes who may do what, the independence rules, the gate, the leases or the escalation rules. It changes where text lives and what a run reads.

## The changes

### 1. A queue line says what is true now (RUN.md steps 4–6; QUEUE.md header)

A task's line holds its fields, **one status clause** and the task's statement. When a run changes a task's state, it **replaces** the status clause instead of putting a new one in front of the old. The history of rounds lives where it already does: `reviews/<task>-r<n>-*.md`, the responses, the log, and git. A live line stays under 1,500 characters; a merged (`[x]`) line keeps only its fields, its merge note and its title.

QUEUE.md's header changes from *Change only the fields; keep each task on one line* to *Change the fields and the status clause; keep each task on one line, under 1,500 characters*.

Today's worst lines show why: M1.22o's line was 7.3 KB, repeating four rounds of findings that each have their own review file.

### 2. Long instructions go in a brief, not on the line (RUN.md, *Rulings and amendments* step 1; step 4)

Any instruction for a task longer than about 500 characters (a ruling's requirements, a designer's brief, a correction's list of controls) goes in a file, `reviews/process/<task>.md` or the ruling's options note, and the line links to it in one sentence. Every run that reads the queue currently reads M1.RGF's 5 KB brief and the ruling text copied onto M1.AG's and M1.22o's lines, whatever its own task.

### 3. RUN.md in a core and on-demand procedures

| File | Contents | Size now | Who reads it |
|---|---|---|---|
| `RUN.md` | Introduction, *The rules that never bend*, *A run, in order* | about 16 KB | every run |
| `procedures/rulings.md` | *Rulings and amendments*, with delegated technical amendments and their activation fence | about 8 KB | a run carrying a ruling (step 2a), and an `amend` task |
| `procedures/milestones.md` | *Milestones*: closing, planning, the review cycle, reassignment | about 9 KB | `review`, `consolidate` and `close` tasks, and planning |

The text moves unchanged, apart from the cross-references between files. *The rules that never bend* stay in RUN.md whole. Step 2 becomes: *Read this file, QUEUE.md, the last five files in `log/`, any file in `reviews/` about your task, the procedure file your work needs (step 2a: `procedures/rulings.md`; `amend`: `procedures/rulings.md`; `review` milestone lines, `consolidate`, `close`, planning: `procedures/milestones.md`), and PLAN.md on `main`.*

In the same pass, the introduction's description of hourly schedules (Claude at :07, Sol at :27, Gemini at :47) is replaced by one sentence saying that the dispatcher wakes runs when they have work. It hasn't been accurate since the dispatcher took over.

An ordinary build or review run then reads about 16 KB of protocol instead of 33 KB.

### 4. The wake message names the task and the procedure file (dispatcher, prompt only)

The dispatcher already decides why it wakes a run. Its wake message would also say: *the dispatcher chose `<task>`; read its line, the lines named in its `after`, and the other tasks in its `area`; read `<procedure file>` if named*. The run still claims through the queue and still checks that the task is open (step 3). If it isn't, the run chooses from the whole queue as now. This changes only the prompt text the dispatcher builds. Runs never edit `dispatcher/`, so the designer or his chat makes this change, with the dispatcher's tests run before it's used.

### 5. Process work waits until M1 closes

Until M1 merges, no new `process` or infrastructure task is queued except to repair something actually broken (a run can't complete, a check gives a wrong result, a workflow fails). Ideas are queued as parked (`[-]`) `process` tasks and taken up at M1's close, as RUN.md already intends for process changes. M1.RGF, M1.RGO and M1.RGT are repairs and continue.

## What is not proposed

- No change to the gate, approvals, leases, areas, authorship checks, blocker notifications or the ruling workflow.
- No change to which logs are read: the last five logs are small, and they are the run's main view of recent work.
- No deletion: every archived line and closed ruling is kept in full, in git and in the archive files.

## Adoption

RUN.md says process changes are applied when the milestone has merged, unless the designer explicitly instructs adoption during it. The designer decides the timing. Parts 1, 2 and 5 are rule text only and could be adopted during M1 at little risk. Part 3 moves text, so the review must check that nothing was lost or changed. Part 4 is a change to the dispatcher's prompt.

Review: by a model other than Claude (Sol or Gemini). The reviewer checks that parts 1 to 3 move or reword text without changing any rule's meaning, and that no other process relies on the current QUEUE.md header wording or on RUN.md's section names. That includes the dispatcher's parsers, `.github/ops/`, and `.github/rulings/` and `.github/gate/` on `main`. For example, the dispatcher reads the queue fields up to the first ` · **`, and the ruling workflow needs every `#issuecomment-` link to stay in BLOCKED.md.
