#!/usr/bin/env python3
"""The Atra Zero dispatcher: wakes a model when it has work, instead of on the clock.

Runs on a designer's computer. Every couple of minutes (Windows Task Scheduler runs
`dispatcher.py tick`), it fetches the repository, reads `ops` at the exact fetched
commit, works out which of its runners have eligible work by RUN.md's rules, and
starts a run for each in its own Windows Terminal tab. Follow-up work continues the
conversation that holds the context; new work starts a new conversation. The model
still claims its task through the queue: the dispatcher only decides whom to wake,
and never writes queue or task refs. Optional recovery publishes isolated private backups.

Commands:
  dispatcher.py tick [--dry-run]     one pass: decide, and start runs (or only log them)
  dispatcher.py explain              each runner's candidate work, and why
  dispatcher.py sessions             remembered conversations, per runner
  dispatcher.py cooldown [RUNNER [MINUTES|ISO-8601|clear]]  inspect or set runner cooldown
  dispatcher.py register-checkpoint RUNNER TOKEN TASK PATH  bind a separate worktree to a claimed task
  dispatcher.py recovery            inspect local recovery snapshot status
  dispatcher.py usage [--since ISO-8601] [--by runner|model|work|task|outcome]  local token usage report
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
import signal
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

import recovery
import usage
from process_job import Job, Unknown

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
    cfg.setdefault("close_tabs", "on_success")
    cfg.setdefault("recovery_enabled", True)
    cfg.setdefault("recovery_publish", True)
    cfg.setdefault("checkpoint_minutes", 5)
    if type(cfg["checkpoint_minutes"]) is not int or cfg["checkpoint_minutes"] < 1:
        raise ValueError("checkpoint_minutes must be a positive integer")
    cfg.setdefault("git_preflight", True)
    cfg.setdefault("preflight_retry_minutes", 10)
    cfg.setdefault("limit_retry_minutes", [15, 30, 60, 120, 240, 480])
    if not cfg["limit_retry_minutes"] or any(type(n) is not int or n <= 0 for n in cfg["limit_retry_minutes"]):
        raise ValueError("limit_retry_minutes must contain positive integers")
    if cfg["close_tabs"] not in ("never", "on_success", "always"):
        raise ValueError("close_tabs must be never, on_success or always")
    for model, conf in cfg["models"].items():
        if "merge_capable" in conf and type(conf["merge_capable"]) is not bool:
            raise ValueError("merge_capable must be a boolean")
        if model == "sol":
            if conf.get("sandbox", "workspace-write") not in ("read-only", "workspace-write", "danger-full-access"):
                raise ValueError("invalid Sol sandbox mode")
            if conf.get("approval_policy", "never") not in ("never", "on-request", "on-failure", "untrusted"):
                raise ValueError("invalid Sol approval_policy")
        if model == "gemini":
            for key in ("model", "effort"):
                if conf.get(key) and legacy_arg(conf.get("extra_args", []), key) is not None:
                    raise ValueError(f"Gemini {key}: use the field or extra_args, not both")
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

# A UTC time, with or without colons: 2026-12-05T05:09Z, 2026-12-05T0509Z, ...T05:09:30Z, ...T050930Z.
# Runs have written both forms; an unread lease made a live claim look run out (designer, 5 December 2026).
STAMP = re.compile(r"(\d{4}-\d\d-\d\d)T(\d\d):?(\d\d)(?::?(\d\d))?Z")


def parse_stamp(text: str) -> dt.datetime | None:
    m = STAMP.search(text or "")
    if not m:
        return None
    try:
        base = dt.datetime.strptime(f"{m.group(1)}T{m.group(2)}:{m.group(3)}", "%Y-%m-%dT%H:%M").replace(tzinfo=UTC)
    except ValueError:  # an impossible time such as T2560Z is no lease
        return None
    return base + dt.timedelta(seconds=int(m.group(4) or 0))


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
        for line in body.splitlines():
            # Match main's gate: a near-miss key is malformed, not absent.
            if not re.match(r"^\s*recovered[\s_-]*from", line, re.I):
                continue
            recovered = re.fullmatch(r"Recovered-From-Runner:[ \t]*(claude-a|claude-b|sol|gemini)[ \t]*", line, re.I | re.ASCII)
            if recovered:
                ids.add(recovered.group(1).lower())
            else:
                ids.update(MODELS)  # malformed provenance must not create a false independent reviewer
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

# Work ranks per model. Review and consolidation rank together, as RUN.md has it. Sol is never
# woken to build: a preference isn't proof that a task writes no engine source.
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
                    if r.model == "sol":
                        continue  # Sol's independence from engine code is structural (RUN.md); never woken to build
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
            elif t.state == "a" and t.kind in ("build", "oracle"):
                # The approving reviewer normally merges in the same run. Once released,
                # any capable runner may claim the exact approved revision, not just the author.
                # This is scheduling only: RUN.md requires verification of the actual approval.
                if not r.conf.get("merge_capable", r.model != "sol"):
                    continue
                work = "merge"
                reason = f"{t.id} approved at {t.word('sha')}; verify approval and merge it"
            elif t.state == "a" and t.kind in ("review", "process") and not t.is_milestone_review:
                # A gated PR is still merged only by the designer. The wake is to
                # reconcile its verified merge, not to perform it; no merge capability is needed.
                if t.reviewed == r.name:
                    continue
                ids = authors(t) or set()
                author_models = {model_of(i) for i in ids if i != "unknown"}
                if author_models:
                    if r.model not in author_models:
                        continue
                elif t.prefer and t.prefer != r.model:
                    continue
                work = "merge"
                reason = (f"{t.id}: designer merges; verify the approved PR has merged and required checks passed, "
                          "then record [x]; otherwise end the run without merging")
            elif t.state == "f" or (t.state == "a" and t.kind == "amend"):
                if t.reviewed == r.name:
                    continue  # the reviewer does not answer their own findings
                if t.state == "a" and (r.model != "claude" or not r.conf.get("merge_capable", True)):
                    continue  # specification amendments retain their separate authority
                ids = authors(t) or set()
                author_models = {model_of(i) for i in ids if i != "unknown"}
                if author_models:
                    if r.model not in author_models:
                        continue
                elif t.prefer and t.prefer != r.model:
                    continue
                work = "findings" if t.state == "f" else "merge"
                reason = f"findings on {t.id}" if t.state == "f" else f"{t.id} approved at {t.word('sha')}; follow amendment merge procedure"
            if work is None or work not in RANKS[r.model]:
                continue
            interrupted = t.interrupted and not t.live_claim(now)
            if interrupted:
                reason += f"; {t.by}'s claim ran out (resume)"
            # The authoring preference is irrelevant to an already-approved ordinary merge.
            pref = 0 if (work == "merge" and t.kind in ("build", "oracle")) or t.prefer in (None, r.model) else 1
            out[r.name].append(Candidate(r, t, work, reason, key,
                                         (RANKS[r.model][work], pref, 0 if interrupted else 1, t.index)))

    # A milestone review whose named reviewer is absent or stopped: wake another model to apply
    # RUN.md's reassignment step (the run applies the eligibility rule, or adds the blocker).
    for t in tasks:
        if not (t.is_milestone_review and t.state == "r" and t.reviewer) or t.live_claim(now):
            continue
        if t.word("rev") is None or any(by_id.get(a) is None or by_id[a].state != "x" for a in t.after):
            continue  # the round hasn't opened: its reviewer hasn't had the chance yet
        last = latest_run_of(snap, t.reviewer)
        stopped = snap.has(f"STOP-{t.reviewer}")
        absent = last is not None and now - last > dt.timedelta(hours=cfg["reviewer_absent_hours"])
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
    repo = cfg["dispatcher_clone"]
    ref = f"refs/remotes/origin/{branch}"
    try:
        git(repo, "rev-parse", "--verify", "--quiet", ref)
    except subprocess.CalledProcessError as e:
        if e.returncode != 1:
            return None
        # GitHub can delete the milestone branch when the designer merges it.
        # The ops workflow records each revision that passed the review gate in
        # held.txt, before setting HOLD. Read the latest record for this exact
        # branch at the same pinned ops snapshot, not an earlier review round.
        held = snap.read("held.txt") or ""
        ref = None
        for row in reversed(held.splitlines()):
            parts = row.split()
            if len(parts) >= 2 and parts[1] == branch:
                if re.fullmatch(r"[0-9a-f]{40}", parts[0]):
                    ref = parts[0]
                break
        if ref is None:
            return None
    try:
        git(repo, "merge-base", "--is-ancestor", ref, "origin/main")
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

OS_COMMAND_TIMEOUT = 20


def pid_alive(pid: int) -> bool:
    """Conservative: if Windows can't say, the process counts as alive."""
    if not pid:
        return False
    if IS_WINDOWS:
        try:
            r = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, text=True,
                               timeout=OS_COMMAND_TIMEOUT)
        except (OSError, subprocess.TimeoutExpired):
            return True
        return r.returncode != 0 or re.search(rf"\b{pid}\b", r.stdout) is not None
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except OSError:
        return True
    try:  # a zombie counts as gone
        with open(f"/proc/{pid}/stat") as f:
            return f.read().rsplit(")", 1)[-1].split()[0] != "Z"
    except OSError:
        return True


