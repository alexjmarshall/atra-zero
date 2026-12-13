import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BatchRefused, buildBatch, ChainReader, emptyBook, type BatchContext, type EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import type { StoredEntry } from '../../src/core/ports/store.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = canonicalJson({ campaign: 'a test of the book' });
const context: BatchContext = { written: '2026-12-04T08:00:00Z', secrets: conformanceSecrets(), schemas };
const TOKEN = 'abcdefghijklmnop';

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const parsed = (e: StoredEntry | undefined): Record<string, unknown> => JSON.parse(e?.text ?? 'null') as Record<string, unknown>;
const payload = (e: StoredEntry | undefined): Record<string, unknown> => parsed(e).payload as Record<string, unknown>;

const said: EntryDraft = {
  kind: 'said',
  writer: 'relay',
  class: { close: 'alex' },
  audience: { present: [{ who: 'lienhart' }] },
  fiction: { day: '1495-09-16', minute: 600 },
  payload: { player: 'alex', character: 'lienhart', text: 'I look up from the press.' },
};
const world = (what: string): EntryDraft => ({
  kind: 'world',
  writer: 'engine',
  class: 'sealed',
  audience: { none: true },
  fiction: { day: '1495-09-16' },
  payload: { what, fields: {} },
});
const blind = (what: string, ...key: string[]): EntryDraft => ({ ...world(what), class: 'blind', key: ['z1', what, ...key] });

/** Two batches: one entry with a token, then three, the last blind. */
function book(): StoredEntry[] {
  const one = buildBatch(emptyBook(genesis), [said], { ...context, request: TOKEN });
  const two = buildBatch(one.head, [world('span'), world('turn'), blind('night', '1495-09-16')], { ...context, request: `${TOKEN}-2` });
  return [...one.entries, ...two.entries];
}

/** An entry changed and written back in canonical form. */
function changed(e: StoredEntry | undefined, fields: Record<string, unknown>): StoredEntry {
  const value = { ...parsed(e), ...fields };
  return { seq: value.seq as number, text: canonicalJson(value) };
}

test('a batch has consecutive numbers, its first as batch, and each prev the digest of the entry before', () => {
  const entries = book();
  deepStrictEqual(entries.map((e) => e.seq), [1, 2, 3, 4]);
  deepStrictEqual(entries.map((e) => parsed(e).batch), [1, 2, 2, 2]);
  deepStrictEqual(entries.map((e) => parsed(e).prev), [genesis, ...entries.slice(0, 3).map((e) => e.text)].map(sha));
});

test("the request's token is on each batch's first entry alone", () => {
  deepStrictEqual(book().map((e) => parsed(e).request), [TOKEN, `${TOKEN}-2`, undefined, undefined]);
});

test("a blind entry carries the salt its key derives, the account's from the confessional key (Part 4, T8)", () => {
  const { entries } = buildBatch(emptyBook(genesis), [blind('night', '1495-09-16'), blind('account')], context);
  strictEqual(payload(entries[0]).salt, 'cf11885344e9db44f393ce4594febcc2');
  strictEqual(payload(entries[1]).salt, '39b4d726c71b2774c24fb8777b9b9a56');
  strictEqual(parsed(entries[0]).key, '["z1","night","1495-09-16"]');
});

test('a batch with one entry refused is refused whole, naming the entry', () => {
  const refused = (drafts: EntryDraft[], index: number): void => {
    throws(() => buildBatch(emptyBook(genesis), drafts, context), (e: unknown) => e instanceof BatchRefused && e.index === index);
  };
  refused([], 0);
  refused([world('span'), { ...world('turn'), writer: 'narrator' }], 1);
  refused([world('span'), world('turn'), said], 2); // a relay's entry needs the token, which only the first carries
  refused([world('span'), { ...world('turn'), kind: 'speech' }], 1);
  refused([{ ...world('span'), payload: { what: 'span', fields: {}, salt: '0'.repeat(32) } }], 0);
  refused([{ ...world('night'), class: 'blind' }], 0);
  refused([{ ...blind('night'), audience: { present: [{ who: 'lienhart' }] } }], 0);
  // Canonical, but past what the strict reader takes back, in a payload or in a key.
  refused([world('span'), { ...world('turn'), payload: { what: 'turn', fields: { value: 2 ** 53 } } }], 1);
  refused([world('span'), { ...world('turn'), key: ['z1', 'turn', 2 ** 53] }], 1);
});

