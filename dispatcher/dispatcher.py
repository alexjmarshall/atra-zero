#!/usr/bin/env python3
"""The Atra Zero dispatcher: wakes a model when it has work, instead of on the clock.

Runs on the designer's computer. Every couple of minutes (Windows Task Scheduler
runs `dispatcher.py tick`), it fetches the `ops` branch, works out which models
have eligible work by RUN.md's rules, and starts a run for each, one at a time
per model, in its own Windows Terminal tab. Follow-up work (findings on a task
the model built, the next round of a review it did, an interrupted task of its
own) continues the conversation that holds the context; new work starts a new
conversation. The model still claims its task through the queue: the dispatcher
only decides who to wake, and writes nothing to either repository.

Commands:
  dispatcher.py tick [--dry-run]       one pass: decide, and start runs (or only print them)
  dispatcher.py explain                print every model's candidate tasks and why
  dispatcher.py run MODEL TASK KEY     (internal) the run itself, inside its terminal tab
  dispatcher.py sessions               list remembered conversations

Configuration: dispatcher.json beside this file (see dispatcher.example.json).
Standard library only; Python 3.10+.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import shlex
import subprocess
import sys
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODELS = ("claude", "sol", "gemini")
UTC = dt.timezone.utc


# ---------------------------------------------------------------- configuration

def load_config() -> dict:
    path = Path(os.environ.get("ATRA_DISPATCHER_CONFIG", HERE / "dispatcher.json"))
    cfg = json.loads(path.read_text(encoding="utf-8"))
    cfg.setdefault("state_dir", str(HERE / "state"))
    cfg.setdefault("run_timeout_minutes", 55)
    cfg.setdefault("terminal", "wt")  # "wt" (Windows Terminal), "console" (new window), "inline" (same process, for tests)
    Path(cfg["state_dir"]).mkdir(parents=True, exist_ok=True)
    return cfg


def state_path(cfg: dict, name: str) -> Path:
    return Path(cfg["state_dir"]) / name


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def write_json(path: Path, data) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, sort_keys=True), encoding="utf-8")
    os.replace(tmp, path)


def log(cfg: dict, message: str) -> None:
    line = f"{dt.datetime.now(UTC):%Y-%m-%dT%H:%M:%SZ} {message}"
    print(line)
    with open(state_path(cfg, "dispatcher.log"), "a", encoding="utf-8") as f:
        f.write(line + "\n")


# ---------------------------------------------------------------- git

def git(repo: str, *args: str) -> str:
    return subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True, check=True).stdout


def refresh(cfg: dict) -> str:
    """Fetch every branch into the dispatcher's own clone; return ops's head."""
    repo = cfg["dispatcher_clone"]
    git(repo, "fetch", "--quiet", "--prune", "origin", "+refs/heads/*:refs/remotes/origin/*")
    return git(repo, "rev-parse", "origin/ops").strip()


def show(cfg: dict, path: str, ref: str = "origin/ops") -> str | None:
    try:
        return git(cfg["dispatcher_clone"], "show", f"{ref}:{path}")
    except subprocess.CalledProcessError:
        return None


# ---------------------------------------------------------------- the queue

@dataclass
class Task:
    state: str
    id: str
    kind: str
    fields: dict = field(default_factory=dict)
    line: str = ""

    @property
    def after(self) -> list[str]:
        v = self.fields.get("after", "—")
        return [] if v.strip() in ("—", "-", "") else [x.strip() for x in v.split(",") if x.strip()]

    @property
    def area(self) -> str:
        return self.fields.get("area", "").split()[0] if self.fields.get("area") else ""

    @property
    def by(self) -> str | None:
        v = self.fields.get("by", "—").split()[0] if self.fields.get("by") else "—"
        return None if v in ("—", "-") else v.lower()

    @property
    def lease(self) -> dt.datetime | None:
        v = self.fields.get("lease", "—").strip()
        m = re.match(r"(\d{4}-\d\d-\d\dT\d\d:\d\d)(:\d\d)?Z", v)
        return dt.datetime.strptime(m.group(1), "%Y-%m-%dT%H:%M").replace(tzinfo=UTC) if m else None

    @property
    def prefer(self) -> str | None:
        v = self.fields.get("prefer", "").split()
        return v[0].lower() if v and v[0].lower() in MODELS else None

    @property
    def reviewer(self) -> str | None:
        v = self.fields.get("reviewer", "").split()
        return v[0].lower() if v and v[0].lower() in MODELS else None

    @property
    def rev(self) -> str | None:
        v = self.fields.get("rev", "—").split()[0] if self.fields.get("rev") else "—"
        return None if v in ("—", "-") else v

    @property
    def is_milestone_review(self) -> bool:
        return self.kind == "review" and self.reviewer is not None

    def live_claim(self, now: dt.datetime) -> bool:
        return self.by is not None and self.lease is not None and self.lease > now

    def claimed_ever(self) -> bool:
        return self.by is not None


LINE = re.compile(r"^- \[(.)\] (\S+) · (.*)$")


def parse_queue(text: str) -> list[Task]:
    tasks = []
    for raw in text.splitlines():
        m = LINE.match(raw)
        if not m:
            continue
        state, tid, rest = m.groups()
        head = rest.split(" · **", 1)[0]
        parts = head.split(" · ")
        t = Task(state=state, id=tid, kind=parts[0].strip(), line=raw)
        for p in parts[1:]:
            p = p.strip()
            if not p:
                continue
            key, _, value = p.partition(" ")
            t.fields.setdefault(key.lower(), value.strip())
        tasks.append(t)
    return tasks


# ---------------------------------------------------------------- authorship

TRAILER = re.compile(r"^Agent:\s*([A-Za-z]+)", re.M)
RUNNER = re.compile(r"^Runner:\s*([A-Za-z-]+)", re.M)


def task_authors(cfg: dict, task: Task, milestone_branch: str | None) -> set[str]:
    """Models that committed on t/<id> beyond its milestone branch: by Agent trailer, else by author name.

    Only a hint for whom to wake; the run itself applies RUN.md's rule."""
    ref = f"origin/t/{task.id}"
    try:
        base = os.environ.get("ATRA_DISPATCHER_AUTHOR_BASE") or (f"origin/{milestone_branch}" if milestone_branch else "origin/main")
        out = git(cfg["dispatcher_clone"], "log", "--no-merges", "--format=%an%x1f%B%x00", f"{base}..{ref}")
    except subprocess.CalledProcessError:
        return set()
    authors = set()
    for commit in out.split("\x00"):
        if "\x1f" not in commit:
            continue
        name, body = commit.split("\x1f", 1)
        runner = [r.lower() for r in RUNNER.findall(body)]
        trailer = [a.lower() for a in TRAILER.findall(body) if a.lower() in MODELS]
        if runner:
            authors.update(runner)
        elif trailer:
            authors.update(trailer)
        else:  # no trailer: go by the author's name ("Sol (GPT-6)", "Gemini", "Claude")
            first = name.strip().split(" ")[0].lower()
            if first in MODELS:
                authors.add(first)
    return authors


