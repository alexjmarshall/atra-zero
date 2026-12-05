"""M1.LPA phase 1, part 2: split RUN.md into a core and two procedure files, and add the adopted
rule text (proposal M1.LP, sections 1, 2, 3 and 5).

Deterministic and re-runnable on the latest ops: python split.py <ops checkout>
Every edit is declared below (EDITS for in-place span replacements, ADDED for new paragraphs);
check.py reverses exactly these and requires the result to equal the old RUN.md paragraph for
paragraph. The script refuses if any declared old span is not found exactly once.
"""
import os, re, sys

R = "procedures/rulings.md"
M = "procedures/milestones.md"

# (file, old span, new span, kind) — kind: a = cross-reference, b = relative link from procedures/,
# c = step 2's reading list, d = the schedule sentence. Applied after the split, in each file.
EDITS = [
    ("RUN.md", "Each starts a run every hour, Claude at :07, Sol at :27 and Gemini at :47 (Edmonton time), so two or three runs are often live at once.",
     "The dispatcher on the designer's computer wakes a run when its model has work, and the designer may start one himself; either way a run follows the same steps, and two or three runs are often live at once.", "d"),
    ("RUN.md", "after the activation fence below has been passed",
     f"after the activation fence (in [{R}]({R})) has been passed", "a"),
    ("RUN.md", "is a **delegated technical amendment** (*Rulings and amendments*, below)",
     f"is a **delegated technical amendment** (*Rulings and amendments*, [{R}]({R}))", "a"),
    ("RUN.md", "making a delegated technical amendment (*Rulings and amendments*, below)",
     f"making a delegated technical amendment (*Rulings and amendments*, [{R}]({R}))", "a"),
    ("RUN.md", "(*A change to `main`*, the `amend` procedure)",
     f"(*A change to `main`* in [{M}]({M}), the `amend` procedure in [{R}]({R}))", "a"),
    ("RUN.md", "then follow *Rulings and amendments*, below.",
     f"then read [{R}]({R}) in full and follow *Rulings and amendments* there.", "a"),
    ("RUN.md", "a `round: <n>` line (*The review cycle*).",
     f"a `round: <n>` line (*The review cycle*, [{M}]({M})).", "a"),
    ("RUN.md", "every condition of a delegated technical amendment (*Rulings and amendments*), add",
     f"every condition of a delegated technical amendment (*Rulings and amendments*: read [{R}]({R}) in full before deciding), add", "a"),
    ("RUN.md", "any file in `reviews/` about the task you take, and PLAN.md on `main`.",
     "any file in `reviews/` about the task you take (its brief, `reviews/tasks/<id>.md`, whenever its line links one: read it before any work on the task), "
     "every procedure file your path enters (*Rulings and amendments* and *Milestones*, at the end of this file, list the entry points), and PLAN.md on `main`.", "c"),
    (R, "under his standing authority", "under his standing authority", None),  # anchor check only
    (R, "as *A change to `main`*, below.", f"as *A change to `main`* ([milestones.md](milestones.md)).", "a"),
    (R, "(the review brief, *Milestones*, below)", "(the review brief, *Milestones*, [milestones.md](milestones.md))", "a"),
]
EDITS = [e for e in EDITS if e[3]]

# Relative links in moved text, rewritten to resolve from procedures/ (kind b).
LINK = re.compile(r"\]\((?!https?:|#|\.\./)([^)]+)\)")

HEADER = ("Part of [RUN.md](../RUN.md), moved here unchanged by M1.LPA (proposal M1.LP, section 3) apart from listed "
          "cross-references and links. *The rules that never bend* and *A run, in order* in RUN.md govern this file; "
          "\"step n\" means that step of RUN.md, and paths in backticks are from the root of `ops`.")

ENTRY_R = (f"Moved, unchanged, to [{R}]({R}). **Read it in full before going on**, whatever your task and whether you are "
           "building, reviewing, answering findings, merging or resuming, whenever you: carry out a ruling (step 2a); work on an "
           "`amend` task in any way, including its review, findings and merge; meet a specification that is silent or contradicts "
           "itself (step 7), before choosing between an `amend` task and an options note; or rely on delegated authority at all, "
           "where you first check its activation fence (M1.DP `[x]` on the current `ops`). When in doubt, read it.")
