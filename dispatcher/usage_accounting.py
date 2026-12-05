"""Best-effort local usage accounting, independent of scheduling and recovery."""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import re
import subprocess
import sys
from pathlib import Path

UTC = dt.timezone.utc
METRICS = ("input_tokens", "cached_input_tokens", "output_tokens", "reasoning_tokens", "cost_usd")
REPORT_METRICS = ("wall_seconds", *METRICS)
GROUPS = ("runner", "model", "work", "task", "outcome")


def stamp(value):
    parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("a timezone is required")
    return parsed.astimezone(UTC)


def number(value, *, money=False):
    if value is None:
        return None
    if money:
        if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
            raise ValueError("invalid cost or duration")
    elif type(value) is not int or value < 0:
        raise ValueError("invalid token count")
    return value


class Unavailable(ValueError):
    """Only fixed, non-sensitive diagnostics are stored in the ledger."""


def null_usage(reason, reported_model=None):
    return dict.fromkeys(METRICS) | {
        "usage_source": None, "reason": reason, "reported_model": reported_model,
    }


def counts(usage, *, claude=False, camel=False, cost=None):
    if not isinstance(usage, dict):
        raise ValueError("missing usage object")
    if camel:
        keys = ("inputTokens", "cacheReadInputTokens", "outputTokens", "reasoningOutputTokens")
    elif claude:
        keys = ("input_tokens", "cache_read_input_tokens", "output_tokens", "reasoning_tokens")
    else:
        keys = ("input_tokens", "cached_input_tokens", "output_tokens", "reasoning_output_tokens")
    inp, cached, out, reasoning = (number(usage.get(key)) for key in keys)
    if inp is None or out is None:
        raise ValueError("missing input or output count")
    if claude:
        # Claude reports uncached, cache-read and cache-write input separately.
        # Codex's input already includes its cached input.
        creation = number(usage.get("cacheCreationInputTokens" if camel else "cache_creation_input_tokens"))
        inp += (cached or 0) + (creation or 0)
    if cached is not None and cached > inp:
        raise ValueError("cached count exceeds input")
    if reasoning is None:
        reasoning = number(usage.get("reasoningTokens" if camel else "reasoning_tokens"))
    return dict(zip(METRICS, (inp, cached, out, reasoning, number(cost, money=True))))


def summed(rows):
    if not rows:
        raise ValueError("no usage events")
    return {key: sum(row[key] for row in rows) if all(row[key] is not None for row in rows) else None
            for key in METRICS}


def difference(after, before):
    result = {}
    for key in METRICS:
        a, b = after[key], before[key]
        if a is None or b is None:
            result[key] = None
        elif a < b:
            raise ValueError("cumulative counter went backwards")
        else:
            result[key] = a - b
    return result


def same_counts(a, b):
    return all(a[key] == b[key] for key in ("input_tokens", "output_tokens")) and all(
        a[key] is None or b[key] is None or a[key] == b[key]
        for key in ("cached_input_tokens", "reasoning_tokens"))


def model_counts(mapping):
    if not isinstance(mapping, dict) or not mapping or not all(isinstance(u, dict) for u in mapping.values()):
        raise ValueError("invalid per-model usage")
    return summed([counts(u, claude=True, camel=True, cost=u.get("costUSD")) for u in mapping.values()])


def claude_usage(results, resumed, version):
    if not results:
        raise Unavailable("no final Claude result")
    final = results[-1]
    if final.get("subtype") == "error_during_execution":
        raise Unavailable("Claude execution error: final usage may be incomplete")
    # Since 2.1.277, resumed CLI sessions can restore earlier spend. Use an
    # explicitly run-scoped field when present; do not subtract an earlier
    # dispatch's total (manual turns or interrupted runs may intervene).
    if all("model_usage_since_last_result" in e for e in results):
        return summed([model_counts(e["model_usage_since_last_result"]) for e in results]), \
            "result.model_usage_since_last_result"
    match = re.match(r"^v?(\d+)\.(\d+)\.(\d+)(?:$|[-+])", version or "")
    old = bool(match and tuple(map(int, match.groups())) < (2, 1, 277))
    if resumed and not old:
        raise Unavailable("Claude resumed result scope unverified")
    if len(results) == 1:
        return counts(final.get("usage"), claude=True, cost=final.get("total_cost_usd")), \
            "result.usage / total_cost_usd"
    return model_counts(final.get("modelUsage")), "result.modelUsage (final)"


