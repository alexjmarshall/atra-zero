#!/usr/bin/env python3
"""The Atra Zero dispatcher: wakes a model when it has work, instead of on the clock.

Runs on a designer's computer. Every couple of minutes (Windows Task Scheduler runs
`dispatcher.py tick`), it fetches the repository, reads `ops` at the exact fetched
commit, works out which of its runners have eligible work by RUN.md's rules, and
starts a run for each in its own Windows Terminal tab. Follow-up work continues the
conversation that holds the context; new work starts a new conversation. The model
still claims its task through the queue: the dispatcher only decides whom to wake,
and writes nothing to either repository.

Commands:
  dispatcher.py tick [--dry-run]     one pass: decide, and start runs (or only log them)
  dispatcher.py explain              each runner's candidate work, and why
  dispatcher.py sessions             remembered conversations, per runner
  dispatcher.py run RUNNER TOKEN     (internal) one run, inside its terminal tab

Configuration: dispatcher.json beside this file (see dispatcher.example.json), or the
path in ATRA_DISPATCHER_CONFIG. Standard library only; Python 3.10+. Tests:
test_dispatcher.py beside this file.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import shlex
import signal
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODELS = ("claude", "sol", "gemini")
UTC = dt.timezone.utc
IS_WINDOWS = os.name == "nt"


class OpsUnreadable(Exception):
    """The ops snapshot couldn't be read: no wakes this tick (fail closed)."""


# ================================================================ configuration and state

def load_config() -> dict:
    path = Path(os.environ.get("ATRA_DISPATCHER_CONFIG", HERE / "dispatcher.json"))
    cfg = json.loads(path.read_text(encoding="utf-8"))
    cfg.setdefault("state_dir", str(HERE / "state"))
    cfg.setdefault("terminal", "wt")            # wt | console | spawn (background, for tests) | inline
    cfg.setdefault("run_timeout_minutes", 55)
    cfg.setdefault("paused", [])
    cfg.setdefault("transcript_days", 14)
    cfg.setdefault("backoff_minutes", [10, 20, 40, 60])
    cfg.setdefault("launch_retry_minutes", 5)
    cfg.setdefault("reviewer_absent_hours", 3)
    cfg.setdefault("launch_grace_seconds", 120)
    for sub in ("locks", "sessions", "runners", "transcripts", "jobs"):
        (Path(cfg["state_dir"]) / sub).mkdir(parents=True, exist_ok=True)
    return cfg


def run_timeout_seconds(cfg: dict) -> float:
    return float(cfg.get("run_timeout_seconds") or cfg["run_timeout_minutes"] * 60)


def sp(cfg: dict, *parts: str) -> Path:
    return Path(cfg["state_dir"]).joinpath(*parts)


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def write_json(path: Path, data) -> None:
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{uuid.uuid4().hex}.tmp")  # unique per writer
    tmp.write_text(json.dumps(data, indent=2, sort_keys=True), encoding="utf-8")
    os.replace(tmp, path)


def now_utc() -> dt.datetime:
    fake = os.environ.get("ATRA_DISPATCHER_NOW")  # tests only
    return dt.datetime.fromisoformat(fake) if fake else dt.datetime.now(UTC)


def log(cfg: dict, message: str) -> None:
    line = f"{now_utc():%Y-%m-%dT%H:%M:%SZ} {message}"
    print(line, flush=True)
    with open(sp(cfg, "dispatcher.log"), "a", encoding="utf-8") as f:
        f.write(line + "\n")


@dataclass
class Runner:
    name: str        # claude-a, claude-b, sol, gemini
    model: str       # claude, sol, gemini
    conf: dict


def runners(cfg: dict) -> list[Runner]:
    out = []
    for model, conf in cfg["models"].items():
        name = conf.get("runner") or ("claude-a" if model == "claude" else model)
        out.append(Runner(name, model, conf))
    return out


# ================================================================ git and the ops snapshot

def git(repo: str, *args: str) -> str:
    return subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True, check=True,
                          encoding="utf-8", errors="replace").stdout


def fetch(cfg: dict) -> None:
    git(cfg["dispatcher_clone"], "fetch", "--quiet", "--prune", "origin", "+refs/heads/*:refs/remotes/origin/*")


@dataclass
class Snapshot:
    """ops at one exact commit, read once: the queue, blockers, switches and log names."""
    sha: str
    root: set
    queue: str
    blocked: str
    logs: list
    repo: str

    def has(self, name: str) -> bool:
        return name in self.root

    def read(self, path: str) -> str | None:
        try:
            return git(self.repo, "show", f"{self.sha}:{path}")
        except subprocess.CalledProcessError:
            return None


def snapshot(cfg: dict) -> Snapshot:
    repo = cfg["dispatcher_clone"]
    try:
        sha = git(repo, "rev-parse", "origin/ops").strip()
        root = set(git(repo, "ls-tree", "--name-only", sha).split())
        queue = git(repo, "show", f"{sha}:QUEUE.md")
        blocked = git(repo, "show", f"{sha}:BLOCKED.md") if "BLOCKED.md" in root else ""
        logs = git(repo, "ls-tree", "--name-only", f"{sha}:log").split() if "log" in root else []
    except subprocess.CalledProcessError as e:
        raise OpsUnreadable((e.stderr or str(e)).strip()) from e
    return Snapshot(sha, root, queue, blocked, logs, repo)


