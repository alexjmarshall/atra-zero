// Views, cache identity and round 1 records: Part 1, sections 10, 13 and 14;
// Part 6, section 4; Part 7, P7-I11; Part 8, section 9 (step 4) and section 10;
// The Sheet Zero, section 3 (bond states).
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildBatch, emptyBook, type BatchContext, type EntryDraft } from '../../src/core/book.ts';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import type { StoredEntry } from '../../src/core/ports/store.ts';
import {
  activeRecords,
  buildRecordsView,
  cachedRecordsView,
  computeBondSecurityPledge,
  computeBondState,
  isRecordActive,
  lookupRecord,
  recordForReader,
  RecordViewError,
  type BondEvent,
  type RecordsView,
} from '../../src/core/records.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { assertViewStamp, sameViewStamp, viewBytes, ViewCache, type ViewStamp } from '../../src/core/views.ts';

const schemas = new SchemaSet(
  JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle,
);
const genesis = canonicalJson({ campaign: 'views-test' });
const context: BatchContext = { written: '2026-12-04T18:35:00Z', secrets: conformanceSecrets(), schemas };
const DAY = { day: '1495-09-16' };

function prepared(
  what: string,
  record: { readonly [field: string]: Json },
  extra: { readonly known_to?: Json } = {},
): EntryDraft {
  return {
    kind: 'prepared',
    writer: 'preparer',
    class: 'sealed',
    audience: { none: true },
    fiction: DAY,
    payload: { what, record, ...extra },
  };
}

function voidCorrection(
  concerns: readonly number[],
  voids: readonly { readonly record: string; readonly why: string }[],
  text = 'Withdrawn from the reckoning.',
): EntryDraft {
  return {
    kind: 'correction',
    writer: 'steward',
    class: 'sealed',
    audience: { none: true },
    fiction: DAY,
    payload: {
      does: 'amend',
      concerns: [...concerns],
      speaks_of: DAY,
      text,
      voids: [...voids],
    },
  };
}

function buildBook(batches: readonly (readonly EntryDraft[])[]): StoredEntry[] {
  let head = emptyBook(genesis);
  const all: StoredEntry[] = [];
  for (const drafts of batches) {
    const batch = buildBatch(head, drafts, context);
    all.push(...batch.entries);
    head = batch.head;
  }
  return all;
}

const sampleRegistrationDrafts = (bondSeq: number, deathSeq: number): EntryDraft[] => [
  prepared('community', { handle: 'strassburg', names: ['Strassburg'], kind: 'town' }),
  prepared('place', {
    handle: 'zeller-shop',
    names: ["Zeller's printshop", 'the shop'],
    kind: 'workshop',
    community: 'strassburg',
    description: 'Presses and ink.',
  }),
  prepared('household', {
    handle: 'house-zeller',
    head: 'lienhart',
    home: 'zeller-shop',
    members: [
      { who: 'lienhart', place: 'head' },
      { who: 'dorle', place: 'wife' },
    ],
    keeps_book: true,
  }),
  prepared('person', {
    handle: 'lienhart',
    names: ['Lienhart Zeller'],
    sex: 'man',
    estate: 'master-craftsman',
    home: 'zeller-shop',
    household: 'house-zeller',
    communities: ['strassburg'],
    private_secret: 'Fears the second fount is pledged.',
  }),
  prepared(
    'thing',
    {
      handle: 'second-fount',
      names: ['the second fount', 'the small type'],
      where: { at: 'zeller-shop' },
      contents: { fact: 'Cast in Basel.' },
    },
    { known_to: ['house-zeller'] },
  ),
  prepared('affair', {
    handle: 'gerbott-debt',
    about: 'Gerbott calls in the paper debt.',
    parties: ['lienhart'],
    source: 'Kit N1',
    band: 1,
    scale: 'plain',
    ends: 'Paid or distrained.',
  }),
  prepared('dated-entry', {
    kind: 'act',
    affair: 'gerbott-debt',
    when: { day: '1495-09-29' },
    who: 'lienhart',
    prose: 'Michaelmas payment day.',
    options: [
      {
        act: 'He waits a week.',
        weights: { default: 2 },
        effect: { nothing: true },
      },
    ],
  }),
  prepared(
    'unknown',
    {
      question: 'Where did Roder leave the small type?',
      as: 'a human fact',
      options: [
        { answer: 'In the shop.', weight: 2 },
        { answer: 'Pledged to Gerbott.', weight: 1 },
      ],
      moment: 'registration',
      reads: [],
      layer: 'human',
    },
    { known_to: { by_answer: [['house-zeller'], ['house-zeller', 'lienhart']] } },
  ),
  prepared(
    'bond',
    {
      id: bondSeq,
      bound: ['lienhart'],
      to: ['house-zeller'],
      what: { sum: { amount: 4, coin: 'fl' } },
      for: 'loan',
      term: { day: '1495-09-29' },
      rung: 'faith',
      origin: bondSeq,
      events: [
        { seq: bondSeq, what: 'struck' },
        { seq: bondSeq, what: 'imposed', by: bondSeq, pledge: 'second-fount' },
      ],
    },
    { known_to: ['lienhart', 'house-zeller'] },
  ),
  prepared('death', {
    who: 'hans-zeller',
    when: { day: '1494-08-01' },
    where: 'zeller-shop',
    how: 'of-sickness',
    body: 'carried-home',
    writer: deathSeq,
  }),
];

