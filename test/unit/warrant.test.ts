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
const engineReturn = (seq: number, verb = 'roll', part = 'outcome', fields: object = { roller: 'veit', result: 'success' }) => entry(seq, {
  kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true },
  payload: { verb, part, fields } as never,
});
const waiting = (seq: number, datedSeq: number) => entry(seq, {
  kind: 'world', writer: 'engine', class: 'sealed', audience: { none: true },
  payload: { what: 'due', fields: { entry: datedSeq, ran: "waits for the narrator's ruling", stop: seq - 1, wrote: [] } },
});
const refused = (seq: number) => entry(seq, {
  kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true },
  payload: { verb: 'enter', part: 'refused', fields: {}, refused: { why: 'no-warrant', stands_if: 'x' } } as never,
});
const shown = (seq: number) => entry(seq, {
  kind: 'shown', writer: 'narrator', class: 'patent', audience: { present: [{ who: 'veit' }] }, payload: { text: 'Veit strikes.' },
});

const B = book([said(1, 'alex'), said(2, 'bea'), chosen(3, 'veit'), chosen(4, 'gerbott'), dated(5, 'veit'), due(6, 5),
  engineReturn(7), refused(8), shown(9), chosen(10, 'veit', 'options'), dated(11, 'gerbott'), due(12, 11),
  // M1.9b round 0: an ask's weather (F1), another's and his own enter:drawn (F1), his due step
  // still waiting (F2), his prevented step with and without anything set going, another's.
  engineReturn(13, 'ask', 'weather', { says: 'rain' }),
  engineReturn(14, 'enter', 'drawn', { person: 'gerbott', act: 'he strikes', by: 'his row' }),
  engineReturn(15, 'enter', 'drawn', { person: 'veit', act: 'he strikes', by: 'his row' }),
  waiting(16, 5),
  engineReturn(17, 'choose', 'prevented', { person: 'veit', entry: 5, branch: 'settled', follows: ['a wrong laid'] }),
  engineReturn(18, 'choose', 'prevented', { person: 'veit', entry: 5, branch: 'settled' }),
  engineReturn(19, 'choose', 'prevented', { person: 'gerbott', entry: 11, branch: 'settled', follows: ['a wrong laid'] }),
  engineReturn(21, 'any', 'need', { asks: 'x' }), engineReturn(22, 'any', 'cue', { player: 'alex', of: 'a cue', says: 'x' }),
  waiting(23, 11),
  // M1.9b round 1: his prevented step with an empty follows (schema-valid, like an absent one).
  engineReturn(24, 'choose', 'prevented', { person: 'veit', entry: 5, branch: 'settled', follows: [] })]);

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
  strictEqual(warrantRefusal({ on: 'veit' }, 30, [3], B), undefined);
  strictEqual(warrantRefusal({ on: 'veit' }, 30, [6], B), undefined);
  // His own enter:drawn (the same fields as choose:drawn), and his prevented step that set something going.
  strictEqual(warrantRefusal({ on: 'veit' }, 30, [15], B), undefined);
  strictEqual(warrantRefusal({ on: 'veit' }, 30, [17], B), undefined);
  // The engine return the writing route names as having made the act.
  strictEqual(warrantRefusal({ on: 'veit', madeBy: 7 }, 30, [7], B), undefined);
  // Another's choice or due step; a choice's options, which choose nothing; a refusal; a post; a message;
  // another's enter:drawn; another's prevented step; a prevented step that set nothing going.
  for (const n of [4, 12, 10, 8, 9, 1, 14, 19, 18]) {
    const r = warrantRefusal({ on: 'veit' }, 30, [n], B);
    ok(r !== undefined, `cites ${n}`);
    ok(r.stands_if.startsWith('seal his choice first'));
  }
  // His own choice, later than the act.
  ok(warrantRefusal({ on: 'veit' }, 3, [3], B) !== undefined);
});

test('M1.9b-r0-F1: an engine return warrants an act on anyone else only as the return the route names as its maker', () => {
  // A roll's outcome, unnamed by the route, or named for another act.
  ok(warrantRefusal({ on: 'veit' }, 30, [7], B) !== undefined);
  ok(warrantRefusal({ on: 'veit', madeBy: 13 }, 30, [7], B) !== undefined);
  // An ask's weather, a need, a cue: none makes an act, even when a route names it.
  for (const n of [13, 21, 22]) {
    const r = warrantRefusal({ on: 'veit', madeBy: n }, 30, [n], B);
    ok(r !== undefined, `cites ${n}`);
    ok(r.reasons[0]!.endsWith('which makes no act'), r.reasons[0]);
  }
  // Another person's enter:drawn, even named as the maker.
  ok(warrantRefusal({ on: 'veit', madeBy: 14 }, 30, [14], B) !== undefined);
  // A choice's options and a refusal, even named.
  ok(warrantRefusal({ on: 'veit', madeBy: 10 }, 30, [10], B) !== undefined);
  ok(warrantRefusal({ on: 'veit', madeBy: 8 }, 30, [8], B) !== undefined);
});