# ================================================================ the queue

STAMP = re.compile(r"(\d{4}-\d\d-\d\dT\d\d:\d\d)(?::(\d\d))?Z")


def parse_stamp(text: str) -> dt.datetime | None:
    m = STAMP.search(text or "")
    if not m:
        return None
    base = dt.datetime.strptime(m.group(1), "%Y-%m-%dT%H:%M").replace(tzinfo=UTC)
    return base + dt.timedelta(seconds=int(m.group(2) or 0))


@dataclass
class Task:
    state: str
    id: str
    kind: str
    index: int = 0
    fields: dict = field(default_factory=dict)
    line: str = ""

    def word(self, key: str) -> str | None:
        v = (self.fields.get(key) or "").split()
        return None if not v or v[0] in ("—", "-") else v[0].lower()

    @property
    def after(self) -> list:
        v = (self.fields.get("after") or "—").strip()
        return [] if v in ("—", "-", "") else [x.strip() for x in v.split(",") if x.strip()]

    @property
    def area(self) -> str:
        return self.word("area") or ""

    @property
    def by(self) -> str | None:
        return self.word("by")

    @property
    def lease(self) -> dt.datetime | None:
        return parse_stamp(self.fields.get("lease", ""))

    @property
    def prefer(self) -> str | None:
        p = self.word("prefer")
        return p if p in MODELS else None

    @property
    def reviewer(self) -> str | None:
        r = self.word("reviewer")
        return r if r in MODELS else None

    @property
    def reviewed(self) -> str | None:
        return self.word("reviewed")

    @property
    def is_milestone_review(self) -> bool:
        return self.kind == "review" and "reviewer" in self.fields

    def live_claim(self, now: dt.datetime) -> bool:
        return self.by is not None and self.lease is not None and self.lease > now

    @property
    def interrupted(self) -> bool:
        return self.by is not None  # a claim still on the line; if not live, its lease ran out


LINE = re.compile(r"^- \[(.)\] (\S+) · (.*)$")


def parse_queue(text: str) -> list:
    tasks = []
    for raw in text.splitlines():
        m = LINE.match(raw)
        if not m:
            continue
        state, tid, rest = m.groups()
        parts = rest.split(" · **", 1)[0].split(" · ")
        t = Task(state=state, id=tid, kind=parts[0].strip(), index=len(tasks), line=raw)
        for p in parts[1:]:
            key, _, value = p.strip().partition(" ")
            if key:
                t.fields.setdefault(key.lower(), value.strip())
        tasks.append(t)
    return tasks


def current_milestone(text: str) -> str | None:
    m = re.search(r"Current milestone:\s*\**\s*(M\d+)", text)
    return m.group(1) if m else None


def milestone_branch(text: str) -> str | None:
    m = re.search(r"Milestone branch: `([^`]+)`", text)
    return m.group(1) if m else None


# ================================================================ authorship

TRAILER_AGENT = re.compile(r"^Agent:\s*([A-Za-z]+)", re.M)
TRAILER_RUNNER = re.compile(r"^Runner:\s*([A-Za-z-]+)", re.M)


def task_authors(cfg: dict, task: Task, base_branch: str | None) -> set | None:
    """Who committed on t/<id> beyond its milestone branch: runner names where commits carry
    `Runner:`, model names where they carry only `Agent:`, else the author's first name, else
    "unknown". None when there is no task branch to read (pull-request and amendment reviews).

    A hint for whom to wake; the run itself, and the gate, apply RUN.md's rule."""
    repo = cfg["dispatcher_clone"]
    ref = f"origin/t/{task.id}"
    base = os.environ.get("ATRA_DISPATCHER_AUTHOR_BASE") or (f"origin/{base_branch}" if base_branch else "origin/main")
    try:
        git(repo, "rev-parse", "--verify", "--quiet", ref)
        out = git(repo, "log", "--no-merges", "--format=%an%x1f%B%x00", f"{base}..{ref}")
    except subprocess.CalledProcessError:
        return None
    ids: set = set()
    for commit in out.split("\x00"):
        if "\x1f" not in commit:
            continue
        name, body = commit.split("\x1f", 1)
        runner = [r.lower() for r in TRAILER_RUNNER.findall(body)]
        agent = [a.lower() for a in TRAILER_AGENT.findall(body) if a.lower() in MODELS]
        if runner:
            ids.update(runner)
        elif agent:
            ids.update(agent)
        else:
            first = name.strip().split(" ")[0].lower()
            ids.add(first if first in MODELS else "unknown")
    return ids


def model_of(identity: str) -> str:
    return identity.split("-")[0]


def wrote(ids: set, r: Runner) -> bool:
    """This runner wrote it: its runner name, or (older commits, no Runner trailer) its model."""
    return r.name in ids or r.model in ids


# ================================================================ eligibility (RUN.md, step 3)

# Work ranks per model. Review and consolidation rank together, as RUN.md has it. Sol builds
# only tasks preferred for Sol: by construction, ones that write no engine source.
RANKS = {
    "claude": {"plan": 0, "ruling": 0, "merge": 1, "findings": 2, "amend": 3, "build": 4, "close": 5,
               "review": 6, "consolidate": 6, "process": 7, "oracle": 8, "reassign": 9},
    "sol":    {"ruling": 0, "merge": 1, "review": 2, "consolidate": 2, "oracle": 3, "findings": 4,
               "build": 5, "close": 6, "process": 7, "reassign": 9},
    "gemini": {"ruling": 0, "merge": 1, "findings": 2, "review": 3, "consolidate": 3, "build": 4,
               "oracle": 5, "close": 6, "process": 7, "reassign": 9},
}


