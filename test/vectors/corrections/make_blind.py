"""Generate the salts of blind corrections from Part 4, section 7, without the engine.

Python's standard library is enough. From atra-zero, run:
    python -I test/vectors/corrections/make_blind.py <the atra-rpg revision read>

A key here is an array of ASCII strings and small integers, whose RFC 8785 form is compact JSON.
"""

import hmac
import json
from pathlib import Path
import sys

SEEDS = [bytes(range(32)), bytes(range(64, 96))]
# Two corrections of one generation, and one token in two generations: each has its own key.
REQUESTS = [(1, "steward-correction-0001"), (1, "steward-correction-0002"), (2, "steward-correction-0001"),
            (12, "A_z-09A_z-09A_z-"), (1, "x" * 64)]


def salt(secret, key):
    text = json.dumps(key, separators=(",", ":"))
    return hmac.digest(secret, b"atra-zero:salt\0" + text.encode("ascii"), "sha256")[:16].hex()


# Part 4's own vectors (T8), so that the derivation is the specification's.
assert salt(SEEDS[0], ["z1", "night", "1495-09-16"]) == "cf11885344e9db44f393ce4594febcc2"
assert salt(bytes(range(32, 64)), ["z1", "account"]) == "39b4d726c71b2774c24fb8777b9b9a56"

cases = []
for seed in SEEDS:
    for generation, token in REQUESTS:
        key = ["z1", "correction", generation, token]
        cases.append({"seed": seed.hex(), "generation": generation, "token": token,
                      "key": json.dumps(key, separators=(",", ":")), "salt": salt(seed, key)})
assert len({c["salt"] for c in cases}) == len(cases)
out = {"source": {"repository": "alexjmarshall/atra-rpg", "commit": sys.argv[1]}, "cases": cases}
Path(__file__).with_name("blind.json").write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8", newline="\n")
