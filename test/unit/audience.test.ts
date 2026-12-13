import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  canReadEntry,
  correctionVisibility,
  deliverEntry,
  effectiveAudience,
  extractNarrowings,
  filterBySchema,
  intersectAudiences,
  isInAudience,
  isValidNarrowing,
  landingAudience,
  mostHiddenClass,
  narrowAudience,
  noAudience,
  presentAudience,
  type BookEntry,
  type Narrowing,
  type Reader,
} from '../../src/core/audience.ts';
import { buildBatch, emptyBook, type BatchContext, type EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

const schemas = new SchemaSet(
  JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle,
);
const genesis = canonicalJson({ campaign: 'audience tests' });
const context: BatchContext = { written: '2026-12-04T10:00:00Z', secrets: conformanceSecrets(), schemas };
const TOKEN = 'audience-token-01';

const ENGINE: Reader = { role: 'engine' };
const NARRATOR: Reader = { role: 'narrator' };
const PREPARER: Reader = { role: 'preparer' };
const ALEX: Reader = { role: 'player', player: 'alex', character: 'lienhart' };
const BETH: Reader = { role: 'player', player: 'beth', character: 'veit' };
const STEWARD_PLAYING: Reader = { role: 'steward', player: 'alex', character: 'lienhart' };
const STEWARD_ONLY: Reader = { role: 'steward' };

function buildEntries(drafts: readonly EntryDraft[]): BookEntry[] {
  const batch = buildBatch(emptyBook(genesis), drafts, { ...context, request: TOKEN });
  return batch.entries.map((e) => JSON.parse(e.text) as BookEntry);
}

const VALID_STRANGE_MATTER = {
  handle: 'summer-knocking',
  called: 'The summer knocking at the Steltz cellar',
  centred_on: ['lienhart'],
  where: 'the-steltz',
  standing: ['cellar-door'],
  face_block: {
    face: 'A pale clerk in soot-stained wool',
    manner: 'Soft-voiced and urgent',
    may_tell: [{ carrier: 1 }, { of: 'the-steltz' }],
  },
  errands: ['fetch-ash'],
  history: 4,
  truth: 9,
} as const;

test('present audiences deduplicate marks as a set, keep crowds frozen, and validate against the schema', () => {
  const aud = presentAudience([
    { who: 'veit', marks: ['drunk', 'within-call', 'drunk'] },
    { who: 'lienhart', marks: [] },
    { who: 'veit', marks: ['within-call'] },
    { crowd: 'the-steltz-drinkers' },
    { crowd: 'the-steltz-drinkers' },
  ]);

  deepStrictEqual(aud, {
    present: [
      { who: 'veit', marks: ['within-call', 'drunk'] },
      { who: 'lienhart' },
      { crowd: 'the-steltz-drinkers' },
    ],
  });
  strictEqual(schemas.validate('urn:atra:zero:book:audience', aud).valid, true);
  strictEqual(schemas.validate('urn:atra:zero:book:audience', landingAudience('roder')).valid, true);
  strictEqual(schemas.validate('urn:atra:zero:book:audience', noAudience()).valid, true);

  // Crowds are never expanded into their members.
  strictEqual(isInAudience(aud, 'veit'), true);
  strictEqual(isInAudience(aud, 'lienhart'), true);
  strictEqual(isInAudience(aud, 'the-steltz-drinkers'), false);
  strictEqual(isInAudience(aud, 'drinker-named-later'), false);
  strictEqual(isInAudience(landingAudience('lienhart'), 'lienhart'), true);
  strictEqual(isInAudience(landingAudience('lienhart'), 'veit'), false);
  strictEqual(isInAudience(noAudience(), 'lienhart'), false);
});

test('narrowing preserves marks, never widens, applies going forward, and consumes a one-shot iterator once', () => {
  const [shown, c1, c2] = buildEntries([
    {
      kind: 'shown',
      writer: 'narrator',
      class: 'patent',
      audience: presentAudience([
        { who: 'lienhart' },
        { who: 'veit', marks: ['drunk'] },
        { crowd: 'the-steltz-drinkers' },
      ]),
      fiction: { day: '1495-09-16', minute: 600 },
      payload: { text: 'The tavern door swings wide.' },
    },
    {
      kind: 'correction',
      writer: 'steward',
      class: 'patent',
      audience: presentAudience([{ who: 'lienhart' }, { who: 'veit' }]),
      fiction: { day: '1495-09-16', minute: 610 },
      cites: [1],
      payload: {
        does: 'narrow',
        concerns: [1],
        speaks_of: { day: '1495-09-16' },
        text: 'Only Veit and Lienhart were in the room.',
        narrows: { entry: 1, to: ['lienhart', 'veit', 'gerbott'] },
      },
    },
    {
      kind: 'correction',
      writer: 'steward',
      class: 'patent',
      audience: presentAudience([{ who: 'veit' }]),
      fiction: { day: '1495-09-16', minute: 620 },
      cites: [1],
      payload: {
        does: 'narrow',
        concerns: [1],
        speaks_of: { day: '1495-09-16' },
        text: 'Lienhart had stepped out.',
        narrows: { entry: 1, to: ['veit'] },
      },
    },
  ]);
  ok(shown && c1 && c2);

  // Widening is detected by isValidNarrowing and refused by narrowAudience.
  strictEqual(isValidNarrowing(shown.audience, ['lienhart', 'veit']), true);
  strictEqual(isValidNarrowing(shown.audience, ['lienhart', 'gerbott']), false);
  deepStrictEqual(narrowAudience(shown.audience, ['veit', 'gerbott']), {
    present: [{ who: 'veit', marks: ['drunk'] }],
  });

  const narrowings = extractNarrowings([shown, c1, c2]);
  strictEqual(narrowings.length, 2);

  // At seq 1 (before c1 at seq 2): written audience still holds.
  strictEqual(canReadEntry(shown, ALEX, { narrowings, asOf: 1 }), true);
  strictEqual(canReadEntry(shown, BETH, { narrowings, asOf: 1 }), true);
  deepStrictEqual(effectiveAudience(1, shown.audience, narrowings, 1), shown.audience);

  // At seq 2 (after c1, before c2): crowd removed, gerbott NOT added, marks kept on veit.
  deepStrictEqual(effectiveAudience(1, shown.audience, narrowings, 2), {
    present: [{ who: 'lienhart' }, { who: 'veit', marks: ['drunk'] }],
  });
  strictEqual(canReadEntry(shown, ALEX, { narrowings, asOf: 2 }), true);

  // At seq 3 (after c2): Lienhart no longer receives the entry; Veit still does with his mark.
  deepStrictEqual(effectiveAudience(1, shown.audience, narrowings, 3), {
    present: [{ who: 'veit', marks: ['drunk'] }],
  });
  strictEqual(canReadEntry(shown, ALEX, { narrowings, asOf: 3 }), false);
  strictEqual(canReadEntry(shown, BETH, { narrowings, asOf: 3 }), true);
  strictEqual(deliverEntry(shown, ALEX, { narrowings, asOf: 3, schemas }), undefined);
  const deliveredFromArray = deliverEntry(shown, BETH, { narrowings, asOf: 3, schemas });
  ok(deliveredFromArray);
  deepStrictEqual(deliveredFromArray.audience, { present: [{ who: 'veit', marks: ['drunk'] }] });
  strictEqual('prev' in deliveredFromArray, false);
  strictEqual('written' in deliveredFromArray, false);
  strictEqual('request' in deliveredFromArray, false);

  // One-shot generator iterable must produce the exact same admission and narrowed envelope as an array.
  function* oneShotNarrowings(): Generator<Narrowing> {
    yield* narrowings;
  }
  strictEqual(deliverEntry(shown, ALEX, { narrowings: oneShotNarrowings(), asOf: 3, schemas }), undefined);
  const deliveredFromGen = deliverEntry(shown, BETH, { narrowings: oneShotNarrowings(), asOf: 3, schemas });
  ok(deliveredFromGen);
  deepStrictEqual(deliveredFromGen, deliveredFromArray);
});

test('reader matrix across patent, close, sealed, blind, preparer positive boundary and confessional seal', () => {
  const [said, speech, shown, chooseRet, rollRet, postRefusal, prep, blindNight, worldDue] = buildEntries([
    {
      kind: 'said',
      writer: 'relay',
      class: { close: 'alex' },
      audience: presentAudience([{ who: 'lienhart' }]),
      fiction: { day: '1495-09-16', minute: 600 },
      payload: { player: 'alex', character: 'lienhart', text: 'I say "Good day."' },
    },
    {
      kind: 'speech',
      writer: 'engine',
      class: 'patent',
      audience: presentAudience([{ who: 'lienhart' }, { who: 'veit' }]),
      fiction: { day: '1495-09-16', minute: 601 },
      payload: { said: 1, span: 1, speaker: 'lienhart', text: 'Good day.' },
    },
    {
      kind: 'shown',
      writer: 'narrator',
      class: 'patent',
      audience: presentAudience([{ who: 'lienhart' }]),
      fiction: { day: '1495-09-16', minute: 602 },
      payload: { text: 'The priest listens in silence.' },
    },
    {
      kind: 'return',
      writer: 'engine',
      class: 'sealed',
      audience: noAudience(),
      fiction: { day: '1495-09-16', minute: 603 },
      payload: {
        verb: 'choose',
        part: 'drawn',
        fields: { drawn: 'demand' },
        inputs: {
          as_of: 3,
          rule: 'Money and Credit Zero §7',
          rules: 'a'.repeat(64),
          draw: {
            key: '["z1","choose","1"]',
            weights: { respite: 3, demand: 2 },
            drawn: 'demand',
          },
        },
      },
    },
    {
      kind: 'return',
      writer: 'engine',
      class: 'sealed',
      audience: noAudience(),
      fiction: { day: '1495-09-16', minute: 604 },
      payload: {
        verb: 'roll',
        part: 'outcome',
        fields: { outcome: 'hit' },
        inputs: {
          as_of: 4,
          rule: 'Combat Zero §4',
          rules: 'a'.repeat(64),
          draw: {
            key: '["z1","roll","1"]',
            weights: { hit: 4, miss: 2 },
            drawn: 'hit',
          },
        },
      },
    },
    {
      kind: 'return',
      writer: 'engine',
      class: 'sealed',
      audience: noAudience(),
      fiction: { day: '1495-09-16', minute: 605 },
      payload: {
        verb: 'post',
        part: 'refused',
        fields: {},
        refused: {
          why: 'no-placement',
          rule: 'Part 1 §5',
          stands_if: 'Place the quoted spans first.',
        },
      },
    },
    {
      kind: 'prepared',
      writer: 'preparer',
      class: 'sealed',
      audience: noAudience(),
      fiction: { day: '1495-09-16' },
      payload: { what: 'dated-entry', record: { id: 'd1' } },
    },
    {
      kind: 'world',
      writer: 'engine',
      class: 'blind',
      audience: noAudience(),
      fiction: { day: '1495-09-16' },
      key: ['z1', 'night', '1495-09-16'],
      payload: { what: 'night', fields: { drawn: 'quiet' } },
    },
    {
      kind: 'world',
      writer: 'engine',
      class: 'sealed',
      audience: noAudience(),
      fiction: { day: '1495-09-16' },
      payload: {
        what: 'due',
        fields: { entry: 7 },
        inputs: {
          as_of: 8,
          rule: 'Part 4 §3',
          rules: 'b'.repeat(64),
          draw: {
            key: '["z1","due","7"]',
            weights: { come: 3, delay: 1 },
            drawn: 'come',
          },
        },
      },
    },
  ]);
  ok(said && speech && shown && chooseRet && rollRet && postRefusal && prep && blindNight && worldDue);

  // Close: own player, narrator, engine, and playing steward only; never another player or preparer.
  strictEqual(canReadEntry(said, ALEX), true);
  strictEqual(canReadEntry(said, BETH), false);
  strictEqual(canReadEntry(said, NARRATOR), true);
  strictEqual(canReadEntry(said, PREPARER), false);
  strictEqual(canReadEntry(said, PREPARER, { preparerSurface: 'reckoning' }), false);
  strictEqual(canReadEntry(said, STEWARD_PLAYING), true);
  strictEqual(canReadEntry(said, STEWARD_ONLY), false);
  strictEqual(canReadEntry(said, ENGINE), true);

  // Patent speech and shown: preparer reads directly unless under confessional seal.
  strictEqual(canReadEntry(speech, ALEX), true);
  strictEqual(canReadEntry(speech, BETH), true);
  strictEqual(canReadEntry(speech, PREPARER), true);
  strictEqual(canReadEntry(speech, PREPARER, { underConfessionalSeal: true }), false);
  strictEqual(canReadEntry(shown, PREPARER), true);
  strictEqual(canReadEntry(shown, PREPARER, { underConfessionalSeal: true }), false);
  const shownOutside: BookEntry = { ...shown, payload: { text: 'Bells ring outside.', outside: true } };
  strictEqual(canReadEntry(shownOutside, PREPARER, { underConfessionalSeal: true }), true);

  // Sealed choose return: narrator sees it, preparer NEVER sees choose returns even with surface context.
  strictEqual(canReadEntry(chooseRet, NARRATOR), true);
  strictEqual(canReadEntry(chooseRet, PREPARER), false);
  strictEqual(canReadEntry(chooseRet, PREPARER, { preparerSurface: 'human-layer-draw' }), false);
  strictEqual(canReadEntry(chooseRet, ALEX), false);
  strictEqual(canReadEntry(chooseRet, ALEX, { opened: true }), true);

  // Positive preparer boundary on return/world: omitted or operational surface fails closed;
  // sealed operational post refusal is always refused even if mislabelled.
  strictEqual(canReadEntry(postRefusal, NARRATOR), true);
  ok(deliverEntry(postRefusal, NARRATOR, { schemas }));
  strictEqual(canReadEntry(postRefusal, PREPARER), false);
  strictEqual(canReadEntry(postRefusal, PREPARER, { preparerSurface: 'reckoning' }), false);
  strictEqual(canReadEntry(postRefusal, PREPARER, { preparerSurface: 'human-layer-draw' }), false);
  strictEqual(canReadEntry(rollRet, PREPARER), false);
  strictEqual(canReadEntry(rollRet, PREPARER, { preparerSurface: 'operational' }), false);
  strictEqual(canReadEntry(rollRet, PREPARER, { preparerSurface: 'reckoning' }), true);
  strictEqual(canReadEntry(worldDue, PREPARER), false);
  strictEqual(canReadEntry(worldDue, PREPARER, { preparerSurface: 'operational' }), false);
  strictEqual(canReadEntry(worldDue, PREPARER, { preparerSurface: 'human-layer-draw' }), true);
  strictEqual(canReadEntry(prep, PREPARER), true);
  strictEqual(canReadEntry(prep, ALEX), false);

  // Blind: engine only, or player/steward when opened; never narrator or preparer.
  strictEqual(canReadEntry(blindNight, ENGINE), true);
  strictEqual(canReadEntry(blindNight, NARRATOR), false);
  strictEqual(canReadEntry(blindNight, PREPARER, { preparerSurface: 'human-layer-draw' }), false);
  strictEqual(canReadEntry(blindNight, ALEX), false);
  strictEqual(canReadEntry(blindNight, ALEX, { opened: true }), true);
  strictEqual(canReadEntry(blindNight, STEWARD_ONLY, { opened: true }), true);

  // Delivery strips `x-held` weights in `inputs.draw.weights` for narrator, keeps them for preparer and engine.
  const toNarrator = deliverEntry(rollRet, NARRATOR, { schemas });
  const toPreparer = deliverEntry(rollRet, PREPARER, { schemas, preparerSurface: 'reckoning' });
  const toEngine = deliverEntry(rollRet, ENGINE);
  const toAlexOpen = deliverEntry(chooseRet, ALEX, { schemas, opened: true });
  ok(toNarrator && toPreparer && toEngine && toAlexOpen);

  const narrDraw = (toNarrator.payload.inputs as { draw: Record<string, unknown> }).draw;
  const prepDraw = (toPreparer.payload.inputs as { draw: Record<string, unknown> }).draw;
  const engDraw = (toEngine.payload.inputs as { draw: Record<string, unknown> }).draw;
  const openDraw = (toAlexOpen.payload.inputs as { draw: Record<string, unknown> }).draw;
  strictEqual('weights' in narrDraw, false);
  deepStrictEqual(prepDraw.weights, { hit: 4, miss: 2 });
  deepStrictEqual(engDraw.weights, { hit: 4, miss: 2 });
  deepStrictEqual(openDraw.weights, { respite: 3, demand: 2 });
});

test('governing schemas are required for non-engine delivery and automatic nested dispatch filters records', () => {
  strictEqual(schemas.validate('urn:atra:zero:record:strange-matter', VALID_STRANGE_MATTER).valid, true);

  const [shown, prepMatter, prepKitRow, priceRet, badWorld] = buildEntries([
    {
      kind: 'shown',
      writer: 'narrator',
      class: 'patent',
      audience: presentAudience([{ who: 'lienhart' }]),
      fiction: { day: '1495-09-16', minute: 600 },
      payload: { text: 'The bells ring.' },
    },
    {
      kind: 'prepared',
      writer: 'preparer',
      class: 'sealed',
      audience: noAudience(),
      fiction: { day: '1495-09-16' },
      payload: { what: 'strange-matter', record: VALID_STRANGE_MATTER },
    },
    {
      kind: 'prepared',
      writer: 'preparer',
      class: 'sealed',
      audience: noAudience(),
      fiction: { day: '1495-09-16' },
      payload: { what: 'kit-row', record: { kind: 'campaign', pulp: 'strange' } },
    },
    {
      kind: 'return',
      writer: 'engine',
      class: 'sealed',
      audience: noAudience(),
      fiction: { day: '1495-09-16', minute: 605 },
      payload: {
        verb: 'ask',
        part: 'price',
        fields: { item: 'salt', coin: '4 pfennigs', dw: 0.25 },
      },
    },
    {
      kind: 'world',
      writer: 'engine',
      class: 'sealed',
      audience: noAudience(),
      fiction: { day: '1495-09-16' },
      payload: { what: 'unknown-world-kind', fields: { secret: true } },
    },
  ]);
  ok(shown && prepMatter && prepKitRow && priceRet && badWorld);

  // Missing schemas withholds non-engine delivery; engine still receives the raw entry.
  strictEqual(deliverEntry(shown, ALEX), undefined);
  strictEqual(deliverEntry(prepMatter, NARRATOR), undefined);
  ok(deliverEntry(shown, ENGINE));

  // Unknown schema ID fails closed in filterBySchema.
  strictEqual(
    filterBySchema({ a: 1 }, 'urn:atra:zero:does-not-exist', schemas, NARRATOR, { baseClass: 'patent' }),
    undefined,
  );
  // Unknown nested world/return dispatch fails closed in deliverEntry.
  strictEqual(deliverEntry(badWorld, NARRATOR, { schemas }), undefined);
  const badReturn: BookEntry = {
    ...priceRet,
    payload: { verb: 'ask', part: 'no-such-part', fields: { dw: 0.25 } },
  };
  strictEqual(deliverEntry(badReturn, NARRATOR, { schemas }), undefined);

  // Default deliverEntry (no hand-selected contentSchema) resolves `record:strange-matter` automatically.
  const matterToNarrator = deliverEntry(prepMatter, NARRATOR, { schemas });
  ok(matterToNarrator);
  const narrRec = matterToNarrator.payload.record as Record<string, unknown>;
  strictEqual(narrRec.handle, 'summer-knocking');
  strictEqual(narrRec.history, 4);
  strictEqual('errands' in narrRec, false);
  strictEqual('truth' in narrRec, false);

  const matterToPreparer = deliverEntry(prepMatter, PREPARER, { schemas });
  ok(matterToPreparer);
  const prepRec = matterToPreparer.payload.record as Record<string, unknown>;
  deepStrictEqual(prepRec.errands, ['fetch-ash']);
  strictEqual(prepRec.history, 4);
  strictEqual('truth' in prepRec, false);

  // Root-level x-held prepared record (`kit-row`) is withheld from narrator, kept for preparer.
  strictEqual(deliverEntry(prepKitRow, NARRATOR, { schemas }), undefined);
  const kitToPreparer = deliverEntry(prepKitRow, PREPARER, { schemas });
  ok(kitToPreparer);
  deepStrictEqual(kitToPreparer.payload.record, { kind: 'campaign', pulp: 'strange' });

  // Automatic nested dispatch on `ask:price` strips x-held `dw` for narrator.
  const priceToNarrator = deliverEntry(priceRet, NARRATOR, { schemas });
  ok(priceToNarrator);
  deepStrictEqual(priceToNarrator.payload.fields, { item: 'salt', coin: '4 pfennigs' });

  // Caller-supplied contentSchema override can never replace the governing schema or weaken class.
  strictEqual(
    deliverEntry(prepMatter, NARRATOR, {
      schemas,
      contentSchema: { property: 'record', schemaId: 'urn:atra:zero:book:payload:shown' },
    }),
    undefined,
  );
  strictEqual(
    deliverEntry(prepMatter, ALEX, {
      schemas,
      opened: true,
      contentSchema: { property: 'record', schemaId: 'urn:atra:zero:record:strange-matter', baseClass: 'patent' },
    }),
    undefined,
  );
  strictEqual(
    deliverEntry(shown, ALEX, {
      schemas,
      contentSchema: { property: 'text', schemaId: 'urn:atra:zero:book:payload:shown' },
    }),
    undefined,
  );
});

test('per-field x-class and x-held filtering on real specification record schemas', () => {
  // 1. Schema-valid strange matter: patent base + x-held errands + x-class sealed history + x-class blind truth.
  deepStrictEqual(
    filterBySchema(VALID_STRANGE_MATTER, 'urn:atra:zero:record:strange-matter', schemas, ALEX, {
      baseClass: 'patent',
    }),
    {
      handle: VALID_STRANGE_MATTER.handle,
      called: VALID_STRANGE_MATTER.called,
      centred_on: VALID_STRANGE_MATTER.centred_on,
      where: VALID_STRANGE_MATTER.where,
      standing: VALID_STRANGE_MATTER.standing,
      face_block: VALID_STRANGE_MATTER.face_block,
    },
  );
  deepStrictEqual(
    filterBySchema(VALID_STRANGE_MATTER, 'urn:atra:zero:record:strange-matter', schemas, NARRATOR, {
      baseClass: 'patent',
    }),
    {
      handle: VALID_STRANGE_MATTER.handle,
      called: VALID_STRANGE_MATTER.called,
      centred_on: VALID_STRANGE_MATTER.centred_on,
      where: VALID_STRANGE_MATTER.where,
      standing: VALID_STRANGE_MATTER.standing,
      face_block: VALID_STRANGE_MATTER.face_block,
      history: 4,
    },
  );
  deepStrictEqual(
    filterBySchema(VALID_STRANGE_MATTER, 'urn:atra:zero:record:strange-matter', schemas, PREPARER, {
      baseClass: 'patent',
    }),
    {
      handle: VALID_STRANGE_MATTER.handle,
      called: VALID_STRANGE_MATTER.called,
      centred_on: VALID_STRANGE_MATTER.centred_on,
      where: VALID_STRANGE_MATTER.where,
      standing: VALID_STRANGE_MATTER.standing,
      face_block: VALID_STRANGE_MATTER.face_block,
      errands: ['fetch-ash'],
      history: 4,
    },
  );
  deepStrictEqual(
    filterBySchema(VALID_STRANGE_MATTER, 'urn:atra:zero:record:strange-matter', schemas, ENGINE, {
      baseClass: 'patent',
    }),
    VALID_STRANGE_MATTER,
  );
  // Selective opening: sealed opens to player while blind stays hidden.
  deepStrictEqual(
    filterBySchema(VALID_STRANGE_MATTER, 'urn:atra:zero:record:strange-matter', schemas, ALEX, {
      baseClass: 'patent',
      opened: (_path, cls) => cls === 'sealed',
    }),
    {
      handle: VALID_STRANGE_MATTER.handle,
      called: VALID_STRANGE_MATTER.called,
      centred_on: VALID_STRANGE_MATTER.centred_on,
      where: VALID_STRANGE_MATTER.where,
      standing: VALID_STRANGE_MATTER.standing,
      face_block: VALID_STRANGE_MATTER.face_block,
      errands: ['fetch-ash'],
      history: 4,
    },
  );
  // Explicit delivery rule releases held `errands` to the narrator.
  deepStrictEqual(
    filterBySchema(VALID_STRANGE_MATTER, 'urn:atra:zero:record:strange-matter', schemas, NARRATOR, {
      baseClass: 'patent',
      deliverHeldToNarrator: (path) => path === '/errands',
    }),
    {
      handle: VALID_STRANGE_MATTER.handle,
      called: VALID_STRANGE_MATTER.called,
      centred_on: VALID_STRANGE_MATTER.centred_on,
      where: VALID_STRANGE_MATTER.where,
      standing: VALID_STRANGE_MATTER.standing,
      face_block: VALID_STRANGE_MATTER.face_block,
      errands: ['fetch-ash'],
      history: 4,
    },
  );

  // 2. Soul record: blind base, with `last_confession` and `last_communion` marked `x-class: "close"`.
  const soul = {
    person: 'lienhart',
    hardened: false,
    accounts: {
      'old-church': { in_grace: true, burden: 1 },
      reformers: { in_grace: true, burden: 0 },
    },
    deeds: [],
    last_confession: '1495-04-12',
    last_communion: '1495-04-19',
  };
  deepStrictEqual(
    filterBySchema(soul, 'urn:atra:zero:record:soul', schemas, ALEX, { baseClass: 'blind', closeOwner: 'alex' }),
    { last_confession: '1495-04-12', last_communion: '1495-04-19' },
  );
  deepStrictEqual(
    filterBySchema(soul, 'urn:atra:zero:record:soul', schemas, NARRATOR, { baseClass: 'blind', closeOwner: 'alex' }),
    { last_confession: '1495-04-12', last_communion: '1495-04-19' },
  );
  strictEqual(
    filterBySchema(soul, 'urn:atra:zero:record:soul', schemas, BETH, { baseClass: 'blind', closeOwner: 'alex' }),
    undefined,
  );
  strictEqual(
    filterBySchema(soul, 'urn:atra:zero:record:soul', schemas, PREPARER, { baseClass: 'blind', closeOwner: 'alex' }),
    undefined,
  );
  deepStrictEqual(
    filterBySchema(soul, 'urn:atra:zero:record:soul', schemas, ALEX, {
      baseClass: 'blind',
      closeOwner: 'alex',
      opened: true,
    }),
    soul,
  );

  // 3. Root-level x-held schema (`urn:atra:zero:church:known`): withheld from narrator and player, kept for preparer.
  const known = { holder: 'priest', matter: 'oath' };
  strictEqual(filterBySchema(known, 'urn:atra:zero:church:known', schemas, NARRATOR, { baseClass: 'sealed' }), undefined);
  strictEqual(filterBySchema(known, 'urn:atra:zero:church:known', schemas, ALEX, { baseClass: 'sealed' }), undefined);
  deepStrictEqual(filterBySchema(known, 'urn:atra:zero:church:known', schemas, PREPARER, { baseClass: 'sealed' }), known);

  // 4. Nested array item and item-property x-class (`urn:atra:zero:episode:fight`).
  const fight = {
    fighters: [{ who: 'lienhart', profile: { style: 'dagger' }, memory: ['cut'] }],
    coming: [{ who: 'watchman', in_rounds: 2 }],
  };
  deepStrictEqual(
    filterBySchema(fight, 'urn:atra:zero:episode:fight', schemas, ALEX, { baseClass: 'patent' }),
    { fighters: [{ who: 'lienhart' }], coming: [] },
  );
  deepStrictEqual(
    filterBySchema(fight, 'urn:atra:zero:episode:fight', schemas, NARRATOR, { baseClass: 'patent' }),
    fight,
  );
});

test('Ruling #31: correction visibility carries no marks and shares frozen crowds only when all cite them', () => {
  const audMixedA = presentAudience([
    { who: 'lienhart', marks: ['within-call'] },
    { who: 'veit', marks: ['drunk'] },
    { crowd: 'the-steltz-drinkers' },
  ]);
  const audMixedB = presentAudience([
    { who: 'lienhart', marks: ['drunk'] },
    { who: 'veit', marks: ['within-call', 'drunk'] },
    { who: 'roder' },
    { crowd: 'the-steltz-drinkers' },
  ]);
  const audNoCrowd = presentAudience([{ who: 'veit', marks: ['drunk'] }]);

  // Mixed marks across citations are never combined or preserved on the correction.
  deepStrictEqual(
    correctionVisibility([
      { class: 'patent', audience: audMixedA },
      { class: 'patent', audience: audMixedB },
    ]),
    {
      class: 'patent',
      audience: { present: [{ who: 'lienhart' }, { who: 'veit' }, { crowd: 'the-steltz-drinkers' }] },
    },
  );
  // Single cited entry with marks still yields an unmarked correction audience.
  deepStrictEqual(correctionVisibility([{ class: 'patent', audience: audNoCrowd }]), {
    class: 'patent',
    audience: { present: [{ who: 'veit' }] },
  });
  // Crowd drops out unless every cited entry names it.
  deepStrictEqual(
    correctionVisibility([
      { class: 'patent', audience: audMixedA },
      { class: 'patent', audience: audNoCrowd },
    ]),
    { class: 'patent', audience: { present: [{ who: 'veit' }] } },
  );
  // Narrowings applied to cited entries before intersection.
  deepStrictEqual(
    correctionVisibility(
      [
        { seq: 1, class: 'patent', audience: audMixedA },
        { seq: 2, class: 'patent', audience: audMixedB },
      ],
      { narrowings: [{ seq: 3, entry: 1, to: ['veit'] }], asOf: 5 },
    ),
    { class: 'patent', audience: { present: [{ who: 'veit' }] } },
  );
  // Original cited audiences keep their own marks untouched.
  deepStrictEqual(audMixedA, {
    present: [
      { who: 'lienhart', marks: ['within-call'] },
      { who: 'veit', marks: ['drunk'] },
      { crowd: 'the-steltz-drinkers' },
    ],
  });

  // B10: close entries of two different players promote to sealed.
  deepStrictEqual(mostHiddenClass([{ close: 'alex' }, { close: 'beth' }]), 'sealed');
  deepStrictEqual(
    correctionVisibility([
      { class: { close: 'alex' }, audience: presentAudience([{ who: 'lienhart' }]) },
      { class: { close: 'beth' }, audience: presentAudience([{ who: 'veit' }]) },
    ]),
    { class: 'sealed', audience: { present: [] } },
  );

  // Citing any blind entry makes the correction blind with audience `{ none: true }`.
  deepStrictEqual(
    correctionVisibility([
      { class: 'patent', audience: audMixedA },
      { class: 'blind', audience: noAudience() },
    ]),
    { class: 'blind', audience: { none: true } },
  );

  // Landing intersection strips marks from `present` match.
  deepStrictEqual(intersectAudiences([audMixedA, landingAudience('lienhart')]), {
    present: [{ who: 'lienhart' }],
  });
  deepStrictEqual(intersectAudiences([landingAudience('lienhart'), landingAudience('veit')]), { none: true });
});

test('correction delivery checks every cited entry: mixed close+patent, preparer exclusions, partial openings, B10 and blind', () => {
  const baseBatch = buildBatch(
    emptyBook(genesis),
    [
      {
        kind: 'whispered',
        writer: 'narrator',
        class: { close: 'alex' },
        audience: presentAudience([{ who: 'lienhart' }]),
        fiction: { day: '1495-09-16', minute: 600 },
        payload: { player: 'alex', voice: 'sense', text: 'You smell smoke.' },
      },
      {
        kind: 'whispered',
        writer: 'narrator',
        class: { close: 'beth' },
        audience: presentAudience([{ who: 'veit' }]),
        fiction: { day: '1495-09-16', minute: 601 },
        payload: { player: 'beth', voice: 'sense', text: 'You hear footsteps.' },
      },
      {
        kind: 'shown',
        writer: 'narrator',
        class: 'patent',
        audience: presentAudience([{ who: 'veit', marks: ['drunk'] }]),
        fiction: { day: '1495-09-16', minute: 602 },
        payload: { text: 'Veit alone sees the pouch drop.' },
      },
      {
        kind: 'shown',
        writer: 'narrator',
        class: 'patent',
        audience: presentAudience([{ who: 'lienhart' }, { who: 'veit' }]),
        fiction: { day: '1495-09-16', minute: 603 },
        payload: { text: 'The bailiff enters.' },
      },
      {
        kind: 'return',
        writer: 'engine',
        class: 'sealed',
        audience: noAudience(),
        fiction: { day: '1495-09-16', minute: 604 },
        payload: { verb: 'choose', part: 'drawn', fields: { drawn: 'demand' } },
      },
      {
        kind: 'return',
        writer: 'engine',
        class: 'sealed',
        audience: noAudience(),
        fiction: { day: '1495-09-16', minute: 605 },
        payload: { verb: 'choose', part: 'drawn', fields: { drawn: 'respite' } },
      },
      {
        kind: 'world',
        writer: 'engine',
        class: 'blind',
        audience: noAudience(),
        fiction: { day: '1495-09-16' },
        key: ['z1', 'night', '1495-09-16'],
        payload: { what: 'night', fields: { drawn: 'quiet' } },
      },
      {
        kind: 'shown',
        writer: 'narrator',
        class: 'patent',
        audience: presentAudience([{ who: 'lienhart' }]),
        fiction: { day: '1495-09-16', minute: 606 },
        payload: { text: 'The priest raises his hand in absolution.' },
      },
    ],
    { ...context, request: TOKEN },
  );
  const [
    alexClose,
    bethClose,
    veitOnlyPatent,
    bothPatent,
    sealedChoiceA,
    sealedChoiceB,
    blindNight,
    confessionalShown,
  ] = baseBatch.entries.map((e) => JSON.parse(e.text) as BookEntry);
  const afterBase = (drafts: readonly EntryDraft[]): BookEntry[] =>
    buildBatch(baseBatch.head, drafts, { ...context, request: `${TOKEN}-corr` }).entries.map(
      (e) => JSON.parse(e.text) as BookEntry,
    );
  ok(
    alexClose &&
      bethClose &&
      veitOnlyPatent &&
      bothPatent &&
      sealedChoiceA &&
      sealedChoiceB &&
      blindNight &&
      confessionalShown,
  );

  const lookup = new Map([
    [alexClose.seq, { entry: alexClose }],
    [bethClose.seq, { entry: bethClose }],
    [veitOnlyPatent.seq, { entry: veitOnlyPatent }],
    [bothPatent.seq, { entry: bothPatent }],
    [sealedChoiceA.seq, { entry: sealedChoiceA }],
    [sealedChoiceB.seq, { entry: sealedChoiceB }],
    [blindNight.seq, { entry: blindNight }],
    [confessionalShown.seq, { entry: confessionalShown, options: { underConfessionalSeal: true } }],
  ]);

  // 1. Mixed close (Alex) + patent (Veit only): close class alone must NOT admit Alex!
  const mixedOutVis = correctionVisibility([alexClose, veitOnlyPatent]);
  deepStrictEqual(mixedOutVis, { class: { close: 'alex' }, audience: { present: [] } });
  const [corrMixedOut] = afterBase([
    {
      kind: 'correction',
      writer: 'steward',
      class: mixedOutVis.class,
      audience: mixedOutVis.audience,
      fiction: { day: '1495-09-16', minute: 610 },
      cites: [alexClose.seq, veitOnlyPatent.seq],
      payload: {
        does: 'clarify',
        concerns: [alexClose.seq, veitOnlyPatent.seq],
        speaks_of: { day: '1495-09-16' },
        text: 'Clarifying both moments.',
      },
    },
  ]);
  ok(corrMixedOut);
  strictEqual(canReadEntry(corrMixedOut, ALEX, { lookupEntry: lookup }), false);
  strictEqual(deliverEntry(corrMixedOut, ALEX, { lookupEntry: lookup, schemas }), undefined);
  strictEqual(canReadEntry(corrMixedOut, BETH, { lookupEntry: lookup }), false);
  strictEqual(canReadEntry(corrMixedOut, NARRATOR, { lookupEntry: lookup }), true);
  // Missing lookupEntry fails closed for non-engine readers.
  strictEqual(canReadEntry(corrMixedOut, NARRATOR), false);
  strictEqual(canReadEntry(corrMixedOut, ENGINE), true);

  // 2. Mixed close (Alex) + patent (both Lienhart and Veit): Alex CAN read until narrowing removes Lienhart.
  const mixedInVis = correctionVisibility([alexClose, bothPatent]);
  const [corrMixedIn] = afterBase([
    {
      kind: 'correction',
      writer: 'steward',
      class: mixedInVis.class,
      audience: mixedInVis.audience,
      fiction: { day: '1495-09-16', minute: 611 },
      cites: [alexClose.seq, bothPatent.seq],
      payload: {
        does: 'clarify',
        concerns: [alexClose.seq, bothPatent.seq],
        speaks_of: { day: '1495-09-16' },
        text: 'Clarifying the bailiff entrance.',
      },
    },
  ]);
  ok(corrMixedIn);
  strictEqual(canReadEntry(corrMixedIn, ALEX, { lookupEntry: lookup }), true);
  ok(deliverEntry(corrMixedIn, ALEX, { lookupEntry: lookup, schemas }));
  // After narrowing removes Lienhart from `bothPatent`, Alex loses access to the correction.
  const cutAlex: Narrowing[] = [{ seq: 20, entry: bothPatent.seq, to: ['veit'] }];
  strictEqual(canReadEntry(corrMixedIn, ALEX, { lookupEntry: lookup, narrowings: cutAlex, asOf: 25 }), false);

  // 3. Preparer exclusions propagate through citations (choose return, confessional seal).
  const [corrCitesChoose, corrCitesConfession, corrCitesReadable] = afterBase([
    {
      kind: 'correction',
      writer: 'steward',
      class: 'sealed',
      audience: noAudience(),
      fiction: { day: '1495-09-16', minute: 612 },
      cites: [bothPatent.seq, sealedChoiceA.seq],
      payload: {
        does: 'clarify',
        concerns: [bothPatent.seq, sealedChoiceA.seq],
        speaks_of: { day: '1495-09-16' },
        text: 'Clarifying a sealed choice.',
      },
    },
    {
      kind: 'correction',
      writer: 'steward',
      class: 'patent',
      audience: presentAudience([{ who: 'lienhart' }]),
      fiction: { day: '1495-09-16', minute: 613 },
      cites: [confessionalShown.seq],
      payload: {
        does: 'clarify',
        concerns: [confessionalShown.seq],
        speaks_of: { day: '1495-09-16' },
        text: 'Clarifying confession.',
      },
    },
    {
      kind: 'correction',
      writer: 'steward',
      class: 'patent',
      audience: presentAudience([{ who: 'veit' }]),
      fiction: { day: '1495-09-16', minute: 614 },
      cites: [veitOnlyPatent.seq, bothPatent.seq],
      payload: {
        does: 'clarify',
        concerns: [veitOnlyPatent.seq, bothPatent.seq],
        speaks_of: { day: '1495-09-16' },
        text: 'Clarifying two public passages.',
      },
    },
  ]);
  ok(corrCitesChoose && corrCitesConfession && corrCitesReadable);
  strictEqual(canReadEntry(corrCitesChoose, PREPARER, { lookupEntry: lookup }), false);
  strictEqual(canReadEntry(corrCitesConfession, PREPARER, { lookupEntry: lookup }), false);
  strictEqual(canReadEntry(corrCitesReadable, PREPARER, { lookupEntry: lookup }), true);
  ok(deliverEntry(corrCitesReadable, PREPARER, { lookupEntry: lookup, schemas }));

  // 4. Partial vs complete openings across multiple cited sealed entries.
  const [corrTwoSealed] = afterBase([
    {
      kind: 'correction',
      writer: 'steward',
      class: 'sealed',
      audience: noAudience(),
      fiction: { day: '1495-09-16', minute: 615 },
      cites: [sealedChoiceA.seq, sealedChoiceB.seq],
      payload: {
        does: 'clarify',
        concerns: [sealedChoiceA.seq, sealedChoiceB.seq],
        speaks_of: { day: '1495-09-16' },
        text: 'Clarifying two sealed choices.',
      },
    },
  ]);
  ok(corrTwoSealed);
  // The correction's own `opened: true` is NOT evidence that its cited choices opened.
  strictEqual(canReadEntry(corrTwoSealed, ALEX, { lookupEntry: lookup, opened: true }), false);
  strictEqual(deliverEntry(corrTwoSealed, ALEX, { lookupEntry: lookup, opened: true, schemas }), undefined);
  // Only sealedChoiceA is opened -> withheld from Alex.
  strictEqual(
    canReadEntry(corrTwoSealed, ALEX, {
      lookupEntry: lookup,
      opened: true,
      entryOpened: (seq) => seq === sealedChoiceA.seq,
    }),
    false,
  );
  // Mismatched sequence in lookupEntry (mapping sealedChoiceB.seq to sealedChoiceA) must fail closed.
  const mismatchedLookup = new Map([
    [sealedChoiceA.seq, { entry: sealedChoiceA }],
    [sealedChoiceB.seq, { entry: sealedChoiceA }],
  ]);
  strictEqual(
    canReadEntry(corrTwoSealed, ALEX, {
      lookupEntry: mismatchedLookup,
      opened: true,
      entryOpened: (seq) => seq === sealedChoiceA.seq,
    }),
    false,
  );
  strictEqual(
    deliverEntry(corrTwoSealed, ALEX, {
      lookupEntry: mismatchedLookup,
      opened: true,
      entryOpened: (seq) => seq === sealedChoiceA.seq,
      schemas,
    }),
    undefined,
  );
  // Both sealedChoiceA and sealedChoiceB independently opened via entryOpened -> admitted and delivered.
  strictEqual(
    canReadEntry(corrTwoSealed, ALEX, {
      lookupEntry: lookup,
      opened: true,
      entryOpened: (seq) => seq === sealedChoiceA.seq || seq === sealedChoiceB.seq,
    }),
    true,
  );
  ok(
    deliverEntry(corrTwoSealed, ALEX, {
      lookupEntry: lookup,
      opened: true,
      entryOpened: (seq) => seq === sealedChoiceA.seq || seq === sealedChoiceB.seq,
      schemas,
    }),
  );
  // Both citations independently opened via per-entry options -> admitted and delivered.
  const bothOpenedLookup = new Map([
    [sealedChoiceA.seq, { entry: sealedChoiceA, options: { opened: true } }],
    [sealedChoiceB.seq, { entry: sealedChoiceB, options: { opened: true } }],
  ]);
  strictEqual(canReadEntry(corrTwoSealed, ALEX, { lookupEntry: bothOpenedLookup, opened: true }), true);
  ok(deliverEntry(corrTwoSealed, ALEX, { lookupEntry: bothOpenedLookup, opened: true, schemas }));

  // 5. B10 cross-player (Alex close + Beth close -> sealed) and blind citation.
  const b10Vis = correctionVisibility([alexClose, bethClose]);
  strictEqual(b10Vis.class, 'sealed');
  const [corrB10, corrBlind] = afterBase([
    {
      kind: 'correction',
      writer: 'steward',
      class: b10Vis.class,
      audience: b10Vis.audience,
      fiction: { day: '1495-09-16', minute: 616 },
      cites: [alexClose.seq, bethClose.seq],
      payload: {
        does: 'clarify',
        concerns: [alexClose.seq, bethClose.seq],
        speaks_of: { day: '1495-09-16' },
        text: 'Cross-player correction.',
      },
    },
    {
      kind: 'correction',
      writer: 'steward',
      class: 'blind',
      audience: noAudience(),
      fiction: { day: '1495-09-16', minute: 617 },
      key: ['z1', 'correction', '1', 'tok-blind'],
      cites: [blindNight.seq],
      payload: {
        does: 'clarify',
        concerns: [blindNight.seq],
        speaks_of: { day: '1495-09-16' },
        text: 'Clarifying a blind night.',
      },
    },
  ]);
  ok(corrB10 && corrBlind);
  strictEqual(canReadEntry(corrB10, ALEX, { lookupEntry: lookup }), false);
  strictEqual(canReadEntry(corrB10, BETH, { lookupEntry: lookup }), false);
  strictEqual(canReadEntry(corrB10, NARRATOR, { lookupEntry: lookup }), true);
  strictEqual(canReadEntry(corrBlind, NARRATOR, { lookupEntry: lookup }), false);
  strictEqual(canReadEntry(corrBlind, PREPARER, { lookupEntry: lookup }), false);
  strictEqual(canReadEntry(corrBlind, ALEX, { lookupEntry: lookup }), false);
  strictEqual(canReadEntry(corrBlind, ENGINE, { lookupEntry: lookup }), true);

  // A narrowing names the entry it narrows even when `cites` and `concerns` don't: its
  // reader must be able to read that entry too (Part 1, section 10; M1.9's finding 4).
  const narrowing = (entry: number, to: string[]): EntryDraft => ({
    kind: 'correction',
    writer: 'steward',
    class: 'patent',
    audience: presentAudience([{ who: 'veit' }]),
    fiction: { day: '1495-09-16', minute: 618 },
    payload: { does: 'narrow', concerns: [], speaks_of: { day: '1495-09-16' }, text: 'Fewer were there.', narrows: { entry, to } },
  });
  const [narrowsHidden, narrowsShared] = afterBase([narrowing(alexClose.seq, ['lienhart']), narrowing(bothPatent.seq, ['veit'])]);
  ok(narrowsHidden && narrowsShared);
  strictEqual(canReadEntry(narrowsHidden, BETH, { lookupEntry: lookup }), false);
  strictEqual(canReadEntry(narrowsShared, BETH, { lookupEntry: lookup }), true);

  // So with what its facts cite (Part 8, section 37; M1.F1.3, G3).
  const amending = (cites: number[]): typeof narrowsShared => ({
    ...narrowsShared,
    payload: { does: 'amend', concerns: [], speaks_of: { day: '1495-09-16' }, text: 'It was so.', writes: [{ cites: [bothPatent.seq] }, { cites }] },
  });
  const [factHidden, factShared] = [amending([alexClose.seq]), amending([])];
  strictEqual(canReadEntry(factHidden, BETH, { lookupEntry: lookup }), false);
  strictEqual(canReadEntry(factShared, BETH, { lookupEntry: lookup }), true);
});

test('edge cases: heart/call/whispered/aside for preparer, empty patent audience, landing narrowing', () => {
  const [aside, whispered, callEntry, heartRet, emptyShown] = buildEntries([
    {
      kind: 'aside',
      writer: 'relay',
      class: { close: 'alex' },
      audience: noAudience(),
      fiction: { day: '1495-09-16', minute: 600 },
      payload: { from: 'player', player: 'alex', text: 'Quick rule check?' },
    },
    {
      kind: 'whispered',
      writer: 'narrator',
      class: { close: 'alex' },
      audience: presentAudience([{ who: 'lienhart' }]),
      fiction: { day: '1495-09-16', minute: 601 },
      payload: { player: 'alex', text: 'Your training catches the seal.', voice: 'training' },
    },
    {
      kind: 'call',
      writer: 'narrator',
      class: 'sealed',
      audience: noAudience(),
      fiction: { day: '1495-09-16', minute: 602 },
      key: ['z1', 'ask', '1'],
      payload: { verb: 'ask', fields: { about: 'price' } },
    },
    {
      kind: 'return',
      writer: 'engine',
      class: 'sealed',
      audience: noAudience(),
      fiction: { day: '1495-09-16', minute: 603 },
      payload: { verb: 'heart', part: 'result', fields: { consent: 'full' } },
    },
    {
      kind: 'shown',
      writer: 'narrator',
      class: 'patent',
      audience: presentAudience([]),
      fiction: { day: '1495-09-16', minute: 604 },
      payload: { text: 'An empty room grows cold.' },
    },
  ]);
  ok(aside && whispered && callEntry && heartRet && emptyShown);

  // Preparer never receives whispered, aside, call, or heart return (even with surface context).
  strictEqual(canReadEntry(whispered, PREPARER, { preparerSurface: 'reckoning' }), false);
  strictEqual(canReadEntry(aside, PREPARER, { preparerSurface: 'reckoning' }), false);
  strictEqual(canReadEntry(callEntry, PREPARER, { preparerSurface: 'reckoning' }), false);
  strictEqual(canReadEntry(heartRet, PREPARER, { preparerSurface: 'reckoning' }), false);
  strictEqual(canReadEntry(heartRet, PREPARER, { preparerSurface: 'human-layer-draw' }), false);

  // Empty patent audience goes to no player, but still to narrator and preparer.
  strictEqual(canReadEntry(emptyShown, ALEX), false);
  strictEqual(canReadEntry(emptyShown, BETH), false);
  strictEqual(canReadEntry(emptyShown, NARRATOR), true);
  strictEqual(canReadEntry(emptyShown, PREPARER), true);

  // Landing narrowing & non-forward narrowing ignored.
  strictEqual(isValidNarrowing(landingAudience('lienhart'), ['lienhart']), true);
  strictEqual(isValidNarrowing(landingAudience('lienhart'), ['veit']), false);
  deepStrictEqual(narrowAudience(landingAudience('lienhart'), ['lienhart']), { landing: { to: 'lienhart' } });
  deepStrictEqual(narrowAudience(landingAudience('lienhart'), []), { none: true });
  deepStrictEqual(
    effectiveAudience(5, landingAudience('lienhart'), [{ seq: 4, entry: 5, to: [] }], 10),
    { landing: { to: 'lienhart' } },
  );
});

test('a close entry is withheld from its player only by a narrowing that takes his character out (M1.13)', () => {
  const cy = { role: 'player', player: 'cy', character: 'dorle' } as const;
  const base = { batch: 1, writer: 'narrator', fiction: { day: '1495-10-17' }, written: '2026-12-05T06:00:00Z', prev: '0'.repeat(64) } as const;
  const whisper: BookEntry = { ...base, seq: 1, kind: 'whispered', class: { close: 'cy' },
    audience: { present: [{ who: 'dorle' }, { who: 'lienhart' }] }, payload: { player: 'cy', voice: 'sense', text: 'x' } };
  const aside: BookEntry = { ...base, seq: 2, kind: 'aside', class: { close: 'cy' }, audience: { none: true },
    payload: { player: 'cy', text: 'y' } };
  const read = (entry: BookEntry, narrowings: readonly Narrowing[], asOf: number): boolean =>
    canReadEntry(entry, cy, { narrowings, asOf });
  // Narrowed to someone else: withheld from the cut on, never before it.
  const away: Narrowing[] = [{ seq: 5, entry: 1, to: ['lienhart'] }];
  strictEqual(read(whisper, away, 4), true);
  strictEqual(read(whisper, away, 5), false);
  // Narrowed but keeping him: still his.
  strictEqual(read(whisper, [{ seq: 5, entry: 1, to: ['dorle'] }], 9), true);
  // An aside names no audience, so a narrowing to no one takes nobody out of it.
  strictEqual(read(aside, [{ seq: 5, entry: 2, to: [] }], 9), true);
  // Another player never reads it, narrowed or not.
  strictEqual(canReadEntry(whisper, { role: 'player', player: 'alex', character: 'lienhart' }, { narrowings: [], asOf: 9 }), false);
});