def model_of(identity: str) -> str:
    return identity.split("-")[0]


def runner_of(cfg: dict, model: str) -> str:
    return cfg["models"].get(model, {}).get("runner") or ("claude-a" if model == "claude" else model)


def wrote(identities: set[str], model: str, runner: str) -> bool:
    """Whether this runner wrote the task: its own runner name, or (older commits) its bare model name."""
    return runner in identities or model in identities


def current_milestone_branch(queue_text: str) -> str | None:
    m = re.search(r"Milestone branch: `([^`]+)`", queue_text)
    return m.group(1) if m else None


# ---------------------------------------------------------------- eligibility (RUN.md, step 3)

# Each model's order of work. Sol never builds engine source (RUN.md), so "build" is left off its list.
PRIORITIES = {
    "claude": ["merge", "findings", "amend", "build", "close", "review", "consolidate", "oracle"],
    "sol":    ["merge", "review", "consolidate", "oracle", "findings", "close"],
    "gemini": ["merge", "findings", "review", "consolidate", "build", "oracle", "close"],
}


@dataclass
class Candidate:
    model: str
    task: Task
    work: str           # findings | amend | build | review | consolidate | oracle | close | resume
    rank: tuple
    reason: str
    key: str            # which conversation this work belongs to


def candidates(cfg: dict, tasks: list[Task], queue_text: str, now: dt.datetime) -> dict[str, list[Candidate]]:
    by_id = {t.id: t for t in tasks}
    milestone = current_milestone_branch(queue_text)
    held_areas: dict[str, str] = {}
    for t in tasks:
        if t.state in ("r", "f", "a") or t.claimed_ever():
            if t.state not in ("x", "-") and t.area:
                held_areas.setdefault(t.area, t.id)

    out: dict[str, list[Candidate]] = {m: [] for m in MODELS}
    for t in tasks:
        if t.state not in (" ", "r", "f", "a", "~"):
            continue
        if t.live_claim(now):
            continue
        if any(by_id.get(a) is None or by_id[a].state != "x" for a in t.after):
            continue
        holder = held_areas.get(t.area)
        if holder and holder != t.id and t.state != "a":
            continue
        interrupted = t.claimed_ever()  # a claim whose lease has run out

        for model in MODELS:
            work = None
            reason = ""
            key = f"{runner_of(cfg, model)}:{t.id}"
            if t.state in (" ", "~"):
                if t.kind == "build":
                    if model == "sol":
                        continue
                    work = "build"
                elif t.kind == "amend":
                    if model != "claude":
                        continue
                    work = "amend"
                elif t.kind in ("oracle", "consolidate", "close"):
                    work = t.kind
                else:
                    continue
                reason = f"{t.kind} task open"
            elif t.state == "r":
                runner = runner_of(cfg, model)
                if t.is_milestone_review:
                    if t.reviewer != model:
                        continue
                    work = "review"
                    reason = f"named reviewer of {t.id}"
                    key = f"{runner}:review:{milestone_series(t.id)}"
                else:
                    authors = task_authors(cfg, t, milestone)
                    if wrote(authors, model, runner):
                        continue
                    if t.kind == "amend" and model == "claude":
                        continue  # amendments are reviewed by another model
                    if not authors and t.prefer == model:
                        continue  # no trailers to go by: assume the preferred model wrote it
                    if t.fields.get("needs") and model in approvers_named(t):
                        continue
                    if model in excluded_by_text(t):
                        continue
                    work = "review"
                    reason = f"{t.id} awaits review; written by {sorted(authors) or 'unknown'}"
                    key = f"{runner}:review:{t.id}"
            elif t.state in ("f", "a"):
                runner = runner_of(cfg, model)
                authors = task_authors(cfg, t, milestone)
                author_models = {model_of(a) for a in authors}
                reviewed = t.fields.get("reviewed", "").split()
                if reviewed and reviewed[0].lower() == runner:
                    continue  # the run that reviewed it doesn't also answer or merge it
                if t.state == "a" and author_models == {"sol"}:
                    if model == "sol":
                        continue  # Codex blocks Sol's merges: another model merges Sol's tasks
                elif author_models and model not in author_models:
                    continue
                elif not author_models and t.prefer and t.prefer != model:
                    continue
                work = "findings" if t.state == "f" else "merge"
                reason = (f"findings on {t.id}, which its model wrote" if t.state == "f"
                          else f"{t.id} approved at {t.fields.get('sha', '?')}; merge it")
                key = f"{runner}:{t.id}"
            if work is None or work not in PRIORITIES[model]:
                continue
            if interrupted:
                reason += f"; resuming {t.by}'s interrupted claim"
                if t.by in (model, runner_of(cfg, model)):
                    key = f"{runner_of(cfg, model)}:{t.id}"
            pref_penalty = 0 if (t.prefer in (None, model)) else 1
            rank = (0 if interrupted and t.by in (model, runner_of(cfg, model)) else 1,
                    PRIORITIES[model].index(work),
                    pref_penalty,
                    0 if interrupted else 1,
                    tasks.index(t))
            out[model].append(Candidate(model, t, work, rank, reason, key))
    for model in MODELS:
        out[model].sort(key=lambda c: c.rank)
    return out