test('M1.9b-r0-F2: a due step waiting for the narrator\'s ruling has brought no act', () => {
  // His completed due step stands; his waiting one does not; another's completed or waiting one does not.
  strictEqual(warrantRefusal({ on: 'veit' }, 30, [6], B), undefined);
  const r = warrantRefusal({ on: 'veit' }, 30, [16], B);
  ok(r !== undefined);
  deepStrictEqual(r.reasons, ["16 is a due step still waiting for the narrator's ruling"]);
  ok(warrantRefusal({ on: 'veit' }, 30, [12], B) !== undefined);
  ok(warrantRefusal({ on: 'veit' }, 30, [23], B) !== undefined);
  // Nor does it as the world entry that wrote an act the engine lays itself.
  deepStrictEqual(warrantRefusal({ on: 'veit', byEngine: true, madeBy: 16 }, 30, [16], B)?.reasons,
    ["16 is a due step still waiting for the narrator's ruling, which has written nothing"]);
});

test('an act the engine lays itself stands on the return or world entry that wrote it', () => {
  strictEqual(warrantRefusal({ on: 'lienhart', byEngine: true, madeBy: 7 }, 30, [7], B), undefined);
  strictEqual(warrantRefusal({ on: 'veit', byEngine: true, madeBy: 6 }, 30, [6], B), undefined);
  // Not the entry the route names as having written it, or no entry named (M1.9b-r0-F1).
  ok(warrantRefusal({ on: 'veit', byEngine: true }, 30, [7], B) !== undefined);
  ok(warrantRefusal({ on: 'veit', byEngine: true, madeBy: 6 }, 30, [7], B) !== undefined);
  // A message, a refusal, a post, a prepared entry; an ask's weather or a need, even named.
  for (const n of [1, 8, 9, 5]) ok(warrantRefusal({ on: 'veit', byEngine: true, madeBy: n }, 30, [n], B) !== undefined, `cites ${n}`);
  for (const n of [13, 21]) ok(warrantRefusal({ on: 'veit', byEngine: true, madeBy: n }, 30, [n], B) !== undefined, `cites ${n}`);
});

test('M1.9b-r1-F1: a prevented due step with nothing set going writes no act the engine lays itself', () => {
  // Absent or empty follows: refused, even named by the route as the act's maker.
  for (const n of [18, 24]) {
    const r = warrantRefusal({ on: 'veit', byEngine: true, madeBy: n }, 30, [n], B);
    ok(r !== undefined, `cites ${n}`);
    deepStrictEqual(r.reasons, [`${n} is a due step prevented with nothing set going, which makes no act`]);
  }
  // The other row refuses the empty array as it does the absent one.
  ok(warrantRefusal({ on: 'veit' }, 30, [24], B) !== undefined);
  // A genuine effect set going stands as the named maker, on the prevented step's own person or
  // on whomever else the engine lays it.
  strictEqual(warrantRefusal({ on: 'veit', byEngine: true, madeBy: 17 }, 30, [17], B), undefined);
  strictEqual(warrantRefusal({ on: 'veit', byEngine: true, madeBy: 19 }, 30, [19], B), undefined);
  strictEqual(warrantRefusal({ on: 'lienhart', byEngine: true, madeBy: 19 }, 30, [19], B), undefined);
  // Still only as the named maker, and only when earlier than the act.
  ok(warrantRefusal({ on: 'veit', byEngine: true, madeBy: 7 }, 30, [17], B) !== undefined);
  ok(warrantRefusal({ on: 'veit', byEngine: true, madeBy: 17 }, 17, [17], B) !== undefined);
});

// M1.F1.3 (S5): a player's word binds the character he spoke as, by the writer's own registration.
test("a said entry warrants an act on the character it was said as, not on another of its player's", () => {
  const registry: Record<string, string> = { lienhart: 'alex', greta: 'alex' };
  const spoken = said(1, 'alex');
  const b: WarrantBook = { entry: (seq) => (seq === 1 ? spoken : undefined), characterOf: () => 'lienhart', playerOf: (c) => registry[c] };
  strictEqual(warrantRefusal({ on: 'lienhart' }, 2, [1], b), undefined);
  ok(warrantRefusal({ on: 'greta' }, 2, [1], b) !== undefined);
  const asGreta: BookEntry = { ...spoken, audience: { present: [{ who: 'greta' }] }, payload: { ...spoken.payload, character: 'greta' } };
  strictEqual(warrantRefusal({ on: 'greta' }, 2, [1], { ...b, entry: () => asGreta }), undefined);
});