ENTRY_M = (f"Moved, unchanged, to [{M}]({M}). **Read it in full before going on**, whatever your task and whether you are "
           "authoring, reviewing, answering findings, approving or merging, whenever you: work on a milestone review, `consolidate`, "
           "`close` or planning task; reassign a review; work on a change to `main` that isn't a milestone (a workflow, the gate, "
           "PLAN.md, including an amendment's PLAN.md change); work on a special infrastructure change to `ops` made by pull request "
           "(a workflow, the dispatcher, or a migration of this protocol or the queue), including its review, findings, approval "
           "and the designer's merge; or carry out a handoff the designer has authorised after a gate passes. `HOLD`, `STOP` and "
           "`STOP-<model>` still end a run at step 0: this list never permits reading on or working under them without the "
           "designer's explicit authorisation. When in doubt, read it.")
LINE_RULE = ("**A task's line (M1.LP, sections 1 and 2).** A line holds its fields, its live markers, one status clause and the "
             "task's statement. When you change a task's state, replace the status clause; don't put a new one in front of the old. "
             "History lives in `reviews/`, the log and git. Never drop, truncate or reorder a field (every `after` id included), and "
             "keep on the line, in the exact form the dispatcher matches: `Not by <Model>` (capital `N`, one per excluded model), "
             "`approved by <model>[, <model>]` (ended by `;`, ` ·` or the end of the line), every ruling link (`#issuecomment-…`) and "
             "every revision pin the task or its gate relies on. Aim for under 1,500 characters; that target yields to all of the "
             "above. An instruction longer than about 500 characters (a ruling's requirements, a designer's brief, a correction's "
             "controls) goes verbatim, with its provenance, in `reviews/tasks/<id>.md`, which the line links in one sentence; a brief "
             "is never edited, and a new instruction is added below the old with its own provenance. Don't edit `QUEUE-M0.md`.")
PAUSE_RULE = ("**Elective process work waits until M1 merges (M1.LP, section 5).** Until then, queue no new elective `process` or "
              "infrastructure task; queue the idea as a parked (`[-]`) `process` task for M1's close. Exempt: repairs to something "
              "actually broken (a run can't complete, a check gives a wrong result, a workflow fails); rollouts the designer has "
              "already authorised; carrying out rulings and other mandatory governance; and any new explicit direction from the "
              "designer. A parked idea never blocks milestone close, never changes required work, and grants no permission to skip "
              "an infrastructure review.")

# New paragraphs: (file, inserted after the paragraph that starts with, text). None = at the top / at the end.
ADDED = [
    ("RUN.md", "**This file changes between milestones.**", PAUSE_RULE),
    ("RUN.md", "**4. Claim it.**", LINE_RULE),
    ("RUN.md", "<end>", "## Rulings and amendments"),
    ("RUN.md", "<end>", ENTRY_R),
    ("RUN.md", "<end>", "## Milestones"),
    ("RUN.md", "<end>", ENTRY_M),
    (R, "<top>", HEADER),
    (M, "<top>", HEADER),
]


def paras(text):
    return text.split("\n\n")


def main(root):
    path = os.path.join(root, "RUN.md")
    raw = open(path, encoding="utf-8", newline="").read()
    crlf = "\r\n" in raw
    text = raw.replace("\r\n", "\n").rstrip("\n")
    i, j = text.index("\n\n## Rulings and amendments\n"), text.index("\n\n## Milestones\n")
    files = {"RUN.md": text[:i], R: text[i + 2:j], M: text[j + 2:]}
    for f, old, new, _ in EDITS:
        n = files[f].count(old)
        if n != 1:
            sys.exit(f"refusing: {f}: expected one occurrence of {old!r}, found {n}")
        files[f] = files[f].replace(old, new)
    rewritten = []
    for f in (R, M):
        def fix(m):
            rewritten.append((f, m.group(1)))
            return f"](../{m.group(1)})"
        files[f] = LINK.sub(lambda m: m.group(0) if m.group(1) in ("milestones.md", "rulings.md") or m.group(1).startswith(("milestones.md#", "rulings.md#")) else fix(m), files[f])
    for f, after, add in ADDED:
        ps = paras(files[f])
        if after == "<top>":
            ps.insert(0, add)
        elif after == "<end>":
            ps.append(add)
        else:
            k = [n for n, p in enumerate(ps) if p.startswith(after)]
            if len(k) != 1:
                sys.exit(f"refusing: {f}: anchor {after!r} found {len(k)} times")
            ps.insert(k[0] + 1, add)
        files[f] = "\n\n".join(ps)
    os.makedirs(os.path.join(root, "procedures"), exist_ok=True)
    for f, body in files.items():
        out = body + "\n"
        if crlf:
            out = out.replace("\n", "\r\n")
        open(os.path.join(root, f), "w", encoding="utf-8", newline="").write(out)
        print(f"{f}\t{len(out.encode('utf-8'))} bytes")
    for f, link in rewritten:
        print(f"link rewritten in {f}: {link} -> ../{link}")


if __name__ == "__main__":
    main(sys.argv[1])
