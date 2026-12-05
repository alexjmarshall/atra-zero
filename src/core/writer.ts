// The writer: Part 1, section 3 (*One writer, one sequence*); Part 8, sections 3
// and 4 (*Written means durable*; the request ledger); Part 11, section 8, pins 1
// and 2.
//
// One writer builds each commit whole, in memory, from a batch and the ledger
// records that go with it (or records alone), and hands it to the store as a plan.
// Commits are taken one at a time, in the order asked. A write resolves only once
// the store reports the commit durable, so nothing about it can leave the engine
// before then: whatever sends a reply, a page or a notice awaits it.
//
// A failure the store reports as `WriteFailed` committed nothing: the write is
// answered `engine-fault`, and the writer takes nothing more until the book is
// opened again (`reopen`). Any other failure, or a report the writer can't square
// with the plan it handed over, has an outcome the engine can't know, and is a kill
// (A72): the writer stops for good, and its owner must stop the engine.
import { buildBatch, emptyBook, type ChainHead, type EntryDraft } from './book.ts';
import type { Secrets } from './draw.ts';
import { sha256, toHex, utf8 } from './hash.ts';
import { buildRecords, type Position, type RecordDraft, type Receipt } from './ledger.ts';
import { WriteFailed, type Store, type StoredCommit, type StoredEntry, type StoredRecord } from './ports/store.ts';
import { commitRow } from './row.ts';
import type { SchemaSet } from './schema.ts';

/** What one commit is to hold: a batch with its records, or records alone (Part 8, section 4). */
export interface WriteOrder {
  /** The batch's entries, in order; none for a commit of records alone. */
  readonly entries?: readonly EntryDraft[];
  /** The token of the request that owns the batch, put on its first entry alone. */
  readonly request?: string;
  /** The ledger records, in order; each is given its position here. */
  readonly records?: readonly RecordDraft[];
  /** The receipt this commit settles, if any, put after the other records (Part 8, section 5). */
  readonly receipt?: ReceiptOrder;
  /** Real time, UTC, in RFC 3339, for the batch's `written`. */
  readonly written: string;
}

/**
 * A receipt the writer completes as it builds the commit, since only it knows where the
 * commit lands: `as_of` is the book's last entry once the commit is durable, and
 * `batches` are the request's earlier batches with this commit's batch added when it
 * carries the receipt's token. With `ownRecords`, the receipt names every record of the
 * commit other than admissions (an *operational* answer's records).
 */
export interface ReceiptOrder {
  readonly token: string;
  readonly generation: number;
  readonly answer: Receipt['answer'];
  /** The first entry of each batch the request wrote in earlier commits. */
  readonly earlier: readonly number[];
  readonly refers?: readonly number[];
  readonly ownRecords?: boolean;
  readonly reply?: Receipt['reply'];
}

/** A commit the store has reported durable. */
export interface Written {
  readonly commit: number;
  readonly entries: readonly StoredEntry[];
  readonly records: readonly StoredRecord[];
  /** The book's last entry and its digest once the commit is durable. */
  readonly head: ChainHead;
}

/** A known failed write: nothing was committed, and the request's status is `engine-fault` (Part 8, section 19). */
export class EngineFault extends Error {
  readonly status = 'engine-fault' as const;
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'EngineFault';
  }
}

/** A write whose outcome the engine can't know (A72). The engine must stop; no reply is owed. */
export class WriterKilled extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'WriterKilled';
  }
}

/** The writer takes nothing: the book must be opened again after a failed write, or the engine has stopped. */
export class WriterClosed extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WriterClosed';
  }
}

export type WriterState = 'open' | 'reopen' | 'killed';

export interface WriterOptions {
  readonly store: Store;
  readonly schemas: SchemaSet;
  readonly secrets: Secrets;
  /** Called once, when a write's outcome can't be known; the owner stops the engine. */
  readonly onKill?: (reason: WriterKilled) => void;
}

/**
 * A deep copy of an order, every part of which is JSON. An absent field is left out,
 * as canonical form leaves it; anything that isn't JSON (a number that isn't finite,
 * a function, a class instance) is refused, never turned into something else.
 */
function copyJson(value: unknown, path: string): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`${path} is not a JSON number`);
    return value;
  }
  if (Array.isArray(value)) return value.map((item, i) => copyJson(item, `${path}[${i}]`));
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) if (item !== undefined) out[key] = copyJson(item, `${path}.${key}`);
    return out;
  }
  throw new TypeError(`${path} is not JSON`);
}

function digestOf(text: string): string {
  return toHex(sha256(utf8(text)));
}

/** The chain head and commit a store stands at, read from its durable commits. */
async function standing(store: Store): Promise<{ commit: number; chain: ChainHead }> {
  const head = await store.head();
  if (head.seq === 0) return { commit: head.commit, chain: emptyBook(await store.genesis()) };
  // The last entry is in the latest commit that wrote any; walk back to it.
  for (let n = head.commit; n >= 1; n--) {
    const [c] = await store.commits(n, n);
    const last = c?.entries.at(-1);
    if (last !== undefined) {
      if (last.seq !== head.seq) throw new WriterKilled(`the store's head names entry ${head.seq}, its last entry is ${last.seq}`);
      return { commit: head.commit, chain: { seq: last.seq, digest: digestOf(last.text) } };
    }
  }
  throw new WriterKilled(`the store's head names entry ${head.seq}, and no commit holds an entry`);
}