test('real time is UTC, in the builder and the reader', () => {
  const build = (written: string) => buildBatch(emptyBook(genesis), [world('span')], { ...context, written }).entries;
  throws(() => build('2026-12-04T10:00:00+02:00'), BatchRefused);
  for (const written of ['2026-12-04T08:00:00Z', '2026-12-04T08:00:00.125Z', '2026-12-04T08:00:00+00:00']) {
    ok(new ChainReader(genesis, schemas).read(build(written)).match, written);
  }
  const [entry] = build('2026-12-04T08:00:00Z');
  const report = new ChainReader(genesis, schemas).read([changed(entry, { written: '2026-12-04T10:00:00+02:00' })]);
  deepStrictEqual(report, { match: false, seq: 1, fault: 'written' });
});

test("a blind entry read back needs its key, in Part 4's form", () => {
  const [entry] = buildBatch(emptyBook(genesis), [blind('night', '1495-09-16')], context).entries;
  const { key: _, ...keyless } = parsed(entry);
  const texts = [keyless, ...['arbitrary text', '["z2","night"]', '["z1"]', '["z1", "night"]', '{}'].map((key) => ({ ...keyless, key }))].map((e) => canonicalJson(e));
  for (const text of texts) {
    deepStrictEqual(new ChainReader(genesis, schemas).read([{ seq: 1, text }]), { match: false, seq: 1, fault: 'key' }, text);
  }
});

test('a book reads back whole, at once or in portions', () => {
  const entries = book();
  const last = { match: true, head: { seq: 4, digest: sha(entries[3]?.text ?? '') } };
  deepStrictEqual(new ChainReader(genesis, schemas).read(entries), last);
  const reader = new ChainReader(genesis, schemas);
  ok(reader.read(entries.slice(0, 3)).match);
  deepStrictEqual(reader.read(entries.slice(3)), last);
  deepStrictEqual(new ChainReader(genesis, schemas).read([]), { match: true, head: emptyBook(genesis) });
});

test('a damaged book is reported at the first entry that fails, with its fault', () => {
  const [a, b, c, d] = book() as [StoredEntry, StoredEntry, StoredEntry, StoredEntry];
  const report = (entries: StoredEntry[], from = genesis): unknown => new ChainReader(from, schemas).read(entries);
  const fault = (seq: number, name: string): unknown => ({ match: false, seq, fault: name });
  deepStrictEqual(report([a, c, d]), fault(2, 'gap'));
  deepStrictEqual(report([a, changed(b, { written: '2026-12-04T09:00:00Z' }), c, d]), fault(3, 'prev'));
  deepStrictEqual(report([a, b, c, d], canonicalJson({ campaign: 'another' })), fault(1, 'prev'));
  deepStrictEqual(report([a, changed(b, { batch: 1 }), c, d]), fault(2, 'request')); // joined to the batch before, its token gives it away
  deepStrictEqual(report([a, b, changed(c, { batch: 1 }), d]), fault(3, 'batch'));
  deepStrictEqual(report([a, b, changed(c, { request: TOKEN }), d]), fault(3, 'request'));
  deepStrictEqual(report([a, changed(b, { kind: 'rumour' }), c, d]), fault(2, 'schema'));
  deepStrictEqual(report([a, { seq: 2, text: ` ${b.text}` }, c, d]), fault(2, 'text'));
  deepStrictEqual(report([a, { seq: 2, text: b.text.slice(1) }, c, d]), fault(2, 'text'));
});

test('a reader that has found a mismatch keeps reporting it', () => {
  const [a, b, c] = book() as [StoredEntry, StoredEntry, StoredEntry];
  const reader = new ChainReader(genesis, schemas);
  const first = reader.read([a, c]);
  deepStrictEqual(reader.read([b, c]), first);
});

test('nothing is read past the first mismatch, and no report can change the reader', () => {
  const [a, b, c] = book() as [StoredEntry, StoredEntry, StoredEntry];
  function* damaged(): Generator<StoredEntry> {
    yield c;
    throw new Error('read past the mismatch');
  }
  const reader = new ChainReader(genesis, schemas);
  const first = reader.read(damaged());
  deepStrictEqual(first, { match: false, seq: 1, fault: 'gap' });
  const untouched = { [Symbol.iterator]: (): Iterator<StoredEntry> => { throw new Error('touched'); } };
  strictEqual(reader.read(untouched), first);

  const sound = new ChainReader(genesis, schemas);
  const report = sound.read([a]);
  ok(report.match && Object.isFrozen(report) && Object.isFrozen(report.head) && Object.isFrozen(first));
  ok(sound.read([b]).match);
});