@dataclass
class Candidate:
    runner: Runner
    task: Task
    work: str
    reason: str
    key: str
    rank: tuple = ()


LOGNAME = re.compile(r"(\d{4}-\d\d-\d\d)T(\d\d)(\d\d)Z-([a-z-]+)\.md$")


def log_time(m: re.Match) -> dt.datetime:
    return dt.datetime.strptime(f"{m.group(1)}T{m.group(2)}:{m.group(3)}", "%Y-%m-%dT%H:%M").replace(tzinfo=UTC)


def latest_run_of(snap: Snapshot, model: str) -> dt.datetime | None:
    best = None
    for name in snap.logs:
        m = LOGNAME.match(name)
        if m and model_of(m.group(4)) == model:
            t = log_time(m)
            best = t if best is None or t > best else best
    return best


def pending_rulings(blocked: str, now: dt.datetime) -> list:
    """Entries in *Ruled* not yet carried out, or whose carrier's lease has run out."""
    if "## Ruled" not in blocked:
        return []
    body = blocked.split("## Ruled", 1)[1].split("\n## ", 1)[0]
    entries, cur = [], None
    for line in body.splitlines():
        if line.startswith("- "):
            if cur is not None:
                entries.append(cur)
            cur = line
        elif cur is not None and line[:1] in (" ", "\t"):
            cur += "\n" + line
    if cur is not None:
        entries.append(cur)
    pending = []
    for e in entries:
        m = re.search(r"carrying:\s*[a-z-]+,?\s*lease\s*(\S+)", e)
        if m:
            lease = parse_stamp(m.group(1))
            if lease is not None and lease > now:
                continue
        pending.append(e)
    return pending


def approvers_named(t: Task) -> set:
    m = re.search(r"approved by ([a-z, ]+?)(?:;| ·|$)", t.line)
    return {x.strip() for x in m.group(1).split(",") if x.strip() and x.strip() != "—"} if m else set()


def candidates(cfg: dict, snap: Snapshot, rs: list, now: dt.datetime) -> dict:
    tasks = parse_queue(snap.queue)
    by_id = {t.id: t for t in tasks}
    branch = milestone_branch(snap.queue)
    held: dict = {}
    for t in tasks:
        if t.state in ("r", "f", "a") or (t.by and t.state not in ("x", "-", "w")):
            if t.area:
                held.setdefault(t.area, t.id)
    out: dict = {r.name: [] for r in rs}
    cache: dict = {}

    def authors(t: Task):
        if t.id not in cache:
            cache[t.id] = task_authors(cfg, t, branch)
        return cache[t.id]

    for t in tasks:
        if t.state not in (" ", "r", "f", "a", "~") or t.live_claim(now):
            continue
        if any(by_id.get(a) is None or by_id[a].state != "x" for a in t.after):
            continue
        if held.get(t.area, t.id) != t.id:
            continue
        for r in rs:
            work, reason, key = None, "", f"{r.name}:{t.id}"
            if t.state in (" ", "~"):
                if t.kind == "build":
                    if r.model == "sol" and t.prefer != "sol":
                        continue
                    work = "build"
                elif t.kind == "amend":
                    if r.model != "claude":
                        continue
                    work = "amend"
                elif t.kind in ("oracle", "consolidate", "close", "process"):
                    work = t.kind
                else:
                    continue
                reason = f"{t.kind} task open"
            elif t.state == "r":
                if t.is_milestone_review:
                    if t.reviewer != r.model:
                        continue
                    work, reason = "review", f"named reviewer of {t.id}"
                    key = f"{r.name}:review:{t.id.split('.')[0]}"
                else:
                    ids = authors(t)
                    if t.kind == "amend" and r.model == "claude":
                        continue  # amendments are reviewed by another model
                    if ids is not None and wrote(ids, r):
                        continue
                    if ids is not None and "unknown" in ids and t.prefer == r.model:
                        continue  # an unattributed commit: assume the preferred model wrote it
                    if ids is None and r.model in {m.lower() for m in re.findall(r"Not by (\w+)", t.line)}:
                        continue
                    if r.model in approvers_named(t):
                        continue
                    work = "review"
                    reason = f"{t.id} awaits review; written by {sorted(ids) if ids else 'unknown'}"
                    key = f"{r.name}:review:{t.id}"
            elif t.state in ("f", "a"):
                if t.reviewed == r.name:
                    continue  # the run that reviewed it doesn't also answer or merge it
                ids = authors(t) or set()
                author_models = {model_of(i) for i in ids if i != "unknown"}
                if t.state == "a" and author_models == {"sol"}:
                    if r.model == "sol":
                        continue  # Codex blocks Sol's merges: another model merges Sol's tasks
                elif author_models:
                    if r.model not in author_models:
                        continue
                elif t.prefer and t.prefer != r.model:
                    continue
                work = "findings" if t.state == "f" else "merge"
                reason = f"findings on {t.id}" if t.state == "f" else f"{t.id} approved at {t.word('sha')}; merge it"
            if work is None or work not in RANKS[r.model]:
                continue
            interrupted = t.interrupted and not t.live_claim(now)
            if interrupted:
                reason += f"; {t.by}'s claim ran out (resume)"
            pref = 0 if t.prefer in (None, r.model) else 1
            out[r.name].append(Candidate(r, t, work, reason, key,
                                         (RANKS[r.model][work], pref, 0 if interrupted else 1, t.index)))

    # A milestone review whose named reviewer is absent or stopped: wake another model to apply
    # RUN.md's reassignment step (the run applies the eligibility rule, or adds the blocker).
    for t in tasks:
        if not (t.is_milestone_review and t.state == "r" and t.reviewer) or t.live_claim(now):
            continue
        last = latest_run_of(snap, t.reviewer)
        stopped = snap.has(f"STOP-{t.reviewer}")
        absent = last is None or now - last > dt.timedelta(hours=cfg["reviewer_absent_hours"])
        if not (stopped or absent):
            continue
        why = "is stopped" if stopped else f"has logged no run in {cfg['reviewer_absent_hours']}h"
        for r in rs:
            if r.model != t.reviewer:
                out[r.name].append(Candidate(r, t, "reassign", f"{t.reviewer}, named for {t.id}, {why}: apply "
                                             "RUN.md's reassignment", f"{r.name}:reassign:{t.id}",
                                             (RANKS[r.model]["reassign"], 0, 1, t.index)))
    for name in out:
        out[name].sort(key=lambda c: c.rank)
    return out


