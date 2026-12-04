"""Records raw-boundary vectors for the strict JSON reader as test/vectors/json/raw.json.

Part 11, section 7: read JSON strictly at every boundary; refuse duplicate keys and
integers past 2^53 - 1, which json.loads and JSON.parse accept silently; the
raw-boundary vectors (duplicate keys, lone surrogates, unsafe integers, non-finite
numbers, exponent forms) are the build's. Each case is a JSON text and the verdict
the specification gives it; the verdict is then computed by Python apart from the
engine, and must agree before anything is written:

  json.loads, refusing a duplicate key (compared after unescaping) and the constants
  NaN, Infinity and -Infinity; then Trail of Bits' rfc8785.dumps, which refuses an
  integer outside +-(2^53 - 1), a non-finite float and a lone surrogate (in a
  key, by failing to encode it). An accepted
  text records its RFC 8785 form.

Usage, from this repository:
  pip install rfc8785==0.1.4
  python3 -I test/vectors/json/make_raw.py test/vectors/json/raw.json"""
import json, sys
import rfc8785

class Refused(ValueError): pass

def pairs(kv):
    seen = set()
    for k, _ in kv:
        if k in seen: raise Refused(f"duplicate key {k!r}")
        seen.add(k)
    return dict(kv)

def constant(name): raise Refused(f"constant {name}")

def verdict(text):
    try:
        value = json.loads(text, object_pairs_hook=pairs, parse_constant=constant)
        return "accept", rfc8785.dumps(value).decode("utf-8")
    except (json.JSONDecodeError, Refused, rfc8785.CanonicalizationError, UnicodeEncodeError) as e:
        # rfc8785 refuses a lone surrogate in a key with UnicodeEncodeError, in a string with its own error.
        return "refuse", type(e).__name__