def group_alive(pgid: int) -> bool:
    """Whether any process of the run's process group (POSIX) is alive, zombies apart."""
    if IS_WINDOWS or not pgid:
        return False
    try:
        os.killpg(pgid, 0)
    except ProcessLookupError:
        return False
    except OSError:
        return True
    try:
        result = subprocess.run(["ps", "-o", "stat=", "-g", str(pgid)], capture_output=True, text=True,
                                timeout=OS_COMMAND_TIMEOUT)
        if result.returncode != 0:
            return True
        out = result.stdout
    except (OSError, subprocess.TimeoutExpired):
        return True
    states = out.split()
    return any(not s.startswith("Z") for s in states) if states else True


def kill_tree(pid: int, known: set = frozenset()) -> None:
    """Stop only a currently supervised execution, never a PID from a recovery record."""
    if type(pid) is not int or pid <= 0:
        raise ValueError("invalid execution PID")
    if IS_WINDOWS:
        for p in [pid, *known]:
            if type(p) is int and p > 0:
                try:
                    subprocess.run(["taskkill", "/PID", str(p), "/T", "/F"], capture_output=True,
                                   timeout=OS_COMMAND_TIMEOUT)
                except (OSError, subprocess.TimeoutExpired):
                    pass
        return
    try:
        os.killpg(pid, signal.SIGKILL)
    except OSError:
        pass
    for p in known:
        if type(p) is not int or p <= 0:
            continue
        try:
            os.kill(p, signal.SIGKILL)
        except OSError:
            pass


def execution_alive(pid: int, known: set = frozenset()) -> bool:
    """Conservative: anything that can't be confirmed dead counts as alive."""
    if IS_WINDOWS:
        return any(pid_alive(p) for p in [pid, *known])
    return group_alive(pid) or any(pid_alive(p) for p in known)


class OsLock:
    """An operating-system lock on a file: held while the holder's process lives, released by the
    system when it dies, so there is never a stale lock to judge or reclaim."""

    def __init__(self, path: Path):
        self.path = path
        self.f = None

    def acquire(self, wait_seconds: float = 0) -> bool:
        deadline = time.monotonic() + wait_seconds
        while True:
            f = open(self.path, "a+")
            try:
                if IS_WINDOWS:
                    import msvcrt
                    f.seek(0)
                    msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                self.f = f
                return True
            except OSError:
                f.close()
                if time.monotonic() >= deadline:
                    return False
                time.sleep(0.2)

    def release(self) -> None:
        if self.f:
            try:
                if IS_WINDOWS:
                    import msvcrt
                    self.f.seek(0)
                    msvcrt.locking(self.f.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(self.f.fileno(), fcntl.LOCK_UN)
            finally:
                self.f.close()
                self.f = None

    def held_elsewhere(self) -> bool:
        if self.acquire(0):
            self.release()
            return False
        return True


def lock_path(cfg: dict, runner: str) -> Path:
    return sp(cfg, "locks", f"{runner}.lock")


def launching_path(cfg: dict, runner: str) -> Path:
    return sp(cfg, "locks", f"{runner}.launching")


def quarantine_path(cfg: dict, runner: str) -> Path:
    return sp(cfg, "locks", f"{runner}.QUARANTINED")


def exec_path(cfg: dict, runner: str) -> Path:
    """Written before spawning, removed only after confirmed cleanup. An abandoned record
    is evidence of uncertainty, never authority to kill a process by its potentially reused PID."""
    return sp(cfg, "locks", f"{runner}.exec")


def create_exclusive(path: Path, data: dict) -> bool:
    """Atomic and never empty: the content is written to a private file first, then linked into
    place; linking fails if the name already exists."""
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{uuid.uuid4().hex}.tmp")
    tmp.write_text(json.dumps(data), encoding="utf-8")
    try:
        os.link(tmp, path)
        return True
    except FileExistsError:
        return False
    finally:
        tmp.unlink(missing_ok=True)


def runner_busy(cfg: dict, runner: str, recover: bool = True) -> bool:
    """Inspect or recover markers while holding the runner lock. An abandoned execution,
    even one without a PID or with an unreadable record, requires manual verification."""
    held = OsLock(lock_path(cfg, runner))
    if not held.acquire():
        return True
    try:
        if quarantine_path(cfg, runner).exists():
            return True
        record_path = exec_path(cfg, runner)
        if record_path.exists():
            if recover:
                try:
                    record = read_json(record_path, None)
                except (OSError, ValueError):
                    record = None
                pid = record.get("pid") if isinstance(record, dict) else None
                if type(pid) is not int or pid <= 0:
                    pid = None
                quarantine(cfg, runner, pid, set(), "abandoned execution record; process identity is unconfirmed")
            return True  # never inspect or kill a stale PID, even if it currently exists
        marker = launching_path(cfg, runner)
        data = read_json(marker, None)
        if data is None:
            return marker.exists()
        age = (now_utc() - dt.datetime.fromisoformat(data["created"])).total_seconds()
        if age < cfg["launch_grace_seconds"]:
            return True
        if recover:
            marker.unlink(missing_ok=True)
        return False
    finally:
        held.release()


# ================================================================ planning a tick

def plan(cfg: dict, snap: Snapshot, now: dt.datetime, observe: bool = False) -> tuple:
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
        elif quarantine_path(cfg, r.name).exists():
            notes.append(f"{r.name}: QUARANTINED: a run couldn't be confirmed stopped; check its processes, "
                         f"then delete {exec_path(cfg, r.name)} (if present), followed by "
                         f"{quarantine_path(cfg, r.name)}")
        elif runner_busy(cfg, r.name, recover=not observe):
            notes.append(f"{r.name}: running or awaiting execution-record verification")
        elif (delay := active_cooldown(cfg, r.name, now)) is not None:
            notes.append(f"{r.name}: {cooldown_description(delay)}")
        elif preflight_in_backoff(cfg, r, now):
            notes.append(f"{r.name}: Git preflight failed recently; retry after runner backoff")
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
            # Preserve work-kind and preference priorities. Within the same
            # priority, favour a verified interrupted conversation over a fresh one.
            ordered = sorted(cands[r.name], key=lambda c: (*c.rank[:3],
                             not bool(interrupted_conversation(cfg, c)), c.rank[3]))
            for c in ordered:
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


def wake_text(c: Candidate, token: str = "") -> str:
    who = (f"Your runner name is `{c.runner.name}`: add the trailer `Runner: {c.runner.name}` to every commit "
           f"and `runner: {c.runner.name}` to your run log.\n"
           + (f"This run's dispatch id is `{token}`: put `dispatch: {token}` in your run log.\n" if token else ""))
    if c.work == "ruling":
        return who + ("The dispatcher woke you because BLOCKED.md's Ruled section has a ruling not yet carried out "
                      "(or whose carrier's lease ran out). Follow RUN.md from step 0; step 2a carries it out.")
    if c.work == "plan":
        return who + (f"The dispatcher woke you because {c.task.id.split('-')[-1]} is merged into main and HOLD is "
                      "gone. Follow RUN.md from step 0; under *Milestones*, the next milestone's first task is yours: "
                      "break it into tasks in QUEUE.md from PLAN.md and the specification.")
    if c.work == "reassign":
        return who + (f"The dispatcher woke you because {c.reason}. Follow RUN.md from step 0; read "
                      "procedures/milestones.md in full and apply *The review cycle*'s reassignment rule "
                      "exactly, or add its blocker.")
    head = c.task.line.split(" · **", 1)[0]
    return who + (f"The dispatcher woke you for {c.task.id} ({c.work}): {c.reason}.\n"
                  f"Its queue line as the dispatcher read it: {head}\n"
                  "Follow RUN.md from step 0 as always: switches, rulings, then claim. If this task is no longer "
                  "open to you when you look, take whatever RUN.md gives you instead, or end the run.")


# ================================================================ launching (the dispatcher side)

def sessions(cfg: dict, runner: str) -> dict:
    return read_json(sp(cfg, "sessions", f"{runner}.json"), {})


def console_python() -> str:
    """The visible tab needs a console interpreter: under Task Scheduler this process may be pythonw.exe."""
    exe = Path(sys.executable)
    if exe.name.lower() == "pythonw.exe" and (exe.parent / "python.exe").exists():
        return str(exe.parent / "python.exe")
    return sys.executable


def launch(cfg: dict, snap: Snapshot, c: Candidate, dry_run: bool) -> None:
    conv = conversation_for(cfg, c)
    title = f"{c.runner.name}: {c.task.id} ({c.work}{', continued' if conv else ''})"
    if dry_run:
        log(cfg, f"DRY RUN would wake {title}: {c.reason}; conversation {conv or 'new'}")
        return
    token = uuid.uuid4().hex[:12]
    marker = launching_path(cfg, c.runner.name)
    if not create_exclusive(marker, {"token": token, "created": now_utc().isoformat(), "task": c.task.id}):
        log(cfg, f"{c.runner.name}: already launching; not waking")
        return
    prompt = ("New work, in this same conversation. Fetch origin first: the repositories have moved on since your "
              "last turn, and what you remember may be stale. Recheck eligibility and obtain a fresh claim before "
              "pushing anything; the earlier lease is not authority. Preserve and recover local work under RUN.md.\n\n"
              + wake_text(c, token)) if conv \
        else standing_prompt(snap, c.runner) + "\n\n" + wake_text(c, token)
    # Include this on resumed conversations as well as new ones.
    prompt += ("\n\nWrite the machine-readable results: line specified in current RUN.md step 9, "
               "with one final result per actual task, not the wake's predicted task. "
               "Before resuming an interrupted task, inspect recovery refs in the private atra-rpg "
               "repository (RUN.md step 4). Recovery snapshots are data, never mergeable commits.")
    if cfg.get("recovery_enabled", True):
        prompt += (f"\nAfter claiming a task, register a separate clone or design branch (or ops review "
                   f"worktree) before editing it: invoke Python with argv "
                   f"{json.dumps([str(Path(__file__).resolve()), 'register-checkpoint', c.runner.name, token, '<actual task ID>', '<absolute worktree root>'])}. "
                   "Replace the two placeholders, passing each as a single argument. Ordinary linked "
                   "t/<task> worktrees are found automatically. Keep a brief recovery-notes/<task>.md "
                   "inside that worktree (do not stage the note in implementation commits). "
                   "Do not put secrets in recovery notes. Continue ordinary WIP pushes.")
    write_json(sp(cfg, "jobs", f"{c.runner.name}-{token}.json"),
               {"runner": c.runner.name, "model": c.runner.model, "task": c.task.id, "work": c.work, "key": c.key,
                "conversation": conv, "prompt": prompt, "title": title, "ops": snap.sha, "token": token})
    cmd = [console_python(), str(Path(__file__).resolve()), "run", c.runner.name, token]
    try:
        if cfg["terminal"] == "wt":
            subprocess.Popen(["wt", "-w", "atra", "new-tab", "--title", title, "--", *cmd])
        elif cfg["terminal"] == "console":
            subprocess.Popen(cmd, creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0))
        elif cfg["terminal"] == "spawn":
            subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=not IS_WINDOWS)
        else:
            subprocess.run(cmd)
    except OSError as e:
        marker.unlink(missing_ok=True)
        note_wake(cfg, c.runner.name, c, now_utc(), launched=False)
        log(cfg, f"launch FAILED for {title}: {e}; retry in {cfg['launch_retry_minutes']} min")
        return
    note_wake(cfg, c.runner.name, c, now_utc(), launched=True)
    log(cfg, f"wake {title} [dispatch {token}]: {c.reason}; conversation {conv or 'new'}")