def transition_due(cfg: dict, snap: Snapshot) -> str | None:
    """M merged into main, HOLD gone, and the queue still on M with none of M's tasks live:
    the next milestone needs planning (RUN.md, *Milestones*). Returns M, or None."""
    m = current_milestone(snap.queue)
    branch = milestone_branch(snap.queue)
    if not m or not branch or snap.has("HOLD"):
        return None
    if any(t.state in (" ", "r", "f", "a", "w", "~") for t in parse_queue(snap.queue) if t.id.startswith(m + ".")):
        return None
    try:
        git(cfg["dispatcher_clone"], "merge-base", "--is-ancestor", f"origin/{branch}", "origin/main")
    except subprocess.CalledProcessError:
        return None
    return m


# ================================================================ backoff (replaces "same commit" suppression)

def runner_state(cfg: dict, name: str) -> dict:
    return read_json(sp(cfg, "runners", f"{name}.json"), {"tasks": {}})


def in_backoff(cfg: dict, name: str, c: Candidate, now: dt.datetime) -> bool:
    entry = runner_state(cfg, name)["tasks"].get(c.task.id)
    if not entry or entry.get("line") != c.task.line:
        return False  # never woken for it, or its queue line has moved since: no backoff
    return now < dt.datetime.fromisoformat(entry["next"])


def note_wake(cfg: dict, name: str, c: Candidate, now: dt.datetime, launched: bool) -> None:
    st = runner_state(cfg, name)
    entry = st["tasks"].get(c.task.id, {})
    n = entry.get("n", 0) + 1 if entry.get("line") == c.task.line else 1
    steps = cfg["backoff_minutes"]
    wait = steps[min(n - 1, len(steps) - 1)] if launched else cfg["launch_retry_minutes"]
    st["tasks"][c.task.id] = {"line": c.task.line, "n": n, "launched": launched,
                              "next": (now + dt.timedelta(minutes=wait)).isoformat()}
    write_json(sp(cfg, "runners", f"{name}.json"), st)


# ================================================================ locks

def pid_alive(pid: int) -> bool:
    if not pid:
        return False
    if IS_WINDOWS:
        out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, text=True).stdout
        return re.search(rf"\b{pid}\b", out) is not None
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    try:  # a zombie counts as gone
        with open(f"/proc/{pid}/stat") as f:
            return f.read().rsplit(")", 1)[-1].split()[0] != "Z"
    except OSError:
        return True


def kill_tree(pid: int) -> None:
    if not pid:
        return
    if IS_WINDOWS:
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True)
        return
    try:
        os.killpg(os.getpgid(pid), signal.SIGKILL)
    except OSError:
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass


def lock_path(cfg: dict, runner: str) -> Path:
    return sp(cfg, "locks", f"{runner}.lock")


