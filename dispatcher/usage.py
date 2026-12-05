"""Local token accounting for dispatched runs (M1.TU).

After each run the wrapper reads that run's transcript and appends one JSON line
to `<state_dir>/usage.jsonl`. Nothing here affects waking, ranking, leases or
recovery; every failure becomes a line with null tokens and a reason.

Token fields are the same for every client:
  input_tokens        input not read from a cache (Claude: uncached plus cache
                      writes are separate; Codex: input minus cached input)
  cache_read_tokens   input read from a prompt cache
  cache_write_tokens  input written to a prompt cache (Claude only; null for Codex)
  output_tokens       output, reasoning included
  reasoning_tokens    the reasoning part of output, where reported
  cost_usd            the client's own estimate, where it reports one for this run

What the clients report (checked against real transcripts and Codex's source,
5 December 2026):
  Claude (stream-json): each `result` event carries `model_usage_since_last_result`,
    scoped to this invocation. Its `total_cost_usd` and `modelUsage` are the whole
    session's, so on a resumed conversation they include earlier runs. The
    top-level `usage` matched the run-scoped figures on a resumed session, so it
    is the fallback for tokens; cost then stays null.
  Codex (exec --json): `turn.completed.usage` is the thread's cumulative total,
    not the turn's. A fresh thread's last total is the run's usage; a resumed
    thread needs the total recorded at the end of its previous run.
"""
from __future__ import annotations

import datetime as dt
import json
import re
from pathlib import Path

FIELDS = ("input_tokens", "cache_read_tokens", "cache_write_tokens",
          "output_tokens", "reasoning_tokens", "cost_usd")
GROUPS = ("runner", "model", "work", "task", "outcome")


def _int(value):
    return value if type(value) is int and value >= 0 else None


def _money(value):
    return float(value) if type(value) in (int, float) and value >= 0 else None


def _null(reason: str, **extra) -> dict:
    return dict.fromkeys(FIELDS) | {"usage_source": None, "reason": reason} | extra


def _events(path: Path):
    """JSON objects from a transcript; stderr lines and broken lines are skipped."""
    with Path(path).open(encoding="utf-8", errors="replace") as stream:
        for line in stream:
            if not line.lstrip().startswith("{"):
                continue
            try:
                event = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(event, dict):
                yield event


def _add(total: dict, part: dict) -> dict:
    return {key: None if total.get(key) is None or part.get(key) is None else total[key] + part[key]
            for key in FIELDS}


def _claude_model_usage(mapping) -> dict | None:
    if not isinstance(mapping, dict) or not mapping:
        return None
    total: dict | None = None
    for u in mapping.values():
        if not isinstance(u, dict):
            return None
        part = {"input_tokens": _int(u.get("inputTokens")),
                "cache_read_tokens": _int(u.get("cacheReadInputTokens")),
                "cache_write_tokens": _int(u.get("cacheCreationInputTokens")),
                "output_tokens": _int(u.get("outputTokens")),
                "reasoning_tokens": _int(u.get("thinkingTokens")),
                "cost_usd": _money(u.get("costUSD"))}
        if part["input_tokens"] is None or part["output_tokens"] is None:
            return None
        total = part if total is None else _add(total, part)
    return total


def _claude_top_usage(u) -> dict | None:
    if not isinstance(u, dict) or _int(u.get("input_tokens")) is None or _int(u.get("output_tokens")) is None:
        return None
    details = u.get("output_tokens_details") if isinstance(u.get("output_tokens_details"), dict) else {}
    return {"input_tokens": _int(u.get("input_tokens")),
            "cache_read_tokens": _int(u.get("cache_read_input_tokens")),
            "cache_write_tokens": _int(u.get("cache_creation_input_tokens")),
            "output_tokens": _int(u.get("output_tokens")),
            "reasoning_tokens": _int(details.get("thinking_tokens")),
            "cost_usd": None}


