// The outbox a player's table and the steward's client keep on their own device
// (Part 8, section 6 and section 10's *returned* items; S9 to S11; Part 11, pins 8
// and 9), over two small interfaces: the device's storage, and the link to the engine.
//
// Its rules:
// - A submission is saved with its required operation before it is shown as sent, and
//   neither is changed after. The operation is never inferred from the payload's words
//   or from interface state (Part 8, section 6, ruling #26).
// - One item at a time, in the sender's order. The first item that isn't final is
//   *pending* and the rest are *queued*, in every state the storage ever holds.
// - Before every send the engine is asked about the item's token. Only *unknown*
//   sends it, with the operation, payload, generation and token it has always had.
// - An item's final state is saved with what settled it, in one write: its
//   acknowledgement (Part 8, sections 5, 6, 41 and 42), never the ledger's receipt,
//   and only one with the item's own token and generation, closed, of the answer its
//   operation can have.
// - What is shown is not the stored state: a taken item whose acknowledgement names a
//   batch is shown pending until his projection durably holds it (Part 8, section 6;
//   `written-display.ts`), while the next item is sent. One naming no batch, or
//   operational, is final at once.
// - Nothing from an earlier generation is sent. What the restored store doesn't hold
//   is *returned*, keeping its words and its operation until dismissed or composed again.
//
// The browser's and the desktop's storage come later, as does telling when a taken
// item's event is in the table's projection (M2).
import { canonicalJson, type Json } from './canonical.ts';
import { toHex } from './hash.ts';
import type { Randomness } from './ports/randomness.ts';
import { checkSender, sameSender, type Sender, type TransportStatus } from './ports/transport.ts';
import type { SchemaSet } from './schema.ts';
import { readJson } from './strict-json.ts';
import type { Projection, Stream } from './written-display.ts';

export type JsonObject = { readonly [name: string]: Json };

/** Operations a player's table may place in its outbox (Part 8, section 6). */
export type TableOperation = 'message' | 'aside';

/** Operations the steward's client may place in its outbox (Part 8, section 6). */
export type StewardOperation = 'correction' | 'session' | 'close' | 'release' | 'acknowledgement';

/** What an outbox item asks for, as its admission will record it. */
export type OutboxOperation = TableOperation | StewardOperation;

const TABLE_OPERATIONS: ReadonlySet<string> = new Set<TableOperation>(['message', 'aside']);
const STEWARD_OPERATIONS: ReadonlySet<string> = new Set<StewardOperation>(['correction', 'session', 'close', 'release', 'acknowledgement']);

/** One submission, as `crash:outbox-item` has it. */
export interface OutboxItem {
  readonly sender: Sender;
  readonly generation: number;
  readonly seq: number;
  readonly token: string;
  readonly operation: OutboxOperation;
  readonly payload: JsonObject;
  readonly state: 'queued' | 'pending' | 'taken' | 'refused' | 'returned';
  /** The acknowledgement that settled it (`crash:outbox-item`'s `receipt`): present when taken or refused, and only then. */
  readonly receipt?: JsonObject;
}

/** A refused or returned submission handed back to the composer for editing. */
export interface OutboxDraft {
  readonly operation: OutboxOperation;
  readonly payload: JsonObject;
}

export interface OutboxChange {
  /** The last sequence number ever given, kept when its item is gone so that no number is used twice. */
  readonly last: number;
  readonly put: readonly OutboxItem[];
  readonly remove: readonly number[];
}

/** The device's storage, used by one outbox at a time. */
export interface OutboxStorage {
  load(): Promise<{ readonly last: number; readonly items: readonly OutboxItem[] }>;
  /** Makes the whole change or none of it, and resolves only once it is durable. */
  write(change: OutboxChange): Promise<void>;
}

/**
 * What the engine says of an item: its acknowledgement (Part 8, section 5; never the
 * ledger's receipt), its token's state, or a transport status, which settles nothing.
 */
export type LinkAnswer =
  | { readonly kind: 'acknowledgement'; readonly acknowledgement: JsonObject }
  | { readonly kind: 'token'; readonly state: 'open' | 'unknown' }
  | { readonly kind: 'status'; readonly status: TransportStatus };

/** The way to the engine. A lost connection rejects the call. */
export interface OutboxLink {
  /** A status question about the item's token. */
  ask(item: OutboxItem): Promise<LinkAnswer>;
  /** Sends the item exactly as composed, with its token and generation. */
  send(item: OutboxItem): Promise<LinkAnswer>;
}

