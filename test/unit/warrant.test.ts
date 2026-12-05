import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import type { BookEntry } from '../../src/core/audience.ts';
import { warrantRefusal, warrantRow, type WarrantBook } from '../../src/core/warrant.ts';

const PREV = '0'.repeat(64);
const WRITTEN = '2026-12-05T08:00:00.000Z';
const players: Record<string, string> = { alex: 'lienhart', bea: 'dorle' };

function book(entries: readonly BookEntry[]): WarrantBook {
  const bySeq = new Map(entries.map((e) => [e.seq, e]));
  return {
    entry: (seq) => bySeq.get(seq),
    characterOf: (p) => (Object.hasOwn(players, p) ? players[p] : undefined),
    playerOf: (c) => Object.keys(players).find((p) => players[p] === c),
  };
}

function entry(seq: number, fields: Pick<BookEntry, 'kind' | 'writer' | 'class' | 'audience' | 'payload'>): BookEntry {
  return { seq, prev: PREV, batch: seq, fiction: { day: '1495-09-16' }, written: WRITTEN, ...fields } as BookEntry;
}

const said = (seq: number, player: string) => entry(seq, {
  kind: 'said', writer: 'relay', class: { close: player }, audience: { present: [{ who: players[player]! }] },
  payload: { player, character: players[player]!, text: 'I give my word.' },
});
const chosen = (seq: number, person: string, part = 'drawn') => entry(seq, {
  kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true },
  payload: { verb: 'choose', part, fields: { person, act: 'he strikes', by: 'his row' } } as never,
});
const dated = (seq: number, who: string) => entry(seq, {
  kind: 'prepared', writer: 'preparer', class: 'sealed', audience: { none: true },
  payload: { what: 'dated-entry', record: { kind: 'act', when: { day: '1495-09-20' }, who, prose: 'x', options: [] } } as never,
});
const due = (seq: number, datedSeq: number) => entry(seq, {
  kind: 'world', writer: 'engine', class: 'sealed', audience: { none: true },
  payload: { what: 'due', fields: { entry: datedSeq, ran: 'drawn by code', branch: 'default', drawn: { option: 0, act: 'x' }, wrote: [] } },
});
const engineReturn = (seq: number) => entry(seq, {
  kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true },
  payload: { verb: 'roll', part: 'outcome', fields: {} } as never,
});
const refused = (seq: number) => entry(seq, {
  kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true },
  payload: { verb: 'enter', part: 'refused', fields: {}, refused: { why: 'no-warrant', stands_if: 'x' } } as never,
});
const shown = (seq: number) => entry(seq, {
  kind: 'shown', writer: 'narrator', class: 'patent', audience: { present: [{ who: 'veit' }] }, payload: { text: 'Veit strikes.' },
});

const B = book([said(1, 'alex'), said(2, 'bea'), chosen(3, 'veit'), chosen(4, 'gerbott'), dated(5, 'veit'), due(6, 5),
  engineReturn(7), refused(8), shown(9), chosen(10, 'veit', 'options'), dated(11, 'gerbott'), due(12, 11)]);

test('the row follows the person: a player character, anyone else, or the engine itself', () => {
  strictEqual(warrantRow({ on: 'lienhart' }, B), 'player');
  strictEqual(warrantRow({ on: 'veit' }, B), 'other');
  strictEqual(warrantRow({ on: 'lienhart', byEngine: true }, B), 'engine');
});

test('an act on a player character stands only on his player\'s earlier said entry', () => {
  strictEqual(warrantRefusal({ on: 'lienhart' }, 20, [1], B), undefined);
  // Another player's message, a choice, the engine's return, a post: none is his warrant.
  for (const n of [2, 3, 6, 7, 9]) {
    const r = warrantRefusal({ on: 'lienhart' }, 20, [n], B);
    ok(r !== undefined, `cites ${n}`);
    strictEqual(r.why, 'no-warrant');
    ok(r.stands_if.startsWith('cite his message'));
  }
  // Not earlier, or not in the book.
  ok(warrantRefusal({ on: 'lienhart' }, 1, [1], B) !== undefined);
  ok(warrantRefusal({ on: 'lienhart' }, 30, [25], B) !== undefined);
  // Nothing cited.
  deepStrictEqual(warrantRefusal({ on: 'lienhart' }, 20, [], B)?.reasons, ['nothing is cited']);
  // One good citation among others is enough.
  strictEqual(warrantRefusal({ on: 'lienhart' }, 20, [9, 1], B), undefined);
});

test('an act on anyone else stands on his choice, his due step, or the engine return that made it', () => {
  strictEqual(warrantRefusal({ on: 'veit' }, 20, [3], B), undefined);
  strictEqual(warrantRefusal({ on: 'veit' }, 20, [6], B), undefined);
  strictEqual(warrantRefusal({ on: 'veit' }, 20, [7], B), undefined);
  // Another's choice or due step; a choice's options, which choose nothing; a refusal; a post; a message.
  for (const n of [4, 12, 10, 8, 9, 1]) {
    const r = warrantRefusal({ on: 'veit' }, 20, [n], B);
    ok(r !== undefined, `cites ${n}`);
    ok(r.stands_if.startsWith('seal his choice first'));
  }
  // His own choice, later than the act.
  ok(warrantRefusal({ on: 'veit' }, 3, [3], B) !== undefined);
});

test('an act the engine lays itself stands on the return or world entry that wrote it', () => {
  strictEqual(warrantRefusal({ on: 'lienhart', byEngine: true }, 20, [7], B), undefined);
  strictEqual(warrantRefusal({ on: 'veit', byEngine: true }, 20, [6], B), undefined);
  for (const n of [1, 8, 9, 5]) ok(warrantRefusal({ on: 'veit', byEngine: true }, 20, [n], B) !== undefined, `cites ${n}`);
});