test('ViewCache hits only when generation, lastSeq and release all match', () => {
  const cache = new ViewCache<{ readonly count: number }>();
  const s1: ViewStamp = { generation: 1, lastSeq: 10, release: '0.1.0' };
  let builds = 0;
  const build = (n: number) => () => {
    builds += 1;
    return { count: n };
  };

  const r1 = cache.resolve(s1, build(1));
  strictEqual(r1.hit, false);
  strictEqual(builds, 1);
  deepStrictEqual(cache.stamp(), s1);

  // Exact match: cache hit, rebuild not called.
  const r2 = cache.resolve({ generation: 1, lastSeq: 10, release: '0.1.0' }, build(999));
  strictEqual(r2.hit, true);
  strictEqual(builds, 1);
  deepStrictEqual(r2.value, { count: 1 });
  strictEqual(r2.bytes, r1.bytes);

  // Different generation: miss even though lastSeq and release match (Part 8, section 10).
  strictEqual(cache.get({ generation: 2, lastSeq: 10, release: '0.1.0' }), undefined);
  const rGen = cache.resolve({ generation: 2, lastSeq: 10, release: '0.1.0' }, build(2));
  strictEqual(rGen.hit, false);
  strictEqual(builds, 2);

  // Different lastSeq: miss.
  strictEqual(cache.get({ generation: 2, lastSeq: 11, release: '0.1.0' }), undefined);
  const rSeq = cache.resolve({ generation: 2, lastSeq: 11, release: '0.1.0' }, build(3));
  strictEqual(rSeq.hit, false);
  strictEqual(builds, 3);

  // Different release: miss.
  strictEqual(cache.get({ generation: 2, lastSeq: 11, release: '0.2.0' }), undefined);
  const rRel = cache.resolve({ generation: 2, lastSeq: 11, release: '0.2.0' }, build(4));
  strictEqual(rRel.hit, false);
  strictEqual(builds, 4);

  cache.invalidate();
  strictEqual(cache.stamp(), undefined);
  strictEqual(cache.get({ generation: 2, lastSeq: 11, release: '0.2.0' }), undefined);
});

