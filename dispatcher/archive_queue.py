#!/usr/bin/env python3
"""Move merged ([x]) task lines out of QUEUE.md into milestone archives.

The designer's one-time migration for the queue-archive change; runs never use it. Run it
in an ops checkout current with origin/ops, with runners paused, only after the gate change
is merged into main, the RUN.md and dispatcher changes are on ops, and the dispatcher copies
on both computers are updated:

    python archive_queue.py <path to ops checkout>          # dry run: prints what moves
    python archive_queue.py <path to ops checkout> --write  # rewrites the files

Each [x] line moves verbatim to QUEUE-M<n>.md, n taken from its id (M1.30b -> QUEUE-M1.md),
appended in queue order. Nothing else in QUEUE.md changes except a one-line pointer added
under the current milestone's heading, once that milestone's archive exists. Commit the result as one commit.

It writes nothing, and exits non-zero, if any of these holds:
  - an id appears more than once in QUEUE.md, or more than once across the archives;
  - an id it would move already appears in any archive;
  - the tasks, states or lines that the dispatcher itself reads (parse_queue over
    join_queue, the same functions it uses) would differ after the move.
"""
import re
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import dispatcher as d  # noqa: E402  (the dispatcher's own queue reader)

TASK = re.compile(r"^- \[(.)\] (M(\d+)\.\S+) · ")


def ids(text: str) -> list:
    return [m.group(2) for raw in text.splitlines() if (m := TASK.match(raw))]


def duplicates(values) -> list:
    return sorted(v for v, n in Counter(values).items() if n > 1)


def read_as_dispatcher(queue: str, archives: dict) -> list:
    full = d.join_queue(queue, [archives[n] for n in d.archive_names(archives)])
    return [(t.id, t.state, t.line) for t in d.parse_queue(full)]


def plan(queue: str, archives: dict):
    """The new QUEUE.md text, the new archive texts and the lines moved per archive.
    Raises SystemExit with the reason if the move would be unsafe."""
    dup = duplicates(ids(queue))
    if dup:
        sys.exit(f"QUEUE.md has duplicate ids {dup}; resolve by hand")
    dup = duplicates(i for text in archives.values() for i in ids(text))
    if dup:
        sys.exit(f"the archives already hold duplicate ids {dup}; resolve by hand")

    current = re.search(r"Current milestone:\s*\**\s*(M\d+)", queue)
    if not current:
        sys.exit("QUEUE.md names no current milestone")
    current = current.group(1)

    kept, moving = [], {}
    for raw in queue.splitlines():
        m = TASK.match(raw)
        if m and m.group(1) == "x":
            moving.setdefault(f"QUEUE-M{m.group(3)}.md", []).append(raw)
        else:
            kept.append(raw)

    archived = {i for text in archives.values() for i in ids(text)}
    clash = sorted(archived & {TASK.match(l).group(2) for lines in moving.values() for l in lines})
    if clash:
        sys.exit(f"already archived: {clash}; resolve by hand")

    new_archives = dict(archives)
    for name, lines in moving.items():
        n = name[len("QUEUE-M"):-len(".md")]
        old = archives.get(name)
        head = (old.rstrip("\n") + "\n") if old else (
            f"# M{n}'s merged tasks (archive)\n\n"
            "Each line moved from [QUEUE.md](QUEUE.md) exactly as it stood when merged (RUN.md, "
            "*A task's line*). Merged tasks here count as `[x]` where the queue lacks them; "
            "never edit a line.\n\n")
        new_archives[name] = head + "\n".join(lines) + "\n"

    text = re.sub(r"\n{3,}", "\n\n", "\n".join(kept) + "\n")  # collapse gaps between sections
    pointer = f"Merged tasks: [QUEUE-{current}.md](QUEUE-{current}.md)."
    if pointer not in text and f"QUEUE-{current}.md" in new_archives:
        text = re.sub(rf"(^## {current}\b[^\n]*\n)", rf"\1\n{pointer}\n", text, count=1, flags=re.M)

    before = read_as_dispatcher(queue, archives)
    after = read_as_dispatcher(text, new_archives)
    if sorted(before) != sorted(after):
        sys.exit("what the dispatcher reads would change; nothing written")
    return text, new_archives, moving


def read(path: Path):
    """A file's text with LF line ends, and the line end it uses (ops files are CRLF)."""
    raw = path.read_bytes().decode("utf-8")  # read_text(newline=...) needs Python 3.13
    return raw.replace("\r\n", "\n"), ("\r\n" if "\r\n" in raw else "\n")


def write_text(path: Path, text: str, eol: str) -> None:
    path.write_bytes(text.replace("\n", eol).encode("utf-8"))


def main(argv):
    if len(argv) < 2:
        sys.exit(__doc__)
    ops, write = Path(argv[1]), "--write" in argv
    qpath = ops / "QUEUE.md"
    queue, eol = read(qpath)
    archives, eols = {}, {}
    for p in ops.iterdir():
        if d.ARCHIVE.fullmatch(p.name):
            archives[p.name], eols[p.name] = read(p)
    text, new_archives, moving = plan(queue, archives)
    for name, lines in moving.items():
        print(f"{name}: +{len(lines)} lines")
    print(f"QUEUE.md: {len(queue.encode())} -> {len(text.encode())} bytes")
    if write:  # each file keeps its own line ends; a new archive takes QUEUE.md's
        for name in moving:
            write_text(ops / name, new_archives[name], eols.get(name, eol))
        write_text(qpath, text, eol)
        print("written")


if __name__ == "__main__":
    main(sys.argv)
