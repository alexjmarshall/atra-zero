"""M1.LPA phase 1, part 1: compact QUEUE.md lines into task briefs (proposal M1.LP, sections 1-2).

Deterministic and re-runnable: run it on the latest ops just before adoption, then run check.py.
Usage: python compact.py <ops checkout> <base revision label>

For every task line in QUEUE.md (QUEUE-M0.md is never touched) whose text after the first ` · **`
is longer than LIMIT characters, that text moves to reviews/tasks/<id>.md as a snapshot, and the line keeps:
  - everything before the first ` · **` (every field, untouched);
  - every reviewer/author marker (`Not by X`, `approved by ...`, in any case), verbatim and in order;
  - every ruling link (an issue comment URL) and every other GitHub issue/PR link, in order;
  - every revision pin (any 7-40 character hex token containing a letter, wherever it appears), in order;
  - the current status clause (the first clause) when it is no longer than STATUS_MAX characters;
  - the task's statement: its title (the span adjudicated in TITLES, or else the last bold span),
    verbatim from the text.

The snapshot is the text word for word except one reversible change (M1.LPR round 1, finding 1): a
relative link destination gets the prefix `../../`, so that it resolves from reviews/tasks/ to the same
file it resolved to from the root of ops. check.py strips the prefix and requires the line's text back.

The brief says, above the snapshot, that the current queue line and adopted rulings govern, and that
statuses and the steps they asked for are history, not instructions to repeat (finding 2). A done task's
brief says it is a receipt.

Lines in SKIP are left alone: the review task of this migration and its neighbour change on ops while
the candidate is under review, and leaving them lets git merge those changes without a conflict.
A brief that already exists is never edited; the script refuses rather than overwrite it.
"""
import os, re, sys

HEADER_OLD = "Change only the fields; keep each task on one line."
HEADER_NEW = ("Change the fields and replace the status clause; keep the live markers and the brief link "
              "(RUN.md, *A task's line*); keep each task on one line, aiming for under 1,500 characters.")
LIMIT = 500
STATUS_MAX = 600
SKIP = {"M1.LPA", "M1.LPR"}
LINE = re.compile(r"^- \[(.)\] (M\d+(?:\.[A-Za-z0-9]+)*) · ")
MARKER = re.compile(r"(?:[Nn]ot by \w+|approved by [a-z, —-]+?(?=;| ·|\*\*|$))")
ISSUE = re.compile(r"https://github\.com/[\w.-]+/[\w.-]+/(?:issues|pull)/\d+(?:#issuecomment-\d+)?")
PIN = re.compile(r"\b(?=[0-9a-f]*[a-f])([0-9a-f]{7,40})\b")  # all-digit tokens are CI run ids, not revisions
# A relative Markdown link destination: not a URL, not an in-page anchor.
RELLINK = re.compile(r"\]\((?!https?:|mailto:|#)([^)\s]+)\)")
PREFIX = "../../"
# A bold span that reads as a status rather than a task statement. A line whose last bold span matches
# must have its statement adjudicated by hand in TITLES; the script refuses otherwise.
STATUSLIKE = re.compile(r"(?i)^(built|merged|approved|round \d|findings|drafted|done|review|returned|designer|"
                        r"candidate|checkpoint|adopted|deployment|exact|third|(one|two|three|four|five)( shared)? findings?)")
# Hand-adjudicated statements (M1.LPR round 1, finding 2): each value is a verbatim substring of the line's
# text. When a bold span starts with it, the whole span is kept bold; a phrase that is not bold in the text
# is kept as `**Task:** <phrase>`.
TITLES = {
    "M1.ACN": "Amend for [designer's direct chat ruling](reviews/M1.24oa-designer-ruling.md)",
    "M1.ACK": "Amend for [designer's direct chat ruling](reviews/M1.24oa-designer-ruling.md)",
    "M1.ACR": "Amend for [designer's direct chat ruling](reviews/M1.24oa-designer-ruling.md)",
    "M1.ACG": "Amend for [designer's direct chat ruling](reviews/M1.24oa-designer-ruling.md)",
    "M1.24oa": "P7-I3 and P7-I8.",
    "M1.ASQ": "Amend Part 8's `crash:fault` schema for `status question`",
    "M1.RCA": "Round 0 corrections and designer-authorised single-review gate",
    "M1.RCD": "Review [PR #53](https://github.com/alexjmarshall/atra-zero/pull/53)",
    "M1.RGF": "binds each approval to one destination (header, verified legacy #36 binding, else main)",
}


