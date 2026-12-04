# The dispatcher

Wakes Claude, Sol and Gemini when they have work, instead of every hour. It runs on the designer's computer, reads the queue on `ops` exactly as RUN.md's step 3 does, and starts each run in its own Windows Terminal tab. Follow-up work (findings on a task the model built, the next round of a review it did, an interrupted task of its own) continues the conversation that holds the context; new work starts a new conversation.

It only decides whom to wake. Runs still claim through the queue, so leases, the claim check, recovery and the gate are unchanged, and the dispatcher writes nothing to either repository. **Runs never edit this folder.**

## What it does on each tick

1. Fetches every branch into its own clone (plain git: costs no model usage).
2. Stops there if `STOP` or `HOLD` exists on `ops`; skips a model with `STOP-<model>`, a model listed under `paused` in its configuration, and a model whose run is still going.
3. A ruling waiting in `BLOCKED.md`'s *Ruled* section goes to the first free model, Claude first.
4. For each free model, finds its best open task by RUN.md's rules and the priority table, giving no two models the same task. Sol is never woken to build engine source; only the named reviewer is woken for a milestone review; an author is never woken to review its own task (by `Agent:` trailer, else by author name).
5. Wakes a model only on a change: never twice for the same task at the same `ops` commit. A model woken for nothing is not woken again until something moves.
6. Each run holds its model's lock, is stopped at 55 minutes, and records its conversation in `state/sessions.json` for next time.

`state/dispatcher.log` has one line per decision, wake and finished run.

## Setting it up (Windows)

Needs Python 3.10 or later, Git, Windows Terminal, and each model's command-line tool installed and signed in under your account: `codex` (Sol), `agy` (Gemini) and `claude` (Claude).

1. **A clone for the dispatcher itself**, used only for reading: for example `C:\Users\marsh\Documents\code\atra-dispatcher\atra-zero`. The models keep their own clones, as now.
2. **Copy `dispatcher.example.json` to `dispatcher.json`** beside it and set the paths: the dispatcher's clone, a state folder, and each model's working clone (`workdir`) with its `atra-rpg` clone in `add_dirs`. Set Sol's model and effort there (`"model": "gpt-6.2"`, `"effort": "medium"`): the dispatcher passes them on the command line, so they finally reach the run.
3. **Permissions for unattended runs.** Nobody is there to approve a command, so each tool must be set up beforehand:
   - **Sol:** the dispatcher runs Codex with the workspace-write sandbox, network access on, and approvals set to never. Nothing else to do.
   - **Claude:** in Claude's working clone, allow the commands runs use (git, npm, node, gh) in `.claude/settings.local.json`; `"permission_mode": "acceptEdits"` then covers file edits. `bypassPermissions` works too but allows everything.
   - **Gemini:** allow the same commands in Antigravity's settings. If a run hangs waiting for an approval, `"extra_args": ["--dangerously-skip-permissions"]` is the blunt fix.
4. **Try it without waking anyone:** `python dispatcher.py explain` lists each model's candidate tasks and why; `python dispatcher.py tick --dry-run` logs whom it would wake.
5. **Schedule it.** In Task Scheduler, a task that runs every 2 minutes, indefinitely: program `pythonw.exe`, arguments `C:\…\dispatcher.py tick --dry-run` to begin with. After a few hours of sensible decisions in `state/dispatcher.log`, drop `--dry-run`.
6. **Turn off the hourly schedules** (Sol's and Gemini's automations, Claude's scheduled task) once the dispatcher is waking each model. To bring a model in gradually, list the others under `paused` until you're ready.

## A second Claude on another computer

The second Claude account runs its own copy of the dispatcher on its own computer, waking only Claude there:

- the same setup, with that computer's paths, its own clones (never shared with the first computer's) and Claude Code signed in to the second account;
- in its `dispatcher.json`: `"runner": "claude-b"` under `claude` (the first computer keeps `"claude-a"`), and `"paused": ["sol", "gemini"]`.

The two dispatchers don't talk to each other. If both wake their Claude for the same task, one claim's push is rejected and that run takes the next open task (RUN.md, step 4), so nothing is wasted. Each run signs its commits `Runner: claude-a` or `Runner: claude-b`, which is how the dispatchers and the runs tell the two apart: either instance may review the other's task, never its own.

## Watching and steering

- **Terminal tabs:** each run opens in the "atra" Windows Terminal window, titled with the model, the task and whether it continues a conversation. The tab stays open with the run's output when it ends.
- **The queue on GitHub** still shows who holds what.
- **Talk to a model between runs:** `python dispatcher.py sessions` lists the conversations; open one with `codex resume <id>`, `agy --conversation <id>` or `claude --resume <id>`. The next wake continues from whatever you said.
- **Pause a model:** add it to `paused` in `dispatcher.json`, or create `STOP-<model>` on `ops`. **Stop everything:** `STOP` on `ops`, or disable the scheduled task.
