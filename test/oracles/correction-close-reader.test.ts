// M1.ACNo round 1, F1: the close-class counterpart of correction-first-release.test.ts,
// on the same lawful envelopes as `closeBook` in correction-notice-vectors.ts. Part 1
// §§7, 10 and 24: each citation is read by its class AND its written audience less
// every narrowing before the reading, so narrowing a whisper to no one withholds it and
// every correction citing it, directly or nested, from its own player.
//
// The current reader (src/core/audience.ts, player/steward branch) admits a close entry
// by its class alone, so the narrowed rows fail today. This is an expectation for the
// engine, not a source edit on an oracle branch: it runs as a node:test `todo`, which
// reports but does not fail, until M1.13 fixes the reader and drops the todo marker.
import { strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canReadEntry, extractNarrowings, type BookEntry } from '../../src/core/audience.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(
  new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const day = { day: '1495-10-17' };
const audience = { present: [{ who: 'dorle' }] };
const base = { class: { close: 'cy' }, audience, fiction: day,
  written: '2026-12-05T06:00:00Z', prev: '0'.repeat(64) } as const;
const whisper: BookEntry = { ...base, seq: 1, batch: 1, kind: 'whispered', writer: 'narrator',
  payload: { player: 'cy', voice: 'sense', text: 'Someone is behind the door.' } };
const clarify = (seq: number, cited: readonly number[]): BookEntry => ({ ...base,
  seq, batch: seq, kind: 'correction', writer: 'steward', request: 'steward-correction-' + seq, cites: cited,
  payload: { does: 'clarify', concerns: [...cited], speaks_of: day, text: 'A correction.' } });
const direct = clarify(2, [1]);
const nested = clarify(3, [2]);
const narrow: BookEntry = { ...clarify(4, [1]), payload: {
  does: 'narrow', concerns: [1], speaks_of: day, text: 'A narrowing.', narrows: { entry: 1, to: [] },
}};
const entries = new Map([whisper, direct, nested, narrow].map(e => [e.seq, e]));

/** reader → cut → readability of whisper 1, direct 2, nested 3 (Sol's round 0 table). */
export const closeReaderExpected = {
  cy: { 3: [true, true, true], 4: [false, false, false] },
  alex: { 3: [false, false, false], 4: [false, false, false] },
} as const;

test('the close envelopes are lawful entries', () => {
  for (const entry of entries.values()) {
    strictEqual(schemas.validate('urn:atra:zero:book:entry', entry).valid, true, 'entry ' + entry.seq);
  }
});

test('a whisper narrowed to no one, and its direct and nested corrections, are withheld from its player',
  { todo: 'M1.13: the reader ignores a close entry\'s effective audience (audience.ts player/steward branch)' }, () => {
  const narrowings = extractNarrowings(entries.values());
  const characters = { cy: 'dorle', alex: 'lienhart' } as const;
  for (const player of ['cy', 'alex'] as const) {
    const reader = { role: 'player', player, character: characters[player] } as const;
    for (const asOf of [3, 4] as const) {
      const options = { asOf, narrowings, lookupEntry: entries, schemas };
      [whisper, direct, nested].forEach((entry, i) => strictEqual(canReadEntry(entry, reader, options),
        closeReaderExpected[player][asOf][i], player + ':' + asOf + ':' + entry.seq));
    }
  }
});
