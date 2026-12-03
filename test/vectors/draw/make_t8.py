"""Records Part 4's T8 draw vectors, and the checker's, as test/vectors/draw/t8.json.

The functions are copied verbatim from atra-rpg's design/zero-spec/check_spec.py
(canon, stream, below, pick, salt), and every case is the checker's, with T8's
stated outcomes asserted before anything is written. Usage, from this repository:
  pip install rfc8785
  python3 -I test/vectors/draw/make_t8.py <atra-rpg commit> test/vectors/draw/t8.json"""
import hashlib, hmac, json, sys
import rfc8785

def canon(v): return rfc8785.dumps(v)
def stream(seed, key):
    i = 0
    while True:
        b = hmac.new(seed, b"atra-zero:draw\x00" + canon(key) + b"\x00" + i.to_bytes(4, "big"), hashlib.sha256).digest()
        for j in range(4): yield int.from_bytes(b[8*j:8*j+8], "big")
        i += 1
def below(seed, key, m):
    limit = (2**64 // m) * m
    for v in stream(seed, key):
        if v < limit: return v % m
def pick(seed, key, weights):
    w = [round(x * 100) for x in weights]; r = below(seed, key, sum(w)); run = 0
    for i, x in enumerate(w):
        run += x
        if r < run: return i, r
def salt(seed, key): return hmac.new(seed, b"atra-zero:salt\x00" + canon(key), hashlib.sha256).digest()[:16].hex()

TS = bytes(range(32)); TK = bytes(range(32, 64))
SECRETS = {"seed": TS, "confessional key": TK}
cases = []
def b(name, secret, key, m, want):
    got = below(SECRETS[secret], key, m); assert got == want, (name, got, want)
    cases.append({"name": name, "secret": secret, "key": key, "below": m, "number": got})
def p(name, secret, key, weights, want):
    i, r = pick(SECRETS[secret], key, [float(w) for w in weights]); assert (i, r) == want, (name, i, r, want)
    cases.append({"name": name, "secret": secret, "key": key, "weights": weights, "option": i, "r": r})
def s(name, secret, key, want):
    got = salt(SECRETS[secret], key); assert got == want, (name, got, want)
    cases.append({"name": name, "secret": secret, "key": key, "salt": got})

# T8, as Part 4 section 18 states it, and the checker's draw vectors.
b("a test roll", "seed", ["z1", "roll", "test"], 100, 47)
b("a due step below 100", "seed", ["z1", "due", 2060], 100, 12)
p("a due step on 0 · 0 · 1", "seed", ["z1", "due", 2060], ["0", "0", "1"], (2, 12))
p("a due step on 3 · 0 · 1", "seed", ["z1", "due", 2060], ["3", "0", "1"], (2, 312))
p("a due step on 1 · 0 · 1", "seed", ["z1", "due", 2060], ["1", "0", "1"], (2, 112))
p("the watch in the street for Lienhart, 17 October, minute 1270", "seed",
  ["z1", "row", "the watch in the street", "lienhart", "1495-10-17", 1270], ["1", "2"], (1, 140))
s("the night of 16 September", "seed", ["z1", "night", "1495-09-16"], "cf11885344e9db44f393ce4594febcc2")
p("the account", "confessional key", ["z1", "account"], ["1", "1"], (1, 190))
s("the account's salt", "confessional key", ["z1", "account"], "39b4d726c71b2774c24fb8777b9b9a56")
p("a disputed night's rest for Lienhart, under the key", "confessional key",
  ["z1", "night", "1495-09-16", "rest", "lienhart"], ["3", "1"], (0, 86))
p("the same rest under the seed, which a disputed draw never uses", "seed",
  ["z1", "night", "1495-09-16", "rest", "lienhart"], ["3", "1"], (0, 145))
# The checker's uniformity sample: below 6 over 6,000 keys, each count within 200 of the others.
counts = [0] * 6
for n in range(6000): counts[below(TS, ["z1", "test", n], 6)] += 1
assert max(counts) - min(counts) <= 200, counts

out = {"source": {"repository": "alexjmarshall/atra-rpg", "commit": sys.argv[1],
                  "from": "zero/spec/04 The Scheduler and Draws.md, section 18, T8; design/zero-spec/check_spec.py, the draw vectors"},
       "secrets": {k: v.hex() for k, v in SECRETS.items()},
       "cases": cases,
       "uniformity": {"secret": "seed", "keys": "[\"z1\", \"test\", n] for n from 0 to 5999", "below": 6, "counts": counts}}
with open(sys.argv[2], "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=2); f.write("\n")
print(f"{len(cases)} cases; uniformity {counts}")
