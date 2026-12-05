"""M1.LPA phase 1: equivalence, paragraph and link checks. Any difference is a failure.

Usage: python check.py <ops checkout after migration> <base revision> <gate dir from main>
  base revision: the ops commit the migration was generated from (git object in the checkout).
  gate dir: a checkout of main's .github/gate (for readQueuePins, run with node as is).
Imports the dispatcher's own parse_queue, current_milestone, milestone_branch and approvers_named from
dispatcher/dispatcher.py, and uses its `Not by (\\w+)` match as candidates() does; runs the gate's
readQueuePins. Nothing is transcribed except that one regular expression, which candidates() inlines.
"""
import importlib.util, json, os, re, subprocess, sys, tempfile

root, base, gate = sys.argv[1], sys.argv[2], sys.argv[3]
sys.path.insert(0, os.path.join(root, "dispatcher"))
import dispatcher as D  # the deployed dispatcher, imported as is
sys.path.insert(0, os.path.dirname(__file__))
import split as S  # the declared edits

fails, notes = [], []


def git_show(path):
    return subprocess.run(["git", "-C", root, "show", f"{base}:{path}"], capture_output=True, check=True,
                          encoding="utf-8").stdout.replace("\r\n", "\n")


def read(path):
    return open(os.path.join(root, path), encoding="utf-8").read().replace("\r\n", "\n")


def notby(line):  # candidates(): re.findall(r"Not by (\w+)", t.line), lower-cased
    return sorted({m.lower() for m in re.findall(r"Not by (\w+)", line)})


def gate_pins(queue_text):
    d = tempfile.mkdtemp()
    open(os.path.join(d, "QUEUE.md"), "w", encoding="utf-8").write(queue_text)
    open(os.path.join(d, "QUEUE-M0.md"), "w", encoding="utf-8").write(read("QUEUE-M0.md"))
    url = "file:///" + os.path.abspath(os.path.join(gate, "gate.mjs")).replace("\\", "/")
    js = f"import {{readQueuePins}} from {json.dumps(url)}; console.log(JSON.stringify(readQueuePins({json.dumps(d)})));"
    r = subprocess.run(["node", "--input-type=module", "-e", js], capture_output=True, encoding="utf-8")
    if r.returncode:
        sys.exit("gate pin reader failed: " + r.stderr)
    return json.loads(r.stdout)


# ---------------------------------------------------------------- queue
qa, qb = git_show("QUEUE.md"), read("QUEUE.md")
if git_show("QUEUE-M0.md") != read("QUEUE-M0.md"):
    fails.append("QUEUE-M0.md changed")
for name, f in (("current_milestone", D.current_milestone), ("milestone_branch", D.milestone_branch)):
    if f(qa) != f(qb):
        fails.append(f"{name}: {f(qa)!r} -> {f(qb)!r}")
ta, tb = D.parse_queue(qa), D.parse_queue(qb)
if [t.id for t in ta] != [t.id for t in tb]:
    fails.append("task ids or order differ")
for a, b in zip(ta, tb):
    for what, x, y in (("state", a.state, b.state), ("kind", a.kind, b.kind), ("fields", a.fields, b.fields),
                       ("Not by", notby(a.line), notby(b.line)),
                       ("approvers_named", sorted(D.approvers_named(a)), sorted(D.approvers_named(b)))):
        if x != y:
            fails.append(f"{a.id}: {what} {x!r} -> {y!r}")
pa, pb = gate_pins(qa), gate_pins(qb)
if pa != pb:
    fails.append(f"gate pins differ: {len(pa)} -> {len(pb)}")
# non-task lines: only the declared header edit
import compact as C
la, lb = qa.split("\n"), qb.split("\n")
if len(la) != len(lb):
    fails.append("queue line count differs")
for x, y in zip(la, lb):
    if C.LINE.match(x):
        continue
    if x != y and x.replace(C.HEADER_OLD, C.HEADER_NEW) != y:
        fails.append(f"non-task line changed: {x[:80]!r}")
