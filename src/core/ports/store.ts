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
 * Checks a plan against the store's head (its last commit and the book's last entry)
 * and returns a frozen copy, so nothing the caller does after the call can change
 * what is written (pin 1). Every adapter checks with this, before it writes
 * anything; a plan it refuses commits nothing.
 */
export function checkPlan(plan: CommitPlan, head: Head): StoredCommit {
  if (plan.commit !== head.commit + 1) throw new PlanRefused(`commit ${plan.commit} is not the head ${head.commit} plus one`);
  if (plan.entries.length === 0 && plan.records.length === 0) throw new PlanRefused(`commit ${plan.commit} has nothing to write`);
  if (typeof plan.row?.text !== 'string' || plan.row.text === '') throw new PlanRefused(`commit ${plan.commit} has no row`);
  const row = Object.freeze({ text: plan.row.text });
  const entries = plan.entries.map((e, i) => {
    if (e.seq !== head.seq + 1 + i) throw new PlanRefused(`entry ${e.seq} in commit ${plan.commit} should be ${head.seq + 1 + i}`);
    if (typeof e.text !== 'string' || e.text === '') throw new PlanRefused(`entry ${e.seq} has no text`);
    return Object.freeze({ seq: e.seq, text: e.text });
  });
  const records = plan.records.map((r, i) => {
    if (typeof r.text !== 'string' || r.text === '') throw new PlanRefused(`record ${i} of commit ${plan.commit} has no text`);
    return Object.freeze({ text: r.text });
  });
  return Object.freeze({ commit: plan.commit, row, entries: Object.freeze(entries), records: Object.freeze(records) });
}