def claude_usage(path: Path, resumed: bool) -> dict:
    results, model, version = [], None, None
    for e in _events(path):
        if e.get("type") == "system" and e.get("subtype") == "init":
            model = e.get("model") if isinstance(e.get("model"), str) else model
            version = e.get("claude_code_version") if isinstance(e.get("claude_code_version"), str) else version
        elif e.get("type") == "result":
            results.append(e)
    extra = {"reported_model": model, "client_version": version}
    if not results:
        return _null("no result event: the run was stopped or crashed before Claude reported usage", **extra)
    status = results[-1].get("subtype")
    scoped = [_claude_model_usage(r.get("model_usage_since_last_result")) for r in results]
    if all(s is not None for s in scoped):
        total = scoped[0]
        for s in scoped[1:]:
            total = _add(total, s)
        return total | {"usage_source": "result.model_usage_since_last_result",
                        "reason": None, "client_status": status} | extra
    tops = [_claude_top_usage(r.get("usage")) for r in results]
    if all(t is not None for t in tops):
        total = tops[0]
        for t in tops[1:]:
            total = _add(total, t)
        if not resumed and len(results) == 1:
            total["cost_usd"] = _money(results[0].get("total_cost_usd"))
        return total | {"usage_source": "result.usage", "client_status": status,
                        "reason": None if total["cost_usd"] is not None or not resumed
                        else "cost not reported for this run alone (resumed session)"} | extra
    return _null("result event without readable usage", client_status=status, **extra)


def _codex_total(u) -> dict | None:
    if not isinstance(u, dict):
        return None
    raw = {k: _int(u.get(k)) for k in ("input_tokens", "cached_input_tokens", "cache_write_input_tokens",
                                       "output_tokens", "reasoning_output_tokens")}
    if raw["input_tokens"] is None or raw["output_tokens"] is None:
        return None
    return raw


def codex_usage(path: Path, resumed: bool, baseline: dict | None) -> dict:
    """`baseline` is the thread's cumulative total at the end of its previous recorded run."""
    thread, last, failed = None, None, False
    for e in _events(path):
        kind = e.get("type")
        if kind == "thread.started" and isinstance(e.get("thread_id"), str):
            thread = e["thread_id"]
        elif kind == "turn.completed":
            total = _codex_total(e.get("usage"))
            last = total if total is not None else last
        elif kind in ("turn.failed", "error"):
            failed = True
    extra = {"thread_id": thread, "codex_thread_total": last}
    if last is None:
        why = "turn failed before Codex reported usage" if failed else "no completed turn: the run was stopped or crashed"
        return _null(why, **extra)
    start = None
    if not resumed:
        start = dict.fromkeys(last, 0)
    elif baseline and isinstance(baseline, dict):
        start = baseline
    if start is None:
        return _null("resumed Codex thread with no recorded total from its previous run", **extra)
    diff = {}
    for k, v in last.items():
        b = start.get(k)
        diff[k] = None if v is None or b is None else v - b
    if any(v is not None and v < 0 for v in diff.values()):
        return _null("Codex thread total went backwards since the recorded baseline", **extra)
    cached = diff["cached_input_tokens"]
    return {"input_tokens": None if diff["input_tokens"] is None or cached is None else diff["input_tokens"] - cached,
            "cache_read_tokens": cached, "cache_write_tokens": None,
            "output_tokens": diff["output_tokens"], "reasoning_tokens": diff["reasoning_output_tokens"],
            "cost_usd": None,
            "usage_source": "turn.completed.usage (thread total" + (", minus previous run's total)" if resumed else ")"),
            "reason": None} | extra


def last_codex_total(usage_path: Path, thread: str | None) -> dict | None:
    if not thread:
        return None
    found = None
    for row in read_rows(usage_path):
        if row.get("thread_id") == thread and isinstance(row.get("codex_thread_total"), dict):
            found = row["codex_thread_total"]
    return found


def measure(client: str, transcript: Path | None, conversation: str | None, usage_path: Path) -> dict:
    """Usage for one finished run. Never raises."""
    try:
        if client == "gemini":
            return _null("Gemini's output is not captured")
        if transcript is None or not Path(transcript).exists():
            return _null("transcript missing")
        if client == "claude":
            return claude_usage(transcript, resumed=bool(conversation))
        if client == "sol":
            baseline = last_codex_total(usage_path, conversation) if conversation else None
            return codex_usage(transcript, resumed=bool(conversation), baseline=baseline)
        return _null(f"unknown client {client!r}")
    except Exception as e:  # accounting is best effort by design
        return _null(f"could not read usage: {type(e).__name__}")