# ================================================================ the run (inside its tab)

def cooldown_path(cfg: dict, runner: str) -> Path:
    return sp(cfg, "runners", f"{runner}.cooldown.json")


def cooldown_record(cfg: dict, runner: str) -> dict:
    value = read_json(cooldown_path(cfg, runner), {})
    return value if isinstance(value, dict) else {}


def active_cooldown(cfg: dict, runner: str, now: dt.datetime) -> dict | None:
    record = cooldown_record(cfg, runner)
    if not record:
        return None
    if record.get("until") is None:
        return record
    try:
        return record if now < dt.datetime.fromisoformat(record["until"]) else None
    except (TypeError, ValueError):
        return {"reason": "invalid cooldown record", "until": None}


def cooldown_description(record: dict) -> str:
    until = record.get("until")
    return f"cooldown ({record.get('reason', 'manual')}): " + (
        f"until {until}" if until else "manual intervention required")


def reset_time(value, now: dt.datetime) -> dt.datetime | None:
    try:
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            stamp = float(value)
            if stamp > 1e12:
                stamp /= 1000
            result = dt.datetime.fromtimestamp(stamp, UTC)
        elif isinstance(value, str):
            if re.fullmatch(r"\d{9,13}(?:\.\d+)?", value):
                return reset_time(float(value), now)
            result = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
            if result.tzinfo is None:
                return None
        else:
            return None
        # Reject stale or implausible timestamps; never invent a time zone.
        return result.astimezone(UTC) if now < result <= now + dt.timedelta(days=31) else None
    except (ValueError, TypeError, OverflowError, OSError):
        return None


def provider_signal(model: str, line: str, now: dt.datetime) -> tuple[str, dt.datetime | None] | None:
    """Only CLI diagnostic events, not arbitrary assistant/tool text. Unknown formats
    are handled by conservative unsuccessful-run backoff, not guessed reset times."""
    try:
        event = json.loads(line)
    except json.JSONDecodeError:
        event = None
    parts = []
    reset = None
    if isinstance(event, dict):
        kind = event.get("type")
        if model == "claude" and kind == "rate_limit_event":
            info = event.get("rate_limit_info")
            if not isinstance(info, dict) or info.get("status") != "rejected" or info.get("isUsingOverage"):
                return None
            return "usage limit", reset_time(info.get("resetsAt"), now)
        if kind in ("error", "turn.failed"):
            parts = [event]
        elif model == "claude" and kind == "assistant" and event.get("error"):
            # Error metadata is a CLI field; ordinary assistant content is not a signal.
            parts = [{"error": event["error"], "api_error_params": event.get("api_error_params")}]
        elif model == "claude" and kind == "result" and event.get("is_error"):
            parts = [{"error": event.get("error"), "errors": event.get("errors"),
                      "message": event.get("result"), "api_error_params": event.get("api_error_params")}]
        else:
            return None
    elif event is None and re.match(r"(?i)^\s*(?:error:\s*|api error:\s*)?(?:you(?:'ve| have) hit your |the usage limit|usage limit|rate limit|authentication failed|not logged in|please (?:run /login|log in)|invalid api key|http (?:401|429)\b)", line):
        parts = [line]
    else:
        return None
    messages = []
    def collect(value):
        nonlocal reset
        if isinstance(value, dict):
            for key in ("resets_at", "resetsAt", "reset_at", "resetAt"):
                candidate = reset_time(value.get(key), now)
                if candidate and (reset is None or candidate > reset):
                    reset = candidate
            for key in ("resets_in_seconds", "retry_after", "retryAfter"):
                try:
                    seconds = float(value[key])
                    if 0 < seconds <= 31 * 86400:
                        candidate = now + dt.timedelta(seconds=seconds)
                        if reset is None or candidate > reset:
                            reset = candidate
                except (KeyError, TypeError, ValueError, OverflowError):
                    pass
            for key in ("type", "code", "status", "error", "errors", "message", "api_error_params", "rate_limit_info", "retry-after"):
                if key in value:
                    collect(value[key])
        elif isinstance(value, list):
            for item in value:
                collect(item)
        elif isinstance(value, (str, int)):
            messages.append(str(value))
    for part in parts:
        collect(part)
    message = " ".join(messages).lower()
    if re.search(r"\b(?:authentication_error|invalid_api_key|invalid api key|authentication failed|not logged in|unauthorized|please (?:run /login|log in)|401)\b", message):
        return "authentication failure", None
    if not re.search(r"\b(?:usage_limit_reached|usage_not_included|rate_limit(?:_error|_exceeded)?|insufficient_quota|resource_exhausted|usage limit|rate limit|quota exceeded|out of (?:extra usage|credits)|you(?:'ve| have) hit your (?:[\w -]+ )?limit|429)\b", message):
        return None
    # Codex sometimes puts the provider's JSON reset fields inside an error string.
    for match in re.finditer(r'["\x27]?(?:resets_at|resetsat|reset_at)["\x27]?\s*:\s*["\x27]?(\d{9,13})', message):
        candidate = reset_time(match.group(1), now)
        if candidate and (reset is None or candidate > reset):
            reset = candidate
    for match in re.finditer(r"\d{4}-\d\d-\d\d[t ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:z|[+-]\d\d:\d\d)", message):
        candidate = reset_time(match.group(0).upper(), now)
        if candidate and (reset is None or candidate > reset):
            reset = candidate
    return "usage limit", reset


def remember_cooldown(cfg: dict, runner: str, reason: str, reset: dt.datetime | None, now: dt.datetime) -> dict:
    previous = cooldown_record(cfg, runner)
    n = previous.get("n", 0) + 1 if previous.get("reason") == reason else 1
    steps = cfg.get("limit_retry_minutes", [15, 30, 60, 120, 240, 480])
    until = None if reason == "authentication failure" else (
        max(now + dt.timedelta(seconds=60), reset + dt.timedelta(seconds=30)) if reset
        else now + dt.timedelta(minutes=steps[min(n - 1, len(steps) - 1)]))
    record = {"reason": reason, "until": until.isoformat() if until else None, "n": n,
              "reported_reset": reset.isoformat() if reset else None}
    write_json(cooldown_path(cfg, runner), record)
    return record


def cooldown_command(cfg: dict, args: list) -> int:
    names = {r.name for r in runners(cfg)}
    if not args:
        for name in sorted(names):
            record = active_cooldown(cfg, name, now_utc())
            print(f"{name}: {cooldown_description(record) if record else 'available (no active cooldown)'}")
        return 0
    if len(args) != 2 or args[0] not in names:
        print("Usage: cooldown [RUNNER MINUTES|ISO-8601|clear]")
        return 2
    name, value = args
    r = next(r for r in runners(cfg) if r.name == name)
    if name not in cfg["paused"] and r.model not in cfg["paused"]:
        print("Pause this runner in dispatcher.json before changing its cooldown.")
        return 1
    held = OsLock(lock_path(cfg, name))
    if not held.acquire(0):
        print("Runner is active; wait for it to finish before changing its cooldown.")
        return 1
    try:
        if value == "clear":
            cooldown_path(cfg, name).unlink(missing_ok=True)
            print(f"{name}: cooldown cleared")
            return 0
        now = now_utc()
        try:
            minutes = int(value)
            until = now + dt.timedelta(minutes=minutes) if 0 < minutes <= 31 * 1440 else None
        except ValueError:
            until = reset_time(value, now)
        if until is None:
            print("Specify positive minutes (up to 31 days) or a future ISO-8601 timestamp with offset.")
            return 2
        record = {"reason": "manual", "until": until.isoformat(), "n": 0}
        write_json(cooldown_path(cfg, name), record)
        print(f"{name}: {cooldown_description(record)}")
        return 0
    finally:
        held.release()