test('ViewCache validates stamps, isolates caller mutations, and detects stale cache on verify', () => {
  throws(() => assertViewStamp({ generation: 0, lastSeq: 0, release: '0.1.0' }), RangeError);
  throws(() => assertViewStamp({ generation: 1, lastSeq: -1, release: '0.1.0' }), RangeError);
  throws(() => assertViewStamp({ generation: 1, lastSeq: 0, release: '' }), RangeError);
  strictEqual(
    sameViewStamp({ generation: 1, lastSeq: 2, release: 'a' }, { generation: 1, lastSeq: 2, release: 'a' }),
    true,
  );
  strictEqual(
    sameViewStamp({ generation: 1, lastSeq: 2, release: 'a' }, { generation: 2, lastSeq: 2, release: 'a' }),
    false,
  );

  const cache = new ViewCache<{ items: string[] }>();
  const stamp: ViewStamp = { generation: 1, lastSeq: 3, release: '0.1.0' };
  const initial = cache.resolve(stamp, () => ({ items: ['a', 'b'] }));
  initial.value.items.push('poisoned');
  const readBack = cache.get(stamp);
  deepStrictEqual(readBack, { items: ['a', 'b'] });

  // Matching rebuild verifies true.
  const okCheck = cache.verify(stamp, () => ({ items: ['a', 'b'] }));
  strictEqual(okCheck.match, true);
  strictEqual(okCheck.cachedBytes, okCheck.rebuiltBytes);

  // Disagreeing rebuild reports cache wrong and replaces cache with rebuild (Part 1, section 13).
  const badCheck = cache.verify(stamp, () => ({ items: ['a', 'b', 'c'] }));
  strictEqual(badCheck.match, false);
  strictEqual(badCheck.cachedBytes, viewBytes({ items: ['a', 'b'] }));
  strictEqual(badCheck.rebuiltBytes, viewBytes({ items: ['a', 'b', 'c'] }));
  deepStrictEqual(cache.get(stamp), { items: ['a', 'b', 'c'] });
});

test('buildRecordsView computes all round 1 prepared records and rebuilds to identical canonical bytes', () => {
  const entries = buildBook([sampleRegistrationDrafts(9, 10)]);
  const view = buildRecordsView(entries, { schemas });

  strictEqual(view.lastSeq, 10);
  ok(view.communities.strassburg);
  ok(view.places['zeller-shop']);
  ok(view.households['house-zeller']);
  ok(view.people.lienhart);
  ok(view.things['second-fount']);
  deepStrictEqual(view.things['second-fount'].known_to, ['house-zeller']);
  ok(view.affairs['gerbott-debt']);

  // Sequence-identified records carry id equal to their registration entry seq.
  strictEqual(view.datedEntries['7']?.record.id, 7);
  strictEqual(view.unknowns['8']?.record.id, 8);
  deepStrictEqual(view.unknowns['8']?.known_to, { by_answer: [['house-zeller'], ['house-zeller', 'lienhart']] });
  strictEqual(view.bonds['9']?.record.state, 'binding');
  deepStrictEqual(view.bonds['9']?.record.security, { pledge: 'second-fount' });
  strictEqual(view.deaths['10']?.record.who, 'hans-zeller');

  // Lookup by handle or string id works across every bucket.
  strictEqual(lookupRecord(view, 'lienhart')?.kind, 'person');
  strictEqual(lookupRecord(view, '9')?.kind, 'bond');
  strictEqual(lookupRecord(view, '10')?.kind, 'death');
  strictEqual(lookupRecord(view, 'missing'), undefined);

  // Throw away cache and rebuild: canonical bytes match byte for byte (Part 1, section 13; P7-I11).
  const cache = new ViewCache<RecordsView>();
  const stamp: ViewStamp = { generation: 1, lastSeq: 10, release: '0.1.0' };
  const first = cachedRecordsView(cache, stamp, entries, { schemas });
  strictEqual(first.hit, false);
  const second = cachedRecordsView(cache, stamp, entries, { schemas });
  strictEqual(second.hit, true);
  strictEqual(second.bytes, first.bytes);

  const rebuilt = buildRecordsView(entries, { schemas });
  strictEqual(viewBytes(rebuilt), first.bytes);

  // Stamp whose lastSeq disagrees with book head is refused rather than caching a partial view.
  throws(
    () => cachedRecordsView(new ViewCache<RecordsView>(), { generation: 1, lastSeq: 11, release: '0.1.0' }, entries),
    RangeError,
  );
});

