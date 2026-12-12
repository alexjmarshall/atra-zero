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
//
// Every batch is checked whole before the store is reached: its envelope and content
// (`buildBatch`, Part 1, sections 2 and 4), then the writer's checks (`checkBatch`,
// Part 1, sections 4, 5, 8, 10, 14 and 20), read against the book as this writer has
// written it (each committed entry, the narrowings in force) and the batch's own
// earlier entries, and the registry. A refused batch writes nothing, and the writer
// goes on (M1.9c). There is no unchecked route: a writer given no registry knows no
// player's character, so every check that needs one refuses. The committed book is
// read at the writer's first batch, not at `open`, so a damaged store is the opening's
// to refuse `book-damaged` (Part 8, section 9); an entry the writer can't decode then
// is a known failed write (`engine-fault`, `reopen`), never a write unchecked.
import { extractNarrowings, type BookEntry, type Narrowing } from './audience.ts';
import { buildBatch, emptyBook, type ChainHead, type EntryDraft } from './book.ts';
import { checkBatch, ChecksRefused, requestFieldsProblem, type RequestFields } from './checks.ts';
import type { Secrets } from './draw.ts';
import { NotYetDue, WakeUpLost, type Clock } from './ports/clock.ts';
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
  /** A wait this commit opens (Part 8, section 5): its deadline is stamped as the commit is handed to the store. */
  readonly wait?: WaitOrder;
  /**
   * With a wait: called with its deadline at the hand-in, in the same synchronous step as the store's
   * call, and true only if a confirmed wake-up no later than it is set then (`WriterLoop.covers`).
   * False refuses the write with `WakeUpLost`, writing nothing (Part 11, section 7).
   */
  readonly covered?: (deadline: number) => boolean;
  /**
   * A deadline this commit records, fixed before the call (a run's, Part 8, section 7): with `covered`, it
   * must be covered at the hand-in as a wait's is, or the write is refused with `WakeUpLost`, writing nothing.
   */
  readonly deadline?: number;
  /**
   * The instant of the timer this commit takes (a wait's deadline, a run's), if it takes one: the clock read
   * at the hand-in, in the same synchronous step as the store's call, must have reached it, or the write is
   * refused with `NotYetDue`, writing nothing (Part 8, section 8). A commit already handed in is not undone.
   */
  readonly due?: number;
  /** The waits this commit settles, each with a glance's receipt where it carries one, in this order. */
  readonly settles?: readonly SettleOrder[];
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

/** How long a wait lasts from the instant its commit is handed to the store (Part 8, section 5). */
export const WAIT_MS = 90_000;

/**
 * A wait the commit opens. Its deadline is the operational time at which the writer hands the
 * commit to the store, plus ninety seconds, read by the writer then, never the batch's `written`.
 */
export interface WaitOrder {
  readonly token: string;
  readonly occasion: string;
  /** The waiting step; by default the last entry of this commit's batch, the step it writes. */
  readonly step?: number;
}

/**
 * A wait the commit settles: *found* by its finding (this commit's batch, its first entry the
 * record's `finding`), or *waiting* by its deadline. With `receipt`, a glance's or `ask`'s, its
 * receipt goes in the same commit (the designer's ruling #27): *found* refers to the finding's
 * entries alone, *waiting* to exactly the step its wait recorded. A `next`'s settlement has none.
 */
export interface SettleOrder {
  readonly token: string;
  readonly settled: 'found' | 'waiting';
  readonly receipt?: {
    readonly generation: number;
    /** The first entry of each batch the request wrote. */
    readonly earlier: readonly number[];
    /** For *waiting*: the step its wait recorded. */
    readonly step?: number;
  };
}

/** A commit the store has reported durable. */
export interface Written {
  readonly commit: number;
  readonly entries: readonly StoredEntry[];
  readonly records: readonly StoredRecord[];
  /** The book's last entry and its digest once the commit is durable. */
  readonly head: ChainHead;
  /** The operational time the writer read as it handed the commit to the store, if it has a clock. */
  readonly handed?: number;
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
  /** Operational time, read as each commit is handed to the store; needed to open a wait. */
  readonly clock?: Clock;
  /** Called once, when a write's outcome can't be known; the owner stops the engine. */
  readonly onKill?: (reason: WriterKilled) => void;
  /**
   * The registry, as the writer's checks read it at each write: the character a player plays, if any
   * (Part 1, sections 4 and 5). Without one, no player plays a character, so a batch holding an entry
   * whose check needs his character (a said entry, a whisper, a close world row) is refused.
   */
  readonly registry?: WriterRegistry;
}

