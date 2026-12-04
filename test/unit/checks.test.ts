import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { BookEntry } from '../../src/core/audience.ts';
import { batchProblems, checkBatch, ChecksRefused, WORLD_SCHEMAS, type CheckBook, type CheckContext } from '../../src/core/checks.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

const schemas = new SchemaSet(JSON.parse(
  readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8'),
) as SchemaBundle);

const PREV = '0'.repeat(64);
const WRITTEN = '2026-12-04T08:00:00.125Z';

function book(entries: readonly BookEntry[] = [], characters: Record<string, string> = { alex: 'lienhart', bea: 'dorle' }): CheckBook {
  const bySeq = new Map(entries.map((e) => [e.seq, e]));
  return {
    entry: (seq) => bySeq.get(seq),
    characterOf: (player) => (Object.hasOwn(characters, player) ? characters[player] : undefined),
  };
}

function ctx(b: CheckBook = book()): CheckContext {
  return { book: b, schemas };
}

function entry(seq: number, fields: Partial<BookEntry> & Pick<BookEntry, 'kind' | 'writer' | 'class' | 'audience' | 'payload'>): BookEntry {
  return { seq, prev: PREV, batch: seq, fiction: { day: '1495-09-16' }, written: WRITTEN, ...fields } as BookEntry;
}

const checksOf = (entries: readonly BookEntry[], c: CheckContext = ctx()) => batchProblems(entries, c).map((p) => p.check);

// M1.9o's paired fixtures: the original stands and the one-field fault is refused.
interface Fixture {
  readonly name: string;
  readonly entry: BookEntry;
  readonly fault: { readonly path: readonly (string | number)[]; readonly replacement: unknown };
}
const { cases } = JSON.parse(
  readFileSync(new URL('../vectors/book/writer-checks.json', import.meta.url), 'utf8'),
) as { readonly cases: readonly Fixture[] };

for (const { name, entry: original, fault } of cases) {
  test(`writer checks, M1.9o fixture: ${name}`, () => {
    deepStrictEqual(batchProblems([original], ctx()), []);
    const changed = structuredClone(original) as unknown as Record<string | number, unknown>;
    let at: Record<string | number, unknown> = changed;
    for (const part of fault.path.slice(0, -1)) at = at[part] as Record<string | number, unknown>;
    at[fault.path.at(-1)!] = fault.replacement;
    throws(() => checkBatch([changed as unknown as BookEntry], ctx()), ChecksRefused);
  });
}

const said = (seq: number, scene: number | null = 1, player = 'alex', character = 'lienhart') => entry(seq, {
  kind: 'said', writer: 'relay', class: { close: player }, audience: { present: [{ who: character }] }, scene,
  payload: { player, character, text: 'I set down the cup.' }, request: `relay-${player}-${String(seq).padStart(6, '0')}`,
});
const shown = (seq: number, scene: number | null = 1) => entry(seq, {
  kind: 'shown', writer: 'narrator', class: 'patent', audience: { present: [{ who: 'lienhart' }] }, scene, payload: { text: 'The cup is warm.' },
});
const choose = (seq: number, scene: number | null = 1, answers?: number) => entry(seq, {
  kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, scene,
  payload: { verb: 'choose', part: 'sealed', fields: {} }, ...(answers === undefined ? {} : { answers }),
});

test('a choice sealed ahead stands until a player message arrives after the last post', () => {
  deepStrictEqual(checksOf([choose(3)], ctx(book([shown(2)]))), []);
  deepStrictEqual(checksOf([choose(4)], ctx(book([shown(2), said(3)]))), ['sealed-ahead']);
  // A post after the message closes it.
  deepStrictEqual(checksOf([choose(5)], ctx(book([said(2), said(3), shown(4)]))), []);
  // Another scene's message doesn't count.
  deepStrictEqual(checksOf([choose(5, 4)], ctx(book([said(2, 1), shown(3, 1), entry(4, { kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, scene: 4, payload: { verb: 'next', part: 'span', fields: {} } })]))), []);
});

