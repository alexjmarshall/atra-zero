import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { BookEntry } from '../../src/core/audience.ts';
import { batchProblems, checkBatch, ChecksRefused, requestFieldsProblem, WORLD_SCHEMAS, type CheckBook, type CheckContext } from '../../src/core/checks.ts';
import type { Json } from '../../src/core/canonical.ts';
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
const choose = (seq: number, scene: number | null = 1, answers?: number, part = 'drawn', extra: Record<string, unknown> = {}) => entry(seq, {
  kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, scene,
  payload: { verb: 'choose', part, fields: {}, ...extra } as never, ...(answers === undefined ? {} : { answers }),
});
const refusal = (code: string) => ({ refused: { code, says: 'Seal it in answer to the message.' } });
const narratorAside = (seq: number, scene: number | null = 1) => entry(seq, {
  kind: 'aside', writer: 'narrator', class: { close: 'alex' }, audience: { none: true }, scene,
  payload: { from: 'narrator', player: 'alex', text: 'Do you mean the silver cup?' },
});

test('a choice sealed ahead stands until a player message arrives after the last post', () => {
  deepStrictEqual(checksOf([choose(3)], ctx(book([shown(2)]))), []);
  deepStrictEqual(checksOf([choose(4)], ctx(book([shown(2), said(3)]))), ['sealed-ahead']);
  // A post after the message closes it.
  deepStrictEqual(checksOf([choose(5)], ctx(book([said(2), said(3), shown(4)]))), []);
  // Another scene's message doesn't count.
  deepStrictEqual(checksOf([choose(5, 4)], ctx(book([said(2, 1), shown(3, 1), entry(4, { kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, scene: 4, payload: { verb: 'next', part: 'span', fields: {} } })]))), []);
});

test('only the parts that are the choice are held to the order (Part 2, section 3)', () => {
  const b = ctx(book([shown(2), said(3)]));
  for (const part of ['drawn', 'options', 'prevented']) deepStrictEqual(checksOf([choose(4, 1, undefined, part)], b), ['sealed-ahead'], part);
  // A refusal is a return too, and must be written: sealed ahead after the message, with
  // no answers at all, or kept with an answers the order would not accept.
  deepStrictEqual(checksOf([choose(4, 1, undefined, 'refused', refusal('ahead-after-message'))], b), []);
  deepStrictEqual(checksOf([choose(4, 1, undefined, 'refused', refusal('no-warrant'))], b), []);
  deepStrictEqual(checksOf([choose(4, 1, 2, 'refused', refusal('answers-unreceived'))], b), []);
  // Parts any verb may return choose nothing.
  for (const part of ['need', 'registered', 'cue']) deepStrictEqual(checksOf([choose(4, 1, undefined, part)], b), [], part);
  // A lawful choice in answer, with a cue beside its drawn part, stands whole.
  deepStrictEqual(checksOf([choose(4, 1, 3, 'drawn'), choose(5, 1, undefined, 'cue')], b), []);
});

