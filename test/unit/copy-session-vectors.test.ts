// M1.AN12b: the engine's fold against section 46's ledger vectors (test/vectors/ledger/ledger.json, written by
// M1.AN12o's make_ledger.py from Part 8 at atra-rpg be723ba6 and folded there by the specification's checker).
// test/oracles/ledger-fold.test.ts still sets these four rules aside until an oracle task lifts that; this
// test reads the same vectors, unchanged, and requires the engine to take each log up to its refused commit
// and refuse that commit for the vector's rule, named by the vector's own text. The lawful logs with a copy,
// the open-glance session among them (entry 3, number 1), must be taken whole.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import canonicalize from 'canonicalize';
import { LedgerFold, type Rule } from '../../src/core/ledger-fold.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

interface Commit { readonly commit: number; readonly entries: readonly { readonly seq: number }[]; readonly records: readonly { readonly kind?: string }[] }
interface Case {
  readonly name: string;
  readonly commits: readonly Commit[];
  readonly refused?: { readonly commit: number; readonly rule: string; readonly also: readonly string[] };
}
const read = (path: string): unknown => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const vectors = read('../vectors/ledger/ledger.json') as {
  readonly rules: Readonly<Record<string, { readonly rule: string }>>;
  readonly cases: readonly Case[];
};
const schemas = new SchemaSet(read('../../schemas/spec.json') as SchemaBundle);
const COPY_RULES = ['copy-order', 'copy-source', 'copy-session-batch', 'copy-position'] as const;

const stored = (c: Commit): StoredCommit => ({
  commit: c.commit,
  row: { text: '{}' },
  entries: c.entries.map((e) => ({ seq: e.seq, text: canonicalize(e) ?? '' })),
  records: c.records.map((r) => ({ text: canonicalize(r) ?? '' })),
});

test('M1.AN12b the fold names each section 46 refusal by the vector rule text', () => {
  for (const id of COPY_RULES) ok(vectors.rules[id] !== undefined, id);
});

test('M1.AN12b the fold refuses each section 46 copy vector at its commit, for its rule', () => {
  const cases = vectors.cases.filter((c) => c.refused !== undefined && (COPY_RULES as readonly string[]).includes(c.refused.rule));
  deepStrictEqual(new Set(cases.map((c) => c.refused!.rule)), new Set(COPY_RULES));
  // These two hold an opening that is no whole B12, refused as it is committed and not only once a copy holds it
  // (M1.F1.3): the copy's own rule then has nothing left to catch, and stays for a fold that began after one.
  const earlier: Readonly<Record<string, { readonly commit: number; readonly rule: Rule }>> = {
    'a copy holding a session receipt committed apart from its entry': { commit: 2, rule: "a desk request's batch without its receipt in its commit" },
    'a copy holding a session batch with a second entry': { commit: 2, rule: "a desk request's batch that isn't its own entry" },
  };
  deepStrictEqual(Object.keys(earlier).filter((name) => !cases.some((c) => c.name === name)), []);
  for (const c of cases) {
    const fold = new LedgerFold(schemas);
    const sooner = earlier[c.name];
    const take = (sooner ?? c.refused!).commit - 1;
    for (const commit of c.commits.slice(0, take)) deepStrictEqual(fold.take(stored(commit)), [], `${c.name}: commit ${commit.commit}`);
    const was = structuredClone(fold.state);
    const named = fold.take(stored(c.commits[take]!)).map((f) => f.rule);
    if (sooner !== undefined) {
      deepStrictEqual(named, [sooner.rule], c.name);
      continue;
    }
    const allowed = [c.refused!.rule, ...c.refused!.also].map((id) => vectors.rules[id]!.rule as Rule);
    ok(named.includes(vectors.rules[c.refused!.rule]!.rule as Rule) || named.some((r) => allowed.includes(r)), `${c.name}: refused for ${JSON.stringify(named)}`);
    deepStrictEqual(structuredClone(fold.state), was, `${c.name}: a refused commit changes nothing`);
  }
});

test('M1.AN12b every lawful log holding a copy is taken whole', () => {
  const lawful = vectors.cases.filter((c) => c.refused === undefined && c.commits.some((x) => x.records.some((r) => r.kind === 'copy')));
  ok(lawful.some((c) => c.name.startsWith('a session opened over an open glance')));
  for (const c of lawful) {
    const fold = new LedgerFold(schemas);
    for (const commit of c.commits) deepStrictEqual(fold.take(stored(commit)), [], `${c.name}: commit ${commit.commit}`);
  }
});