test('voiding corrections withdraw records going forward while keeping their history', () => {
  const entries = buildBook([
    sampleRegistrationDrafts(9, 10),
    [
      voidCorrection(
        [6, 9, 10],
        [
          { record: 'gerbott-debt', why: 'entered under the wrong affair' },
          { record: '9', why: 'duplicate bond' },
          { record: '10', why: 'Hans was still alive on that day' },
          { record: 'not-a-round1-record', why: 'ignored safely in M1' },
        ],
      ),
    ],
    // A second void on an already-voided record keeps the first void's seq and reason.
    [voidCorrection([9], [{ record: '9', why: 'second void should not overwrite first' }])],
    // After the earlier death was voided, a corrected death for the same person is admitted.
    [
      prepared('death', {
        who: 'hans-zeller',
        when: { day: '1494-08-05' },
        where: 'zeller-shop',
        how: 'of-sickness',
        body: 'carried-home',
        writer: 13,
      }),
    ],
  ]);

  // As of seq 10 (before the correction): all three records are still active.
  const before = buildRecordsView(entries, { asOf: 10, schemas });
  strictEqual(before.lastSeq, 10);
  strictEqual(isRecordActive(before.affairs['gerbott-debt']!), true);
  strictEqual(isRecordActive(before.bonds['9']!), true);
  strictEqual(isRecordActive(before.deaths['10']!), true);
  strictEqual(activeRecords(before.bonds).length, 1);

  // Full view (seq 13): voided records stay in the view with their record and void marker.
  const after = buildRecordsView(entries, { schemas });
  strictEqual(after.lastSeq, 13);
  strictEqual(isRecordActive(after.affairs['gerbott-debt']!), false);
  deepStrictEqual(after.affairs['gerbott-debt']?.voided, { seq: 11, why: 'entered under the wrong affair' });
  strictEqual(after.affairs['gerbott-debt']?.record.about, 'Gerbott calls in the paper debt.');

  deepStrictEqual(after.bonds['9']?.voided, { seq: 11, why: 'duplicate bond' });
  strictEqual(activeRecords(after.bonds).length, 0);

  deepStrictEqual(after.deaths['10']?.voided, { seq: 11, why: 'Hans was still alive on that day' });
  strictEqual(isRecordActive(after.deaths['13']!), true);
  deepStrictEqual(
    activeRecords(after.deaths).map((d) => d.key),
    ['13'],
  );
});