test('a choice in answer names a message in its scene since the last post', () => {
  deepStrictEqual(checksOf([choose(4, 1, 3)], ctx(book([shown(2), said(3)]))), []);
  deepStrictEqual(checksOf([choose(5, 1, 3)], ctx(book([shown(2), said(3), shown(4)]))), ['in-answer']);
  deepStrictEqual(checksOf([choose(4, 1, 2)], ctx(book([said(1), shown(2), said(3)]))), ['in-answer']);
  deepStrictEqual(checksOf([choose(4, 1, 4)], ctx(book([shown(2), said(3)]))), ['in-answer']);
  deepStrictEqual(checksOf([choose(4, 1, 9)], ctx(book([shown(2), said(3)]))), ['in-answer']);
  deepStrictEqual(checksOf([choose(5, 4, 3)], ctx(book([shown(2), said(3)]))), ['in-answer']);
});

test('the class and the audience belong to the payload\'s player and his character', () => {
  deepStrictEqual(checksOf([said(1)]), []);
  deepStrictEqual(checksOf([said(1, 1, 'bea', 'dorle')]), []);
  deepStrictEqual(checksOf([said(1, 1, 'bea', 'lienhart')]), ['audience-character']);
  deepStrictEqual(checksOf([said(1, 1, 'carl', 'veit')]), ['audience-character']);
  const two = entry(1, { kind: 'whispered', writer: 'narrator', class: { close: 'alex' }, audience: { present: [{ who: 'lienhart' }, { who: 'dorle' }] }, payload: { player: 'alex', voice: 'sense', text: 'x' } });
  deepStrictEqual(checksOf([two]), ['audience-character']);
  const aside = entry(1, { kind: 'aside', writer: 'relay', class: { close: 'bea' }, audience: { none: true }, payload: { from: 'player', player: 'alex', text: 'x' } });
  deepStrictEqual(checksOf([aside]), ['class-player']);
});

const whisper = (seq: number, voice: string, voices?: number) => entry(seq, {
  kind: 'whispered', writer: 'narrator', class: { close: 'alex' }, audience: { present: [{ who: 'lienhart' }] },
  payload: { player: 'alex', voice, text: 'A memory stirs.', ...(voices === undefined ? {} : { voices }) },
});

test('a whisper of gift or imagination cites an earlier return, or for imagination his memory entry', () => {
  const ret = entry(2, { kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, payload: { verb: 'next', part: 'gift', fields: {} } });
  const memory = (close: string) => entry(3, { kind: 'world', writer: 'engine', class: { close }, audience: { present: [{ who: 'lienhart' }] }, payload: { what: 'memory', fields: {} } });
  deepStrictEqual(checksOf([whisper(5, 'gift', 2)], ctx(book([ret]))), []);
  deepStrictEqual(checksOf([whisper(5, 'imagination', 2)], ctx(book([ret]))), []);
  deepStrictEqual(checksOf([whisper(5, 'gift')], ctx(book([ret]))), ['whisper-voices']);
  deepStrictEqual(checksOf([whisper(5, 'gift', 7)], ctx(book([ret]))), ['whisper-voices']);
  deepStrictEqual(checksOf([whisper(5, 'gift', 4)], ctx(book([ret, said(4)]))), ['whisper-voices']);
  deepStrictEqual(checksOf([whisper(5, 'sense')], ctx(book([ret]))), []);
  // Memory: imagination only, and only his.
  ok(batchProblems([whisper(5, 'imagination', 3)], ctx(book([memory('alex')]))).every((p) => p.check !== 'whisper-voices'));
  deepStrictEqual(checksOf([whisper(5, 'imagination', 3)], ctx(book([memory('bea')]))).filter((c) => c === 'whisper-voices'), ['whisper-voices']);
  deepStrictEqual(checksOf([whisper(5, 'gift', 3)], ctx(book([memory('alex')]))).filter((c) => c === 'whisper-voices'), ['whisper-voices']);
});

const person = (history: readonly { day: string; line: string }[], extra: Record<string, unknown> = {}) => entry(1, {
  kind: 'prepared', writer: 'preparer', class: 'sealed', audience: { none: true },
  payload: { what: 'person', record: { handle: 'veit', names: ['Veit'], sex: 'man', estate: 'burgher', home: 'steltz', household: 'veits-house', history, ...extra } as never },
});

