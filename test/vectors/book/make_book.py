"""Generate Part 1 book vectors from the adopted specification, without the engine.

Install rfc8785==0.1.4 and jsonschema==4.25.1. From atra-zero, run:
    python -I test/vectors/book/make_book.py ../atra-rpg
Use a clean specification checkout. The output records its exact revision.
"""

from copy import deepcopy
import hashlib
import hmac
import json
from pathlib import Path
import re
import subprocess
import sys

from jsonschema import Draft202012Validator
from referencing import Registry, Resource
import rfc8785


ROOT = "urn:atra:zero:"
DAY = "1495-09-16"
WRITTEN = "2026-12-04T08:00:00.125Z"
SEED = bytes(range(32))
CONFESSIONAL_KEY = bytes(range(32, 64))
NONE = {"none": True}
PLAYERS = {"alex": "lienhart", "bea": "veit", "steward": "dorle"}


def validator_at(repo, revision):
    # Schema extraction and Draft 2020-12 validation follow check_spec.py.
    schemas = {}
    files = subprocess.check_output(
        ["git", "-C", repo, "ls-tree", "-r", "--name-only", revision, "zero/spec"],
        encoding="utf-8",
    )
    for path in files.splitlines():
        if not path.endswith(".md"):
            continue
        markdown = subprocess.check_output(
            ["git", "-C", repo, "show", f"{revision}:{path}"], encoding="utf-8"
        )
        for block in re.findall(r"```json\n(.*?)```", markdown, re.S):
            schema = json.loads(block)
            schemas[schema["$id"]] = schema
    registry = Registry().with_resources(
        (uri, Resource.from_contents(schema)) for uri, schema in schemas.items()
    )

    def check(schema, instance, valid=True):
        validator = Draft202012Validator(
            schemas[ROOT + schema], registry=registry,
            format_checker=Draft202012Validator.FORMAT_CHECKER,
        )
        errors = list(validator.iter_errors(instance))
        assert valid == (not errors), (schema, instance, [e.message for e in errors])

    return check


def canonical(value):
    return rfc8785.dumps(value).decode("utf-8")


def sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def salt(secret, key):
    # Part 4 section 7 and check_spec.py's T8 oracle.
    return hmac.digest(secret, b"atra-zero:salt\0" + rfc8785.dumps(key), "sha256")[:16].hex()


def draft(kind, writer, cls, audience, payload, **extra):
    return {"kind": kind, "writer": writer, "class": cls, "audience": audience,
            "fiction": {"day": DAY}, "payload": payload, **extra}


def present(*people):
    return {"present": [{"who": who} for who in people]}


def shown(text, audience):
    return draft("shown", "narrator", "patent", audience, {"text": text})


def serialise(entry):
    return {"seq": entry["seq"], "text": canonical(entry)}


