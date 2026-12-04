# The dispatcher

Wakes Claude, Sol and Gemini when they have work, instead of every hour. It runs on the designer's computer, reads the queue on `ops` exactly as RUN.md's step 3 does, and starts each run in its own Windows Terminal tab. Follow-up work (findings on a task the model built, the next round of a review it did, an interrupted task of its own) continues the conversation that holds the context; new work starts a new conversation.

It only decides whom to wake. Runs still claim through the queue, so leases, the claim check, recovery and the gate are unchanged, and the dispatcher writes nothing to either repository. **Runs never edit this folder.**

## What it does on each tick

1. Takes the tick lock (a tick still running makes a new one stop), fetches every branch into its own clone, and reads `ops` **at that exact commit**. If it can't read `ops`, it wakes nobody (fail closed).
2. Wakes nobody if `STOP` or `HOLD` exists; skips a runner with `STOP-<model>`, one listed under `paused`, and one whose run is starting or going.
3. **A ruling** waiting in `BLOCKED.md`'s *Ruled* section, or one whose carrier's lease ran out, goes to the first free runner, Claude first.
4. **The next milestone:** when the queue's current milestone is merged into `main`, `HOLD` is gone and none of its tasks is live, a free Claude is woken to plan the next one.
5. **Tasks**, by RUN.md's step 3 and each model's ranks: merges, findings, amendments, builds, reviews and consolidation, closes, process proposals, oracles. Interrupted tasks (a claim whose lease ran out) come first within their kind. Sol builds only tasks preferred for Sol; only the named reviewer is woken for a milestone review; an author is never woken to review its own task (by `Runner:`, else `Agent:` trailer, else author name), and Claude never reviews an amendment. No two runners get the same task or area in one tick.
6. **Reassignment:** a milestone review whose named reviewer has logged no run for three hours, or is stopped, wakes another model to apply RUN.md's reassignment, unless the named reviewer is being woken here this tick.
7. **Backoff, not suppression:** after a wake, the same runner isn't woken for the same task for 10, 20, 40, then 60 minutes, unless the task's queue line changes (progress clears it); a failed launch is retried after 5. Meanwhile it takes its next candidate.

Each run holds an atomic, owned lock; is stopped with its whole process tree at 55 minutes, whatever its output is doing; records its conversation as soon as the tool confirms it, in that runner's own file; and files it under the work it actually did, read from its run log, not the work it was woken for. `state/dispatcher.log` has a line per decision, wake and finished run; `state/transcripts/` keeps each run's full output for 14 days.

## Setting it up (Windows)

Needs Python 3.10 or later, Git, Windows Terminal, and each model's command-line tool installed and signed in under your account: `codex` (Sol), `agy` (Gemini) and `claude` (Claude).

1. **A clone for the dispatcher itself**, used only for reading: for example `C:\Users\marsh\Documents\code\atra-dispatcher\atra-zero`. The models keep their own clones, as now.
2. **Copy `dispatcher.example.json` to `dispatcher.json`** beside it and set the paths: the dispatcher's clone, a state folder, and each model's working clone (`workdir`) with its `atra-rpg` clone in `add_dirs`. Set Sol's model and effort there (`"model": "gpt-6.2"`, `"effort": "medium"`): the dispatcher passes them on the command line, so they finally reach the run.
3. **Permissions for unattended runs.** Nobody is there to approve a command, so each tool must be set up beforehand:
   - **Sol:** the dispatcher runs Codex with the workspace-write sandbox, network access on, and approvals set to never. Nothing else to do.
   - **Claude:** in Claude's working clone, allow the commands runs use (git, npm, node, gh) in `.claude/settings.local.json`; `"permission_mode": "acceptEdits"` then covers file edits. `bypassPermissions` works too but allows everything.
   - **Gemini:** allow the same commands in Antigravity's settings. If a run hangs waiting for an approval, `"extra_args": ["--dangerously-skip-permissions"]` is the blunt fix.
4. **Run the tests** (no model calls; Linux, macOS or WSL): `cd dispatcher && python3 -m unittest test_dispatcher -v`.
5. **Try it without waking anyone:** `python dispatcher.py explain` lists each model's candidate tasks and why; `python dispatcher.py tick --dry-run` logs whom it would wake.
6. **Schedule it.** In Task Scheduler, a task that runs every 2 minutes, indefinitely: program `pythonw.exe`, arguments `C:\…\dispatcher.py tick --dry-run` to begin with. After a few hours of sensible decisions in `state/dispatcher.log`, drop `--dry-run`.
7. **Switch over one model at a time.** Start with every model under `paused` except Claude, and turn off Claude's hourly scheduled task at the same moment: **never let an hourly schedule and the dispatcher use the same working copy.** Then Sol (turn off its automation, remove it from `paused`), then Gemini.

## A second Claude on another computer

The second Claude account runs its own copy of the dispatcher on its own computer, waking only Claude there:

- the same setup, with that computer's paths, its own clones (never shared with the first computer's) and Claude Code signed in to the second account;
- in its `dispatcher.json`: `"runner": "claude-b"` under `claude` (the first computer keeps `"claude-a"`), and `"paused": ["sol", "gemini"]`.

The two dispatchers don't talk to each other. If both wake their Claude for the same task, one claim's push is rejected and that run takes the next open task (RUN.md, step 4), so nothing is wasted. Each run signs its commits `Runner: claude-a` or `Runner: claude-b`, which is how the dispatchers and the runs tell the two apart: either instance may review the other's task, never its own.

## Watching and steering

- **Terminal tabs:** each run opens in the "atra" Windows Terminal window, titled with the runner, the task and whether it continues a conversation. Sol's and Claude's tabs show their commands, command output (last 20 lines), file changes and messages as they happen; Gemini's tab is Antigravity's own terminal output. The tab waits for Enter before closing, and the full output is in `state/transcripts/`.
- **The queue on GitHub** still shows who holds what.
- **Before talking to a model yourself,** pause it in `dispatcher.json` (or wait for its run to end), so you and a dispatched run never share its working copy.
- **Talk to a model between runs:** `python dispatcher.py sessions` lists the conversations; open one with `codex resume <id>`, `agy --conversation <id>` or `claude --resume <id>`. The next wake continues from whatever you said.
- **Pause a model:** add it to `paused` in `dispatcher.json`, or create `STOP-<model>` on `ops`. **Stop everything:** `STOP` on `ops`, or disable the scheduled task.
