// M1.ACNo — independent synthetic book-release oracle (Part 1 §24,
// Part 5 §12, Part 8 R7/§10/G6). No engine or specification-checker imports.
// Deliberately limited to patent and close entries, whole-entry openings and
// narrowing in scripted M1 traces. Field openings, actual streams and rendering are M2.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';

export interface EventId { readonly at: number; readonly n: number }
export interface BookEvent extends EventId {
  readonly generation: number;
  readonly stream: 'book';
  readonly kind: 'entry' | 'opening' | 'erratum';
  readonly entry: number;
}
export interface Passage {
  readonly seq: number;
  readonly at: number;
  readonly commit: number;
  // Independently scripted written candidate audience (authenticated players).
  // A close entry (a whisper, or a correction citing one) is written to one player.
  readonly readers: readonly string[];
  readonly class?: 'patent' | 'close';
  readonly sealed?: true;
  readonly cites?: readonly number[];
  readonly narrows?: { readonly entry: number; readonly to: readonly string[] };
  readonly opens?: readonly { readonly entry: number; readonly readers: readonly string[] }[];
}
export interface Release {
  readonly position: { readonly commit: number; readonly at: number; readonly n: number };
  readonly kind: 'released';
  readonly reader: { readonly party: 'table'; readonly player: string };
  readonly stream: 'book';
  readonly generation: number;
  readonly from: EventId | 'start';
  readonly through: EventId;
  readonly withheld: readonly EventId[];
}
const id = (e: EventId): EventId => ({ at: e.at, n: e.n });
const key = (e: EventId): string => e.at + ':' + e.n;
const compare = (a: EventId, b: EventId): number => a.at - b.at || a.n - b.n;

function allowed(book: readonly Passage[], entry: Passage, player: string, before: number): boolean {
  return entry.readers.includes(player) && !book.some(p =>
    p.commit < before && p.narrows?.entry === entry.seq && !p.narrows.to.includes(player));
}
function opened(book: readonly Passage[], entry: Passage, player: string, before: number): boolean {
  return !entry.sealed || book.some(p => p.commit < before &&
    p.opens?.some(o => o.entry === entry.seq && o.readers.includes(player)));
}
function readable(book: readonly Passage[], seq: number, player: string, before: number,
  visited: ReadonlySet<number> = new Set()): boolean {
  const p = book.find(x => x.seq === seq);
  if (!p || p.commit >= before || visited.has(seq) || !allowed(book, p, player, before) ||
      !opened(book, p, player, before)) return false;
  return (p.cites ?? []).every(c => c < seq &&
    readable(book, c, player, before, new Set([...visited, seq])));
}

/** Enumerate candidates before release decisions, including withheld ones. */
export function candidates(book: readonly Passage[], player: string, generation: number): readonly BookEvent[] {
  for (const p of book) {
    ok(p.class !== 'close' || p.readers.length === 1, 'a close entry is written to one player');
  }
  const events: BookEvent[] = [];
  const batches = [...new Set(book.map(p => p.at))].sort((a, b) => a - b);
  for (const at of batches) {
    const batch = book.filter(p => p.at === at);
    const add = (kind: BookEvent['kind'], entry: number): void => {
      events.push({ generation, stream: 'book', at,
        n: events.filter(e => e.at === at).length, kind, entry });
    };
    for (const p of [...batch].sort((a, b) => a.seq - b.seq)) {
      if (!p.sealed && p.readers.includes(player)) add('entry', p.seq);
    }
    const openings = batch.flatMap(p => p.opens ?? []).filter(o => o.readers.includes(player));
    for (const o of openings.sort((a, b) => a.entry - b.entry)) add('opening', o.entry);
    const targets = new Set<number>();
    for (const p of batch) {
      const narrowing = p.narrows;
      if (!narrowing || narrowing.to.includes(player)) continue;
      const source = book.find(e => e.seq === narrowing.entry);
      ok(source && source.seq < p.seq, 'narrowing must name earlier passage');
      if (allowed(book, source, player, p.commit) &&
          events.some(e => e.entry === source.seq && e.kind !== 'erratum' && e.at < at)) {
        targets.add(source.seq);
      }
    }
    for (const seq of [...targets].sort((a, b) => a - b)) add('erratum', seq);
  }
  return events;
}

/** Refuses an incorrect interval rather than silently correcting its decisions.
 * The supplied book and commit order come from the independently scripted trace;
 * records are observations under test, not inputs to candidate enumeration.
 */
export function checkReleases(book: readonly Passage[], player: string, generation: number,
  records: readonly Release[]): readonly BookEvent[] {
  const all = candidates(book, player, generation);
  const released = new Map<string, { event: BookEvent; commit: number }>();
  let frontier: EventId | 'start' = 'start';
  let lastCommit = 0;
  for (const record of records) {
    const commit = record.position.commit;
    ok(commit > lastCommit, 'release commit order');
    lastCommit = commit;
    strictEqual(record.position.at, Math.max(0, ...book.filter(p => p.commit < commit).map(p => p.seq)),
      'release book position');
    strictEqual(record.kind, 'released');
    deepStrictEqual(record.reader, { party: 'table', player });
    strictEqual(record.stream, 'book');
    strictEqual(record.generation, generation);
    deepStrictEqual(record.from, frontier, 'release frontier');
    const from: EventId | 'start' = frontier;
    const interval: readonly BookEvent[] = all.filter(e => (from === 'start' || compare(e, from) > 0) &&
      compare(e, record.through) <= 0);
    const last: BookEvent | undefined = interval.at(-1);
    ok(last && key(last) === key(record.through), 'through must end a nonempty candidate interval');
    const expected: EventId[] = [];
    for (const event of interval) {
      const trigger = book.find(p => p.seq === event.at);
      ok(trigger && trigger.commit < commit, 'release before durable trigger');
      let permitted: boolean;
      if (event.kind === 'erratum') {
        permitted = [...released.values()].some(r => r.event.kind !== 'erratum' &&
          r.event.entry === event.entry && r.commit < trigger.commit);
      } else {
        permitted = readable(book, event.entry, player, commit);
      }
      if (permitted) released.set(key(event), { event, commit });
      else expected.push(id(event));
    }
    deepStrictEqual(record.withheld.map(key).sort(), expected.map(key).sort(),
      'incorrect withheld set at commit ' + commit);
    frontier = id(record.through);
  }
  return [...released.values()].map(r => r.event);
}

