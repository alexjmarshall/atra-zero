// The request ledger's records (Part 8, section 4): operational transitions, committed
// with the book and never facts of the world. This file types and builds them;
// ledger-fold.ts says which are lawful, and what state they add up to.
import { canonicalBytes, canonicalJson, type Json } from './canonical.ts';
import { canonicalDigest, concatBytes, sha256, toHex, utf8 } from './hash.ts';
import type { StoredRecord } from './ports/store.ts';
import type { SchemaError, SchemaSet } from './schema.ts';
import { readJson, StrictJsonError } from './strict-json.ts';

export const RECORD_SCHEMA = 'urn:atra:zero:crash:record';

/** The store's commit, the book's last entry once it was durable, and the record's place in it. */
export interface Position {
  readonly commit: number;
  readonly at: number;
  readonly n: number;
}

export interface Sender {
  readonly party: 'relay' | 'narrator' | 'steward' | 'author' | 'preparer';
  readonly player?: string;
  readonly campaign: string;
}

/** One attempt of the preparer. */
export interface Run {
  readonly key: string;
  readonly n: number;
  readonly generation: number;
  readonly life: number;
}

export interface EventId {
  readonly at: number;
  readonly n: number;
}

export type Operation =
  | 'message'
  | 'aside'
  | 'call'
  | 'post'
  | 'next'
  | 'correction'
  | 'session'
  | 'close'
  | 'release'
  | 'acknowledgement'
  | 'registration'
  | 'submission';
export type OccasionKind = 'a finding' | 'an answer' | 'the pass' | 'a ruling';
export type Stream = 'book' | 'asides' | 'hand-offs' | 'steward';
export type Payload = { readonly [field: string]: Json };

interface Of<K extends string> {
  readonly position: Position;
  readonly kind: K;
}

export interface Admission extends Of<'admission'> {
  readonly token: string;
  readonly sender: Sender;
  readonly generation: number;
  readonly operation: Operation;
  readonly digest: string;
  readonly request: Payload;
}

export interface Receipt extends Of<'receipt'> {
  readonly token: string;
  readonly generation: number;
  readonly as_of: number;
  readonly answer: 'wrote' | 'operational' | 'replayed' | 'found' | 'waiting' | 'refused';
  readonly batches?: readonly number[];
  readonly refers?: readonly number[];
  readonly records?: readonly Position[];
  readonly reply?: Json;
}

export interface WaitOpened extends Of<'wait opened'> {
  readonly token: string;
  readonly occasion: string;
  readonly step: number;
  readonly deadline: string;
}

export interface WaitSettled extends Of<'wait settled'> {
  readonly token: string;
  readonly settled: 'found' | 'waiting';
  readonly finding?: number;
}

export interface RunStarted extends Of<'run started'> {
  readonly run: Run;
  readonly occasion_kind: OccasionKind;
  readonly as_of: number;
  readonly deadline: string;
  readonly grant?: Position;
}

export interface RunEnded extends Of<'run ended'> {
  readonly run: Run;
  readonly outcome: 'committed' | 'failed' | 'interrupted';
  readonly failure?: 'timed out' | 'submissions refused' | 'preparer died';
  readonly batch?: number;
}

export interface OccasionClosed extends Of<'occasion closed'> {
  readonly occasion: string;
  readonly occasion_kind: OccasionKind;
  readonly outcome: 'committed' | 'empty';
  readonly batch: number;
}

export interface ReleaseGranted extends Of<'release granted'> {
  readonly occasion: string;
  readonly token: string;
}

export interface ReleaseUsed extends Of<'release used'> {
  readonly occasion: string;
  readonly grant: Position;
  readonly run: Run;
}

export interface Reader {
  readonly party: 'table' | 'narrator' | 'steward';
  readonly player?: string;
}

export interface Released extends Of<'released'> {
  readonly reader: Reader;
  readonly stream: Stream;
  readonly generation: number;
  readonly from: 'start' | EventId;
  readonly through: EventId;
  readonly withheld: readonly EventId[];
}

export interface Notice {
  readonly campaign: string;
  readonly generation: number;
  readonly kind: 'tail-dropped' | 'book-damaged' | 'release-missing' | 'preparer-exhausted' | 'committed-empty' | 'copy-failed';
  readonly cause: Position | { readonly report: string };
  readonly concerns?: { readonly entry?: number; readonly key?: string; readonly n?: number };
  readonly bytes?: number;
  readonly report?: string;
  /** For *release-missing* only: the release the store's latest opening names, which the bundle lacks (section 44). */
  readonly release?: string;
}

