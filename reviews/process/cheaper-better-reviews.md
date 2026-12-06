# Process proposal: cheaper, better reviews

5 December 2026 · Claude (claude.ai session, not one of the four runners), at the designer's request · agents: none · dispatch: none. Drafted against `ops@97f63bb` and `main@3431452`. No approval claimed; Sol or Gemini reviews it, since Claude wrote it.

## Status

Elective process work, so it is parked until M1 merges unless the designer instructs earlier adoption (RUN.md, *Milestones*). Part 2 (calibration) and the tier routing in part 1 need no procedure change and can be started by the designer's instruction at any time.

## What the reviews show

Taken from the 320 task review reports in `reviews/` on 5 December:

- **Review catches real defects.** A sample of blocking findings is almost all crash-consistency and ordering behaviour: a fault reply that lets recovery wait forever, lost speech returning in a restored book, durability conflated with a store report. This proposal keeps review depth where those live and cuts cost elsewhere.
- **Rounds are the multiplier.** 80 of 147 reviewed tasks needed at least one correction round, and 20 reached round 3 or beyond. Every round re-reads the brief, earlier rounds, the diff, the tests and the specification sections.
- **Reading is the cost, not writing.** Reports have a median of about 450 words. Specification parts are 70–240 KB each.
- **Reviewing falls on the scarcest model.** Sol wrote 187 of the 320 reports.
- **The reviewers are not calibrated.** By their verdict lines (a rough count), Gemini approves about 88% of the time, Claude about 65% and Sol about 55%. Either Gemini reviews easier tasks, or one end of that range is miscalibrated. Nothing yet shows which.

## The proposal

**1. Review tiers.** Assign the reviewer by risk, not availability. *High* tier is any diff touching transactions, recovery, durability, fault ordering or crash behaviour (Parts 3 and 8 and their adapters): Sol where available, otherwise the other Claude runner at Opus with high effort, and Gemini never approves alone. *Standard* tier is other engine code: any eligible reviewer, with a Claude reviewer at Opus. *Low* tier is test-only, schema-only or mechanical changes: any eligible reviewer. This spends Sol's quota where its strictness pays, and lets the two Claude accounts carry ordinary review, which RUN.md already allows. Text: `procedures/task-work.md`, *Review tiers*.

**2. Calibrate before trusting the spread.** One `review` task re-reviews five tasks Gemini approved on first review, at their approved commits; see *Calibration task* below. If it finds blocking problems, Gemini moves to low tier until a later check says otherwise. If it finds none, Sol's findings get a similar sample. Repeat every milestone; over time this becomes the eval set for reviewers.

**3. The review packet.** Before each `[r]`, the author writes at most a page: the candidate and its `test` run, the specification sections relied on, the test evidence, where each earlier blocking finding was answered, and the two or three places the author is least sure of. The reviewer starts there instead of rebuilding the context, and widens wherever the diff or doubt reaches. Text: *The review packet*.

**4. Diff-only later rounds by default, and a firmer split.** From round 1 on, the reviewer examines the change and the resolution of each earlier finding, under the existing conditions. A problem in code unchanged since the last round goes to *Notes* as a new task, unless it breaks a guarantee or a rule that never bends, or the change gives it new reach. With more than two blocking findings left after round 2, splitting is required, not optional. The Claude Code team's version of this (cap rounds, re-review only the diff) cut their average reviews per change from 2.08 to 1.32 and their five-round changes from 8.9% to 1.5%.

**5. Advisory mutation testing.** A new `mutation` workflow on `main` (patch `0001` in the package) mutates only the `src/` files a candidate changes. It lists, in the job summary, the mutants that survived on the lines the task changed: places where the code could change and no test would notice. A survivor is a lead, never a finding by itself. It becomes one when the untested behaviour is behaviour the specification requires (*lacks a test its behaviour needs*, already blocking). The job is not a required check, never blocks, and installs Stryker without touching `package.json`. Tried locally on Node 26: `src/core/draw.ts` takes about 1 minute and `src/adapters/node/journal.ts` about 3 minutes on 2 cores.