def codex_native_totals(thread_id, resumed, start, end, home=None):
    """Numeric cross-check from the exact local Codex rollout. The preceding
    counter includes any manual turns before this dispatch. No prompt data is
    retained. Missing, ambiguous or reset counters are not guessed.
    """
    if not isinstance(thread_id, str) or not re.fullmatch(
            r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}", thread_id):
        return None
    home = Path(home or os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    try:
        matches = []
        for directory in (home / "sessions", home / "archived_sessions"):
            for path in directory.rglob(f"rollout-*-{thread_id}.jsonl"):
                matches.append(path)
                if len(matches) > 1:
                    return None
        if len(matches) != 1:
            return None
        before = None if resumed else dict.fromkeys(METRICS, 0)
        last, verified = None, False
        with matches[0].open(encoding="utf-8") as stream:
            for line in stream:
                if not line.strip():
                    continue
                e = json.loads(line)
                payload = e.get("payload")
                if not isinstance(payload, dict):
                    continue
                if e.get("type") == "session_meta":
                    if payload.get("id") != thread_id:
                        return None
                    verified = True
                if e.get("type") != "event_msg" or payload.get("type") != "token_count":
                    continue
                info = payload.get("info")
                if not isinstance(info, dict) or not isinstance(info.get("total_token_usage"), dict):
                    continue
                when = stamp(e["timestamp"])
                if when > end:
                    break
                total = counts(info["total_token_usage"])
                if when < start:
                    if not resumed and any(total[k] for k in ("input_tokens", "output_tokens")):
                        return None
                    before = total
                else:
                    if last is not None:
                        difference(total, last)
                    last = total
        if verified and before is not None and last is not None:
            return before, difference(last, before)
    except (OSError, ValueError, TypeError, AttributeError, KeyError, OverflowError, RecursionError):
        pass
    return None


def codex_usage(turns, resumed, thread_id, start, end, scope="auto", home=None):
    if not turns:
        raise Unavailable("no completed Codex turn")
    rows = [counts(e.get("usage"), cost=e.get("usage", {}).get("cost_usd", e.get("cost_usd")))
            for e in turns]
    total = summed(rows)
    if scope not in ("auto", "turn", "cumulative"):
        raise Unavailable("invalid codex_usage_scope")
    if scope == "turn" or (len(rows) == 1 and not resumed):
        return total, "turn.completed.usage (sum)"
    native = codex_native_totals(thread_id, resumed, start, end, home)
    baseline = native[0] if native else (None if resumed else dict.fromkeys(METRICS, 0))
    cumulative = None
    if baseline is not None:
        try:
            for previous, following in zip(rows, rows[1:]):
                difference(following, previous)
            cumulative = difference(rows[-1], baseline)
        except ValueError:
            pass
    if scope == "cumulative":
        if cumulative is not None and (native is None or same_counts(cumulative, native[1])):
            return cumulative, "turn.completed.usage (cumulative final" + (" minus rollout baseline)" if resumed else ")")
        raise Unavailable("Codex cumulative usage lacks a verified baseline")
    if native:
        if same_counts(total, native[1]):
            return total, "turn.completed.usage (sum; rollout cross-check)"
        if cumulative is not None and same_counts(cumulative, native[1]):
            return cumulative, "turn.completed.usage (cumulative final; rollout cross-check)"
    # Increasing totals alone do not distinguish growing independent turns
    # from cumulative usage. Do not count an old conversation as a new run.
    raise Unavailable("Codex turn/cumulative scope or resume baseline unverified")


def read_transcript(path, client, *, resumed=False, start=None, end=None,
                    codex_scope="auto", codex_home=None):
    model, version, thread_id = None, None, None
    results, turns = [], []
    turn_starts, failed_turn = 0, False
    if client == "gemini":
        return null_usage("Gemini output is not captured")
    try:
        with Path(path).open(encoding="utf-8") as stream:
            for line in stream:
                # Stderr is merged into stdout. Plain diagnostics are not JSON
                # events, but a broken JSON object must not be silently ignored.
                if not line.lstrip().startswith("{"):
                    continue
                event = json.loads(line)
                kind = event.get("type")
                if client == "claude":
                    if kind == "system" and event.get("subtype") == "init":
                        model = event.get("model") if isinstance(event.get("model"), str) else model
                        version = event.get("claude_code_version") if isinstance(event.get("claude_code_version"), str) else version
                    elif kind == "result":
                        results.append(event)
                elif client == "sol":
                    if kind == "thread.started":
                        if thread_id and event.get("thread_id") != thread_id:
                            raise Unavailable("multiple thread identities in transcript")
                        thread_id = event.get("thread_id")
                        model = event.get("model") if isinstance(event.get("model"), str) else model
                    elif kind == "turn.started":
                        turn_starts += 1
                    elif kind == "turn.completed":
                        turns.append(event)
                    elif kind == "turn.failed":
                        failed_turn = True
        if client == "claude":
            metrics, source = claude_usage(results, resumed, version)
        elif client == "sol":
            if failed_turn or (turn_starts and turn_starts != len(turns)):
                raise Unavailable("incomplete or failed Codex turn")
            metrics, source = codex_usage(turns, resumed, thread_id, start, end, codex_scope, codex_home)
        else:
            return null_usage("unknown CLI")
        return metrics | {"usage_source": source, "reason": None, "reported_model": model}
    except FileNotFoundError:
        return null_usage("transcript missing", model)
    except (OSError, UnicodeError):
        return null_usage("transcript unreadable", model)
    except json.JSONDecodeError:
        return null_usage("malformed transcript JSON", model)
    except Unavailable as exc:
        return null_usage(str(exc), model)
    except (ValueError, TypeError, KeyError, AttributeError, OverflowError, RecursionError):
        return null_usage("missing or malformed usage event", model)


def make_record(meta, completion):
    start = stamp(meta["start"])
    if completion is None:
        end, reason = dt.datetime.now(UTC), "wrapper ended without confirmed completion"
    else:
        end, reason = stamp(completion["end"]), completion.get("reason")
    metrics = null_usage(reason) if reason else read_transcript(
        meta["transcript"], meta["client"], resumed=meta["resumed"], start=start, end=end,
        codex_scope=meta.get("codex_scope", "auto"))
    actual_model = metrics.pop("reported_model")
    return {key: meta[key] for key in ("dispatch", "runner", "task", "work", "client")} | {
        "model": actual_model or meta["model"],
        "model_source": "reported" if actual_model else meta["model_source"],
        "start": start.isoformat(), "end": end.isoformat(),
        "wall_seconds": max(0, (end - start).total_seconds()),
    } | metrics


def start_observer(script, path, meta):
    """Ordinary detached Python process, not a model worker. Its private
    stdin closes if the supervising wrapper dies. No dispatcher lock, no wait.
    """
    try:
        flags = (getattr(subprocess, "DETACHED_PROCESS", 0) |
                 getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)) if os.name == "nt" else 0
        return subprocess.Popen([sys.executable, str(script), "usage-worker", str(path), json.dumps(meta)],
                                stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                close_fds=True, creationflags=flags, start_new_session=os.name != "nt")
    except Exception:
        return None


