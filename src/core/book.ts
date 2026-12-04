// The book's entries, batches and chain: Part 1, sections 3 and 4, with the salt of
// Part 4, section 7. A batch is built whole, in memory, before it goes near the store
// (Part 11, pin 1), and its entries are already canonical text.
//
// The schema checks each entry's envelope and its kind's payload. What one entry must
// be beside another (the writer's checks, the warrant rule) is not here, and neither
// are the schemas a payload's `what` or `part` names.
import { canonicalJson, type Json } from './canonical.ts';
import { keyText, salt, type DrawKey, type Secrets } from './draw.ts';
import { sha256, toHex, utf8 } from './hash.ts';
import type { StoredEntry } from './ports/store.ts';
import type { SchemaError, SchemaSet } from './schema.ts';
import { readJson } from './strict-json.ts';

const ENTRY_SCHEMA = 'urn:atra:zero:book:entry';

export type EntryKind = 'said' | 'speech' | 'shown' | 'whispered' | 'aside' | 'call' | 'return' | 'world' | 'prepared' | 'correction';
export type Writer = 'relay' | 'narrator' | 'engine' | 'preparer' | 'steward';
export type EntryClass = 'patent' | 'sealed' | 'blind' | { readonly close: string };

/** An entry to be, less what the engine fills in: its number, batch, `prev`, `written`, request and salt. */
export interface EntryDraft {
  readonly kind: EntryKind;
  readonly writer: Writer;
  readonly class: EntryClass;
  readonly audience: Json;
  readonly fiction: Json;
  readonly payload: { readonly [field: string]: Json };
  /** The `next` return that opened the scene; null outside any scene. */
  readonly scene?: number | null;
  /** The occasion's identity. Required on a blind entry, whose salt comes from it. */
  readonly key?: DrawKey;
  readonly cites?: readonly number[];
  readonly answers?: number;
}

/** Where a book stands: its last entry's number and digest. */
export interface ChainHead {
  readonly seq: number;
  readonly digest: string;
}

export interface BatchContext {
  /** Real time, UTC, in RFC 3339. */
  readonly written: string;
  /** The token of the request that writes the batch; none for a batch no request owns. */
  readonly request?: string;
  readonly secrets: Secrets;
  readonly schemas: SchemaSet;
}

export interface Batch {
  readonly entries: readonly StoredEntry[];
  readonly head: ChainHead;
}

/** A batch that can't be built. Nothing of it exists. `index` is the entry's place in it, from 0. */
export class BatchRefused extends Error {
  readonly index: number;
  readonly errors: readonly SchemaError[];
  constructor(index: number, message: string, errors: readonly SchemaError[] = []) {
    super(`entry ${index} of the batch: ${message}`);
    this.name = 'BatchRefused';
    this.index = index;
    this.errors = errors;
  }
}

/** SHA-256 of a text already in canonical form. */
function digestOf(text: string): string {
  return toHex(sha256(utf8(text)));
}

/** An empty book's head. Entry 1's `prev` is the digest of the genesis record, given in canonical form. */
export function emptyBook(genesis: string): ChainHead {
  return { seq: 0, digest: digestOf(genesis) };
}

/**
 * Builds a batch to follow `head`: consecutive numbers, each entry's `batch` the
 * first's, each `prev` the digest of the entry before, and the request's token on the
 * first entry alone. All of it is checked, or none of it is returned.
 */