test('computeBondState and computeBondSecurityPledge follow The Sheet Zero and Part 9 A61', () => {
  const ev = (what: string, extra: Partial<BondEvent> = {}): BondEvent => ({ seq: 1, what, ...extra });

  strictEqual(computeBondState([ev('offered')]), 'offered');
  strictEqual(computeBondState([ev('claimed')]), 'claimed');
  strictEqual(computeBondState([ev('claimed'), ev('owned')]), 'binding');
  strictEqual(computeBondState([ev('voidable')]), 'voidable');
  strictEqual(computeBondState([ev('voidable'), ev('ratified')]), 'binding');
  strictEqual(computeBondState([ev('voidable'), ev('disowned')]), 'ended');

  // Conditional stays conditional until condition-met.
  strictEqual(computeBondState([ev('struck')], 'conditional'), 'conditional');
  strictEqual(computeBondState([ev('struck'), ev('condition-met')], 'conditional'), 'binding');

  // Breaches, denials, part-performance and new terms never end a bond.
  strictEqual(
    computeBondState([ev('struck'), ev('part-performed'), ev('new-term'), ev('denied'), ev('breached')]),
    'binding',
  );

  // Stays, commutations, substitutions and assignments suspend; stay-lifted restores prior state.
  strictEqual(computeBondState([ev('struck'), ev('stayed')]), 'suspended');
  strictEqual(computeBondState([ev('struck'), ev('stayed'), ev('stay-lifted')]), 'binding');
  strictEqual(computeBondState([ev('struck'), ev('commuted')]), 'suspended');
  strictEqual(computeBondState([ev('struck'), ev('substituted')]), 'suspended');
  strictEqual(computeBondState([ev('struck'), ev('assigned')]), 'suspended');

  // Ending events end the bond.
  for (const ending of ['released', 'disowned', 'performed', 'ended-by-death', 'barred']) {
    strictEqual(computeBondState([ev('struck'), ev(ending)]), 'ended', `ending ${ending}`);
  }

  // Pledge-bearing imposed/released events update security.pledge without ending the bond.
  const pledgeEvents: BondEvent[] = [
    ev('struck'),
    ev('imposed', { by: 2, pledge: 'press-a' }),
    ev('imposed', { by: 3, pledge: 'press-b' }),
    ev('released', { by: 4, pledge: 'press-b' }),
  ];
  strictEqual(computeBondState(pledgeEvents), 'binding');
  strictEqual(computeBondSecurityPledge(pledgeEvents), 'press-a');

  const allReleased: BondEvent[] = [...pledgeEvents, ev('released', { by: 5, pledge: 'press-a' })];
  strictEqual(computeBondState(allReleased), 'binding');
  strictEqual(computeBondSecurityPledge(allReleased), undefined);
});

test('buildRecordsView refuses duplicate handles, second active deaths, bad ids, out-of-order seq and schema faults', () => {
  // Duplicate handle across registry.
  const dupHandle = buildBook([
    [
      prepared('community', { handle: 'same', names: ['A'], kind: 'town' }),
      prepared('community', { handle: 'same', names: ['B'], kind: 'town' }),
    ],
  ]);
  throws(() => buildRecordsView(dupHandle, { schemas }), (e) => e instanceof RecordViewError && e.seq === 2);

  // Second active death for the same person.
  const dupDeath = buildBook([
    [
      prepared('death', {
        who: 'hans-zeller',
        when: { day: '1494-08-01' },
        where: 'zeller-shop',
        how: 'of-sickness',
        body: 'carried-home',
        writer: 1,
      }),
      prepared('death', {
        who: 'hans-zeller',
        when: { day: '1494-08-02' },
        where: 'zeller-shop',
        how: 'of-sickness',
        body: 'carried-home',
        writer: 2,
      }),
    ],
  ]);
  throws(() => buildRecordsView(dupDeath, { schemas }), (e) => e instanceof RecordViewError && e.seq === 2);

  // Bond id mismatching entry seq.
  const badBondId = buildBook([
    [
      prepared(
        'bond',
        {
          id: 99,
          bound: ['lienhart'],
          to: ['house-zeller'],
          what: { deed: 'deliver ink' },
          term: 'on-demand',
          rung: 'word',
          origin: 1,
          events: [{ seq: 1, what: 'struck' }],
        },
        { known_to: ['lienhart'] },
      ),
    ],
  ]);
  throws(() => buildRecordsView(badBondId, { schemas }), (e) => e instanceof RecordViewError && e.seq === 1);

  // Out-of-order entries.
  const valid = buildBook([[prepared('community', { handle: 'a', names: ['A'], kind: 'town' })]]);
  throws(() => buildRecordsView([valid[0]!, valid[0]!]), RecordViewError);

  // Invalid record schema when schemas is provided.
  const badRecord = buildBook([
    [prepared('community', { handle: 'bad', names: [], kind: 'town' })],
  ]);
  throws(() => buildRecordsView(badRecord, { schemas }), (e) => e instanceof RecordViewError && e.errors.length > 0);
});

