// The store port: the book and the request ledger, kept together and committed
// together (Part 8, sections 3, 4 and 18, S1 to S4; Part 11, section 8, pins 1 and 2).
//
// A commit is a plan the engine has fully built before it reaches the store: its
// number, its entries, its ledger records and the commit's own row, each already in
// canonical form, hashed and checked. The adapter writes it in its own closed loop; no engine code
// runs inside a transaction, and no handle to the store's storage leaves the
// adapter (pin 1). Its promise resolves only once the commit is durable, and
// nothing about the commit may leave the engine before then (pin 2; *Written
// means durable*).
//
// Numbering follows the campaign format (Part 11, G4): line 0 is the genesis record,
// held apart from the commits; commit n is line n, from 1. Entries are numbered by
// their sequence, from 1, across commits.

/** An entry of the book, as stored: its sequence and its RFC 8785 text. */
export interface StoredEntry {
  readonly seq: number;
  readonly text: string;
}

/** A ledger record, as stored: its RFC 8785 text, which carries its own position. */
export interface StoredRecord {
  readonly text: string;
}

/**
 * The commit's own row (pin 1), as stored: its RFC 8785 text, built, hashed and
 * checked by the engine before the plan reaches the store. The store writes it
 * and gives it back exactly as supplied; it never builds, parses, hashes or
 * completes it, inside a transaction or out. What the row holds is the engine's
 * to say, not this port's: Part 11 names the row without listing its fields.
 */
export interface StoredRow {
  readonly text: string;
}

/**
 * A commit, fully built. `commit` must be the store's head plus one, and the
 * entries' sequences must continue the book's without a gap, so a stale or second
 * writer is refused rather than interleaved. A batch with its records, or records
 * alone (Part 8, section 4); never neither.
 */
export interface CommitPlan {
  readonly commit: number;
  readonly row: StoredRow;
  readonly entries: readonly StoredEntry[];
  readonly records: readonly StoredRecord[];
}

/** A durable commit, as the store presents it: the plan's number, row, entries and records, unchanged. */
export type StoredCommit = CommitPlan;

/** Where the store stands: its last durable commit and the book's last entry (0 for none). */
export interface Head {
  readonly commit: number;
  readonly seq: number;
}

/**
 * A torn tail the store observed and discarded (S3, A71): an identity naming the
 * log instance and the offset, so a second tear is never taken for the first, and
 * the bytes dropped. A store that can observe none reports none.
 */
export interface TailReport {
  readonly identity: string;
  readonly bytes: number;
}

/**
 * The store refused or failed a commit, committed nothing, and the engine is still
 * running (Part 8, section 3, *Write failed*). The engine answers `engine-fault`
 * and opens the book again. Any other rejection of `commit`, or none at all, has an
 * outcome the engine can't know, and is a kill (A72).
 */
export class WriteFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WriteFailed';
  }
}

/** A plan the store refuses as malformed: a wrong number, a gap, nothing to write, a row or text missing. Commits nothing. */
export class PlanRefused extends WriteFailed {
  constructor(message: string) {
    super(message);
    this.name = 'PlanRefused';
  }
}

export interface Store {
  /** The genesis record's RFC 8785 text (line 0). */
  genesis(): Promise<string>;

  /** The last durable commit and the book's last entry. */
  head(): Promise<Head>;

  /**
   * Writes the plan atomically and resolves once it is durable (S1), in order
   * after every earlier commit (S2). Rejects with `WriteFailed` only when it
   * committed nothing.
   */
  commit(plan: CommitPlan): Promise<Head>;

  /**
   * Commits `from` to `to` inclusive, whole and in order (S2): the store as of any
   * earlier commit is a read of its prefix. Refuses a range past the head.
   */
  commits(from: number, to: number): Promise<StoredCommit[]>;

  /** Tails discarded and not yet recorded by an opening (S3, A71); empty where none can be observed. */
  tails(): Promise<TailReport[]>;
}

