// M1.ACNo: the release vectors bound to the adopted schemas (atra-rpg b52209c), and
// the erratum's schema controls (Part 5 §12, Part 8 §10). The synthetic oracle's
// events and release records must be ones the specification's schemas accept, so a
// fold that reads real records can take these vectors as they are.
import { deepStrictEqual, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { candidates, checkReleases, type BookEvent, type Passage } from './correction-notice.ts';
import { book, erratum, event, id, lawful, release, unlawful } from './correction-notice-vectors.ts';

const bundle = JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle;
const schemas = new SchemaSet(bundle);
const valid = (sid: string, instance: unknown): boolean => schemas.validate(sid, instance).valid;

test('the vectors are pinned to the adopted amendment', () => {
  // b52209c adopted the release amendment; 9c1459f (M1.AMP) only adds the request
  // payloads of a message, an aside and a session, and de4deff (M1.AMC, M1.AMQ) only the
  // correction request's; 320cc32 (M1.AMR) changes prose only. At 1582726 (M1.AMS),
  // independent extraction of all 12 source documents finds changes only to crash:record:notice,
  // crash:record:release and two new steward target schemas. At a0745d9 (M1.AMW, M1.AMX) only
  // crash:outbox-item changes and three crash:reply schemas are added. M1.AMZ (22559e4)
  // closes only book:fiction-time's span end; every directly exercised schema here is unchanged.
  // M1.AMV changes only crash:notice; the release and event schemas remain unchanged.
  // M1.AN12 documents the copy record's two references within crash:record:store.
  strictEqual(bundle.source.commit, 'be723ba6a41d1ba384fd677bfc1652a210d27024');
});

test('each lawful vector folds to its handwritten projection', () => {
  for (const v of lawful) deepStrictEqual(checkReleases(v.book, v.player, 1, v.records), v.projection, v.name);
});

test('each unlawful vector is refused for its own reason', () => {
  for (const v of unlawful) throws(() => checkReleases(v.book, v.player, 1, v.records), v.refused, v.name);
});

test('every release record and event in the vectors is one the adopted schemas accept', () => {
  for (const v of [...lawful, ...unlawful]) {
    for (const r of v.records) strictEqual(valid('urn:atra:zero:crash:record:released', r), true, v.name);
  }
  for (const v of lawful) {
    for (const e of v.projection) strictEqual(valid('urn:atra:zero:crash:event', e), true, v.name);
    const page = { generation: 1, watermark: 6, events: v.projection.map(e => ({ event: e })) };
    strictEqual(valid('urn:atra:zero:knowledge:book', page), true, v.name);
    strictEqual(valid('urn:atra:zero:crash:page', { stream: 'book', ...page, events: v.projection }), true, v.name);
  }
});

test('an erratum carries its identity and the entry, nothing else (schema controls)', () => {
  const item = { event: erratum };
  const page = (...events: unknown[]) => ({ generation: 1, watermark: 6, events });
  strictEqual(valid('urn:atra:zero:crash:event', erratum), true);
  strictEqual(valid('urn:atra:zero:knowledge:book', page(item)), true);
  const refusedEvents: [string, unknown][] = [
    ['on the asides stream', { ...erratum, stream: 'asides' }],
    ['on the steward stream', { ...erratum, stream: 'steward' }],
    ['naming a field', { ...erratum, field: 'text' }],
    ['naming the correction', { ...erratum, correction: 4 }],
    ['carrying text', { ...erratum, text: 'shown in error' }],
    ['naming no entry', { generation: 1, stream: 'book', at: 4, n: 1, kind: 'erratum' }],
    ['naming entry 0', { ...erratum, entry: 0 }],
  ];
  for (const [name, e] of refusedEvents) {
    strictEqual(valid('urn:atra:zero:crash:event', e), false, name);
    strictEqual(valid('urn:atra:zero:knowledge:book', page({ event: e })), false, name);
  }
  const refusedItems: [string, unknown][] = [
    ['an erratum carrying an opening', { event: erratum, opening: { entry: 1 } }],
    ['an erratum item carrying the audience', { event: erratum, audience: ['alex'] }],
    ['an erratum item carrying a reason', { event: erratum, reason: 'narrowed' }],
  ];
  for (const [name, i] of refusedItems) strictEqual(valid('urn:atra:zero:knowledge:book', page(i)), false, name);
  // An opening still needs what opens; the erratum's rule doesn't loosen it.
  strictEqual(valid('urn:atra:zero:knowledge:book', page({ event: event(2, 0, 'opening', 1) })), false);
});

test('a release record withholding an erratum is an ordinary record: no new ledger kind', () => {
  const r = release(9, 6, 'start', id(6), [id(1), id(2), id(3), id(4), id(4, 1)]);
  strictEqual(valid('urn:atra:zero:crash:record:released', r), true);
  strictEqual(valid('urn:atra:zero:crash:record:released', { ...r, kind: 'erratum' }), false);
  strictEqual(valid('urn:atra:zero:crash:record:released', { ...r, withheld: [id(4, 1), id(4, 1)] }), false);
});

test('a fault that moves commits keeps every candidate identity; only the release decisions move', () => {
  // The faulted run: the steward's corrections resent and committed later, with
  // ledger commits between. The book's batches are the same, so the identities are.
  const faulted: readonly Passage[] = book.map(p => ({ ...p, commit: p.commit * 2 + 1 }));
  const ids = (b: readonly Passage[]): readonly BookEvent[] => candidates(b, 'cy', 1);
  deepStrictEqual(ids(faulted), ids(book));
  // Clean: the reader's first release (commit 9) comes after the narrowing (commit 6),
  // so nothing narrowed reaches him. Faulted: the narrowing slips to commit 13, after a
  // release at commit 10, so the corrections are his and the erratum follows them.
  deepStrictEqual(checkReleases(book, 'cy', 1, [release(9, 6, 'start', id(6), [id(1), id(2), id(3), id(4), id(4, 1)])]),
    [event(6)]);
  const early = release(10, 3, 'start', id(3));
  deepStrictEqual(checkReleases(faulted, 'cy', 1, [early, release(18, 6, id(3), id(6), [id(4)])]),
    [event(1), event(2), event(3), erratum, event(6)]);
  // Deciding the erratum from the clean run's order instead of the faulted run's own is refused (X20).
  throws(() => checkReleases(faulted, 'cy', 1, [early, release(18, 6, id(3), id(6), [id(4), id(4, 1)])]),
    /incorrect withheld set/);
});
