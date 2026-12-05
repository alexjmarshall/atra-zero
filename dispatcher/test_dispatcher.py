"""Acceptance tests for the dispatcher (Sol's review, ops reviews/dispatcher-sol.md).

No model calls: temporary git repositories stand in for GitHub, small scripts stand in for
codex, claude and agy, and the clock is fixed where it matters. Run on Windows,
Linux or macOS (including WSL):

    cd dispatcher
    python -m unittest test_dispatcher -v

Use python3 instead of python where that is the installed interpreter. The same
process integration tests exercise Windows Job Objects or POSIX process groups.

Set ATRA_REPLAY_CLONE to a full clone of atra-zero to also scan M0's recorded queues for invariants.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import textwrap
import threading
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import dispatcher as d  # noqa: E402
import usage as u  # noqa: E402

UTC = dt.timezone.utc
NOW = dt.datetime(2026, 12, 4, 12, 0, tzinfo=UTC)


def sh(cwd, *args, env=None):
    return subprocess.run(args, cwd=cwd, check=True, capture_output=True, encoding="utf-8", env=env).stdout


HEADER = "# The queue\n\n**Current milestone: M1** (PLAN.md). Milestone branch: `m1-book`.\n\n## M1\n\n"


class World:
    """An origin repository with main, a milestone branch, task branches and ops; a dispatcher clone;
    fake model tools; and a dispatcher configuration."""

    def __init__(self, root: Path, runners=None):
        self.root = root
        self.origin = root / "origin.git"
        self.work = root / "work"
        sh(root, "git", "init", "-q", "--bare", "-b", "main", str(self.origin))
        sh(root, "git", "clone", "-q", str(self.origin), str(self.work))
        self.git("config", "user.email", "t@t")
        self.git("config", "user.name", "Test")
        self.commit("init", allow_empty=True)
        self.git("push", "-q", "origin", "main")
        self.git("checkout", "-q", "-b", "m1-book")
        self.commit("milestone base", "Agent: claude", allow_empty=True)
        self.git("push", "-q", "origin", "m1-book")
        self.git("checkout", "-q", "--orphan", "ops")
        self.git("rm", "-rq", "--cached", ".", check=False)
        self.ops_files = {"QUEUE.md": HEADER, "BLOCKED.md": "# Blockers\n\n## Open\n\n## Ruled\n\n## Closed\n",
                          "prompts/claude-local.md": "> You are Claude.", "prompts/sol.md": "> You are Sol.",
                          "prompts/gemini.md": "> You are Gemini.", "log/README.md": "logs"}
        self.push_ops()
        self.clone = root / "dclone"
        sh(root, "git", "clone", "-q", str(self.origin), str(self.clone))
        self.bin = root / "bin"
        self.bin.mkdir()
        self.state = root / "state"
        models = {}
        for name, model in (runners or [("claude-a", "claude"), ("sol", "sol"), ("gemini", "gemini")]):
            wd = root / f"wd-{name}"
            wd.mkdir()
            models[model] = {"workdir": str(wd), "runner": name, "command": [sys.executable, str(self.bin / f"fake-{model}.py")],
                             "prompt_file": "prompts/claude-local.md" if model == "claude" else f"prompts/{model}.md"}
        self.cfg_path = root / "dispatcher.json"
        self.cfg_path.write_text(json.dumps({"dispatcher_clone": str(self.clone), "state_dir": str(self.state),
                                             "terminal": "inline", "git_preflight": False, "recovery_enabled": False, "models": models}))
        os.environ["ATRA_DISPATCHER_CONFIG"] = str(self.cfg_path)
        os.environ.pop("ATRA_DISPATCHER_NOW", None)
        os.environ.pop("ATRA_DISPATCHER_AUTHOR_BASE", None)

    def git(self, *args, check=True):
        return subprocess.run(["git", *args], cwd=self.work, check=check, capture_output=True, encoding="utf-8").stdout

    def commit(self, msg, trailer="", allow_empty=False, author=None):
        args = ["commit", "-q", "-m", msg] + (["-m", trailer] if trailer else []) + (["--allow-empty"] if allow_empty else [])
        if author:
            args += ["--author", f"{author} <a@a>"]
        self.git(*args)

    def push_ops(self, **files):
        self.ops_files.update(files)
        cur = self.git("symbolic-ref", "--short", "HEAD").strip()
        if cur != "ops":
            self.git("checkout", "-q", "ops")
        for f in list(self.work.glob("*")):
            if f.name != ".git":
                shutil.rmtree(f) if f.is_dir() else f.unlink()
        for path, text in self.ops_files.items():
            if text is None:
                continue
            p = self.work / path
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(text, encoding="utf-8")
        self.git("add", "-A")
        self.commit("ops", allow_empty=True)
        self.git("push", "-q", "origin", "ops")

    def queue(self, *lines):
        self.push_ops(**{"QUEUE.md": HEADER + "\n".join(lines) + "\n"})

    def task_branch(self, tid, trailer, author="Test"):
        self.git("checkout", "-q", "-B", f"t/{tid}", "origin/m1-book" if self.has_remote("m1-book") else "m1-book")
        self.commit(f"work on {tid}", trailer, allow_empty=True, author=author)
        self.git("push", "-q", "-f", "origin", f"t/{tid}")
        self.git("checkout", "-q", "ops")

    def has_remote(self, b):
        self.git("fetch", "-q", "origin")
        return subprocess.run(["git", "rev-parse", "--verify", "-q", f"origin/{b}"], cwd=self.work,
                              capture_output=True).returncode == 0

    def fake(self, model, body):
        p = self.bin / f"fake-{model}.py"
        p.write_text(textwrap.dedent(body), encoding="utf-8")

    def cfg(self, **over):
        c = d.load_config()
        c.update(over)
        return c

    def snap(self, cfg):
        d.fetch(cfg)
        return d.snapshot(cfg)


def line(state, tid, kind, **f):
    fields = {"prefer": "—", "after": "—", "area": tid.lower(), "by": "—", "lease": "—", "sha": "—", "round": "0"}
    fields.update(f)
    return f"- [{state}] {tid} · {kind} · " + " · ".join(f"{k} {v}" for k, v in fields.items()) + f" · **{tid}**"


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        # Never leave the real dispatcher configuration or test clock changed.
        from unittest.mock import patch
        env = patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        self.w = World(self.tmp, getattr(self, "RUNNERS", None))

    def plan(self, now=NOW, **over):
        cfg = self.w.cfg(**over)
        return d.plan(cfg, self.w.snap(cfg), now)

    def picks(self, now=NOW, **over):
        wakes, _ = self.plan(now, **over)
        return {c.runner.name: (c.task.id, c.work) for c in wakes}


class Handoffs(Base):
    def test_build_review_findings_merge(self):
        self.w.task_branch("M1.2", "Agent: gemini\nRunner: gemini")
        self.w.task_branch("M1.3", "Agent: claude\nRunner: claude-a")
        self.w.task_branch("M1.4", "Agent: gemini\nRunner: gemini")
        self.w.queue(line(" ", "M1.1", "build", prefer="claude"),
                     line("r", "M1.2", "build", prefer="gemini"),
                     line("f", "M1.3", "build", prefer="claude", reviewed="sol"),
                     line("a", "M1.4", "build", prefer="gemini", reviewed="sol"))
        cfg = self.w.cfg()
        c = d.candidates(cfg, self.w.snap(cfg), d.runners(cfg), NOW)
        self.assertEqual([x.task.id for x in c["claude-a"]][:3], ["M1.4", "M1.3", "M1.1"])  # merge, findings, build
        self.assertNotIn("M1.2", [x.task.id for x in c["gemini"] if x.work == "review"])  # never its own
        self.assertEqual(c["gemini"][0].task.id, "M1.4")                             # merge comes first
        self.assertEqual(c["sol"][0].task.id, "M1.2")                                # review is Sol's first
        picks = self.picks()
        self.assertEqual(len({v[0] for v in picks.values()}), len(picks))            # no task twice

    def test_approved_ordinary_merge_is_not_author_or_reviewer_restricted(self):
        self.w.task_branch("M1.1", "Agent: claude\nRunner: claude-a")
        self.w.task_branch("M1.2", "Agent: sol\nRunner: sol")
        self.w.queue(line("a", "M1.1", "build", prefer="claude", reviewed="gemini", sha="1234567"),
                     line("a", "M1.2", "oracle", prefer="sol", reviewed="claude-a", sha="7654321"))
        cfg = self.w.cfg()
        snap = self.w.snap(cfg)
        c = d.candidates(cfg, snap, d.runners(cfg), NOW)
        expected = [("M1.1", "merge"), ("M1.2", "merge")]
        for name in ("claude-a", "gemini"):
            self.assertEqual([(x.task.id, x.work) for x in c[name]], expected)
        self.assertEqual(c["sol"], [])  # documented Codex restriction by default
        cfg["models"]["sol"]["merge_capable"] = True
        c = d.candidates(cfg, snap, d.runners(cfg), NOW)
        self.assertEqual([(x.task.id, x.work) for x in c["sol"]], expected)

    def test_approved_merge_falls_back_when_author_is_stopped(self):
        self.w.task_branch("M1.1", "Agent: claude\nRunner: claude-a")
        self.w.queue(line("a", "M1.1", "build", prefer="claude", reviewed="gemini", sha="1234567"))
        self.w.push_ops(**{"STOP-claude": ""})
        self.assertEqual(self.picks(), {"gemini": ("M1.1", "merge")})

    def test_merge_respects_live_claim_and_dependencies(self):
        self.w.queue(line("a", "M1.1", "oracle", by="claude-a", lease="2026-12-04T12:50Z"),
                     line("a", "M1.2", "oracle", after="M1.1"))
        self.assertEqual(self.picks(), {})
        picks = self.picks(now=NOW + dt.timedelta(hours=1))
        self.assertEqual(list(picks.values()), [("M1.1", "merge")])

    def test_special_merge_authority_is_unchanged(self):
        self.w.queue(line("a", "M1.AH", "amend", prefer="claude", reviewed="gemini"),
                     line("a", "M1.P", "review", prefer="claude", reviewed="gemini"),
                     line("a", "M1.P2", "process", prefer="sol", reviewed="claude-a"),
                     line("a", "M1.R1a", "review", reviewer="sol"))
        cfg = self.w.cfg()
        c = d.candidates(cfg, self.w.snap(cfg), d.runners(cfg), NOW)
        self.assertEqual([(x.task.id, x.work) for x in c["claude-a"]],
                         [("M1.AH", "merge"), ("M1.P", "merge")])
        self.assertEqual([(x.task.id, x.work) for x in c["sol"]], [("M1.P2", "merge")])
        self.assertEqual(c["gemini"], [])
        for candidate in (c["claude-a"][1], c["sol"][0]):
            self.assertIn("designer merges", candidate.reason)
            self.assertIn("otherwise end the run without merging", candidate.reason)

    def test_gated_pr_reconciliation_uses_author_model_before_preference(self):
        self.w.task_branch("M1.P", "Agent: gemini\nRunner: gemini")
        self.w.queue(line("a", "M1.P", "review", prefer="claude", reviewed="sol"))
        cfg = self.w.cfg()
        cfg["models"]["gemini"]["merge_capable"] = False
        c = d.candidates(cfg, self.w.snap(cfg), d.runners(cfg), NOW)
        self.assertEqual([(x.task.id, x.work) for x in c["gemini"]], [("M1.P", "merge")])
        self.assertEqual(c["claude-a"], [])
        self.assertEqual(c["sol"], [])

    def test_sol_is_never_woken_to_build(self):
        self.w.queue(line(" ", "M1.1", "build", prefer="claude"), line(" ", "M1.0", "build", prefer="sol"))
        cfg = self.w.cfg()
        c = d.candidates(cfg, self.w.snap(cfg), d.runners(cfg), NOW)
        self.assertEqual([x.task.id for x in c["sol"]], [])                         # not even "prefer sol"

    def test_area_reserved_within_a_tick(self):
        self.w.queue(line(" ", "M1.1", "build", area="store"), line(" ", "M1.2", "build", area="store"))
        picks = self.picks()
        self.assertEqual(sorted(v[0] for v in picks.values()), ["M1.1"])

    def test_process_tasks_are_offered(self):
        self.w.queue(line(" ", "M1.P1", "process"))
        self.assertIn("M1.P1", [v[0] for v in self.picks().values()])


class Leases(Base):
    def test_expired_task_lease_reopens_without_a_new_commit(self):
        self.w.queue(line(" ", "M1.1", "build", prefer="claude", by="claude-a", lease="2026-12-04T11:30:15Z"))
        self.assertEqual(self.picks(now=NOW - dt.timedelta(minutes=40)), {})        # lease still live
        self.assertEqual(self.picks(now=NOW)["claude-a"][0], "M1.1")                # same commit, lease run out

    def test_lease_seconds_count(self):
        t = d.parse_queue(line(" ", "M1.1", "build", by="sol", lease="2026-12-04T12:00:30Z"))[0]
        self.assertTrue(t.live_claim(NOW + dt.timedelta(seconds=20)))
        self.assertFalse(t.live_claim(NOW + dt.timedelta(seconds=40)))

    def test_lease_without_colons_is_read(self):
        for stamp in ("2026-12-04T1200Z", "2026-12-04T12:00Z", "2026-12-04T120030Z", "2026-12-04T12:00:30Z"):
            t = d.parse_queue(line(" ", "M1.1", "build", by="claude-a", lease=stamp))[0]
            self.assertTrue(t.live_claim(NOW - dt.timedelta(minutes=1)), stamp)
            self.assertFalse(t.live_claim(NOW + dt.timedelta(minutes=1)), stamp)
        self.assertEqual(d.parse_stamp("2026-12-04T120030Z"), NOW + dt.timedelta(seconds=30))

    def test_unreadable_lease_is_no_lease(self):
        for stamp in ("2026-12-04T2560Z", "2026-12-04T12Z", "—"):
            self.assertIsNone(d.parse_stamp(stamp), stamp)

    def test_ruling_with_expired_carrier_is_pending_again(self):
        ruled = ("# Blockers\n\n## Open\n\n## Ruled\n\n- Ruling on [#9](u), 2026-12-04, not yet carried out:\n"
                 "  > Ruling: do A.\n  carrying: sol, lease 2026-12-04T11:00Z\n\n## Closed\n")
        self.w.push_ops(**{"BLOCKED.md": ruled})
        self.assertEqual(self.picks()["claude-a"], ("RULING", "ruling"))
        live = ruled.replace("11:00Z", "13:00Z")
        self.w.push_ops(**{"BLOCKED.md": live})
        self.assertNotIn(("RULING", "ruling"), self.picks().values())


class Switches(Base):
    def test_stop_hold_and_pauses(self):
        self.w.queue(line(" ", "M1.1", "build"), line(" ", "M1.5", "oracle"))
        self.w.push_ops(STOP="")
        self.assertEqual(self.picks(), {})
        self.w.push_ops(STOP=None, HOLD="")
        self.assertEqual(self.picks(), {})
        self.w.push_ops(HOLD=None, **{"STOP-gemini": ""})
        self.assertNotIn("gemini", self.picks())
        self.assertNotIn("sol", self.picks(paused=["sol"]))

    def test_unreadable_ops_fails_closed(self):
        cfg = self.w.cfg()
        unreadable = self.tmp / "not-a-repository"
        unreadable.mkdir()
        cfg["dispatcher_clone"] = str(unreadable)
        d.tick(cfg, dry_run=False)
        self.assertIn("cannot read ops", (self.w.state / "dispatcher.log").read_text(encoding="utf-8"))


class Reassignment(Base):
    def test_absent_named_reviewer_triggers_a_reassignment_wake(self):
        self.w.queue(line("r", "M1.R", "review", reviewer="sol", rev="abc1234"))
        self.assertFalse(any(v[1] == "reassign" for v in self.picks(paused=["sol"]).values()))  # never ran: no evidence
        self.w.push_ops(**{"log/2026-12-04T0700Z-sol.md": "agent: sol"})            # five hours ago
        picks = self.picks()
        self.assertEqual(picks.get("sol"), ("M1.R", "review"))                      # Sol, if free here, reviews
        self.assertFalse(any(v == ("M1.R", "reassign") for v in picks.values()))    # and nobody reassigns it
        self.assertTrue(any(v == ("M1.R", "reassign") for v in self.picks(paused=["sol"]).values()))
        self.w.push_ops(**{"log/2026-12-04T1130Z-sol.md": "agent: sol"})            # Sol ran recently
        self.assertFalse(any(v[1] == "reassign" for v in self.picks().values()))


    def test_no_reassignment_before_the_round_opens(self):
        self.w.push_ops(**{"log/2026-12-04T0700Z-sol.md": "agent: sol"})
        self.w.queue(line("r", "M1.R2a", "review", reviewer="sol", rev="—"))
        self.assertFalse(any(v[1] == "reassign" for v in self.picks(paused=["sol"]).values()))
        self.w.queue(line(" ", "M1.F1.1", "build"), line("r", "M1.R2a", "review", reviewer="sol", rev="abc", after="M1.F1.1"))
        self.assertFalse(any(v[1] == "reassign" for v in self.picks(paused=["sol"]).values()))


class Transition(Base):
    def test_planning_wake_after_merge_and_hold_removed(self):
        self.w.queue(line("x", "M1.1", "build"))
        self.w.git("checkout", "-q", "main")
        self.w.git("merge", "-q", "--no-ff", "origin/m1-book", "-m", "merge M1")
        self.w.git("push", "-q", "origin", "main")
        self.w.git("checkout", "-q", "ops")
        self.w.push_ops(HOLD="")
        self.assertEqual(self.picks(), {})
        self.w.push_ops(HOLD=None)
        self.assertEqual(self.picks()["claude-a"], ("PLAN-after-M1", "plan"))

    def test_planning_after_merged_milestone_branch_is_deleted(self):
        rev = self.w.git("rev-parse", "m1-book").strip()
        self.w.queue(line("x", "M1.1", "build"))
        self.w.git("checkout", "-q", "main")
        self.w.git("merge", "-q", "--no-ff", "origin/m1-book", "-m", "merge M1")
        self.w.git("push", "-q", "origin", "main")
        self.w.git("checkout", "-q", "ops")
        self.w.git("push", "-q", "origin", "--delete", "m1-book")
        self.w.push_ops(HOLD="", **{"held.txt": f"{rev} m1-book 2026-12-04T11:00:00Z\n"})
        self.assertEqual(self.picks(), {})
        self.w.push_ops(HOLD=None)
        self.assertEqual(self.picks()["claude-a"], ("PLAN-after-M1", "plan"))

    def test_deleted_branch_without_merged_gate_revision_does_not_plan(self):
        rev = self.w.git("rev-parse", "m1-book").strip()
        self.w.queue(line("x", "M1.1", "build"))
        self.w.git("push", "-q", "origin", "--delete", "m1-book")
        self.assertNotIn(("PLAN-after-M1", "plan"), self.picks().values())
        # A gate pass on an unmerged revision is not enough.
        self.w.push_ops(**{"held.txt": f"{rev} m1-book 2026-12-04T11:00:00Z\n"})
        self.assertNotIn(("PLAN-after-M1", "plan"), self.picks().values())
        # A matching commit for another milestone is not enough either.
        main = self.w.git("rev-parse", "main").strip()
        self.w.push_ops(**{"held.txt": f"{main} m0-foundation 2026-12-04T11:00:00Z\n"})
        self.assertNotIn(("PLAN-after-M1", "plan"), self.picks().values())

    def test_deleted_branch_uses_latest_gate_revision_only(self):
        self.w.queue(line("x", "M1.1", "build"))
        old = self.w.git("rev-parse", "m1-book").strip()
        self.w.git("checkout", "-q", "main")
        self.w.git("merge", "-q", "--no-ff", "m1-book", "-m", "merge old revision")
        self.w.git("push", "-q", "origin", "main")
        self.w.git("checkout", "-q", "m1-book")
        self.w.commit("newer unmerged revision", "Agent: claude", allow_empty=True)
        new = self.w.git("rev-parse", "HEAD").strip()
        self.w.git("push", "-q", "origin", "m1-book")
        self.w.git("checkout", "-q", "ops")
        self.w.git("push", "-q", "origin", "--delete", "m1-book")
        self.w.push_ops(**{"held.txt": f"{old} m1-book 2026-12-04T10:00:00Z\n"
                                        f"{new} m1-book 2026-12-04T11:00:00Z\n"})
        self.assertNotIn(("PLAN-after-M1", "plan"), self.picks().values())

    def test_no_planning_before_the_merge(self):
        self.w.queue(line("x", "M1.1", "build"))
        self.w.git("checkout", "-q", "m1-book")
        self.w.commit("unmerged", "Agent: claude", allow_empty=True)
        self.w.git("push", "-q", "origin", "m1-book")
        self.w.git("checkout", "-q", "ops")
        self.assertNotIn(("PLAN-after-M1", "plan"), self.picks().values())


class Backoff(Base):
    def test_launch_failure_backs_off_and_alternatives_are_taken(self):
        self.w.queue(line(" ", "M1.1", "build", prefer="claude"), line(" ", "M1.2", "oracle", prefer="claude"))
        from unittest.mock import patch
        cfg = self.w.cfg(terminal="wt")
        # Inject the launch failure: wt may actually be installed on Windows.
        real_popen = subprocess.Popen
        def fail_terminal(args, *a, **kw):
            if args[0] == "wt":
                raise FileNotFoundError("simulated terminal launch failure")
            return real_popen(args, *a, **kw)
        os.environ["ATRA_DISPATCHER_NOW"] = NOW.isoformat()
        try:
            with patch.object(d.subprocess, "Popen", side_effect=fail_terminal):
                d.tick(cfg, dry_run=False)
            self.assertIn("launch FAILED", (self.w.state / "dispatcher.log").read_text(encoding="utf-8"))
            self.assertFalse(d.launching_path(cfg, "claude-a").exists())              # launch withdrawn
            self.assertFalse(d.runner_busy(cfg, "claude-a"))
            picks = self.picks(now=NOW + dt.timedelta(minutes=1))
            self.assertEqual(picks["claude-a"][0], "M1.2")                             # the alternative
            picks = self.picks(now=NOW + dt.timedelta(minutes=6))
            self.assertEqual(picks["claude-a"][0], "M1.1")                             # retried after backoff
        finally:
            os.environ.pop("ATRA_DISPATCHER_NOW", None)

    def test_progress_on_the_line_clears_backoff(self):
        self.w.queue(line(" ", "M1.1", "build"))
        cfg = self.w.cfg()
        c = self.plan()[0][0]
        d.note_wake(cfg, c.runner.name, c, NOW, launched=True)
        self.assertNotIn("M1.1", [v[0] for k, v in self.picks().items() if k == c.runner.name])
        self.w.queue(line(" ", "M1.1", "build", round="1"))
        self.assertEqual(self.picks()[c.runner.name][0], "M1.1")


class RuntimeSettings(Base):
    def test_client_settings_and_secure_default(self):
        cfg = self.w.cfg()
        rs = {r.model: r for r in d.runners(cfg)}
        job = {"prompt": "test", "conversation": None}
        sol = rs["sol"]
        cmd = d.build_command(sol, job, cfg, "new")
        self.assertEqual(cmd[cmd.index("--sandbox") + 1], "workspace-write")
        self.assertIn('approval_policy="never"', cmd)
        sol.conf.update(sandbox="danger-full-access", approval_policy="never", model="chosen-sol", effort="high")
        cmd = d.build_command(sol, job, cfg, "new")
        self.assertEqual(cmd[cmd.index("--sandbox") + 1], "danger-full-access")
        self.assertNotIn("sandbox_workspace_write.network_access=true", cmd)
        self.assertIn('model_reasoning_effort="high"', cmd)
        self.assertIn("chosen-sol", d.requested_settings(sol))
        for name in ("claude", "gemini"):
            runner = rs[name]
            runner.conf.update(model="chosen-model", effort="high")
            cmd = d.build_command(runner, job, cfg, "new")
            self.assertEqual(cmd[cmd.index("--model") + 1], "chosen-model")
            self.assertEqual(cmd[cmd.index("--effort") + 1], "high")
        gemini = rs["gemini"]
        gemini.conf.pop("model"); gemini.conf.pop("effort")
        gemini.conf["extra_args"] = ["--model=old-model", "--effort", "medium"]
        self.assertIn("old-model", d.requested_settings(gemini))
        self.assertIn("medium", d.requested_settings(gemini))

    def test_preflight_read_and_dry_run_push_without_remote_changes(self):
        before = self.w.git("ls-remote", "origin")
        runner = d.Runner("sol", "sol", {"workdir": str(self.w.work), "add_dirs": [str(self.w.clone)]})
        self.assertIsNone(d.git_preflight(runner))
        self.assertEqual(self.w.git("ls-remote", "origin"), before)
        runner.conf["workdir"] = str(self.tmp / "missing")
        self.assertIn("fetch failed", d.git_preflight(runner))

    def test_failed_preflight_prevents_model_launch_and_backs_off_runner(self):
        from unittest.mock import patch
        cfg = self.w.cfg(git_preflight=True)
        token = "test-preflight"
        d.write_json(d.sp(cfg, "jobs", f"sol-{token}.json"),
                     {"title": "test", "task": "M1.5", "prompt": "test", "conversation": None})
        d.create_exclusive(d.launching_path(cfg, "sol"),
                           {"token": token, "created": d.now_utc().isoformat()})
        with patch.object(d, "git_preflight", return_value="authentication failed"), \
                patch.object(d.subprocess, "Popen") as popen:
            self.assertEqual(d.run(cfg, "sol", token), 1)
            popen.assert_not_called()
        self.assertFalse(d.runner_busy(cfg, "sol"))
        runner = next(r for r in d.runners(cfg) if r.name == "sol")
        self.assertTrue(d.preflight_in_backoff(cfg, runner, d.now_utc()))
        self.assertFalse(d.preflight_in_backoff(cfg, runner, d.now_utc() + dt.timedelta(minutes=11)))

    def test_exit_zero_is_not_task_success_and_tab_policy(self):
        from unittest.mock import patch
        self.assertFalse(d.successful_run(0, True, "no published dispatch log", False))
        self.assertFalse(d.successful_run(0, True, "done", False))
        self.assertFalse(d.successful_run(0, False, "done", True))
        self.assertFalse(d.successful_run(1, True, "done", True))
        self.assertFalse(d.successful_run(0, True, "waiting", True))
        self.assertTrue(d.successful_run(0, True, "review approved", True))
        cfg = self.w.cfg(terminal="wt")
        with patch.object(d.sys.stdin, "isatty", return_value=True), patch("builtins.input") as prompt:
            d.wait_for_tab(cfg, True)
            prompt.assert_not_called()
            d.wait_for_tab(cfg, False)
            prompt.assert_called_once()
            prompt.reset_mock()
            d.wait_for_tab(dict(cfg, close_tabs="always"), False)
            prompt.assert_not_called()
            d.wait_for_tab(dict(cfg, close_tabs="never"), True)
            prompt.assert_called_once()

    def test_published_log_needs_queue_progress(self):
        cfg = self.w.cfg()
        self.w.queue(line(" ", "M1.5", "oracle", prefer="sol"))
        snap = self.w.snap(cfg)
        job = {"runner": "sol", "model": "sol", "token": "abc123", "ops": snap.sha, "work": "oracle"}
        self.assertEqual(d.run_evidence(cfg, {}), (None, "incomplete dispatch record", False))
        self.assertEqual(d.run_evidence(cfg, job), (None, "no published dispatch log", False))
        self.w.push_ops(**{"log/2026-12-04T1200Z-sol.md":
                          "agent: sol   runner: sol\ndispatch: abc123\ntask: M1.5 oracle   outcome: done\n"})
        self.assertEqual(d.run_evidence(cfg, job), ("sol:M1.5", "done", False))
        self.w.queue(line("x", "M1.5", "oracle", prefer="sol"))
        self.assertEqual(d.run_evidence(cfg, job), ("sol:M1.5", "done", True))


class MultiTaskEvidence(Base):
    def test_real_multi_task_log_checks_each_named_outcome(self):
        cfg = self.w.cfg()
        self.w.queue(line("r", "M1.4", "build"), line("r", "M1.1", "build"))
        job = {"runner": "sol", "model": "sol", "token": "abc", "ops": self.w.snap(cfg).sha, "work": "review"}
        self.w.queue(line("w", "M1.4", "build"), line("a", "M1.1", "build"))
        self.w.push_ops(**{"BLOCKED.md": "# Blockers\n\n## Closed\n\n- ruling carried out\n",
                          "log/2026-12-04T0900Z-sol.md":
                          "dispatch: abc\ntask: M1.4 review round 0; rulings 24 and 26; M1.1 review round 1   "
                          "outcome: M1.4 waiting; rulings done; M1.1 review approved\n"})
        key, outcome, progress = d.run_evidence(cfg, job)
        self.assertEqual((key, outcome, progress), ("sol:review:M1.1", "review approved", True))
        self.assertTrue(d.successful_run(0, True, outcome, progress))
        self.assertFalse(d.successful_run(1, True, outcome, progress))

    def test_ruling_wake_followed_by_actual_review(self):
        cfg = self.w.cfg()
        self.w.queue(line("r", "M1.AK", "amend"))
        job = {"runner": "sol", "model": "sol", "token": "abc", "ops": self.w.snap(cfg).sha, "work": "ruling"}
        self.w.queue(line("f", "M1.AK", "amend"))
        self.w.push_ops(**{"log/2026-12-04T0912Z-sol.md":
                          "dispatch: abc\ntask: rulings 21, 22, 23 and 27, then M1.AK amend review round 0   outcome: findings\n"})
        self.assertEqual(d.run_evidence(cfg, job), ("sol:review:M1.AK", "findings", True))

    def test_ambiguous_or_unverified_outcomes_do_not_close(self):
        cfg = self.w.cfg()
        self.w.queue(line("r", "M1.4", "build"), line("r", "M1.1", "build"))
        job = {"runner": "sol", "model": "sol", "token": "abc", "ops": self.w.snap(cfg).sha, "work": "review"}
        self.w.queue(line("w", "M1.4", "build"), line("a", "M1.1", "build"))
        snap = self.w.snap(cfg)
        for outcome in ("M1.4 waiting; M1.1 lease lost",
                        "M1.1 review approved; M1.4 unknown", "M1.9 review approved"):
            with self.subTest(outcome=outcome):
                _, status, progress = d.published_evidence(cfg, job, snap,
                    "task: M1.4 review; M1.1 review   outcome: " + outcome)
                self.assertFalse(d.successful_run(0, True, status, progress))
        self.assertEqual(d.published_evidence(cfg, job, snap,
                         "task: M1.1 review   outcome: waiting"), ("sol:review:M1.1", "waiting", True))


    def test_aggregate_done_from_claude_real_log(self):
        cfg = self.w.cfg()
        ids = ["M1.ASR", "M1.AO", "M1.AK", "M1.AP", "M1.21o", "M1.AQ", "M1.AW"]
        self.w.queue(*(line("a", tid, "amend") for tid in ids))
        job = {"runner": "claude-a", "model": "claude", "token": "abc",
               "ops": self.w.snap(cfg).sha, "work": "merge"}
        body = ("dispatch: abc\ntask: M1.ASR, M1.AO and M1.AK amend (merges); "
                "M1.AK, M1.AP and M1.21o findings; M1.AQ findings (waiting); "
                "M1.AW amend (drafted)   outcome: done\n")
        self.w.push_ops(**{"log/2026-12-04T1114Z-claude.md": body})
        self.assertEqual(d.run_evidence(cfg, job), (None, "done", False))
        self.w.queue(*(line(state, tid, "amend") for tid, state in zip(ids, "xxxrrwr")))
        self.assertEqual(d.run_evidence(cfg, job), (None, "done", True))
        self.assertTrue(d.successful_run(0, True, "done", True))

    def test_claude_b_real_log_with_bare_outcome_list(self):
        cfg = self.w.cfg()
        self.w.queue(line("f", "M1.28", "build"), line("r", "M1.8", "build"))
        job = {"runner": "claude-b", "model": "claude", "token": "84aa131937ba",
               "ops": self.w.snap(cfg).sha, "work": "ruling"}
        body = ("agent: claude   runner: claude-b\n"
                "dispatch: 84aa131937ba\n"
                "task: rulings #38, #40, #43 carried; M1.28 findings (build); "
                "M1.8 round 2 review   outcome: done; review approved\n")
        self.w.push_ops(**{"log/2026-12-04T1810Z-claude.md": body})
        self.assertFalse(d.successful_run(0, True, *d.run_evidence(cfg, job)[1:]))
        self.w.queue(line("r", "M1.28", "build"), line("a", "M1.8", "build"))
        self.assertEqual(d.run_evidence(cfg, job), (None, "review approved", True))
        self.assertTrue(d.successful_run(0, True, *d.run_evidence(cfg, job)[1:]))
        snap = self.w.snap(cfg)
        for outcomes in ("done; findings", "waiting; done", "done; M1.8 review approved",
                         "M1.28 done; review approved", "review approved; done"):
            with self.subTest(outcomes=outcomes):
                evidence = d.published_evidence(cfg, job, snap, body.replace("done; review approved", outcomes))
                self.assertTrue(d.successful_run(0, True, *evidence[1:]))
                self.assertIsNone(evidence[0])
        for outcomes in ("done; failed", "done; lease lost", "done; idle", "done; not approved",
                         "done; M1.9 review approved", "waiting; waiting"):
            with self.subTest(outcomes=outcomes):
                evidence = d.published_evidence(cfg, job, snap, body.replace("done; review approved", outcomes))
                self.assertFalse(d.successful_run(0, True, *evidence[1:]))

    def test_outcome_lists_require_real_progress(self):
        cfg = self.w.cfg()
        self.w.queue(line("r", "M1.8", "build"))
        job = {"runner": "claude-b", "model": "claude", "token": "abc",
               "ops": self.w.snap(cfg).sha, "work": "review"}
        self.w.queue(line("r", "M1.8", "build", by="claude-b", lease="2026-12-04T12:50Z"))
        snap = self.w.snap(cfg)
        for outcomes in ("done", "done; review approved", "M1.8 review approved", "done; M1.8 review approved"):
            with self.subTest(outcomes=outcomes):
                evidence = d.published_evidence(cfg, job, snap, "task: M1.8 review   outcome: " + outcomes)
                self.assertFalse(d.successful_run(0, True, *evidence[1:]))

    def test_aggregate_claim_only_is_not_progress(self):
        cfg = self.w.cfg()
        self.w.queue(line("r", "M1.1", "build"), line("r", "M1.2", "build"))
        job = {"runner": "sol", "model": "sol", "token": "abc",
               "ops": self.w.snap(cfg).sha, "work": "review"}
        self.w.queue(line("r", "M1.1", "build", by="sol", lease="2026-12-04T12:50Z"),
                     line("r", "M1.2", "build"))
        snap = self.w.snap(cfg)
        self.assertEqual(d.published_evidence(cfg, job, snap,
                         "task: M1.1 review; M1.2 review   outcome: done"), (None, "done", False))

    def test_idle_requires_explicit_log_and_clean_exit(self):
        cfg = self.w.cfg()
        self.w.queue(line(" ", "M1.1", "oracle"))
        job = {"runner": "sol", "model": "sol", "token": "abc",
               "ops": self.w.snap(cfg).sha, "work": "oracle"}
        self.w.push_ops(**{"log/2026-12-04T1114Z-sol.md":
                          "dispatch: abc\ntask: idle   outcome: idle\n"})
        snap = self.w.snap(cfg)
        self.assertEqual(d.run_evidence(cfg, job), (None, "idle", False))
        self.assertTrue(d.successful_run(0, True, "idle", False))
        self.assertFalse(d.successful_run(1, True, "idle", False))
        self.assertFalse(d.successful_run(0, False, "idle", False))
        self.assertFalse(d.successful_run(0, True, "idle", False, ("usage limit", None)))
        for body in ("dispatch: abc", "task: idle", "task: idle   outcome: done",
                     "task: M1.1 oracle   outcome: idle"):
            _, outcome, progress = d.published_evidence(cfg, job, snap, body)
            self.assertFalse(d.successful_run(0, True, outcome, progress))


class StructuredResults(Base):
    def setUp(self):
        super().setUp()
        self.w.queue(line("a", "M1.AH", "amend"), line(" ", "M1.ADI", "amend"))
        self.cfg = self.w.cfg()
        self.job = {"runner": "claude-b", "model": "claude", "token": "0712f30778da",
                    "ops": self.w.snap(self.cfg).sha, "work": "merge"}
        self.rows = [{"task": "M1.AH", "work": "merge", "outcome": "done"},
                     {"task": "M1.ADI", "work": "amend", "outcome": "review_pending"}]

    def body(self, rows):
        return ("agent: claude   runner: claude-b\ndispatch: 0712f30778da\n"
                "task: M1.AH amend (merge); then M1.ADI amend (delegated, draft)   "
                "outcome: done (M1.AH); waiting for review (M1.ADI)\n"
                "results: " + json.dumps({"version": 1, "results": rows}) + "\n")

    def advance(self):
        self.w.queue(line("x", "M1.AH", "amend"),
                     line("r", "M1.ADI", "amend", sha="fc4e240"))
        return self.w.snap(self.cfg)

    def test_real_claude_b_log_and_structured_results(self):
        snap = self.advance()
        body = self.body(self.rows)
        self.w.push_ops(**{"log/2026-12-04T2259Z-claude.md": body})
        expected = ("claude-b:M1.ADI", "done", True)
        self.assertEqual(d.run_evidence(self.cfg, self.job), expected)
        self.assertEqual(d.published_evidence(self.cfg, self.job, snap, body.split("results:")[0]), expected)
        self.assertTrue(d.successful_run(0, True, *expected[1:]))

    def test_malformed_or_duplicate_results_do_not_fall_back_to_successful_prose(self):
        snap = self.advance()
        body = self.body(self.rows)
        for invalid in (body + "results: {}\n", body.replace('"version": 1', '"version": true'),
                        body.replace('"version": 1', '"version": 2'),
                        body.replace('"version": 1', '"version": 2, "version": 1'),
                        self.body(self.rows + [self.rows[0]]),
                        body.replace("runner: claude-b", "runner: claude-a"),
                        body.replace('"work": "merge"', '"work": "guess"'),
                        body.replace('"outcome": "done"', '"outcome": "probably done"'),
                        body.split("results:")[0] + "results: invalid\n"):
            with self.subTest(invalid=invalid):
                self.assertEqual(d.published_evidence(self.cfg, self.job, snap, invalid),
                                 (None, "invalid structured results", False))

    def test_result_requires_substantive_progress_and_review_revision(self):
        self.w.queue(line("a", "M1.AH", "amend", by="claude-b", lease="2026-12-04T12:50Z"),
                     line("r", "M1.ADI", "amend"))
        snap = self.w.snap(self.cfg)
        self.assertFalse(d.published_evidence(self.cfg, self.job, snap, self.body(self.rows))[2])
        self.w.queue(line("x", "M1.AH", "amend"), line("r", "M1.ADI", "amend"))
        self.assertFalse(d.published_evidence(self.cfg, self.job, self.w.snap(self.cfg), self.body(self.rows))[2])

    def test_idle_waiting_and_failed_results(self):
        snap = self.advance()
        idle = self.body([{"task": "idle", "work": "idle", "outcome": "idle"}])
        self.assertEqual(d.published_evidence(self.cfg, self.job, snap, idle), (None, "idle", False))
        waiting = self.body([{"task": "M1.ADI", "work": "amend", "outcome": "waiting"}])
        self.assertEqual(d.published_evidence(self.cfg, self.job, snap, waiting), (None, "waiting", False))
        for failure in ("failed", "lease_lost"):
            rows = [self.rows[0], dict(self.rows[1], outcome=failure)]
            result = d.published_evidence(self.cfg, self.job, snap, self.body(rows))
            self.assertFalse(d.successful_run(0, True, *result[1:]))


class CheckpointClaims(Base):
    def test_claim_is_actual_not_predicted_and_cached_when_offline(self):
        cfg = self.w.cfg()
        self.w.queue(line(" ", "M1.1", "oracle"), line(" ", "M1.2", "oracle"))
        job = {"runner": "sol", "task": "M1.1", "ops": self.w.snap(cfg).sha, "token": "abcdef012345"}
        claim = line(" ", "M1.2", "oracle", by="sol", lease="2026-12-04T12:50Z")
        self.w.queue(line(" ", "M1.1", "oracle"), claim)
        snap = self.w.snap(cfg)
        claims = d.checkpoint_claims(job, snap, NOW, final=True)
        self.assertEqual([t.id for t in claims], ["M1.2"])
        d.cache_checkpoint_claims(cfg, job, snap, claims)
        cached, milestone = d.cached_checkpoint_claims(cfg, job, NOW)
        self.assertEqual([t.line for t in cached], [claim])
        self.assertEqual(milestone, "m1-book")
        self.w.queue(line(" ", "M1.1", "oracle"), line(" ", "M1.2", "oracle", by="gemini",
                     lease="2026-12-04T13:50Z"))
        self.assertEqual(d.checkpoint_claims(job, self.w.snap(cfg), NOW, final=True), [])

    def test_offline_final_checkpoint_saves_only_verified_task(self):
        from unittest.mock import patch
        cfg = self.w.cfg(recovery_enabled=True, recovery_publish=True)
        self.w.queue(line(" ", "M1.1", "oracle"))
        job = {"runner": "sol", "task": "M1.1", "ops": self.w.snap(cfg).sha, "token": "abcdef012345"}
        self.w.queue(line(" ", "M1.1", "oracle", by="sol", lease="2026-12-04T12:50Z"))
        snap = self.w.snap(cfg)
        d.cache_checkpoint_claims(cfg, job, snap, d.checkpoint_claims(job, snap, NOW, final=True))
        self.w.git("switch", "-qc", "t/M1.1", "m1-book")
        self.w.git("update-ref", "refs/remotes/origin/main", "main")
        self.w.git("remote", "set-url", "origin", "https://github.com/alexjmarshall/atra-zero.git")
        (self.w.work / "test").mkdir(exist_ok=True)
        (self.w.work / "test" / "part.ts").write_text("export const partial = true;\n", encoding="utf-8")
        runner = d.Runner("sol", "sol", {"workdir": str(self.w.work), "add_dirs": []})
        with patch.object(d, "recovery_snapshot", side_effect=d.recovery.RecoveryError("offline")), \
                patch.object(d.recovery, "publish") as publish:
            d.checkpoint_pass(cfg, runner, job, NOW, "chat-id", final=True, budget=30)
            publish.assert_not_called()
        folders = d.recovery.pending(Path(cfg["state_dir"]), "sol")
        self.assertEqual(len(folders), 1)
        self.assertEqual(folders[0].parent.parent.name, "M1.1")
        self.assertIn("test/part.ts", self.w.git("status", "--porcelain", "--untracked-files=all"))

    def test_sequential_registrations_for_same_ops_worktree_are_order_independent(self):
        from unittest.mock import patch
        os.environ["ATRA_DISPATCHER_NOW"] = NOW.isoformat()
        cfg = self.w.cfg(recovery_enabled=True, recovery_publish=False)
        first, second = "M1.2", "M1.10"
        self.w.queue(line("r", first, "review"), line("r", second, "review"))
        token = "abcdef012345"
        job = {"runner": "sol", "task": first, "ops": self.w.snap(cfg).sha, "token": token}
        d.write_json(d.sp(cfg, "jobs", f"sol-{token}.json"), job)
        d.write_json(d.exec_path(cfg, "sol"), {"token": token, "started": NOW.isoformat()})

        # Use a separate ops clone for both reviews, leaving the fixture's
        # queue-publishing clone and dispatcher clone on their local origin.
        worktree = self.tmp / "review-clone"
        sh(self.tmp, "git", "clone", "-q", "-b", "ops", str(self.w.origin), str(worktree))
        sh(worktree, "git", "remote", "set-url", "origin",
           "https://github.com/alexjmarshall/atra-zero.git")
        cfg["models"]["sol"]["workdir"] = str(worktree)
        runner = next(r for r in d.runners(cfg) if r.name == "sol")
        reviews = worktree / "reviews"
        reviews.mkdir()
        state = Path(cfg["state_dir"])
        registry = state / "recovery-registrations" / "sol" / token

        def register(tid):
            self.assertEqual(d.register_checkpoint(cfg, ["sol", token, tid, str(worktree)]), 0)

        def folder_for(tid):
            folders = [p for p in d.recovery.pending(state, "sol")
                       if p.parent.parent.name == tid]
            self.assertEqual(len(folders), 1, f"missing or duplicate recovery for {tid}")
            return folders[0]

        def snapshot_value(tid):
            folder = folder_for(tid)
            meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
            return meta["sha"], sh(folder / "objects.git", "git", "show",
                                   f"{meta['sha']}:payload/reviews/{tid}-notes.md")

        claim = lambda tid, lease: line("r", tid, "review", by="sol", lease=lease)
        self.w.queue(claim(first, "2026-12-04T12:50Z"), line("r", second, "review"))
        register(first)
        (reviews / f"{first}-notes.md").write_text("first review\n", encoding="utf-8")
        d.checkpoint_pass(cfg, runner, job, NOW, "chat", budget=45)
        first_sha, first_value = snapshot_value(first)
        self.assertEqual(first_value, "first review\n")

        self.w.queue(line("x", first, "review"), claim(second, "2026-12-04T12:50Z"))
        register(second)
        self.assertEqual(len(list(registry.glob("*.json"))), 2)
        real_glob = Path.glob

        for reverse in (False, True):
            with self.subTest(reverse=reverse):
                def ordered_glob(path, pattern):
                    entries = real_glob(path, pattern)
                    if path == registry and pattern == "*.json":
                        return iter(sorted(entries, reverse=reverse))
                    return entries
                # Force both possible enumeration orders, not OS-dependent luck.
                value = f"second review {reverse}\n"
                (reviews / f"{second}-notes.md").write_text(value, encoding="utf-8")
                with patch.object(Path, "glob", ordered_glob):
                    d.checkpoint_pass(cfg, runner, job, NOW, "chat", budget=45)
                second_sha, second_value = snapshot_value(second)
                self.assertEqual(second_value, value)
                self.assertEqual(snapshot_value(first), (first_sha, first_value))

        # A stale registration is still not authority for a new claim.
        self.w.queue(line("x", first, "review"), claim(second, "2026-12-04T13:00Z"))
        (reviews / f"{second}-notes.md").write_text("new lease, not yet registered\n", encoding="utf-8")
        d.checkpoint_pass(cfg, runner, job, NOW, "chat", budget=45)
        self.assertEqual(snapshot_value(second), (second_sha, second_value))
        register(second)
        d.checkpoint_pass(cfg, runner, job, NOW, "chat", budget=45)
        self.assertEqual(snapshot_value(second)[1], "new lease, not yet registered\n")

    def test_recovered_authors_are_not_eligible_to_review(self):
        cfg = self.w.cfg()
        self.w.queue(line("r", "M1.1", "build", prefer="gemini"))
        self.w.task_branch("M1.1", "Agent: gemini\nRunner: gemini\nRecovered-From-Runner: claude-b")
        snap = self.w.snap(cfg)
        task = next(t for t in d.parse_queue(snap.queue) if t.id == "M1.1")
        self.assertEqual(d.task_authors(cfg, task, "m1-book"), {"gemini", "claude-b"})


    def test_malformed_recovery_provenance_prevents_reviewer_wakes(self):
        cfg = self.w.cfg()
        self.w.queue(line("r", "M1.1", "build", prefer="gemini"))
        for bad in (" Recovered-From-Runner: claude-b", "Recovered-From-Runners: claude-b",
                    "Recovered_From_Runner: claude-b", "Recovered From Runner: claude-b",
                    "Recovered-From-Runner: bogus", "Recovered-From-Runner: sol extra",
                    "Recovered-From-Runner:", "Recovered-From-Runner: ſol"):
            with self.subTest(bad=bad):
                self.w.task_branch("M1.1", "Agent: gemini\nRunner: gemini\n" + bad)
                snap = self.w.snap(cfg)
                task = next(t for t in d.parse_queue(snap.queue) if t.id == "M1.1")
                ids = d.task_authors(cfg, task, "m1-book")
                self.assertTrue(set(d.MODELS).issubset(ids), ids)
                self.assertTrue(all(d.wrote(ids, runner) for runner in d.runners(cfg)))

    def test_remember_claim_fetch_stops_at_its_deadline(self):
        import socket
        cfg = self.w.cfg()
        self.w.queue(line(" ", "M1.1", "oracle"))
        job = {"runner": "sol", "ops": self.w.snap(cfg).sha, "token": "abcdef012345"}
        self.w.queue(line(" ", "M1.1", "oracle", by="sol", lease="2026-12-04T12:50Z"))

        # A remote that accepts the connection and never answers: git waits in its
        # git-remote-http child, which a plain subprocess timeout leaves running.
        origin = self.w.origin.as_posix()
        server = socket.create_server(("127.0.0.1", 0))
        self.addCleanup(server.close)
        sh(self.w.clone, "git", "remote", "set-url", "origin",
           f"http://127.0.0.1:{server.getsockname()[1]}/stalled.git")
        server.settimeout(20)
        accepted = []

        def stall():
            try:
                accepted.append(server.accept()[0])
                time.sleep(20)  # bounds the test itself if the deadline is not kept
            except OSError:
                pass
            finally:
                for connection in accepted:
                    connection.close()
        threading.Thread(target=stall, daemon=True).start()
        start = time.monotonic()
        self.assertFalse(d.remember_claim(cfg, job, "chat", NOW, deadline=start + 4))
        self.assertLess(time.monotonic() - start, 9)
        self.assertTrue(accepted, "git must actually have reached the stalled remote")

        # The same call, with a working remote, still finds the claim by itself.
        sh(self.w.clone, "git", "remote", "set-url", "origin", origin)
        self.assertTrue(d.remember_claim(cfg, job, "chat", NOW))
        self.assertIn("M1.1", d.interrupted_records(cfg, "sol"))

    def test_checkpoint_claim_read_obeys_pass_deadline(self):
        from unittest.mock import patch
        cfg = self.w.cfg()
        self.w.queue(line(" ", "M1.1", "oracle"))
        snap = self.w.snap(cfg)
        job = {"runner": "sol", "task": "M1.1", "ops": snap.sha, "token": "abcdef012345"}
        deadline = time.monotonic() - 1
        with patch.object(d, "git", side_effect=AssertionError("unbounded git must not run")):
            with self.assertRaisesRegex(d.recovery.RecoveryError, "budget expired"):
                d.checkpoint_claims(job, snap, NOW, deadline=deadline)


class UsageRecovery(Base):
    def test_structured_limits_and_reset_times(self):
        stamp = int((NOW + dt.timedelta(hours=3)).timestamp())
        def event(model, data):
            return d.provider_signal(model, json.dumps(data), NOW)
        self.assertEqual(event("claude", {"type": "rate_limit_event", "rate_limit_info":
                         {"status": "rejected", "resetsAt": stamp}}),
                         ("usage limit", NOW + dt.timedelta(hours=3)))
        for status in ("allowed", "allowed_warning"):
            self.assertIsNone(event("claude", {"type": "rate_limit_event", "rate_limit_info":
                              {"status": status, "resetsAt": stamp}}))
        self.assertIsNone(event("claude", {"type": "rate_limit_event", "rate_limit_info":
                          {"status": "rejected", "isUsingOverage": True, "resetsAt": stamp}}))
        self.assertEqual(event("sol", {"type": "turn.failed", "error":
                         {"type": "usage_limit_reached", "resets_at": stamp}}),
                         ("usage limit", NOW + dt.timedelta(hours=3)))
        self.assertEqual(event("sol", {"type": "error", "message": "HTTP 429 rate limit"}),
                         ("usage limit", None))
        self.assertEqual(event("sol", {"type": "error", "message": "Usage limit reached. Retry at 2026-12-04T15:00:00Z"}),
                         ("usage limit", NOW + dt.timedelta(hours=3)))
        self.assertEqual(event("claude", {"type": "assistant", "error": "authentication_failed",
                         "api_error_params": {"error": "authentication_error"}}),
                         ("authentication failure", None))
        self.assertIsNone(event("sol", {"type": "item.completed", "item":
                          {"type": "command_execution", "aggregated_output": "HTTP 429 rate limit"}}))
        self.assertIsNone(event("claude", {"type": "assistant", "message":
                          {"content": [{"type": "text", "text": "You've hit your limit"}]}}))
        self.assertIsNone(d.reset_time("2026-12-04T15:00:00", NOW))

    def test_runner_cooldown_is_persistent_and_independent(self):
        cfg = self.w.cfg()
        self.w.queue(line(" ", "M1.1", "build"), line(" ", "M1.2", "oracle", prefer="sol"))
        first = d.remember_cooldown(cfg, "sol", "usage limit", None, NOW)
        self.assertEqual(dt.datetime.fromisoformat(first["until"]), NOW + dt.timedelta(minutes=15))
        self.assertNotIn("sol", self.picks(now=NOW))
        self.assertIn("claude-a", self.picks(now=NOW))
        self.assertIsNone(d.active_cooldown(self.w.cfg(), "sol", NOW + dt.timedelta(minutes=16)))
        second = d.remember_cooldown(cfg, "sol", "usage limit", None, NOW + dt.timedelta(minutes=16))
        self.assertEqual(dt.datetime.fromisoformat(second["until"]), NOW + dt.timedelta(minutes=46))
        reset = NOW + dt.timedelta(days=4)
        record = d.remember_cooldown(cfg, "sol", "usage limit", reset, NOW)
        self.assertEqual(dt.datetime.fromisoformat(record["until"]), reset + dt.timedelta(seconds=30))
        d.remember_cooldown(cfg, "sol", "authentication failure", None, NOW)
        self.assertIsNotNone(d.active_cooldown(cfg, "sol", NOW + dt.timedelta(days=60)))
        self.assertEqual(d.cooldown_command(cfg, ["sol", "clear"]), 1)
        self.assertEqual(d.cooldown_command(dict(cfg, paused=["sol"]), ["sol", "clear"]), 0)
        self.assertIsNone(d.active_cooldown(cfg, "sol", NOW))

    def test_actual_claim_recovers_only_unchanged_eligible_work(self):
        cfg = self.w.cfg()
        self.w.queue(line(" ", "M1.1", "oracle", prefer="sol"),
                     line(" ", "M1.2", "oracle", prefer="sol"))
        snap = self.w.snap(cfg)
        job = {"runner": "sol", "task": "M1.1", "ops": snap.sha, "token": "test"}
        self.assertFalse(d.remember_claim(cfg, job, "chat", NOW, snap))
        claimed = line(" ", "M1.2", "oracle", prefer="sol", by="sol", lease="2026-12-04T12:50Z")
        self.w.queue(line(" ", "M1.1", "oracle", prefer="sol"), claimed)
        snap = self.w.snap(cfg)
        self.assertTrue(d.remember_claim(cfg, job, "chat", NOW, snap))
        self.assertNotIn("sol:M1.1", d.sessions(cfg, "sol"))
        self.assertNotEqual(self.picks(now=NOW).get("sol"), ("M1.2", "oracle"))
        wakes, _ = self.plan(now=NOW + dt.timedelta(minutes=51), paused=["claude", "gemini"])
        self.assertEqual(wakes[0].task.id, "M1.2")
        self.assertEqual(d.conversation_for(cfg, wakes[0]), "chat")
        d.save_session(cfg, "sol", "sol:M1.2", "chat")
        self.w.queue(line(" ", "M1.1", "oracle", prefer="sol"),
                     line(" ", "M1.2", "oracle", prefer="sol", by="gemini", lease="2026-12-04T13:40Z"))
        snap = self.w.snap(cfg)
        runner = next(r for r in d.runners(cfg) if r.name == "sol")
        later = d.candidates(cfg, snap, [runner], NOW + dt.timedelta(hours=2))["sol"]
        c = next(c for c in later if c.task.id == "M1.2")
        self.assertIsNone(d.conversation_for(cfg, c))

    def test_ambiguous_claims_remain_unconfirmed(self):
        cfg = self.w.cfg()
        self.w.queue(line(" ", "M1.1", "oracle"), line(" ", "M1.2", "oracle"))
        job = {"runner": "sol", "ops": self.w.snap(cfg).sha, "token": "test"}
        self.w.queue(line(" ", "M1.1", "oracle", by="sol", lease="2026-12-04T12:50Z"),
                     line(" ", "M1.2", "oracle", by="sol", lease="2026-12-04T12:51Z"))
        self.assertFalse(d.remember_claim(cfg, job, "chat", NOW, self.w.snap(cfg)))
        self.assertEqual(d.interrupted_records(cfg, "sol"), {})

    def test_limit_exit_without_log_keeps_actual_claim_and_cools_runner(self):
        origin = str(self.w.origin)
        self.w.fake("sol", f"""
            import datetime as dt, json, os, subprocess, tempfile
            print('{{"type":"thread.started","thread_id":"th-limit"}}', flush=True)
            w = tempfile.mkdtemp(dir={str(self.tmp)!r})
            r = lambda *a: subprocess.run(a, cwd=w, check=True, capture_output=True)
            r("git", "clone", "-q", "-b", "ops", {origin!r}, ".")
            r("git", "config", "user.email", "s@s"); r("git", "config", "user.name", "Sol")
            from pathlib import Path
            p = Path(w) / "QUEUE.md"
            lease = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=50)).strftime("%Y-%m-%dT%H:%MZ")
            p.write_text(p.read_text(encoding="utf-8").replace("by — · lease —", "by sol · lease " + lease), encoding="utf-8")
            r("git", "add", "QUEUE.md"); r("git", "commit", "-q", "-m", "claim"); r("git", "push", "-q", "origin", "ops")
            print(json.dumps({{"type":"error","message":"usage_limit_reached"}}), flush=True)
        """)
        self.w.queue(line(" ", "M1.5", "oracle", prefer="sol"))
        conf = json.loads(self.w.cfg_path.read_text(encoding="utf-8"))
        conf["models"] = {"sol": conf["models"]["sol"]}
        self.w.cfg_path.write_text(json.dumps(conf), encoding="utf-8")
        cfg = self.w.cfg()
        d.tick(cfg, dry_run=False)
        self.assertFalse(d.runner_busy(cfg, "sol"))
        self.assertEqual(d.cooldown_record(cfg, "sol")["reason"], "usage limit")
        self.assertEqual(d.interrupted_records(cfg, "sol")["M1.5"]["conversation"], "th-limit")
        self.assertNotIn("sol:M1.5", d.sessions(cfg, "sol"))
        self.assertEqual(self.picks(now=d.now_utc()), {})


class Processes(Base):
    def test_hard_timeout_with_stdout_held_open_kills_descendants(self):
        marker = self.tmp / "grandchild.pid"
        self.w.fake("sol", f"""
            import subprocess, sys, time
            p = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])          # inherits stdout and keeps it open
            open({str(marker)!r}, "w").write(str(p.pid))
            print('{{"type":"thread.started","thread_id":"th-1"}}', flush=True)
            time.sleep(60)
        """)
        self.w.queue(line(" ", "M1.5", "oracle", prefer="sol"))
        conf = json.loads(self.w.cfg_path.read_text(encoding="utf-8"))
        conf["run_timeout_seconds"] = 3          # the run reads its configuration from disk
        conf["models"] = {"sol": conf["models"]["sol"]}
        self.w.cfg_path.write_text(json.dumps(conf))
        cfg = self.w.cfg()
        t0 = time.monotonic()
        d.tick(cfg, dry_run=False)
        self.assertLess(time.monotonic() - t0, 60)
        self.assertFalse(d.pid_alive(int(marker.read_text(encoding="utf-8"))))
        self.assertFalse(d.runner_busy(cfg, "sol"))
        self.assertEqual(list(d.sessions(cfg, "sol").values()), ["th-1"])           # recorded on first sight
        self.assertNotIn("sol:M1.5", d.sessions(cfg, "sol"))                        # but not filed: no log confirmed it

    def test_exclusive_creation_is_atomic_and_never_empty(self):
        cfg = self.w.cfg()
        p = d.launching_path(cfg, "claude-a")
        import concurrent.futures as cf
        with cf.ThreadPoolExecutor(16) as ex:
            wins = list(ex.map(lambda i: d.create_exclusive(p, {"token": str(i), "created": NOW.isoformat()}), range(64)))
        self.assertEqual(sum(wins), 1)
        self.assertTrue(json.loads(p.read_text(encoding="utf-8"))["token"])                         # content present from the start

    def test_overlapping_ticks_and_held_runner_locks(self):
        cfg = self.w.cfg()
        held = d.OsLock(d.sp(cfg, "tick.lock"))
        self.assertTrue(held.acquire())
        d.tick(cfg, dry_run=True)
        self.assertIn("another tick is running", (self.w.state / "dispatcher.log").read_text(encoding="utf-8"))
        held.release()
        run_lock = d.OsLock(d.lock_path(cfg, "sol"))
        self.assertTrue(run_lock.acquire())
        self.assertTrue(d.runner_busy(cfg, "sol"))                                  # a live run holds it
        run_lock.release()
        self.assertFalse(d.runner_busy(cfg, "sol"))                                 # and the system frees it

    def test_os_lock_dies_with_its_process(self):
        cfg = self.w.cfg()
        path = d.lock_path(cfg, "gemini")
        holder = subprocess.Popen([sys.executable, "-c", f"import sys; sys.path.insert(0, {str(Path(d.__file__).parent)!r}); "
                                   f"import dispatcher as d, pathlib, time; l = d.OsLock(pathlib.Path({str(path)!r})); "
                                   "l.acquire(); print('held', flush=True); time.sleep(60)"], stdout=subprocess.PIPE, text=True)
        try:
            self.assertEqual(holder.stdout.readline().strip(), "held")
            self.assertTrue(d.runner_busy(cfg, "gemini"))
            holder.kill()
            holder.wait(timeout=10)
            self.assertFalse(d.runner_busy(cfg, "gemini"))
        finally:
            if holder.poll() is None:
                holder.kill()
                holder.wait(timeout=10)
            holder.stdout.close()                              # no stale lock to judge

    def test_launch_window_and_dry_runs_change_nothing(self):
        cfg = self.w.cfg()
        p = d.launching_path(cfg, "sol")
        d.create_exclusive(p, {"token": "t", "created": d.now_utc().isoformat()})
        self.assertTrue(d.runner_busy(cfg, "sol"))                                  # just launched
        p.unlink()
        d.create_exclusive(p, {"token": "t", "created": (d.now_utc() - dt.timedelta(minutes=10)).isoformat()})
        self.w.queue(line(" ", "M1.5", "oracle"))
        d.tick(cfg, dry_run=True)
        self.assertTrue(p.exists())                                                 # a dry run removes nothing
        self.assertFalse(d.runner_busy(cfg, "sol"))                                 # a real tick clears a dead launch
        self.assertFalse(p.exists())

    def test_failed_termination_quarantines_the_runner(self):
        cfg = self.w.cfg(kill_confirm_seconds=1)
        from unittest.mock import Mock, patch
        if d.IS_WINDOWS:
            # A live job that refuses termination (do not mock Windows as POSIX).
            job = Mock(handle=1, assigned=True)
            job.active.return_value = 1
            self.assertFalse(d.stop_execution(cfg, 123, set(), job))
            job.terminate.assert_called()
        else:
            proc = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"],
                                    start_new_session=True)
            try:
                with patch.object(d, "kill_tree"):
                    self.assertFalse(d.stop_execution(cfg, proc.pid, set()))
            finally:
                proc.kill()
                proc.wait(timeout=10)
        d.quarantine(cfg, "sol", None, set(), "test")
        self.assertTrue(d.runner_busy(cfg, "sol"))
        self.w.queue(line(" ", "M1.5", "oracle"))
        wakes, notes = self.plan()
        self.assertNotIn("sol", [w.runner.name for w in wakes])
        self.assertTrue(any("QUARANTINED" in n for n in notes))

    def test_a_dead_wrapper_fences_its_runner_without_killing_stale_pid(self):
        marker = self.tmp / "model.pid"
        self.w.fake("sol", f"""
            import os, subprocess, sys, time
            child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])                 # the model's own work
            open({str(marker)!r}, "w").write(f"{{os.getpid()}} {{child.pid}}")
            print('{{"type":"thread.started","thread_id":"th-w"}}', flush=True)
            time.sleep(60)
        """)
        self.w.queue(line(" ", "M1.5", "oracle", prefer="sol"))
        conf = json.loads(self.w.cfg_path.read_text(encoding="utf-8"))
        conf["models"] = {"sol": conf["models"]["sol"]}
        conf["terminal"] = "spawn"
        self.w.cfg_path.write_text(json.dumps(conf))
        cfg = self.w.cfg()
        # Start exactly the normal spawned wrapper, but retain its Popen handle
        # to terminate and reap it safely on either platform.
        from unittest.mock import patch
        real_popen = subprocess.Popen
        wrappers = []
        def capture_wrapper(args, *a, **kw):
            proc = real_popen(args, *a, **kw)
            if len(args) > 2 and args[1] == str(Path(d.__file__).resolve()) and args[2] == "run":
                wrappers.append(proc)
            return proc
        model_pid = None
        try:
            with patch.object(d.subprocess, "Popen", side_effect=capture_wrapper):
                d.tick(cfg, dry_run=False)
            self.assertEqual(len(wrappers), 1)
            wrapper = wrappers[0]
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline and not marker.exists() and wrapper.poll() is None:
                time.sleep(0.2)
            self.assertTrue(marker.exists(), "fake model never started")
            model_pid, work_pid = map(int, marker.read_text(encoding="utf-8").split())
            record = json.loads(d.exec_path(cfg, "sol").read_text(encoding="utf-8"))
            self.assertEqual(record["wrapper"], wrapper.pid)
            wrapper.kill()
            wrapper.wait(timeout=10)
            self.assertFalse(d.OsLock(d.lock_path(cfg, "sol")).held_elsewhere())
            if d.IS_WINDOWS:
                # Native kill-on-close Job Object must kill model AND descendant.
                deadline = time.monotonic() + 15
                while time.monotonic() < deadline and (d.pid_alive(model_pid) or d.pid_alive(work_pid)):
                    time.sleep(0.2)
                self.assertFalse(d.pid_alive(model_pid) or d.pid_alive(work_pid))
            else:
                self.assertTrue(d.pid_alive(work_pid))
            self.assertTrue(d.runner_busy(cfg, "sol", recover=False))
            self.assertFalse(d.quarantine_path(cfg, "sol").exists())
            self.assertTrue(d.runner_busy(cfg, "sol"))
            self.assertTrue(d.quarantine_path(cfg, "sol").exists())
            self.assertTrue(d.exec_path(cfg, "sol").exists())
            if not d.IS_WINDOWS:
                self.assertTrue(d.pid_alive(work_pid))  # never signal stale PID on recovery
            wakes, _ = self.plan()
            self.assertNotIn("sol", [w.runner.name for w in wakes])
        finally:
            for wrapper in wrappers:
                if wrapper.poll() is None:
                    wrapper.kill()
                    wrapper.wait(timeout=10)
            if not d.IS_WINDOWS and model_pid is not None:
                # A test-created group, still within its bounded lifetime.
                try:
                    os.killpg(model_pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass

    def test_stale_provisional_and_malformed_records_are_quarantined(self):
        from unittest.mock import patch
        cfg = self.w.cfg()
        path = d.exec_path(cfg, "gemini")
        quarantine = d.quarantine_path(cfg, "gemini")
        for body in (
            json.dumps({"pid": os.getpid(), "phase": "created"}),
            json.dumps({"pid": None, "phase": "starting"}),
            json.dumps({"pid": 0}),
            json.dumps({"pid": -1}),
            json.dumps({"pid": "not-a-pid"}),
            "[]",
            "{broken",
        ):
            with self.subTest(body=body), patch.object(d, "stop_execution") as stop, \
                    patch.object(d, "execution_alive") as alive:
                path.write_text(body)
                self.assertTrue(d.runner_busy(cfg, "gemini", recover=False))
                self.assertFalse(quarantine.exists())
                self.assertTrue(d.runner_busy(cfg, "gemini"))
                self.assertTrue(quarantine.exists())
                self.assertEqual(path.read_text(encoding="utf-8"), body)
                stop.assert_not_called()
                alive.assert_not_called()
                path.unlink()
                quarantine.unlink()

    def test_startup_record_precedes_process_creation_and_survives_interruption(self):
        from unittest.mock import patch
        cfg = self.w.cfg()
        token = "test-start"
        d.write_json(d.sp(cfg, "jobs", f"sol-{token}.json"),
                     {"title": "test", "task": "M1.5", "prompt": "test", "conversation": None})
        d.create_exclusive(d.launching_path(cfg, "sol"),
                           {"token": token, "created": d.now_utc().isoformat()})
        def interrupted(*args, **kwargs):
            record = json.loads(d.exec_path(cfg, "sol").read_text(encoding="utf-8"))
            self.assertEqual(record["phase"], "starting")
            self.assertIsNone(record["pid"])
            raise KeyboardInterrupt
        with patch.object(d.subprocess, "Popen", side_effect=interrupted):
            with self.assertRaises(KeyboardInterrupt):
                d.run(cfg, "sol", token)
        self.assertTrue(d.exec_path(cfg, "sol").exists())
        self.assertTrue(d.quarantine_path(cfg, "sol").exists())

    def test_unassigned_windows_process_is_checked_by_original_handle(self):
        from unittest.mock import Mock, patch
        cfg = self.w.cfg()
        proc = Mock()
        proc.poll.return_value = None
        job = Mock(handle=123, assigned=False)
        with patch.object(d, "IS_WINDOWS", True), patch.object(d, "kill_tree") as kill:
            self.assertTrue(d.finish_execution(cfg, proc, job))
            proc.kill.assert_called_once()
            proc.wait.assert_called_once()
            job.active.assert_not_called()
            kill.assert_not_called()
            proc.wait.side_effect = subprocess.TimeoutExpired("fake", 1)
            self.assertFalse(d.finish_execution(cfg, proc, job))

    def test_invalid_process_group_is_never_signalled(self):
        from unittest.mock import patch
        with patch.object(d.os, "killpg", create=True) as kill, \
                patch.object(d.subprocess, "run") as taskkill:
            for pid in (0, -1, None):
                with self.assertRaises(ValueError):
                    d.kill_tree(pid)
            kill.assert_not_called()
            taskkill.assert_not_called()

    def test_descendants_left_by_an_exiting_tool_are_stopped(self):
        marker = self.tmp / "orphan.pid"
        self.w.fake("sol", f"""
            import subprocess, sys
            p = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"], stdout=subprocess.DEVNULL)
            open({str(marker)!r}, "w").write(str(p.pid))
            print('{{"type":"thread.started","thread_id":"th-o"}}', flush=True)
        """)
        self.w.queue(line(" ", "M1.5", "oracle", prefer="sol"))
        conf = json.loads(self.w.cfg_path.read_text(encoding="utf-8")); conf["models"] = {"sol": conf["models"]["sol"]}
        self.w.cfg_path.write_text(json.dumps(conf))
        d.tick(self.w.cfg(), dry_run=False)
        self.assertFalse(d.pid_alive(int(marker.read_text(encoding="utf-8"))))
        self.assertFalse(d.runner_busy(self.w.cfg(), "sol"))

    def test_concurrent_runs_keep_both_conversations(self):
        self.w.fake("sol", """
            import time; print('{"type":"thread.started","thread_id":"th-sol"}', flush=True); time.sleep(2)
        """)
        self.w.fake("claude", """
            import time; print('{"type":"system","subtype":"init","session_id":"se-claude"}', flush=True); time.sleep(2)
        """)
        self.w.queue(line(" ", "M1.5", "oracle", prefer="sol"), line(" ", "M1.1", "build", prefer="claude"))
        conf = json.loads(self.w.cfg_path.read_text(encoding="utf-8"))
        conf["terminal"] = "spawn"
        conf["models"] = {k: v for k, v in conf["models"].items() if k in ("sol", "claude")}
        self.w.cfg_path.write_text(json.dumps(conf), encoding="utf-8")
        cfg = self.w.cfg()
        d.tick(cfg, dry_run=False)
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline and (d.runner_busy(cfg, "sol") or d.runner_busy(cfg, "claude-a")):
            time.sleep(0.3)
        self.assertIn("th-sol", d.sessions(cfg, "sol").values())                    # both recorded, neither lost
        self.assertIn("se-claude", d.sessions(cfg, "claude-a").values())

    def test_conversation_filed_under_the_work_actually_done(self):
        origin = str(self.w.origin)
        self.w.fake("sol", f"""
            import datetime as dt, subprocess, tempfile, os
            print('{{"type":"thread.started","thread_id":"th-x"}}', flush=True)
            w = tempfile.mkdtemp(dir={str(self.tmp)!r})
            r = lambda *a: subprocess.run(a, cwd=w, check=True, capture_output=True)
            r("git", "clone", "-q", "-b", "ops", {origin!r}, ".")
            r("git", "config", "user.email", "s@s"); r("git", "config", "user.name", "Sol")
            name = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H%MZ") + "-sol.md"
            import re, sys
            token = re.search(r"dispatch: ([0-9a-f]+)", " ".join(sys.argv)).group(1)
            open(os.path.join(w, "log", name), "w").write(f"agent: sol   runner: sol\\ndispatch: {{token}}\\ntask: M1.6 oracle\\n")
            r("git", "add", "-A"); r("git", "commit", "-q", "-m", "log"); r("git", "push", "-q", "origin", "ops")
        """)
        self.w.queue(line(" ", "M1.5", "oracle", prefer="sol"), line(" ", "M1.6", "oracle", prefer="sol"))
        conf = json.loads(self.w.cfg_path.read_text(encoding="utf-8"))
        conf["models"] = {"sol": conf["models"]["sol"]}
        self.w.cfg_path.write_text(json.dumps(conf), encoding="utf-8")
        cfg = self.w.cfg()
        d.tick(cfg, dry_run=False)
        self.assertEqual(d.sessions(cfg, "sol"), {"sol:M1.6": "th-x"})              # not M1.5, the wake's task


class TwoClaudes(Base):
    RUNNERS = [("claude-b", "claude"), ("sol", "sol"), ("gemini", "gemini")]

    def test_other_instance_reviews_never_its_own(self):
        self.w.task_branch("M1.2", "Agent: claude\nRunner: claude-a")
        self.w.task_branch("M1.3", "Agent: claude\nRunner: claude-b")
        self.w.task_branch("M1.4", "Agent: claude")                                 # older: no runner
        self.w.queue(line("r", "M1.2", "build"), line("r", "M1.3", "build"), line("r", "M1.4", "build"),
                     line("r", "M1.9", "amend"))
        cfg = self.w.cfg()
        c = d.candidates(cfg, self.w.snap(cfg), d.runners(cfg), NOW)
        self.assertEqual([x.task.id for x in c["claude-b"]], ["M1.2"])              # not its own, not M1.4, no amend

    def test_reviewer_does_not_answer_findings(self):
        self.w.task_branch("M1.3", "Agent: claude\nRunner: claude-a")
        self.w.queue(line("f", "M1.3", "build", reviewed="claude-b"))
        cfg = self.w.cfg()
        c = d.candidates(cfg, self.w.snap(cfg), d.runners(cfg), NOW)
        self.assertEqual(c["claude-b"], [])

    def test_unattributed_commit_falls_back_to_author_name_then_preference(self):
        self.w.task_branch("M1.5", "", author="Gemini")
        self.w.task_branch("M1.6", "", author="Alex Marshall")
        self.w.queue(line("r", "M1.5", "build"), line("r", "M1.6", "build", prefer="gemini"))
        cfg = self.w.cfg()
        c = d.candidates(cfg, self.w.snap(cfg), d.runners(cfg), NOW)
        self.assertEqual([x.task.id for x in c["gemini"]], [])
        self.assertEqual(sorted(x.task.id for x in c["sol"]), ["M1.5", "M1.6"])


@unittest.skipUnless(os.environ.get("ATRA_REPLAY_CLONE"), "set ATRA_REPLAY_CLONE to scan M0's queue history")
class M0InvariantScan(unittest.TestCase):
    """An invariant scan of M0's recorded queues, not a scheduling replay: at every recorded state, Sol
    is never offered a build and no model but the named reviewer is offered a milestone review. Authorship
    is read from today's task branches, not reconstructed history."""

    def test_invariants(self):
        repo = os.environ["ATRA_REPLAY_CLONE"]
        tmp = Path(tempfile.mkdtemp())
        cfgp = tmp / "c.json"
        cfgp.write_text(json.dumps({"dispatcher_clone": repo, "state_dir": str(tmp / "s"), "terminal": "inline",
                                    "models": {"claude": {"workdir": "/tmp"}, "sol": {"workdir": "/tmp"},
                                               "gemini": {"workdir": "/tmp"}}}))
        os.environ["ATRA_DISPATCHER_CONFIG"] = str(cfgp)
        cfg = d.load_config()
        commits = sh(repo, "git", "log", "--reverse", "--format=%H %cI", "origin/ops", "--", "QUEUE.md").split("\n")
        bad = []
        for row in filter(None, commits):
            h, when = row.split()
            at = dt.datetime.fromisoformat(when).astimezone(UTC)
            base = sh(repo, "git", "rev-list", "-1", f"--before={when}", "origin/m0-foundation").strip()
            if base:
                os.environ["ATRA_DISPATCHER_AUTHOR_BASE"] = base
            q = sh(repo, "git", "show", f"{h}:QUEUE.md")
            snap = d.Snapshot(h, set(), q, "", [], repo)
            c = d.candidates(cfg, snap, d.runners(cfg), at)
            for r in d.runners(cfg):
                for x in c[r.name]:
                    if x.work == "build" and r.model == "sol":
                        bad.append((h[:7], r.name, x.task.id, "sol offered a build"))
                    if x.task.is_milestone_review and x.work == "review" and x.task.reviewer != r.model:
                        bad.append((h[:7], r.name, x.task.id, "unnamed milestone reviewer"))
        os.environ.pop("ATRA_DISPATCHER_AUTHOR_BASE", None)
        self.assertEqual(bad, [])