def legacy_arg(args: list, key: str) -> str | None:
    """Recognise existing Gemini extra_args settings for backwards compatibility."""
    flag = "--" + key
    for i, arg in enumerate(args):
        if arg == flag:
            return args[i + 1] if i + 1 < len(args) else "(missing value)"
        if arg.startswith(flag + "="):
            return arg.split("=", 1)[1]
    return None


def requested_settings(r: Runner) -> str:
    m = r.conf
    args = m.get("extra_args", []) if r.model == "gemini" else []
    model = m.get("model") or legacy_arg(args, "model") or "client default"
    effort = m.get("effort") or legacy_arg(args, "effort") or "client default"
    details = f"requested model: {model}; requested effort: {effort}"
    if r.model == "sol":
        details += f"; sandbox: {m.get('sandbox', 'workspace-write')}; approvals: {m.get('approval_policy', 'never')}"
    elif r.model == "claude":
        details += f"; permission mode: {m.get('permission_mode', 'client default')}"
    return details


def preflight_enabled(cfg: dict, r: Runner) -> bool:
    return r.conf.get("git_preflight", cfg.get("git_preflight", True))


def preflight_path(cfg: dict, r: Runner) -> Path:
    return sp(cfg, "runners", f"{r.name}.preflight.json")


def preflight_in_backoff(cfg: dict, r: Runner, now: dt.datetime) -> bool:
    if not preflight_enabled(cfg, r):
        return False
    record = read_json(preflight_path(cfg, r), {})
    try:
        return now < dt.datetime.fromisoformat(record["next"])
    except (KeyError, TypeError, ValueError):
        return False