def milestone_series(task_id: str) -> str:
    """M0.R, M0.R1b, M0.R2a, M0.R3b → M0 (one reviewer conversation per milestone)."""
    return task_id.split(".")[0]


def approvers_named(t: Task) -> set[str]:
    m = re.search(r"approved by ([a-z, ]+)", t.line)
    return {x.strip() for x in m.group(1).split(",")} if m else set()


def excluded_by_text(t: Task) -> set[str]:
    """Review lines that say "Not by Claude" (pull-request reviews have no task branch to read authors from)."""
    return {m.lower() for m in re.findall(r"Not by (\w+)", t.line)}


def rulings_pending(blocked_text: str) -> list[str]:
    if not blocked_text or "## Ruled" not in blocked_text:
        return []
    body = blocked_text.split("## Ruled", 1)[1].split("## Closed", 1)[0]
    return [l for l in body.splitlines() if l.startswith("- ") and "carrying:" not in l]


# ---------------------------------------------------------------- choosing who to wake

def plan(cfg: dict, now: dt.datetime) -> tuple[list[Candidate], list[str], str]:
    ops_head = refresh(cfg)
    notes: list[str] = []
    for f in ("STOP", "HOLD"):
        if show(cfg, f) is not None:
            return [], [f"{f} exists on ops: nobody is woken"], ops_head
    stopped = {m for m in MODELS if show(cfg, f"STOP-{m}") is not None}
    paused = set(cfg.get("paused", []))
    queue_text = show(cfg, "QUEUE.md") or ""
    tasks = parse_queue(queue_text)
    cands = candidates(cfg, tasks, queue_text, now)

    running = {m for m in MODELS if run_active(cfg, m)}
    last = read_json(state_path(cfg, "last_wake.json"), {})
    wakes: list[Candidate] = []
    taken: set[str] = set()

    # A ruling waiting to be carried out comes first (RUN.md, step 2a): Claude, else anyone free.
    if rulings_pending(show(cfg, "BLOCKED.md") or ""):
        for m in ("claude", "sol", "gemini"):
            if m not in running and m not in stopped and m not in paused:
                fake = Task(state=" ", id="RULING", kind="ruling")
                wakes.append(Candidate(m, fake, "ruling", (0,), "a ruling in BLOCKED.md awaits carrying out", f"{m}:ruling"))
                taken.add("RULING")
                notes.append(f"{m}: carry out the pending ruling")
                break

    # Each free model gets its best task that no other model is being woken for.
    # Models are served in order of how few options they have, so a model with one
    # possible task isn't starved by a model with many.
    order = sorted(MODELS, key=lambda m: len(cands[m]))
    for m in order:
        if m in running:
            notes.append(f"{m}: already running")
            continue
        if m in stopped or m in paused:
            notes.append(f"{m}: stopped or paused")
            continue
        if any(w.model == m for w in wakes):
            continue
        choice = next((c for c in cands[m] if c.task.id not in taken), None)
        if choice is None:
            notes.append(f"{m}: nothing eligible")
            continue
        # Wake only on change: never re-wake a model for the same task on the same ops commit.
        prev = last.get(m, {})
        if prev.get("ops") == ops_head and prev.get("task") == choice.task.id:
            notes.append(f"{m}: woken for {choice.task.id} at this ops commit already; waiting for a change")
            continue
        wakes.append(choice)
        taken.add(choice.task.id)
    return wakes, notes, ops_head