/**
 * Why sending stopped: nothing is left to send (`idle`); the engine is still working
 * on an item (`open`); the connection was lost (`lost`); or a status of the
 * transport. After `generation-changed`, call `connected` with the new generation.
 */
export type Stopped = 'idle' | 'open' | 'lost' | TransportStatus;

/** 128 random bits (Part 11, section 8, pin 8). */
const TOKEN_BYTES = 16;

export class Outbox {
  readonly #sender: Sender;
  readonly #storage: OutboxStorage;
  readonly #link: OutboxLink;
  readonly #randomness: Randomness;
  readonly #schemas: SchemaSet;
  #generation: number;
  #last: number;
  #items: readonly OutboxItem[];
  /** Items of an earlier generation that this one's store is known to hold. */
  #held = new Set<number>();
  #writes: Promise<unknown> = Promise.resolve();
  #failed = false;
  #sending: Promise<Stopped> | null = null;

  private constructor(sender: Sender, generation: number, storage: OutboxStorage, link: OutboxLink, randomness: Randomness, schemas: SchemaSet, last: number, items: readonly OutboxItem[]) {
    this.#sender = sender;
    this.#generation = generation;
    this.#storage = storage;
    this.#link = link;
    this.#randomness = randomness;
    this.#schemas = schemas;
    this.#last = last;
    this.#items = items;
  }

  /** Opens the sender's outbox. `generation` is the latest he knows of; call `send` or `connected` next. */
  static async open(of: {
    readonly sender: Sender;
    readonly generation: number;
    readonly storage: OutboxStorage;
    readonly link: OutboxLink;
    readonly randomness: Randomness;
    /** The shared schema bundle: every acknowledgement is held to its pinned shape before it is kept. */
    readonly schemas: SchemaSet;
  }): Promise<Outbox> {
    const sender = deepFreeze(cloneSender(checkSender(of.sender)));
    if (sender.party !== 'relay' && sender.party !== 'steward') throw new RangeError(`a ${sender.party} keeps no outbox`);
    checkGeneration(of.generation);
    const { last, items } = await of.storage.load();
    for (const item of items) {
      if (!sameSender(item.sender, sender)) throw new Error("the storage holds another sender's outbox");
      checkOperation(sender, item.operation);
      // A final item read back is held to the same rule as when it was settled.
      if (item.state === 'taken' || item.state === 'refused') {
        const again = item.receipt === undefined ? undefined : settled(item, item.receipt, of.schemas);
        if (again?.state !== item.state) throw new Error(`the storage holds item ${item.seq} ${item.state} without its acknowledgement`);
      } else if (item.receipt !== undefined) {
        throw new Error(`the storage holds item ${item.seq} ${item.state} with an acknowledgement`);
      }
    }
    const ordered = Object.freeze(items.map((item) => deepFreeze(cloneItem(item))).sort((a, b) => a.seq - b.seq));
    const generation = Math.max(of.generation, ...ordered.map((i) => i.generation));
    return new Outbox(sender, generation, of.storage, of.link, of.randomness, of.schemas, last, ordered);
  }

  /** Every item kept, in the sender's order. */
  get items(): readonly OutboxItem[] {
    return this.#items.map(cloneItem);
  }

