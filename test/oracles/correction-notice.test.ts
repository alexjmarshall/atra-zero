import { deepStrictEqual, strictEqual, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { candidates, checkPage, checkReleases, checkRestoreReleases, rebaseProjection, type BookEvent, type EventId,
  type Passage, type Release } from './correction-notice.ts';

// Deliberate gaps between book commits allow ledger-only releases. Every
// expectation below is handwritten, not generated from candidates().
const both = ['cy', 'alex'] as const;
const book: readonly Passage[] = [
  { seq: 1, at: 1, commit: 1, readers: both },
  { seq: 2, at: 2, commit: 3, readers: both, cites: [1] },
  { seq: 3, at: 3, commit: 4, readers: both, cites: [2] },
  { seq: 4, at: 4, commit: 6, readers: both, cites: [1], narrows: { entry: 1, to: ['alex'] } },
  { seq: 5, at: 5, commit: 7, readers: ['alex'], cites: [1], narrows: { entry: 1, to: ['alex'] } },
  { seq: 6, at: 6, commit: 8, readers: both },
];
const i = (at: number, n = 0): EventId => ({ at, n });
const event = (at: number, n = 0, kind: BookEvent['kind'] = 'entry', entry = at): BookEvent =>
  ({ generation: 1, stream: 'book', at, n, kind, entry });
const release = (commit: number, at: number, from: EventId | 'start', through: EventId,
  withheld: readonly EventId[] = [], player = 'cy'): Release =>
  ({ position: { commit, at, n: 0 }, kind: 'released', reader: { party: 'table', player },
    stream: 'book', generation: 1, from, through, withheld });
const source = release(2, 1, 'start', i(1));
const corrections = release(5, 3, i(1), i(3));
const afterSource = release(9, 6, i(1), i(6), [i(2), i(3), i(4)]);
const afterAll = release(9, 6, i(3), i(6), [i(4)]);
const offline = release(9, 6, 'start', i(6), [i(1), i(2), i(3), i(4), i(4, 1)]);
const erratum = event(4, 1, 'erratum', 1);

test('R7: candidates have stable indices even for withheld correction and erratum; no repeat erratum', () => {
  deepStrictEqual(candidates(book, 'cy', 1),
    [event(1), event(2), event(3), event(4), erratum, event(6)]);
});
test('R7: offline reader gets neither source, direct/nested correction, nor erratum', () => {
  deepStrictEqual(checkReleases(book, 'cy', 1, [offline]), [event(6)]);
});
test('R7: source durably released (even if its page was lost); later corrections withheld, erratum sent', () => {
  deepStrictEqual(checkReleases(book, 'cy', 1, [source, afterSource]), [event(1), erratum, event(6)]);
});
test('R7: previously released correction and nested correction are retained without errata of their own', () => {
  const expected = [event(1), event(2), event(3), erratum, event(6)];
  const records = [source, corrections, afterAll];
  deepStrictEqual(checkReleases(book, 'cy', 1, records), expected);
  // Lost erratum page and reconnect from start: replay the durable decisions.
  deepStrictEqual(checkReleases(book, 'cy', 1, JSON.parse(JSON.stringify(records)) as Release[]), expected);
  checkPage(expected.map(e => ({ event: e })), expected);
});
test('R7: no prior delivery required when all citations are readable at first release', () => {
  deepStrictEqual(checkReleases(book, 'cy', 1, [release(5, 3, 'start', i(3))]),
    [event(1), event(2), event(3)]);
});
test('R7: an opening makes a cited entry readable, without a previous release', () => {
  const sealedBook: readonly Passage[] = [
    { seq: 1, at: 1, commit: 1, readers: both, sealed: true },
    { seq: 2, at: 2, commit: 2, readers: [], opens: [{ entry: 1, readers: both }] },
    { seq: 3, at: 3, commit: 3, readers: both, cites: [1] },
  ];
  deepStrictEqual(checkReleases(sealedBook, 'cy', 1, [release(4, 3, 'start', i(3))]),
    [event(2, 0, 'opening', 1), event(3)]);
});
test('R7: unaffected reader gets the source and its corrections, never the erratum', () => {
  deepStrictEqual(checkReleases(book, 'alex', 1, [release(9, 6, 'start', i(6), [], 'alex')]),
    [event(1), event(2), event(3), event(4), event(5), event(6)]);
});
test('restore expectation: copy inherits decisions, uses new generation, drops later releases', () => {
  const copyBook = book.filter(p => p.commit <= 6);
  const copied = checkReleases(copyBook, 'cy', 1, [source, corrections]);
  deepStrictEqual(rebaseProjection(copied, 2),
    [event(1), event(2), event(3)].map(e => ({ ...e, generation: 2 })));
  // A different copy after a withholding must not resurrect the withheld entries.
  const copiedOffline = checkReleases(book, 'cy', 1, [offline]);
  deepStrictEqual(rebaseProjection(copiedOffline, 3), [{ ...event(6), generation: 3 }]);
});
test('adversarial release records: missing/extra erratum, direct/nested leak, prior-release requirement, recalled event', () => {
  const mutants: { records: readonly Release[]; reason: RegExp }[] = [
    { records: [{ ...offline, withheld: [i(1), i(2), i(3), i(4)] }], reason: /incorrect withheld set/ },
    { records: [source, { ...afterSource, withheld: [...afterSource.withheld, i(4, 1)] }], reason: /incorrect withheld set/ },
    { records: [source, { ...afterSource, withheld: [i(3), i(4)] }], reason: /incorrect withheld set/ },
    { records: [source, { ...afterSource, withheld: [i(2), i(4)] }], reason: /incorrect withheld set/ },
    { records: [release(5, 3, 'start', i(3), [i(2), i(3)])], reason: /incorrect withheld set/ },
    { records: [source, { ...afterSource, from: 'start' }], reason: /release frontier/ },
    { records: [source, { ...afterSource, generation: 2 }], reason: /Expected values/ },
    { records: [source, { ...afterSource, reader: { party: 'table', player: 'alex' } }], reason: /Expected values/ },
    { records: [release(1, 1, 'start', i(1))], reason: /release book position/ },
    { records: [source, { ...afterSource, through: i(4, 2) }], reason: /through must end/ },
  ];
  for (const { records, reason } of mutants) throws(() => checkReleases(book, 'cy', 1, records), reason);
});
test('erratum page carries only the event identity and the already released entry number', () => {
  checkPage([{ event: erratum }], [erratum]);
  for (const hidden of [{ text: 'secret' }, { correction: 4 }, { audience: both }, { reason: 'error' }]) {
    throws(() => checkPage([{ event: { ...erratum, ...hidden } }], [erratum]), /book event page/);
    throws(() => checkPage([{ event: erratum, ...hidden }], [erratum]), /book event page/);
  }
  throws(() => checkPage([{ event: event(4, 0, 'erratum', 1) }], [erratum]), /book event page/);
  strictEqual(Object.keys(erratum).sort().join(','), 'at,entry,generation,kind,n,stream');
});

test('restore: inherited frontier extends with erratum, but post-copy disclosure cannot survive', () => {
  const copyBook = book.filter(p => p.commit <= 6);
  const newRecord = { ...afterAll, generation: 2 };
  const expected = [event(1), event(2), event(3), erratum, event(6)]
    .map(e => ({ ...e, generation: 2 }));
  deepStrictEqual(checkRestoreReleases(copyBook, [source, corrections], book, [newRecord], 'cy', 1, 2), expected);
  // The same book in a copy taken before any release: a release after that
  // copy on the abandoned branch cannot establish entitlement.
  deepStrictEqual(checkRestoreReleases(book.slice(0, 1), [], book,
    [{ ...offline, generation: 3 }], 'cy', 1, 3), [{ ...event(6), generation: 3 }]);
  throws(() => checkRestoreReleases(copyBook, [source, corrections], book,
    [{ ...newRecord, from: 'start' }], 'cy', 1, 2), /release frontier/);
  throws(() => checkRestoreReleases(copyBook, [source, corrections], book,
    [{ ...newRecord, withheld: [...newRecord.withheld, i(4, 1)] }], 'cy', 1, 2), /incorrect withheld set/);
  throws(() => checkRestoreReleases(copyBook, [source, corrections], book, [], 'cy', 1, 1), /restore generation/);
});
test('opened source: a durably released opening qualifies for an erratum; a withheld opening does not', () => {
  const sealedBook: readonly Passage[] = [
    { seq: 1, at: 1, commit: 1, readers: both, sealed: true },
    { seq: 2, at: 2, commit: 2, readers: [], opens: [{ entry: 1, readers: both }] },
    { seq: 3, at: 3, commit: 4, readers: both, narrows: { entry: 1, to: ['alex'] }, cites: [1] },
    { seq: 4, at: 4, commit: 5, readers: both },
  ];
  const open = event(2, 0, 'opening', 1);
  const notice = event(3, 1, 'erratum', 1);
  deepStrictEqual(checkReleases(sealedBook, 'cy', 1,
    [release(3, 2, 'start', i(2)), release(6, 4, i(2), i(4), [i(3)])]),
    [open, notice, event(4)]);
  deepStrictEqual(checkReleases(sealedBook, 'cy', 1,
    [release(6, 4, 'start', i(4), [i(2), i(3), i(3, 1)])]), [event(4)]);
});
test('same trigger: entries, openings and erratum keep their candidate order even if some are withheld', () => {
  const shared: readonly Passage[] = [
    { seq: 1, at: 1, commit: 1, readers: both },
    { seq: 2, at: 2, commit: 2, readers: both, sealed: true },
    { seq: 3, at: 3, commit: 4, readers: both, cites: [1],
      narrows: { entry: 1, to: ['alex'] }, opens: [{ entry: 2, readers: both }] },
  ];
  const opening = event(3, 1, 'opening', 2);
  const notice = event(3, 2, 'erratum', 1);
  deepStrictEqual(candidates(shared, 'cy', 1), [event(1), event(3), opening, notice]);
  deepStrictEqual(checkReleases(shared, 'cy', 1, [
    release(3, 2, 'start', i(1)), release(5, 3, i(1), i(3, 2), [i(3)])]),
    [event(1), opening, notice]);
});
test('narrowing a correction itself warrants its own erratum, unlike narrowing its cited source', () => {
  const directNarrow: readonly Passage[] = [
    { seq: 1, at: 1, commit: 1, readers: both },
    { seq: 2, at: 2, commit: 2, readers: both, cites: [1] },
    { seq: 3, at: 3, commit: 4, readers: both, cites: [2], narrows: { entry: 2, to: ['alex'] } },
  ];
  deepStrictEqual(checkReleases(directNarrow, 'cy', 1, [
    release(3, 2, 'start', i(2)), release(5, 3, i(2), i(3, 1), [i(3)])]),
    [event(1), event(2), event(3, 1, 'erratum', 2)]);
});
test('release before trigger and wrong durable book position are independently refused', () => {
  throws(() => checkReleases(book, 'cy', 1, [release(1, 0, 'start', i(1))]), /before durable trigger/);
  throws(() => checkReleases(book, 'cy', 1, [{ ...source, position: { commit: 2, at: 2, n: 0 } }]),
    /release book position/);
});
