// M0.3's strict reader over the raw-boundary vectors (test/vectors/json/raw.json),
// whose verdicts Python gave apart from the engine (make_raw.py): an accepted text
// must read to a value whose RFC 8785 form is rfc8785's; a refused text must throw.
import { strictEqual, throws } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalJson } from '../../src/core/canonical.ts';
import { readJson } from '../../src/core/strict-json.ts';

interface RawCase {
  readonly name: string;
  readonly text: string;
  readonly verdict: 'accept' | 'refuse';
  readonly canonical?: string;
}

// The fixture holds lone surrogates on purpose, so it is read with JSON.parse, not the strict reader.
const vectors = JSON.parse(readFileSync(new URL('../vectors/json/raw.json', import.meta.url), 'utf8')) as {
  cases: RawCase[];
};

test('the raw-boundary vectors cover each kind the specification names', () => {
  strictEqual(vectors.cases.length, 84);
  for (const word of ['duplicate', 'surrogate', '2^53', 'NaN', 'Infinity', 'exponent']) {
    strictEqual(vectors.cases.some((c) => c.name.includes(word)), true, word);
  }
});

for (const c of vectors.cases) {
  test(`${c.verdict}: ${c.name}`, () => {
    if (c.verdict === 'refuse') {
      throws(() => readJson(c.text), `${JSON.stringify(c.text)} must be refused`);
    } else {
      strictEqual(canonicalJson(readJson(c.text)), c.canonical, JSON.stringify(c.text));
    }
  });
}