test('non-round-1 entries advance lastSeq without entering round 1 buckets, and recordForReader filters x-held and sealed', () => {
  const entries = buildBook([
    [
      ...sampleRegistrationDrafts(9, 10),
      {
        kind: 'shown',
        writer: 'narrator',
        class: 'patent',
        audience: { present: [{ who: 'lienhart' }] },
        fiction: DAY,
        payload: { text: 'The shop is quiet.' },
      },
      prepared('kit-row', {
        row: 'campaign',
        pulp: 'plain',
        opening_day: '1495-09-16',
        reference_place: 'zeller-shop',
      }),
    ],
  ]);
  const view = buildRecordsView(entries, { schemas });
  strictEqual(view.lastSeq, 12);

  // Narrator sees thing without x-held fields (`where`, `contents`) unless deliverHeldToNarrator is true.
  const thing = view.things['second-fount']!;
  const narratorThing = recordForReader(thing, { role: 'narrator' }, schemas) as Record<string, unknown>;
  strictEqual(narratorThing.handle, 'second-fount');
  strictEqual('where' in narratorThing, false);
  strictEqual('contents' in narratorThing, false);

  const narratorThingHeld = recordForReader(thing, { role: 'narrator' }, schemas, {
    deliverHeldToNarrator: true,
  }) as Record<string, unknown>;
  deepStrictEqual(narratorThingHeld.where, { at: 'zeller-shop' });

  // Player cannot read a sealed record unless opened.
  const playerThing = recordForReader(thing, { role: 'player', player: 'alex', character: 'lienhart' }, schemas);
  strictEqual(playerThing, undefined);
});

test('dated-entry is held from narrator and player in recordForReader until deliverHeldToNarrator (B7 / Part 6 §4)', () => {
  const makeDatedBook = (act: string) =>
    buildBook([
      [
        prepared('dated-entry', {
          kind: 'act',
          when: { day: '1495-09-29' },
          who: 'lienhart',
          prose: 'He prepares to betray Dorle at Michaelmas.',
          options: [{ act, weights: { default: 2 }, effect: { nothing: true } }],
        }),
      ],
    ]);

  const viewA = buildRecordsView(makeDatedBook('He betrays Dorle.'), { schemas });
  const viewB = buildRecordsView(makeDatedBook('He warns Dorle instead.'), { schemas });

  const projA = recordForReader(viewA.datedEntries['1']!, { role: 'narrator' }, schemas);
  const projB = recordForReader(viewB.datedEntries['1']!, { role: 'narrator' }, schemas);
  strictEqual(projA, undefined);
  strictEqual(projB, undefined);
  deepStrictEqual(projA, projB);

  // Player never sees a dated-entry even if deliverHeldToNarrator is passed.
  strictEqual(
    recordForReader(viewA.datedEntries['1']!, { role: 'player', player: 'alex', character: 'lienhart' }, schemas, {
      deliverHeldToNarrator: true,
    }),
    undefined,
  );

  // Steward sees sealed dated-entry only when opened; narrator sees it only when deliverHeldToNarrator is explicitly set.
  strictEqual(recordForReader(viewA.datedEntries['1']!, { role: 'steward' }, schemas), undefined);
  const stewardProj = recordForReader(viewA.datedEntries['1']!, { role: 'steward' }, schemas, {
    opened: true,
  }) as Record<string, unknown>;
  strictEqual(stewardProj.who, 'lienhart');
  const deliveredNarrator = recordForReader(viewA.datedEntries['1']!, { role: 'narrator' }, schemas, {
    deliverHeldToNarrator: true,
  }) as Record<string, unknown>;
  strictEqual(deliveredNarrator.who, 'lienhart');
  strictEqual(deliveredNarrator.prose, 'He prepares to betray Dorle at Michaelmas.');
});