/** The old generation as it stood when the copy was taken, and what it did after. */
export interface CopiedGeneration {
  /** The commit the copy was taken at: everything at or before it is in the copy. */
  readonly copyAt: number;
  readonly generation: number;
  /** The old generation's book and this reader's release records, the copy's and after. */
  readonly book: readonly Passage[];
  readonly records: readonly Release[];
}

/** Expected new-generation projection after a restore (Part 8, section 10): the copy's
 * release records are inherited, rebased to the new generation by trigger and place;
 * releases the old generation made after the copy are lost with it; new releases
 * extend the inherited frontier. The old generation's records are verified in their
 * own generation first, after-copy ones included, so a vector can show what is lost.
 * Rebases only the oracle's copy of the historical records, not the store.
 * In this synthetic subset the new branch uses commit positions after the copy's.
 */
export function checkRestoreReleases(old: CopiedGeneration, restoredBook: readonly Passage[],
  newRecords: readonly Release[], player: string, newGeneration: number): readonly BookEvent[] {
  ok(newGeneration > old.generation, 'restore generation must increase');
  checkReleases(old.book, player, old.generation, old.records);
  const copyBook = old.book.filter(p => p.commit <= old.copyAt);
  const inherited = old.records.filter(r => r.position.commit <= old.copyAt);
  deepStrictEqual(restoredBook.slice(0, copyBook.length), copyBook, 'copy book prefix');
  ok(restoredBook.slice(copyBook.length).every(p => p.commit > old.copyAt) &&
    newRecords.every(r => r.position.commit > old.copyAt), 'restore extends copy commit prefix');
  return checkReleases(restoredBook, player, newGeneration,
    [...inherited.map(r => ({ ...r, generation: newGeneration })), ...newRecords]);
}

/** Compare the complete observed book-event page, rejecting extra metadata. */
export function checkPage(actual: unknown, expected: readonly BookEvent[]): void {
  deepStrictEqual(actual, expected.map(event => ({ event })), 'book event page');
}

/** One request as the script submitted it, before the store gave it an entry number.
 * References name the logical request they target, never a number (Part 8 §34, P8-L8). */
export interface ScriptedPassage {
  readonly id: string;
  readonly readers: readonly string[];
  readonly sealed?: true;
  readonly cites?: readonly string[];
  readonly narrows?: { readonly entry: string; readonly to: readonly string[] };
  readonly opens?: readonly { readonly entry: string; readonly readers: readonly string[] }[];
}

/** Check that an observed book wrote exactly the submitted script, whatever numbers
 * the entries were given: each scripted request once, and every citation, narrowing
 * and opening naming the same logical target, which must be an earlier entry.
 * `ids` maps each observed entry number to the request that wrote it. Refuses a
 * stale number, an omitted or extra citation, and a wrong or future opening. */
export function bindScript(script: readonly ScriptedPassage[], observed: readonly Passage[],
  ids: ReadonlyMap<number, string>): void {
  strictEqual(observed.length, script.length, 'every scripted request written once');
  deepStrictEqual([...observed.map(p => ids.get(p.seq))].sort(), script.map(s => s.id).sort(),
    'observed entries are the scripted requests');
  const target = (from: Passage, seq: number): string => {
    const name = ids.get(seq);
    ok(name !== undefined && observed.some(p => p.seq === seq), 'reference to an unwritten entry');
    ok(seq < from.seq, 'reference to a later entry');
    return name;
  };
  for (const p of observed) {
    const s = script.find(x => x.id === ids.get(p.seq));
    ok(s);
    const name = s.id;
    deepStrictEqual([...p.readers].sort(), [...s.readers].sort(), name + ' readers');
    strictEqual(p.sealed, s.sealed, name + ' sealed');
    deepStrictEqual((p.cites ?? []).map(c => target(p, c)).sort(), [...(s.cites ?? [])].sort(),
      name + ' cites');
    deepStrictEqual(p.narrows && { entry: target(p, p.narrows.entry), to: [...p.narrows.to].sort() },
      s.narrows && { entry: s.narrows.entry, to: [...s.narrows.to].sort() }, name + ' narrows');
    const opens = (list: readonly { entry: string; readers: readonly string[] }[]) =>
      list.map(o => o.entry + ':' + [...o.readers].sort().join(',')).sort();
    deepStrictEqual(opens((p.opens ?? []).map(o => ({ entry: target(p, o.entry), readers: o.readers }))),
      opens(s.opens ?? []), name + ' opens');
  }
}

/** Released events named by the request they disclose, not by entry number. */
export function logical(events: readonly BookEvent[], ids: ReadonlyMap<number, string>):
  readonly (readonly [BookEvent['kind'], string])[] {
  return events.map(e => {
    const name = ids.get(e.entry);
    ok(name !== undefined, 'event names an unwritten entry');
    return [e.kind, name] as const;
  });
}