def try_create_lock(path: Path, data: dict) -> bool:
    """Atomic: exactly one creator wins."""
    try:
        fd = os.open(str(path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        return False
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f)
    return True


def release_lock(path: Path, token: str) -> None:
    """Ownership-aware: only the holder of `token` removes the lock."""
    data = read_json(path, None)
    if data and data.get("token") == token:
        path.unlink(missing_ok=True)


def update_lock(path: Path, token: str, **fields) -> bool:
    data = read_json(path, None)
    if not data or data.get("token") != token:
        return False
    data.update(fields)
    write_json(path, data)
    return True


def runner_busy(cfg: dict, runner: str) -> bool:
    """A run of this runner is starting or going. Clears a lock whose run is gone; an overdue
    run's whole process tree is stopped first and confirmed gone, never just forgotten."""
    path = lock_path(cfg, runner)
    data = read_json(path, None)
    if data is None:
        return path.exists()  # mid-write: busy
    age = (now_utc() - dt.datetime.fromisoformat(data["created"])).total_seconds()
    pids = [int(p) for p in (data.get("pid"), data.get("child")) if p]
    if not pids:
        if age < cfg["launch_grace_seconds"]:
            return True  # just launched; the run hasn't recorded itself yet
        path.unlink(missing_ok=True)  # the launch never started a run
        return False
    alive = [p for p in pids if pid_alive(p)]
    if not alive:
        path.unlink(missing_ok=True)
        return False
    if age > run_timeout_seconds(cfg) + 300:
        for p in alive:
            kill_tree(p)
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline and any(pid_alive(p) for p in alive):
            time.sleep(0.2)
        if any(pid_alive(p) for p in alive):
            return True  # still alive: keep the lock
        path.unlink(missing_ok=True)
        return False
    return True


# ================================================================ planning a tick

def plan(cfg: dict, snap: Snapshot, now: dt.datetime) -> tuple:
    notes: list = []
    if snap.has("STOP"):
        return [], ["STOP exists on ops: nobody is woken"]
    if snap.has("HOLD"):
        return [], ["HOLD exists on ops: nobody is woken"]
    free = []
    for r in runners(cfg):
        if r.model in cfg["paused"] or r.name in cfg["paused"]:
            notes.append(f"{r.name}: paused in dispatcher.json")
        elif snap.has(f"STOP-{r.model}") or snap.has(f"STOP-{r.name}"):
            notes.append(f"{r.name}: STOP file on ops")
        elif runner_busy(cfg, r.name):
            notes.append(f"{r.name}: running")
        else:
            free.append(r)
    wakes: list = []
    taken_tasks: set = set()
    taken_areas: set = set()

    if pending_rulings(snap.blocked, now):
        for r in sorted(free, key=lambda r: (r.model != "claude", r.name)):
            c = Candidate(r, Task(" ", "RULING", "ruling", line="ruling"), "ruling",
                          "a ruling in BLOCKED.md awaits carrying out", f"{r.name}:ruling")
            if not in_backoff(cfg, r.name, c, now):
                wakes.append(c)
                taken_tasks.add("RULING")
                break

    due = transition_due(cfg, snap)
    if due and "RULING" not in taken_tasks:
        for r in free:
            if r.model != "claude":
                continue
            t = Task(" ", f"PLAN-after-{due}", "plan", line=f"plan after {due}")
            c = Candidate(r, t, "plan", f"{due} is merged into main and HOLD is gone: plan the next milestone",
                          f"{r.name}:plan:{due}")
            if not in_backoff(cfg, r.name, c, now):
                wakes.append(c)
                taken_tasks.add(t.id)
                break

    cands = candidates(cfg, snap, free, now)
    # Two passes: real work first; a reassignment only for a review whose named reviewer isn't
    # being woken here this tick (reassigning would void that reviewer's fresh claim).
    for reassign_pass in (False, True):
        for r in sorted(free, key=lambda r: (len(cands[r.name]), r.name)):
            if any(w.runner.name == r.name for w in wakes):
                continue
            choice = None
            for c in cands[r.name]:
                if (c.work == "reassign") != reassign_pass or c.task.id in taken_tasks:
                    continue
                if c.work != "reassign" and c.task.area and c.task.area in taken_areas:
                    continue
                if in_backoff(cfg, r.name, c, now):
                    notes.append(f"{r.name}: {c.task.id} in backoff; trying its next candidate")
                    continue
                choice = c
                break
            if choice is None:
                if reassign_pass:
                    notes.append(f"{r.name}: nothing eligible" if not cands[r.name] else f"{r.name}: nothing available now")
                continue
            wakes.append(choice)
            taken_tasks.add(choice.task.id)
            if choice.work != "reassign" and choice.task.area:
                taken_areas.add(choice.task.area)
    return wakes, notes


# ================================================================ prompts

def standing_prompt(snap: Snapshot, r: Runner) -> str:
    path = r.conf.get("prompt_file") or f"prompts/{r.model}.md"
    text = snap.read(path) or ""
    return "\n".join(l[2:] if l.startswith("> ") else "" for l in text.splitlines() if l.startswith(">")).strip()


def wake_text(c: Candidate) -> str:
    who = (f"Your runner name is `{c.runner.name}`: add the trailer `Runner: {c.runner.name}` to every commit "
           f"and `runner: {c.runner.name}` to your run log.\n")
    if c.work == "ruling":
        return who + ("The dispatcher woke you because BLOCKED.md's Ruled section has a ruling not yet carried out "
                      "(or whose carrier's lease ran out). Follow RUN.md from step 0; step 2a carries it out.")
    if c.work == "plan":
        return who + (f"The dispatcher woke you because {c.task.id.split('-')[-1]} is merged into main and HOLD is "
                      "gone. Follow RUN.md from step 0; under *Milestones*, the next milestone's first task is yours: "
                      "break it into tasks in QUEUE.md from PLAN.md and the specification.")
    if c.work == "reassign":
        return who + (f"The dispatcher woke you because {c.reason}. Follow RUN.md from step 0; under *The review "
                      "cycle*, apply the reassignment rule exactly, or add its blocker.")
    head = c.task.line.split(" · **", 1)[0]
    return who + (f"The dispatcher woke you for {c.task.id} ({c.work}): {c.reason}.\n"
                  f"Its queue line as the dispatcher read it: {head}\n"
                  "Follow RUN.md from step 0 as always: switches, rulings, then claim. If this task is no longer "
                  "open to you when you look, take whatever RUN.md gives you instead, or end the run.")


# ================================================================ launching (the dispatcher side)

def sessions(cfg: dict, runner: str) -> dict:
    return read_json(sp(cfg, "sessions", f"{runner}.json"), {})


def launch(cfg: dict, snap: Snapshot, c: Candidate, dry_run: bool) -> None:
    conv = sessions(cfg, c.runner.name).get(c.key)
    title = f"{c.runner.name}: {c.task.id} ({c.work}{', continued' if conv else ''})"
    if dry_run:
        log(cfg, f"DRY RUN would wake {title}: {c.reason}; conversation {conv or 'new'}")
        return
    token = uuid.uuid4().hex
    lock = lock_path(cfg, c.runner.name)
    if not try_create_lock(lock, {"token": token, "created": now_utc().isoformat(), "task": c.task.id}):
        log(cfg, f"{c.runner.name}: its lock is already taken; not waking")
        return
    prompt = ("New work, in this same conversation. Fetch origin first: the repositories have moved on since your "
              "last turn, and what you remember may be stale.\n\n" + wake_text(c)) if conv \
        else standing_prompt(snap, c.runner) + "\n\n" + wake_text(c)
    write_json(sp(cfg, "jobs", f"{c.runner.name}-{token}.json"),
               {"runner": c.runner.name, "model": c.runner.model, "task": c.task.id, "work": c.work, "key": c.key,
                "conversation": conv, "prompt": prompt, "title": title, "ops": snap.sha, "token": token})
    cmd = [sys.executable, str(Path(__file__).resolve()), "run", c.runner.name, token]
    try:
        if cfg["terminal"] == "wt":
            subprocess.Popen(["wt", "-w", "atra", "new-tab", "--title", title, "--", *cmd])
        elif cfg["terminal"] == "console":
            subprocess.Popen(cmd, creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0))
        elif cfg["terminal"] == "spawn":
            subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=not IS_WINDOWS,
                             env={**os.environ})
        else:
            subprocess.run(cmd)
    except OSError as e:
        release_lock(lock, token)
        note_wake(cfg, c.runner.name, c, now_utc(), launched=False)
        log(cfg, f"launch FAILED for {title}: {e}; retry in {cfg['launch_retry_minutes']} min")
        return
    note_wake(cfg, c.runner.name, c, now_utc(), launched=True)
    log(cfg, f"wake {title}: {c.reason}; conversation {conv or 'new'}")


