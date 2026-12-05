// The request ledger's vectors (Part 8, section 4, and section 9, step 2), checked as data: each log is
// made of real book envelopes and ledger records, so a fold that refuses one refuses it for the rule
// named and not for a malformed fixture. test/vectors/ledger/make_ledger.py writes them from the
// specification and folds them with its checker; M1.4oa runs them against the engine's fold.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import canonicalize from 'canonicalize';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

interface Entry { readonly seq: number; readonly batch: number; readonly prev: string; readonly request?: string }
interface Run { readonly key: string; readonly n: number; readonly generation: number; readonly life: number }
interface LedgerRecord {
  readonly position: { readonly commit: number; readonly at: number; readonly n: number };
  readonly kind: string;
  readonly token?: string;
  readonly operation?: string;
  readonly digest?: string;
  readonly request?: { readonly from?: { readonly run: Run; readonly ordinal: number } };
}
interface Commit { readonly commit: number; readonly entries: readonly Entry[]; readonly records: readonly LedgerRecord[] }
interface Case {
  readonly name: string;
  readonly commits: readonly Commit[];
  readonly refused?: { readonly commit: number; readonly rule: string; readonly also: readonly string[] };
}

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const vectors = read('../vectors/ledger/ledger.json') as {
  readonly rules: Readonly<Record<string, { readonly rule: string; readonly part: string }>>;
  readonly cases: readonly Case[];
};
const schemas = new SchemaSet(read('../../schemas/spec.json') as SchemaBundle);
const text = (value: unknown): string => canonicalize(value) ?? '';
const sha = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');

/** The commits a fold must take: all of a lawful log, and those before the refused one. */
const taken = ({ commits, refused }: Case): readonly Commit[] => (refused ? commits.slice(0, refused.commit - 1) : commits);

test('every unlawful log names a rule, and every rule has a log that names it', () => {
  const named = new Set<string>();
  for (const { name, commits, refused } of vectors.cases) {
    if (!refused) continue;
    ok(refused.commit >= 1 && refused.commit <= commits.length, name);
    for (const rule of [refused.rule, ...refused.also]) {
      ok(Object.hasOwn(vectors.rules, rule), `${name}: ${rule}`);
      named.add(rule);
    }
  }
  deepStrictEqual([...named].sort(), Object.keys(vectors.rules).sort());
  strictEqual(new Set(vectors.cases.map((c) => c.name)).size, vectors.cases.length);
});

test('the entries of every log are valid envelopes, chained where the fold must take them', () => {
  for (const c of vectors.cases) {
    for (const entry of c.commits.flatMap((x) => x.entries)) {
      strictEqual(schemas.validate('urn:atra:zero:book:entry', entry).valid, true, `${c.name}: entry ${entry.seq}`);
    }
    const entries = taken(c).flatMap((x) => x.entries);
    entries.forEach((entry, i) => {
      strictEqual(entry.seq, i + 1, c.name);
      if (i > 0) strictEqual(entry.prev, sha(text(entries[i - 1])), `${c.name}: entry ${entry.seq}`);
    });
  }
});

test('the records the fold must take are valid, in their places, with their digests and derived tokens', () => {
  for (const c of vectors.cases) {
    let at = 0;
    taken(c).forEach(({ commit, entries, records }, i) => {
      strictEqual(commit, i + 1, c.name);
      at += entries.length;
      records.forEach((record, n) => {
        const where = `${c.name}: commit ${commit}, record ${n}`;
        strictEqual(schemas.validate('urn:atra:zero:crash:record', record).valid, true, where);
        deepStrictEqual(record.position, { commit, at, n }, where);
        if (record.kind !== 'admission') return;
        strictEqual(record.digest, sha(text({ operation: record.operation, payload: record.request })), where);
        if (record.operation !== 'submission') return;
        const from = record.request?.from;
        ok(from, where);
        const { key, n: number, generation, life } = from.run;
        const derived = sha(`atra-zero:submission\0${text([generation, key, number, life, from.ordinal])}`).slice(0, 60);
        strictEqual(record.token, `sub-${derived}`, where);
      });
    });
  }
});

test('only a log refused for its schema holds a record its kind forbids', () => {
  for (const c of vectors.cases) {
    const broken = c.commits.some((x) => x.records.some((r) => !schemas.validate('urn:atra:zero:crash:record', r).valid));
    strictEqual(broken, c.refused?.rule === 'record-schema', c.name);
  }
});