# ---------------------------------------------------------------- locks

def lock_file(cfg: dict, model: str) -> Path:
    return state_path(cfg, f"run-{model}.lock")


def pid_alive(pid: int) -> bool:
    if os.name == "nt":
        out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, text=True).stdout
        return str(pid) in out
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def run_active(cfg: dict, model: str) -> bool:
    data = read_json(lock_file(cfg, model), None)
    if not data:
        return False
    started = dt.datetime.fromisoformat(data["started"])
    limit = dt.timedelta(minutes=cfg["run_timeout_minutes"] + 5)
    if pid_alive(int(data.get("pid", 0))) and dt.datetime.now(UTC) - started < limit:
        return True
    lock_file(cfg, model).unlink(missing_ok=True)  # a dead or overdue run's lock
    return False


# ---------------------------------------------------------------- prompts

def standing_prompt(cfg: dict, model: str) -> str:
    text = show(cfg, f"prompts/{model}.md") or ""
    quoted = [l[2:] if l.startswith("> ") else "" for l in text.splitlines() if l.startswith(">")]
    return "\n".join(quoted).strip()


def wake_prompt(cfg: dict, c: Candidate, resuming: bool) -> str:
    task_line = c.task.line.split(" · **", 1)[0] if c.task.line else ""
    runner = runner_of(cfg, c.model)
    why = (f"Your runner name is `{runner}`: add the trailer `Runner: {runner}` to every commit and `runner: {runner}` to your log.\n"
           f"The dispatcher woke you for {c.task.id} ({c.work}): {c.reason}.\n"
           f"Its queue line, as the dispatcher read it: {task_line}\n"
           "Follow RUN.md from step 0 as always: check the switches, read rulings, then claim. "
           "If this task is no longer open to you when you look, take whatever RUN.md gives you instead, or end the run.")
    if c.work == "ruling":
        why = (f"Your runner name is `{runner}`: add the trailer `Runner: {runner}` to every commit and `runner: {runner}` to your log.\n"
               "The dispatcher woke you because BLOCKED.md's Ruled section has a ruling not yet carried out. "
               "Follow RUN.md from step 0; step 2a carries it out.")
    if resuming:
        return ("New work, in this same conversation. Fetch origin first: the repositories have moved on since "
                "your last turn, and what you remember may be stale.\n\n" + why)
    return standing_prompt(cfg, c.model) + "\n\n" + why