A, R = "accept", "refuse"
CASES = [
    # Duplicate keys, compared after unescaping.
    ("duplicate key", '{"a":1,"a":1}', R),
    ("duplicate key, different values", '{"a":1,"a":2}', R),
    ("duplicate key written once escaped", '{"a":1,"\\u0061":2}', R),
    ("duplicate non-ASCII key, one escaped", '{"é":1,"\\u00e9":2}', R),
    ("duplicate key in a nested object", '{"x":{"b":1,"b":1}}', R),
    ("duplicate key in an object in an array", '[{"k":0},{"k":1,"k":2}]', R),
    ("duplicate empty key", '{"":1,"":2}', R),
    ("keys differing in case are two keys", '{"a":1,"A":2}', A),
    ("composed and decomposed e-acute are two keys", '{"é":1,"é":2}', A),
    ("the same key in sibling objects", '[{"a":1},{"a":2}]', A),
    ("__proto__ is an ordinary key", '{"__proto__":{"x":1},"b":2}', A),
    ("__proto__ twice", '{"__proto__":1,"__proto__":2}', R),
    # Integers past 2^53 - 1.
    ("2^53 - 1", "9007199254740991", A),
    ("2^53", "9007199254740992", R),
    ("2^53 + 1", "9007199254740993", R),
    ("-(2^53 - 1)", "-9007199254740991", A),
    ("-(2^53)", "-9007199254740992", R),
    ("a twenty-digit integer", "12345678901234567890", R),
    ("an unsafe integer inside an array", "[1,9007199254740993]", R),
    ("an unsafe integer as a value", '{"n":18446744073709551616}', R),
    ("negative zero integer", "-0", A),
    ("2^53 written with a fraction is a double", "9007199254740992.0", A),
    ("2^53 + 1 written with a fraction rounds as a double", "9007199254740993.0", A),
    # Lone surrogates, escaped and raw, in strings and keys.
    ("a lone high surrogate, escaped", '"\\ud800"', R),
    ("a lone low surrogate, escaped", '"\\udc00"', R),
    ("a high surrogate followed by a letter", '"\\ud800x"', R),
    ("a pair reversed", '"\\udc00\\ud800"', R),
    ("a high surrogate at the end of a string", '"abc\\udbff"', R),
    ("a lone surrogate in a key", '{"\\ud800":1}', R),
    ("a lone surrogate inside an array", '["ok","\\udfff"]', R),
    ("a raw lone surrogate in a string", '"\ud800"', R),
    ("an escaped pair is one character", '"\\ud83d\\ude00"', A),
    ("an escaped pair in capitals", '"\\uD800\\uDC00"', A),
    ("a raw astral character", '"\U0001F600"', A),
    ("a pair as a key", '{"\\ud83d\\ude00":1}', A),
    # Non-finite numbers.
    ("NaN", "NaN", R),
    ("Infinity", "Infinity", R),
    ("-Infinity", "-Infinity", R),
    ("NaN in an array", "[1,NaN]", R),
    ("an exponent past the largest double", "1e400", R),
    ("a negative exponent past the largest double", "-1e400", R),
    ("a mantissa past the largest double", "1" + "0" * 309, R),
    ("the largest double", "1.7976931348623157e308", A),
    # Exponent and fraction forms.
    ("lower-case exponent", "1e2", A),
    ("upper-case exponent", "1E2", A),
    ("signed exponent", "1e+2", A),
    ("negative exponent", "1e-2", A),
    ("fraction and exponent", "1.5e3", A),
    ("zero exponent", "0e0", A),
    ("negative zero double", "-0.0", A),
    ("an exponent that underflows to zero", "1e-400", A),
    ("the smallest subnormal", "5e-324", A),
    ("1e21 is written with an exponent", "1000000000000000000000.0", A),
    ("0.1 + 0.2's double", "0.30000000000000004", A),
    ("an exponent with no digits", "1e", R),
    ("a signed exponent with no digits", "1e+", R),
    ("an exponent with no mantissa", "e1", R),
    ("a fraction with no integer part", ".5", R),
    ("a point with no fraction", "1.", R),
    ("a leading zero", "01", R),
    ("a negative leading zero", "-01", R),
    ("a plus sign", "+1", R),
    ("a lone minus", "-", R),
    ("hexadecimal", "0x10", R),
    # The rest of the grammar at the boundary.
    ("whitespace around a value", " \t\n\r1 \n", A),
    ("a top-level string", '"x"', A),
    ("literals", "[true,false,null]", A),
    ("escapes", '"\\"\\\\\\/\\b\\f\\n\\r\\t\\u0000\\u001f"', A),
    ("a raw control character in a string", '"\x01"', R),
    ("a raw newline in a string", '"a\nb"', R),
    ("a trailing comma in an array", "[1,]", R),
    ("a trailing comma in an object", '{"a":1,}', R),
    ("single quotes", "'a'", R),
    ("an unquoted key", "{a:1}", R),
    ("text after the value", "[]x", R),
    ("two values", "1 2", R),
    ("empty text", "", R),
    ("only whitespace", "  ", R),
    ("a truncated literal", "nul", R),
    ("an unknown escape", '"\\x41"', R),
    ("a short unicode escape", '"\\u00e"', R),
    ("an unterminated string", '"abc', R),
    ("a comment", "[1/*c*/]", R),
    ("a byte-order mark", "﻿1", R),
]

cases = []
for name, text, want in CASES:
    got, why = verdict(text)
    assert got == want, (name, text, got, why)
    case = {"name": name, "text": text, "verdict": got}
    if got == "accept": case["canonical"] = why
    else: case["refused by"] = why
    cases.append(case)
assert len({c["name"] for c in cases}) == len(cases)

out = {"source": {"from": "zero/spec/11 Language and Runtime.md, section 7, read JSON strictly at every boundary",
                  "python": f"{sys.version_info.major}.{sys.version_info.minor}", "rfc8785": "0.1.4",
                  "made by": "test/vectors/json/make_raw.py"},
       "cases": cases}
with open(sys.argv[1], "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=True, indent=2); f.write("\n")
print(f"{len(cases)} cases: {sum(c['verdict'] == 'accept' for c in cases)} accepted, {sum(c['verdict'] == 'refuse' for c in cases)} refused")