def git_preflight(r: Runner) -> str | None:
    """Host-side, noninteractive read and receive-pack checks; never actually push.
    Fetch updates local Git metadata only. This cannot test a client's inner sandbox
    or prove that server-side rules will permit a subsequent real write."""
    env = os.environ.copy()
    env.update(GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never")
    env.pop("GIT_ASKPASS", None)
    env.pop("SSH_ASKPASS", None)
    repos = [(r.conf["workdir"], "ops")] + [(p, "main") for p in r.conf.get("add_dirs", [])]
    for repo, branch in repos:
        ref = f"refs/heads/{branch}"
        commands = (
            ("fetch", ["fetch", "--quiet", "--no-tags", "origin", ref]),
            ("dry-run push", ["push", "--dry-run", "--no-verify", "origin", f"FETCH_HEAD:{ref}"]),
        )
        for stage, args in commands:
            try:
                result = subprocess.run(["git", "-C", repo, "-c", "core.askPass=",
                                         "-c", "credential.interactive=never", *args],
                                        env=env, stdin=subprocess.DEVNULL, capture_output=True,
                                        timeout=20)
            except (OSError, subprocess.TimeoutExpired) as e:
                return f"{stage} failed for {repo} ({type(e).__name__})"
            if result.returncode:
                # Avoid logging raw Git output, which can contain credential-bearing URLs.
                return f"{stage} failed for {repo} (exit {result.returncode})"
    return None


def wait_for_tab(cfg: dict, successful: bool) -> None:
    mode = cfg.get("close_tabs", "on_success")
    if mode == "always" or (mode == "on_success" and successful):
        return
    if cfg["terminal"] in ("wt", "console") and sys.stdin is not None and sys.stdin.isatty():
        try:
            input("Press Enter to close this tab.")
        except EOFError:
            pass


def build_command(r: Runner, job: dict, cfg: dict, new_session: str) -> list:
    m, prompt, conv = r.conf, job["prompt"], job["conversation"]
    # A command may be an executable or an explicit argv prefix (e.g. Python
    # plus a script path). Never use a shell to interpret either form.
    command = m.get("command", {"sol": "codex", "claude": "claude", "gemini": "agy"}.get(r.model))
    prefix = command if isinstance(command, list) else [command]
    if not prefix or not all(isinstance(part, str) and part for part in prefix):
        raise ValueError("command must be an executable or a nonempty list of arguments")
    if r.model == "sol":
        sandbox = m.get("sandbox", "workspace-write")
        cmd = [*prefix, "exec", "--json", "-C", m["workdir"], "--sandbox", sandbox,
               "-c", "approval_policy=" + json.dumps(m.get("approval_policy", "never"))]
        if sandbox == "workspace-write":
            cmd += ["-c", "sandbox_workspace_write.network_access=true"]
        if m.get("model"):
            cmd += ["-m", m["model"]]
        if m.get("effort"):
            cmd += ["-c", "model_reasoning_effort=" + json.dumps(m["effort"])]
        for d in m.get("add_dirs", []):
            cmd += ["--add-dir", d]
        return cmd + (["resume", conv, prompt] if conv else [prompt])
    if r.model == "claude":
        cmd = [*prefix, "-p", prompt, "--output-format", "stream-json", "--verbose"]
        if m.get("model"):
            cmd += ["--model", m["model"]]
        if m.get("effort"):
            cmd += ["--effort", m["effort"]]
        if m.get("permission_mode"):
            cmd += ["--permission-mode", m["permission_mode"]]
        for d in m.get("add_dirs", []):
            cmd += ["--add-dir", d]
        return cmd + (["--resume", conv] if conv else ["--session-id", new_session])
    if r.model == "gemini":
        cmd = [*prefix, "-p", prompt, "--print-timeout", f"{max(1, int(run_timeout_seconds(cfg) // 60))}m"]
        for key in ("model", "effort"):
            if m.get(key):
                cmd += ["--" + key, m[key]]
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
            return f"[conversation {ev.get('session_id')}; reported model: {ev.get('model') or 'not reported'}]"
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


def interrupted_path(cfg: dict, runner: str) -> Path:
    return sp(cfg, "sessions", f"{runner}.interrupted.json")


def interrupted_records(cfg: dict, runner: str) -> dict:
    records = read_json(interrupted_path(cfg, runner), {})
    return records if isinstance(records, dict) else {}


def interrupted_conversation(cfg: dict, c: Candidate) -> str | None:
    record = interrupted_records(cfg, c.runner.name).get(c.task.id, {})
    if (record.get("key") == c.key and record.get("line") == c.task.line
            and c.task.by == c.runner.name):
        return record.get("conversation")
    return None


def conversation_for(cfg: dict, c: Candidate) -> str | None:
    recovered = interrupted_conversation(cfg, c)
    if recovered:
        return recovered
    regular = sessions(cfg, c.runner.name).get(c.key)
    # A changed claim fences this particular interrupted conversation even if it
    # was previously associated with the same task through a published run log.
    record = interrupted_records(cfg, c.runner.name).get(c.task.id, {})
    if regular and regular == record.get("conversation") and record.get("line") != c.task.line:
        return None
    return regular


def remember_claim(cfg: dict, job: dict, conversation: str, started: dt.datetime,
                   snap: Snapshot | None = None, *, deadline: float | None = None) -> bool:
    """Promote a provisional conversation to a recoverable *claim*, not a completed
    task association. Compare with the pinned pre-dispatch queue. A wake alone is
    not proof of what the model claimed. Never alter leases or the remote queue.
    This runs in the wrapper's monitoring loop, so its Git calls must really stop
    at their deadline, helper processes included, or the run's own limit slips."""
    if not all(k in job for k in ("runner", "ops", "token")) or not conversation:
        return False
    limit = time.monotonic() + 15
    if deadline is not None:
        limit = min(limit, deadline)
    try:
        if snap is None:
            snap = recovery_snapshot(cfg, limit)
        previous = recovery.git(snap.repo, limit, "show", f"{job['ops']}:QUEUE.md").decode("utf-8")
        old = {t.id: t for t in parse_queue(previous)}
    except (OSError, ValueError, recovery.RecoveryError):
        return False
    runner = job["runner"]
    claims = [t for t in parse_queue(snap.queue)
              if t.state in (" ", "~", "r", "f", "a") and t.by == runner
              and t.lease is not None and t.lease > started
              and (t.id not in old or old[t.id].by != t.by or old[t.id].lease != t.lease)]
    if len(claims) != 1:
        return False
    t = claims[0]
    key = (f"{runner}:review:{t.id.split('.')[0]}" if t.is_milestone_review else f"{runner}:review:{t.id}") \
        if t.state == "r" else f"{runner}:{t.id}"
    records = interrupted_records(cfg, runner)
    records[t.id] = {"key": key, "line": t.line, "conversation": conversation, "token": job["token"],
                     "lease": t.fields.get("lease")}
    write_json(interrupted_path(cfg, runner), records)
    return True


def forget_confirmed_claim(cfg: dict, runner: str, key: str, conversation: str) -> None:
    records = interrupted_records(cfg, runner)
    keep = {tid: record for tid, record in records.items()
            if record.get("key") != key or record.get("conversation") != conversation}
    if keep != records:
        write_json(interrupted_path(cfg, runner), keep)


SUCCESS_OUTCOMES = ("done", "review approved", "findings", "split")
LOG_OUTCOMES = (*SUCCESS_OUTCOMES, "waiting", "idle", "lease lost")
TASK_ID_IN_LOG = re.compile(r"(?<![\w.])M\d+\.[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*(?![\w.])")


def structured_evidence(job: dict, snap: Snapshot, body: str) -> tuple[str | None, str, bool] | None:
    """Versioned, strict machine-readable results. No fallback on malformed
    structured data; legacy prose is used only when the field is absent."""
    lines = re.findall(r"^results:[ \t]*([^\r\n]*)", body, re.M)
    if not lines:
        return None
    bad = (None, "invalid structured results", False)
    if len(lines) != 1 or len(lines[0]) > 32768:
        return bad
    def unique_keys(pairs):
        obj = {}
        for key, value in pairs:
            if key in obj:
                raise ValueError("duplicate structured key")
            obj[key] = value
        return obj
    try:
        data = json.loads(lines[0], object_pairs_hook=unique_keys)
    except (ValueError, TypeError, RecursionError):
        return bad
    if (not isinstance(data, dict) or set(data) != {"version", "results"}
            or type(data["version"]) is not int or data["version"] != 1
            or not isinstance(data["results"], list) or not 1 <= len(data["results"]) <= 100):
        return bad
    runner = job["runner"]
    if not re.search(rf"(?m)^agent:[^\r\n]*\brunner:\s*{re.escape(runner)}(?=\s|$)", body):
        return bad
    allowed = {"done", "review_pending", "review_approved", "findings", "split",
               "waiting", "idle", "lease_lost", "failed"}
    work_kinds = {"build", "oracle", "amend", "review", "findings", "merge",
                  "consolidate", "close", "process", "reassign", "plan", "ruling", "idle"}
    rows = data["results"]
    seen = set()
    for item in rows:
        if (not isinstance(item, dict) or set(item) != {"task", "work", "outcome"}
                or not all(isinstance(v, str) for v in item.values())
                or item["outcome"] not in allowed or item["work"] not in work_kinds
                or item["task"] in seen):
            return bad
        tid, work, outcome = item["task"], item["work"], item["outcome"]
        seen.add(tid)
        if tid == "idle" or work == "idle" or outcome == "idle":
            if len(rows) != 1 or (tid, work, outcome) != ("idle", "idle", "idle"):
                return bad
        elif tid == "RULING":
            if work != "ruling":
                return bad
        elif re.fullmatch(r"PLAN-after-M\d+", tid):
            if work != "plan":
                return bad
        elif not recovery.TASK.fullmatch(tid) or work in ("plan", "ruling"):
            return bad
    if rows[0]["outcome"] == "idle":
        return None, "idle", False
    if any(row["outcome"] in ("lease_lost", "failed") for row in rows):
        return None, "lease lost" if any(row["outcome"] == "lease_lost" for row in rows) else "failed", False
    try:
        old_queue = git(snap.repo, "show", f"{job['ops']}:QUEUE.md")
    except (KeyError, subprocess.CalledProcessError):
        return None, "structured progress unverified", False
    before = {t.id: t for t in parse_queue(old_queue)}
    after = {t.id: t for t in parse_queue(snap.queue)}
    def without_claim(t):
        return re.sub(r" · (?:by|lease) [^·]*?(?= · |$)", "", t.line)
    verified = []
    for row in rows:
        tid, work, outcome = row["task"], row["work"], row["outcome"]
        if outcome == "waiting":
            continue
        key = None
        if tid == "RULING":
            try:
                changed = git(snap.repo, "show", f"{job['ops']}:BLOCKED.md") != snap.blocked
            except (KeyError, subprocess.CalledProcessError):
                changed = False
        elif work == "plan":
            changed = current_milestone(old_queue) == tid.removeprefix("PLAN-after-") and current_milestone(old_queue) != current_milestone(snap.queue)
        else:
            task = after.get(tid)
            changed = task is not None and (tid not in before or without_claim(before[tid]) != without_claim(task))
            if outcome == "review_pending":
                changed = changed and task.state in ("r", "a", "f", "x", "w") and task.word("sha") is not None
            if task:
                key = (f"{runner}:review:{tid.split('.')[0]}" if task.is_milestone_review else f"{runner}:review:{tid}") if work == "review" else f"{runner}:{tid}"
        if not changed:
            return None, "structured progress unverified", False
        verified.append((key, {"review_pending": "done", "review_approved": "review approved"}.get(outcome, outcome)))
    if verified:
        key, outcome = verified[-1]
        return key, outcome, True
    return None, "waiting", False


def published_evidence(cfg: dict, job: dict, snap: Snapshot, body: str) -> tuple[str | None, str, bool]:
    """A run can do more than one task. Verify each explicitly reported outcome
    against the corresponding task, not just the first word in the log."""
    structured = structured_evidence(job, snap, body)
    if structured is not None:
        return structured
    runner = job["runner"]
    tm = re.search(r"^task:\s*([^\r\n]+)", body, re.M)
    if not tm:
        return None, "task not recorded", False
    task_text, separator, outcome_text = tm.group(1).partition("outcome:")
    if not separator:
        om = re.search(r"^outcome:\s*([^\r\n]+)", body, re.M)
        outcome_text = om.group(1) if om else ""
    outcome_text = outcome_text.strip().lower()
    if task_text.strip().lower() in ("idle", "—", "-"):
        return None, "idle" if outcome_text == "idle" else "unconfirmed idle", False
    if outcome_text == "idle":
        return None, "unconfirmed idle", False
    tasks = {t.id: t for t in parse_queue(snap.queue)}
    try:
        old_queue = git(snap.repo, "show", f"{job['ops']}:QUEUE.md")
        old = {t.id: t for t in parse_queue(old_queue)}
    except (KeyError, subprocess.CalledProcessError):
        old_queue, old = None, {}
    # Split multi-task logs at explicit task IDs. The work kind belongs to the
    # corresponding segment, so a review of one task cannot rename another.
    matches = list(TASK_ID_IN_LOG.finditer(task_text))
    descriptions = {}
    for i, match in enumerate(matches):
        descriptions[match.group()] = task_text[match.end():matches[i + 1].start() if i + 1 < len(matches) else len(task_text)]
    tids = list(descriptions)

    def task_key(tid: str) -> str:
        t = tasks.get(tid) or old.get(tid)
        if t and t.is_milestone_review:
            return f"{runner}:review:{tid.split('.')[0]}"
        if re.search(r"\breview\b", descriptions.get(tid, ""), re.I):
            return f"{runner}:review:{tid}"
        return f"{runner}:{tid}"

    def task_changed(tid: str) -> bool:
        t = tasks.get(tid)
        return old_queue is not None and t is not None and (tid not in old or old[tid].line != t.line)

    def rulings_changed() -> bool:
        try:
            return git(snap.repo, "show", f"{job['ops']}:BLOCKED.md") != snap.blocked
        except (KeyError, subprocess.CalledProcessError):
            return False

    # No task ID is sometimes legitimate for planning, rulings or a run log
    # written in older free form. Preserve the single-log association.
    fallback = task_key(tids[0]) if len(tids) == 1 else None
    if not tids:
        first = task_text.strip().split()[0]
        fallback = f"{runner}:{first.rstrip(',;')}"
    def substantive_change(tid):
        if not task_changed(tid):
            return False
        def without_claim(t):
            return re.sub(r" · (?:by|lease) [^·]*?(?= · |$)", "", t.line)
        return tid not in old or without_claim(old[tid]) != without_claim(tasks[tid])

    def aggregate_evidence():
        changed = [tid for tid in tids if substantive_change(tid)]
        if changed:
            return task_key(changed[0]) if len(changed) == 1 else None, True
        if (re.search(r"\brulings?\b", task_text, re.I)
                or (not tids and job.get("work") == "ruling")) and rulings_changed():
            return None if tids else fallback, True
        if not tids and job.get("work") == "plan":
            return fallback, old_queue is not None and current_milestone(old_queue) != current_milestone(snap.queue)
        return fallback, False

    if outcome_text in LOG_OUTCOMES:
        # Keep the diagnostic information for a single non-successful outcome.
        if outcome_text not in SUCCESS_OUTCOMES:
            return fallback, outcome_text, len(tids) == 1 and task_changed(tids[0])
        key, progress = aggregate_evidence()
        return key, outcome_text, progress
    if not outcome_text:
        return fallback, "outcome not recorded", False

    # A run log can use bare outcomes ("done; review approved"), named
    # outcomes ("M1.4 waiting; M1.1 review approved"), or a mixture.
    # Parse complete clauses, never just search for a success word in prose.
    # Unknown, idle or lease-lost clauses in a mixed report are not success.
    verified = []
    aggregate = []
    for clause in outcome_text.split(";"):
        clause = clause.strip()
        # Compatibility with logs written before the structured field existed.
        suffix = re.fullmatch(r"(done|review approved|findings|split|waiting for review|waiting) \((m\d+\.[a-z0-9.]+)\)", clause)
        if suffix:
            outcome, subject = suffix.groups()
            if outcome == "waiting for review":
                tid = next((t for t in tids if t.lower() == subject), None)
                if not tid or tid not in tasks or tasks[tid].state not in ("r", "a", "f", "x", "w"):
                    return fallback, outcome_text, False
                outcome = "done"
            clause = subject + " " + outcome
        if clause in SUCCESS_OUTCOMES:
            aggregate.append(clause)
            continue
        if clause == "waiting":
            continue
        match = re.fullmatch(r"(m\d+\.[a-z0-9]+(?:\.[a-z0-9]+)*|rulings?)\s+(" +
                             "|".join(LOG_OUTCOMES) + r")", clause)
        if not match:
            return fallback, outcome_text, False
        subject, outcome = match.groups()
        if subject.startswith("ruling"):
            if not re.search(r"\brulings?\b", task_text, re.I):
                return fallback, outcome_text, False
            if outcome in SUCCESS_OUTCOMES and rulings_changed():
                verified.append((None, outcome))
            elif outcome != "waiting":
                return fallback, outcome_text, False
        else:
            tid = next((t for t in tids if t.lower() == subject), None)
            if not tid:
                return fallback, outcome_text, False
            if outcome in SUCCESS_OUTCOMES and substantive_change(tid):
                verified.append((task_key(tid), outcome))
            elif outcome != "waiting":
                return fallback, outcome_text, False
    if aggregate:
        key, progress = aggregate_evidence()
        if not progress:
            return fallback, outcome_text, False
        # Aggregate labels do not tell us which task each outcome belongs to.
        # Avoid guessing a conversation association for a multi-task run.
        return key, aggregate[-1], True
    if verified:
        # Only explicitly named outcomes identify the last verified task.
        key, outcome = next((v for v in reversed(verified) if v[0]), verified[-1])
        return key or fallback, outcome, True
    return fallback, outcome_text, False


def run_evidence(cfg: dict, job: dict) -> tuple[str | None, str, bool]:
    """Find the dispatch's published run log and corroborate progress in ops.
    A log can confirm conversation ownership without proving successful work."""
    if not all(k in job for k in ("runner", "model", "token")):
        return None, "incomplete dispatch record", False
    try:
        fetch(cfg)
        snap = snapshot(cfg)
    except Exception:
        return None, "ops unreadable", False
    token = job["token"]
    for name in sorted(snap.logs, reverse=True)[:60]:
        if not LOGNAME.match(name) or model_of(LOGNAME.match(name).group(4)) != job["model"]:
            continue
        body = snap.read(f"log/{name}") or ""
        if not re.search(rf"^dispatch:\s*{re.escape(token)}\s*$", body, re.M):
            continue
        return published_evidence(cfg, job, snap, body)
    return None, "no published dispatch log", False


def actual_key(cfg: dict, job: dict) -> str | None:
    return run_evidence(cfg, job)[0]


def successful_run(code: int | None, stopped: bool, outcome: str, progress: bool,
                   signal_seen=None) -> bool:
    # A properly logged idle run is normal, not a failure to advance the queue.
    # A provider error is not an idle run, even if its client exits zero.
    return code == 0 and stopped and (
        (outcome == "idle" and signal_seen is None) or
        (progress and outcome in SUCCESS_OUTCOMES))


def prune(cfg: dict) -> None:
    cutoff = time.time() - cfg["transcript_days"] * 86400
    for d in ("transcripts", "jobs"):
        for p in sp(cfg, d).glob("*"):
            if p.stat().st_mtime < cutoff:
                p.unlink(missing_ok=True)


def stop_execution(cfg: dict, pid: int, known: set, job: "Job | None" = None) -> bool:
    """Stop a currently supervised job or process group, and confirm it empty.
    Never fall back to PID-based termination on Windows."""
    if type(pid) is not int or pid <= 0:
        return False
    in_job = bool(job is not None and job.handle and job.assigned)
    if IS_WINDOWS and not in_job:
        return False
    deadline = time.monotonic() + float(cfg.get("kill_confirm_seconds", 30))
    while True:
        if in_job:
            job.terminate()
        else:
            kill_tree(pid, known)
        time.sleep(0.5)
        try:
            gone = (job.active() == 0) if in_job else not execution_alive(pid, known)
        except Unknown:
            gone = False
        if gone:
            return True
        if time.monotonic() > deadline:
            return False


def finish_execution(cfg: dict, proc: subprocess.Popen, job: "Job | None") -> bool:
    """Confirm the actual subprocess is gone, not merely an empty, unassigned job."""
    in_job = bool(job is not None and job.handle and job.assigned)
    if IS_WINDOWS and not in_job:
        # Creation was suspended; assignment never succeeded, so it cannot have
        # started descendants. Kill and wait through Popen's original process handle.
        try:
            if proc.poll() is None:
                proc.kill()
            proc.wait(timeout=float(cfg.get("kill_confirm_seconds", 30)))
            return True
        except (OSError, subprocess.TimeoutExpired):
            return False
    try:
        leftover = (job.active() > 0) if in_job else execution_alive(proc.pid)
    except Unknown:
        leftover = True
    if leftover and not stop_execution(cfg, proc.pid, set(), job):
        return False
    try:
        proc.wait(timeout=1)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return True


def quarantine(cfg: dict, runner_name: str, pid: int | None, known: set, why: str) -> None:
    write_json(quarantine_path(cfg, runner_name), {"pid": pid, "known": sorted(known), "why": why,
                                                    "at": now_utc().isoformat()})
    log(cfg, f"{runner_name} QUARANTINED: {why}; recorded pid {pid} (not verified). Check its processes, then delete "
             f"{exec_path(cfg, runner_name)} if present, followed by {quarantine_path(cfg, runner_name)}.")


def checkpoint_enabled(cfg: dict, r: Runner) -> bool:
    return r.conf.get("recovery_enabled", cfg.get("recovery_enabled", True))


def recovery_snapshot(cfg: dict, deadline: float) -> Snapshot:
    # Fetch only ops, with bounded, noninteractive Git. Never use a stale
    # cached queue to infer a claim.
    repo = cfg["dispatcher_clone"]
    recovery.git(repo, deadline, "fetch", "--quiet", "origin",
                 "+refs/heads/ops:refs/remotes/origin/ops")
    sha = recovery.text(recovery.git(repo, deadline, "rev-parse", "origin/ops"))
    root = set(recovery.text(recovery.git(repo, deadline, "ls-tree", "--name-only", sha)).split())
    queue = recovery.git(repo, deadline, "show", f"{sha}:QUEUE.md").decode("utf-8")
    return Snapshot(sha, root, queue, "", [], repo)


def checkpoint_claims(job: dict, snap: Snapshot, started: dt.datetime, *, final=False, deadline=None) -> list[Task]:
    if deadline is None:
        deadline = time.monotonic() + 8
    previous = recovery.git(snap.repo, deadline, "show", f"{job['ops']}:QUEUE.md").decode("utf-8")
    old = {t.id: t for t in parse_queue(previous)}
    return [t for t in parse_queue(snap.queue)
            if recovery.TASK.fullmatch(t.id) and t.by == job["runner"]
            and t.state in (" ", "~", "f", "r") and t.lease is not None and t.lease > started
            and (final or t.lease > now_utc())
            and (t.id not in old or old[t.id].by != t.by or old[t.id].lease != t.lease)]


def claim_cache_path(cfg: dict, job: dict) -> Path:
    return sp(cfg, "recovery-claims", job["runner"], job["token"] + ".json")


def cache_checkpoint_claims(cfg: dict, job: dict, snap: Snapshot, claims: list[Task]) -> None:
    # Past verified claim evidence, never authority for a task push.
    recovery.atomic_json(claim_cache_path(cfg, job),
                         {"ops": snap.sha, "milestone": milestone_branch(snap.queue),
                          "lines": [t.line for t in claims]})


def cached_checkpoint_claims(cfg: dict, job: dict, started: dt.datetime) -> tuple[list[Task], str | None]:
    cached = recovery.load_json(claim_cache_path(cfg, job), {}) or {}
    lines = cached.get("lines", [])
    if not isinstance(lines, list) or not all(isinstance(l, str) for l in lines):
        return [], None
    return ([t for t in parse_queue("\n".join(lines)) if t.by == job["runner"]
             and t.lease and t.lease > started and recovery.TASK.fullmatch(t.id)
             and t.state in (" ", "~", "f", "r")], cached.get("milestone"))


def register_checkpoint(cfg: dict, args: list) -> int:
    if len(args) != 4:
        print("Usage: register-checkpoint RUNNER TOKEN TASK PATH")
        return 2
    runner, token, tid, raw_path = args
    if not (recovery.RUNNER.fullmatch(runner) and recovery.TOKEN.fullmatch(token) and recovery.TASK.fullmatch(tid)):
        return 2
    r = next((x for x in runners(cfg) if x.name == runner), None)
    job = read_json(sp(cfg, "jobs", f"{runner}-{token}.json"), None)
    execution = read_json(exec_path(cfg, runner), None)
    if not r or not job or not execution or execution.get("token") != token or not checkpoint_enabled(cfg, r):
        print("Registration requires a current dispatched execution.")
        return 1
    deadline = time.monotonic() + 20
    try:
        snap = recovery_snapshot(cfg, deadline)
        if snap.has("STOP") or snap.has("HOLD") or snap.has(f"STOP-{r.name}") or snap.has(f"STOP-{r.model}"):
            raise recovery.RecoveryError("run stopped")
        started = dt.datetime.fromisoformat(execution["started"])
        claims = checkpoint_claims(job, snap, started, deadline=deadline)
        t = next((t for t in claims if t.id == tid), None)
        if claims:
            cache_checkpoint_claims(cfg, job, snap, claims)
        path = Path(raw_path).resolve(strict=True)
        kind = recovery.repo_kind(path, deadline)
        branch = recovery.worktree_branch(path, deadline)
        if not t or not recovery.permitted_branch(kind, branch, tid, t.kind, t.state, True):
            raise recovery.RecoveryError("no matching task claim and permitted worktree branch")
        dest = recovery.registration_path(Path(cfg["state_dir"]), runner, token, tid, path)
        recovery.atomic_json(dest, {"task": tid, "path": str(path), "branch": branch, "kind": kind,
                                    "claim": t.line})
        print(f"Registered {tid} on {branch} for recovery.")
        return 0
    except (OSError, ValueError, KeyError, subprocess.SubprocessError, OpsUnreadable, recovery.RecoveryError) as e:
        print(f"Checkpoint registration refused ({type(e).__name__}).")
        return 1


def checkpoint_pass(cfg: dict, r: Runner, job: dict, started: dt.datetime, conversation,
                    *, final=False, budget=25) -> None:
    if not checkpoint_enabled(cfg, r) or not all(k in job for k in ("ops", "runner", "token")):
        return
    deadline = time.monotonic() + budget
    phase = "final" if final else "periodic"
    state = Path(cfg["state_dir"])
    try:
        try:
            # Reserve time for local copying even if the network is unavailable.
            snap = recovery_snapshot(cfg, min(deadline, time.monotonic() + 8))
            claims = checkpoint_claims(job, snap, started, final=final, deadline=deadline)
            if final:
                # Preserve stopped work on a previous claim if another runner
                # has taken the same unfinished revision. Archival only.
                prior, _ = cached_checkpoint_claims(cfg, job, started)
                current = {t.id: t for t in parse_queue(snap.queue)}
                for old in prior:
                    new = current.get(old.id)
                    if (new and new.by and new.by != r.name and old.lease <= now_utc()
                            and new.state == old.state and new.word("sha") == old.word("sha")
                            and all(t.id != old.id for t in claims)):
                        claims.append(old)
            cache_checkpoint_claims(cfg, job, snap, claims)
            milestone = milestone_branch(snap.queue)
            stopped = any(snap.has(s) for s in ("STOP", "HOLD", f"STOP-{r.name}", f"STOP-{r.model}"))
        except (OSError, ValueError, KeyError, subprocess.SubprocessError, OpsUnreadable, recovery.RecoveryError):
            claims, milestone = cached_checkpoint_claims(cfg, job, started)
            stopped = True
            if claims:
                log(cfg, f"{r.name}: queue unavailable; preserving previously verified work locally")
        if not claims:
            return
        # One dispatch can register the same worktree for several tasks.
        # Preserve every record; directory iteration order must not decide
        # whether the current claim has a valid registration.
        roots: dict[Path, list[dict]] = {}
        for root in [r.conf["workdir"], *r.conf.get("add_dirs", [])]:
            for path in recovery.worktrees(root, deadline):
                roots.setdefault(path.resolve(), [])
        registry = state / "recovery-registrations" / r.name / job["token"]
        for item in registry.glob("*.json"):
            record = recovery.load_json(item, {})
            if isinstance(record, dict) and isinstance(record.get("path"), str):
                roots.setdefault(Path(record["path"]).resolve(), []).append(record)
        saved = []
        for path, registrations in roots.items():
            if time.monotonic() >= deadline:
                break
            try:
                kind = recovery.repo_kind(path, deadline)
                branch = recovery.worktree_branch(path, deadline)
                for t in claims:
                    bound = any(record.get("task") == t.id and record.get("claim") == t.line
                                and record.get("branch") == branch and record.get("kind") == kind
                                for record in registrations)
                    if not recovery.permitted_branch(kind, branch, t.id, t.kind, t.state, bound):
                        continue
                    folder, omitted = recovery.save_snapshot(state, r.name, t.id, job["token"], path,
                        kind, branch, milestone, conversation, t.line, phase, deadline)
                    if folder:
                        log(cfg, f"{r.name}: {phase} recovery saved locally for {t.id}; excluded files {omitted}")
                        saved.append((folder, t.id))
                    elif omitted:
                        log(cfg, f"{r.name}: no eligible recovery files for {t.id}; excluded files {omitted}")
            except (OSError, ValueError, subprocess.SubprocessError, recovery.RecoveryError):
                log(cfg, f"{r.name}: {phase} recovery worktree skipped or incomplete")
        if cfg.get("recovery_publish", True) and not stopped:
            for folder, tid in saved:
                try:
                    if recovery.publish(folder, deadline):
                        log(cfg, f"{r.name}: recovery published for {tid}: {folder.name}")
                except (OSError, ValueError, recovery.RecoveryError):
                    log(cfg, f"{r.name}: recovery publication deferred for {tid}; local copy retained")
    except (OSError, ValueError, KeyError, subprocess.SubprocessError, OpsUnreadable, recovery.RecoveryError):
        log(cfg, f"{r.name}: {phase} recovery could not verify queue or worktree; prior snapshots retained")


def retry_recovery(cfg: dict, snap: Snapshot) -> None:
    if not cfg.get("recovery_enabled", True) or not cfg.get("recovery_publish", True) or snap.has("STOP") or snap.has("HOLD"):
        return
    # At most one pending branch per tick, from an idle runner, under its lock.
    # Do not block the tick on every disconnected runner's pending snapshots.
    for r in runners(cfg):
        if not checkpoint_enabled(cfg, r) or snap.has(f"STOP-{r.name}") or snap.has(f"STOP-{r.model}"):
            continue
        held = OsLock(lock_path(cfg, r.name))
        if not held.acquire(0):
            continue
        try:
            if launching_path(cfg, r.name).exists() or exec_path(cfg, r.name).exists() or quarantine_path(cfg, r.name).exists():
                continue
            for folder in recovery.pending(Path(cfg["state_dir"]), r.name):
                meta = recovery.load_json(folder / "meta.json", {})
                published = recovery.load_json(folder / "published.json", {})
                if meta and published == {"sha": meta.get("sha")}:
                    continue
                retry = recovery.load_json(folder / "retry.json", {}) or {}
                if retry.get("after", 0) > time.time():
                    continue
                try:
                    if recovery.publish(folder, time.monotonic() + 20):
                        log(cfg, f"{r.name}: deferred recovery published ({folder.name})")
                    (folder / "retry.json").unlink(missing_ok=True)
                except (OSError, ValueError, recovery.RecoveryError):
                    recovery.atomic_json(folder / "retry.json", {"after": time.time() + 300})
                    log(cfg, f"{r.name}: deferred recovery still local ({folder.name})")
                return
        finally:
            held.release()


def recovery_status(cfg: dict) -> None:
    for r in runners(cfg):
        for folder in recovery.pending(Path(cfg["state_dir"]), r.name):
            meta = recovery.load_json(folder / "meta.json", {}) or {}
            published = recovery.load_json(folder / "published.json", {}) or {}
            status = "published" if meta.get("sha") and meta.get("sha") == published.get("sha") else "local/pending"
            print(f"{r.name}: {folder.parent.parent.name} {folder.name} {status} {meta.get('ref', '')}")


def run(cfg: dict, runner_name: str, token: str) -> int:
    job = read_json(sp(cfg, "jobs", f"{runner_name}-{token}.json"), None)
    marker = launching_path(cfg, runner_name)
    held = OsLock(lock_path(cfg, runner_name))
    if not job or not held.acquire(wait_seconds=5):
        print(f"{runner_name}: another run holds this runner's lock, or the job is gone; stopping.")
        return 1
    if quarantine_path(cfg, runner_name).exists() or exec_path(cfg, runner_name).exists():
        held.release()
        print(f"{runner_name}: an earlier execution requires verification; stopping.")
        return 1
    mark = read_json(marker, {})
    if mark.get("token") != token:
        held.release()
        print(f"{runner_name}: this launch was withdrawn (marker {mark.get('token')}); stopping.")
        return 1
    marker.unlink(missing_ok=True)  # the OS lock now says this runner is busy, for as long as we live
    r = next(x for x in runners(cfg) if x.name == runner_name)
    started = now_utc()
    settings = requested_settings(r)
    print(f"== {job['title']} [dispatch {token}]\n== {settings}", flush=True)
    log(cfg, f"{runner_name} [dispatch {token}] starting: {settings}")
    if preflight_enabled(cfg, r):
        failure = git_preflight(r)
        if failure:
            write_json(preflight_path(cfg, r),
                       {"next": (now_utc() + dt.timedelta(minutes=cfg.get("preflight_retry_minutes", 10))).isoformat()})
            log(cfg, f"{runner_name} [dispatch {token}] Git preflight FAILED: {failure}; no model started")
            held.release()
            wait_for_tab(cfg, False)
            return 1
        preflight_path(cfg, r).unlink(missing_ok=True)
        print("== Git preflight passed (host only; not the client sandbox or branch rules)", flush=True)
    cmd = build_command(r, job, cfg, str(uuid.uuid4()))
    piped = r.model in ("sol", "claude")  # agy needs a real terminal: it hangs when piped
    transcript = sp(cfg, "transcripts", f"{runner_name}-{started:%Y%m%dT%H%M%SZ}-{job['task']}.jsonl")
    print(f"== executable: {cmd[0]}")
    print(f"== transcript {transcript}\n" if piped else "== no transcript for Gemini: Antigravity keeps its own "
          "conversation history (`agy --conversation <id>`)\n", flush=True)
    found = job["conversation"]
    before = agy_cache() if r.model == "gemini" else {}
    deadline = time.monotonic() + run_timeout_seconds(cfg)
    code, proc, container, reader = None, None, None, None
    outcome, progress = "not confirmed", False
    signal_seen = None
    next_claim_probe = time.monotonic() + 20
    claim_recorded = False
    next_checkpoint = time.monotonic() + min(60, cfg.get('checkpoint_minutes', 5) * 60)
    record = {"pid": None, "token": token, "wrapper": os.getpid(),
              "started": now_utc().isoformat(), "phase": "starting"}
    record_path = exec_path(cfg, runner_name)
    try:
        container = Job()  # Windows: the model's whole process tree lives and dies in it
        # Fence a crash even inside Popen, before the child PID is available.
        write_json(record_path, record)
        flags = (0x4 | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)) if IS_WINDOWS else 0  # 0x4: suspended
        proc = subprocess.Popen(cmd, cwd=r.conf["workdir"], stdout=subprocess.PIPE if piped else None,
                                stderr=subprocess.STDOUT if piped else None, text=True, encoding="utf-8",
                                errors="replace", bufsize=1, start_new_session=not IS_WINDOWS, creationflags=flags)
        record.update(pid=proc.pid, phase="created")
        write_json(record_path, record)
        container.adopt_and_resume(proc)
        if piped:
            def pump():
                nonlocal found, signal_seen
                with open(transcript, "a", encoding="utf-8") as tf:
                    for line in proc.stdout:
                        tf.write(line)
                        tf.flush()
                        sid = session_id_from(r.model, line)
                        if sid and sid != found:
                            found = sid
                            save_session(cfg, runner_name, f"{runner_name}:unconfirmed:{token}", sid)
                        detected = provider_signal(r.model, line, now_utc())
                        if detected:
                            if (signal_seen and detected[0] == signal_seen[0] and signal_seen[1]
                                    and (not detected[1] or signal_seen[1] > detected[1])):
                                detected = signal_seen
                            signal_seen = detected
                        shown = render(r.model, line)
                        if shown:
                            print(shown, flush=True)
            reader = threading.Thread(target=pump, daemon=True)
            reader.start()
        while code is None:  # the deadline holds whatever the output does
            try:
                code = proc.wait(timeout=1)
            except subprocess.TimeoutExpired:
                if found and not claim_recorded and time.monotonic() >= next_claim_probe:
                    claim_recorded = remember_claim(cfg, job, found, started, deadline=deadline)
                    next_claim_probe = time.monotonic() + 30
                if checkpoint_enabled(cfg, r) and time.monotonic() >= next_checkpoint and deadline - time.monotonic() > 30:
                    checkpoint_pass(cfg, r, job, started, found)
                    next_checkpoint = time.monotonic() + cfg.get("checkpoint_minutes", 5) * 60
                if time.monotonic() > deadline:
                    print(f"\n== stopping: {run_timeout_seconds(cfg) / 60:.1f} minutes are up", flush=True)
                    code = -9
    except OSError as e:
        print(f"!! could not start {cmd[0]}: {e}", flush=True)
        code = 127
    finally:
        # An ordinary Popen OSError with no returned process is a failed launch;
        # an interruption with uncertain creation leaves the provisional record fenced.
        stopped = proc is None and code == 127
        try:
            if proc is not None:
                stopped = finish_execution(cfg, proc, container)
        finally:
            if container is not None:
                try:
                    container.close()
                except OSError as e:
                    stopped = False
                    log(cfg, f"{runner_name}: could not close Job Object: {e}")
        if record_path.exists():
            if stopped:
                record_path.unlink()
            else:
                quarantine(cfg, runner_name, proc.pid if proc is not None else None, set(),
                           "execution could not be confirmed stopped")
        if reader:
            reader.join(timeout=5)
        if r.model == "gemini":
            mine = agy_conversation_for(agy_cache(), r.conf["workdir"])
            if mine and mine != agy_conversation_for(before, r.conf["workdir"]):
                found = mine            # a conversation this run created
            elif job["conversation"]:
                found = job["conversation"]
            else:
                found = None            # ambiguous: record nothing rather than a guess
        # After confirmed termination, save final unpushed work even if the
        # client has exhausted its allowance. Never snapshot a live orphan.
        if stopped and proc is not None:
            checkpoint_pass(cfg, r, job, started, found, final=True, budget=45)
        key, outcome, progress = run_evidence(cfg, job)
        if found:
            if r.model == "gemini" and found != job["conversation"]:
                save_session(cfg, runner_name, f"{runner_name}:unconfirmed:{token}", found)
            if key is None or not successful_run(code, stopped, outcome, progress, signal_seen):
                remember_claim(cfg, job, found, started)
            if key and successful_run(code, stopped, outcome, progress, signal_seen):
                forget_confirmed_claim(cfg, runner_name, key, found)
            if key is None and job["conversation"] == found:
                key = job["key"]        # a resumed conversation stays where it was
            if key:
                save_session(cfg, runner_name, key, found, drop=f"{runner_name}:unconfirmed:{token}")
                if key != job["key"] and job["conversation"] == found:
                    s = sessions(cfg, runner_name)  # resumed for one task, used for another: it moves
                    if s.get(job["key"]) == found:
                        s.pop(job["key"])
                        write_json(sp(cfg, "sessions", f"{runner_name}.json"), s)
        success = successful_run(code, stopped, outcome, progress, signal_seen)
        if success:
            cooldown_path(cfg, runner_name).unlink(missing_ok=True)
        elif signal_seen:
            record = remember_cooldown(cfg, runner_name, *signal_seen, now_utc())
            log(cfg, f"{runner_name}: {cooldown_description(record)}")
        elif code != 127 and outcome not in ("waiting", "idle", "lease lost"):
            # Gemini inherits a terminal, and other clients can emit unknown error formats.
            # Slow repeated unexplained failures without pretending we know the quota state.
            record = remember_cooldown(cfg, runner_name, "unconfirmed run", None, now_utc())
            log(cfg, f"{runner_name}: {cooldown_description(record)}")
        held.release()
    ended = now_utc()
    minutes = (ended - started).total_seconds() / 60
    status = ("confirmed idle" if outcome == "idle" else "confirmed progress") if success else "not confirmed successful"
    tokens = record_usage(cfg, job, r, token, started, ended, code, outcome, transcript if piped else None)
    log(cfg, f"{runner_name} {job['task']} [dispatch {token}] ended: exit {code}, {minutes:.0f} min, "
             f"{status}; outcome {outcome}; queue/blocker progress {progress}; "
             f"conversation {found or 'not recorded'}; {tokens}")
    print(f"\n== ended: exit {code}, {minutes:.0f} minutes; {status} ({outcome})", flush=True)
    wait_for_tab(cfg, success)
    return 0 if success else 1