Known limit: Stryker measures coverage in the test runner's own process. Code reached only from the child processes the crash and kill tests spawn shows as "no coverage", even when those tests exercise it. The summary lists those lines separately and says to check them by hand. On `journal.ts`, 82 of 313 mutants were reported that way.

**6. Shorter reports.** A report gives the commit, the reviewer's model and effort, what was read, the findings (file, line, the passage broken, a failing input) and the verdict. It doesn't summarise the diff or recap earlier rounds. Text: *Review of a task*.

**7. Re-read the task before the verdict.** On 6 December, the designer widened M1.AMXo's scope while claude-b was already reviewing it. Sol recorded the change on `ops` a minute after claude-b claimed; claude-b approved and merged the old candidate four minutes later without re-reading `ops`, so the widened scope had to become a new task (M1.AMXs). Nothing in the rules required the re-read. The reviewer now fetches `ops` and re-reads the task's line and brief before writing any verdict, and reviews against the current version or releases the task if the candidate predates it. Text: *Review of a task*.

## Unchanged

Cross-vendor review of amendments and milestones; approvals bound to the exact commit; independence of author and reviewer (Claude runners still never review their own runner's work); the blocking definition; settling a specification gap in code is always blocking; a third round goes to the designer.

## Calibration task

Proposed queue line (the designer adds it; nothing here edits the queue):

`- [ ] M1.CAL · review · prefer claude · after — · area review-calibration · needs 1 · by — · lease — · sha — · round 0 · Not by Gemini; · **Reviewer calibration:** [brief](reviews/tasks/M1.CAL.md), read before any work. Re-review five merged tasks Gemini approved on first review; report only.`

Brief for `reviews/tasks/M1.CAL.md`:

> Designer's instruction, <date>. Reviewer: `claude-b` (the first four were built by `claude-a`; for M0.10b, any runner but its author), at Opus with high effort. For each task, check out the commit Gemini approved and review it as a high-tier first review under procedures/task-work.md, against the specification and rulings as they stood then:
>
> | Task | Approved commit | Gemini's report |
> |---|---|---|
> | M1.2 | `421c12c35b0b10bf722fc13e02d3691ff7bf4b91` | reviews/M1.2-r0-gemini.md |
> | M1.3 | `dd60a6e4d40eb41d1f87229c6fddecac1334adee` | reviews/M1.3-r0-gemini.md |
> | M1.5 | `cf8a826af7845d494762345495c44e2be7ab8784` | reviews/M1.5-r0-gemini.md |
> | M1.6 | `b500882f06b7f2ef6a1a610317c0e1433f57f827` | reviews/M1.6-r0-gemini.md |
> | M0.10b | `76ede82a7b0b96883ac36c11f1a3cd4cce5f361d` | reviews/M0.10b-r0-gemini.md |
>
> Read Gemini's report only after writing your own judgement of each task. Write `reviews/process/M1.CAL-claude.md`: per task, the blocking findings you would have raised (with the evidence a normal review needs), and whether later merged work already fixed them. Approve nothing and change no task's state. A finding that still holds on `m1-book` today goes to the designer as a blocker, who decides whether it becomes a task. Time limits as usual; one run may cover several tasks, and the task stays claimed across runs until all five are done.

## Adoption order

1. Designer's instruction: tier routing (part 1) and M1.CAL (part 2). No text changes needed.
2. `main` PR with patch `0001` (the mutation workflow). Its job is advisory, so it can merge any time; don't add `mutation` to the branch's required checks.
3. `ops` PR with patch `0002` (`procedures/task-work.md`: parts 1, 3, 4, 6 and 7) after M1 merges, or earlier on the designer's instruction. It takes effect for tasks set to `[r]` after it merges; a task already under review finishes under the old text.