  /**
   * Saves a submission with its operation, and resolves once it may be shown as sent.
   * `replaces` names a refused or returned item composed again: it goes in the same write.
   */
  async submit(operation: OutboxOperation, payload: JsonObject, replaces?: number): Promise<OutboxItem> {
    const validOperation = checkOperation(this.#sender, operation);
    // Copied now, so that nothing the composer does later reaches it.
    const composed = cloneJsonObject(payload, 'a payload');
    const put = await this.#write(() => {
      if (replaces !== undefined && !['refused', 'returned'].includes(this.#item(replaces).state)) {
        throw new RangeError(`item ${replaces} is neither refused nor returned`);
      }
      const item: OutboxItem = {
        sender: this.#sender,
        generation: this.#generation,
        seq: this.#last + 1,
        token: toHex(this.#randomness.bytes(TOKEN_BYTES)),
        operation: validOperation,
        payload: composed,
        state: 'queued',
      };
      return { put: [item], remove: replaces === undefined ? [] : [replaces] };
    });
    return put[0]!;
  }

  /** Returns a fresh copy of a refused or returned item's operation and payload for the composer. */
  draft(seq: number): OutboxDraft {
    const item = this.#item(seq);
    if (!['refused', 'returned'].includes(item.state)) {
      throw new RangeError(`item ${seq} is neither refused nor returned`);
    }
    return {
      operation: item.operation,
      payload: cloneJsonObject(item.payload, 'a payload'),
    };
  }

  /**
   * What the sender is shown of an item (Part 8, section 6): its state, except that a taken
   * item whose written acknowledgement names a batch is *pending* until `projection` holds
   * each of its batches, on the stream its event reaches him on, in the generation he reads;
   * then *cleared*. A restore discards the projection: an item its copy holds is pending
   * again until caught up in the restored generation, whatever was held before; one whose
   * copy discards it is returned, even if it had cleared. Until reconciliation has shown that
   * the restored store holds it, the restored generation's evidence proves nothing about it
   * (its positions may be reused there), so it stays pending. Nothing shown tells how a batch
   * came to be held.
   */
  shown(seq: number, projection: Projection): Shown {
    const item = this.#item(seq);
    if (item.state !== 'taken') return item.state;
    const receipt = item.receipt!;
    if (receipt.answer !== 'wrote' || (receipt.batches as readonly number[]).length === 0) return 'cleared';
    if (this.#unconfirmed(item)) return 'pending';
    const stream = streamOf(item);
    const generation = this.#generation;
    const held = (b: number): boolean => projection.applied(stream, generation, b) || (projection.caughtUp(stream, generation) ?? 0) >= b;
    return (receipt.batches as readonly number[]).every(held) ? 'cleared' : 'pending';
  }

  /**
   * Lets a final item go: a refused or returned one he dismisses, or a taken one no longer
   * shown pending, which needs his projection to say so. A taken item of an earlier
   * generation goes only once the restored store is known to hold it, whatever it shows:
   * one it doesn't hold must be returned with its words and operation (section 10), and
   * that holds for an item final at once (no batch, or operational) too.
   */
  async dismiss(seq: number, projection?: Projection): Promise<void> {
    await this.#write(() => {
      const item = this.#item(seq);
      if (!isFinal(item)) throw new RangeError(`item ${seq} isn't final`);
      if (this.#unconfirmed(item)) throw new RangeError(`item ${seq} isn't yet known held by the restored store`);
      if (item.state === 'taken' && (projection === undefined || this.shown(seq, projection) !== 'cleared')) {
        throw new RangeError(`item ${seq} is still shown pending`);
      }
      return { put: [], remove: [seq] };
    });
  }

  /** Connected, or connected again, to a store of this generation: reconciles and sends. */
  async connected(generation: number): Promise<Stopped> {
    checkGeneration(generation);
    if (generation > this.#generation) {
      this.#generation = generation;
      this.#held = new Set();
    }
    // A sending begun on the last connection may be about to stop as lost.
    await this.#sending?.catch(() => undefined);
    return this.send();
  }

  /** Reconciles the pending item and sends what waits, until something stops it. One sending runs at a time. */
  send(): Promise<Stopped> {
    this.#sending ??= this.#sendAll();
    return this.#sending;
  }

  async #sendAll(): Promise<Stopped> {
    try {
      await this.#writes; // also lets `send` record this run before it can end
      for (;;) {
        const item = this.#next();
        if (item === undefined) return 'idle';
        const generation = this.#generation;
        let answer = await reach(this.#link.ask(cloneItem(item)));
        if (generation !== this.#generation) continue; // a restore came meanwhile: ask again
        const earlier = item.generation < generation;
        const unheld = answer !== 'lost' && (answer.kind === 'token' ? answer.state === 'unknown' : answer.kind === 'status' && answer.status === 'generation-changed');
        if (unheld && earlier) {
          await this.#change(item, { state: 'returned' });
          continue;
        }
        if (answer !== 'lost' && answer.kind === 'token' && answer.state === 'unknown') {
          answer = await reach(this.#link.send(cloneItem(item)));
        }
        if (answer === 'lost') return 'lost';
        if (answer.kind === 'status') return answer.status;
        if (answer.kind === 'token') return 'open';
        await this.#change(item, settled(item, answer.acknowledgement, this.#schemas));
        if (earlier && generation === this.#generation) this.#held.add(item.seq);
      }
    } finally {
      this.#sending = null;
    }
  }

  /** The item to ask about: a taken one a restore may have lost, else the first that isn't final. */
  #next(): OutboxItem | undefined {
    return (
      this.#items.find((i) => i.state === 'taken' && i.generation < this.#generation && !this.#held.has(i.seq)) ??
      this.#items.find((i) => !isFinal(i))
    );
  }

  /** A taken item of an earlier generation that this generation's store isn't yet known to hold. */
  #unconfirmed(item: OutboxItem): boolean {
    return item.state === 'taken' && item.generation < this.#generation && !this.#held.has(item.seq);
  }

  #item(seq: number): OutboxItem {
    const item = this.#items.find((i) => i.seq === seq);
    if (item === undefined) throw new RangeError(`no item ${seq}`);
    return item;
  }

  async #change(item: OutboxItem, to: Pick<OutboxItem, 'state' | 'receipt'>): Promise<void> {
    await this.#write(() => {
      // Dismissed while the engine was being asked.
      if (!this.#items.some((i) => i.seq === item.seq)) return { put: [], remove: [] };
      const { sender, generation, seq, token, operation, payload } = item;
      return { put: [{ sender, generation, seq, token, operation, payload, ...to }], remove: [] };
    });
  }

  /** Makes one change at a time, and shows it only once it is durable. Gives the items put, as saved. */
  #write(plan: () => Pick<OutboxChange, 'put' | 'remove'>): Promise<readonly OutboxItem[]> {
    const done = this.#writes.then(async () => {
      if (this.#failed) throw new Error('a write failed: open the outbox again');
      const { put, remove } = plan();
      if (put.length + remove.length === 0) return put;
      const normalizedPut = put.map((i) => deepFreeze(cloneItem(i)));
      const changed = new Map(normalizedPut.map((i) => [i.seq, i]));
      const kept = this.#items.filter((i) => !changed.has(i.seq) && !remove.includes(i.seq));
      let items = [...kept, ...normalizedPut].sort((a, b) => a.seq - b.seq);
      // The item now first in line becomes pending, in the same write.
      const first = items.find((i) => !isFinal(i));
      if (first?.state === 'queued') {
        const pending: OutboxItem = deepFreeze(cloneItem({ ...first, state: 'pending' }));
        changed.set(pending.seq, pending);
        items = items.map((i) => (i === first ? pending : i));
      }
      const last = Math.max(this.#last, ...changed.keys());
      try {
        await this.#storage.write({ last, put: [...changed.values()].map(cloneItem), remove: [...remove] });
      } catch (error) {
        this.#failed = true; // whether it was saved isn't known
        throw error;
      }
      this.#last = last;
      this.#items = Object.freeze(items);
      return normalizedPut.map((i) => cloneItem(changed.get(i.seq)!));
    });
    this.#writes = done.catch(() => undefined);
    return done;
  }
}

