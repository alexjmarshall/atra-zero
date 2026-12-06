#!/usr/bin/env python3
"""Move merged ([x]) task lines out of QUEUE.md into milestone archives.

The designer's one-time migration for the queue-archive change; runs never use it. Run it
in an ops checkout current with origin/ops, only after the gate change is merged into main,
the RUN.md and dispatcher changes are on ops, and the dispatcher copies on both computers
are updated:

    python archive_queue.py <path to ops checkout>          # dry run: prints what moves
    python archive_queue.py <path to ops checkout> --write  # rewrites the files

Each [x] line moves verbatim to QUEUE-M<n>.md, n taken from its id (M1.30b -> QUEUE-M1.md),
appended in queue order. Nothing else in QUEUE.md changes except a one-line pointer added
under the current milestone's heading. It refuses to run if an id it would move is already
in an archive, or if the tasks and states read before and after differ.
"""
import re
import sys
from pathlib import Path

LINE = re.compile(r"^- \[(.)\] (M(\d+)\.\S+) · ")


def tasks(text: str, only_merged=False) -> dict:
    out = {}
    for raw in text.splitlines():
        m = LINE.match(raw)
        if m and (not only_merged or m.group(1) == "x"):
            out.setdefault(m.group(2), (m.group(1), raw))
    return out


def combined(queue: str, archives: dict) -> dict:
    seen = tasks(queue)
    for text in archives.values():
        for tid, v in tasks(text, only_merged=True).items():
            seen.setdefault(tid, v)
    return seen


def main(argv):
    if len(argv) < 2:
        sys.exit(__doc__)
    ops, write = Path(argv[1]), "--write" in argv
    qpath = ops / "QUEUE.md"
    queue = qpath.read_text(encoding="utf-8")
    archives = {p.name: p.read_text(encoding="utf-8") for p in ops.glob("QUEUE-M*.md")
                if re.fullmatch(r"QUEUE-M\d+\.md", p.name)}
    before = combined(queue, archives)

    current = re.search(r"Current milestone:\s*\**\s*(M\d+)", queue)
    if not current:
        sys.exit("QUEUE.md names no current milestone")
    current = current.group(1)

    kept, moving = [], {}
    for raw in queue.splitlines():
        m = LINE.match(raw)
        if m and m.group(1) == "x":
            moving.setdefault(f"QUEUE-M{m.group(3)}.md", []).append(raw)
        else:
            kept.append(raw)

    for name, lines in moving.items():
        already = set(tasks(archives.get(name, ""))) & {LINE.match(l).group(2) for l in lines}
        if already:
            sys.exit(f"{name} already holds {sorted(already)}; resolve by hand")

    new_archives = dict(archives)
    for name, lines in moving.items():
        n = name[len("QUEUE-M"):-len(".md")]
        old = archives.get(name)
        head = (old.rstrip("\n") + "\n") if old else (
            f"# M{n}'s merged tasks (archive)\n\n"
            "Each line moved from [QUEUE.md](QUEUE.md) exactly as it stood when merged (RUN.md, "
            "*A task's line*). Merged tasks here satisfy `after` (step 3); never edit a line.\n\n")
        new_archives[name] = head + "\n".join(lines) + "\n"

    text = "\n".join(kept) + "\n"
    text = re.sub(r"\n{3,}", "\n\n", text)  # collapse gaps left between sections
    pointer = f"Merged tasks: [QUEUE-{current}.md](QUEUE-{current}.md)."
    if pointer not in text:
        text = re.sub(rf"(^## {current}\b[^\n]*\n)", rf"\1\n{pointer}\n", text, count=1, flags=re.M)

    after = combined(text, new_archives)
    if {k: v[0] for k, v in before.items()} != {k: v[0] for k, v in after.items()}:
        sys.exit("task set or states would change; nothing written")
    if any(before[k][1] != after[k][1] for k in before):
        sys.exit("a line would change; nothing written")

    for name, lines in moving.items():
        print(f"{name}: +{len(lines)} lines")
    print(f"QUEUE.md: {len(queue.encode())} -> {len(text.encode())} bytes")
    if write:
        qpath.write_text(text, encoding="utf-8")
        for name in moving:
            (ops / name).write_text(new_archives[name], encoding="utf-8")
        print("written")


if __name__ == "__main__":
    main(sys.argv)
