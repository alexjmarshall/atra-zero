// P7-I1 and P4-T17, M1 portion. Authority: Part 1 §§3–5, 10; Part 4 §§2, 12,
// T17; Part 7 §7; Part 8 §§9, 11 (B1, B12, B13, B15, B20).
// No engine validator, hash, canonicalizer, clock, or view is used.
import { createHash } from 'node:crypto';
import type { StoredCommit } from '../../src/core/ports/store.ts';

export interface Moment { readonly day: string; readonly minute: number }
export interface BatchObligation {
  /** Physical commit number, including intervening ledger-only commits. */
  readonly commit: number;
  /** Exact ordered entry signatures required by the scripted act, independently of the engine. */
  readonly entries: readonly string[];
  /** Fiction moment reached by the batch, from the scenario, never its own entries or wall time. */
  readonly moment: Moment;
}
export interface BookObligations {
  readonly genesis: string;
  readonly batches: readonly BatchObligation[];
}

type Fields = Record<string, unknown>;
/** A conformance failure is not merely an unusable checkpoint. */
export class InvariantFailure extends Error {
  constructor(id: string, detail: string) {
    super(`${id}: ${detail}`);
    this.name = 'InvariantFailure';
  }
}
function demand(condition: unknown, id: string, detail: string): asserts condition {
  if (!condition) throw new InvariantFailure(id, detail);
}
function object(value: unknown, detail: string): Fields {
  demand(value !== null && typeof value === 'object' && !Array.isArray(value), 'P7-I1', detail);
  return value as Fields;
}
function canonical(value: unknown): string {
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    demand(Number.isFinite(value), 'P7-I1', 'non-finite JSON number');
    return JSON.stringify(value);
  }
  if (typeof value === 'string') {
    demand(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value), 'P7-I1', 'unpaired surrogate');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const fields = object(value, 'non-JSON value');
  return `{${Object.keys(fields).sort().map(k => `${canonical(k)}:${canonical(fields[k])}`).join(',')}}`;
}
function parseCanonical(text: string, label: string): Fields {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new InvariantFailure('P7-I1', `${label} is not JSON`); }
  demand(canonical(value) === text, 'P7-I1', `${label} is not canonical JSON`);
  return object(value, `${label} is not an object`);
}
const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
function signature(entry: Fields): string {
  const p = object(entry.payload, 'entry has no payload');
  switch (entry.kind) {
    case 'call': return `call:${p.verb}`;
    case 'return': return `return:${p.verb}:${p.part}`;
    case 'world': case 'prepared': return `${entry.kind}:${p.what}`;
    case 'correction': return `correction:${p.does}`;
    case 'said': case 'speech': case 'shown': case 'whispered': case 'aside': return entry.kind;
    default: throw new InvariantFailure('P7-I1', `unknown entry kind ${String(entry.kind)}`);
  }
}
function time(value: unknown): Fields {
  const t = object(value, 'missing fiction time');
  demand(typeof t.day === 'string' && /^1[3-6]\d\d-\d\d-\d\d$/.test(t.day), 'P4-T17', 'invalid fiction day');
  demand(t.minute === undefined || (typeof t.minute === 'number' && Number.isInteger(t.minute) && t.minute >= 0 && t.minute < 1440), 'P4-T17', 'invalid fiction minute');
  return t;
}
function notFuture(value: unknown, moment: Moment, seq: unknown): void {
  const t = time(value);
  const day = t.day as string;
  demand(day < moment.day || (day === moment.day && (t.minute === undefined || (t.minute as number) <= moment.minute)), 'P4-T17', `entry ${String(seq)} is later than its batch moment`);
  if (t.until !== undefined) notFuture(t.until, moment, seq);
}

/** Reused intrinsic batch shape, independent of case-member expectations. */
function checkBatchShape(entries: readonly Fields[], first: number): Fields | undefined {
  const actual = entries.map(signature);
  // Intrinsic M1 shapes as well as the act-specific obligation. Neither a rehashed
  // truncated batch nor a misplaced entry is excused by a valid chain.
  const head = entries[0]!;
  if (head.kind === 'said' || (head.kind === 'aside' && head.writer === 'relay')) {
    demand(entries.length === 1, 'P7-I1', `message batch ${first} must be a single entry in M1`);
  }
  if (actual.includes('world:session')) {
    demand(actual.length === 1 && actual[0] === 'world:session', 'P7-I1', `session batch ${first} must be a single entry in M1`);
  }
  const correction = entries.find(e => e.kind === 'correction');
  if (correction !== undefined) {
    demand(correction === head && entries.filter(e => e.kind === 'correction').length === 1, 'P7-I1', `correction must head its own batch ${first}`);
    const p = object(correction.payload, 'correction payload');
    if (p.does !== 'amend') demand(entries.length === 1, 'P7-I1', `non-amending correction batch ${first} must be a single entry in M1`);
  }

  return correction;
}

/** The intrinsic part of the book invariant, available even when a harness
 * mechanism has no independently scripted batch census or fictional clock.
 * Check the backing bytes, not a batch expectation copied from those bytes.
 * The full checkBook below still requires the independent shape and moment.
 */