export function buildBatch(head: ChainHead, drafts: readonly EntryDraft[], context: BatchContext): Batch {
  if (drafts.length === 0) throw new BatchRefused(0, 'a batch holds at least one entry');
  const first = head.seq + 1;
  const entries: StoredEntry[] = [];
  let at = head;
  for (const [index, draft] of drafts.entries()) {
    const seq = at.seq + 1;
    const entry: Record<string, unknown> = {
      seq,
      prev: at.digest,
      batch: first,
      kind: draft.kind,
      writer: draft.writer,
      class: draft.class,
      audience: draft.audience,
      fiction: draft.fiction,
      written: context.written,
      payload: payloadOf(draft, index, context.secrets),
    };
    if (draft.scene !== undefined) entry.scene = draft.scene;
    if (draft.key !== undefined) entry.key = keyText(draft.key);
    if (draft.cites !== undefined) entry.cites = draft.cites;
    if (draft.answers !== undefined) entry.answers = draft.answers;
    if (index === 0 && context.request !== undefined) entry.request = context.request;

    const text = canonicalJson(entry);
    // The text is what will be stored, so the text is what is checked.
    const verdict = context.schemas.validate(ENTRY_SCHEMA, JSON.parse(text));
    if (!verdict.valid) throw new BatchRefused(index, `its schema refuses it: ${verdict.errors.at(-1)?.error ?? ''}`, verdict.errors);
    entries.push(Object.freeze({ seq, text }));
    at = { seq, digest: digestOf(text) };
  }
  return Object.freeze({ entries: Object.freeze(entries), head: Object.freeze(at) });
}

/**
 * A blind entry's payload carries its salt, derived from the entry's key under the
 * seed, or under the confessional key for the `account` entry (Part 4, section 7).
 * Only this function writes one.
 */
function payloadOf(draft: EntryDraft, index: number, secrets: Secrets): { readonly [field: string]: Json } {
  if (Object.hasOwn(draft.payload, 'salt')) throw new BatchRefused(index, "a salt is the engine's to write");
  if (draft.class !== 'blind') return draft.payload;
  if (draft.key === undefined) throw new BatchRefused(index, 'a blind entry needs its key');
  const account = draft.kind === 'world' && draft.payload.what === 'account';
  return { ...draft.payload, salt: salt(account ? secrets.confessionalKey : secrets.seed, draft.key) };
}

/**
 * What is wrong with the first entry that fails:
 * `text`: not strict JSON in canonical form; `schema`: refused by its schema;
 * `gap`: not the next number; `prev`: not the digest of the entry before;
 * `batch`: neither begins a batch nor continues the one before;
 * `request`: a token on an entry that isn't its batch's first.
 */
export type ChainFault = 'text' | 'schema' | 'gap' | 'prev' | 'batch' | 'request';

export type ChainReport =
  | { readonly match: true; readonly head: ChainHead }
  | { readonly match: false; readonly seq: number; readonly fault: ChainFault };

/**
 * Checks a book's entries in order, a portion at a time, so a long book needn't be
 * held whole. After a mismatch it reports that same mismatch for good.
 */
export class ChainReader {
  readonly #schemas: SchemaSet;
  #head: ChainHead;
  #batch = 0;
  #failed: ChainReport | undefined;

  constructor(genesis: string, schemas: SchemaSet) {
    this.#schemas = schemas;
    this.#head = emptyBook(genesis);
  }

  read(entries: Iterable<StoredEntry>): ChainReport {
    for (const entry of entries) {
      if (this.#failed !== undefined) break;
      const fault = this.#next(entry);
      if (fault !== undefined) this.#failed = { match: false, seq: this.#head.seq + 1, fault };
    }
    return this.#failed ?? { match: true, head: this.#head };
  }

  #next(stored: StoredEntry): ChainFault | undefined {
    let value: unknown;
    try {
      value = readJson(stored.text);
      if (canonicalJson(value) !== stored.text) return 'text';
    } catch {
      return 'text';
    }
    if (!this.#schemas.validate(ENTRY_SCHEMA, value).valid) return 'schema';
    const entry = value as { seq: number; prev: string; batch: number; request?: string };
    const seq = this.#head.seq + 1;
    if (stored.seq !== seq || entry.seq !== seq) return 'gap';
    if (entry.prev !== this.#head.digest) return 'prev';
    if (entry.batch !== seq && entry.batch !== this.#batch) return 'batch';
    if (entry.request !== undefined && entry.batch !== seq) return 'request';
    this.#batch = entry.batch;
    this.#head = { seq, digest: digestOf(stored.text) };
    return undefined;
  }
}
