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

test('narrowing preserves marks, never widens, and applies going forward only', () => {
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
      audience: presentAudience([{ who: 'lienhart' }, { who: 'veit', marks: ['drunk'] }]),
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
      audience: presentAudience([{ who: 'veit', marks: ['drunk'] }]),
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
  strictEqual(deliverEntry(shown, ALEX, { narrowings, asOf: 3 }), undefined);
  const delivered = deliverEntry(shown, BETH, { narrowings, asOf: 3 });
  ok(delivered);
  deepStrictEqual(delivered.audience, { present: [{ who: 'veit', marks: ['drunk'] }] });
  strictEqual('prev' in delivered, false);
  strictEqual('written' in delivered, false);
  strictEqual('request' in delivered, false);
});

test('reader matrix across patent, close, sealed, blind, preparer exclusions and confessional seal', () => {
  const [said, speech, shown, chooseRet, rollRet, prep, blindNight] = buildEntries([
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
        part: 'choice',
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
        part: 'result',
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
  ]);
  ok(said && speech && shown && chooseRet && rollRet && prep && blindNight);

  // Close: own player, narrator, engine, and playing steward only; never another player or preparer.
  strictEqual(canReadEntry(said, ALEX), true);
  strictEqual(canReadEntry(said, BETH), false);
  strictEqual(canReadEntry(said, NARRATOR), true);
  strictEqual(canReadEntry(said, PREPARER), false);
  strictEqual(canReadEntry(said, STEWARD_PLAYING), true);
  strictEqual(canReadEntry(said, STEWARD_ONLY), false);
  strictEqual(canReadEntry(said, ENGINE), true);

  // Patent speech: both players in audience, narrator, preparer (not under seal).
  strictEqual(canReadEntry(speech, ALEX), true);
  strictEqual(canReadEntry(speech, BETH), true);
  strictEqual(canReadEntry(speech, PREPARER), true);
  strictEqual(canReadEntry(speech, PREPARER, { underConfessionalSeal: true }), false);

  // Confessional seal blocks preparer unless shown is marked `outside: true`.
  strictEqual(canReadEntry(shown, PREPARER, { underConfessionalSeal: true }), false);
  const shownOutside: BookEntry = { ...shown, payload: { text: 'Bells ring outside.', outside: true } };
  strictEqual(canReadEntry(shownOutside, PREPARER, { underConfessionalSeal: true }), true);

  // Sealed choose return: narrator sees it, preparer NEVER sees choose/heart returns, player only when opened.
  strictEqual(canReadEntry(chooseRet, NARRATOR), true);
  strictEqual(canReadEntry(chooseRet, PREPARER), false);
  strictEqual(canReadEntry(chooseRet, ALEX), false);
  strictEqual(canReadEntry(chooseRet, ALEX, { opened: true }), true);

  // Sealed roll return & prepared: preparer reads both; narrator sees roll return without held weights.
  strictEqual(canReadEntry(rollRet, PREPARER), true);
  strictEqual(canReadEntry(prep, PREPARER), true);
  strictEqual(canReadEntry(prep, ALEX), false);

  // Blind: engine only, or player/steward when opened; never narrator or preparer.
  strictEqual(canReadEntry(blindNight, ENGINE), true);
  strictEqual(canReadEntry(blindNight, NARRATOR), false);
  strictEqual(canReadEntry(blindNight, PREPARER), false);
  strictEqual(canReadEntry(blindNight, ALEX), false);
  strictEqual(canReadEntry(blindNight, ALEX, { opened: true }), true);
  strictEqual(canReadEntry(blindNight, STEWARD_ONLY, { opened: true }), true);

  // Delivery strips `x-held` weights in `inputs.draw.weights` for narrator, keeps them for preparer and engine.
  const toNarrator = deliverEntry(rollRet, NARRATOR, { schemas });
  const toPreparer = deliverEntry(rollRet, PREPARER, { schemas });
  const toEngine = deliverEntry(rollRet, ENGINE, { schemas });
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

test('per-field x-class and x-held filtering on real specification record schemas', () => {
  // 1. Strange matter: patent base + x-held errands + x-class sealed history + x-class blind truth.
  const matter = {
    handle: 'summer-knocking',
    errands: ['fetch-ash'],
    history: ['1490: first heard'],
    truth: 'a restless spirit',
  };
  deepStrictEqual(
    filterBySchema(matter, 'urn:atra:zero:record:strange-matter', schemas, ALEX, { baseClass: 'patent' }),
    { handle: 'summer-knocking' },
  );
  deepStrictEqual(
    filterBySchema(matter, 'urn:atra:zero:record:strange-matter', schemas, NARRATOR, { baseClass: 'patent' }),
    { handle: 'summer-knocking', history: ['1490: first heard'] },
  );
  deepStrictEqual(
    filterBySchema(matter, 'urn:atra:zero:record:strange-matter', schemas, PREPARER, { baseClass: 'patent' }),
    { handle: 'summer-knocking', errands: ['fetch-ash'], history: ['1490: first heard'] },
  );
  deepStrictEqual(
    filterBySchema(matter, 'urn:atra:zero:record:strange-matter', schemas, ENGINE, { baseClass: 'patent' }),
    matter,
  );
  // When a delivery rule explicitly releases held fields to the narrator:
  deepStrictEqual(
    filterBySchema(matter, 'urn:atra:zero:record:strange-matter', schemas, NARRATOR, {
      baseClass: 'patent',
      deliverHeldToNarrator: (path) => path === '/errands',
    }),
    { handle: 'summer-knocking', errands: ['fetch-ash'], history: ['1490: first heard'] },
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

test('correction visibility takes the most hidden class and the shared audience', () => {
  const audAB = presentAudience([{ who: 'lienhart' }, { who: 'veit', marks: ['drunk'] }]);
  const audBC = presentAudience([{ who: 'veit' }, { who: 'roder' }]);

  deepStrictEqual(
    correctionVisibility([
      { class: 'patent', audience: audAB },
      { class: 'patent', audience: audBC },
    ]),
    { class: 'patent', audience: { present: [{ who: 'veit', marks: ['drunk'] }] } },
  );

  deepStrictEqual(
    correctionVisibility([
      { class: 'patent', audience: audAB },
      { class: { close: 'alex' }, audience: presentAudience([{ who: 'lienhart' }]) },
    ]),
    { class: { close: 'alex' }, audience: { present: [{ who: 'lienhart' }] } },
  );

  // Close entries of two different players promote to sealed.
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
      { class: 'patent', audience: audAB },
      { class: 'blind', audience: noAudience() },
    ]),
    { class: 'blind', audience: { none: true } },
  );

  // Landing intersection.
  deepStrictEqual(intersectAudiences([audAB, landingAudience('lienhart')]), {
    present: [{ who: 'lienhart' }],
  });
  deepStrictEqual(intersectAudiences([landingAudience('lienhart'), landingAudience('veit')]), { none: true });
});

test('edge cases: heart/call/whispered/aside for preparer, empty patent audience, landing narrowing, contentSchema, selective opening', () => {
  const [aside, whispered, callEntry, heartRet, emptyShown, prepMatter] = buildEntries([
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
      payload: { verb: 'heart', part: 'verdict', fields: { consent: 'full' } },
    },
    {
      kind: 'shown',
      writer: 'narrator',
      class: 'patent',
      audience: presentAudience([]),
      fiction: { day: '1495-09-16', minute: 604 },
      payload: { text: 'An empty room grows cold.' },
    },
    {
      kind: 'prepared',
      writer: 'preparer',
      class: 'sealed',
      audience: noAudience(),
      fiction: { day: '1495-09-16' },
      payload: {
        what: 'strange-matter',
        record: {
          handle: 'summer-knocking',
          errands: ['fetch-ash'],
          history: ['1490: first heard'],
          truth: 'a restless spirit',
        },
      },
    },
  ]);
  ok(whispered && aside && callEntry && heartRet && emptyShown && prepMatter);

  // Preparer never receives whispered, aside, call, or heart return.
  strictEqual(canReadEntry(whispered, PREPARER), false);
  strictEqual(canReadEntry(aside, PREPARER), false);
  strictEqual(canReadEntry(callEntry, PREPARER), false);
  strictEqual(canReadEntry(heartRet, PREPARER), false);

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

  // deliverEntry with contentSchema strips x-held and x-class: blind for narrator on prepared entry.
  const toNarrator = deliverEntry(prepMatter, NARRATOR, {
    schemas,
    contentSchema: { property: 'record', schemaId: 'urn:atra:zero:record:strange-matter', baseClass: 'patent' },
  });
  ok(toNarrator);
  deepStrictEqual(toNarrator.payload.record, {
    handle: 'summer-knocking',
    history: ['1490: first heard'],
  });

  // Selective opening: sealed opens to player while blind stays hidden.
  deepStrictEqual(
    filterBySchema(
      { handle: 'summer-knocking', errands: ['fetch-ash'], history: ['1490: first heard'], truth: 'a restless spirit' },
      'urn:atra:zero:record:strange-matter',
      schemas,
      ALEX,
      { baseClass: 'patent', opened: (_path, cls) => cls === 'sealed' },
    ),
    { handle: 'summer-knocking', errands: ['fetch-ash'], history: ['1490: first heard'] },
  );
});