def book_vectors(check):
    # Only the chain origin consumes genesis here. Genesis validation is exercised by M1.3.
    genesis = canonical({"campaign": "book-oracle", "generation": 1})
    account_key = ["z1", "account"]
    night_key = ["z1", "night", DAY]
    assert salt(CONFESSIONAL_KEY, account_key) == "39b4d726c71b2774c24fb8777b9b9a56"
    assert salt(SEED, night_key) == "cf11885344e9db44f393ce4594febcc2"
    account = draft("world", "engine", "blind", NONE, {
        "what": "account", "fields": {"account": "reformers", "number": 190},
    }, key=account_key, scene=None)
    night = draft("world", "engine", "blind", NONE, {
        "what": "night", "fields": {"night": DAY, "comings": [], "keepers": [], "draws": []},
    }, key=night_key, scene=None)
    said = draft("said", "relay", {"close": "alex"}, present("lienhart"), {
        "player": "alex", "character": "lienhart", "text": 'I set down the cup. "Grüß dich."',
    })
    speech = draft("speech", "engine", "patent", present("lienhart", "veit"), {
        "said": 2, "span": 1, "speaker": "lienhart", "text": "Grüß dich.",
    })
    whisper = draft("whispered", "narrator", {"close": "bea"}, present("veit"), {
        "player": "bea", "voice": "sense", "text": "The cup is still warm.",
    })
    batches = [
        ([account], None),
        ([said], "relay-alex-00002"),
        ([speech, shown("A stoat crosses the yard.", present("dorle")), whisper], "narrator-post-03"),
        ([night], None),
    ]
    check("record:account", account["payload"]["fields"])
    check("scheduler:night", night["payload"]["fields"])

    entries, built = [], []
    digest = sha(genesis)
    for drafts, token in batches:
        first = len(entries) + 1
        for seq, item in enumerate(drafts, first):
            entry = dict(deepcopy(item), seq=seq, batch=first, prev=digest, written=WRITTEN)
            if token is not None and seq == first:
                entry["request"] = token
            if "key" in entry:
                entry["key"] = canonical(item["key"])
            if item["class"] == "blind":
                secret = CONFESSIONAL_KEY if item["payload"]["what"] == "account" else SEED
                entry["payload"]["salt"] = salt(secret, item["key"])
            check("book:entry", entry)
            entries.append(entry)
            digest = sha(canonical(entry))
        built.append({"drafts": drafts, "request": token,
                      "head": {"seq": len(entries), "digest": digest}})

    def damaged(name, seq, fault, replacement, at=None):
        return {"name": name, "at": at if at is not None else seq, "replacement": replacement,
                "expected": {"match": False, "seq": seq, "fault": fault}}

    def changed(name, seq, fault, /, **fields):
        entry = {**entries[seq - 1], **fields}
        check("book:entry", entry, valid=fault != "schema")
        # Wrong embedded sequence is isolated from the stored row number.
        return damaged(name, seq, fault, {"seq": seq, "text": canonical(entry)})

    no_key = {k: v for k, v in entries[0].items() if k != "key"}
    check("book:entry", no_key)  # Part 4 requires the key beyond the envelope schema.
    no_salt = {k: v for k, v in entries[5]["payload"].items() if k != "salt"}
    tampered = {**entries[3], "payload": {"text": "A crow crosses the yard."}}
    check("book:entry", tampered)
    # The first failure is at the following entry, whose prev still hashes the original.
    damaged_chains = [
        changed("entry one names a different genesis", 1, "prev", prev="0" * 64),
        damaged("a missing entry before the end", 4, "gap", None),
        damaged("stored row number differs from its envelope", 4, "gap",
                {**serialise(entries[3]), "seq": 7}),
        changed("wrong embedded entry number", 4, "gap", **{"seq": 7}),
        changed("an entry joins an old batch", 4, "batch", batch=1),
        changed("a continuation carries a token", 4, "request", request="narrator-post-03"),
        damaged("payload tampering breaks the following link", 5, "prev", serialise(tampered), at=4),
        changed("a whisper leaks through patent class", 5, "schema", **{"class": "patent"}),
        changed("a blind entry with no salt", 6, "schema", payload=no_salt),
        changed("written time is not UTC", 4, "written", written="2026-12-04T10:00:00+02:00"),
        changed("a blind key has the wrong format version", 6, "key", key='["z2","night","1495-09-16"]'),
        changed("a blind key is noncanonical", 6, "key", key='["z1", "night","1495-09-16"]'),
        damaged("a blind entry with no key", 1, "key", serialise(no_key)),
        damaged("valid JSON with leading whitespace", 4, "text",
                {"seq": 4, "text": " " + canonical(entries[3])}),
        damaged("duplicate key in stored JSON", 4, "text",
                {"seq": 4, "text": canonical(entries[3])[:-1] + ',"writer":"narrator"}'}),
        damaged("valid JSON with an unsafe integer", 4, "text",
                {"seq": 4, "text": canonical(entries[3]).replace('"seq":4', '"seq":9007199254740992')}),
    ]
    invalid_batches = [
        {"name": "empty batch", "drafts": [], "index": 0},
        {"name": "relay entry without its request", "drafts": [said], "index": 0},
        {"name": "one refused entry after a valid prefix", "drafts": [
            speech, {**whisper, "class": "patent"},
        ], "request": "narrator-post-03", "index": 1},
        {"name": "blind entry without an occasion key", "drafts": [
            {k: v for k, v in night.items() if k != "key"},
        ], "index": 0},
        {"name": "caller supplies a forged salt", "drafts": [
            {**account, "payload": {**account["payload"], "salt": "0" * 32}},
        ], "index": 0},
        {"name": "blind entry must have no audience", "drafts": [
            {**night, "audience": present("veit")},
        ], "index": 0},
    ]
    return {
        "genesis": genesis, "origin": {"seq": 0, "digest": sha(genesis)}, "written": WRITTEN,
        "secrets": {"seed": SEED.hex(), "confessionalKey": CONFESSIONAL_KEY.hex()},
        "batches": built, "entries": [serialise(entry) for entry in entries],
        "damagedChains": damaged_chains, "invalidBatches": invalid_batches,
    }