# ---------------------------------------------------------------- launching

def build_command(cfg: dict, model: str, prompt_file: Path, session: str | None, new_session: str) -> list[str]:
    m = cfg["models"][model]
    prompt = prompt_file.read_text(encoding="utf-8")
    if model == "sol":
        base = ["codex", "exec", "--json", "-C", m["workdir"], "--sandbox", "workspace-write",
                "-c", "approval_policy=\"never\"", "-c", "sandbox_workspace_write.network_access=true"]
        if m.get("model"):
            base += ["-m", m["model"]]
        if m.get("effort"):
            base += ["-c", f"model_reasoning_effort=\"{m['effort']}\""]
        for d in m.get("add_dirs", []):
            base += ["--add-dir", d]
        return base + (["resume", session, prompt] if session else [prompt])
    if model == "gemini":
        cmd = ["agy", "-p", prompt, "--print-timeout", f"{cfg['run_timeout_minutes']}m"]
        for d in m.get("add_dirs", []):
            cmd += ["--add-dir", d]
        if m.get("extra_args"):
            cmd += m["extra_args"]
        if session:
            cmd += ["--conversation", session]
        return cmd
    if model == "claude":
        cmd = ["claude", "-p", prompt, "--output-format", "text"]
        if m.get("model"):
            cmd += ["--model", m["model"]]
        if m.get("permission_mode"):
            cmd += ["--permission-mode", m["permission_mode"]]
        for d in m.get("add_dirs", []):
            cmd += ["--add-dir", d]
        cmd += (["--resume", session] if session else ["--session-id", new_session])
        return cmd
    raise ValueError(model)


def launch(cfg: dict, c: Candidate, dry_run: bool) -> None:
    sessions = read_json(state_path(cfg, "sessions.json"), {})
    resuming = c.key in sessions
    prompt = wake_prompt(cfg, c, resuming)
    stamp = f"{dt.datetime.now(UTC):%Y%m%dT%H%M%SZ}"
    prompt_file = state_path(cfg, f"prompt-{c.model}-{stamp}.txt")
    prompt_file.write_text(prompt, encoding="utf-8")
    title = f"{c.model}: {c.task.id} ({c.work}{', continued' if resuming else ''})"
    runner = [sys.executable, str(Path(__file__).resolve()), "run", c.model, c.task.id, c.key, str(prompt_file)]
    if dry_run:
        log(cfg, f"DRY RUN would wake {title}: {c.reason}; conversation {sessions.get(c.key, 'new')}")
        return
    log(cfg, f"wake {title}: {c.reason}; conversation {sessions.get(c.key, 'new')}")
    last = read_json(state_path(cfg, "last_wake.json"), {})
    last[c.model] = {"task": c.task.id, "ops": cfg.get("_ops_head"), "at": stamp}
    write_json(state_path(cfg, "last_wake.json"), last)
    if cfg["terminal"] == "wt":
        subprocess.Popen(["wt", "-w", "atra", "new-tab", "--title", title, "--", *runner])
    elif cfg["terminal"] == "console":
        flags = getattr(subprocess, "CREATE_NEW_CONSOLE", 0)
        subprocess.Popen(runner, creationflags=flags)
    else:
        subprocess.run(runner)