def finish_observer(observer, end, reason=None):
    if observer is None:
        return
    try:
        # One tiny message on a private, empty pipe: no wait, communicate,
        # transcript scan or shared accounting lock in the run wrapper.
        observer.stdin.write(json.dumps({"end": end.isoformat(), "reason": reason}).encode("utf-8"))
    except Exception:
        pass
    finally:
        try:
            observer.stdin.close()
        except Exception:
            pass


def append_record(path, row, lock_class):
    # Serialize writers on this host. Only observers can wait on usage.lock.
    held = lock_class(path.with_suffix(".lock"))
    if not held.acquire(wait_seconds=5):
        return
    try:
        with path.open("a", encoding="utf-8", newline="\n") as stream:
            stream.write(json.dumps(row, ensure_ascii=True, allow_nan=False) + "\n")
    finally:
        held.release()


def worker(args, lock_class):
    try:
        path, raw = args
        meta = json.loads(raw)
        message = sys.stdin.buffer.read()
        try:
            completion = json.loads(message) if message else None
        except (ValueError, UnicodeError):
            completion = None
        try:
            row = make_record(meta, completion)
        except Exception:
            end = completion.get("end") if isinstance(completion, dict) else dt.datetime.now(UTC).isoformat()
            row = make_record(meta, {"end": end, "reason": "usage reader failed"})
        append_record(Path(path), row, lock_class)
    except Exception:
        # Local disk/lock/process failure is best effort, never run failure.
        pass
    return 0


