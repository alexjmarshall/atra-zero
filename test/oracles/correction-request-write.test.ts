// M1.AMCo: success envelope vectors and audit controls; actual B13 binds to
// CorrectionWriteUnderTest when M1.13b implements it. No engine writer is used here.
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { checkCorrectionWrite, correctionWriteCases, keyOf, saltOf, type CorrectionWriteCase, type CorrectionWriteObservation } from './blind-correction-vectors.ts';
import { canReadEntry, extractNarrowings, type BookEntry } from '../../src/core/audience.ts';

const seed = Uint8Array.from({ length: 32 }, (_, i) => i);
const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);

// Materialize the expected observation only to exercise the oracle's teeth;
// it does not stand in for the actual writer or independently prove B13.
function control(c: CorrectionWriteCase): CorrectionWriteObservation {
  const key = keyOf(c.generation, c.request.token);
  const entry = { seq: c.first, batch: c.first, kind: 'correction', writer: 'steward',
    request: c.request.token, class: c.expectedClass, audience: c.expectedAudience,
    fiction: c.request.correction['speaks_of'], scene: c.scene,
    ...(c.expectedClass === 'blind' ? { key, payload: { ...c.request.correction, salt: saltOf(seed, key) } } : { payload: c.request.correction }),
  };
  return { entries: [entry], entryCommit: 5, records: ['admission', 'receipt'].map(kind => ({
    kind, token: c.request.token, generation: c.generation, position: { commit: 5 },
  })), prefixBefore: [1, 2], prefixAfter: [1, 2] };
}
for (const c of correctionWriteCases) test('B13 correction entry: ' + c.name, () => {
  const o = control(c);
  checkCorrectionWrite(c, seed, o);
  const e = o.entries[0]!;
  strictEqual(schemas.validate('urn:atra:zero:crash:request:correction', c.request.correction).valid, true);
  strictEqual(schemas.validate('urn:atra:zero:book:entry', { ...e, written: '2026-12-05T06:00:00Z', prev: '0'.repeat(64) }).valid, true);
  const mutations = [
    { ...e, writer: 'engine' }, { ...e, kind: 'world' }, { ...e, request: 'wrong' },
    { ...e, seq: e.seq + 1 }, { ...e, batch: e.batch + 1 }, { ...e, fiction: { day: '1495-10-17' } },
    { ...e, scene: c.scene === null ? 10 : null }, { ...e, cites: c.request.correction['concerns'] },
    { ...e, class: e.class === 'patent' ? 'sealed' : 'patent' },
    { ...e, audience: { present: [{ who: 'intruder', marks: ['drunk'] }] } },
    { ...e, key: 'wrong' }, { ...e, payload: { ...e.payload, salt: '0'.repeat(32) } },
    { ...e, payload: { ...e.payload, text: 'Other words' } },
  ];
  for (const entry of mutations) throws(() => checkCorrectionWrite(c, seed, { ...o, entries: [entry] }), { name: 'AssertionError' });
  throws(() => checkCorrectionWrite(c, seed, { ...o, entries: [e, e] }), { name: 'AssertionError' });
  throws(() => checkCorrectionWrite(c, seed, { ...o, entryCommit: 6 }), { name: 'AssertionError' });
  throws(() => checkCorrectionWrite(c, seed, { ...o, prefixAfter: [1, 3] }), { name: 'AssertionError' });
});

// Part 1 §§7, 10, 24; unlike the older reader vectors, these B13 corrections
// have no envelope cites. A nested correction must still consult its sources
// at first read. The real M1 reader, not a reference, is exercised here.
test('B13 payload concerns alone protect direct and nested corrections at first release', () => {
  const day = { day: '1495-09-16' };
  const audience = { present: [{ who: 'lienhart' }, { who: 'barbara' }] };
  const base = { class: 'patent', audience, fiction: day, scene: null, written: '2026-12-05T06:00:00Z', prev: '0'.repeat(64) } as const;
  const shown: BookEntry = { ...base, seq: 1, batch: 1, kind: 'shown', writer: 'narrator', payload: { text: 'A sack.' } };
  const clarify = (seq: number, concerns: number[]): BookEntry => ({ ...base, seq, batch: seq, kind: 'correction', writer: 'steward',
    request: 'steward-correction-' + seq, payload: { does: 'clarify', concerns, speaks_of: day, text: 'One sack.' } });
  const direct = clarify(2, [1]);
  const nested = clarify(3, [2]);
  const narrow: BookEntry = { ...clarify(4, [1]), payload: { does: 'narrow', concerns: [1], speaks_of: day, text: 'Only Lienhart.', narrows: { entry: 1, to: ['lienhart'] } } };
  const entries = new Map([shown, direct, nested, narrow].map(e => [e.seq, e]));
  const narrowings = extractNarrowings(entries.values());
  for (const e of entries.values()) strictEqual(schemas.validate('urn:atra:zero:book:entry', e).valid, true);
  for (const character of ['lienhart', 'barbara']) for (const asOf of [3, 4]) {
    const reader = { role: 'player', player: character, character } as const;
    for (const e of [direct, nested]) strictEqual(canReadEntry(e, reader, { asOf, narrowings, lookupEntry: entries, schemas }), character === 'lienhart' || asOf === 3);
  }
  const missing = new Map(entries); missing.delete(1);
  ok(!canReadEntry(nested, { role: 'player', player: 'lienhart', character: 'lienhart' }, { asOf: 3, narrowings, lookupEntry: missing, schemas }));
  deepStrictEqual(nested.audience, audience);
});