export interface NoticeRaised extends Of<'notice raised'> {
  readonly notice: Notice;
}

export interface NoticeAcknowledged extends Of<'notice acknowledged'> {
  readonly raised: Position;
  readonly token: string;
}

export interface Opening extends Of<'opening'> {
  readonly generation: number;
  readonly life: number;
  readonly release: string;
  readonly tails?: readonly { readonly report: string; readonly bytes: number }[];
}

export interface Copy extends Of<'copy'> {
  readonly generation: number;
  readonly copy: string;
  readonly session: number;
  readonly holds: Position;
}

export interface Generation extends Of<'generation'> {
  readonly generation: number;
  readonly copy: string;
  readonly counter: number;
  readonly intent: string;
}

export type LedgerRecord =
  | Admission
  | Receipt
  | WaitOpened
  | WaitSettled
  | RunStarted
  | RunEnded
  | OccasionClosed
  | ReleaseGranted
  | ReleaseUsed
  | Released
  | NoticeRaised
  | NoticeAcknowledged
  | Opening
  | Copy
  | Generation;

type WithoutPosition<R> = R extends LedgerRecord ? Omit<R, 'position'> : never;

/** A record to be, less its position. */
export type RecordDraft = WithoutPosition<LedgerRecord>;

/** A record that can't be built. `index` is its place in the commit, from 0. */
export class RecordRefused extends Error {
  readonly index: number;
  readonly errors: readonly SchemaError[];
  constructor(index: number, kind: string, errors: readonly SchemaError[]) {
    super(`record ${index} of the commit: its schema refuses this ${kind}: ${errors.at(-1)?.error ?? ''}`);
    this.name = 'RecordRefused';
    this.index = index;
    this.errors = errors;
  }
}

/**
 * Builds a commit's records in the order given, each at its position. `at` is the
 * book's last entry once the commit is durable. A record may name another of the same
 * commit, or itself, by the position it will have: `{commit, at, n}`, `n` its place here.
 */
export function buildRecords(commit: number, at: number, drafts: readonly RecordDraft[], schemas: SchemaSet): readonly StoredRecord[] {
  return Object.freeze(
    drafts.map((draft, n) => {
      const text = canonicalJson({ ...draft, position: { commit, at, n } });
      // The text is what will be stored, so the text is what is checked, by the strict
      // reader the fold uses (Part 11, section 7): an unsafe integer is refused here.
      let value: Json;
      try {
        value = readJson(text);
      } catch (e) {
        if (!(e instanceof StrictJsonError)) throw e;
        throw new RecordRefused(n, draft.kind, [{ instanceLocation: '#', keywordLocation: '', error: `not strict JSON: ${e.message}` }]);
      }
      const verdict = schemas.validate(RECORD_SCHEMA, value);
      if (!verdict.valid) throw new RecordRefused(n, draft.kind, verdict.errors);
      return Object.freeze({ text });
    }),
  );
}

/** An admission's digest: SHA-256 of the canonical object {operation, payload}. */
export function requestDigest(operation: Operation, payload: Payload): string {
  return canonicalDigest({ operation, payload });
}

/** The token of a preparer's submission, derived from its run and ordinal (Part 8, section 5). */
export function submissionToken(run: Run, ordinal: number): string {
  const identity = canonicalBytes([run.generation, run.key, run.n, run.life, ordinal]);
  return `sub-${toHex(sha256(concatBytes(utf8('atra-zero:submission\0'), identity))).slice(0, 60)}`;
}

/**
 * A commit's records in the one order its readers take them: its admissions, then the rest as they stand. The order
 * inside a commit decides nothing (Part 8, section 28), so what stands beside an admission belongs to it wherever it is.
 */
export function admissionsFirst<R extends { readonly kind: string }>(records: readonly R[]): R[] {
  const admission = (r: R): boolean => r.kind === 'admission';
  return [...records.filter(admission), ...records.filter((r) => !admission(r))];
}

/**
 * Whether a message is a tap and nothing else (section 5; Part 3, section 4.2). Only such a message has its declaration
 * written as its said entry's, and only it may stay open after its first commit, for its step to answer. One with
 * words runs no step and is answered in its first commit, whether or not it carries a tap too.
 */
export function isTapAlone(message: { readonly [field: string]: Json }): boolean {
  return message.declares !== undefined && message.text === '';
}