test('a narrator\'s aside is a post (Part 1, section 3)', () => {
  // A message at 3 and an aside-only post at 4: a seal ahead stands, and an answer to 3 is late.
  deepStrictEqual(checksOf([choose(5)], ctx(book([shown(2), said(3), narratorAside(4)]))), []);
  deepStrictEqual(checksOf([choose(5, 1, 3)], ctx(book([shown(2), said(3), narratorAside(4)]))), ['in-answer']);
  // A player's aside is no post.
  const playerAside = entry(4, { kind: 'aside', writer: 'relay', class: { close: 'alex' }, audience: { none: true }, scene: 1, payload: { from: 'player', player: 'alex', text: 'x' } });
  deepStrictEqual(checksOf([choose(5)], ctx(book([shown(2), said(3), playerAside]))), ['sealed-ahead']);
  deepStrictEqual(checksOf([choose(5, 1, 3)], ctx(book([shown(2), said(3), playerAside]))), []);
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
  const ret = entry(2, { kind: 'return', writer: 'engine', class: { close: 'alex' }, audience: { present: [{ who: 'lienhart' }] }, payload: { verb: 'next', part: 'gift', fields: { who: 'lienhart', occasion: 'a sacred time', gift: 'compunction' } } });
  const memory = (close: string) => entry(3, { kind: 'world', writer: 'engine', class: { close }, audience: { present: [{ who: close === 'alex' ? 'lienhart' : 'dorle' }] }, payload: { what: 'memory', fields: {} } });
  deepStrictEqual(checksOf([whisper(5, 'gift', 2)], ctx(book([ret]))), []);
  deepStrictEqual(checksOf([whisper(5, 'gift')], ctx(book([ret]))), ['whisper-voices']);
  deepStrictEqual(checksOf([whisper(5, 'gift', 7)], ctx(book([ret]))), ['whisper-voices']);
  deepStrictEqual(checksOf([whisper(5, 'gift', 4)], ctx(book([ret, said(4)]))), ['whisper-voices']);
  deepStrictEqual(checksOf([whisper(5, 'sense')], ctx(book([ret]))), []);
  // Memory: imagination only, and only his. No return carries an imagination slot.
  ok(batchProblems([whisper(5, 'imagination', 3)], ctx(book([memory('alex')]))).every((p) => p.check !== 'whisper-voices'));
  deepStrictEqual(checksOf([whisper(5, 'imagination', 3)], ctx(book([memory('bea')]))).filter((c) => c === 'whisper-voices'), ['whisper-voices']);
  deepStrictEqual(checksOf([whisper(5, 'gift', 3)], ctx(book([memory('alex')]))).filter((c) => c === 'whisper-voices'), ['whisper-voices']);
  deepStrictEqual(checksOf([whisper(5, 'imagination', 2)], ctx(book([ret]))), ['whisper-voices']);
});

test('a gift whisper\'s return carries a filled gift slot for that player (section 5; Part 2, section 3)', () => {
  const close = (player: string, character: string) => ({ class: { close: player }, audience: { present: [{ who: character }] } });
  const part = (verb: string, partName: string, fields: Record<string, unknown>, vis = close('alex', 'lienhart')) =>
    entry(2, { kind: 'return', writer: 'engine', ...vis, payload: { verb, part: partName, fields } as never });
  const heart = { outcome: 'weighed', line: 'nothing', unbidden: 'nothing' };
  const gift = (e: BookEntry) => checksOf([whisper(5, 'gift', 2)], ctx(book([e])));
  // Each carrier, filled, stands.
  deepStrictEqual(gift(part('heart', 'result', { ...heart, gift: 'the hesitation' })), []);
  deepStrictEqual(gift(part('ask', 'devotion', { result: 'dryness', gift: 'compunction' })), []);
  deepStrictEqual(gift(part('ask', 'confession', { stage: 'the result', gift: 'compunction' })), []);
  deepStrictEqual(gift(part('next', 'gift', { who: 'lienhart', occasion: 'a death he witnessed', gift: 'compunction' })), []);
  // Nothing, or an empty slot, is no gift.
  deepStrictEqual(gift(part('heart', 'result', { ...heart, gift: 'nothing' })), ['whisper-voices']);
  deepStrictEqual(gift(part('ask', 'devotion', { result: 'dryness', gift: '' })), ['whisper-voices']);
  deepStrictEqual(gift(part('ask', 'devotion', { result: 'dryness' })), ['whisper-voices']);
  // Another player's slot, or another character's next:gift, is not his.
  deepStrictEqual(gift(part('heart', 'result', { ...heart, gift: 'the hesitation' }, close('bea', 'dorle'))), ['whisper-voices']);
  deepStrictEqual(gift(part('next', 'gift', { who: 'dorle', occasion: 'a death he witnessed', gift: 'compunction' })), ['whisper-voices']);
  // A part with no slot, or a sealed copy of one, carries none.
  deepStrictEqual(gift(part('ask', 'price', { gift: 'compunction' })), ['whisper-voices']);
  deepStrictEqual(gift(part('heart', 'result', { ...heart, gift: 'the hesitation' }, { class: 'sealed', audience: { none: true } } as never)), ['whisper-voices']);
  deepStrictEqual(gift(entry(2, { kind: 'world', writer: 'engine', class: { close: 'alex' }, audience: { present: [{ who: 'lienhart' }] }, payload: { what: 'cue', fields: { gift: 'compunction' } } as never })).filter((c) => c === 'whisper-voices'), ['whisper-voices']);
});