def uniq(seq):
    seen, out = set(), []
    for x in seq:
        if x not in seen:
            seen.add(x)
            out.append(x)
    return out


def bold_spans(rest: str):
    return re.findall(r"\*\*(.+?)\*\*", rest)


def title_of(rest: str, tid: str) -> str:
    """The task's statement, verbatim from the text, or refuse."""
    spans = bold_spans(rest)
    if tid in TITLES:
        t = TITLES[tid]
        if t not in rest:
            sys.exit(f"refusing: {tid}: adjudicated title not found verbatim: {t!r}")
        whole = [s for s in spans if s.startswith(t)]
        return f"**{whole[0]}**" if whole else f"**Task:** {t}"
    if not spans or STATUSLIKE.match(spans[-1]):
        sys.exit(f"refusing: {tid}: last bold span {spans[-1] if spans else None!r} reads as a status; adjudicate it in TITLES")
    return f"**{spans[-1]}**"


def relocate(text: str) -> str:
    return RELLINK.sub(lambda m: f"]({PREFIX}{m.group(1)})", text)


def unrelocate(text: str) -> str:
    return re.sub(r"\]\(" + re.escape(PREFIX), "](", text)


def compact_line(raw: str, tid: str):
    head, sep, rest = raw.partition(" · **")
    if not sep or len(rest) <= LIMIT or tid in SKIP:
        return None
    rest = "**" + rest
    clauses = rest.split(" · **")
    status = clauses[0] if len(clauses) > 1 and len(clauses[0]) <= STATUS_MAX else ""
    markers = uniq(m.group(0).strip() for m in MARKER.finditer(rest))
    links = uniq(ISSUE.findall(rest))
    pins = uniq(next(g for g in m.groups() if g) for m in PIN.finditer(rest))
    brief = f"reviews/tasks/{tid}.md"
    parts = [f"**Brief:** [{brief}]({brief}), read before any work on this task (instructions, status history and provenance)"]
    if markers:
        parts.append("; ".join(markers) + ";")
    if links:
        parts.append("links: " + ", ".join(f"[{u.split('/')[-1]}]({u})" for u in links))
    if pins:
        parts.append("pins: " + ", ".join(f"`{p}`" for p in pins))
    new = head + " · " + " · ".join(parts)
    if status:
        new += " · " + status
    t = title_of(rest, tid)
    if t not in status:
        new += " · " + t
    return new, rest


def brief_text(tid: str, state: str, base: str, rest: str) -> str:
    lead = ("**Receipt.** This task was done (`[x]`) when its line moved here; nothing below is an instruction to act on. "
            if state == "x" else "")
    return (f"# {tid}: task brief\n\n"
            f"{lead}Moved from its QUEUE.md line at `ops@{base}` by M1.LPA (proposal M1.LP, section 2). "
            "**What governs:** the task's current line in QUEUE.md (its state, fields, markers, pins and status clause) "
            "and any adopted ruling govern over this snapshot, and a section added below this one governs over the "
            "sections before it. The snapshot keeps the task's obligations: its statement, requirements, the designer's "
            "instructions and rulings, and the findings and controls asked of it, which remain in force unless the current "
            "line, a later section or a ruling replaces them. Its statuses (an earlier round, revision, verdict or test count) "
            "and the steps they asked for then (reviewing or rerunning a check at an old revision, merging, setting a state) "
            "are history, not instructions to repeat; the newest status is the one at the start of the snapshot, and "
            "the current line's status replaces it.\n\n"
            "Read this brief before any work on the task (building, reviewing, answering findings, merging or resuming). "
            "It is never edited; a new instruction or ruling is added below as a new section with its own provenance.\n\n"
            f"## The line's text at `ops@{base}`\n\n"
            "Word for word, except that each relative link has the prefix `../../`, so that it opens the same file "
            "from this folder as it did from the root of `ops`.\n\n"
            f"{relocate(rest)}\n")


SNAPSHOT_MARK = "from this folder as it did from the root of `ops`.\n\n"


def snapshot_of(brief: str) -> str:
    """The original line text recovered from a brief (check.py's inverse)."""
    return unrelocate(brief.split(SNAPSHOT_MARK, 1)[1].rstrip("\n"))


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
            f.write(brief_text(tid, m.group(1), base, rest))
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