def speech_vectors():
    # Part 1 section 5 has four styles, with two directions for guillemets.
    # These examples use well-formed spans only. Malformed syntax is M1.27o.
    return [
        {"text": "I tell her the price is six.", "spans": []},
        {"text": "I don't say ‘come’ or 'go'.", "spans": []},
        {"text": 'I say "  six, please!  "', "spans": ["  six, please!  "]},
        {"text": "“Grüß dich.” Then „Guten Abend.“", "spans": ["Grüß dich.", "Guten Abend."]},
        {"text": "«Donne-le.» »Demain!«", "spans": ["Donne-le.", "Demain!"]},
        {"text": '“六” then "3\nbarrels" and «don’t wait».', "spans": ["六", "3\nbarrels", "don’t wait"]},
        {"text": '"One""One"', "spans": ["One", "One"]},
    ]


def audience_vectors(check):
    # Part 1 sections 5–7, before any openings. These are per-entry reads;
    # eventual pages, packets and release history are M2.
    entry_cases = [
        ("patent shown reaches named characters only",
         shown("The cooper opens his door.", present("lienhart", "cooper")),
         ["narrator", "preparer", "engine", "alex"]),
        ("patent shown with an NPC audience reaches no player",
         shown("The cooper sets the hoop.", present("cooper")),
         ["narrator", "preparer", "engine"]),
        ("close said reaches its player and the narrator, but not the preparer",
         draft("said", "relay", {"close": "alex"}, present("lienhart"),
               {"player": "alex", "character": "lienhart", "text": "I hide the cup."}),
         ["narrator", "engine", "alex"]),
        ("close whisper belongs to the steward's own player identity",
         draft("whispered", "narrator", {"close": "steward"}, present("dorle"),
               {"player": "steward", "voice": "sense", "text": "The cup is cold."}),
         ["narrator", "engine", "steward"]),
        ("a close aside with no fictional audience still reaches its addressee",
         draft("aside", "narrator", {"close": "bea"}, NONE,
               {"from": "narrator", "player": "bea", "text": "Did you mean to carry that draft?"}),
         ["narrator", "engine", "bea"]),
        ("the preparer sees placed speech",
         draft("speech", "engine", "patent", present("lienhart", "veit"),
               {"said": 1, "span": 1, "speaker": "lienhart", "text": "The price is six."}),
         ["narrator", "preparer", "engine", "alex", "bea"]),
        ("sealed registration reaches the preparer and narrator before opening",
         draft("prepared", "preparer", "sealed", NONE,
               {"what": "person", "record": {
                   "handle": "cooper", "names": ["Jörg"], "sex": "man", "estate": "burgher",
                   "home": "steltz", "household": "cooper-house",
               }}),
         ["narrator", "preparer", "engine"]),
        ("sealed choice stays off the preparer's reading",
         draft("return", "engine", "sealed", NONE,
               {"verb": "choose", "part": "drawn", "fields": {"person": "cooper"}}),
         ["narrator", "engine"]),
        ("the blind account reaches only the engine",
         draft("world", "engine", "blind", NONE, {
             "what": "account", "fields": {"account": "reformers", "number": 190},
             "salt": salt(CONFESSIONAL_KEY, ["z1", "account"]),
         }, key=canonical(["z1", "account"])),
         ["engine"]),
        ("a crowd does not expand to its members, including players",
         shown("A bench falls.", {"present": [{"crowd": "steltz-drinkers"}]}),
         ["narrator", "preparer", "engine"]),
    ]
    reads = []
    for name, item, allowed in entry_cases:
        entry = dict(item, seq=2, batch=2, prev="0" * 64, written=WRITTEN)
        if item["writer"] == "relay":
            entry["request"] = "relay-alex-00002"
        check("book:entry", entry)
        reads.append({"name": name, "entry": entry, "allowed": allowed})

    # The schema validates the stored audience, including the negative controls
    # from Part 1 section 7 and the checker's crowd and double-mark examples.
    marked = {"present": [{"who": "veit", "marks": ["within-call", "drunk"]},
                          {"crowd": "steltz-drinkers"}]}
    shapes = [
        {"audience": marked, "valid": True},
        {"audience": {"landing": {"to": "cooper-house"}}, "valid": True},
        {"audience": {"present": [{"who": "veit", "marks": ["drunk", "drunk"]}]}, "valid": False},
        {"audience": {"present": [{"who": "veit", "marks": ["asleep"]}]}, "valid": False},
        {"audience": {"present": [{"crowd": "steltz-drinkers", "who": "veit"}]}, "valid": False},
        {"audience": {"present": [], "none": True}, "valid": False},
    ]
    for case in shapes:
        check("book:audience", case["audience"], valid=case["valid"])

    # These fields are named in the adopted schemas. Both a permitted read
    # and a forbidden read are recorded so that dropping all fields also fails.
    person = {
        "handle": "cooper", "names": ["Jörg"], "sex": "man", "estate": "burgher",
        "home": "steltz", "household": "cooper-house", "private_secret": "He owes the cup.",
    }
    inputs = {
        "as_of": 1, "rule": "a printed choice", "rules": "0" * 64,
        "draw": {"key": '["z1","choose","cooper"]', "number": 400,
                 "weights": {"respite": 3, "demand": 2}, "drawn": "demand"},
    }
    fields = [
        {"schema": ROOT + "record:person", "input": person, "class": "patent",
         "field": ["private_secret"], "allowed": ["narrator", "engine"], "denied": ["alex"]},
        {"schema": ROOT + "record:place", "class": "sealed", "input": {
            "handle": "steltz", "names": ["The Steltz"], "kind": "inn",
            "community": "steltz-drinkers", "unseen": {"charge": 3},
        }, "field": ["unseen"], "allowed": ["engine"], "denied": ["narrator", "preparer"]},
        {"schema": ROOT + "book:inputs", "input": inputs, "class": "sealed",
         "field": ["draw", "weights"], "allowed": ["preparer", "engine"], "denied": ["narrator"]},
    ]
    for case in fields:
        check(case["schema"].removeprefix(ROOT), case["input"])

    # Part 1 sections 7 and 10 require that a narrowing removes readers
    # going forward and never changes the stored entry.
    original_audience = present("lienhart", "veit")
    original = {**shown("A bench falls.", original_audience), "seq": 1, "batch": 1,
                "prev": "0" * 64, "written": WRITTEN}
    correction = draft("correction", "steward", "patent", original_audience, {
        "does": "narrow", "concerns": [1], "speaks_of": {"day": DAY}, "text": "Only Lienhart.",
        "narrows": {"entry": 1, "to": ["lienhart"]},
    })
    correction = dict(correction, seq=2, batch=2, prev=sha(canonical(original)), written=WRITTEN)
    check("book:entry", original)
    check("book:entry", correction)
    widening = deepcopy(correction)
    widening["payload"]["narrows"]["to"].append("dorle")
    check("book:entry", widening)  # The prohibition is a writer check.
    return {
        "players": PLAYERS, "steward": "steward",
        "crowdMembers": {"steltz-drinkers": ["veit"]},
        "reads": reads, "shapes": shapes, "fields": fields,
        "writes": [
            {
                "name": "the post narrows named listeners and retains marks and the frozen crowd",
                "company": {"present": [{"who": "lienhart"}, *marked["present"]]},
                "exclude": ["lienhart"],
                "expected": marked,
            },
            {
                "name": "a named drinker belongs only to a later audience",
                "company": {"present": [*marked["present"], {"who": "cooper"}]},
                "exclude": [],
                "expected": {"present": [*marked["present"], {"who": "cooper"}]},
                "previous": marked,
            },
        ],
        "narrowing": {
            "entry": original, "correction": correction, "readers": [
                {"asOf": 1, "allowedPlayers": ["alex", "bea"]},
                {"asOf": 2, "allowedPlayers": ["alex"]},
            ],
            "storedAudience": original_audience, "invalidWidening": widening,
        },
    }


def main():
    repo = sys.argv[1]
    revision = subprocess.check_output(["git", "-C", repo, "rev-parse", "HEAD"], text=True).strip()
    check = validator_at(repo, revision)
    vectors = {
        "source": {"repository": "alexjmarshall/atra-rpg", "commit": revision,
                   "parts": ["Part 1 sections 3–7, 10 and 11", "Part 4 sections 7 and 18",
                             "Part 11 section 7", "design/zero-spec/check_spec.py"]},
        "book": book_vectors(check), "speech": speech_vectors(), "audience": audience_vectors(check),
    }
    output = Path(__file__).with_name("vectors.json")
    output.write_bytes((json.dumps(vectors, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))


if __name__ == "__main__":
    main()