test('cachedRecordsView rejects asOf mismatching stamp.lastSeq on both cold and warm caches', () => {
  const entries = buildBook([
    [
      prepared('community', { handle: 'augsburg', names: ['Augsburg'], kind: 'town' }),
      prepared(
        'bond',
        {
          id: 2,
          bound: ['lienhart'],
          to: ['house-zeller'],
          what: { deed: 'deliver ink' },
          term: 'on-demand',
          rung: 'word',
          origin: 1,
          events: [{ seq: 2, what: 'struck' }],
        },
        { known_to: ['lienhart'] },
      ),
    ],
    [
      {
        kind: 'correction',
        writer: 'steward',
        class: 'sealed',
        audience: { none: true },
        fiction: DAY,
        payload: {
          does: 'amend',
          concerns: [2],
          speaks_of: DAY,
          text: 'Void bond 2.',
          voids: [{ record: '2', why: 'Entered in error' }],
        },
      },
    ],
  ]);

  const cache = new ViewCache<RecordsView>();
  const stamp = { generation: 1, lastSeq: 3, release: '0.1.0' };

  // Cold cache rejects asOf: 2 against stamp.lastSeq: 3.
  throws(() => cachedRecordsView(cache, stamp, entries, { asOf: 2, schemas }), RangeError);

  // Warm the cache at lastSeq: 3.
  const warm = cachedRecordsView(cache, stamp, entries, { schemas });
  strictEqual(warm.hit, false);
  strictEqual(warm.value.lastSeq, 3);
  strictEqual(warm.value.bonds['2']!.record.state, 'ended');

  // Warm cache also rejects asOf: 2 against stamp.lastSeq: 3 (never returns the cached seq 3 view).
  throws(() => cachedRecordsView(cache, stamp, entries, { asOf: 2, schemas }), RangeError);

  // Matching explicit asOf: 3 hits the warm cache.
  const hit = cachedRecordsView(cache, stamp, entries, { asOf: 3, schemas });
  strictEqual(hit.hit, true);
  strictEqual(hit.value.lastSeq, 3);
});

test('prepared people close kin inverses regardless of order and refuse missing, incompatible, duplicate, self, and cyclic kin (A62)', () => {
  const person = (handle: string, kin?: readonly { readonly who: string; readonly as: string }[]) =>
    prepared('person', {
      handle,
      names: [handle],
      sex: 'man',
      estate: 'master-craftsman',
      home: 'zeller-shop',
      household: 'house-zeller',
      communities: ['strassburg'],
      ...(kin !== undefined ? { kin } : {}),
    });

  // Forward reference + existing inverse + symmetric sibling: closed regardless of order.
  const closedEntries = buildBook([
    [
      person('dorle', [{ who: 'hans', as: 'child' }]),
      person('hans', [{ who: 'dorle', as: 'parent' }, { who: 'lienhart', as: 'sibling' }]),
      person('lienhart'),
    ],
  ]);
  const closed = buildRecordsView(closedEntries, { schemas });
  deepStrictEqual(closed.people['dorle']!.record.kin, [{ who: 'hans', as: 'child' }]);
  deepStrictEqual(closed.people['hans']!.record.kin, [
    { who: 'dorle', as: 'parent' },
    { who: 'lienhart', as: 'sibling' },
  ]);
  deepStrictEqual(closed.people['lienhart']!.record.kin, [{ who: 'hans', as: 'sibling' }]);

  // Missing person handle refused.
  const missing = buildBook([[person('dorle', [{ who: 'ghost', as: 'child' }])]]);
  throws(() => buildRecordsView(missing, { schemas }), RecordViewError);

  // Self-parent refused.
  const selfParent = buildBook([[person('dorle', [{ who: 'dorle', as: 'parent' }])]]);
  throws(() => buildRecordsView(selfParent, { schemas }), RecordViewError);

  // Incompatible pair (parent and child, or parent and sibling) refused.
  const incompat = buildBook([
    [
      person('dorle', [{ who: 'hans', as: 'parent' }]),
      person('hans', [{ who: 'dorle', as: 'sibling' }]),
    ],
  ]);
  throws(() => buildRecordsView(incompat, { schemas }), RecordViewError);

  // 3-person descent cycle (A parent of B, B parent of C, C parent of A) refused.
  const cycle = buildBook([
    [
      person('a', [{ who: 'b', as: 'child' }]),
      person('b', [{ who: 'c', as: 'child' }]),
      person('c', [{ who: 'a', as: 'child' }]),
    ],
  ]);
  throws(() => buildRecordsView(cycle, { schemas }), RecordViewError);
});

