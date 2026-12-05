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
control("wrong brief link (one ../ too few) fails", [("reviews/tasks/M1.11.md", "](../../reviews/", "](../reviews/")],
        expect_any=r"M1\.11.*(does not resolve|not the relocated)")
control("wrong anchor in a brief fails", [("reviews/tasks/M1.11.md", "](../../reviews/M1.11-r1-sol.md)", "](../../reviews/M1.11-r1-sol.md#no-such-heading)")],
        expect_any=r"M1\.11\.md: link .*missing anchor #no-such-heading")
control("wrong anchor in RUN.md fails",
        [("RUN.md", "[procedures/rulings.md](procedures/rulings.md)", "[procedures/rulings.md](procedures/rulings.md#no-such-heading)")],
        expect_any=r"RUN\.md: broken link .*missing anchor")
control("dropping Not by Gemini from M1.RGO fails", [(q, "Not by Gemini;", "")], expect_any=r"M1\.RGO: (Not by|marker)")
control("rewording a RUN.md paragraph fails", [("RUN.md", "Parallel processes such as tests are fine.", "Parallel processes are fine.")],
        expect_any=r"RUN\.md paragraphs differ")
control("dropping pin 93816a5 from M1.RGO's line fails", [(q, "`93816a5`, ", "")], expect_any=r"M1\.RGO: (pin|hex) 93816a5")
control("dropping a task's statement from its line fails",
        [(q, " · **The writer's checks and the warrant rule.**", "")], expect_any=r"M1\.9: task statement")
control("removing a brief's precedence statement fails", [("reviews/tasks/M1.25oa.md", "**What governs:**", "What governs:")],
        expect_any=r"M1\.25oa: brief lacks the precedence")

# Status replacement (finding 2's control): M1.25oa gets a new revision and a new status that replaces its
# status clause, as RUN.md's *A task's line* says. The check must report exactly the state/fields change and
# nothing lost: the brief link, markers, pins and statement stay, and the brief is untouched.
line = next(l for l in open(path(q), encoding="utf-8", newline="").read().split("\n")
            if re.match(r"- \[.\] M1\.25oa ", l)).rstrip("\r")
head, _, tail = line.partition(" · **Brief:**")
status_new = "**Round 3 findings answered** by claude-a at `t/M1.25oa@abcdef1`."
parts = tail.split(" · ")
k = next((i for i, p in enumerate(parts) if re.match(r"\*\*(Round|Built|One|Two|Three)", p)), None)
if k is None:  # the old status was too long to keep on the line: the new one goes before the statement
    parts.insert(len(parts) - 1, status_new)
else:
    parts[k] = status_new
new_head = re.sub(r"· sha [0-9a-f]{7} ·", "· sha abcdef1 ·", head)
new_head = re.sub(r"· round \d+ ·", "· round 3 ·", new_head)
new_line = new_head + " · **Brief:**" + " · ".join(parts)
control("status replacement keeps link, markers, pins and statement; brief defers to the line",
        [(q, line, new_line)],
        expect_all=[r"^FAIL M1\.25oa: fields ", r"^FAIL M1\.25oa: text before the delimiter changed",
                    r"^FAIL gate pins differ", r"^FAIL M1\.25oa: brief is not the line's text",
                    r"^FAIL M1\.25oa: brief's snapshot is not", r"^FAIL M1\.25oa: (pin|hex|marker|link) [0-9a-f]{7}"])

for name, ok, fails in results:
    print("PASS" if ok else "FAIL", name)
    if not ok or name.startswith("status"):
        for f in fails:
            print("     ", f)
bad = [n for n, ok, _ in results if not ok]
print("RESULT", "fail" if bad else "pass", f"({len(results)} controls, {len(bad)} unexpected)")
sys.exit(1 if bad else 0)
