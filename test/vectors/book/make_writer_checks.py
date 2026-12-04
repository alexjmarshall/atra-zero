"""Generate independent Part 1 writer-check fixtures.

Use the dependencies pinned in make_book.py. From atra-zero, run:
    python -B test/vectors/book/make_writer_checks.py ../atra-rpg
The input revision is pinned below. Each fault changes one value in a valid
entry. Both entries must satisfy the envelope schema even when the schema
named by a world or prepared payload rejects the changed value.
"""

from copy import deepcopy
import json
from pathlib import Path
import sys

from make_book import DAY, NONE, ROOT, WRITTEN, draft, present, validator_at


REVISION = "8d7a2c8d2acc8e884cdb3600802759f656719fda"
PLAYERS = {"alex": "lienhart", "bea": "veit"}


def entry(kind, writer, cls, audience, payload):
    row = draft(kind, writer, cls, audience, payload)
    # Standalone sample envelopes. The live writer allocates these values.
    row.update(seq=1, batch=1, prev="0" * 64, written=WRITTEN)
    if writer == "relay":
        row["request"] = "relay-alex-000001"
    return row


def replace_value(value, path, replacement):
    copy = deepcopy(value)
    parent = copy
    for part in path[:-1]:
        parent = parent[part]
    assert parent[path[-1]] != replacement
    parent[path[-1]] = replacement
    return copy


def cases(check):
    said = entry("said", "relay", {"close": "alex"}, present("lienhart"), {
        "player": "alex", "character": "lienhart", "text": "I set down the cup.",
    })
    whispered = entry("whispered", "narrator", {"close": "alex"}, present("lienhart"), {
        "player": "alex", "voice": "sense", "text": "The cup is warm.",
    })
    aside = entry("aside", "relay", {"close": "alex"}, NONE, {
        "from": "player", "player": "alex", "text": "May I check the rule?",
    })
    span = entry("world", "engine", "patent", present("lienhart"), {
        "what": "span",
        "fields": {
            "from": {"day": DAY, "minute": 540}, "to": {"day": DAY, "minute": 570},
            "place": "steltz", "company": [{"who": "lienhart"}], "way": 0,
            "until": {"form": "a span", "at": {"day": DAY, "minute": 570}},
            "ended": "arrived", "nights": 0,
        },
    })
    person = entry("prepared", "preparer", "sealed", NONE, {
        "what": "person",
        "record": {
            "handle": "lienhart", "names": ["Lienhart"], "sex": "man",
            "estate": "burgher", "home": "steltz", "household": "lienharts-house",
            "history": [{"day": "1495-09-15", "line": "He opened his shop."}],
            "player": "alex",
            "sheet": {
                "person": "lienhart",
                "faculties": dict.fromkeys(
                    ("Intellect", "Command", "Ardour", "Sense", "Desire", "Wit", "Vigour"), 7
                ),
                "arts": [],
            },
        },
    })
    prepared_record = {"path": "record", "schema": "record:person"}
    world_fields = {"path": "fields", "schema": "scheduler:span"}
    fixtures = [
        ("said class owns the declaration", said, ["class", "close"], "bea"),
        ("said audience is the player's character", said, ["audience", "present", 0, "who"], "veit"),
        ("whispered class owns the whisper", whispered, ["class", "close"], "bea"),
        ("whispered audience is the player's character", whispered, ["audience", "present", 0, "who"], "veit"),
        ("aside class owns the aside", aside, ["class", "close"], "bea"),
        ("span fields validate against the dispatched scheduler schema", span,
         ["payload", "fields", "nights"], -1, world_fields, False),
        ("person record validates against the dispatched registration schema", person,
         ["payload", "record", "home"], 1, prepared_record, False),
        ("history lines precede the entry", person,
         ["payload", "record", "history", 0, "day"], DAY, prepared_record, True),
        ("a player character's sheet names him", person,
         ["payload", "record", "sheet", "person"], "veit", prepared_record, True),
    ]
    for name, good, path, replacement, *nested in fixtures:
        bad = replace_value(good, path, replacement)
        check("book:entry", good)
        check("book:entry", bad)
        result = {
            "name": name, "entry": good, "fault": {"path": path, "replacement": replacement},
            "expected": {"original": "commit", "changed": "refuse-without-book-write"},
        }
        if nested:
            content, bad_valid = nested
            property_name = content["path"]
            schema = content["schema"]
            check(schema, good["payload"][property_name])
            check(schema, bad["payload"][property_name], valid=bad_valid)
            result["content"] = {**content, "schema": ROOT + schema, "faultSchemaValid": bad_valid}
        yield result


def main():
    check = validator_at(sys.argv[1], REVISION)
    vectors = {
        "source": {"repository": "alexjmarshall/atra-rpg", "commit": REVISION,
                   "parts": ["Part 1 sections 4, 5 and 14", "Part 4 section 11", "Part 6 section 4"]},
        "players": PLAYERS,
        "cases": list(cases(check)),
    }
    output = Path(__file__).with_name("writer-checks.json")
    output.write_bytes((json.dumps(vectors, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))


if __name__ == "__main__":
    main()
