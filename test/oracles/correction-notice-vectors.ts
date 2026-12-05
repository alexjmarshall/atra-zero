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
import type { BookEvent, EventId, Passage, Release, ScriptedPassage } from './correction-notice.ts';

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

/** Close-class book (round 1, F1): whisper 1 close to cy; close correction 2 cites 1;
 * close correction 3 cites 2; close correction 4 cites 1 and narrows 1 to no one
 * (Dorle is excluded from a whisper she was eligible for); patent entry 5 to both.
 * Alex was never in the whisper's audience: he is the unexposed reader. */
export const closeBook: readonly Passage[] = [
  { seq: 1, at: 1, commit: 1, readers: ['cy'], class: 'close' },
  { seq: 2, at: 2, commit: 3, readers: ['cy'], class: 'close', cites: [1] },
  { seq: 3, at: 3, commit: 4, readers: ['cy'], class: 'close', cites: [2] },
  { seq: 4, at: 4, commit: 6, readers: ['cy'], class: 'close', cites: [1], narrows: { entry: 1, to: [] } },
  { seq: 5, at: 5, commit: 7, readers: both },
];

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
  { name: 'close: whisper never released, offline through its narrowing: nothing of it and no erratum',
    book: closeBook, player: 'cy', records: [release(9, 5, 'start', id(5), [id(1), id(2), id(3), id(4), id(4, 1)])],
    projection: [event(5)] },
  { name: 'close: whisper released (page lost or not), corrections withheld after the narrowing, one erratum',
    book: closeBook, player: 'cy', records: [source, release(9, 5, id(1), id(5), [id(2), id(3), id(4)])],
    projection: [event(1), erratum, event(5)] },
  { name: 'close: direct and nested corrections already released stay; exactly one erratum, for the whisper',
    book: closeBook, player: 'cy', records: [source, release(5, 3, id(1), id(3)), release(9, 5, id(3), id(5), [id(4)])],
    projection: [event(1), event(2), event(3), erratum, event(5)] },
  { name: 'close: direct correction released, then the narrowing before the nested one',
    book: closeBook, player: 'cy', records: [release(5, 3, 'start', id(2)), release(9, 5, id(2), id(5), [id(3), id(4)])],
    projection: [event(1), event(2), erratum, event(5)] },
  { name: 'close: the unexposed reader gets no candidate of the whisper and no notice',
    book: closeBook, player: 'alex', records: [release(9, 5, 'start', id(5), [], 'alex')],
    projection: [event(5)] },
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
  { name: 'close: erratum sent to the whisper\'s reader who was never given it', book: closeBook, player: 'cy',
    records: [release(9, 5, 'start', id(5), [id(1), id(2), id(3), id(4)])], refused: /incorrect withheld set/ },
  { name: 'close: direct correction released after its whisper was narrowed', book: closeBook, player: 'cy',
    records: [source, release(9, 5, id(1), id(5), [id(3), id(4)])], refused: /incorrect withheld set/ },
  { name: 'close: nested correction released after its whisper was narrowed', book: closeBook, player: 'cy',
    records: [source, release(9, 5, id(1), id(5), [id(2), id(4)])], refused: /incorrect withheld set/ },
  { name: 'close: an erratum for the unexposed reader', book: closeBook, player: 'alex',
    records: [release(9, 5, 'start', id(4, 1), [], 'alex')], refused: /nonempty candidate interval/ },
];

// Logical identity under recovery (round 1, F2; Part 8 §34, P8-L8). The steward's
// requests are scripted by name. In the clean run A is entry 1 and B entry 2; in the
// recovered run A's first post was not committed, B fell due first, and the numbers
// swap. Every reference must follow the request, never the old number.

/** A, B to both; C cites A; N cites and narrows A to alex; D cites C (nested). */
export const narrowScript: readonly ScriptedPassage[] = [
  { id: 'A', readers: both }, { id: 'B', readers: both },
  { id: 'C', readers: both, cites: ['A'] },
  { id: 'N', readers: both, cites: ['A'], narrows: { entry: 'A', to: ['alex'] } },
  { id: 'D', readers: both, cites: ['C'] },
];
const at = (seq: number, commit: number, rest: Omit<Passage, 'seq' | 'at' | 'commit'>): Passage =>
  ({ seq, at: seq, commit, ...rest });