/** What the writer's checks read of the registry. */
export interface WriterRegistry {
  /** The character a player plays now; undefined if he plays none. */
  characterOf(player: string): string | undefined;
  /** The player a character is registered to, if any; left out, a player has only the character `characterOf` gives. */
  playerOf?(character: string): string | undefined;
}

const NO_REGISTRY: WriterRegistry = { characterOf: () => undefined };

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
    // Defined, not assigned, so a member named "__proto__" stays an ordinary member, as strict JSON
    // reads it, and no inherited setter runs (M1.13b-r1-F2).
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) Object.defineProperty(out, key, { value: copyJson(item, `${path}.${key}`), enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  throw new TypeError(`${path} is not JSON`);
}

function digestOf(text: string): string {
  return toHex(sha256(utf8(text)));
}

/** The book a store holds, decoded, for the writer's checks: each entry by its number, and its narrowings. */
interface CheckedBook {
  readonly entries: Map<number, BookEntry>;
  readonly narrowings: Narrowing[];
}

/**
 * The committed book, decoded for the writer's checks, read through `commit`. Read when the writer first needs
 * it, at its first batch, never at `open`: a book is checked at opening (Part 8, section 9, step 2) before
 * anything is written, and a writer opened on a damaged store must not pre-empt that check's `book-damaged`
 * refusal with a failure of its own (M1.9c-r0-F1). An entry it can't decode is a known failed write: nothing
 * is written, and the writer takes nothing until the book is opened again, whose checks name the damage.
 */
async function bookOf(store: Store, commit: number): Promise<CheckedBook> {
  const entries = new Map<number, BookEntry>();
  const narrowings: Narrowing[] = [];
  if (commit > 0) {
    for (const c of await store.commits(1, commit)) {
      for (const e of c.entries) {
        try {
          const entry = JSON.parse(e.text) as BookEntry;
          narrowings.push(...extractNarrowings([entry]));
          entries.set(e.seq, entry);
        } catch (error) {
          throw new BookUnreadable(e.seq, error);
        }
      }
    }
  }
  return { entries, narrowings };
}

/** A committed entry the writer can't decode for its checks: the store is the opening's to judge. */
class BookUnreadable extends Error {
  constructor(seq: number, cause: unknown) {
    super(`entry ${seq} of the committed book can't be read for the writer's checks: ${String(cause)}`, { cause });
    this.name = 'BookUnreadable';
  }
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
  readonly #clock: Clock | undefined;
  readonly #registry: WriterRegistry;
  /** The committed book, read at the first batch (`bookOf`), then kept as each commit is durable. */
  #book: CheckedBook | undefined;
  #commit: number;
  #chain: ChainHead;
  #state: WriterState = 'open';
  #queue: Promise<unknown> = Promise.resolve();

  private constructor(options: WriterOptions, commit: number, chain: ChainHead) {
    this.#store = options.store;
    this.#schemas = options.schemas;
    this.#secrets = options.secrets;
    this.#onKill = options.onKill;
    this.#clock = options.clock;
    this.#registry = options.registry ?? NO_REGISTRY;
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
      taken = copyJson({ entries: order.entries, request: order.request, records: order.records, receipt: order.receipt, wait: order.wait, settles: order.settles, written: order.written, deadline: order.deadline, due: order.due }, '$') as WriteOrder;
    } catch (error) {
      return Promise.reject(error);
    }
    if (order.covered !== undefined) taken = { ...taken, covered: order.covered };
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
    const settles = order.settles ?? [];
    if (drafts.length === 0 && given.length === 0 && order.receipt === undefined && order.wait === undefined && settles.length === 0) throw new RangeError('a commit holds a batch, records, or both');
    if (drafts.length === 0 && order.request !== undefined) throw new RangeError('a request token goes on a batch, and there is none');
    if (order.wait !== undefined && this.#clock === undefined) throw new RangeError('a wait is opened by a writer with a clock');
    if (order.due !== undefined && this.#clock === undefined) throw new RangeError('a timer is taken by a writer with a clock');
    if (order.wait !== undefined && order.wait.step === undefined && drafts.length === 0) throw new RangeError('a wait with no step of its own names its waiting step');
    if (settles.some((s) => s.settled === 'found') && drafts.length === 0) throw new RangeError('a wait is settled found by its finding, and this commit holds none');
    if (new Set(settles.map((s) => s.token)).size !== settles.length) throw new RangeError('a wait is settled once');
    for (const s of settles) if (s.settled === 'waiting' && s.receipt !== undefined && s.receipt.step === undefined) throw new RangeError('a waiting receipt refers to the step its wait recorded');

    // Built whole before the store is reached (pin 1): a refusal here writes nothing.
    const batch = drafts.length === 0
      ? { entries: [] as readonly StoredEntry[], head: this.#chain }
      : buildBatch(this.#chain, drafts, { written: order.written, request: order.request, secrets: this.#secrets, schemas: this.#schemas });
    // The writer's checks, on the batch as it will be stored, against the book before it (M1.9c).
    const decoded = batch.entries.map((e) => JSON.parse(e.text) as BookEntry);
    if (decoded.length > 0) {
      if (this.#book === undefined) {
        try {
          this.#book = await bookOf(this.#store, this.#commit);
        } catch (error) {
          if (!(error instanceof BookUnreadable)) throw error;
          this.#state = 'reopen';
          throw new EngineFault(`commit ${this.#commit + 1} was not written: ${error.message}`, { cause: error });
        }
      }
      const book = this.#book;
      checkBatch(decoded, {
        schemas: this.#schemas,
        book: {
          entry: (seq) => book.entries.get(seq),
          characterOf: (player) => this.#registry.characterOf(player),
          ...(this.#registry.playerOf === undefined ? {} : { playerOf: (character: string) => this.#registry.playerOf!(character) }),
          // In force for a correction: those committed, and those earlier in this batch.
          narrowings: [...book.narrowings, ...extractNarrowings(decoded)],
        },
      });
    }
    // What the desk made of a request, against the request as this commit admits it.
    const admission = order.request === undefined ? undefined : given.find((r) => r.kind === 'admission' && r.token === order.request);
    const mismatch = admission === undefined || decoded.length === 0 ? undefined : requestFieldsProblem(decoded[0]!, admission as unknown as RequestFields);
    if (mismatch !== undefined) throw new ChecksRefused([{ index: 0, check: 'request-fields', reason: mismatch }]);
    const commit = this.#commit + 1;
    const at = batch.head.seq;
    const first = batch.entries[0]?.seq;
    const waits: RecordDraft[] = [];
    // Read now: from here to the store's call nothing waits, so this is the hand-in time.
    const handed = this.#clock?.now();
    if (order.wait !== undefined) {
      waits.push({ kind: 'wait opened', token: order.wait.token, occasion: order.wait.occasion, step: order.wait.step ?? at, deadline: new Date(handed! + WAIT_MS).toISOString() });
    }
    for (const s of settles) {
      waits.push(s.settled === 'found' ? { kind: 'wait settled', token: s.token, settled: 'found', finding: first! } : { kind: 'wait settled', token: s.token, settled: 'waiting' });
      if (s.receipt === undefined) continue;
      const refers = s.settled === 'found' ? batch.entries.map((e) => e.seq) : [s.receipt.step!];
      waits.push({ kind: 'receipt', token: s.token, generation: s.receipt.generation, as_of: at, answer: s.settled, ...(s.receipt.earlier.length > 0 ? { batches: [...s.receipt.earlier] } : {}), refers });
    }
    const withWaits = [...given, ...waits];
    const recordDrafts = order.receipt === undefined ? withWaits : [...withWaits, receiptDraft(order.receipt, order.request, commit, at, first, withWaits)];
    const records = buildRecords(commit, batch.head.seq, recordDrafts, this.#schemas);
    const plan: StoredCommit = Object.freeze({ commit, row: commitRow(commit, batch.entries, records), entries: batch.entries, records });

    // A timer stepped back past since it was taken is not yet due again: nothing is handed in (section 8).
    if (order.due !== undefined && handed! < order.due) throw new NotYetDue(order.due, handed!);
    if (order.covered !== undefined) {
      if (order.wait !== undefined && !order.covered(handed! + WAIT_MS)) throw new WakeUpLost(handed! + WAIT_MS);
      if (order.deadline !== undefined && !order.covered(order.deadline)) throw new WakeUpLost(order.deadline);
    }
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
    // A book not yet read is read whole, this commit included, when a batch first needs it.
    if (this.#book !== undefined) {
      for (const e of decoded) this.#book.entries.set(e.seq, e);
      this.#book.narrowings.push(...extractNarrowings(decoded));
    }
    return Object.freeze({ commit, entries: batch.entries, records, head: batch.head, ...(handed === undefined ? {} : { handed }) });
  }

  /**
   * Kills the writer for what must follow a durable commit and may not have (a session's anchor, section 10): the
   * outcome is unknown, as a write's is (A72), so nothing more is written and no reply is owed. The next opening
   * reconciles it. Returns the kill, for the caller to throw.
   */
  kill(message: string, cause?: unknown): WriterKilled {
    return this.#kill(message, cause);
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