test('voided bond reads as ended in both view and reader projection from the correction onward while preserving history', () => {
  const entries = buildBook([
    [
      prepared(
        'bond',
        {
          id: 1,
          bound: ['lienhart'],
          to: ['house-zeller'],
          what: { deed: 'deliver ink' },
          term: 'on-demand',
          rung: 'word',
          origin: 1,
          events: [{ seq: 1, what: 'struck' }],
        },
        { known_to: ['lienhart'] },
      ),
    ],
    [
      {
        kind: 'correction',
        writer: 'steward',
        class: 'sealed',
        audience: { none: true },
        fiction: DAY,
        payload: {
          does: 'amend',
          concerns: [1],
          speaks_of: DAY,
          text: 'Void bond 1.',
          voids: [{ record: '1', why: 'Entered in error' }],
        },
      },
    ],
  ]);

  // Prefix before correction: still binding.
  const before = buildRecordsView(entries, { asOf: 1, schemas });
  strictEqual(before.bonds['1']!.voided, undefined);
  strictEqual(before.bonds['1']!.record.state, 'binding');
  const narratorBefore = recordForReader(before.bonds['1']!, { role: 'narrator' }, schemas) as Record<string, unknown>;
  strictEqual(narratorBefore.state, 'binding');

  // At correction: state reads as ended, original events preserved, reader projection shows ended.
  const after = buildRecordsView(entries, { schemas });
  deepStrictEqual(after.bonds['1']!.voided, { seq: 2, why: 'Entered in error' });
  strictEqual(after.bonds['1']!.record.state, 'ended');
  deepStrictEqual(after.bonds['1']!.record.events, [{ seq: 1, what: 'struck' }]);
  const narratorAfter = recordForReader(after.bonds['1']!, { role: 'narrator' }, schemas) as Record<string, unknown>;
  strictEqual(narratorAfter.state, 'ended');
  deepStrictEqual(narratorAfter.events, [{ seq: 1, what: 'struck' }]);
});

test('computeBondState: lifting a stay restores a stayed bond but never revives a commuted, substituted or assigned bond', () => {
  // Ordinary stay and lift restores binding.
  strictEqual(
    computeBondState([
      { seq: 1, what: 'struck' },
      { seq: 2, what: 'stayed' },
      { seq: 3, what: 'stay-lifted' },
    ]),
    'binding',
  );

  // Stay followed by commutation then stay-lifted stays suspended.
  strictEqual(
    computeBondState([
      { seq: 1, what: 'struck' },
      { seq: 2, what: 'stayed' },
      { seq: 3, what: 'commuted' },
      { seq: 4, what: 'stay-lifted' },
    ]),
    'suspended',
  );

  // Commutation followed by stay then stay-lifted still stays suspended.
  strictEqual(
    computeBondState([
      { seq: 1, what: 'struck' },
      { seq: 2, what: 'commuted' },
      { seq: 3, what: 'stayed' },
      { seq: 4, what: 'stay-lifted' },
    ]),
    'suspended',
  );

  // Substitution and assignment likewise stay suspended across stay-lifted.
  strictEqual(
    computeBondState([
      { seq: 1, what: 'struck' },
      { seq: 2, what: 'stayed' },
      { seq: 3, what: 'substituted' },
      { seq: 4, what: 'stay-lifted' },
    ]),
    'suspended',
  );
  strictEqual(
    computeBondState([
      { seq: 1, what: 'struck' },
      { seq: 2, what: 'stayed' },
      { seq: 3, what: 'assigned' },
      { seq: 4, what: 'stay-lifted' },
    ]),
    'suspended',
  );
});