# compacted lines: brief verbatim; every marker, issue link and pin still on the line
moved = 0
for x, y in zip(la, lb):
    m = C.LINE.match(x)
    if not m or x == y:
        continue
    tid = m.group(2)
    moved += 1
    rest = "**" + x.partition(" · **")[2]
    if y.partition(" · **")[0] != x.partition(" · **")[0]:
        fails.append(f"{tid}: text before the delimiter changed")
    brief = read(f"reviews/tasks/{tid}.md")
    if brief.split("`\n\n", 1)[-1].rstrip("\n") != rest:
        fails.append(f"{tid}: brief is not the line's text verbatim")
    for kind, items in (("marker", [mm.group(0).strip() for mm in C.MARKER.finditer(rest)]),
                        ("link", C.ISSUE.findall(rest)),
                        ("pin", [next(g for g in mm.groups() if g) for mm in C.PIN.finditer(rest)]),
                        ("hex", re.findall(r"\b(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b", rest))):
        for it in items:
            if it not in y:
                fails.append(f"{tid}: {kind} {it} not on the line")
    for mm in re.finditer(r"(?i)\b(not by \w+|approved by)", rest):
        if not mm.group(0).startswith(("Not by", "approved by")):
            notes.append(f"{tid}: legacy marker {mm.group(0)!r} (not machine-read; kept verbatim; for the reviewer)")
print(f"queue: {len(ta)} tasks compared, {moved} compacted, {len(pa)} gate pins, QUEUE-M0.md unchanged")

# ---------------------------------------------------------------- RUN.md split
old = git_show("RUN.md").rstrip("\n").split("\n\n")
new = {f: read(f).rstrip("\n") for f in ("RUN.md", S.R, S.M)}
for f, after, add in S.ADDED:  # remove declared additions
    ps = new[f].split("\n\n")
    if ps.count(add) != 1:
        fails.append(f"{f}: declared addition not found once: {add[:60]!r}")
    else:
        ps.remove(add)
    new[f] = "\n\n".join(ps)
for f, o, n, _ in S.EDITS:  # reverse declared edits
    if new[f].count(n) != 1:
        fails.append(f"{f}: declared edit not found once: {n[:60]!r}")
    new[f] = new[f].replace(n, o)
for f in (S.R, S.M):
    new[f] = re.sub(r"\]\(\.\./([^)]+)\)", r"](\1)", new[f])
recon = "\n\n".join([new["RUN.md"], new[S.R], new[S.M]]).split("\n\n")
if recon != old:
    k = next((i for i, (x, y) in enumerate(zip(recon, old)) if x != y), min(len(recon), len(old)))
    fails.append(f"RUN.md paragraphs differ at {k}: {len(old)} old, {len(recon)} reconstructed")
print(f"RUN.md: {len(old)} paragraphs, each found unchanged in order after reversing {len(S.EDITS)} declared edits and {len(S.ADDED)} additions")

# ---------------------------------------------------------------- links
for f in ("RUN.md", S.R, S.M, "QUEUE.md"):
    for m in re.finditer(r"\]\((?!https?:|mailto:)([^)#\s]+)(#[^)]*)?\)", read(f)):
        target = os.path.normpath(os.path.join(root, os.path.dirname(f), m.group(1)))
        if not os.path.exists(target):
            fails.append(f"{f}: broken link {m.group(1)}")
for p in ("reviews/process/one-formal-approval.md", "reviews/process/manual-gemini-relay.md",
          "reviews/process/delegated-amendments.md", "reviews/milestone-cycle-trace.md"):
    if not os.path.exists(os.path.join(root, p)):
        fails.append(f"authorisation missing: {p}")
    if not any(p in read(f) or p.replace("reviews/", "../reviews/") in read(f) for f in ("RUN.md", S.R, S.M)):
        fails.append(f"authorisation no longer referenced: {p}")
print("links: every relative link in RUN.md, procedures/ and QUEUE.md checked")

for n in notes:
    print("NOTE", n)
for x in fails:
    print("FAIL", x)
print("RESULT", "fail" if fails else "pass", f"({len(fails)} failures, {len(notes)} notes)")
sys.exit(1 if fails else 0)
