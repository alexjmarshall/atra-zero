// The conformance harness, part 2 (M1.22o; Part 7, section 5; Part 8, sections 12 and 13):
// scripted parties (relay, narrator, preparer, steward and tables), barriers that stage two
// requests at once in each order, restarts with downtime and clock steps, fault-record
// execution, and checkpoints trusted only once a fault-free resume equals the uninterrupted run.
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import type { Store, StoredCommit } from '../../src/core/ports/store.ts';
import type { Answer, Arrival, Sender } from '../../src/core/ports/transport.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { Harness, type Boundary, type HarnessSnapshot, type Observed, type Schedule, type Verdict } from './harness.ts';

export type JsonObject = { readonly [name: string]: Json };
export type PartyName = 'relay' | 'narrator' | 'preparer' | 'table' | 'steward';

export interface StoreSnapshot {
  readonly genesis: string;
  readonly commits: readonly StoredCommit[];
}

/** Snapshots a store through the Store port alone. */
export async function snapshotStore(store: Store): Promise<StoreSnapshot> {
  const genesis = await store.genesis();
  const head = await store.head();
  const commits = head.commit > 0 ? await store.commits(1, head.commit) : [];
  return structuredClone({ genesis, commits });
}

/** Restores a fresh MemoryStore from a StoreSnapshot. */
export async function restoreStore(snapshot: StoreSnapshot): Promise<MemoryStore> {
  const store = new MemoryStore(snapshot.genesis);
  for (const commit of snapshot.commits) {
    await store.commit(structuredClone(commit));
  }
  return store;
}

export interface ScriptedOutboxRecord {
  readonly seq: number;
  readonly token: string;
  readonly generation: number;
  readonly operation: string;
  readonly payload: JsonObject;
  state: 'queued' | 'pending' | 'taken' | 'refused' | 'returned';
  reply?: string;
}

export interface ScriptedOutboxState {
  readonly generation: number;
  readonly last: number;
  readonly items: readonly ScriptedOutboxRecord[];
  readonly cursor: string | null;
  readonly events: readonly JsonObject[];
}

export type PartySendResult =
  | { readonly outcome: 'settled'; readonly item: ScriptedOutboxRecord; readonly answer: Answer }
  | { readonly outcome: 'lost' | 'killed' | 'idle' | 'status' | 'open'; readonly answer?: Answer };

/**
 * Base scripted party with durable outbox and projection (table or steward).
 * Every durable/send/receive/apply step records its `party` boundary through the harness.
 */
export class ScriptedOutboxParty {
  readonly party: 'table' | 'steward';
  readonly sender: Sender;
  readonly #harness: Harness;
  #generation: number;
  #last = 0;
  #items: ScriptedOutboxRecord[] = [];
  #cursor: string | null = null;
  #events: JsonObject[] = [];
  #alive = true;

  constructor(of: { readonly party: 'table' | 'steward'; readonly sender: Sender; readonly harness: Harness; readonly generation?: number }) {
    this.party = of.party;
    this.sender = structuredClone(of.sender);
    this.#harness = of.harness;
    this.#generation = of.generation ?? 1;
  }

  get alive(): boolean {
    return this.#alive;
  }

  get generation(): number {
    return this.#generation;
  }