export function checkBookChain(genesis: string, commits: readonly StoredCommit[]): void {
  parseCanonical(genesis, 'genesis');
  let prev = sha(genesis), next = 1;
  for (const [i, commit] of commits.entries()) {
    demand(commit.commit === i + 1, 'P7-I1', `commit order at ${i + 1}`);
    if (commit.entries.length === 0) {
      demand(commit.records.length > 0, 'P7-I1', `empty commit ${commit.commit}`);
      continue;
    }
    const first = next;
    const entries: Fields[] = [];
    for (const stored of commit.entries) {
      const e = parseCanonical(stored.text, `entry ${next}`);
      demand(stored.seq === next && e.seq === next, 'P7-I1', `sequence gap or mismatch at ${next}`);
      demand(e.batch === first, 'P7-I1', `entry ${next} does not name batch ${first}`);
      demand(e.prev === prev, 'P7-I1', `wrong predecessor at ${next}`);
      time(e.fiction);
      prev = sha(stored.text);
      next++;
      entries.push(e);
    }
    const correction = checkBatchShape(entries, first);
    if (correction !== undefined) {
      const payload = object(correction.payload, 'correction payload');
      time(payload.speaks_of);
      for (const e of entries) if (payload.does === 'amend' && signature(e).startsWith('return:enter:'))
        demand(canonical(e.fiction) === canonical(payload.speaks_of), 'P4-T17', `amended fact ${String(e.seq)} must keep speaks_of`);
    }
  }
}

/**
 * Run on the complete durable prefix, including a resumed checkpoint's prefix.
 * The obligations must be authored from the schedule/act and governing batch rules,
 * not inferred from an actual book, the engine's validator or a clean engine run.
 * No missing contract is a pass. Ledger transition/receipt atomicity is P8-I5.
 */
export function checkBook(genesis: string, commits: readonly StoredCommit[], expected: BookObligations): void {
  parseCanonical(genesis, 'genesis');
  demand(genesis === expected.genesis, 'P7-I1', 'genesis differs from the independent input');
  let prev = sha(genesis), next = 1;
  const obligations = new Map<number, BatchObligation>();
  for (const b of expected.batches) {
    demand(Number.isSafeInteger(b.commit) && b.commit > 0 && b.entries.length > 0 && !obligations.has(b.commit), 'P7-I1', 'invalid or duplicate batch obligation');
    time(b.moment);
    demand(Number.isInteger(b.moment.minute), 'P4-T17', 'batch moment must specify a minute');
    obligations.set(b.commit, b);
  }
  for (const [i, commit] of commits.entries()) {
    demand(commit.commit === i + 1, 'P7-I1', `commit order at ${i + 1}`);
    const obligation = obligations.get(commit.commit);
    if (commit.entries.length === 0) {
      demand(obligation === undefined, 'P7-I1', `entire batch missing at commit ${commit.commit}`);
      demand(commit.records.length > 0, 'P7-I1', `empty commit ${commit.commit}`);
      continue;
    }
    demand(obligation !== undefined, 'P7-I1', `no independent obligation for commit ${commit.commit}`);
    const first = next;
    const entries: Fields[] = [];
    for (const stored of commit.entries) {
      const e = parseCanonical(stored.text, `entry ${next}`);
      demand(stored.seq === next && e.seq === next, 'P7-I1', `sequence gap or mismatch at ${next}`);
      demand(e.batch === first, 'P7-I1', `entry ${next} does not name batch ${first}`);
      demand(e.prev === prev, 'P7-I1', `wrong predecessor at ${next}`);
      prev = sha(stored.text);
      next++;
      entries.push(e);
    }
    const actual = entries.map(signature);
    demand(canonical(actual) === canonical(obligation.entries), 'P7-I1', `incomplete or wrong batch ${first}: expected ${obligation.entries.join(', ')}, got ${actual.join(', ')}`);
    const correction = checkBatchShape(entries, first);
    for (const e of entries) {
      time(e.fiction);
      // Part 4 §12 exempts the correction entry's own date, not its entire batch.
      // Part 1 §10 gives amended facts that same date, but returns still obey T17.
      if (e.kind === 'correction') {
        const speaksOf = object(e.payload, 'correction payload').speaks_of;
        time(speaksOf);
        // A present/past correction need not repeat the time it speaks of.
        if (canonical(e.fiction) !== canonical(speaksOf)) notFuture(e.fiction, obligation.moment, e.seq);
        continue;
      }
      if (correction !== undefined && signature(e).startsWith('return:enter:') && object(correction.payload, 'correction payload').does === 'amend') {
        demand(canonical(e.fiction) === canonical(object(correction.payload, 'correction payload').speaks_of), 'P4-T17', `amended fact ${String(e.seq)} must keep speaks_of`);
      }
      notFuture(e.fiction, obligation.moment, e.seq);
    }
    obligations.delete(commit.commit);
  }
  demand(obligations.size === 0, 'P7-I1', `missing required batch(es) at commits ${[...obligations.keys()].join(', ')}`);
}