/**
 * Takes a plan whole, at the call and before any transaction, into frozen values the
 * adapter owns (pin 1): every field is read once, and the arrays are walked by index
 * with no method of theirs called, so a later change by the caller, or code the
 * caller attached to the plan, can't reach the write. Refuses a plan whose shape is
 * wrong: a number that isn't a whole commit, an array that isn't an array or has a
 * hole in it (an empty slot would otherwise be skipped and commit nothing in its
 * place), an entry or record that isn't an object, or text missing. Numbering against
 * the head is `checkNumbering`'s, under the adapter's writer lock.
 */
export function snapshotPlan(plan: CommitPlan): StoredCommit {
  if (typeof plan !== 'object' || plan === null) throw new PlanRefused('a plan must be an object');
  const commit: unknown = plan.commit;
  if (!Number.isSafeInteger(commit) || (commit as number) < 1) throw new PlanRefused(`commit ${String(commit)} is not a commit number`);
  const n = commit as number;
  const rowIn: unknown = plan.row;
  const rowText: unknown = typeof rowIn === 'object' && rowIn !== null ? (rowIn as StoredRow).text : undefined;
  if (typeof rowText !== 'string' || rowText === '') throw new PlanRefused(`commit ${n} has no row`);
  const entries = dense(plan.entries, `the entries of commit ${n}`, (e: { readonly seq?: unknown; readonly text?: unknown }, i) => {
    const seq: unknown = e.seq;
    const text: unknown = e.text;
    if (!Number.isSafeInteger(seq)) throw new PlanRefused(`entry ${i} of commit ${n} has no sequence`);
    if (typeof text !== 'string' || text === '') throw new PlanRefused(`entry ${String(seq)} has no text`);
    return Object.freeze({ seq: seq as number, text });
  });
  const records = dense(plan.records, `the records of commit ${n}`, (r: { readonly text?: unknown }, i) => {
    const text: unknown = r.text;
    if (typeof text !== 'string' || text === '') throw new PlanRefused(`record ${i} of commit ${n} has no text`);
    return Object.freeze({ text });
  });
  if (entries.length === 0 && records.length === 0) throw new PlanRefused(`commit ${n} has nothing to write`);
  return Object.freeze({ commit: n, row: Object.freeze({ text: rowText }), entries, records });
}

/** Copies an array by index into a frozen dense array, refusing a non-array, a hole or a slot that isn't an object. */
function dense<In extends object, Out>(list: unknown, what: string, take: (item: In, i: number) => Out): readonly Out[] {
  if (!Array.isArray(list)) throw new PlanRefused(`${what} are not a list`);
  const length = list.length;
  const out: Out[] = [];
  for (let i = 0; i < length; i++) {
    if (!Object.hasOwn(list, i)) throw new PlanRefused(`${what} have no item ${i}`);
    const item: unknown = list[i];
    if (typeof item !== 'object' || item === null) throw new PlanRefused(`item ${i} of ${what} is not an object`);
    out.push(take(item as In, i));
  }
  return Object.freeze(out);
}

/**
 * Checks a snapshot's numbering against the store's head (its last commit and the
 * book's last entry): the commit is the head plus one, and the entries continue the
 * book without a gap, so a stale or second writer is refused rather than interleaved.
 * Reads only the snapshot, which the adapter owns, so it runs inside the adapter's
 * write with no caller code. A plan it refuses commits nothing.
 */
export function checkNumbering(stored: StoredCommit, head: Head): void {
  if (stored.commit !== head.commit + 1) throw new PlanRefused(`commit ${stored.commit} is not the head ${head.commit} plus one`);
  stored.entries.forEach((e, i) => {
    if (e.seq !== head.seq + 1 + i) throw new PlanRefused(`entry ${e.seq} in commit ${stored.commit} should be ${head.seq + 1 + i}`);
  });
}

/**
 * Takes a plan whole and checks it against the head: `snapshotPlan`, then
 * `checkNumbering`. For an adapter with no transaction to keep caller code out of
 * (the memory store); an adapter with one snapshots before it and checks numbering inside.
 */
export function checkPlan(plan: CommitPlan, head: Head): StoredCommit {
  const stored = snapshotPlan(plan);
  checkNumbering(stored, head);
  return stored;
}
