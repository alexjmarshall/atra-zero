// M1.13c: the readers of corrections, bound to M1.ACNo's independent release vectors
// (Part 1, sections 7, 10 and 24; Part 8, section 10 and R7; the designer's ruling of
// 5 December 2026, recorded in ops reviews/M1.24oa-designer-ruling.md).
//
// What M1 builds of a correction's readers is the reader itself (src/core/audience.ts):
// an entry is readable to a player by its class and its written audience less every
// narrowing committed before the reading, and a correction only if every entry it
// cites is, and so on down. Streams, release records and the erratum's delivery are
// M2's (PLAN.md, M2: "streams and releases"). So each vector's books are built here as
// lawful engine entries, and the engine's reader is asked, for every entry candidate a
// vector's *released* record puts in its interval, whether that player may read it as
// of the record's commit. It must say yes exactly where the record releases the
// candidate and no exactly where the record withholds it. An erratum candidate is
// decided by release history, not readability (Part 8, section 10), and is M2's.
// The vectors are M1.ACNo's own, never computed from the engine.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canReadEntry, extractNarrowings, type BookEntry, type Reader } from '../../src/core/audience.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import type { EventId, Passage, Release } from '../oracles/correction-notice.ts';
import { book, closeBook, lawful, unlawful } from '../oracles/correction-notice-vectors.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const day = { day: '1495-10-17' };
/** The vectors name players; their characters stand in the entries' audiences. */
const CHARACTER: Readonly<Record<string, string>> = { cy: 'dorle', alex: 'lienhart' };
const readerOf = (player: string): Reader => ({ role: 'player', player, character: CHARACTER[player]! });

/** A vector's passage as the lawful entry the writer would hold: a shown entry, a whisper, or a correction. */
function entryOf(p: Passage): BookEntry {
  const audience = { present: p.readers.map((r) => ({ who: CHARACTER[r]! })) };
  const close = p.class === 'close';
  if (p.sealed || p.opens) throw new RangeError('no sealed entries or openings in these books');
  const common = {
    seq: p.seq, batch: p.seq, fiction: day, written: '2026-12-07T02:00:00Z', prev: '0'.repeat(64), audience,
    class: close ? { close: p.readers[0]! } : 'patent',
  } as const;
  if (p.cites === undefined) {
    return close
      ? { ...common, kind: 'whispered', writer: 'narrator', payload: { player: p.readers[0]!, voice: 'sense', text: 'Someone is behind the door.' } }
      : { ...common, kind: 'shown', writer: 'narrator', payload: { text: 'A sack stands by the door.' } };
  }
  const payload = { does: p.narrows === undefined ? 'clarify' : 'narrow', concerns: [...p.cites], speaks_of: day, text: 'A correction.' };
  return {
    ...common, kind: 'correction', writer: 'steward', request: `steward-correction-${p.seq}`, cites: [...p.cites],
    payload: p.narrows === undefined ? payload : { ...payload, narrows: { entry: p.narrows.entry, to: p.narrows.to.map((r) => CHARACTER[r]!) } },
  };
}

const after = (e: EventId, from: EventId | 'start'): boolean => from === 'start' || e.at > from.at || (e.at === from.at && e.n > from.n);
const upTo = (e: EventId, through: EventId): boolean => e.at < through.at || (e.at === through.at && e.n <= through.n);

/**
 * For a released record: each entry candidate in its interval, with the reader's verdict and the record's.
 * A player's candidates are the entries whose written audience holds him, numbered before any narrowing
 * (Part 8, section 2, R7); an entry never written to him is no candidate of his, withheld or released.
 */
function verdicts(passages: readonly Passage[], player: string, r: Release) {
  const entries = new Map(passages.map((p) => [p.seq, entryOf(p)]));
  // The book as it stood at the release: every entry committed before its commit.
  const asOf = Math.max(0, ...passages.filter((p) => p.commit < r.position.commit).map((p) => p.seq));
  const narrowings = extractNarrowings(entries.values());
  return passages
    .map((p) => ({ p, id: { at: p.at, n: 0 } }))
    .filter(({ p, id }) => p.readers.includes(player) && after(id, r.from) && upTo(id, r.through) && p.commit < r.position.commit)
    .map(({ p, id }) => ({
      seq: p.seq,
      readable: canReadEntry(entries.get(p.seq)!, readerOf(player), { asOf, narrowings, lookupEntry: entries, schemas }),
      released: !r.withheld.some((w) => w.at === id.at && w.n === id.n),
    }));
}

test('the vectors\' books are lawful engine entries', () => {
  for (const passages of [book, closeBook]) {
    for (const p of passages) strictEqual(schemas.validate('urn:atra:zero:book:entry', entryOf(p)).valid, true, `entry ${p.seq}`);
  }
});

for (const v of lawful) {
  test(`the reader releases what the record releases and withholds what it withholds (M1.ACNo): ${v.name}`, () => {
    let judged = 0;
    for (const r of v.records) {
      for (const c of verdicts(v.book, v.player, r)) {
        strictEqual(c.readable, c.released, `${v.player}, entry ${c.seq}, release at commit ${r.position.commit}`);
        judged++;
      }
    }
    ok(judged > 0, 'every vector judges at least one entry candidate');
  });
}

// An unlawful vector whose fault is an entry candidate's (not an erratum's, nor the frontier's):
// the engine's reader disagrees with the record on that candidate.
const entryFaults = unlawful.filter((v) => /correction released after|corrections withheld for want/.test(v.name));

test('the reader refuses each record that releases or withholds an entry candidate wrongly (M1.ACNo)', () => {
  deepStrictEqual(entryFaults.length, 5);
  for (const v of entryFaults) {
    const disagreements = v.records.flatMap((r) => verdicts(v.book, v.player, r).filter((c) => c.readable !== c.released));
    ok(disagreements.length > 0, v.name);
  }
});

test('a narrowed whisper is withheld from its own player with its corrections, though released to her before (the ruling)', () => {
  // closeBook: whisper 1 to cy (Dorle); 2 cites 1; 3 cites 2; 4 narrows 1 to no one; 5 to both.
  const entries = new Map(closeBook.map((p) => [p.seq, entryOf(p)]));
  const narrowings = extractNarrowings(entries.values());
  const read = (player: string, seq: number, asOf: number) =>
    canReadEntry(entries.get(seq)!, readerOf(player), { asOf, narrowings, lookupEntry: entries, schemas });
  deepStrictEqual([1, 2, 3].map((s) => read('cy', s, 3)), [true, true, true]);
  deepStrictEqual([1, 2, 3].map((s) => read('cy', s, 5)), [false, false, false]);
  // The unexposed reader never could, and the patent entry after stays readable to both.
  deepStrictEqual([1, 2, 3].map((s) => read('alex', s, 3)), [false, false, false]);
  deepStrictEqual(['cy', 'alex'].map((p) => read(p, 5, 5)), [true, true]);
});