function receiptDraft(order: ReceiptOrder, request: string | undefined, commit: number, at: number, first: number | undefined, records: readonly RecordDraft[]): RecordDraft {
  const batches = first !== undefined && request === order.token ? [...order.earlier, first] : [...order.earlier];
  const own: Position[] = [];
  if (order.ownRecords === true) records.forEach((r, n) => r.kind !== 'admission' && own.push({ commit, at, n }));
  return {
    kind: 'receipt',
    token: order.token,
    generation: order.generation,
    as_of: at,
    answer: order.answer,
    ...(batches.length > 0 ? { batches } : {}),
    ...(order.refers !== undefined ? { refers: [...order.refers] } : {}),
    ...(order.ownRecords === true ? { records: own } : {}),
    ...(order.reply !== undefined ? { reply: order.reply } : {}),
  };
}

export class BookWriter {
  readonly #store: Store;
  readonly #schemas: SchemaSet;
  readonly #secrets: Secrets;
  readonly #onKill: ((reason: WriterKilled) => void) | undefined;
  #commit: number;
  #chain: ChainHead;
  #state: WriterState = 'open';
  #queue: Promise<unknown> = Promise.resolve();

  private constructor(options: WriterOptions, commit: number, chain: ChainHead) {
    this.#store = options.store;
    this.#schemas = options.schemas;
    this.#secrets = options.secrets;
    this.#onKill = options.onKill;
    this.#commit = commit;
    this.#chain = chain;
  }

  /** A writer for the book as its store holds it now. */
  static async open(options: WriterOptions): Promise<BookWriter> {
    const { commit, chain } = await standing(options.store);
    return new BookWriter(options, commit, chain);
  }

  get state(): WriterState {
    return this.#state;
  }

  /** The last durable commit and the book's last entry, as this writer knows them. */
  get head(): { readonly commit: number; readonly chain: ChainHead } {
    return { commit: this.#commit, chain: this.#chain };
  }

  /**
   * Takes the order at the call, then builds the commit and hands it to the store,
   * after every write asked before it.
   * Resolves once the store reports it durable. A batch or record that can't be built
   * is refused before the store is reached, and the writer goes on.
   */
  write(order: WriteOrder): Promise<Written> {
    // Taken whole at the call: what the caller changes afterwards is not written.
    let taken: WriteOrder;
    try {
      taken = copyJson({ entries: order.entries, request: order.request, records: order.records, receipt: order.receipt, written: order.written }, '$') as WriteOrder;
    } catch (error) {
      return Promise.reject(error);
    }
    const run = this.#queue.then(() => this.#write(taken));
    this.#queue = run.catch(() => undefined);
    return run;
  }

  /**
   * After a failed write, takes the store's standing again, so the next commit
   * follows what is durable. The store promised the failed write committed nothing;
   * if its head has moved, that promise is broken and the outcome unknown: a kill.
   */
  reopen(): Promise<void> {
    const run = this.#queue.then(async () => {
      if (this.#state === 'killed') throw new WriterClosed('the engine has stopped');
      let now;
      try {
        now = await standing(this.#store);
      } catch (error) {
        throw this.#kill(error instanceof WriterKilled ? error.message : `reading the store's head failed: ${String(error)}`, error);
      }
      if (now.commit !== this.#commit || now.chain.seq !== this.#chain.seq || now.chain.digest !== this.#chain.digest) {
        throw this.#kill(`a failed write moved the store from commit ${this.#commit} to ${now.commit}`);
      }
      this.#state = 'open';
    });
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #write(order: WriteOrder): Promise<Written> {
    if (this.#state === 'killed') throw new WriterClosed('the engine has stopped');
    if (this.#state === 'reopen') throw new WriterClosed('a write failed; the book must be opened again');
    const drafts = order.entries ?? [];
    const given = order.records ?? [];
    if (drafts.length === 0 && given.length === 0 && order.receipt === undefined) throw new RangeError('a commit holds a batch, records, or both');
    if (drafts.length === 0 && order.request !== undefined) throw new RangeError('a request token goes on a batch, and there is none');

    // Built whole before the store is reached (pin 1): a refusal here writes nothing.
    const batch = drafts.length === 0
      ? { entries: [] as readonly StoredEntry[], head: this.#chain }
      : buildBatch(this.#chain, drafts, { written: order.written, request: order.request, secrets: this.#secrets, schemas: this.#schemas });
    const commit = this.#commit + 1;
    const recordDrafts = order.receipt === undefined ? given : [...given, receiptDraft(order.receipt, order.request, commit, batch.head.seq, batch.entries[0]?.seq, given)];
    const records = buildRecords(commit, batch.head.seq, recordDrafts, this.#schemas);
    const plan: StoredCommit = Object.freeze({ commit, row: commitRow(commit, batch.entries, records), entries: batch.entries, records });

    let reported;
    try {
      reported = await this.#store.commit(plan);
    } catch (error) {
      if (error instanceof WriteFailed) {
        this.#state = 'reopen';
        throw new EngineFault(`commit ${commit} failed and committed nothing: ${error.message}`, { cause: error });
      }
      throw this.#kill(`commit ${commit}'s outcome is unknown: ${String(error)}`, error);
    }
    if (reported?.commit !== commit || reported.seq !== batch.head.seq) {
      throw this.#kill(`the store reported commit ${String(reported?.commit)} at entry ${String(reported?.seq)} for commit ${commit} at entry ${batch.head.seq}`);
    }
    // Only now is it durable (pin 2), and only now does anything of it leave.
    this.#commit = commit;
    this.#chain = batch.head;
    return Object.freeze({ commit, entries: batch.entries, records, head: batch.head });
  }

  #kill(message: string, cause?: unknown): WriterKilled {
    const reason = new WriterKilled(message, cause === undefined ? undefined : { cause });
    if (this.#state !== 'killed') {
      this.#state = 'killed';
      this.#onKill?.(reason);
    }
    return reason;
  }
}