const narrowBook = (a: number): readonly Passage[] => [
  at(1, 1, { readers: both }), at(2, 2, { readers: both }),
  at(3, 3, { readers: both, cites: [a] }),
  at(4, 5, { readers: both, cites: [a], narrows: { entry: a, to: ['alex'] } }),
  at(5, 6, { readers: both, cites: [3] }),
];
export const narrowClean = { book: narrowBook(1), ids: new Map([[1, 'A'], [2, 'B'], [3, 'C'], [4, 'N'], [5, 'D']]) };
export const narrowRecovered = { book: narrowBook(2), ids: new Map([[1, 'B'], [2, 'A'], [3, 'C'], [4, 'N'], [5, 'D']]) };
/** Cy's records, the same in both runs: A, B and C, then N withheld, the erratum, D withheld. */
export const narrowRecords: readonly Release[] = [release(4, 3, 'start', id(3)), release(7, 5, id(3), id(5), [id(4), id(5)])];
export const narrowLogical = {
  clean: [['entry', 'A'], ['entry', 'B'], ['entry', 'C'], ['erratum', 'A']],
  recovered: [['entry', 'B'], ['entry', 'A'], ['entry', 'C'], ['erratum', 'A']],
} as const;

/** Sealed B and A; O opens A to both; P cites A. */
export const openScript: readonly ScriptedPassage[] = [
  { id: 'B', readers: both, sealed: true }, { id: 'A', readers: both, sealed: true },
  { id: 'O', readers: both, opens: [{ entry: 'A', readers: both }] },
  { id: 'P', readers: both, cites: ['A'] },
];
const openBook = (a: number): readonly Passage[] => [
  at(1, 1, { readers: both, sealed: true }), at(2, 2, { readers: both, sealed: true }),
  at(3, 3, { readers: both, opens: [{ entry: a, readers: both }] }),
  at(4, 4, { readers: both, cites: [a] }),
];
export const openClean = { book: openBook(1), ids: new Map([[1, 'A'], [2, 'B'], [3, 'O'], [4, 'P']]) };
export const openRecovered = { book: openBook(2), ids: new Map([[1, 'B'], [2, 'A'], [3, 'O'], [4, 'P']]) };
export const openRecords: readonly Release[] = [release(5, 4, 'start', id(4))];
export const openLogical = [['entry', 'O'], ['opening', 'A'], ['entry', 'P']] as const;

/** Recovered books that keep the clean run's numbers, drop a citation, or open the
 * wrong or a later entry. Each must be refused by `bindScript`. */
export const identityMutants: readonly { name: string; script: readonly ScriptedPassage[];
  book: readonly Passage[]; ids: ReadonlyMap<number, string>; refused: RegExp }[] = [
  { name: 'stale numbers: C and N still cite and narrow entry 1, now B', script: narrowScript,
    book: narrowBook(1), ids: narrowRecovered.ids, refused: /C cites/ },
  { name: 'stale narrowing target only', script: narrowScript, ids: narrowRecovered.ids,
    book: narrowBook(2).map(p => p.seq === 4 ? { ...p, narrows: { entry: 1, to: ['alex'] } } : p), refused: /N narrows/ },
  { name: 'nested citation retargeted to B', script: narrowScript, ids: narrowRecovered.ids,
    book: narrowBook(2).map(p => p.seq === 5 ? { ...p, cites: [1] } : p), refused: /D cites/ },
  { name: 'omitted citation on the narrowing', script: narrowScript, ids: narrowRecovered.ids,
    book: narrowBook(2).map(p => p.seq === 4 ? { ...p, cites: [] } : p), refused: /N cites/ },
  { name: 'stale opening: O opens entry 1, now B', script: openScript, ids: openRecovered.ids,
    book: openBook(1).map(p => p.seq === 4 ? { ...p, cites: [2] } : p), refused: /O opens/ },
  { name: 'wrong opening with the right citation', script: openScript, ids: openRecovered.ids,
    book: openRecovered.book.map(p => p.seq === 3 ? { ...p, opens: [{ entry: 1, readers: both }] } : p), refused: /O opens/ },
  { name: 'future opening: O opens P, a later entry', script: openScript, ids: openRecovered.ids,
    book: openRecovered.book.map(p => p.seq === 3 ? { ...p, opens: [{ entry: 4, readers: both }] } : p), refused: /later entry/ },
  { name: 'omitted request: P never written', script: openScript, ids: openRecovered.ids,
    book: openRecovered.book.slice(0, 3), refused: /every scripted request/ },
];