def run(cfg: dict, model: str, task_id: str, key: str, prompt_file: str) -> int:
    """Inside the tab: hold the model's lock, run the model, remember its conversation."""
    if run_active(cfg, model):
        print(f"{model} is already running; this run stops.")
        return 1
    write_json(lock_file(cfg, model), {"pid": os.getpid(), "task": task_id, "started": dt.datetime.now(UTC).isoformat()})
    sessions = read_json(state_path(cfg, "sessions.json"), {})
    session = sessions.get(key)
    new_session = str(uuid.uuid4())
    m = cfg["models"][model]
    cmd = build_command(cfg, model, Path(prompt_file), session, new_session)
    print(f"== {model} · {task_id} · {'continuing ' + session if session else 'new conversation'}")
    print("== " + " ".join(shlex.quote(x) for x in cmd[:6]) + " …\n")
    started = time.time()
    found_session = session
    try:
        proc = subprocess.Popen(cmd, cwd=m["workdir"], stdout=subprocess.PIPE if model == "sol" else None,
                                stderr=None, text=True, encoding="utf-8", errors="replace")
        if model == "sol":
            for line in proc.stdout:
                found_session = show_codex_event(line) or found_session
        proc.wait(timeout=max(60, cfg["run_timeout_minutes"] * 60 - (time.time() - started)))
        code = proc.returncode
    except subprocess.TimeoutExpired:
        proc.kill()
        code = -9
        print(f"\n== stopped after {cfg['run_timeout_minutes']} minutes")
    finally:
        lock_file(cfg, model).unlink(missing_ok=True)
    if model == "claude" and not session:
        found_session = new_session
    if model == "gemini":
        found_session = agy_last_conversation(m["workdir"]) or found_session
    if found_session:
        sessions[key] = found_session
        write_json(state_path(cfg, "sessions.json"), sessions)
    minutes = (time.time() - started) / 60
    log(cfg, f"{model} {task_id} ended, exit {code}, {minutes:.0f} min, conversation {found_session or 'unknown'}")
    print(f"\n== ended: exit {code}, {minutes:.0f} minutes. This tab can be closed.")
    return code


def show_codex_event(line: str) -> str | None:
    """Print a readable line for each Codex JSON event; return the thread id when one starts."""
    try:
        ev = json.loads(line)
    except json.JSONDecodeError:
        print(line, end="")
        return None
    kind = ev.get("type", "")
    if kind == "thread.started":
        print(f"[thread {ev.get('thread_id')}]")
        return ev.get("thread_id")
    item = ev.get("item") or {}
    itype = item.get("type")
    if kind == "item.completed" and itype == "agent_message":
        print("\n" + item.get("text", "") + "\n")
    elif kind == "item.started" and itype == "command_execution":
        print("$ " + str(item.get("command", ""))[:300])
    elif kind == "item.completed" and itype == "file_change":
        print("~ files changed")
    elif kind in ("turn.failed", "error"):
        print("!! " + json.dumps(ev)[:500])
    return None


def agy_last_conversation(workdir: str) -> str | None:
    cache = Path.home() / ".gemini" / "antigravity-cli" / "cache" / "last_conversations.json"
    data = read_json(cache, {})
    want = os.path.normcase(os.path.abspath(workdir))
    for k, v in data.items():
        if os.path.normcase(os.path.abspath(k)) == want:
            return v
    return None


# ---------------------------------------------------------------- entry points

def tick(dry_run: bool) -> None:
    cfg = load_config()
    now = dt.datetime.now(UTC)
    wakes, notes, ops_head = plan(cfg, now)
    cfg["_ops_head"] = ops_head
    for n in notes:
        log(cfg, ("DRY RUN " if dry_run else "") + n)
    for c in wakes:
        launch(cfg, c, dry_run)
    if not wakes:
        log(cfg, ("DRY RUN " if dry_run else "") + f"no wakes at ops {ops_head[:7]}")


def explain() -> None:
    cfg = load_config()
    now = dt.datetime.now(UTC)
    refresh(cfg)
    queue_text = show(cfg, "QUEUE.md") or ""
    cands = candidates(cfg, parse_queue(queue_text), queue_text, now)
    for m in MODELS:
        print(f"{m}:")
        for c in cands[m][:8]:
            print(f"  {c.task.id:10} {c.work:12} {c.reason}")
        if not cands[m]:
            print("  nothing eligible")


def main(argv: list[str]) -> int:
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    if argv[0] == "tick":
        tick(dry_run="--dry-run" in argv)
    elif argv[0] == "explain":
        explain()
    elif argv[0] == "run":
        return run(load_config(), *argv[1:5])
    elif argv[0] == "sessions":
        print(json.dumps(read_json(state_path(load_config(), "sessions.json"), {}), indent=2))
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