test('a close world row\'s audience is its player\'s character alone (M1.9 r2, N1)', () => {
  const world = (what: string, cls: unknown, audience: unknown) => entry(5, { kind: 'world', writer: 'engine', class: cls as never, audience: audience as never, payload: { what, fields: {} } });
  const dispatch = (e: BookEntry) => checksOf([e]).filter((c) => c === 'world-dispatch').length;
  // Schema errors on the empty fields are the same in each; only the audience differs.
  for (const what of ['memory', 'cue', 'fight-stop', 'roll', 'fight-raised']) {
    const base = dispatch(world(what, { close: 'alex' }, { present: [{ who: 'lienhart' }] }));
    strictEqual(dispatch(world(what, { close: 'alex' }, { present: [{ who: 'dorle' }] })), base + 1, what);
    strictEqual(dispatch(world(what, { close: 'alex' }, { present: [{ who: 'lienhart' }, { who: 'dorle' }] })), base + 1, what);
    strictEqual(dispatch(world(what, { close: 'carl' }, { present: [{ who: 'lienhart' }] })), base + 1, `${what}: a player with no character`);
  }
  // Sealed roll and fight-raised leave the man's audience to the step.
  const sealed = dispatch(world('roll', 'sealed', { present: [{ who: 'veit' }] }));
  strictEqual(sealed, dispatch(world('roll', 'sealed', { present: [{ who: 'lienhart' }] })));
});