# ================================================================ the run (inside its tab)

def build_command(r: Runner, job: dict, cfg: dict, new_session: str) -> list:
    m, prompt, conv = r.conf, job["prompt"], job["conversation"]
    if r.model == "sol":
        cmd = [m.get("command", "codex"), "exec", "--json", "-C", m["workdir"], "--sandbox", "workspace-write",
               "-c", 'approval_policy="never"', "-c", "sandbox_workspace_write.network_access=true"]
        if m.get("model"):
            cmd += ["-m", m["model"]]
        if m.get("effort"):
            cmd += ["-c", f'model_reasoning_effort="{m["effort"]}"']
        for d in m.get("add_dirs", []):
            cmd += ["--add-dir", d]
        return cmd + (["resume", conv, prompt] if conv else [prompt])
    if r.model == "claude":
        cmd = [m.get("command", "claude"), "-p", prompt, "--output-format", "stream-json", "--verbose"]
        if m.get("model"):
            cmd += ["--model", m["model"]]
        if m.get("permission_mode"):
            cmd += ["--permission-mode", m["permission_mode"]]
        for d in m.get("add_dirs", []):
            cmd += ["--add-dir", d]
        return cmd + (["--resume", conv] if conv else ["--session-id", new_session])
    if r.model == "gemini":
        cmd = [m.get("command", "agy"), "-p", prompt, "--print-timeout", f"{max(1, int(run_timeout_seconds(cfg) // 60))}m"]
        for d in m.get("add_dirs", []):
            cmd += ["--add-dir", d]
        return cmd + m.get("extra_args", []) + (["--conversation", conv] if conv else [])
    raise ValueError(r.model)