def log_outcomes(bodies, tokens):
    """Join only on the exact dispatch field, never task or conversation."""
    result = {}
    for body in bodies:
        matches = re.findall(r"(?m)^dispatch:[ \t]*(\S+)[ \t]*\r?$", body)
        if len(matches) != 1 or matches[0] not in tokens:
            continue
        token = matches[0]
        m = re.search(r"(?m)^task:[^\r\n]*?[ \t]+outcome:[ \t]*([^\r\n]+)", body)
        if m is None:
            m = re.search(r"(?m)^outcome:[ \t]*([^\r\n]+)", body)
        result[token] = "multiple logs" if token in result else (
            m.group(1).strip() if m and m.group(1).strip() else "outcome not recorded")
    return result


def read_records(path, since=None):
    rows, skipped = [], 0
    try:
        with path.open(encoding="utf-8") as stream:
            for line in stream:
                if not line.strip():
                    continue
                try:
                    row = json.loads(line)
                    if not isinstance(row, dict) or not isinstance(row.get("dispatch"), str) or not row["dispatch"]:
                        raise ValueError("invalid usage row")
                    start = stamp(row["start"])
                    for key in REPORT_METRICS:
                        number(row.get(key), money=key in ("wall_seconds", "cost_usd"))
                    if since is None or start >= since:
                        rows.append(row)
                except (ValueError, TypeError, AttributeError, KeyError, OverflowError, RecursionError):
                    skipped += 1
    except FileNotFoundError:
        pass
    return rows, skipped


def summarise(rows, by=None, outcomes=None):
    groups = {}
    for row in rows:
        group = (outcomes or {}).get(row["dispatch"], "no log") if by == "outcome" else (
            str(row.get(by) or "unknown") if by else "all")
        groups.setdefault(group, []).append(row)
    report = {}
    for group, records in sorted(groups.items()):
        stats = {"runs": len(records)}
        for key in REPORT_METRICS:
            known = [row[key] for row in records if row.get(key) is not None]
            stats[key] = {"known": len(known), "total": sum(known) if known else None,
                          "average": sum(known) / len(known) if known else None}
        report[group] = stats
    return report


def report_command(path, args, load_outcomes):
    parser = argparse.ArgumentParser(prog="dispatcher.py usage")
    parser.add_argument("--since", type=stamp, help="inclusive run start, ISO-8601 with UTC offset")
    parser.add_argument("--by", choices=GROUPS)
    try:
        options = parser.parse_args(args)
    except SystemExit as exc:
        return exc.code
    try:
        rows, skipped = read_records(path, options.since)
        outcomes = load_outcomes({row["dispatch"] for row in rows}) if options.by == "outcome" and rows else {}
    except Exception:
        print("Could not read local usage or the current ops run logs.", file=sys.stderr)
        return 1
    if skipped:
        print(f"Skipped {skipped} malformed usage line(s).", file=sys.stderr)
    report = summarise(rows, options.by, outcomes)
    if not report:
        print("No usage records in this period.")
        return 0
    for group, stats in report.items():
        print(f"{options.by or 'group'}: {group} — {stats['runs']} run(s)")
        for key in REPORT_METRICS:
            values = stats[key]
            if values["known"]:
                total, average = values["total"], values["average"]
                if key == "cost_usd":
                    display = f"total={total:.6f}, average={average:.6f}"
                elif key == "wall_seconds":
                    display = f"total={total:.2f}, average={average:.2f}"
                else:
                    display = f"total={total}, average={average:.2f}"
            else:
                display = "total=unknown, average=unknown"
            print(f"  {key}: {display} ({values['known']}/{stats['runs']} known)")
    return 0