def jl(*events):
    return "".join(json.dumps(e) + "\n" for e in events)


def claude_result(scoped=None, top=None, cost=None, cumulative=None, subtype="success"):
    e = {"type": "result", "subtype": subtype, "total_cost_usd": cost}
    if scoped is not None:
        e["model_usage_since_last_result"] = scoped
    if cumulative is not None:
        e["modelUsage"] = cumulative
    if top is not None:
        e["usage"] = top
    return e


def model_usage(inp, out, read, write, think, cost):
    return {"claude-opus-5-5": {"inputTokens": inp, "outputTokens": out, "cacheReadInputTokens": read,
                                "cacheCreationInputTokens": write, "thinkingTokens": think, "costUSD": cost}}


def codex_turn(inp, cached, out, reasoning):
    return {"type": "turn.completed", "usage": {"input_tokens": inp, "cached_input_tokens": cached,
                                                "output_tokens": out, "reasoning_output_tokens": reasoning}}


class UsageAccounting(Base):
    """M1.TU: per-run token usage, recorded locally and never affecting a run."""

    def transcript(self, name, text):
        p = self.tmp / name
        p.write_text(text, encoding="utf-8")
        return p

    def test_claude_run_scoped_usage_not_session_totals(self):
        # Shapes copied from real claude 2.1.336 transcripts: on a resumed session the session
        # totals (modelUsage, total_cost_usd) include earlier runs; the scoped field doesn't.
        t = self.transcript("c.jsonl", "stderr noise\n" + jl(
            {"type": "system", "subtype": "init", "model": "claude-opus-5-5", "claude_code_version": "2.1.336"},
            claude_result(scoped=model_usage(48, 12732, 2061195, 31338, 5408, 0.917775),
                          cumulative=model_usage(94, 22939, 3342137, 86739, 9314, 1.8214954),
                          top={"input_tokens": 48, "output_tokens": 12732}, cost=1.8214954)))
        row = u.measure("claude", t, "conv-1", self.tmp / "usage.jsonl")
        self.assertEqual((row["input_tokens"], row["output_tokens"], row["cache_read_tokens"],
                          row["cache_write_tokens"], row["reasoning_tokens"]), (48, 12732, 2061195, 31338, 5408))
        self.assertAlmostEqual(row["cost_usd"], 0.917775)
        self.assertEqual(row["usage_source"], "result.model_usage_since_last_result")

    def test_claude_without_scoped_field_keeps_tokens_but_not_session_cost(self):
        top = {"input_tokens": 10, "output_tokens": 200, "cache_read_input_tokens": 3000,
               "cache_creation_input_tokens": 40, "output_tokens_details": {"thinking_tokens": 50}}
        t = self.transcript("c.jsonl", jl(claude_result(top=top, cost=9.99)))
        fresh = u.measure("claude", t, None, self.tmp / "usage.jsonl")
        self.assertEqual((fresh["output_tokens"], fresh["cost_usd"]), (200, 9.99))
        resumed = u.measure("claude", t, "conv-1", self.tmp / "usage.jsonl")
        self.assertEqual(resumed["output_tokens"], 200)
        self.assertIsNone(resumed["cost_usd"])                       # session cost, not this run's
        self.assertIn("resumed", resumed["reason"])

    def test_killed_crashed_missing_and_gemini_runs_record_nulls(self):
        killed = self.transcript("k.jsonl", jl({"type": "system", "subtype": "init", "model": "m"}) + '{"type": "assis')
        for client, path, conv, why in (("claude", killed, None, "no result event"),
                                        ("sol", killed, None, "no completed turn"),
                                        ("claude", self.tmp / "absent.jsonl", None, "transcript missing"),
                                        ("gemini", None, None, "not captured")):
            row = u.measure(client, path, conv, self.tmp / "usage.jsonl")
            self.assertIsNone(row["output_tokens"])
            self.assertIn(why, row["reason"])

    def test_codex_thread_totals_are_cumulative(self):
        # codex exec --json reports the thread's running total at each turn.completed.
        t = self.transcript("s.jsonl", jl({"type": "thread.started", "thread_id": "th-1"},
                                          codex_turn(1000, 800, 50, 20), codex_turn(2500, 2000, 120, 60)))
        row = u.measure("sol", t, None, self.tmp / "usage.jsonl")
        self.assertEqual((row["input_tokens"], row["cache_read_tokens"], row["output_tokens"], row["reasoning_tokens"]),
                         (500, 2000, 120, 60))                       # final total, never the sum of totals
        self.assertIsNone(row["cost_usd"])

    def test_codex_resumed_thread_subtracts_its_previous_recorded_total(self):
        ledger = self.tmp / "usage.jsonl"
        first = self.transcript("s1.jsonl", jl({"type": "thread.started", "thread_id": "th-2"}, codex_turn(1000, 800, 50, 20)))
        u.record(ledger, token="aaaaaaaaaaaa", runner="sol", model="sol", task="M1.5", work="oracle",
                 started=NOW, ended=NOW + dt.timedelta(minutes=5), exit_code=0, outcome="findings",
                 conversation=None, transcript=first)
        second = self.transcript("s2.jsonl", jl({"type": "thread.started", "thread_id": "th-2"}, codex_turn(1600, 1300, 90, 30)))
        row = u.measure("sol", second, "th-2", ledger)
        self.assertEqual((row["input_tokens"], row["cache_read_tokens"], row["output_tokens"]), (100, 500, 40))
        unknown = self.transcript("s3.jsonl", jl({"type": "thread.started", "thread_id": "th-9"}, codex_turn(1600, 1300, 90, 30)))
        row = u.measure("sol", unknown, "th-9", ledger)
        self.assertIsNone(row["output_tokens"])                      # no baseline: never count old work as new
        self.assertIn("no recorded total", row["reason"])

    def test_report_groups_and_fills_outcomes_from_later_logs(self):
        ledger = self.tmp / "usage.jsonl"
        rows = [
            {"dispatch": "aaaaaaaaaaaa", "runner": "claude-a", "model": "claude", "task": "M1.1", "work": "build",
             "started": NOW.isoformat(), "wall_seconds": 600, "outcome": "done", "input_tokens": 10,
             "cache_read_tokens": 1000, "cache_write_tokens": 5, "output_tokens": 100, "reasoning_tokens": 7, "cost_usd": 1.5},
            {"dispatch": "bbbbbbbbbbbb", "runner": "claude-b", "model": "claude", "task": "M1.2", "work": "review",
             "started": NOW.isoformat(), "wall_seconds": 300, "outcome": "no published dispatch log", "input_tokens": 1,
             "cache_read_tokens": 10, "cache_write_tokens": 0, "output_tokens": 30, "reasoning_tokens": 0, "cost_usd": 0.5},
            {"dispatch": "cccccccccccc", "runner": "gemini", "model": "gemini", "task": "M1.3", "work": "review",
             "started": (NOW - dt.timedelta(days=2)).isoformat(), "wall_seconds": 60, "outcome": None,
             **dict.fromkeys(u.FIELDS)},
        ]
        ledger.write_text("".join(json.dumps(r) + "\n" for r in rows) + "not json\n", encoding="utf-8")
        logs = {"2026-12-04T1200Z-claude-b.md": "agent: claude   runner: claude-b\ndispatch: bbbbbbbbbbbb\n"
                                               "task: M1.2 review   outcome: findings\n"}
        text = u.report(u.read_rows(ledger), "outcome", outcomes=u.outcomes_from_logs(logs))
        self.assertIn("findings", text)                              # joined from the later log
        self.assertIn("no log", text)
        recent = u.report(u.read_rows(ledger), "runner", since=NOW - dt.timedelta(hours=1))
        self.assertNotIn("gemini", recent)
        self.assertRegex(recent, r"claude-a\s+1\s+1\s+10")
        with self.assertRaises(ValueError):
            u.report([], "colour")

    def test_end_to_end_run_records_usage_and_logs_it(self):
        self.w.fake("sol", """
            print('{"type":"thread.started","thread_id":"th-e2e"}', flush=True)
            print('{"type":"turn.completed","usage":{"input_tokens":900,"cached_input_tokens":600,"output_tokens":70,"reasoning_output_tokens":10}}', flush=True)
        """)
        self.w.queue(line(" ", "M1.5", "oracle", prefer="sol"))
        conf = json.loads(self.w.cfg_path.read_text(encoding="utf-8"))
        conf["models"] = {"sol": conf["models"]["sol"]}
        self.w.cfg_path.write_text(json.dumps(conf))
        cfg = self.w.cfg()
        d.tick(cfg, dry_run=False)
        rows = u.read_rows(d.sp(cfg, "usage.jsonl"))
        self.assertEqual(len(rows), 1)
        self.assertEqual((rows[0]["runner"], rows[0]["task"], rows[0]["work"], rows[0]["thread_id"]),
                         ("sol", "M1.5", "oracle", "th-e2e"))
        self.assertEqual((rows[0]["input_tokens"], rows[0]["cache_read_tokens"], rows[0]["output_tokens"]), (300, 600, 70))
        self.assertIn("usage 70 out", (self.w.state / "dispatcher.log").read_text(encoding="utf-8"))
        self.assertEqual(d.usage_command(cfg, ["--by", "work"]), 0)
        self.assertRegex(u.report(rows, "work"), r"oracle .* 70\s+—")         # Codex reports no cost: none shown
        self.assertEqual(d.usage_command(cfg, ["--since", "yesterday"]), 2)

    def test_accounting_failure_never_reaches_the_run(self):
        from unittest.mock import patch
        cfg = self.w.cfg()
        r = d.runners(cfg)[0]
        job = {"task": "M1.1", "work": "build", "conversation": None}
        with patch.object(u, "record", side_effect=OSError("disk full")):
            note = d.record_usage(cfg, job, r, "dddddddddddd", NOW, NOW, 0, "done", None)
        self.assertEqual(note, "usage not recorded (OSError)")


if __name__ == "__main__":
    unittest.main()
