// M1.ACNo: named release vectors for a correction's first release and the erratum
// (Part 1 §§10, 24; Part 5 §12; Part 8 R7, §10), for M1.4's ledger fold, M1.23o's
// reference and M1.24oa's P7-I8 check to bind to. Each vector is a scripted book, one
// reader's *released* records as a store would hold them, and either the released
// projection written out by hand or the reason the records are unlawful. Nothing here
// is computed from the engine, the checker or `candidates()`.
//
// The book: entry 1 to both players; correction 2 cites 1; correction 3 cites 2;
// correction 4 cites 1 and narrows 1 to alex; correction 5, alex's only, narrows 1 to
// alex again; entry 6 to both. Gaps between book commits leave room for ledger-only
// commits (the *released* records).
import type { BookEvent, EventId, Passage, Release } from './correction-notice.ts';

export const both = ['cy', 'alex'] as const;

export const book: readonly Passage[] = [
  { seq: 1, at: 1, commit: 1, readers: both },
  { seq: 2, at: 2, commit: 3, readers: both, cites: [1] },
  { seq: 3, at: 3, commit: 4, readers: both, cites: [2] },
  { seq: 4, at: 4, commit: 6, readers: both, cites: [1], narrows: { entry: 1, to: ['alex'] } },
  { seq: 5, at: 5, commit: 7, readers: ['alex'], cites: [1], narrows: { entry: 1, to: ['alex'] } },
  { seq: 6, at: 6, commit: 8, readers: both },
];

export const id = (at: number, n = 0): EventId => ({ at, n });
export const event = (at: number, n = 0, kind: BookEvent['kind'] = 'entry', entry = at, generation = 1): BookEvent =>
  ({ generation, stream: 'book', at, n, kind, entry });
export const release = (commit: number, at: number, from: EventId | 'start', through: EventId,
  withheld: readonly EventId[] = [], player = 'cy', generation = 1): Release =>
  ({ position: { commit, at, n: 0 }, kind: 'released', reader: { party: 'table', player },
    stream: 'book', generation, from, through, withheld });

/** Cy's erratum for entry 1, triggered by correction 4's batch after its one entry candidate. */
export const erratum = event(4, 1, 'erratum', 1);

export interface LawfulVector {
  readonly name: string;
  readonly book: readonly Passage[];
  readonly player: string;
  readonly records: readonly Release[];
  readonly projection: readonly BookEvent[];
}
export interface UnlawfulVector {
  readonly name: string;
  readonly book: readonly Passage[];
  readonly player: string;
  readonly records: readonly Release[];
  readonly refused: RegExp;
}

const source = release(2, 1, 'start', id(1));
const corrections = release(5, 3, id(1), id(3));

export const lawful: readonly LawfulVector[] = [
  { name: 'no earlier release: offline through the narrowing, so no source, no correction, no erratum',
    book, player: 'cy', records: [release(9, 6, 'start', id(6), [id(1), id(2), id(3), id(4), id(4, 1)])],
    projection: [event(6)] },
  { name: 'earlier release, page lost or not: corrections withheld after the narrowing, erratum released',
    book, player: 'cy', records: [source, release(9, 6, id(1), id(6), [id(2), id(3), id(4)])],
    projection: [event(1), erratum, event(6)] },
  { name: 'corrections already released stay released; one erratum, for the source only',
    book, player: 'cy', records: [source, corrections, release(9, 6, id(3), id(6), [id(4)])],
    projection: [event(1), event(2), event(3), erratum, event(6)] },
  { name: 'direct and nested corrections need no earlier release of what they cite',
    book, player: 'cy', records: [release(5, 3, 'start', id(3))],
    projection: [event(1), event(2), event(3)] },
  { name: 'nested citation: the source released, then the narrowing before the nested correction',
    book, player: 'cy', records: [release(5, 3, 'start', id(2)), release(9, 6, id(2), id(6), [id(3), id(4)])],
    projection: [event(1), event(2), erratum, event(6)] },
  { name: 'a reader the narrowing never excludes gets everything and no erratum',
    book, player: 'alex', records: [release(9, 6, 'start', id(6), [], 'alex')],
    projection: [event(1), event(2), event(3), event(4), event(5), event(6)] },
  { name: 'replay: the same records, read again after a reconnection, fold to the same projection',
    book, player: 'cy', records: [source, corrections, release(9, 6, id(3), id(4, 1), [id(4)]), release(10, 6, id(4, 1), id(6))],
    projection: [event(1), event(2), event(3), erratum, event(6)] },
];

export const unlawful: readonly UnlawfulVector[] = [
  { name: 'erratum sent to a reader never given the entry (X19)', book, player: 'cy',
    records: [release(9, 6, 'start', id(6), [id(1), id(2), id(3), id(4)])], refused: /incorrect withheld set/ },
  { name: 'erratum withheld from a reader given the entry (X20)', book, player: 'cy',
    records: [source, release(9, 6, id(1), id(6), [id(2), id(3), id(4), id(4, 1)])], refused: /incorrect withheld set/ },
  { name: 'direct correction released after its cited entry was narrowed', book, player: 'cy',
    records: [source, release(9, 6, id(1), id(6), [id(3), id(4)])], refused: /incorrect withheld set/ },
  { name: 'nested correction released after its cited correction\'s source was narrowed', book, player: 'cy',
    records: [source, release(9, 6, id(1), id(6), [id(2), id(4)])], refused: /incorrect withheld set/ },
  { name: 'corrections withheld for want of an earlier release of the source', book, player: 'cy',
    records: [release(5, 3, 'start', id(3), [id(2), id(3)])], refused: /incorrect withheld set/ },
  { name: 'a later release that recalls by restarting from the start', book, player: 'cy',
    records: [source, release(9, 6, 'start', id(6), [id(2), id(3), id(4)])], refused: /release frontier/ },
  { name: 'an erratum released before the narrowing that triggers it is durable', book, player: 'cy',
    records: [source, release(5, 3, id(1), id(4, 1))], refused: /before durable trigger/ },
];
