"""Best-effort recovery snapshots. No working tree, index, task ref or lease writes.

Recovery commits are synthetic, containing only manifest.json and payload/ files.
They live in a separate bare spool and are published only to the private design repo.
Never merge or cherry-pick one into implementation history.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import re
import signal
import stat
import subprocess
import tempfile
import time
from pathlib import Path, PurePosixPath

from process_job import IS_WINDOWS, Job

TARGET = "https://github.com/alexjmarshall/atra-rpg.git"
TASK = re.compile(r"M\d+\.[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*\Z")
RUNNER = re.compile(r"(?:claude-a|claude-b|claude-c|sol|gemini)\Z")
TOKEN = re.compile(r"[0-9a-f]{12}\Z")
SHA = re.compile(r"[0-9a-f]{40}\Z")
FILE_LIMIT = 2 * 1024 * 1024
TOTAL_LIMIT = 16 * 1024 * 1024
MAX_FILES = 250
TEXT_SUFFIXES = {".ts", ".tsx", ".js", ".mjs", ".cjs", ".py", ".json", ".md", ".txt", ".yaml", ".yml", ".css", ".html", ".sql", ".jsonl"}
SENSITIVE_NAME = re.compile(r"(?:^|[._-])(?:env|secrets?|credentials?|tokens?|passwords?|private[-_]?key|id_rsa|id_ed25519)(?:[._-]|$)", re.I)
SENSITIVE_DATA = re.compile(rb"-----BEGIN [^\r\n]*PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|(?:sk-ant-|sk-proj-)[A-Za-z0-9_-]{16,}|AIza[A-Za-z0-9_-]{30,}|AKIA[A-Z0-9]{16}|https?://[^\s/@:]+:[^\s/@]+@|(?:password|api[_-]?key|access[_-]?token|client[_-]?secret)\s*['\"]?\s*[:=]\s*['\"][^'\"\r\n]{12,}['\"]", re.I)
SAFE_ENV = {"GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never", "GH_PROMPT_DISABLED": "1",
            "GIT_OPTIONAL_LOCKS": "0", "GIT_NO_REPLACE_OBJECTS": "1"}
GIT_VARS = ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY",
            "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS",
            "GIT_NAMESPACE", "GIT_PREFIX", "GIT_ASKPASS", "SSH_ASKPASS")


class RecoveryError(Exception):
    pass


def git_env(extra=None):
    env = os.environ.copy()
    for k in list(env):
        if k in GIT_VARS or k.startswith(("GIT_CONFIG_KEY_", "GIT_CONFIG_VALUE_")):
            env.pop(k, None)
    env.update(SAFE_ENV)
    env.update(extra or {})
    return env


def command(args, deadline, *, data=None, extra=None, optional=False):
    limit = min(deadline, time.monotonic() + 15)
    if limit <= time.monotonic():
        raise RecoveryError("checkpoint budget expired")
    try:
        # Regular files avoid Windows' unbounded post-timeout pipe drain and
        # also avoid blocking on large stdin. No raw stderr is retained.
        with tempfile.TemporaryFile() as input_file, tempfile.TemporaryFile() as output_file:
            if data is not None:
                input_file.write(data)
                input_file.seek(0)
            job = Job()
            proc = None
            try:
                remaining = limit - time.monotonic()
                if remaining <= 0:
                    raise subprocess.TimeoutExpired(args, 0)
                proc = subprocess.Popen(args, stdin=input_file if data is not None else subprocess.DEVNULL,
                                        stdout=output_file, stderr=subprocess.DEVNULL, env=git_env(extra),
                                        start_new_session=not IS_WINDOWS, creationflags=0x4 if IS_WINDOWS else 0)
                if IS_WINDOWS:
                    job.adopt_and_resume(proc)  # suspended until contained
                proc.wait(timeout=max(0, limit - time.monotonic()))
            finally:
                # Close the Windows job (kill-on-close) or kill our POSIX group,
                # including helpers that outlive a successfully exited parent.
                try:
                    if proc is not None:
                        if IS_WINDOWS:
                            if not job.assigned and proc.poll() is None:
                                proc.kill()  # still suspended: no descendants
                        else:
                            try:
                                os.killpg(proc.pid, signal.SIGKILL)
                            except ProcessLookupError:
                                pass
                finally:
                    job.close()
                    if proc is not None:
                        proc.wait(timeout=1)  # bounded cleanup, no communicate()
            if proc.returncode:
                if optional:
                    return None
                raise RecoveryError("checkpoint command failed (exit %s)" % proc.returncode)
            output_file.seek(0)
            return output_file.read()
    except (OSError, subprocess.TimeoutExpired):
        raise RecoveryError("checkpoint command unavailable or timed out") from None


def git(path, deadline, *args, **kwargs):
    return command(["git", "-C", str(path), "-c", "core.askPass=",
                    "-c", "credential.interactive=never", *args], deadline, **kwargs)


def text(value):
    return value.decode("utf-8", errors="strict").strip() if value is not None else None


def atomic_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(value, f, ensure_ascii=True, sort_keys=True)
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def load_json(path, default=None):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def repo_kind(path, deadline):
    url = text(git(path, deadline, "remote", "get-url", "origin", optional=True))
    if not url:
        return None
    match = re.fullmatch(r"(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)alexjmarshall/(atra-zero|atra-rpg)(?:\.git)?", url, re.I)
    return match.group(1).lower() if match else None


def worktrees(root, deadline):
    """Linked worktrees, including ones outside the main checkout.
    Separate temporary clones must be explicitly registered by their agent."""
    result = git(root, deadline, "worktree", "list", "--porcelain", "-z", optional=True)
    if result is None:
        return []
    return [Path(os.fsdecode(field[9:])) for field in result.split(b"\0") if field.startswith(b"worktree ")]


def worktree_branch(path, deadline):
    root = text(git(path, deadline, "rev-parse", "--show-toplevel", optional=True))
    if not root or Path(root).resolve() != Path(path).resolve():
        return None
    return text(git(path, deadline, "symbolic-ref", "--quiet", "--short", "HEAD", optional=True))


def registration_path(state, runner, token, task, path):
    if not (RUNNER.fullmatch(runner) and TOKEN.fullmatch(token) and TASK.fullmatch(task)):
        raise RecoveryError("invalid registration identity")
    ident = hashlib.sha256(os.fsencode(str(Path(path).resolve()))).hexdigest()[:20]
    return state / "recovery-registrations" / runner / token / (task + "-" + ident + ".json")


def permitted_branch(kind, branch, task, task_kind, task_state, registered):
    if kind == "atra-zero":
        return branch == "t/" + task or (registered and branch == "ops" and task_state == "r")
    return (kind == "atra-rpg" and registered and task_kind == "amend" and task_state in (" ", "~", "f")
            and branch is not None and re.fullmatch(r"design/[A-Za-z0-9._/-]+", branch) is not None)


def allowed_path(kind, branch, task, name):
    p = PurePosixPath(name)
    if (not name or p.is_absolute() or str(p) != name or any(
            part in ("", ".", "..") or part.startswith(".") or ":" in part or "\\" in part
            or SENSITIVE_NAME.search(part) or part.lower() in ("node_modules", "dist", "build", "coverage", "__pycache__")
            for part in p.parts)):
        return False
    if p.suffix.lower() not in TEXT_SUFFIXES or any(ord(c) < 32 for c in name):
        return False
    if name == f"recovery-notes/{task}.md":
        return True
    if kind == "atra-zero" and branch == "ops":
        return len(p.parts) == 2 and p.parts[0] == "reviews" and p.name.startswith(task + "-")
    if kind == "atra-zero":
        return (p.parts[0] in ("src", "test", "tests", "schemas", "scripts", "tools", "docs")
                or name in ("README.md", "package.json", "package-lock.json")
                or (len(p.parts) == 1 and re.fullmatch(r"tsconfig[\w.-]*\.json", name)))
    return name.startswith(("zero/spec/", "design/zero-spec/"))


def source_base(path, kind, branch, milestone, deadline):
    head = text(git(path, deadline, "rev-parse", "HEAD"))
    if not SHA.fullmatch(head or ""):
        raise RecoveryError("invalid source HEAD")
    refs = [f"refs/remotes/origin/{branch}"]
    if kind == "atra-zero" and milestone:
        refs.append(f"refs/remotes/origin/{milestone}")
    refs.append("refs/remotes/origin/main")
    for ref in dict.fromkeys(refs):
        base = text(git(path, deadline, "merge-base", head, ref, optional=True))
        if SHA.fullmatch(base or ""):
            return head, base
    raise RecoveryError("no known remote ancestor for source branch")


def safe_bytes(root, name):
    """Reject symlinks, junctions/reparse points, nonregular or moving files.
    This is best effort under concurrent edits, not a hostile filesystem sandbox."""
    target = root
    for component in PurePosixPath(name).parts:
        target = target / component
        st = target.lstat()
        if stat.S_ISLNK(st.st_mode) or getattr(st, "st_file_attributes", 0) & 0x400:
            raise RecoveryError("symlink or reparse point excluded")
    if not stat.S_ISREG(st.st_mode) or st.st_size > FILE_LIMIT:
        raise RecoveryError("nonregular or oversized file excluded")
    if not target.resolve().is_relative_to(root.resolve()):
        raise RecoveryError("path escaped worktree")
    with target.open("rb") as f:
        data = f.read(FILE_LIMIT + 1)
        end = os.fstat(f.fileno())
    after = target.lstat()
    stamp = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_mode)
    if stamp(st) != stamp(end) or stamp(st) != stamp(after) or len(data) > FILE_LIMIT:
        raise RecoveryError("file changed during snapshot")
    if b"\0" in data or SENSITIVE_DATA.search(data):
        raise RecoveryError("binary or possible credential excluded")
    data.decode("utf-8", errors="strict")
    return data


def collect(path, kind, branch, task, milestone, deadline):
    head, base = source_base(path, kind, branch, milestone, deadline)
    # Compare to the known remote ancestor, not just HEAD: unpublished commits count.
    # --no-renames means a rename is represented as delete + add.
    raw = git(path, deadline, "diff", "--no-ext-diff", "--no-textconv", "--no-renames",
              "--name-only", "-z", base, "--")
    other = git(path, deadline, "ls-files", "--others", "--exclude-standard", "-z")
    names = sorted(set(os.fsdecode(n) for n in (raw + other).split(b"\0") if n))
    payload, deleted, omitted, total = {}, [], 0, 0
    for name in names:
        if time.monotonic() >= deadline:
            raise RecoveryError("checkpoint budget expired during collection")
        if not allowed_path(kind, branch, task, name) or len(payload) + len(deleted) >= MAX_FILES:
            omitted += 1
            continue
        try:
            data = safe_bytes(path, name)
        except FileNotFoundError:
            # Only record a deletion of a file that exists in the remote base.
            if git(path, deadline, "cat-file", "-e", f"{base}:{name}", optional=True) is not None:
                deleted.append(name)
            else:
                omitted += 1
            continue
        except (OSError, UnicodeError, RecoveryError):
            omitted += 1
            continue
        if total + len(data) > TOTAL_LIMIT:
            omitted += 1
            continue
        payload[name] = data
        total += len(data)
    if worktree_branch(path, deadline) != branch or text(git(path, deadline, "rev-parse", "HEAD")) != head:
        raise RecoveryError("source branch or HEAD changed during snapshot")
    # A partial snapshot is labelled as such; no silent claim of completeness.
    return head, base, payload, deleted, omitted


def spool_root(state, runner, task, token, kind, path):
    ident = hashlib.sha256(os.fsencode(str(path.resolve()))).hexdigest()[:20]
    return state / "recovery" / runner / task / token / (kind + "-" + ident)


def save_snapshot(state, runner, task, token, path, kind, branch, milestone, conversation,
                  claim_line, phase, deadline):
    if not (RUNNER.fullmatch(runner) and TASK.fullmatch(task) and TOKEN.fullmatch(token)):
        raise RecoveryError("invalid checkpoint identity")
    head, base, payload, deleted, omitted = collect(path, kind, branch, task, milestone, deadline)
    if not payload and not deleted:
        return None, omitted
    folder = spool_root(state, runner, task, token, kind, path)
    folder.mkdir(parents=True, exist_ok=True)
    bare = folder / "objects.git"
    ref = f"refs/heads/recovery/{task}/{runner}/{token}/{folder.name}"
    if not (bare / "HEAD").exists():
        command(["git", "init", "--bare", "--quiet", str(bare)], deadline)
    manifest = {"version": 1, "task": task, "runner": runner, "dispatch": token,
                "source_repo": kind, "source_branch": branch, "source_head": head, "base": base,
                "conversation": conversation if isinstance(conversation, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,128}", conversation) else None,
                "claim_sha256": hashlib.sha256(claim_line.encode("utf-8")).hexdigest(),
                "claim_state": claim_line[3:4] if claim_line.startswith("- [") else None,
                "files": sorted(payload), "deleted": deleted, "omitted_count": omitted,
                "phase": phase, "captured_at": dt.datetime.now(dt.timezone.utc).isoformat()}
    # Deduplicate identical snapshots within a phase, ignoring wall clock.
    # A final snapshot records final-phase metadata even when the payload is unchanged.
    fingerprint = hashlib.sha256(json.dumps({k: v for k, v in manifest.items()
                        if k != "captured_at"}, sort_keys=True).encode())
    for name, value in sorted(payload.items()):
        fingerprint.update(name.encode("utf-8") + b"\0" + hashlib.sha256(value).digest())
    fingerprint = fingerprint.hexdigest()
    previous = text(git(bare, deadline, "rev-parse", "--verify", ref, optional=True))
    meta = load_json(folder / "meta.json", {}) or {}
    if previous and meta.get("fingerprint") == fingerprint and meta.get("sha") == previous:
        return folder, omitted
    files = {"payload/" + k: v for k, v in payload.items()}
    files["manifest.json"] = (json.dumps(manifest, ensure_ascii=True, indent=2) + "\n").encode()
    fd, idx = tempfile.mkstemp(dir=folder)
    os.close(fd)
    os.unlink(idx)
    env = {"GIT_INDEX_FILE": idx}
    try:
        entries = bytearray()
        with tempfile.TemporaryDirectory(dir=folder) as tmp:
            ordered = sorted(files.items())
            paths = []
            for i, (_, value) in enumerate(ordered):
                file = Path(tmp) / str(i)
                file.write_bytes(value)
                paths.append(os.fsencode(str(file)))
            if any(b"\n" in p or b"\r" in p for p in paths):
                raise RecoveryError("unsupported local spool path")
            blobs = text(git(bare, deadline, "hash-object", "-w", "--no-filters", "--stdin-paths",
                             data=b"\n".join(paths) + b"\n")).splitlines()
            if len(blobs) != len(ordered) or not all(SHA.fullmatch(b) for b in blobs):
                raise RecoveryError("invalid recovery blob list")
            for (name, _), blob in zip(ordered, blobs):
                entries.extend(f"100644 {blob}\t{name}".encode("utf-8") + b"\0")
        git(bare, deadline, "update-index", "-z", "--index-info", data=bytes(entries), extra=env)
        tree = text(git(bare, deadline, "write-tree", extra=env))
        args = ["commit-tree", tree, "--no-gpg-sign"] + (["-p", previous] if previous else [])
        identity = {"GIT_AUTHOR_NAME": "Atra recovery", "GIT_AUTHOR_EMAIL": "recovery@localhost",
                    "GIT_COMMITTER_NAME": "Atra recovery", "GIT_COMMITTER_EMAIL": "recovery@localhost"}
        sha = text(git(bare, deadline, *args, data=(
            f"Recovery snapshot of {task}; not an implementation commit\n\n"
            f"Agent: {runner.split('-')[0]}\nRunner: {runner}\nModel: dispatcher\nEffort: n/a\n").encode(), extra=identity))
        git(bare, deadline, "update-ref", ref, sha, previous or "0" * 40)
        atomic_json(folder / "meta.json", {"ref": ref, "sha": sha, "fingerprint": fingerprint})
        return folder, omitted
    finally:
        Path(idx).unlink(missing_ok=True)
        Path(idx + ".lock").unlink(missing_ok=True)


def publish(folder, deadline):
    """Append-only push to the fixed private destination; no fallback to public.
    Check visibility on every attempt. A visibility race is still possible."""
    bare = folder / "objects.git"
    meta = load_json(folder / "meta.json", {}) or {}
    # The local ref is authoritative even if a crash occurred between its
    # update and writing metadata. Reconstruct the identity from the spool.
    ref = f"refs/heads/recovery/{folder.parent.parent.name}/{folder.parent.parent.parent.name}/{folder.parent.name}/{folder.name}"
    sha = text(git(bare, deadline, "rev-parse", "--verify", ref, optional=True))
    if not sha:
        raise RecoveryError("no durable local snapshot")
    if meta.get("sha") != sha or meta.get("ref") != ref:
        atomic_json(folder / "meta.json", {"ref": ref, "sha": sha})
    if not isinstance(ref, str) or not re.fullmatch(r"refs/heads/recovery/M\d+\.[A-Za-z0-9.]+/(?:claude-a|claude-b|claude-c|sol|gemini)/[0-9a-f]{12}/(?:atra-zero|atra-rpg)-[0-9a-f]{20}", ref):
        raise RecoveryError("invalid local recovery ref")
    if not SHA.fullmatch(sha or "") or text(git(bare, deadline, "rev-parse", "--verify", ref)) != sha:
        raise RecoveryError("local recovery metadata disagrees with ref")
    if load_json(folder / "published.json", {}) == {"sha": sha}:
        return False
    visibility = text(command(["gh", "repo", "view", "github.com/alexjmarshall/atra-rpg", "--json", "visibility", "--jq", ".visibility"], deadline))
    if visibility != "PRIVATE":
        raise RecoveryError("recovery destination is not verified private")
    # Reject URL rewriting in either direction; do not accept a configured pushurl.
    urls = text(git(bare, deadline, "ls-remote", "--get-url", TARGET))
    if urls != TARGET:
        raise RecoveryError("recovery destination URL was rewritten")
    # A pushInsteadOf rule can differ from insteadOf. Fail closed if configured.
    if git(bare, deadline, "config", "--get-regexp", r"^url\..*\.pushinsteadof$", optional=True):
        raise RecoveryError("push URL rewriting configured")
    git(bare, deadline, "push", "--no-verify", TARGET, f"{sha}:{ref}")
    atomic_json(folder / "published.json", {"sha": sha})
    return True


def pending(state, runner):
    return sorted(p.parent for p in (state / "recovery" / runner).glob("*/*/*/objects.git"))