test('a person record a return registers is held to the history and sheet checks', () => {
  const registered = (record: Record<string, unknown>) => entry(4, {
    kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true },
    payload: { verb: 'ask', part: 'registered', fields: { handle: 'veit', names: ['Veit'], sex: 'man', estate: 'burgher', home: 'steltz', household: 'veits-house', ...record } } as never,
  });
  deepStrictEqual(checksOf([registered({ history: [{ day: '1495-09-15', line: 'He came.' }] })]), []);
  deepStrictEqual(checksOf([registered({ history: [{ day: '1495-09-16', line: 'He came.' }] })]), ['history-date']);
  const sheet = (who: string) => ({ person: who, faculties: { Intellect: 7, Command: 7, Ardour: 7, Sense: 7, Desire: 7, Wit: 7, Vigour: 7 }, arts: [] });
  deepStrictEqual(checksOf([registered({ player: 'carl', sheet: sheet('veit') })]), []);
  deepStrictEqual(checksOf([registered({ player: 'carl', sheet: sheet('lienhart') })]), ['sheet-person']);
  // A registered place is not a person, and is not held to them.
  deepStrictEqual(checksOf([entry(4, { kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, payload: { verb: 'ask', part: 'registered', fields: { history: [{ day: '1500-01-01', line: 'x' }] } } as never })]), []);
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

// The world's dispatch rows, listed from the specification independently of the code's
// table: Part 3, section 9 (with Part 9's A60 and A65), Part 4, section 11, Part 5's A24
// and A27, and Part 6, section 12. 47 rows.
const WORLD_KINDS: Readonly<Record<string, string>> = {
  'fight-step': 'episode:fight:step', 'fight-joined': 'episode:fight:joined', 'fight-seal': 'episode:fight:seal',
  'fight-exchange': 'episode:fight:exchange', 'fight-act': 'episode:fight:act', wound: 'episode:wound',
  'wound-course': 'episode:wound-course', death: 'record:death', 'fight-nerve': 'episode:fight:nerve',
  'fight-bid': 'episode:fight:bid', 'peace-cried': 'episode:fight:peace-cried', 'fight-raised': 'episode:fight:raised',
  written: 'episode:written', cue: 'interface:cue', 'fight-stop': 'episode:fight:stop',
  'fight-to-heart': 'episode:fight:to-heart', 'fight-ended': 'episode:fight:ended', 'care-plan': 'episode:care-plan',
  'care-done': 'episode:care-done', 'question-session': 'episode:question-session', ratification: 'episode:ratification',
  reservation: 'record:reservation', 'carried-move': 'episode:carried-move', 'carried-left': 'episode:carried-left',
  'carried-arrived': 'episode:carried-arrived',
  span: 'scheduler:span', due: 'scheduler:due', prevented: 'scheduler:prevented', lapsed: 'scheduler:lapsed',
  unknown: 'scheduler:unknown', landing: 'scheduler:landing', night: 'scheduler:night', envelope: 'scheduler:envelope',
  weather: 'record:weather', turn: 'scheduler:turn', row: 'scheduler:row', roll: 'scheduler:roll', body: 'scheduler:body',
  stroke: 'scheduler:stroke', trial: 'scheduler:trial', pass: 'scheduler:pass', account: 'record:account',
  session: 'knowledge:session', memory: 'knowledge:memory',
  set: 'preparer:set', answered: 'preparer:answered', divergence: 'preparer:divergence',
};

test('the world\'s dispatch has every row the specification gives, and no other', () => {
  strictEqual(Object.keys(WORLD_KINDS).length, 47);
  deepStrictEqual(
    Object.fromEntries(Object.entries(WORLD_SCHEMAS).sort(([a], [b]) => a.localeCompare(b))),
    Object.fromEntries(Object.entries(WORLD_KINDS).map(([k, v]) => [k, `urn:atra:zero:${v}`]).sort(([a], [b]) => a.localeCompare(b))),
  );
});

test('a world entry validates against the schema its what names, and an unknown what is refused', () => {
  for (const id of Object.values(WORLD_SCHEMAS)) ok(schemas.validate(id, {}) !== undefined, id);
  // Part 3, section 9: the move is sealed and read by nobody; leaving and arriving are patent to those present.
  const carried = (what: string, fields: unknown) =>
    entry(1, what === 'carried-move'
      ? { kind: 'world', writer: 'engine', class: 'sealed', audience: { none: true }, payload: { what, fields } as never }
      : { kind: 'world', writer: 'engine', class: 'patent', audience: { present: [{ who: 'veit' }] }, payload: { what, fields } as never });
  for (const what of ['carried-move', 'carried-left', 'carried-arrived']) {
    ok(batchProblems([carried(what, {})], ctx()).every((p) => p.reason !== `no world entry is written as ${JSON.stringify(what)}`), what);
    deepStrictEqual(checksOf([carried(what, { nonsense: true })]), ['world-dispatch'], what);
  }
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
  // A narrowing's entry is cited too: a patent correction to Dorle can't narrow Alex's close entry.
  const narrow = (cls: BookEntry['class'], audience: BookEntry['audience'], target: number) => entry(4, {
    kind: 'correction', writer: 'steward', class: cls, audience,
    payload: { does: 'narrow', concerns: [], speaks_of: { day: '1495-09-16' }, text: 'Fewer were there.', narrows: { entry: target, to: ['lienhart'] } },
  });
  deepStrictEqual(checksOf([narrow('patent', { present: [{ who: 'dorle' }] }, 1)], ctx(b)), ['correction-visibility', 'correction-visibility']);
  deepStrictEqual(checksOf([narrow({ close: 'alex' }, { present: [{ who: 'lienhart' }] }, 1)], ctx(b)), []);
  deepStrictEqual(checksOf([narrow('patent', { none: true }, 9)], ctx(b)), ['correction-visibility']);
  // And every entry its facts cite, whether or not `concerns` lists it (M1.F1.3, G3; Part 8, section 37).
  const amend = (cls: BookEntry['class'], audience: BookEntry['audience'], cites: Json) => entry(4, {
    kind: 'correction', writer: 'steward', class: cls, audience,
    payload: { does: 'amend', concerns: [], speaks_of: { day: '1495-09-16' }, text: 'It was so.', writes: [{ cites: [] }, { cites }] },
  });
  deepStrictEqual(checksOf([amend('patent', { present: [{ who: 'dorle' }] }, [1])], ctx(b)), ['correction-visibility', 'correction-visibility']);
  deepStrictEqual(checksOf([amend({ close: 'alex' }, { present: [{ who: 'lienhart' }] }, [1])], ctx(b)), []);
  deepStrictEqual(checksOf([amend('patent', { none: true }, [9])], ctx(b)), ['correction-visibility']);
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

// Sol's round 1 finding: the dispatch enforces each row's class and fixed audience, however
// valid the payload (Part 6, section 4; Part 3, section 9; Part 1, sections 5, 6 and 11).
const presence = (more: Partial<BookEntry> = {}, answers: unknown[] = [{ no_one: true }]) => entry(2, {
  kind: 'prepared', writer: 'preparer', class: 'blind', audience: { none: true }, salt: '0'.repeat(32),
  payload: {
    what: 'presence',
    record: { matter: 'mystery', truth: { question: 'What is behind it?', options: [{ answer: 'none', weight: 1 }], moment: 'registration', reads: [], layer: 'unseen', as: 'a cause' }, answers },
  } as never,
  ...more,
} as never);
const move = (more: Partial<BookEntry> = {}, fields: Record<string, unknown> = {}) => entry(2, {
  kind: 'world', writer: 'engine', class: 'sealed', audience: { none: true },
  payload: { what: 'carried-move', fields: { who: 'lienhart', impulse: 'flight', from: 'steltz', at: 'church', heart: 1, ...fields } } as never,
  ...more,
} as never);

test("a prepared presence is blind and a carried move sealed to nobody, whatever else the entry says", () => {
  deepStrictEqual(checksOf([presence()]), []);
  deepStrictEqual(checksOf([presence({ class: 'sealed' })]), ['prepared-dispatch']);
  deepStrictEqual(checksOf([presence({}, [])]), ['prepared-dispatch']);
  deepStrictEqual(checksOf([move()]), []);
  deepStrictEqual(checksOf([move({ class: 'patent', audience: { present: [{ who: 'veit' }] } })]), ['world-dispatch', 'world-dispatch']);
  deepStrictEqual(checksOf([move({ audience: { present: [{ who: 'veit' }] } })]), ['world-dispatch']);
  deepStrictEqual(checksOf([move({}, { impulse: 'bad' })]), ['world-dispatch']);
  // The writer's boundary: a batch holding one is refused whole, and nothing is written.
  throws(() => checkBatch([move(), presence({ class: 'sealed' })], ctx()), ChecksRefused);
  // Any other prepared item is sealed.
  deepStrictEqual(checksOf([person([{ day: '1495-09-15', line: 'He came.' }], {})].map((e) => ({ ...e, class: 'blind', salt: '0'.repeat(32) }) as BookEntry)).includes('prepared-dispatch'), true);
});

// Each row's class, listed from the dispatch tables independently of the code's.
const ROW_CLASS: Readonly<Record<string, readonly ('patent' | 'sealed' | 'blind' | 'close')[]>> = {
  span: ['sealed'], due: ['sealed'], prevented: ['sealed'], lapsed: ['sealed'], unknown: ['sealed', 'blind'], landing: ['sealed'],
  night: ['blind'], envelope: ['blind'], weather: ['sealed'], turn: ['sealed'], row: ['sealed'], roll: ['close', 'sealed'], body: ['sealed'],
  stroke: ['sealed'], trial: ['sealed'], pass: ['sealed'], account: ['blind'], set: ['sealed'], answered: ['sealed'], divergence: ['sealed'],
  'fight-step': ['sealed'], 'fight-joined': ['sealed'], 'fight-seal': ['sealed'], 'fight-exchange': ['patent'], 'fight-act': ['patent'],
  wound: ['sealed'], 'wound-course': ['blind'], death: ['patent'], 'fight-nerve': ['sealed'], 'fight-bid': ['sealed'], 'peace-cried': ['patent'],
  'fight-raised': ['close', 'sealed'], written: ['sealed'], cue: ['close'], 'fight-stop': ['close'], 'fight-to-heart': ['sealed'],
  'fight-ended': ['sealed'], 'care-plan': ['sealed'], 'care-done': ['sealed'], 'question-session': ['sealed'], ratification: ['sealed'],
  reservation: ['sealed'], 'carried-move': ['sealed'], 'carried-left': ['patent'], 'carried-arrived': ['patent'], session: ['patent'], memory: ['close'],
};

test("every world row refuses each class its table doesn't give it", () => {
  deepStrictEqual(Object.keys(ROW_CLASS).sort(), Object.keys(WORLD_SCHEMAS).sort());
  const classes = { patent: 'patent', sealed: 'sealed', blind: 'blind', close: { close: 'alex' } } as const;
  for (const [what, allowed] of Object.entries(ROW_CLASS)) {
    for (const [kind, cls] of Object.entries(classes)) {
      const e = entry(1, { kind: 'world', writer: 'engine', class: cls, audience: { none: true }, ...(kind === 'blind' && { salt: '0'.repeat(32) }), payload: { what, fields: {} } as never } as never);
      const refused = batchProblems([e], ctx()).some((p) => p.check === 'world-dispatch' && p.reason.startsWith(`a ${what} entry is `));
      strictEqual(refused, !allowed.includes(kind as never), `${what} as ${kind}`);
    }
  }
});

// M1.9d: a stored death never carries its id (Part 1, sections 14 and 22; M1.ADI), whatever its value; the shared
// record schema allows an integer id for the view, so the schema alone lets the first four through.
const storedDeath = { who: 'peter', when: { day: '1495-09-16' }, where: 'strasbourg', how: 'by-mischance', body: 'hidden', writer: 1 };
const deathEntry = (fields: { readonly [k: string]: Json }) =>
  entry(2, { kind: 'world', writer: 'engine', class: 'patent', audience: { none: true }, payload: { what: 'death', fields } });
test('M1.9d: a world death carrying an id is refused, whatever the id; without one it stands', () => {
  deepStrictEqual(batchProblems([deathEntry(storedDeath)], ctx()), []);
  for (const id of [2, 99, 0, -1]) {
    strictEqual(schemas.validate('urn:atra:zero:record:death', { ...storedDeath, id }).valid, true, 'the shared schema allows it for the view');
    const problems = batchProblems([deathEntry({ ...storedDeath, id })], ctx());
    deepStrictEqual(problems.map((p) => p.check), ['world-dispatch'], `id ${id}`);
    ok(/carries no id/.test(problems[0]!.reason), problems[0]!.reason);
  }
  for (const id of [1.5, '23', null, false]) {
    const problems = batchProblems([deathEntry({ ...storedDeath, id })], ctx());
    ok(problems.some((p) => /carries no id/.test(p.reason)) && problems.every((p) => p.check === 'world-dispatch'), `id ${String(id)}`);
  }
});

// M1.F1.3 (S5): the registration is the named character's own, however many its player has.
test('a said entry names a character registered to its player, and only he hears it', () => {
  const two: CheckBook = { ...book(), characterOf: () => 'lienhart', playerOf: (c) => ({ lienhart: 'alex', greta: 'alex', dorle: 'bea' })[c] };
  deepStrictEqual(checksOf([said(1), said(2, 1, 'alex', 'greta')], ctx(two)), []);
  deepStrictEqual(checksOf([said(1, 1, 'alex', 'dorle')], ctx(two)), ['audience-character']);
  // His entry says Greta and is heard by Lienhart, both his.
  const astray = said(1);
  deepStrictEqual(checksOf([{ ...astray, payload: { ...astray.payload, character: 'greta' } }], ctx(two)), ['audience-character']);
  deepStrictEqual(checksOf([{ ...astray, payload: { ...astray.payload, character: 'greta' } }]), ['audience-character']);
});

test("a desk request's entry is what its request says", () => {
  const admitted = (operation: string, request: Record<string, Json>, player = 'alex') => ({ operation, sender: { player }, request });
  const spoke = said(1);
  const asked = { character: 'lienhart', text: 'I set down the cup.' };
  strictEqual(requestFieldsProblem(spoke, admitted('message', asked)), undefined);
  ok(requestFieldsProblem(spoke, admitted('message', { ...asked, text: 'I set down the cups.' })));
  ok(requestFieldsProblem(spoke, admitted('message', { ...asked, character: 'dorle' })));
  ok(requestFieldsProblem(spoke, admitted('message', asked, 'bea')));
  // A declaration is written only of a tap and nothing else, and then it is the request's (M1.F1.3-r0-F2).
  const tap = { stop: 4, pass: true };
  const declared = (text: string, declares?: Json) => entry(1, { ...spoke, payload: { ...spoke.payload, text, ...(declares === undefined ? {} : { declares }) } });
  strictEqual(requestFieldsProblem(declared('', tap), admitted('message', { ...asked, text: '', declares: tap })), undefined);
  strictEqual(requestFieldsProblem(spoke, admitted('message', { ...asked, declares: tap })), undefined);
  ok(requestFieldsProblem(declared('', { stop: 5, pass: true }), admitted('message', { ...asked, text: '', declares: tap })));
  ok(requestFieldsProblem(declared(''), admitted('message', { ...asked, text: '', declares: tap })));
  ok(requestFieldsProblem(declared(asked.text, tap), admitted('message', { ...asked, declares: tap })));
  ok(requestFieldsProblem(declared(asked.text, tap), admitted('message', asked)));
  const aside = entry(1, { kind: 'aside', writer: 'relay', class: { close: 'alex' }, audience: { none: true }, payload: { from: 'player', player: 'alex', text: 'May I?' } });
  strictEqual(requestFieldsProblem(aside, admitted('aside', { text: 'May I?' })), undefined);
  ok(requestFieldsProblem(aside, admitted('aside', { text: 'Might I?' })));
  const session = entry(1, { kind: 'world', writer: 'engine', class: 'patent', audience: { none: true }, payload: { what: 'session', fields: { session: 1, players: ['alex'] } } });
  strictEqual(requestFieldsProblem(session, admitted('session', { players: ['alex'] })), undefined);
  ok(requestFieldsProblem(session, admitted('session', { players: ['alex', 'bea'] })));
  const request = { does: 'clarify', concerns: [1], speaks_of: { day: '1495-09-16' }, text: 'So it was.' };
  const correction = (payload: Record<string, Json>) => entry(2, { kind: 'correction', writer: 'steward', class: 'blind', audience: { none: true }, payload });
  strictEqual(requestFieldsProblem(correction({ ...request, salt: 'a'.repeat(64) }), admitted('correction', request)), undefined);
  ok(requestFieldsProblem(correction({ ...request, text: 'Not so.' }), admitted('correction', request)));
  // Its date in the fiction is the day it speaks of (section 37).
  ok(requestFieldsProblem({ ...correction(request), fiction: { day: '1495-09-17' } }, admitted('correction', request)));
});
