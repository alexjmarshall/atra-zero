// M1.ACNo: independent current-readability regression against the M1 reader.
// The correction's written audience is not retroactively recomputed.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canReadEntry, deliverEntry, extractNarrowings, type BookEntry } from '../../src/core/audience.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(
  new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const day = { day: '1495-10-17' };
const audience = { present: [{ who: 'dorle' }, { who: 'lienhart' }] };
const base = { class: 'patent', audience, fiction: day,
  written: '2026-12-05T06:00:00Z', prev: '0'.repeat(64) } as const;
const shown: BookEntry = { ...base, seq: 1, batch: 1, kind: 'shown', writer: 'narrator',
  payload: { text: 'A sack stands by the door.' } };
const clarify = (seq: number, cited: readonly number[]): BookEntry => ({ ...base,
  seq, batch: seq, kind: 'correction', writer: 'steward', request: 'steward-correction-' + seq, cites: cited,
  payload: { does: 'clarify', concerns: [...cited], speaks_of: day, text: 'A correction.' } });
const direct = clarify(2, [1]);
const nested = clarify(3, [2]);
const narrow: BookEntry = { ...clarify(4, [1]), payload: {
  does: 'narrow', concerns: [1], speaks_of: day, text: 'A narrowing.',
  narrows: { entry: 1, to: ['lienhart'] },
}};
const entries = new Map([shown, direct, nested, narrow].map(e => [e.seq, e]));
const narrowings = extractNarrowings(entries.values());

test('current readability of every direct and recursive citation, not its old release', () => {
  for (const entry of entries.values()) {
    strictEqual(schemas.validate('urn:atra:zero:book:entry', entry).valid, true, 'entry ' + entry.seq);
  }
  for (const [player, character] of [['cy', 'dorle'], ['alex', 'lienhart']] as const) {
    const reader = { role: 'player', player, character } as const;
    for (const asOf of [3, 4]) {
      const options = { asOf, narrowings, lookupEntry: entries, schemas };
      for (const entry of [shown, direct, nested]) {
        const expected = asOf === 3 || player === 'alex';
        strictEqual(canReadEntry(entry, reader, options), expected, player + ':' + asOf + ':' + entry.seq);
        const delivered = deliverEntry(entry, reader, options);
        strictEqual(delivered !== undefined, expected);
        if (delivered && entry.kind === 'correction') deepStrictEqual(delivered.audience, audience);
      }
    }
  }
  // The adopted correction's written audience is not changed by later narrowing.
  deepStrictEqual(direct.audience, audience);
  deepStrictEqual(nested.audience, audience);
  const dorle = { role: 'player', player: 'cy', character: 'dorle' } as const;
  const broken = new Map(entries);
  broken.delete(1);
  ok(!canReadEntry(nested, dorle, { asOf: 3, lookupEntry: broken, narrowings }));
  // The narrowing correction cites the entry it narrows: the player it excludes can't
  // read that entry once it is committed, so he can't read the narrowing either.
  const lienhart = { role: 'player', player: 'alex', character: 'lienhart' } as const;
  const atNarrowing = { asOf: 4, narrowings, lookupEntry: entries, schemas };
  strictEqual(canReadEntry(narrow, dorle, atNarrowing), false);
  strictEqual(deliverEntry(narrow, dorle, atNarrowing), undefined);
  strictEqual(canReadEntry(narrow, lienhart, atNarrowing), true);
});
