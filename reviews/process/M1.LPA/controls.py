"""M1.LPA phase 1: negative controls and the status-replacement control for check.py.

Usage: python controls.py <ops checkout after migration, clean> <base revision> <gate dir from main>
Each control edits the migrated tree, runs check.py, and restores the tree with `git checkout -- .`.
A negative control passes when check.py fails with the expected message; the status-replacement control
passes when the only failures are the intended field changes, so the brief link, markers, pins and the
task's statement survive a new status, and the brief (unchanged) defers to the line.
"""
import os, re, subprocess, sys

root, base, gate = sys.argv[1], sys.argv[2], sys.argv[3]
here = os.path.dirname(os.path.abspath(__file__))
results = []


def path(p):
    return os.path.join(root, p)


def edit(p, old, new):
    if old is None:  # create a file that check.py must reject
        open(path(p), "w", encoding="utf-8").write(new)
        return
    s = open(path(p), encoding="utf-8", newline="").read()
    if s.count(old) < 1:
        sys.exit(f"control setup: {old!r} not in {p}")
    open(path(p), "w", encoding="utf-8", newline="").write(s.replace(old, new, 1))


def check():
    r = subprocess.run([sys.executable, os.path.join(here, "check.py"), root, base, gate], capture_output=True, encoding="utf-8",
                       env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    return r.returncode, [l for l in r.stdout.split("\n") if l.startswith("FAIL")]


def restore():
    subprocess.run(["git", "-C", root, "checkout", "--", "."], check=True)
    subprocess.run(["git", "-C", root, "clean", "-fq", "--", "reviews/tasks"], check=True)


def control(name, edits, expect_all=None, expect_any=None):
    for p, old, new in edits:
        edit(p, old, new)
    rc, fails = check()
    restore()
    if expect_any is not None:
        ok = rc == 1 and any(re.search(expect_any, f) for f in fails)
    else:
        ok = rc == 1 and fails and all(any(re.search(e, f) for e in expect_all) for f in fails)
    results.append((name, ok, fails))


rc, fails = check()
results.append(("clean tree passes", rc == 0, fails))

q = "QUEUE.md"
RGF = "reviews/tasks/M1.RGF.md"
control("wrong brief link (one ../ too few) fails", [(RGF, "](../../reviews/M1.RGF-r4-sol.md)", "](../reviews/M1.RGF-r4-sol.md)")],
        expect_any=r"M1\.RGF.*(does not resolve|not the relocated)")
control("wrong anchor in a brief fails", [(RGF, "](../../reviews/M1.RGF-r4-sol.md)", "](../../reviews/M1.RGF-r4-sol.md#no-such-heading)")],
        expect_any=r"M1\.RGF\.md: link .*missing anchor #no-such-heading")
control("wrong anchor in RUN.md fails",
        [("RUN.md", "[procedures/rulings.md](procedures/rulings.md)", "[procedures/rulings.md](procedures/rulings.md#no-such-heading)")],
        expect_any=r"RUN\.md: broken link .*missing anchor")
control("unlinking a line's brief (plain path left) fails",
        [(q, "[reviews/tasks/M1.RGO.md](reviews/tasks/M1.RGO.md)", "reviews/tasks/M1.RGO.md")],
        expect_any=r"M1\.RGO: the line does not link its brief")
control("dropping Not by Gemini from M1.RGO fails", [(q, "Not by Gemini;", "")], expect_any=r"M1\.RGO: (Not by|marker)")
control("dropping M1.RGO's merge note fails",
        [(q, " · **Merged and verified**: PR #48 merged at `4f6a0697d03524cadc3c4c27e51478a7697b000c`, exact approved head is a merge parent, and `review-gate/ops` succeeded.", "")],
        expect_any=r"M1\.RGO: status clause not on the line")
control("rewording a RUN.md paragraph fails", [("RUN.md", "Parallel processes such as tests are fine.", "Parallel processes are fine.")],
        expect_any=r"RUN\.md paragraphs differ")
control("dropping pin 93816a5 from M1.RGO's line fails", [(q, "`93816a5`, ", "")], expect_any=r"M1\.RGO: (pin|hex) 93816a5")
control("dropping a task's statement from its line fails",
        [(q, " · **Amend Part 8 for malformed-message refusal.**", "")], expect_any=r"M1\.AR8: task statement")
control("removing a brief's precedence statement fails", [("reviews/tasks/M1.AG.md", "**What governs:**", "What governs:")],
        expect_any=r"M1\.AG: brief lacks the precedence")
control("changing a live line fails (M1.9 loses its statement)",
        [(q, " · **The writer's checks and the warrant rule.**", "")], expect_any=r"M1\.9: a live line was changed")
control("a brief with no compacted line fails", [("reviews/tasks/M1.9.md", None, "# M1.9: task brief\n")],
        expect_any=r"reviews/tasks/M1\.9\.md: a brief with no compacted line")

# Operative scope (finding 1): live lines keep their current status, scope and splits word for word, and a
# settled split is stated on the line. Asserted directly on the migrated queue against the base.
base_q = subprocess.run(["git", "-C", root, "show", f"{base}:QUEUE.md"], capture_output=True, encoding="utf-8").stdout.replace("\r\n", "\n")
cur_q = open(path(q), encoding="utf-8").read().replace("\r\n", "\n")
def line_of(text, tid):
    return next(l for l in text.split("\n") if re.match(r"- \[.\] " + re.escape(tid) + " ", l))
for tid in ("M1.15o", "M1.25oa", "M1.ACN", "M1.24oa", "M1.30b"):
    results.append((f"live line {tid} is word for word, its current status first", line_of(base_q, tid) == line_of(cur_q, tid), []))
l18 = line_of(cur_q, "M1.18ob")
results.append(("M1.18ob's line states its split to M1.18od and M1.18oe", "M1.18od" in l18 and "M1.18oe" in l18, []))

# Status replacement (finding 3's control): M1.7, compacted while not started, is built and goes to review.
# The new status clause goes after the brief link and markers; the check must report only the intended
# state, field and gate-pin changes: no brief link, marker, link, pin, snapshot or statement is lost.
line = line_of(cur_q, "M1.7")
head, _, tail = line.partition(" · **Brief:**")
parts = tail.split(" · ")
parts.insert(len(parts) - 1, "**Built** by claude-a at `t/M1.7@abcdef1`.")
new_head = head.replace("- [ ] M1.7", "- [r] M1.7").replace("· sha — ·", "· sha abcdef1 ·")
control("status replacement keeps link, markers, pins and statement; the brief defers to the line",
        [(q, line, new_head + " · **Brief:**" + " · ".join(parts))],
        expect_all=[r"^FAIL M1\.7: state ", r"^FAIL M1\.7: fields ", r"^FAIL M1\.7: text before the delimiter changed",
                    r"^FAIL gate pins differ"])

for name, ok, fails in results:
    print("PASS" if ok else "FAIL", name)
    if not ok or name.startswith("status"):
        for f in fails:
            print("     ", f)
bad = [n for n, ok, _ in results if not ok]
print("RESULT", "fail" if bad else "pass", f"({len(results)} controls, {len(bad)} unexpected)")
sys.exit(1 if bad else 0)
