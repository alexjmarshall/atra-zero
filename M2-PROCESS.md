# M2 operating model

6 December 2026 · Claude (claude.ai session at the designer's request, not one of the build runners) · agents: none · status: **adopted by the designer, 6 December 2026**, with all four decisions as recommended (below), and placed on `main` directly on his authorised exception to independent review. Adoption does not itself change PLAN.md, RUN.md or any `AGENTS.md`: each change listed under *Changes to adopted texts* lands in its usual way before M2 starts.

M2 builds the narrator's tools (Part 2) as an MCP server, the narrator harness's inference interface, the relay, and the knowledge service (Part 5). This proposal replaces M1's way of running the build (hourly peer runners, the `ops` branch, the dispatcher) with one designed around what M1 showed and around four fixed constraints. The specification's authority and every guarantee are unchanged.

## Constraints

- **No `claude -p`, Agent SDK or other programmatic Claude.** Every Claude run is an interactive Claude Code session the designer starts.
- **No API budget.** Every model runs on its subscription: Claude (two accounts), Sol (Codex, on a ChatGPT plan), Gemini (Antigravity) when it has quota.
- **Sol: about 10–12 reviews a day.** Gemini: unreliable; planned as a bonus, never on the critical path.
- **The designer: one hour of rulings a day.**

## What M1 showed

Measured on `ops` and GitHub, 3–6 December 2026.

- **Most commits were bookkeeping.** Of 431 commits to `ops` in 24 hours, 146 were claims, 77 log or record fixes and 72 idle logs; 17 were merges.
- **The work ran as one chain.** At times a single serial chain (M1.AMXo → M1.AMXs → M1.AMXb → three reopened builds → M1.18 → …) held all progress while three Claude runners polled.
- **The specification moved during the build.** Four amendments landed in one night; each spawned an oracle and a build and reopened finished work. Amendments took the most review rounds (M1.AMW: four reviews, an escalation and a ruling).
- **Review fell on the scarcest model.** In the last 24 hours, 69 task reviews: Sol 52 (16 of them amendments, which only Sol or Gemini may approve), Claude 17. Sol's quota ran out; amendments then waited hours for it.
- **The designer was the router.** 56 blocker issues in four days, plus chat instructions and merges. About 21 were round escalations ("authorise round 3"), about 20 real specification gaps, about 10 merges, permissions and access.
- **Coordination failures were structural.** A reviewer approved and merged M1.AMXo minutes after its scope was widened, because nothing required re-reading `ops` before a verdict. M1.AMXs and M1.AMXb could not go green separately, because the work was split by file ownership (`schemas/` versus `src/`) rather than by what must change together.
- **Orientation was the main cost.** Each dispatched run re-read a 75 KB queue, RUN.md and recent logs cold. Review reports were short (median about 450 words); reading was the cost.
- **Review found real defects.** Sampled blocking findings were crash-consistency and ordering bugs. The aim is cheaper review in the right places, not less review.

## The design

### 1. Settle the specification before building

M2 opens with a readiness phase of two or three days, the one phase that leans on Sol.

1. Claude reads Parts 2 and 5 against Part 7's checks and Part 11's pins and drafts a gap list: each gap, contradiction or missing schema, with the passages.
2. Sol reviews the list adversarially and adds what Claude missed.
3. Each gap becomes a one-screen options note with a recommended answer. The designer rules on them in batches, over two or three of his daily hours.
4. The resulting amendments are drafted, reviewed and adopted. The M2 specification is then **frozen** for the milestone.

During the build, small clarifications go through the delegated technical amendment procedure (M1.DP) within its limits. Real design choices go to the daily digest (section 8). Only a gap that threatens a guarantee M2 promises interrupts work.

### 2. Interfaces first, then fan out

The first build task writes M2's TypeScript interfaces: the tools' signatures, returns and refusals; the relay's messages; the knowledge service's ports; and M2's rows in the coverage manifest. It is reviewed at high tier by Sol.

Every later task builds against those frozen interfaces. Dependencies come from what imports what, not from hand-kept `after` lists. A change to a frozen interface is an amendment, with the same bar as one to the specification.

### 3. A contract change is one unit of work

When schema, oracle and engine code must change together, they form one change set with two authors: the test material by one runner, the engine code by another. The two parts are reviewed separately and merged together, in one push, so the milestone branch never holds one without the other. Test independence comes from who writes what, not from splitting the work into tasks that cannot pass alone.

### 4. Two streams, two Claude leads, each checking the other

| Stream | Lead | Builds |
|---|---|---|
| Part 2 | `claude-a` | the tools as an MCP server, the relay, the inference interface |
| Part 5 | `claude-b` | the knowledge service: reach, pages, the packet, openings, the player's book, streams and releases |

- **Each lead** is one long-lived interactive Claude Code session on Opus. It holds its stream's state and hands bounded jobs to subagents (`.claude/agents/`):
  - `builder`: Sonnet, medium effort, Opus as advisor;
  - `reviewer`: Sonnet or Opus by tier;
  - `chore`: Haiku, for bookkeeping.

  Each subagent gets a self-contained brief (the issue, the spec sections it needs, the diff), never the whole backlog.
- **Each lead's reviewer reviews the other stream's pull requests, and each lead writes the other stream's oracles.** Every test is still written by a different runner from the one whose code it judges, and Sol leaves the everyday path.
- **`claude-c` is dropped.** A third Claude only pays when a third stream exists.

### 5. Sol's budget

About 10–12 reviews a day, spent in this order:

1. the readiness review and the interface review (section 1 and 2);
2. every amendment, at most two rounds each;
3. the M2 milestone review (keep headroom for it in its last days);
4. one or two **spot checks** a day: high-tier pull requests already approved by Claude, picked at random. These are audits, not gates; findings become new tasks.

Codex's own GitHub review (`@codex review`) may be requested on high-tier pull requests as an extra pass. It reports only the most serious issues, so it never counts as an approval. If Sol is out of budget for more than about two hours while an amendment waits, a Claude runner that did not contribute may approve it at Opus, high effort, and Sol audits it the next day.

Gemini, when it has quota, takes spot checks and calibration reviews.

### 6. GitHub coordinates; `ops` and the dispatcher retire

| M1 | M2 |
|---|---|
| A line in `QUEUE.md` | An issue, labelled by kind (`build`, `oracle`, `amend`, `review`), tier (`high`, `standard`, `low`), stream and preferred model |
| A claim and lease committed to `ops` | Assigning the issue; the assignee's open pull request is the lease |
| A candidate SHA, `approvals/`, `review-gate` | A pull request into the milestone branch; a review from a model's own GitHub account; the gate checks reviews by known accounts against the exact head |
| Merges in order by hand | A lead merges, coupled pull requests together in one push |
| Run logs | The pull request description: what was done, the model, effort and evidence |
| `BLOCKED.md` and the rulings workflow | Issues labelled `needs-designer`; `Ruling:` comments work as today |
| The dispatcher and polling loops | Event watchers (section 7) |

- **One GitHub account per model.** Each model gets its own machine account. Each terminal signs `gh` in as its model's account, so authorship and approvals are visible on GitHub itself.
- **CI and the gate stay as GitHub Actions** without any model, so they cost no usage.
- **Claims, logs and idle runs stop producing commits.**

### 7. Wake on events, not on a clock

Each lead and Sol's session run a small watcher script under Claude Code's Monitor tool (for Sol, as a desktop notification). The script polls GitHub with `gh` every couple of minutes, which costs no model tokens, and prints a line only for what concerns that session:

- a review requested from its account;
- an issue in its stream labelled ready;
- a pull request of its stream merged or returned;
- a `Ruling:` comment.

Idle time costs nothing. A session idle over an hour pays one cache re-warm on its next event, which is cheaper than hours of polling. Where Monitor is unavailable, `/loop` with a 50-minute idle pace is the fallback.

### 8. Review rules

These carry over the proposal in `ops` PR #81, made standing for M2:

- **Tiers by risk.**
  - *High*: transactions, recovery, durability, fault ordering, crash behaviour, and anything in the relay touching delivery guarantees. Reviewed at Opus, high effort.
  - *Standard*: other engine code.
  - *Low*: test-only, schema-only and mechanical changes.
- **At most two rounds.** Round 2 onward reviews only the change and the resolution of earlier findings. A problem in unchanged code becomes a new task unless it breaks a guarantee. If blocking findings remain after round 2, the task is split. If a dispute remains after that, a third reviewer from a different model decides, and that decision is final unless it exposes a specification gap. **The designer never authorises a third round.**
- **The author's packet.** At most a page, in the pull request description: the evidence, the sections relied on, where each earlier finding was answered, and the two or three places the author is least sure of.
- **Re-read before any verdict.** Fetch, and re-read the issue and the pull request head before approving or returning.
- **Advisory mutation testing** (`main` PR #80). Surviving mutants on changed lines are leads, never findings by themselves.
- **Calibration.** Once per milestone, a reviewer from another model re-reviews five approved tasks blind, to keep the reviewers' strictness comparable.

### 9. The designer's hour

- **A daily digest.** Each morning a lead posts one digest issue: at most eight decisions, each one screen, recommended answer first, with what it blocks. The designer answers in one comment, one `Ruling:` line per item.
- **Work parks rather than waits.** A task blocked on a decision parks; its lead moves to other work in either stream. A ruling stops one task, not the build.
- **Optional default with veto.** An item marked low-risk takes its recommended answer after 24 hours unless the designer objects. Off unless the designer turns it on.
- **Expected load:** at most eight decisions a day. Round escalations disappear (section 8), access issues mostly disappear (section 6), and specification gaps are front-loaded (section 1).

### 10. Usage controls

- **Compaction.** Leads run with an auto-compact window of 200K. A `PreCompact` hook supplies standing instructions for the summary. A `SessionStart` hook with matcher `compact` re-injects the lead's state from GitHub: its open issues, pull requests, heads and reviews. State comes from the source, not the summary.
- **Model and effort by task kind:**
  - Haiku: bookkeeping;
  - Sonnet with Opus advisor: building;
  - Opus: interfaces, amendments and high-tier review.
- **Measured, not self-reported.** Usage and timing come from Claude Code's own reporting (OpenTelemetry export where set up) rather than self-reported minutes. Watched each week:
  - cost per merged task;
  - rounds per task;
  - hours a task waits on a person;
  - Sol's daily reviews against budget.

## What stays

- The adopted specification governs, and no gap is settled in code.
- Test material taken from the specification is written apart from the code it judges.
- Approvals bind to an exact commit.
- Cross-vendor review of amendments and milestones.
- The coverage manifest and PLAN.md's mechanism-and-case gates.
- Milestones enter `main` only through a pull request the designer merges.

## Changes to adopted texts

Adoption would need, each in its usual way:

- **`atra-rpg` AGENTS §5 and this repository's AGENTS.md item 4.** "Agents: none" is lifted for M2, within this design: one lead session per stream, and its subagents. Section 5's warn-and-wait trigger stays for anything beyond that.
- **PLAN.md, *Who builds, and who checks*.**
  - Claude leads both streams and writes cross-stream oracles; Sol is lead reviewer within its budget.
  - The approval path becomes pull request reviews by model accounts.
  - The hourly three-model schedule ends.
- **RUN.md, `ops` and the dispatcher retire at M2's start.** A short `M2-RUN.md` on `main` replaces RUN.md. It covers:
  - the issue and pull request lifecycle;
  - labels;
  - the packet;
  - review rules;
  - the digest;
  - lead and subagent duties.

  It is written in the readiness phase and reviewed like any process change. `ops` stays read-only as M0 and M1's record.
- **The `review-gate` workflow.** It reads pull request reviews by the model accounts instead of approval files on `ops`.

## Transition

1. **Now, until M1 merges:** nothing changes for M1, apart from the interim review allocation the designer has already given (Sol reviews amendments, the milestone and spot checks; Claude reviews builds and oracles).
2. **Between M1 and M2** (about two days, in parallel with the readiness phase):
   - **The designer:** creates the model accounts and labels, and sets branch protection.
   - **A Claude session:** writes `M2-RUN.md`, the watcher script, the hooks and the gate change, and opens them as pull requests.
   - **Sol and the designer:** run the readiness phase on the current system, since it mostly needs them and not the build machinery.
3. **M2 starts** when:
   - the readiness phase's amendments are adopted;
   - the interfaces task is queued as the first issue;
   - `M2-RUN.md` is merged.

## Risks

- **The interfaces carry a lot.** If they are wrong, both streams build on them. Mitigations:
  - Sol reviews them at high tier;
  - the readiness phase precedes them;
  - a change to a frozen interface is an amendment.
- **New machinery.** Accounts, labels, gate and watcher are a few days' work and could fail early. Mitigation: built between milestones, with RUN.md kept readable as a fallback until M2's first merge.
- **Sol's budget remains the tightest resource.** Mitigations:
  - amendments capped at two rounds;
  - the Claude fallback with next-day audit;
  - spot checks instead of gating.

  If amendments run above five or six a day, the readiness phase missed too much, and that is the signal to pause and batch.
- **Cold starts on events.** A lead waking after a long idle pays a re-warm. Mitigation: small contexts by design (subagent briefs, 200K compaction).

## Decisions

*The designer's decisions, 6 December 2026: all four as recommended.*

1. **Lift "Agents: none" for M2 within this design?** **Decided: yes.** The two-stream design depends on it.
2. **The 24-hour default for low-risk rulings?** **Decided: off at first; turned on if the digest overruns the hour.**
3. **Retire `ops` and the dispatcher at M2's start, or migrate piece by piece?** **Decided: retire at the start**, with `M2-RUN.md` and the gate ready beforehand, so M2 never runs on two systems.
4. **Codex's GitHub review on high-tier pull requests?** **Decided: yes, on request**, not automatic, to protect Sol's budget.

The next step is a Claude session writing `M2-RUN.md` and the transition pull requests (Transition, step 2).