def record_usage(cfg: dict, job: dict, r: Runner, token: str, started: dt.datetime, ended: dt.datetime,
                 code, outcome: str, transcript) -> str:
    """Append this run's token usage to the local ledger (M1.TU). Best effort: never raises,
    and nothing about waking, leases or recovery reads it."""
    try:
        row = usage.record(sp(cfg, "usage.jsonl"), token=token, runner=r.name, model=r.model,
                           task=job.get("task", "?"), work=job.get("work", "?"), started=started, ended=ended,
                           exit_code=code, outcome=outcome, conversation=job.get("conversation"),
                           transcript=transcript)
    except Exception as e:  # noqa: BLE001 -- accounting must never affect a run
        return f"usage not recorded ({type(e).__name__})"
    if row.get("output_tokens") is None:
        return f"usage unavailable ({row.get('reason')})"
    cost = f", ${row['cost_usd']:.2f}" if row.get("cost_usd") is not None else ""
    return f"usage {row['output_tokens']:,} out, {row.get('cache_read_tokens') or 0:,} cache read{cost}"


def usage_command(cfg: dict, args: list) -> int:
    by, since = "runner", None
    try:
        i = 0
        while i < len(args):
            if args[i] == "--by":
                by = args[i + 1]
            elif args[i] == "--since":
                since = dt.datetime.fromisoformat(args[i + 1].replace("Z", "+00:00"))
                if since.tzinfo is None:
                    raise ValueError("--since needs a timezone, e.g. 2026-12-05T00:00Z")
            else:
                raise ValueError(f"unknown argument {args[i]}")
            i += 2
        outcomes = {}
        try:  # outcomes from logs published after a run was recorded; reads the local clone only
            snap = snapshot(cfg)
            outcomes = usage.outcomes_from_logs({n: snap.read(f"log/{n}") for n in snap.logs})
        except Exception:  # noqa: BLE001 -- the report still works without them
            pass
        print(usage.report(usage.read_rows(sp(cfg, "usage.jsonl")), by, since, outcomes))
    except (IndexError, ValueError) as e:
        print(f"usage: {e}")
        return 2
    return 0