/** What an item is shown as: its state, or a taken item *pending* until its batches are held, then *cleared*. */
export type Shown = 'queued' | 'pending' | 'cleared' | 'refused' | 'returned';

/** The stream an item's batch reaches its sender on: the steward's, his asides, or the book. */
export function streamOf(item: Pick<OutboxItem, 'sender' | 'operation'>): Stream {
  if (item.sender.party === 'steward') return 'steward';
  return item.operation === 'aside' ? 'asides' : 'book';
}

function isFinal(item: OutboxItem): boolean {
  return item.state !== 'queued' && item.state !== 'pending';
}

function checkGeneration(generation: number): void {
  if (!Number.isSafeInteger(generation) || generation < 1) throw new RangeError(`not a generation: ${generation}`);
}

/** Checks that an operation belongs to the sender's role vocabulary (Part 8, section 6). */
export function checkOperation(sender: Sender, operation: unknown): OutboxOperation {
  if (typeof operation !== 'string') throw new RangeError('an outbox item requires an operation');
  const allowed = sender.party === 'relay' ? TABLE_OPERATIONS : sender.party === 'steward' ? STEWARD_OPERATIONS : null;
  if (allowed === null || !allowed.has(operation)) {
    throw new RangeError(`operation "${operation}" is not permitted for a ${sender.party}`);
  }
  return operation as OutboxOperation;
}

async function reach(call: Promise<LinkAnswer>): Promise<LinkAnswer | 'lost'> {
  try {
    return await call;
  } catch {
    return 'lost';
  }
}