def record(usage_path: Path, *, token: str, runner: str, model: str, task: str, work: str,
           started: dt.datetime, ended: dt.datetime, exit_code, outcome: str | None,
           conversation: str | None, transcript: Path | None) -> dict:
    row = {"dispatch": token, "runner": runner, "model": model, "task": task, "work": work,
           "started": started.isoformat(), "ended": ended.isoformat(),
           "wall_seconds": round((ended - started).total_seconds()),
           "exit": exit_code, "outcome": outcome, "resumed": bool(conversation),
           "transcript": Path(transcript).name if transcript else None}
    row |= measure(model, transcript, conversation, usage_path)
    usage_path.parent.mkdir(parents=True, exist_ok=True)
    with usage_path.open("a", encoding="utf-8") as stream:
        stream.write(json.dumps(row, sort_keys=True) + "\n")
    return row


def read_rows(usage_path: Path) -> list:
    rows = []
    try:
        with Path(usage_path).open(encoding="utf-8") as stream:
            for line in stream:
                try:
                    row = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if isinstance(row, dict):
                    rows.append(row)
    except FileNotFoundError:
        pass
    return rows


NO_LOG = ("no published dispatch log", "ops unreadable", "incomplete dispatch record", None, "")


def report(rows: list, by: str, since: dt.datetime | None = None, outcomes: dict | None = None) -> str:
    """Totals and averages per group. `outcomes` maps dispatch tokens to outcomes
    found later in published logs, for runs whose log appeared after recording."""
    if by not in GROUPS:
        raise ValueError(f"--by must be one of {', '.join(GROUPS)}")
    groups: dict = {}
    for row in rows:
        try:
            started = dt.datetime.fromisoformat(row["started"])
        except (KeyError, TypeError, ValueError):
            continue
        if since and started < since:
            continue
        outcome = row.get("outcome")
        if outcome in NO_LOG:
            outcome = (outcomes or {}).get(row.get("dispatch")) or "no log"
        key = outcome if by == "outcome" else (row.get(by) or "?")
        g = groups.setdefault(key, {"runs": 0, "measured": 0, "costed": 0, "wall_seconds": 0} | dict.fromkeys(FIELDS, 0))
        g["runs"] += 1
        g["wall_seconds"] += row.get("wall_seconds") or 0
        if row.get("output_tokens") is not None:
            g["measured"] += 1
            for f in FIELDS:
                g[f] += row.get(f) or 0
            g["costed"] += row.get("cost_usd") is not None
    head = f"{by:<14}{'runs':>6}{'measured':>9}{'minutes':>9}{'fresh in':>12}{'cache read':>13}{'cache write':>12}{'output':>10}{'cost $':>9}  per measured run: output, cache read, cost"
    lines = [head, "-" * len(head)]
    for key, g in sorted(groups.items(), key=lambda kv: -(kv[1]["cost_usd"] or kv[1]["output_tokens"])):
        n = g["measured"] or 1
        cost = f"{g['cost_usd']:>9.2f}" if g["costed"] else f"{'—':>9}"
        per_cost = f"{g['cost_usd'] / g['costed']:.2f}" if g["costed"] else "—"
        lines.append(f"{str(key)[:13]:<14}{g['runs']:>6}{g['measured']:>9}{g['wall_seconds'] / 60:>9.0f}"
                     f"{g['input_tokens']:>12,}{g['cache_read_tokens']:>13,}{g['cache_write_tokens']:>12,}"
                     f"{g['output_tokens']:>10,}{cost}"
                     f"  {g['output_tokens'] // n:,}, {g['cache_read_tokens'] // n:,}, {per_cost}")
    lines.append("Unmeasured runs (Gemini, killed runs, resumed Codex threads without a baseline) count in runs and minutes only. "
                 "Costs are the clients' own estimates and appear only where a client reports one for the run alone.")
    return "\n".join(lines)


def outcomes_from_logs(logs: dict) -> dict:
    """{dispatch token: outcome} from run logs ({name: text})."""
    found = {}
    for body in logs.values():
        m = re.search(r"^dispatch:\s*([0-9a-f]{12})\s*$", body or "", re.M)
        if not m:
            continue
        o = re.search(r"outcome:\s*([a-z_ -]+?)(?:\s{2,}|$)", body, re.M)
        if o:
            found[m.group(1)] = o.group(1).strip()
    return found