test('a history line is dated strictly before the fiction day of the entry that writes it (ruling #32)', () => {
  deepStrictEqual(checksOf([person([{ day: '1495-09-15', line: 'He came.' }])]), []);
  deepStrictEqual(checksOf([person([{ day: '1495-09-16', line: 'He came.' }])]), ['history-date']);
  deepStrictEqual(checksOf([person([{ day: '1495-09-17', line: 'He came.' }])]), ['history-date']);
  deepStrictEqual(checksOf([person([{ day: '1494-13-01', line: 'He came.' }])]), ['history-date']);
  deepStrictEqual(checksOf([person([{ day: '1495-09-15', line: 'a' }, { day: '1495-10-01', line: 'b' }])]), ['history-date']);
});

test('a player character\'s sheet names him; a sheet is required of him by the schema', () => {
  const sheet = (who: string) => ({ person: who, faculties: { Intellect: 7, Command: 7, Ardour: 7, Sense: 7, Desire: 7, Wit: 7, Vigour: 7 }, arts: [] });
  deepStrictEqual(checksOf([person([], { player: 'carl', sheet: sheet('veit') })]), []);
  deepStrictEqual(checksOf([person([], { player: 'carl', sheet: sheet('lienhart') })]), ['sheet-person']);
  deepStrictEqual(checksOf([person([], { player: 'carl' })]), ['prepared-dispatch']);
});

test('a prepared entry validates as Part 6\'s item; known_to is checked with it', () => {
  const thing = (known_to?: unknown) => entry(1, {
    kind: 'prepared', writer: 'preparer', class: 'sealed', audience: { none: true },
    payload: { what: 'thing', record: { nonsense: true }, ...(known_to === undefined ? {} : { known_to }) } as never,
  });
  deepStrictEqual(checksOf([thing(['veit'])]), ['prepared-dispatch']);
});

test('a world entry validates against the schema its what names, and an unknown what is refused', () => {
  for (const id of Object.values(WORLD_SCHEMAS)) ok(schemas.validate(id, {}) !== undefined, id);
  const world = (what: string, fields: unknown) => entry(1, { kind: 'world', writer: 'engine', class: 'sealed', audience: { none: true }, payload: { what, fields } as never });
  deepStrictEqual(checksOf([world('nothing-such', {})]), ['world-dispatch']);
  deepStrictEqual(checksOf([world('toString', {})]), ['world-dispatch']);
  deepStrictEqual(checksOf([world('span', { nights: -1 })]), ['world-dispatch']);
});

test('a correction is as hidden as what it cites, its audience what they share, unmarked', () => {
  const closeTo = (seq: number, player: string, who: string, marks?: ('within-call' | 'drunk')[]) => entry(seq, {
    kind: 'whispered', writer: 'narrator', class: { close: player }, audience: { present: [{ who, ...(marks ? { marks } : {}) }] },
    payload: { player, voice: 'sense', text: 'x' },
  });
  const corr = (seq: number, cls: BookEntry['class'], audience: BookEntry['audience'], concerns: number[]) => entry(seq, {
    kind: 'correction', writer: 'steward', class: cls, audience, payload: { does: 'clarify', concerns, speaks_of: { day: '1495-09-16' }, text: 'So it was.' },
  });
  const b = book([closeTo(1, 'alex', 'lienhart', ['within-call']), closeTo(2, 'bea', 'dorle'), shown(3, null)]);
  deepStrictEqual(checksOf([corr(4, { close: 'alex' }, { present: [{ who: 'lienhart' }] }, [1])], ctx(b)), []);
  deepStrictEqual(checksOf([corr(4, { close: 'alex' }, { present: [{ who: 'lienhart', marks: ['within-call'] } as never] }, [1])], ctx(b)), ['correction-visibility']);
  deepStrictEqual(checksOf([corr(4, 'patent', { present: [{ who: 'lienhart' }] }, [1])], ctx(b)), ['correction-visibility']);
  deepStrictEqual(checksOf([corr(4, 'sealed', { present: [] }, [1, 2])], ctx(b)), []);
  deepStrictEqual(checksOf([corr(4, 'sealed', { none: true }, [9])], ctx(b)), ['correction-visibility']);
  deepStrictEqual(checksOf([corr(4, 'patent', { none: true }, [])], ctx(b)), []);
});

test('one broken check refuses the whole batch, naming each problem', () => {
  const bad = said(2, 1, 'bea', 'lienhart');
  const error = (() => {
    try {
      checkBatch([said(1), bad], ctx());
    } catch (e) {
      return e;
    }
    return undefined;
  })();
  ok(error instanceof ChecksRefused);
  strictEqual(error.problems.length, 1);
  strictEqual(error.problems[0]!.index, 1);
});
