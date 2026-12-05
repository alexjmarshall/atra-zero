"""M1.LPA phase 1, part 1: compact QUEUE.md lines into task briefs (proposal M1.LP, sections 1-2).

Deterministic and re-runnable: run it on the latest ops just before adoption, then run check.py.
Usage: python compact.py <ops checkout> <base revision label>

For every task line in QUEUE.md (QUEUE-M0.md is never touched) whose text after the first ` · **`
is longer than LIMIT characters, the whole of that text moves verbatim to reviews/tasks/<id>.md,
and the line keeps:
  - everything before the first ` · **` (every field, untouched);
  - every reviewer/author marker (`Not by X`, `approved by ...`, in any case), verbatim and in order;
  - every ruling link (an issue comment URL) and every other GitHub issue/PR link, in order;
  - every revision pin (any 7-40 character hex token containing a letter, wherever it appears), in order;
  - the current status clause (the first clause) when it is no longer than STATUS_MAX characters;
  - the task's title (the bold opening of its last clause).
Nothing is summarised or reworded: the line only loses text that is in the brief word for word.
A brief that already exists is never edited; the script refuses rather than overwrite it.
"""
import os, re, sys

HEADER_OLD = "Change only the fields; keep each task on one line."
HEADER_NEW = ("Change the fields and replace the status clause; keep the live markers and the brief link "
              "(RUN.md, *A task's line*); keep each task on one line, aiming for under 1,500 characters.")
LIMIT = 500
STATUS_MAX = 600
LINE = re.compile(r"^- \[(.)\] (M\d+(?:\.[A-Za-z0-9]+)*) · ")
MARKER = re.compile(r"(?:[Nn]ot by \w+|approved by [a-z, —-]+?(?=;| ·|\*\*|$))")
ISSUE = re.compile(r"https://github\.com/[\w.-]+/[\w.-]+/(?:issues|pull)/\d+(?:#issuecomment-\d+)?")
PIN = re.compile(r"\b(?=[0-9a-f]*[a-f])([0-9a-f]{7,40})\b")  # all-digit tokens are CI run ids, not revisions


def uniq(seq):
    seen, out = set(), []
    for x in seq:
        if x not in seen:
            seen.add(x)
            out.append(x)
    return out


def title_of(rest: str) -> str:
    last = rest.split(" · **")[-1]
    if last.startswith("**"):  # a one-clause line: rest itself starts with **
        last = last[2:]
    m =re.match(r"(.*?)\*\*", last)
    return f"**{m.group(1).strip()}**" if m and m.group(1).strip() else ""


def compact_line(raw: str, tid: str):
    head, sep, rest = raw.partition(" · **")
    if not sep or len(rest) <= LIMIT:
        return None
    rest = "**" + rest
    clauses = rest.split(" · **")
    status = clauses[0] if len(clauses) > 1 and len(clauses[0]) <= STATUS_MAX else ""
    markers = uniq(m.group(0).strip() for m in MARKER.finditer(rest))
    links = uniq(ISSUE.findall(rest))
    pins = uniq(next(g for g in m.groups() if g) for m in PIN.finditer(rest))
    brief = f"reviews/tasks/{tid}.md"
    parts = [f"**Brief:** [{brief}]({brief}), read before any work on this task (instructions, status history and provenance, verbatim)"]
    if markers:
        parts.append("; ".join(markers) + ";")
    if links:
        parts.append("links: " + ", ".join(f"[{u.split('/')[-1]}]({u})" for u in links))
    if pins:
        parts.append("pins: " + ", ".join(f"`{p}`" for p in pins))
    new = head + " · " + " · ".join(parts)
    if status:
        new += " · " + status
    t = title_of(rest)
    if t:
        new += " · " + t
    return new, rest


def main(root: str, base: str):
    qpath = os.path.join(root, "QUEUE.md")
    text = open(qpath, encoding="utf-8", newline="").read()
    out, moved = [], []
    for raw in text.split("\n"):
        cr = "\r" if raw.endswith("\r") else ""
        line = raw[:-1] if cr else raw
        m = LINE.match(line)
        res = compact_line(line, m.group(2)) if m else None
        if res is None:
            out.append(raw)
            continue
        new, rest = res
        tid = m.group(2)
        bpath = os.path.join(root, "reviews", "tasks", f"{tid}.md")
        if os.path.exists(bpath):
            sys.exit(f"refusing: {bpath} exists; briefs are never edited")
        os.makedirs(os.path.dirname(bpath), exist_ok=True)
        with open(bpath, "w", encoding="utf-8", newline="\n") as f:
            f.write(f"# {tid}: task brief\n\n"
                    f"Moved verbatim from its QUEUE.md line at `ops@{base}` by M1.LPA (proposal M1.LP, section 2). "
                    "This text is authoritative for the task exactly as the queue line's text was: read it before any work "
                    "on the task (building, reviewing, answering findings, merging or resuming). It is never edited; a new "
                    "instruction or ruling is added below with its own provenance.\n\n"
                    f"## The line's text at `ops@{base}`\n\n{rest}\n")
        out.append(new + cr)
        moved.append((tid, len(line), len(new)))
    text = "\n".join(out)
    if text.count(HEADER_OLD) != 1:
        sys.exit("refusing: queue header rule not found exactly once")
    text = text.replace(HEADER_OLD, HEADER_NEW)
    open(qpath, "w", encoding="utf-8", newline="").write(text)
    for tid, a, b in moved:
        print(f"{tid}\t{a}\t{b}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
