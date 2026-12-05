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
briefs = {}
for x, y in zip(la, lb):
    m = C.LINE.match(x)
    if not m or x == y:
        continue
    tid = m.group(2)
    moved += 1
    rest = "**" + x.partition(" · **")[2]
    if y.partition(" · **")[0] != x.partition(" · **")[0]:
        fails.append(f"{tid}: text before the delimiter changed")
    if not C.settled(m.group(1), x.partition(" · **")[0]) or tid in C.SKIP:
        fails.append(f"{tid}: a live line was changed (only done, parked and unclaimed not-started lines are compacted)")
        continue
    link = f"[reviews/tasks/{tid}.md](reviews/tasks/{tid}.md)"
    if y.count(link) != 1:
        fails.append(f"{tid}: the line does not link its brief exactly once as {link}")
    clauses = rest.split(" · **")
    if len(clauses) > 1 and (" · " + clauses[0]) not in y:
        fails.append(f"{tid}: status clause not on the line verbatim")
    brief = read(f"reviews/tasks/{tid}.md")
    if C.snapshot_of(brief) != rest:
        fails.append(f"{tid}: brief is not the line's text (after removing the declared link prefix)")
    if C.relocate(rest) not in brief:
        fails.append(f"{tid}: brief's snapshot is not the relocated text")
    if (m.group(1) == "x") != ("**Receipt.**" in brief):
        fails.append(f"{tid}: receipt statement does not match state [{m.group(1)}]")
    if "**What governs:**" not in brief:
        fails.append(f"{tid}: brief lacks the precedence statement")
    t = C.title_of(rest, tid)
    if t not in y:
        fails.append(f"{tid}: task statement {t[:60]!r} not on the line")
    briefs[tid] = rest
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
tdir = os.path.join(root, "reviews", "tasks")
for f in (sorted(os.listdir(tdir)) if os.path.isdir(tdir) else []):
    if f[:-3] not in briefs:
        fails.append(f"reviews/tasks/{f}: a brief with no compacted line")
live = [t.id for t in ta if not C.settled(t.state, t.line.partition(" · **")[0]) or t.id in C.SKIP]
print(f"queue: {len(ta)} tasks compared, {moved} compacted, {len(live)} live lines left word for word, "
      f"{len(pa)} gate pins, QUEUE-M0.md unchanged")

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

# ---------------------------------------------------------------- links and anchors
REL = re.compile(r"\]\((?!https?:|mailto:)([^)#\s]*)(#[^)\s]*)?\)")


def slugs(path):
    """GitHub's heading anchors for a Markdown file: lower case, punctuation dropped, spaces to hyphens, -n for repeats."""
    out, seen = set(), {}
    for line in open(path, encoding="utf-8").read().split("\n"):
        h = re.match(r"^#{1,6}\s+(.*?)\s*#*\s*$", line)
        if not h:
            continue
        s = re.sub(r"[^\w\- ]", "", h.group(1).strip().lower()).replace(" ", "-")
        n = seen.get(s, 0)
        out.add(s if n == 0 else f"{s}-{n}")
        seen[s] = n + 1
    return out


def resolve(src, dest, anchor):
    """None if the link resolves (its file and, in a Markdown file, its anchor), else the reason."""
    target = os.path.normpath(os.path.join(root, os.path.dirname(src), dest)) if dest else os.path.join(root, src)
    if not os.path.exists(target):
        return "missing file"
    if anchor and anchor != "#" and target.endswith(".md") and os.path.isfile(target):
        if anchor[1:].lower() not in slugs(target):
            return f"missing anchor {anchor}"
    return None


def links_in(text):
    return [(m.group(1), m.group(2)) for m in REL.finditer(text)]


base_queue_links = {l for l in links_in(qa)}
checked = 0
for f in ("RUN.md", S.R, S.M, "QUEUE.md"):
    for dest, anchor in links_in(read(f)):
        checked += 1
        why = resolve(f, dest, anchor)
        if why and f == "QUEUE.md" and (dest, anchor) in base_queue_links:
            notes.append(f"QUEUE.md: link {dest}{anchor or ''} already did not resolve at base ({why}); kept verbatim, not repaired")
        elif why:
            fails.append(f"{f}: broken link {dest}{anchor or ''} ({why})")
for tid, rest in briefs.items():
    bf = f"reviews/tasks/{tid}.md"
    snap = read(bf).split(C.SNAPSHOT_MARK, 1)[1]
    new_links, old_links = links_in(snap), links_in(rest)
    if len(new_links) != len(old_links):
        fails.append(f"{bf}: relative link count differs from the line's text")
    for (dest, anchor), (odest, oanchor) in zip(new_links, old_links):
        checked += 1
        why, was = resolve(bf, dest, anchor), resolve("QUEUE.md", odest, oanchor)
        if why and was:
            notes.append(f"{bf}: link {odest}{oanchor or ''} already did not resolve from the queue at base ({was}); kept, not repaired")
        elif why:
            fails.append(f"{bf}: link {dest}{anchor or ''} does not resolve ({why}); from the queue it did")
        elif was:
            fails.append(f"{bf}: link {dest}{anchor or ''} resolves, but {odest} did not from the queue (turned into authority)")
    for dest, anchor in links_in(read(bf).split(C.SNAPSHOT_MARK, 1)[0]):  # the brief's own header
        checked += 1
        if resolve(bf, dest, anchor):
            fails.append(f"{bf}: header link {dest} does not resolve")
for p in ("reviews/process/one-formal-approval.md", "reviews/process/manual-gemini-relay.md",
          "reviews/process/delegated-amendments.md", "reviews/milestone-cycle-trace.md"):
    if not os.path.exists(os.path.join(root, p)):
        fails.append(f"authorisation missing: {p}")
    if not any(p in read(f) or p.replace("reviews/", "../reviews/") in read(f) for f in ("RUN.md", S.R, S.M)):
        fails.append(f"authorisation no longer referenced: {p}")
print(f"links: {checked} relative links checked, with Markdown anchors, in RUN.md, procedures/, QUEUE.md and {len(briefs)} briefs")

for n in notes:
    print("NOTE", n)
for x in fails:
    print("FAIL", x)
print("RESULT", "fail" if fails else "pass", f"({len(fails)} failures, {len(notes)} notes)")
sys.exit(1 if fails else 0)
