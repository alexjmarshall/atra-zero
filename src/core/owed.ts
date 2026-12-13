// What an opening finds owed: Part 8, section 9's table of what is owed, read from a store checked whole
// (phase 1, step 2), and whether anything in it is *begun*, which decides the release the opening names
// (A74, approved with Part 11 on Sol's S202; section 35).
//
// Read only from the store: the ledger's fold (its requests, notices and openings) and the book's entries.
// Nothing here writes, holds the writer or serves anything; phases 2 and 3 take what it finds (recovery.ts).
//
// - **A `next` to finish:** an admitted `next` whose head is written and whose end is not. Its head and end
//   are batches carrying its token (Part 4, section 4); a refused head is answered in its own commit, and its
//   end with its receipt (P8-I5), so a `next` with a batch and no receipt is the open `next`. There is at most
//   one: the fold refuses a `next`'s head while another is in progress (section 8; M1.18-r0-F1), so a store
//   holding two is refused `book-damaged` (ledger) at phase 1, step 2, before this is read.
// - **A release's correction:** the latest opening names a release that changes a view of this campaign from
//   the release in force before it (the one the latest earlier opening naming a different release names), and
//   no correction names it. With no earlier opening naming another release, nothing is owed (section 35).
//   Whether one release changes a view from another is the bundle's to say (`changesViews`).
// - **A fight's step** (Part 3, section 3) and **the opening's turn** (Part 4, section 6) are found from the
//   book by verbs this build doesn't yet read (M3): a release that has them says so through `BegunReader`.
//   With none, none is found, and nothing is assumed of them.
// - **A notice to send:** a notice raised and not acknowledged.
//
// *Begun* is the first four rows: a `next` to finish, a fight's step, a release's correction and the opening's
// turn. Owed occasions (a finding, an answer, the pass, a ruling) are found by M3's triggers and are phase 3's
// (section 8's rule); notices to send are not begun either.
import type { BookEntry } from './audience.ts';
import type { LedgerState } from './ledger-fold.ts';
import type { Position } from './ledger.ts';
import type { StoredCommit } from './ports/store.ts';
import { readJson } from './strict-json.ts';

/** What phase 2, step 6 finishes after the open `next`, each named by the admission that began it. */
export interface Begun {
  readonly kind: 'step' | 'turn';
  readonly token: string;
  /** Its admission's position: step 6 takes them in the order of their admissions. */
  readonly admission: Position;
}

/** What a release reads in the book that this build doesn't: its fights' steps and the opening's turn (M3). */
export interface BegunReader {
  begun(entries: readonly BookEntry[], state: LedgerState): readonly Begun[];
}

export interface OwedOptions {
  /** Whether release `to` changes a view of this campaign from release `from` (Part 1, section 10). */
  readonly changesViews: (from: string, to: string) => boolean;
  readonly reader?: BegunReader;
}

/** What the store reads as owed. */
export interface Owing {
  /** The open `next`, finished first (phase 2, step 5). */
  readonly next?: { readonly token: string; readonly admission: Position };
  /** The rest of what was begun, in the order of its admissions (phase 2, step 6). */
  readonly begun: readonly Begun[];
  /** A release's correction owed: written as the first commit of phase 3. */
  readonly correction?: { readonly release: string; readonly from: string };
  /** Each notice raised and not acknowledged, by its raising record's position, in the store's order. */
  readonly notices: readonly Position[];
}

const order = (a: Position, b: Position): number => a.commit - b.commit || a.n - b.n;

/** The releases the store's openings name, in order. */
function openings(commits: readonly StoredCommit[]): string[] {
  const out: string[] = [];
  for (const c of commits) {
    for (const r of c.records) {
      const record = readJson(r.text) as { readonly kind?: unknown; readonly release?: unknown };
      if (record.kind === 'opening' && typeof record.release === 'string') out.push(record.release);
    }
  }
  return out;
}

/** The correction owed for the latest opening's release, if any (section 9; section 35). */
export function owedCorrection(commits: readonly StoredCommit[], entries: readonly BookEntry[], changesViews: OwedOptions['changesViews']): Owing['correction'] {
  const named = openings(commits);
  const latest = named.at(-1);
  if (latest === undefined) return undefined;
  // The release in force before it: the latest earlier opening naming a different release.
  let from: string | undefined;
  for (let i = named.length - 2; i >= 0; i--) {
    if (named[i] !== latest) {
      from = named[i];
      break;
    }
  }
  if (from === undefined || !changesViews(from, latest)) return undefined;
  const written = entries.some((e) => {
    const payload = e.payload as { readonly does?: unknown; readonly release?: unknown };
    return e.kind === 'correction' && payload.does === 'release' && payload.release === latest;
  });
  return written ? undefined : { release: latest, from };
}

/** What the store owes, read from it alone (section 9's table). */
export function owing(state: LedgerState, reading: { readonly commits: readonly StoredCommit[]; readonly entries: readonly BookEntry[] }, options: OwedOptions): Owing {
  let next: Owing['next'];
  for (const [token, r] of state.requests) {
    if (r.admission.operation === 'next' && r.batches.length > 0 && r.receipt === undefined) {
      // Unreachable from a store phase 1 accepts; never a choice between them.
      if (next !== undefined) throw new RangeError(`two open nexts, ${next.token} and ${token}: the fold admits one at a time`);
      next = { token, admission: r.admission.position };
    }
  }
  const begun = [...(options.reader?.begun(reading.entries, state) ?? [])].sort((a, b) => order(a.admission, b.admission));
  const correction = owedCorrection(reading.commits, reading.entries, options.changesViews);
  // The fold keeps each notice by its raising record's position (`positionKey`: commit/at/n).
  const notices = [...state.notices.entries()]
    .filter(([, n]) => !n.acknowledged)
    .map(([key]): Position => {
      const [commit, at, n] = key.split('/').map(Number) as [number, number, number];
      return { commit, at, n };
    })
    .sort(order);
  return { ...(next === undefined ? {} : { next }), begun, ...(correction === undefined ? {} : { correction }), notices };
}

/** Whether anything is begun (the table's first four rows): then the opening names the release before it (A74). */
export function isBegun(owed: Owing): boolean {
  return owed.next !== undefined || owed.begun.length > 0 || owed.correction !== undefined;
}

/** The opening's `begun` (opening.ts, `OpenOptions`): whether the store, checked whole, holds anything begun. */
export function begunAtOpening(options: OwedOptions): (state: LedgerState, reading: { readonly commits: readonly StoredCommit[]; readonly entries: readonly BookEntry[] }) => boolean {
  return (state, reading) => isBegun(owing(state, reading, options));
}
