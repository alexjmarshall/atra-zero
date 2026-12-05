"""M1.LPA phase 1, part 1: compact QUEUE.md lines into task briefs (proposal M1.LP, sections 1-2).

Deterministic and re-runnable: run it on the latest ops just before adoption, then run check.py.
Usage: python compact.py <ops checkout> <base revision label>

For every task line in QUEUE.md (QUEUE-M0.md is never touched) whose text after the first ` · **`
is longer than LIMIT characters, that text moves to reviews/tasks/<id>.md as a snapshot, and the line keeps:
  - everything before the first ` · **` (every field, untouched);
  - every reviewer/author marker (`Not by X`, `approved by ...`, in any case), verbatim and in order;
  - every ruling link (an issue comment URL) and every other GitHub issue/PR link, in order;
  - every revision pin (any 7-40 character hex token containing a letter, wherever it appears), in order;
  - the current status clause (the first clause) verbatim; the script refuses if it is over STATUS_MAX;
  - the task's statement, adjudicated by hand for every compacted line in TITLES.

Only settled lines are compacted (M1.LPR round 2, finding 1; the designer's choice, 5 December 2026):
done (`[x]`), parked (`[-]`), or not started (`[ ]`) with no claim. A live line (to review, findings,
approved, waiting, or claimed) stays word for word, so its current status, scope and splits stay where
a run reads them; the line rule compacts it the next time a run changes its state.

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
COMPACTED_STATES = {"x", "-"}  # and " " when unclaimed (see settled())
# The task's statement for every compacted line, adjudicated by hand (M1.LPR round 2, finding 2); nothing is
# chosen by a heuristic. A value is either the start of a bold span in the line's text (the whole span is kept,
# verbatim) or `Task: <statement>`, a short statement written here where the text has no bold span that names
# the task (kept as `**Task:** <statement>`; the obligation itself stays verbatim in the brief). The script
# refuses a compacted line with no entry, and a span that isn't in the text.
TITLES = {
    "M1.RGF": "Task: review [PR #47](https://github.com/alexjmarshall/atra-zero/pull/47), review-gate routing on `main`: "
              "each approval bound to one destination and each candidate to the scope trusted metadata expects",
    "M1.RGO": "Review companion ops workflow gate routing",
    "M1.RGT": "Verify deployed gate routing and regression coverage.",
    "M1.7": "The writer.",
    "M1.10": "Requests, admissions and receipts.",
    "M1.11o": "Refresh the death record schema and independently verify the adopted identity.",
    "M1.12": "A player's message and a session's opening.",
    "M1.13o": "Tests of a blind correction's key and salt,",
    "M1.14": "The writer's loop, and waits.",
    "M1.15": "The preparer's occasions.",
    "M1.16": "The steward's releases and notices.",
    "M1.17": "Opening a book, phase 1.",
    "M1.18": "Opening a book, phases 2 and 3.",
    "M1.27": "Quotations that don't split cleanly.",
    "M1.28oa": "Take the `todo` mark off M1.28o's creation test",
    "M1.4o": "Ledger vectors.",
    "M1.4oa": "Run the ledger vectors against M1.4's fold",
    "M1.22o": "The conformance harness, part 2.",
    "M1.9oa": "Run the writer checks against the writer.",
    "M1.10o": "Tests of requests, receipts and outboxes.",
    "M1.18o": "Tests of opening a book.",
    "M1.18ob": "Task: P8-L2's genesis fork, first part (restores split to M1.18od; the installation's window and copies to M1.18oe)",
    "M1.24o": "Split: book-chain and fiction-time invariants only (P7-I1, P4-T17).",
    "M1.ACNo": "Independent schema/vector and synthetic release-notification controls",
    "M1.24oc": "P7-I12 and P7-I13.",
    "M1.24og": "P9-I1.",
    "M1.24oh": "Mandatory full M1 invariant binding.",
    "M1.25o": "The crash matrix over M1's commit kinds.",
    "M1.AQ": "Amend Part 1's speech and relay requirements.",
    "M1.AT": "Amend The Table's future interface requirements.",
    "M1.27o": "Independent deterministic quotation vectors.",
    "M1.AG": "Amend Part 8 and its checker for atomic glance settlement and the waiting reference.",
    "M1.ASQ": "Amend Part 8's `crash:fault` schema for `status question`",
    "M1.AR8": "Amend Part 8 for malformed-message refusal.",
    "M1.AR1": "Amend Part 1 for the durable relay refusal.",
    "M1.AH": "Amend Part 1 for the date of a history line.",
    "M1.ADI": "Task: delegated technical amendment, the sequence `id` of the death record in Part 1's `record:death` view schema",
    "M1.ADIe": "Execute Gemini's independent M1.ADI probe packet read-only",
    "M1.RCA": "Task: recovery-attribution gate update on [PR #49](https://github.com/alexjmarshall/atra-zero/pull/49): "
              "recovered contributors count as authors, and one exact-revision eligible approval",
    "M1.RCP": "Review [PR #50](https://github.com/alexjmarshall/atra-zero/pull/50), the designer-requested structured run results",
    "M0.7c": "The inference port",
}


def settled(state: str, head: str) -> bool:
    """Done, parked, or not started and unclaimed: the lines this migration compacts."""
    by = re.search(r"· by (\S+)", head)
    return state in COMPACTED_STATES or (state == " " and (by is None or by.group(1) == "—"))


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
    if tid not in TITLES:
        sys.exit(f"refusing: {tid}: no adjudicated statement in TITLES")
    t = TITLES[tid]
    if t.startswith("Task: "):
        return f"**Task:** {t[6:]}"
    whole = [s for s in bold_spans(rest) if s.startswith(t)]
    if not whole:
        sys.exit(f"refusing: {tid}: adjudicated span is not the start of a bold span in the text: {t!r}")
    return f"**{whole[0]}**"


def relocate(text: str) -> str:
    return RELLINK.sub(lambda m: f"]({PREFIX}{m.group(1)})", text)


def unrelocate(text: str) -> str:
    return re.sub(r"\]\(" + re.escape(PREFIX), "](", text)


def compact_line(raw: str, tid: str, state: str):
    head, sep, rest = raw.partition(" · **")
    if not sep or len(rest) <= LIMIT or tid in SKIP or not settled(state, head):
        return None
    rest = "**" + rest
    clauses = rest.split(" · **")
    status = clauses[0] if len(clauses) > 1 else ""
    if len(status) > STATUS_MAX:
        sys.exit(f"refusing: {tid}: status clause over {STATUS_MAX} characters; a merge note or status is never dropped")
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
        res = compact_line(line, m.group(2), m.group(1)) if m else None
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