# ================================================================ entry points

def tick(cfg: dict, dry_run: bool) -> None:
    held = OsLock(sp(cfg, "tick.lock"))
    if not held.acquire(0):
        log(cfg, "another tick is running; this one stops")
        return
    try:
        prefix = "DRY RUN " if dry_run else ""
        try:
            fetch(cfg)
            snap = snapshot(cfg)
        except (OpsUnreadable, subprocess.CalledProcessError) as e:
            log(cfg, f"{prefix}cannot read ops ({e}): no wakes this tick")
            return
        if not dry_run:
            retry_recovery(cfg, snap)
        wakes, notes = plan(cfg, snap, now_utc(), observe=dry_run)
        for n in notes:
            log(cfg, prefix + n)
        for c in wakes:
            launch(cfg, snap, c, dry_run)
        if not wakes:
            log(cfg, f"{prefix}no wakes at ops {snap.sha[:7]}")
        if not dry_run:
            prune(cfg)
    finally:
        held.release()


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
            recovered = interrupted_records(cfg, r.name)
            if recovered:
                print("  interrupted claims:", json.dumps(recovered, indent=2))
    elif argv[0] == "cooldown":
        return cooldown_command(cfg, argv[1:])
    elif argv[0] == "register-checkpoint":
        return register_checkpoint(cfg, argv[1:])
    elif argv[0] == "recovery":
        recovery_status(cfg)
    elif argv[0] == "usage":
        return usage_command(cfg, argv[1:])
    elif argv[0] == "run":
        return run(cfg, argv[1], argv[2])
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