def render(model: str, line: str) -> str | None:
    """One readable line (or block) for the tab from one JSON event; None for noise."""
    try:
        ev = json.loads(line)
    except json.JSONDecodeError:
        return line.rstrip("\n")
    if not isinstance(ev, dict):
        return line.rstrip("\n")
    if model == "sol":
        kind, item = ev.get("type", ""), ev.get("item") or {}
        it = item.get("type")
        if kind == "thread.started":
            return f"[conversation {ev.get('thread_id')}]"
        if it == "agent_message" and kind == "item.completed":
            return "\n" + item.get("text", "") + "\n"
        if it == "reasoning" and kind == "item.completed":
            return "· " + (item.get("text") or "")[:300]
        if it == "command_execution":
            if kind == "item.started":
                return "$ " + str(item.get("command", ""))[:400]
            if kind == "item.completed":
                out = (item.get("aggregated_output") or "").rstrip().splitlines()
                return f"  [exit {item.get('exit_code')}]" + ("\n" + "\n".join("  " + l for l in out[-20:]) if out else "")
        if it == "file_change" and kind == "item.completed":
            return "~ " + ", ".join(ch.get("path", "?") for ch in item.get("changes", []))
        if it and kind == "item.completed":
            return f"[{it}] " + json.dumps(item)[:300]
        if kind == "turn.completed":
            return f"[turn done: {json.dumps(ev.get('usage', {}))}]"
        if kind in ("turn.failed", "error"):
            return "!! " + json.dumps(ev)[:600]
        return None
    if model == "claude":
        kind = ev.get("type")
        if kind == "system" and ev.get("subtype") == "init":
            return f"[conversation {ev.get('session_id')}]"
        if kind in ("assistant", "user"):
            out = []
            for b in (ev.get("message") or {}).get("content") or []:
                if not isinstance(b, dict):
                    continue
                if b.get("type") == "text":
                    out.append("\n" + b.get("text", "") + "\n")
                elif b.get("type") == "tool_use":
                    out.append(f"$ {b.get('name')}: " + json.dumps(b.get("input", {}))[:400])
                elif b.get("type") == "tool_result":
                    c = b.get("content")
                    text = c if isinstance(c, str) else " ".join(x.get("text", "") for x in (c or []) if isinstance(x, dict))
                    out.append("\n".join("  " + l for l in text.rstrip().splitlines()[-20:]))
            return "\n".join(out) if out else None
        if kind == "result":
            return f"[done: {ev.get('subtype')}, {ev.get('num_turns')} turns]"
        return None
    return line.rstrip("\n")


def session_id_from(model: str, line: str) -> str | None:
    try:
        ev = json.loads(line)
    except json.JSONDecodeError:
        return None
    if not isinstance(ev, dict):
        return None
    if model == "sol" and ev.get("type") == "thread.started":
        return ev.get("thread_id")
    if model == "claude" and ev.get("type") == "system" and ev.get("subtype") == "init":
        return ev.get("session_id")
    return None


def agy_cache() -> dict:
    return read_json(Path.home() / ".gemini" / "antigravity-cli" / "cache" / "last_conversations.json", {})


def agy_conversation_for(cache: dict, workdir: str) -> str | None:
    want = os.path.normcase(os.path.abspath(workdir))
    for k, v in cache.items():
        if os.path.normcase(os.path.abspath(k)) == want:
            return v
    return None


def save_session(cfg: dict, runner: str, key: str, conv: str, drop: str | None = None) -> None:
    """Only one run per runner holds the lock, and only that run writes this runner's file."""
    s = sessions(cfg, runner)
    if drop and drop != key and s.get(drop) == conv:
        s.pop(drop)
    s[key] = conv
    write_json(sp(cfg, "sessions", f"{runner}.json"), s)


def actual_key(cfg: dict, job: dict, started: dt.datetime) -> str | None:
    """Which work the run actually did, from its run log on ops, so its conversation is filed
    under that work and that role (it may have claimed something other than its wake)."""
    try:
        fetch(cfg)
        snap = snapshot(cfg)
    except Exception:
        return None
    runner, model, best = job["runner"], job["model"], None
    for name in snap.logs:
        m = LOGNAME.match(name)
        if not m or model_of(m.group(4)) != model or log_time(m) < started - dt.timedelta(minutes=2):
            continue
        body = snap.read(f"log/{name}") or ""
        rm = re.search(r"runner:\s*([a-z-]+)", body)
        if rm and rm.group(1) != runner:
            continue
        tm = re.search(r"^task:\s*(\S+)", body, re.M)
        if tm and (best is None or log_time(m) >= best[0]):
            best = (log_time(m), tm.group(1).rstrip(",;"), body)
    if not best or best[1].lower() in ("idle", "—", "-"):
        return None
    tid, body = best[1], best[2]
    if tid == job["task"]:
        return job["key"]
    t = next((t for t in parse_queue(snap.queue) if t.id == tid), None)
    if t and t.is_milestone_review:
        return f"{runner}:review:{tid.split('.')[0]}"
    if re.search(r"^task:.*\breview\b", body, re.M | re.I):
        return f"{runner}:review:{tid}"
    return f"{runner}:{tid}"


def prune(cfg: dict) -> None:
    cutoff = time.time() - cfg["transcript_days"] * 86400
    for d in ("transcripts", "jobs"):
        for p in sp(cfg, d).glob("*"):
            if p.stat().st_mtime < cutoff:
                p.unlink(missing_ok=True)