/** Each answer a device keeps and its pinned acknowledgement shape (Part 8, sections 5 and 42). */
const REPLY_SCHEMAS: Readonly<Record<string, string>> = {
  wrote: 'urn:atra:zero:crash:reply:wrote',
  refused: 'urn:atra:zero:crash:reply:refused',
  operational: 'urn:atra:zero:crash:reply:operational',
};

/** The written requests: answered *wrote* (Part 8, section 5). */
const WRITTEN: ReadonlySet<string> = new Set<OutboxOperation>(['message', 'aside', 'correction', 'session', 'close']);

/** The steward's operational requests and the one result each can have (Part 8, sections 6, 7 and 9). */
const OPERATIONAL: Readonly<Record<string, string>> = { release: 'granted', acknowledgement: 'acknowledged' };

/**
 * The state an acknowledgement gives its item (Part 8, sections 5, 6, 41 and 42). It must be
 * the item's own (its token and generation), closed, and of an answer its operation can
 * have: *wrote* for a written request, its own result for an operational one, *refused*
 * for any. Anything else, a ledger receipt included, is refused, and the item keeps waiting.
 */
function settled(item: OutboxItem, acknowledgement: JsonObject, schemas: SchemaSet): Pick<OutboxItem, 'state' | 'receipt'> {
  const copy = cloneJsonObject(acknowledgement, 'an acknowledgement');
  if (copy.token !== item.token || copy.generation !== item.generation) {
    throw new Error(`the answer to item ${item.seq} is not its acknowledgement`);
  }
  // The whole acknowledgement, nested refusals included, against its pinned shape, before
  // anything is written: a field the shape doesn't allow never reaches the device's storage.
  const shape = REPLY_SCHEMAS[String(copy.answer)];
  if (shape !== undefined && !schemas.validate(shape, copy).valid) {
    throw new Error(`the ${String(copy.answer)} answer to item ${item.seq} is not a ${shape} acknowledgement`);
  }
  const closed = (...fields: string[]): boolean => {
    const keys = Object.keys(copy).sort();
    const want = ['answer', 'generation', 'token', ...fields].sort();
    return keys.length === want.length && keys.every((k, i) => k === want[i]);
  };
  if (copy.answer === 'refused') {
    if (!closed('refused') || !Array.isArray(copy.refused) || copy.refused.length === 0) {
      throw new Error(`the refusal of item ${item.seq} is not a closed refused acknowledgement`);
    }
    return { state: 'refused', receipt: copy };
  }
  if (copy.answer === 'wrote' && WRITTEN.has(item.operation)) {
    const batches = copy.batches;
    if (!closed('batches') || !Array.isArray(batches) || batches.some((b) => !Number.isSafeInteger(b) || (b as number) < 1) || new Set(batches).size !== batches.length) {
      throw new Error(`the answer to item ${item.seq} is not a closed written acknowledgement`);
    }
    return { state: 'taken', receipt: copy };
  }
  if (copy.answer === 'operational' && OPERATIONAL[item.operation] !== undefined) {
    if (!closed('done') || copy.done !== OPERATIONAL[item.operation]) {
      throw new Error(`the answer to item ${item.seq} is not its operation's operational acknowledgement`);
    }
    return { state: 'taken', receipt: copy };
  }
  throw new Error(`no ${item.operation} item is answered "${String(copy.answer)}"`);
}

function cloneSender(sender: Sender): Sender {
  return sender.party === 'relay'
    ? { party: sender.party, campaign: sender.campaign, player: sender.player! }
    : { party: sender.party, campaign: sender.campaign };
}

function cloneJsonObject(value: JsonObject, label: string): JsonObject {
  const copy = readJson(canonicalJson(value));
  if (typeof copy !== 'object' || copy === null || Array.isArray(copy)) throw new RangeError(`${label} is an object`);
  return copy as JsonObject;
}

function cloneItem(item: OutboxItem): OutboxItem {
  return {
    sender: cloneSender(item.sender),
    generation: item.generation,
    seq: item.seq,
    token: item.token,
    operation: item.operation,
    payload: cloneJsonObject(item.payload, 'a payload'),
    state: item.state,
    ...(item.receipt === undefined ? {} : { receipt: cloneJsonObject(item.receipt, 'an acknowledgement') }),
  };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}
