"""No real GitHub calls: exercise recovery storage in temporary local repositories."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import recovery as r


class RecoveryCommands(unittest.TestCase):
    def test_command_bytes_and_exit_semantics(self):
        cmd = [sys.executable, "-c", "import sys;sys.stdout.buffer.write(sys.stdin.buffer.read())"]
        data = b"\x00abc\xff" * 20000
        self.assertEqual(r.command(cmd, time.monotonic() + 10, data=data), data)
        fail = [sys.executable, "-c", "raise SystemExit(7)"]
        self.assertIsNone(r.command(fail, time.monotonic() + 10, optional=True))
        with self.assertRaisesRegex(r.RecoveryError, "exit 7"):
            r.command(fail, time.monotonic() + 10)
        with self.assertRaisesRegex(r.RecoveryError, "budget expired"):
            r.command(cmd, time.monotonic() - 1)

    def test_command_timeout_kills_stdio_inheriting_grandchild(self):
        with tempfile.TemporaryDirectory() as tmp:
            marker = Path(tmp) / "heartbeat"
            grandchild = ("import pathlib,sys,time\np=pathlib.Path(sys.argv[1])\n"
                          "while True:\n with p.open('ab') as f: f.write(b'x')\n time.sleep(0.1)")
            parent = ("import subprocess,sys,time; "
                      "subprocess.Popen([sys.executable,'-c',sys.argv[1],sys.argv[2]]); time.sleep(60)")
            start = time.monotonic()
            with self.assertRaisesRegex(r.RecoveryError, "timed out"):
                r.command([sys.executable, "-c", parent, grandchild, str(marker)], start + 5)
            self.assertLess(time.monotonic() - start, 8)
            self.assertTrue(marker.exists(), "grandchild must actually have started")
            time.sleep(0.3)  # permit asynchronous OS teardown
            size = marker.stat().st_size
            time.sleep(0.5)
            self.assertEqual(marker.stat().st_size, size, "grandchild survived timeout")


class RecoveryStorage(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.src = self.root / "work"
        self.src.mkdir()
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "Test")
        self.git("config", "user.email", "test@example.invalid")
        (self.src / "src").mkdir()
        (self.src / "test").mkdir()
        (self.src / "src" / "base.ts").write_text("export const base = 1;\n", encoding="utf-8")
        (self.src / "src" / "delete.ts").write_text("export const gone = 1;\n", encoding="utf-8")
        self.git("add", ".")
        self.git("commit", "-qm", "base")
        self.base = self.git("rev-parse", "HEAD")
        self.git("update-ref", "refs/remotes/origin/main", self.base)
        self.git("switch", "-qc", "t/M1.28")
        self.git("remote", "add", "origin", "https://github.com/alexjmarshall/atra-zero.git")
        self.token = "abcdef012345"
        self.state = self.root / "state"

    def git(self, *args, cwd=None):
        return subprocess.run(["git", "-C", str(cwd or self.src), *args], check=True,
                              capture_output=True, encoding="utf-8").stdout.strip()

    def snapshot(self):
        return r.save_snapshot(self.state, "claude-b", "M1.28", self.token, self.src,
                               "atra-zero", "t/M1.28", "m1-book", "conversation-123",
                               "claim", "final", time.monotonic() + 60)

    def read(self, folder, name):
        meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
        return self.git("show", f"{meta['sha']}:{name}", cwd=folder / "objects.git")

    def dirty(self):
        (self.src / "src" / "committed.ts").write_text("export const committed = 2;\n", encoding="utf-8")
        self.git("add", "src/committed.ts")
        self.git("commit", "-qm", "unpushed local commit")
        (self.src / "src" / "base.ts").write_text("export const base = 3;\n", encoding="utf-8")
        self.git("add", "src/base.ts")
        (self.src / "src" / "base.ts").write_text("export const base = 4;\n", encoding="utf-8")
        (self.src / "src" / "delete.ts").unlink()
        (self.src / "test" / "new.ts").write_text("export const test = 1;\n", encoding="utf-8")
        (self.src / "test" / ".env").write_text("KEY=secret", encoding="utf-8")
        (self.src / "src" / "secret.ts").write_text("export const x = 3;", encoding="utf-8")
        (self.src / "src" / "suspicious.ts").write_text("const x = 'ghp_" + "a" * 36 + "';\n", encoding="utf-8")
        (self.src / "unrelated.md").write_text("unrelated local work", encoding="utf-8")

    def test_snapshot_preserves_dirty_index_head_and_unpushed_content(self):
        self.dirty()
        before = self.git("status", "--porcelain=v1", "--untracked-files=all")
        head = self.git("rev-parse", "HEAD")
        index = (self.src / ".git" / "index").read_bytes()
        folder, omitted = self.snapshot()
        self.assertGreaterEqual(omitted, 4)
        manifest = json.loads(self.read(folder, "manifest.json"))
        self.assertEqual(manifest["base"], self.base)
        self.assertEqual(manifest["source_head"], head)
        self.assertEqual(manifest["files"], ["src/base.ts", "src/committed.ts", "test/new.ts"])
        self.assertEqual(manifest["deleted"], ["src/delete.ts"])
        self.assertEqual(self.read(folder, "payload/src/base.ts"), "export const base = 4;")
        self.assertEqual(self.read(folder, "payload/src/committed.ts"), "export const committed = 2;")
        self.assertEqual(self.git("status", "--porcelain=v1", "--untracked-files=all"), before)
        self.assertEqual(self.git("rev-parse", "HEAD"), head)
        self.assertEqual((self.src / ".git" / "index").read_bytes(), index)
        bare = folder / "objects.git"
        self.assertEqual(self.git("rev-list", "--count", "--all", cwd=bare), "1")
        self.assertNotEqual(self.git("rev-parse", "HEAD", cwd=self.src), self.git("rev-parse", "refs/heads/recovery/M1.28/claude-b/" + self.token + "/" + folder.name, cwd=bare))
        # No original unpublished Git history or workflows enter the snapshot.
        self.assertNotEqual(subprocess.run(["git", "-C", str(bare), "cat-file", "-e", head],
                            capture_output=True).returncode, 0)

    def test_snapshots_append_without_duplicate_content_and_keep_previous_revision(self):
        self.dirty()
        folder, _ = self.snapshot()
        first = json.loads((folder / "meta.json").read_text(encoding="utf-8"))["sha"]
        self.snapshot()
        self.assertEqual(json.loads((folder / "meta.json").read_text(encoding="utf-8"))["sha"], first)
        (self.src / "src" / "base.ts").write_text("export const base = 5;\n", encoding="utf-8")
        self.snapshot()
        latest = json.loads((folder / "meta.json").read_text(encoding="utf-8"))["sha"]
        self.assertNotEqual(first, latest)
        self.assertEqual(self.git("rev-parse", latest + "^", cwd=folder / "objects.git"), first)
        self.assertIn("base = 4", self.git("show", first + ":payload/src/base.ts", cwd=folder / "objects.git"))

    def test_publication_requires_private_visibility_and_can_retry_local_snapshot(self):
        self.dirty()
        folder, _ = self.snapshot()
        remote = self.root / "private.git"
        subprocess.run(["git", "init", "--bare", "-q", str(remote)], check=True)
        command = r.command
        def fake_visibility(args, deadline, **kwargs):
            if args[0] == "gh":
                return b"PUBLIC\n"
            return command(args, deadline, **kwargs)
        with patch.object(r, "TARGET", str(remote)), patch.object(r, "command", side_effect=fake_visibility):
            with self.assertRaises(r.RecoveryError):
                r.publish(folder, time.monotonic() + 30)
        self.assertFalse((folder / "published.json").exists())
        self.assertEqual(self.git("for-each-ref", cwd=remote), "")
        def private(args, deadline, **kwargs):
            if args[0] == "gh":
                return b"PRIVATE\n"
            return command(args, deadline, **kwargs)
        # Simulate a wrapper crash after writing the durable local Git ref.
        (folder / "meta.json").unlink()
        self.assertIn(folder, r.pending(self.state, "claude-b"))
        with patch.object(r, "TARGET", str(remote)), patch.object(r, "command", side_effect=private):
            self.assertTrue(r.publish(folder, time.monotonic() + 30))
            self.assertFalse(r.publish(folder, time.monotonic() + 30))
        meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
        self.assertEqual(self.git("rev-parse", meta["ref"], cwd=remote), meta["sha"])

    def test_third_claude_snapshot_and_private_publication(self):
        self.dirty()
        folder, _ = r.save_snapshot(self.state, "claude-c", "M1.28", self.token, self.src,
                                    "atra-zero", "t/M1.28", "m1-book", "conversation-c",
                                    "claim", "final", time.monotonic() + 60)
        meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
        self.assertTrue(meta["ref"].startswith("refs/heads/recovery/M1.28/claude-c/"))
        self.assertEqual(json.loads(self.read(folder, "manifest.json"))["runner"], "claude-c")
        self.assertIn(folder, r.pending(self.state, "claude-c"))
        self.assertNotIn(folder, r.pending(self.state, "claude-b"))
        remote = self.root / "private-c.git"
        subprocess.run(["git", "init", "--bare", "-q", str(remote)], check=True)
        command = r.command
        def private(args, deadline, **kwargs):
            if args[0] == "gh":
                return b"PRIVATE\n"
            return command(args, deadline, **kwargs)
        with patch.object(r, "TARGET", str(remote)), patch.object(r, "command", side_effect=private):
            self.assertTrue(r.publish(folder, time.monotonic() + 30))
        self.assertEqual(self.git("rev-parse", meta["ref"], cwd=remote), meta["sha"])

    def test_worktree_scope_and_file_exclusions(self):
        deadline = time.monotonic() + 15
        self.assertEqual(r.repo_kind(self.src, deadline), "atra-zero")
        self.assertEqual(r.worktree_branch(self.src, deadline), "t/M1.28")
        self.assertIn(self.src.resolve(), [p.resolve() for p in r.worktrees(self.src, deadline)])
        self.assertTrue(r.permitted_branch("atra-zero", "t/M1.28", "M1.28", "build", " ", False))
        self.assertFalse(r.permitted_branch("atra-zero", "t/M1.29", "M1.28", "build", " ", True))
        self.assertFalse(r.permitted_branch("atra-rpg", "design/zero-test", "M1.28", "amend", " ", False))
        self.assertTrue(r.permitted_branch("atra-rpg", "design/zero-test", "M1.28", "amend", " ", True))
        self.assertFalse(r.allowed_path("atra-zero", "ops", "M1.28", "QUEUE.md"))
        self.assertFalse(r.allowed_path("atra-zero", "ops", "M1.28", "reviews/M1.29-r0-sol.md"))
        self.assertTrue(r.allowed_path("atra-zero", "ops", "M1.28", "reviews/M1.28-r0-sol.md"))
        self.assertFalse(r.allowed_path("atra-zero", "t/M1.28", "M1.28", "src/../private.txt"))
        self.assertFalse(r.allowed_path("atra-zero", "t/M1.28", "M1.28", "src/token.json"))
        outside = self.root / "outside.txt"
        outside.write_text("not in the repository", encoding="utf-8")
        try:
            (self.src / "src" / "linked.txt").symlink_to(outside)
        except (OSError, NotImplementedError):
            return  # Windows may require developer mode for this test.
        with self.assertRaises(r.RecoveryError):
            r.safe_bytes(self.src, "src/linked.txt")


if __name__ == "__main__":
    unittest.main()