def run(cfg: dict, runner_name: str, token: str) -> int:
    job = read_json(sp(cfg, "jobs", f"{runner_name}-{token}.json"), None)
    lock = lock_path(cfg, runner_name)
    if not job or not update_lock(lock, token, pid=os.getpid()):
        print(f"{runner_name}: this run's lock is gone or isn't ours; stopping.")
        return 1
    r = next(x for x in runners(cfg) if x.name == runner_name)
    started = now_utc()
    cmd = build_command(r, job, cfg, str(uuid.uuid4()))
    transcript = sp(cfg, "transcripts", f"{runner_name}-{started:%Y%m%dT%H%M%SZ}-{job['task']}.jsonl")
    print(f"== {job['title']}\n== {' '.join(shlex.quote(x) for x in cmd[:5])} …\n== transcript {transcript}\n", flush=True)
    found = job["conversation"]
    before = agy_cache() if r.model == "gemini" else {}
    deadline = time.monotonic() + run_timeout_seconds(cfg)
    code = None
    try:
        piped = r.model in ("sol", "claude")  # agy needs a real terminal: it hangs when piped
        proc = subprocess.Popen(cmd, cwd=r.conf["workdir"], stdout=subprocess.PIPE if piped else None,
                                stderr=subprocess.STDOUT if piped else None, text=True, encoding="utf-8",
                                errors="replace", bufsize=1, start_new_session=not IS_WINDOWS,
                                creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) if IS_WINDOWS else 0)
        update_lock(lock, token, child=proc.pid)
        reader = None
        if piped:
            def pump():
                nonlocal found
                with open(transcript, "a", encoding="utf-8") as tf:
                    for line in proc.stdout:
                        tf.write(line)
                        tf.flush()
                        sid = session_id_from(r.model, line)
                        if sid and sid != found:
                            found = sid
                            save_session(cfg, runner_name, job["key"], sid)  # recorded as soon as confirmed
                        shown = render(r.model, line)
                        if shown:
                            print(shown, flush=True)
            reader = threading.Thread(target=pump, daemon=True)
            reader.start()
        while code is None:  # the deadline holds whatever the output does
            try:
                code = proc.wait(timeout=1)
            except subprocess.TimeoutExpired:
                if time.monotonic() > deadline:
                    print(f"\n== stopping: {run_timeout_seconds(cfg) / 60:.1f} minutes are up", flush=True)
                    kill_tree(proc.pid)
                    try:
                        proc.wait(timeout=30)
                    except subprocess.TimeoutExpired:
                        pass
                    code = -9
        if reader:
            reader.join(timeout=5)
    except OSError as e:
        print(f"!! could not start {cmd[0]}: {e}", flush=True)
        code = 127
    finally:
        if r.model == "gemini":
            mine = agy_conversation_for(agy_cache(), r.conf["workdir"])
            if mine and mine != agy_conversation_for(before, r.conf["workdir"]):
                found = mine            # a conversation this run created
            elif job["conversation"]:
                found = job["conversation"]
            else:
                found = None            # ambiguous: record nothing rather than a guess
        if found:
            key = actual_key(cfg, job, started) or job["key"]
            save_session(cfg, runner_name, key, found, drop=None if job["conversation"] else job["key"])
        release_lock(lock, token)
    minutes = (now_utc() - started).total_seconds() / 60
    log(cfg, f"{runner_name} {job['task']} ended: exit {code}, {minutes:.0f} min, conversation {found or 'not recorded'}")
    print(f"\n== ended: exit {code}, {minutes:.0f} minutes. Transcript: {transcript}", flush=True)
    if cfg["terminal"] in ("wt", "console") and sys.stdin is not None and sys.stdin.isatty():
        try:
            input("Press Enter to close this tab.")
        except EOFError:
            pass
    return 0 if code == 0 else 1


# ================================================================ entry points

def tick(cfg: dict, dry_run: bool) -> None:
    lock, token = sp(cfg, "tick.lock"), uuid.uuid4().hex
    mine = {"token": token, "created": now_utc().isoformat(), "pid": os.getpid()}
    if not try_create_lock(lock, mine):
        held = read_json(lock, {})
        created = dt.datetime.fromisoformat(held.get("created", now_utc().isoformat()))
        if (now_utc() - created).total_seconds() < 600 and pid_alive(int(held.get("pid", 0))):
            log(cfg, "another tick is running; this one stops")
            return
        lock.unlink(missing_ok=True)  # a dead or stuck tick's lock
        if not try_create_lock(lock, mine):
            return
    try:
        prefix = "DRY RUN " if dry_run else ""
        try:
            fetch(cfg)
            snap = snapshot(cfg)
        except (OpsUnreadable, subprocess.CalledProcessError) as e:
            log(cfg, f"{prefix}cannot read ops ({e}): no wakes this tick")
            return
        wakes, notes = plan(cfg, snap, now_utc())
        for n in notes:
            log(cfg, prefix + n)
        for c in wakes:
            launch(cfg, snap, c, dry_run)
        if not wakes:
            log(cfg, f"{prefix}no wakes at ops {snap.sha[:7]}")
        prune(cfg)
    finally:
        release_lock(lock, token)


def explain(cfg: dict) -> None:
    fetch(cfg)
    snap = snapshot(cfg)
    now, rs = now_utc(), runners(cfg)
    if pending_rulings(snap.blocked, now):
        print("a ruling awaits carrying out")
    due = transition_due(cfg, snap)
    if due:
        print(f"{due} is merged: the next milestone needs planning (Claude)")
    cands = candidates(cfg, snap, rs, now)
    for r in rs:
        print(f"{r.name}:")
        for c in cands[r.name][:8]:
            print(f"  {c.task.id:12} {c.work:12} {c.reason}")
        if not cands[r.name]:
            print("  nothing eligible")


def main(argv: list) -> int:
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    cfg = load_config()
    if argv[0] == "tick":
        tick(cfg, dry_run="--dry-run" in argv)
    elif argv[0] == "explain":
        explain(cfg)
    elif argv[0] == "sessions":
        for r in runners(cfg):
            print(r.name, json.dumps(sessions(cfg, r.name), indent=2))
    elif argv[0] == "run":
        return run(cfg, argv[1], argv[2])
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