  get items(): readonly ScriptedOutboxRecord[] {
    return structuredClone(this.#items);
  }

  get cursor(): string | null {
    return this.#cursor;
  }

  get events(): readonly JsonObject[] {
    return structuredClone(this.#events);
  }

  /** Restarts a killed party from its durable outbox and projection state. */
  restart(generation?: number): void {
    if (generation !== undefined) this.#generation = generation;
    this.#alive = true;
  }

  /** Notifies the engine that this sender connected or reconnected. */
  connect(): void {
    if (!this.#alive) return;
    this.#harness.connect(this.sender);
  }

  /** Persists a new submission in the durable outbox. */
  submit(operation: string, payload: JsonObject, token?: string): ScriptedOutboxRecord | null {
    if (!this.#alive) return null;
    const seq = ++this.#last;
    const hasPending = this.#items.some((i) => i.state === 'pending');
    const id = token ?? `${this.party}-${this.sender.player ?? 'steward'}-${String(seq).padStart(4, '0')}`;
    const item: ScriptedOutboxRecord = {
      seq,
      token: id,
      generation: this.#generation,
      operation,
      payload: JSON.parse(canonicalJson(payload)) as JsonObject,
      state: hasPending ? 'queued' : 'pending',
    };
    this.#items.push(item);
    const verdict = this.#harness.boundary({ class: 'party', party: this.party, moment: 'outbox durable' });
    if (verdict === 'party killed') {
      this.#alive = false;
      return null;
    }
    return structuredClone(item);
  }

  /** Sends the first pending item, honouring `lost` (to engine) and `party killed` faults. */
  async sendNext(): Promise<PartySendResult> {
    if (!this.#alive) return { outcome: 'killed' };
    const item = this.#items.find((i) => i.state === 'pending');
    if (item === undefined) return { outcome: 'idle' };
    const sendVerdict = this.#harness.boundary({ class: 'party', party: this.party, moment: 'outbox sent' });
    if (sendVerdict === 'party killed') {
      this.#alive = false;
      return { outcome: 'killed' };
    }
    if (sendVerdict === 'lost') return { outcome: 'lost' };
    if (!this.#harness.alive) return { outcome: 'lost' };

    const arrival: Arrival = {
      kind: 'request',
      sender: this.sender,
      generation: item.generation,
      token: item.token,
      operation: item.operation,
      payload: canonicalJson(item.payload),
    };
    const answer = await this.#harness.arrive(arrival);
    if (!this.#alive) return { outcome: 'killed' };

    const recvVerdict = this.#harness.boundary({ class: 'party', party: this.party, moment: 'answer received' });
    if (recvVerdict === 'party killed') {
      this.#alive = false;
      return { outcome: 'killed' };
    }
    if (answer.kind === 'status') return { outcome: 'status', answer };
    if (answer.kind === 'token') return { outcome: 'open', answer };

    item.state = answer.body.includes('"refused"') ? 'refused' : 'taken';
    item.reply = answer.body;
    const nextQueued = this.#items.find((i) => i.state === 'queued');
    if (nextQueued !== undefined) nextQueued.state = 'pending';

    const finalVerdict = this.#harness.boundary({ class: 'party', party: this.party, moment: 'final durable' });
    if (finalVerdict === 'party killed') {
      this.#alive = false;
      return { outcome: 'killed' };
    }
    return { outcome: 'settled', item: structuredClone(item), answer };
  }

  /** Sends a status question about one of this party's tokens. */
  async askStatus(token: string): Promise<Answer | null> {
    if (!this.#alive || !this.#harness.alive) return null;
    return this.#harness.arrive({ kind: 'status', sender: this.sender, generation: this.#generation, token });
  }

  /** Requests a catch-up page and applies its events with a cursor update. */
  async catchUp(body: JsonObject, nextCursor?: string): Promise<Answer | null> {
    if (!this.#alive || !this.#harness.alive) return null;
    const answer = await this.#harness.arrive({ kind: 'catch-up', sender: this.sender, body: canonicalJson(body) });
    if (!this.#alive) return null;
    if (answer.kind === 'reply') {
      const parsed = JSON.parse(answer.body) as unknown;
      const pageEvents = Array.isArray(parsed) ? (parsed as JsonObject[]) : [];
      for (const ev of pageEvents) {
        this.#events.push(structuredClone(ev));
        if (nextCursor !== undefined) this.#cursor = nextCursor;
        const verdict = this.#harness.boundary({ class: 'party', party: this.party, moment: 'event applied' });
        if (verdict === 'party killed') {
          this.#alive = false;
          return null;
        }
      }
      if (pageEvents.length === 0 && nextCursor !== undefined) this.#cursor = nextCursor;
    }
    return answer;
  }

  snapshot(): ScriptedOutboxState {
    return structuredClone({
      generation: this.#generation,
      last: this.#last,
      items: this.#items,
      cursor: this.#cursor,
      events: this.#events,
    });
  }

  restore(state: ScriptedOutboxState): void {
    const copy = structuredClone(state);
    this.#generation = copy.generation;
    this.#last = copy.last;
    this.#items = [...copy.items];
    this.#cursor = copy.cursor;
    this.#events = [...copy.events];
    this.#alive = true;
  }
}

/** A player's table (`party: 'table'`, sending via the relay credential for that player). */
export class ScriptedTable extends ScriptedOutboxParty {
  readonly player: string;

  constructor(of: { readonly campaign: string; readonly player: string; readonly harness: Harness; readonly generation?: number }) {
    super({ party: 'table', sender: { party: 'relay', campaign: of.campaign, player: of.player }, harness: of.harness, ...(of.generation === undefined ? {} : { generation: of.generation }) });
    this.player = of.player;
  }
}

/** The steward's client (`party: 'steward'`), with durable outbox and notice log. */
export class ScriptedSteward extends ScriptedOutboxParty {
  readonly notices: string[] = [];
  readonly #unsub: () => void;

  constructor(of: { readonly campaign: string; readonly harness: Harness; readonly generation?: number }) {
    super({ party: 'steward', sender: { party: 'steward', campaign: of.campaign }, harness: of.harness, ...(of.generation === undefined ? {} : { generation: of.generation }) });
    this.#unsub = of.harness.onObserved((event) => {
      if (event.kind === 'delivery' && event.to.party === 'steward' && event.message === 'notice' && typeof event.body === 'string') {
        this.notices.push(event.body);
      }
    });
  }

  dispose(): void {
    this.#unsub();
  }
}

export interface ScriptedRelayState {
  readonly tables: Readonly<Record<string, ScriptedOutboxState>>;
}

/** The relay coordinating one or more player tables for a campaign (`party: 'relay'`). */
export class ScriptedRelay {
  readonly campaign: string;
  readonly #harness: Harness;
  readonly #tables = new Map<string, ScriptedTable>();
  #alive = true;

  constructor(of: { readonly campaign: string; readonly players: readonly string[]; readonly harness: Harness; readonly generation?: number }) {
    this.campaign = of.campaign;
    this.#harness = of.harness;
    for (const player of of.players) {
      this.#tables.set(player, new ScriptedTable({ campaign: of.campaign, player, harness: of.harness, ...(of.generation === undefined ? {} : { generation: of.generation }) }));
    }
  }

  get alive(): boolean {
    return this.#alive;
  }

  table(player: string): ScriptedTable {
    const found = this.#tables.get(player);
    if (found === undefined) throw new RangeError(`unknown player table: ${player}`);
    return found;
  }

  restart(): void {
    this.#alive = true;
    for (const table of this.#tables.values()) table.restart();
  }

  connectAll(): void {
    if (!this.#alive) return;
    for (const table of this.#tables.values()) table.connect();
  }

  /** Forwards a direct relay-boundary request on behalf of a player. */
  async forward(player: string, arrival: Extract<Arrival, { readonly kind: 'request' }>): Promise<Answer | 'lost' | 'killed'> {
    if (!this.#alive) return 'killed';
    this.table(player); // ensure registered
    const verdict = this.#harness.boundary({ class: 'party', party: 'relay', moment: 'outbox sent' });
    if (verdict === 'party killed') {
      this.#alive = false;
      return 'killed';
    }
    if (verdict === 'lost' || !this.#harness.alive) return 'lost';
    const answer = await this.#harness.arrive(arrival);
    if (!this.#alive) return 'killed';
    const recv = this.#harness.boundary({ class: 'party', party: 'relay', moment: 'answer received' });
    if (recv === 'party killed') {
      this.#alive = false;
      return 'killed';
    }
    return answer;
  }

  snapshot(): ScriptedRelayState {
    const tables: Record<string, ScriptedOutboxState> = {};
    for (const [player, table] of this.#tables.entries()) {
      tables[player] = table.snapshot();
    }
    return { tables };
  }

  restore(state: ScriptedRelayState): void {
    this.#alive = true;
    for (const [player, table] of this.#tables.entries()) {
      const saved = state.tables[player];
      if (saved !== undefined) table.restore(saved);
    }
  }
}

export interface ScriptedNarratorState {
  readonly cursor: string | null;
  readonly seedAsked: number;
  readonly replies: readonly Answer[];
}

/** The narrator's harness (`party: 'narrator'`); actual seed contents are M2's. */
export class ScriptedNarrator {
  readonly sender: Sender;
  readonly #harness: Harness;
  #cursor: string | null = null;
  #seedAsked = 0;
  #replies: Answer[] = [];
  #alive = true;

  constructor(of: { readonly campaign: string; readonly harness: Harness }) {
    this.sender = { party: 'narrator', campaign: of.campaign };
    this.#harness = of.harness;
  }

  get alive(): boolean {
    return this.#alive;
  }

  restart(): void {
    this.#alive = true;
  }

  /** Asks for a narrator seed, recording the `seed asked` boundary. */
  askSeed(): 'asked' | 'lost' | 'killed' {
    if (!this.#alive) return 'killed';
    const verdict = this.#harness.boundary({ class: 'party', party: 'narrator', moment: 'seed asked' });
    if (verdict === 'party killed') {
      this.#alive = false;
      return 'killed';
    }
    if (verdict === 'lost') return 'lost';
    this.#seedAsked++;
    return 'asked';
  }

  async send(operation: string, payload: JsonObject, token: string, generation = 1): Promise<Answer | 'lost' | 'killed'> {
    if (!this.#alive) return 'killed';
    const verdict = this.#harness.boundary({ class: 'party', party: 'narrator', moment: 'outbox sent' });
    if (verdict === 'party killed') {
      this.#alive = false;
      return 'killed';
    }
    if (verdict === 'lost' || !this.#harness.alive) return 'lost';
    const answer = await this.#harness.arrive({
      kind: 'request',
      sender: this.sender,
      generation,
      token,
      operation,
      payload: canonicalJson(payload),
    });
    if (!this.#alive) return 'killed';
    const recv = this.#harness.boundary({ class: 'party', party: 'narrator', moment: 'answer received' });
    if (recv === 'party killed') {
      this.#alive = false;
      return 'killed';
    }
    this.#replies.push(structuredClone(answer));
    return answer;
  }

  snapshot(): ScriptedNarratorState {
    return structuredClone({ cursor: this.#cursor, seedAsked: this.#seedAsked, replies: this.#replies });
  }

  restore(state: ScriptedNarratorState): void {
    const copy = structuredClone(state);
    this.#cursor = copy.cursor;
    this.#seedAsked = copy.seedAsked;
    this.#replies = [...copy.replies];
    this.#alive = true;
  }
}

export interface PreparerScriptStep {
  readonly token: string;
  readonly operation: string;
  readonly payload: JsonObject;
  readonly generation?: number;
}

export interface ScriptedPreparerState {
  readonly position: number;
  readonly received: readonly string[];
  readonly replies: readonly Answer[];
}

/** The scripted preparer (`party: 'preparer'`), tracking its script position across checkpoints. */
export class ScriptedPreparer {
  readonly sender: Sender;
  readonly #harness: Harness;
  readonly #script: readonly PreparerScriptStep[];
  #position = 0;
  #received: string[] = [];
  #replies: Answer[] = [];
  #alive = true;
  readonly #unsub: () => void;

  constructor(of: { readonly campaign: string; readonly harness: Harness; readonly script: readonly PreparerScriptStep[] }) {
    this.sender = { party: 'preparer', campaign: of.campaign };
    this.#harness = of.harness;
    this.#script = structuredClone(of.script);
    this.#unsub = of.harness.onObserved((event) => {
      if (this.#alive && event.kind === 'delivery' && event.to.party === 'preparer' && event.message === 'preparer request' && typeof event.body === 'string') {
        this.receiveRequest(event.body);
      }
    });
  }

  get alive(): boolean {
    return this.#alive;
  }

  get position(): number {
    return this.#position;
  }

  get received(): readonly string[] {
    return [...this.#received];
  }

  restart(): void {
    this.#alive = true;
  }

  dispose(): void {
    this.#unsub();
  }

  receiveRequest(body: string): boolean {
    if (!this.#alive) return false;
    this.#received.push(body);
    const verdict = this.#harness.boundary({ class: 'party', party: 'preparer', moment: 'request received' });
    if (verdict === 'party killed') {
      this.#alive = false;
      return false;
    }
    return true;
  }

  /** Sends the next scripted submission, advancing the script position when delivered. */
  async submitNext(): Promise<Answer | 'idle' | 'lost' | 'killed'> {
    if (!this.#alive) return 'killed';
    const step = this.#script[this.#position];
    if (step === undefined) return 'idle';
    const verdict = this.#harness.boundary({ class: 'party', party: 'preparer', moment: 'submission sent' });
    if (verdict === 'party killed') {
      this.#alive = false;
      return 'killed';
    }
    if (verdict === 'lost' || !this.#harness.alive) return 'lost';
    const answer = await this.#harness.arrive({
      kind: 'request',
      sender: this.sender,
      generation: step.generation ?? 1,
      token: step.token,
      operation: step.operation,
      payload: canonicalJson(step.payload),
    });
    this.#position++;
    if (!this.#alive) return 'killed';
    const recv = this.#harness.boundary({ class: 'party', party: 'preparer', moment: 'answer received' });
    if (recv === 'party killed') {
      this.#alive = false;
      return 'killed';
    }
    this.#replies.push(structuredClone(answer));
    return answer;
  }

  snapshot(): ScriptedPreparerState {
    return structuredClone({ position: this.#position, received: this.#received, replies: this.#replies });
  }

  restore(state: ScriptedPreparerState): void {
    const copy = structuredClone(state);
    this.#position = copy.position;
    this.#received = [...copy.received];
    this.#replies = [...copy.replies];
    this.#alive = true;
  }
}

/** Returns both delivery orders for two concurrent items at the same instant (order 1 and order 2). */
export function pairOrders<T>(first: T, second: T): readonly [readonly [T, T], readonly [T, T]] {
  return [
    [first, second],
    [second, first],
  ];
}

/**
 * Stages `count` concurrent requests until all have reached the barrier, then releases them
 * strictly in `releaseOrder` (for example `[0, 1]` and `[1, 0]`).
 */
export class RequestBarrier {
  readonly #releaseOrder: readonly number[];
  readonly #staged = new Map<number, () => void>();
  readonly released: number[] = [];

  constructor(releaseOrder: readonly number[]) {
    const unique = new Set(releaseOrder);
    if (releaseOrder.length < 2 || unique.size !== releaseOrder.length) {
      throw new RangeError('a barrier names each distinct slot once');
    }
    this.#releaseOrder = [...releaseOrder];
  }

  async arrive<T>(slot: number, action: () => Promise<T>): Promise<T> {
    if (!this.#releaseOrder.includes(slot)) throw new RangeError(`unknown barrier slot: ${slot}`);
    if (this.#staged.has(slot)) throw new RangeError(`slot ${slot} already arrived at barrier`);
    await new Promise<void>((resolve) => {
      this.#staged.set(slot, resolve);
      if (this.#staged.size === this.#releaseOrder.length) {
        for (const next of this.#releaseOrder) {
          this.released.push(next);
          this.#staged.get(next)!();
        }
      }
    });
    return action();
  }
}

/** Stages two async request producers at a barrier and releases them in order 1 (`[0, 1]`) or order 2 (`[1, 0]`). */
export async function stagePair<A, B>(
  first: () => Promise<A>,
  second: () => Promise<B>,
  order: 1 | 2,
): Promise<{ readonly order: 1 | 2; readonly first: A; readonly second: B; readonly released: readonly number[] }> {
  const barrier = new RequestBarrier(order === 1 ? [0, 1] : [1, 0]);
  const [a, b] = await Promise.all([barrier.arrive(0, first), barrier.arrive(1, second)]);
  return { order, first: a, second: b, released: barrier.released };
}

/** One faulted run record, matching `urn:atra:zero:crash:fault`. */
export interface FaultRecord {
  readonly id: string;
  readonly case: string;
  readonly order?: number;
  readonly trace: string;
  readonly boundary: Boundary;
  readonly fault: 'killed' | 'power cut' | 'torn' | 'write failed' | 'lost' | 'party killed';
  readonly process: 'engine' | 'store' | 'relay' | 'narrator' | 'preparer' | 'table' | 'steward' | 'transport';
  readonly direction?: 'to engine' | 'from engine';
  readonly byte?: number;
  readonly present?: boolean;
  readonly down?: 0 | 30 | 120;
  readonly step?: -60 | 60;
}

/** Translates a `crash:fault` record into the harness's boundary verdict. */
export function faultVerdict(record: FaultRecord): Exclude<Verdict, 'go'> {
  if (record.fault === 'write failed') return 'write failed';
  if (record.fault === 'lost') return 'lost';
  if (record.fault === 'party killed') return 'party killed';
  if (record.fault === 'killed' || record.fault === 'power cut') {
    return { killed: true, present: record.present ?? false };
  }
  throw new RangeError(`fault "${record.fault}" is handled by the store adapter, not the in-memory harness`);
}

/** A checkpoint at a clean boundary, untrusted until `verifyCheckpoint` proves exact equality. */
export interface Checkpoint<TParties> {
  readonly ordinal: number;
  readonly boundary: Boundary;
  readonly harness: HarnessSnapshot;
  readonly store: StoreSnapshot;
  readonly parties: TParties;
  readonly trusted: boolean;
}

export interface RunComparison<TParties> {
  readonly events: readonly Observed[];
  readonly recorded: string;
  readonly store: StoreSnapshot;
  readonly parties: TParties;
}

/**
 * Verifies a checkpoint per Part 8, section 13: a checkpoint is trusted only once a run
 * resumed from it with no fault equals the uninterrupted run exactly.
 */
export async function verifyCheckpoint<TParties>(of: {
  readonly checkpoint: Checkpoint<TParties>;
  readonly clean: RunComparison<TParties>;
  readonly resume: (checkpoint: Checkpoint<TParties>) => Promise<RunComparison<TParties>>;
}): Promise<{ readonly trusted: boolean; readonly checkpoint: Checkpoint<TParties>; readonly reason?: string }> {
  const resumed = await of.resume(of.checkpoint);
  const checks: readonly (readonly [string, unknown, unknown])[] = [
    ['events', resumed.events, of.clean.events],
    ['recorded', resumed.recorded, of.clean.recorded],
    ['store', resumed.store, of.clean.store],
    ['parties', resumed.parties, of.clean.parties],
  ];
  for (const [name, got, want] of checks) {
    if (canonicalJson(got as Json) !== canonicalJson(want as Json)) {
      return {
        trusted: false,
        checkpoint: { ...of.checkpoint, trusted: false },
        reason: `resumed checkpoint differed from uninterrupted run in ${name}`,
      };
    }
  }
  return { trusted: true, checkpoint: { ...of.checkpoint, trusted: true } };
}

/**
 * Runs a fault from a checkpoint only if it is trusted; otherwise falls back to running from the start
 * (Part 8, section 13).
 */
export async function runFaultWithCheckpoint<TParties, TResult>(of: {
  readonly checkpoint: Checkpoint<TParties>;
  readonly fromCheckpoint: (checkpoint: Checkpoint<TParties>) => Promise<TResult>;
  readonly fromStart: () => Promise<TResult>;
}): Promise<{ readonly usedCheckpoint: boolean; readonly result: TResult }> {
  if (of.checkpoint.trusted) {
    return { usedCheckpoint: true, result: await of.fromCheckpoint(of.checkpoint) };
  }
  return { usedCheckpoint: false, result: await of.fromStart() };
}

/** Runs a schedule with a single `crash:fault` injected, restarting the engine if killed. */
export async function runWithFault(of: {
  readonly schedule: Schedule;
  readonly store: Store;
  readonly engine: (ports: Parameters<ConstructorParameters<typeof Harness>[0]['engine']>[0]) => void | Promise<void>;
  readonly record: FaultRecord;
  readonly afterRestart?: (harness: Harness) => Promise<void>;
}): Promise<{ readonly harness: Harness; readonly verdict: Exclude<Verdict, 'go'> }> {
  const verdict = faultVerdict(of.record);
  const harness = new Harness({
    schedule: of.schedule,
    store: of.store,
    engine: of.engine,
    decide: (b) => (b.ordinal === of.record.boundary.ordinal ? verdict : 'go'),
  });
  await harness.run();
  if (!harness.alive) {
    await harness.restart({
      downMs: (of.record.down ?? 0) * 1000,
      stepMs: (of.record.step ?? 0) * 1000,
    });
    if (of.afterRestart !== undefined) await of.afterRestart(harness);
    await harness.run();
  }
  return { harness, verdict };
}
