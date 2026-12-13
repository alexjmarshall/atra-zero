// The conformance harness, part 1 (Part 7, section 5; Part 8, sections 12 and 13): the
// engine's five ports as shims, an observer of everything that crosses them, and a
// schedule that fixes a run. The engine under test carries no fault hooks.
//
// - **The schedule is data.** It fixes each input's time and order, each commit's
//   latency, the random bytes, and which comes first at one instant. Two runs of one
//   schedule give the same events.
// - **Time is the harness's.** It moves only from one event to the next, after the engine
//   has done all it can, so an engine under test must use no timer or clock of its own.
// - **A boundary** is named as `crash:fault` names it, its ordinal its place in the trace.
// - **A fault** is put at a boundary by the schedule, or by `decide` as the run goes. Either
//   way it is in the recorded schedule, which replays the run by itself.
// - **A killed engine** can't be stopped from computing, so everything it does afterwards
//   reaches nothing: its calls never return, and nobody calls it. The store stays, and so
//   does what the transport holds: it is delivered when the next engine listens.
// - **The store beneath** must say what became of each commit: it resolves once the commit
//   is durable, or rejects with `WriteFailed` having written nothing. Any other rejection
//   fails the run as inconclusive. An outcome the *engine* can't know (A72) is a kill with
//   the commit in the store, `present` or not.
//
// Part 2 adds:
//
// - **Parties** (`harness-parties.ts` has the scripted ones). Each is a process with a device.
//   Killed, it keeps what its device holds, and starts again when next something reaches it.
//   The preparer has one process a run, which the supervisor starts and stops.
// - **The relay** stands between the tables and the engine, and holds nothing durable.
// - **Barriers** hold the requests of the senders they name until each has sent one, then
//   let them reach the engine together, in the order the schedule gives. Time stands still.
// - **Restarts.** A kill that says how long the engine is down starts the next one by itself.
// - **Checkpoints** (`harness-runs.ts` says when one is trusted), taken only where nothing is
//   on its way. An engine can't be given back its memory, so one that needs it, or writes
//   when it starts, has none that can be trusted.
//
// Copies and openings name their own boundaries through `boundary`.
//
// A status question's delivery is an `arrive` boundary named `status question`, as Part 8's
// section 32 gives it on the designer's ruling #35, confirmed by #39; a status answer is only sent.
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import type { Clock, WakeUps } from '../../src/core/ports/clock.ts';
import type { Randomness } from '../../src/core/ports/randomness.ts';
import { snapshotPlan, WriteFailed, type Head, type Store, type StoredCommit } from '../../src/core/ports/store.ts';
import type { Run, Supervisor, SupervisorReport } from '../../src/core/ports/supervisor.ts';
import { checkSender, sameSender, senderKey, type Answer, type Arrival, type Sender, type Stream, type Transport, type TransportHandler } from '../../src/core/ports/transport.ts';
import { SeededRandomness } from '../../src/core/testing/fake-randomness.ts';
import { FakeTransport } from '../../src/core/testing/fake-transport.ts';
import { InvariantFailure } from '../oracles/book-invariants.ts';
import { checkM1PhysicalPrefix } from '../oracles/m1-invariant-gate.ts';
import { checkHeld, checkIngress, checkMembership, checkRefusals, refusalReceipt, type HeldState, type RefusalViews } from '../oracles/m1-run-invariants.ts';
import { checkTrafficRelations, checkOpeningRelations, checkOpenings, type OpeningScript } from '../oracles/durability-invariants.ts';
import { checkDependencyTimes, type CommitMoment } from '../oracles/dependency-invariants.ts';
import { decodeLedger } from '../oracles/ledger-invariants.ts';
import { checkModelDeliveries } from '../oracles/rebuild-invariants.ts';
import { deepStrictEqual } from 'node:assert/strict';
import { readDurablePoint, type DurableObserver, type DurablePoint, type DurablePointKind } from './invariant-history.ts';

/** An input from outside the engine, `at` milliseconds after the run begins. */
export type Input = { readonly at: number } & (
  | { readonly kind: 'arrival'; readonly arrival: Arrival }
  | { readonly kind: 'connection'; readonly sender: Sender }
  | { readonly kind: 'report'; readonly report: SupervisorReport }
  | { readonly kind: 'clock step'; readonly by: number }
  /** What a party does, in its own terms. */
  | { readonly kind: 'party'; readonly party: string; readonly act: Json }
  /** The next request of each of these senders is held, then all are released in this order. */
  | { readonly kind: 'barrier'; readonly order: readonly Sender[] }
);

export type Tie = 'store' | 'time' | 'input';

export interface Schedule {
  /** Operational time when the run begins. */
  readonly start: number;
  /** The run ends this many milliseconds after it begins, and as much later as the engine was down. */
  readonly until: number;
  /** The seed of the engine's random bytes, in decimal. */
  readonly seed: string;
  /** Each commit's latency in turn, in milliseconds; 0 for any after the last. */
  readonly latency: readonly number[];
  /** What comes first at one instant: a commit's report, the engine's wake-up, an input. */
  readonly ties: readonly [Tie, Tie, Tie];
  /** In the order they are delivered. */
  readonly inputs: readonly Input[];
  /** In the order they happen. */
  readonly faults: readonly Fault[];
  /** What a party's script says, by the party's name. */
  readonly scripts?: { readonly [party: string]: Json };
}

export interface Boundary {
  readonly class: 'arrive' | 'store' | 'send' | 'time' | 'supervisor' | 'party' | 'copy' | 'opening';
  readonly ordinal: number;
  readonly moment: string;
  readonly message?: string;
  readonly party?: string;
}

/**
 * What happens at a boundary. `write failed` is for a commit in the store, `lost` for a
 * message sent, and `party killed` for a party's own boundary. `present` says whether the
 * commits in the store reach durable media. With `down`, another engine starts that many
 * milliseconds later, its clock stepped by `step` meanwhile; without it, the run ends.
 */
export type Verdict = 'go' | 'write failed' | 'lost' | 'party killed' | Killed;

export interface Killed {
  readonly killed: true;
  readonly present: boolean;
  readonly down?: number;
  readonly step?: number;
}

export interface Fault {
  readonly boundary: Boundary;
  readonly verdict: Exclude<Verdict, 'go'>;
}

export type Observed = { /** Operational time. */ readonly at: number; /** Which engine, from 1. */ readonly engine: number } & (
  | { readonly kind: 'boundary'; readonly boundary: Boundary }
  /** What reached the engine from outside. */
  | { readonly kind: 'arrival'; readonly arrival: Arrival }
  | { readonly kind: 'connection'; readonly sender: Sender }
  | { readonly kind: 'report'; readonly report: SupervisorReport }
  /** A commit made durable. */
  | { readonly kind: 'commit'; readonly commit: StoredCommit }
  /** What the engine sent: its party received a delivery, and not a lost one. */
  | { readonly kind: 'delivery' | 'lost'; readonly to: Sender; readonly message: string; readonly token?: string; readonly body: Answer | Stream | string }
  | { readonly kind: 'run'; readonly run: Run; readonly change: 'start' | 'stop' }
);

/** The ports an engine is given. */
export interface Ports {
  readonly store: Store;
  readonly clock: Clock & WakeUps;
  readonly transport: Transport;
  readonly supervisor: Supervisor;
  readonly randomness: Randomness;
  /**
   * Marks a moment of this engine's opening, where its driver sees the engine reach it: `rebuilt`, `phase 2 ended`,
   * `open`. A boundary, so the schedule may kill the engine there: then, and once it is dead, this throws, and nothing
   * the engine does afterwards reaches anything.
   */
  readonly opening: (moment: string) => void;
  /** Shows the shared hook what this engine holds in memory (P7-I11): required of a real engine that opened. */
  readonly held: (state: HeldState) => void;
}

/** A party outside the engine, which the schedule's inputs name by its place in `parties`. */
export interface Party {
  readonly party: 'table' | 'steward' | 'narrator' | 'preparer';
  readonly sender: Sender;
  readonly start: (desk: Desk) => Process;
}

/** A party's running process. What it holds in memory is lost when it is killed. */
export interface Process {
  act?(act: Json): Promise<void>;
  /** A push, a notice or a preparer's request. */
  receive?(message: string, body: string): Promise<void>;
}

/** What a party's process has. A killed process's calls never return. */
export interface Desk {
  readonly sender: Sender;
  readonly script: Json;
  /** The preparer's: the run its process is for. */
  readonly run: Run | null;
  /** What the device holds; null at first. */
  saved(): Json;
  /** Makes this what the device holds, then reaches the moment. */
  save(state: Json, moment: string): Promise<void>;
  reached(moment: string): Promise<void>;
  /** Sends, and gives the answer. One lost either way never comes. */
  send(arrival: Arrival, moment?: string): Promise<Answer>;
  /** Tells the engine this party has connected. */
  connect(): void;
  wait(ms: number): Promise<void>;
}

interface Working {
  readonly name: string;
  readonly party: Party;
  readonly run: Run | null;
  alive: boolean;
  process: Process;
}

/** A run stopped where nothing is on its way, as data. */
export interface Checkpoint {
  /** How many boundaries the run had reached. */
  readonly boundaries: number;
  readonly elapsed: number;
  readonly stepped: number;
  readonly input: number;
  readonly commits: number;
  readonly lives: number;
  readonly wakeAt: number | null;
  readonly random: readonly number[];
  readonly devices: readonly (readonly [string, string])[];
  readonly events: readonly Observed[];
  readonly store: readonly StoredCommit[];
  /** Detached physical history of the checkpoint prefix, when audited. Not reconstructed from events. */
  readonly durablePoints?: readonly DurablePoint[];
}

/** One engine process: what it has registered, and what the store hasn't yet reported to it. */
interface Life {
  readonly number: number;
  alive: boolean;
  opened: boolean;
  checkRestart: boolean;
  refusal?: { readonly token: unknown; readonly commit: StoredCommit; readonly prefix: readonly StoredCommit[] };
  wakeAt: number | null;
  wake: () => void;
  report: ((report: SupervisorReport) => void) | null;
  /** Supervisor reports held during this live life before `onReport` registers. */
  readonly heldReports: SupervisorReport[];
  readonly writes: { readonly due: number; readonly finish: () => Promise<void>; readonly plan: StoredCommit; readonly handed: number }[];
}

const soonest = (a: number | undefined, b: number | undefined): number | undefined => (a === undefined ? b : b === undefined ? a : Math.min(a, b));

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

export class Harness {
  /** Everything observed, in order. */
  readonly events: Observed[] = [];
  readonly #schedule: Schedule;
  readonly #store: Store;
  readonly #shim: boolean;
  #hookStart: DurablePoint | undefined;
  readonly #hookMoments: CommitMoment[] = [];
  readonly #durableAudit: DurableObserver | undefined;
  readonly #eventAudit: ((event: Observed) => void) | undefined;
  readonly #durablePoints: DurablePoint[] = [];
  readonly #openings: OpeningScript | undefined;
  #held: { readonly engine: number; readonly state: HeldState } | undefined;
  readonly #refusalViews = new Map<number, RefusalViews>();
  readonly #engine: (ports: Ports) => void | Promise<void>;
  readonly #decide: (boundary: Boundary) => Verdict;
  /** Those that have happened. */
  readonly #faults: Fault[] = [];
  /** For what no party here sends. Each party's process has its own connection. */
  readonly #transport = new FakeTransport();
  readonly #engines: TransportHandler;
  readonly #randomness: Randomness;
  #life: Life | null = null;
  /** The living engine's handler, once it listens. */
  #listening: TransportHandler | null = null;
  /** Inputs that came while no engine lived, in one order for both ports. A report has no sender. */
  readonly #downtime: { readonly sender: string | null; readonly deliver: () => void }[] = [];
  /** Arrivals and connections that came while an engine lived, and wait for it to listen or for their sender's earlier ones. */
  readonly #liveTransport: { readonly sender: string; readonly deliver: () => void }[] = [];
  #draining = false;
  #lives = 0;
  #boundaries = 0;
  #commits = 0;
  #elapsed = 0;
  #stepped = 0;
  #input = 0;
  #lastDue = 0;
  #until: number;
  readonly #parties: { readonly [name: string]: Party };
  readonly #working: Working[] = [];
  /** What each party's device holds, in canonical form. */
  readonly #devices = new Map<string, string>();
  /** Changes when the relay is killed, and what it was carrying is lost. */
  #relay = 1;
  /** What parties wait for, in order of time. */
  readonly #later: { readonly due: number; readonly happen: () => void }[] = [];
  #barrier: { readonly order: readonly string[]; readonly held: ((() => void) | undefined)[] } | null = null;
  #restart: Killed | null = null;
  #resumed: Checkpoint | null;
  /** Arrivals not yet answered. */
  #open = 0;
  /** How many bytes the engine has asked for, each time. */
  readonly #random: number[] = [];
  #failure: { readonly error: unknown } | null = null;
  /** Durable writes from a killed engine that must finish before another engine opens. */
  #flushing: Promise<void> = Promise.resolve();

  constructor(of: {
    readonly schedule: Schedule;
    /** The durable store, which outlives every engine. */
    readonly store: Store;
    /** True only for harness self-tests using an artificial non-campaign ledger. */
    readonly shim?: true;
    /** What every opening owes, independently of the engine: required of any run whose engines write one (P8-I2). */
    readonly openings?: OpeningScript;
    /** Starts an engine on these ports. */
    readonly engine: (ports: Ports) => void | Promise<void>;
    /** Asked at each boundary where the schedule has no fault. */
    readonly decide?: (boundary: Boundary) => Verdict;
    readonly parties?: { readonly [name: string]: Party };
    /** Goes on from here. The store must hold what the checkpoint's did. */
    readonly from?: Checkpoint;
    /** Independent observer of backing-store bytes, not the engine's proposed plans. */
    readonly durableAudit?: DurableObserver;
    /** Independent synchronous check on each observed event, including a resumed prefix. */
    readonly eventAudit?: (event: Observed) => void;
  }) {
    this.#schedule = JSON.parse(canonicalJson(of.schedule)) as Schedule; // what runs is what is recorded
    const { inputs, ties, latency, until } = this.#schedule;
    if (inputs.some((input, i) => input.at < (inputs[i - 1]?.at ?? 0) || input.at > until)) throw new RangeError('inputs run in order of time, within the run');
    if (new Set(ties).size !== 3) throw new RangeError('ties name each of store, time and input once');
    if (latency.some((ms) => !Number.isSafeInteger(ms) || ms < 0)) throw new RangeError('a latency is a whole number of milliseconds');
    this.#store = of.store;
    this.#shim = of.shim === true;
    this.#durableAudit = of.durableAudit;
    this.#eventAudit = of.eventAudit;
    this.#openings = of.openings;
    this.#engine = of.engine;
    this.#decide = of.decide ?? (() => 'go');
    this.#randomness = new SeededRandomness(BigInt(this.#schedule.seed));
    this.#until = until;
    this.#parties = of.parties ?? {};
    this.#resumed = of.from === undefined ? null : structuredClone(of.from);
    if (this.#resumed !== null) {
      const { boundaries, elapsed, stepped, input, commits, lives, random, devices, events } = this.#resumed;
      [this.#boundaries, this.#elapsed, this.#stepped, this.#input, this.#commits, this.#lives] = [boundaries, elapsed, stepped, input, commits, lives];
      for (const n of random) this.#bytes(n);
      for (const [name, held] of devices) this.#devices.set(name, held);
      this.events.push(...events);
      for (const event of events) this.#auditEvent(event);
      if (this.#durableAudit !== undefined) {
        const points = this.#resumed.durablePoints;
        if (points === undefined || points.length === 0) {
          throw new InvariantFailure('P8-I1', 'audited resume lacks physical checkpoint history');
        }
        this.#durablePoints.push(...points);
      }
    }
    // One handler for every engine, so what the transport holds outlives the one it was sent to.
    const carry = (sender: Sender, deliver: () => void): void => {
      (this.#life === null ? this.#downtime : this.#liveTransport).push({ sender: senderKey(sender), deliver });
      this.#drainHeld();
    };
    this.#engines = {
      connected: (sender) => carry(sender, () => this.#listening!.connected(sender)),
      arrive: (arrival) => new Promise<Answer>((resolve, reject) => carry(arrival.sender, () => void this.#listening!.arrive(arrival).then(resolve, reject))),
    };
    this.#transport.serve(this.#engines);
  }

  /** The schedule in canonical form, with each fault that has happened. */
  get recorded(): string {
    return canonicalJson({ ...this.#schedule, faults: this.#faults });
  }

  /** Operational time. */
  get now(): number {
    return this.#schedule.start + this.#elapsed + this.#stepped;
  }

  get alive(): boolean {
    return this.#life !== null;
  }

  /** The boundaries recorded, in order. */
  get trace(): Boundary[] {
    return this.events.flatMap((e) => (e.kind === 'boundary' ? [e.boundary] : []));
  }

  /** Starts an engine, and lets it do all it can. */
  async start(): Promise<void> {
    if (this.#life !== null) throw new Error('an engine is running');
    await this.#flushing;
    if (this.#failure !== null) throw this.#failure.error;
    // Check the terminated life's durable output before starting its successor.
    if (this.#hookStart !== undefined) await this.#checkBookPrefix();
    const resumed = this.#resumed;
    this.#resumed = this.#restart = null;
    const number = resumed?.lives ?? ++this.#lives;
    const checkRestart = resumed !== null || number > 1;
    const life: Life = { number, alive: true, opened: false, checkRestart, wakeAt: resumed?.wakeAt ?? null, wake: () => undefined, report: null, heldReports: [], writes: [] };
    this.#life = life;
    if (this.#durableAudit !== undefined) await this.#observeDurable(resumed === null ? 'acquire' : 'resume', life.number, this.now);
    if (!this.#shim && this.#hookStart === undefined) {
      this.#hookStart = this.#durablePoints.at(-1) ?? await readDurablePoint(this.#store, {
        kind: resumed === null ? 'acquire' : 'resume', engine: life.number, at: this.now, events: this.events.length,
      });
    }
    this.#watch(life, (async () => this.#engine(this.#ports(life)))());
    await this.#settle();
    if (resumed !== null || life.number > 1) await this.#checkBookPrefix();
  }

  /**
   * Starts an engine if none runs, and plays the schedule until it ends or the engine is
   * killed for good. `between` is called after each event, once all it causes has happened.
   */
  async run(between?: () => Promise<void>): Promise<void> {
    if (this.#life === null && this.#restart === null) await this.start();
    for (;;) {
      if (this.#life !== null) {
        if (!(await this.#step())) break;
        await this.#settle();
      } else {
        if (this.#restart === null) break;
        const { down = 0, step = 0 } = this.#restart;
        const restartAt = this.#elapsed + down;
        this.#until += down;
        this.#restart = null;
        while (this.#downStep(restartAt)) {
          await this.#settle();
          await between?.();
        }
        this.#elapsed = Math.max(this.#elapsed, restartAt);
        this.#stepped += step;
        await this.start();
      }
      await between?.();
    }
    if (this.#durableAudit !== undefined) await this.#observeDurable('end', this.#lives, this.now);
    await this.#settle();
    await this.#checkBookPrefix(true);
  }

  /** Shared end/restart hook. The physical invariants need only the backing prefix;
   * run-specific observers still judge their independent expectations. */
  async #checkBookPrefix(ended = false): Promise<void> {
    // Reference machines with strings/illustrative records are not books;
    // their existing independent controls still run without alteration.
    if (this.#shim) return;
    const point = await readDurablePoint(this.#store, { kind: 'end', engine: this.#lives, at: this.now, events: this.events.length });
    checkM1PhysicalPrefix(point);
    const start = this.#hookStart;
    if (start === undefined) throw new InvariantFailure('P8-I1', 'missing backing acquisition');
    const events = this.events.slice(start.events);
    const appended = events.flatMap(e => e.kind === 'commit' ? [e.commit] : []);
    try {
      deepStrictEqual([point.genesis, point.commits], [start.genesis, [...start.commits, ...appended]]);
    } catch { throw new InvariantFailure('P8-I1', 'physical prefix changed without an observed append'); }
    checkTrafficRelations(events, start.commits);
    checkOpeningRelations(events, start.commits);
    checkOpenings(events, start.commits, this.#faults, this.#openings, ended && this.#life !== null ? this.#lives : undefined, start.kind === 'resume');
    const ledger = decodeLedger(point.commits);
    checkDependencyTimes(ledger, this.#hookMoments);
    checkMembership(ledger, this.#hookMoments, [], this.now);
    checkRefusals(events, start.commits, this.#held?.state, this.#refusalViews);
    checkIngress(events, point.commits);
    // Only a living engine holds anything, and with a write on its way the store may be ahead of it.
    const life = this.#life;
    if (ended && life !== null && life.writes.length === 0 && this.#openings !== undefined && this.#openings.reference !== true) {
      checkHeld(this.#held?.engine === life.number ? this.#held.state : undefined, point.commits);
    }
    const modelBodies: unknown[] = [];
    for (const e of events) {
      if ((e.kind !== 'delivery' && e.kind !== 'lost') || !['narrator', 'preparer', 'author'].includes(e.to.party)) continue;
      const body = typeof e.body === 'object' && e.body.kind === 'reply' ? e.body.body : e.body;
      if (typeof body === 'string') {
        let decoded: unknown;
        try { decoded = JSON.parse(body); } catch { decoded = body; }
        modelBodies.push(decoded);
      } else modelBodies.push(body);
    }
    checkModelDeliveries(modelBodies);
  }

  /** Carries an arrival to the engine, and gives the answer its sender receives. One that is lost never comes. */
  arrive(arrival: Arrival, by: FakeTransport = this.#transport): Promise<Answer> {
    this.#open++;
    const go = (): Promise<Answer> => by.arrive(arrival);
    const answer = (arrival.kind === 'request' ? this.#stage(senderKey(arrival.sender), go) : null) ?? go();
    const closed = (): void => void this.#open--;
    void answer.then(closed, closed);
    return answer;
  }

  /** What each party's device holds. */
  get devices(): { readonly [name: string]: Json } {
    return Object.fromEntries([...this.#devices].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, held]) => [name, JSON.parse(held) as Json]));
  }

  /** The run as it stands, or null if anything is on its way or a fault has happened. */
  async checkpoint(): Promise<Checkpoint | null> {
    const life = this.#life;
    const still =
      life !== null &&
      life.writes.length + this.#open + this.#later.length + this.#downtime.length + this.#liveTransport.length + life.heldReports.length + this.#faults.length === 0;
    // A preparer's process can't be given back its memory.
    if (!still || this.#barrier !== null || this.#working.some((w) => w.run !== null)) return null;
    const { commit } = await this.#store.head();
    return structuredClone({
      boundaries: this.#boundaries,
      elapsed: this.#elapsed,
      stepped: this.#stepped,
      input: this.#input,
      commits: this.#commits,
      lives: this.#lives,
      wakeAt: life.wakeAt,
      random: this.#random,
      devices: [...this.#devices],
      events: this.events,
      store: commit === 0 ? [] : await this.#store.commits(1, commit),
      ...(this.#durableAudit === undefined ? {} : { durablePoints: this.#durablePoints }),
    });
  }

  /** Records a boundary a party, a copy or an opening reaches, and gives what happens there. */
  boundary(at: Omit<Boundary, 'ordinal'>): Verdict {
    const boundary: Boundary = { class: at.class, ordinal: ++this.#boundaries, moment: at.moment, ...(at.message === undefined ? {} : { message: at.message }), ...(at.party === undefined ? {} : { party: at.party }) };
    this.#observe({ kind: 'boundary', boundary });
    const fault = this.#schedule.faults.find((f) => f.boundary.ordinal === boundary.ordinal);
    if (fault !== undefined && canonicalJson(fault.boundary) !== canonicalJson(boundary)) this.#refuse(`boundary ${boundary.ordinal} isn't the one the schedule faults`);
    const verdict = fault?.verdict ?? this.#decide(boundary);
    if (verdict === 'write failed' && boundary.moment !== 'in the store') this.#refuse(`no write to fail at boundary ${boundary.ordinal}`);
    if (verdict === 'lost' && !['sent', 'outbox sent', 'submission sent', 'seed asked'].includes(boundary.moment)) this.#refuse(`no message to lose at boundary ${boundary.ordinal}`);
    if (verdict === 'party killed' && boundary.class !== 'party') this.#refuse(`no party to kill at boundary ${boundary.ordinal}`);
    if (verdict !== 'go') this.#faults.push({ boundary, verdict });
    if (typeof verdict === 'object') this.#kill(verdict);
    return verdict;
  }

  /** Ends the run, even if the engine catches what is thrown into it. */
  #refuse(message: string): never {
    const error = new Error(message);
    this.#failure ??= { error };
    throw error;
  }

  #observe(what: Observed extends infer O ? (O extends Observed ? Omit<O, 'at' | 'engine'> : never) : never, engine = this.#lives, at = this.now): void {
    const event = { at, engine, ...what } as Observed;
    this.events.push(event);
    this.#auditEvent(event);
  }

  #auditEvent(event: Observed): void {
    if (this.#eventAudit === undefined) return;
    try { this.#eventAudit(structuredClone(event)); }
    catch (error) {
      this.#failure ??= { error }; // even if an engine or dead life catches the refusal
      throw error;
    }
  }

  #kill(killed: Killed): void {
    const life = this.#life;
    if (life === null) return;
    const { number: engine } = life;
    const at = this.now;
    life.alive = false;
    this.#life = null;
    this.#listening = null;
    this.#lastDue = 0;
    // Unserved transport inputs outlive the killed engine and stay ordered ahead of later downtime inputs.
    this.#downtime.push(...this.#liveTransport.splice(0));
    if (killed.down !== undefined) this.#restart = killed;
    // A preparer's process exits when its supervisor's engine does.
    for (const working of [...this.#working]) if (working.run !== null) this.#end(working);
    // Whole commits, in order (S2, S3). Selected durable writes finish before another engine opens.
    const plans = killed.present ? [...life.writes] : [];
    life.writes.length = 0;
    if (plans.length > 0) {
      const work = this.#flushing.then(async () => {
        for (const { plan, handed } of plans) {
          const head = await this.#write(plan, engine, at, handed);
          if (head instanceof WriteFailed) {
            throw new Error(`inconclusive: the store refused commit ${plan.commit} required for a present kill`, { cause: head });
          }
        }
      });
      this.#flushing = work.catch((error: unknown) => {
        this.#failure ??= { error };
      });
    }
  }

  /** Commits to the store beneath, or gives its refusal, which wrote nothing. */
  async #write(plan: StoredCommit, engine: number, at: number, handed: number): Promise<Head | WriteFailed> {
    let head: Head;
    try {
      head = await this.#store.commit(plan);
    } catch (error) {
      if (error instanceof WriteFailed) return error;
      throw new Error(`inconclusive: the store didn't say whether commit ${plan.commit} is durable`, { cause: error });
    }
    this.#hookMoments.push({ commit: plan.commit, handed, durable: at });
    this.#observe({ kind: 'commit', commit: plan }, engine, at);
    if (this.#durableAudit !== undefined) await this.#observeDurable('durable', engine, at, head);
    return head;
  }

  /** A failing independent observer is a failed conformance run, even for a dead life. */
  async #observeDurable(kind: DurablePointKind, engine: number, at: number, reported?: Head): Promise<void> {
    try {
      const point = await readDurablePoint(this.#store, { kind, engine, at, events: this.events.length }, reported);
      // Retain a second detached copy: the auditor may keep or mutate its own observation.
      this.#durablePoints.push(structuredClone(point));
      await this.#durableAudit!(point);
    } catch (error) {
      this.#failure ??= { error };
      throw error;
    }
  }

  /** An engine's own failure ends the run; a dead engine's is nothing. */
  #watch(life: Life | null, work: Promise<unknown>): void {
    work.catch((error: unknown) => {
      if (life === null || life.alive) this.#failure ??= { error };
    });
  }

  /** Every promise the engine can settle is settled before an immediate runs. */
  async #settle(): Promise<void> {
    for (;;) {
      const flushing = this.#flushing;
      await flushing;
      await new Promise((resolve) => setImmediate(resolve));
      if (this.#failure !== null) throw this.#failure.error;
      if (this.#flushing === flushing) {
        const life = this.#life;
        if (life !== null) {
          this.#observeHeldRefusal(life);
          // An opening can still have its administrative write pending when start() first yields.
          if (!this.#shim && this.#openings !== undefined && this.#openings.reference !== true &&
              life.checkRestart && life.opened && life.writes.length === 0) {
            const { commit } = await this.#store.head();
            const prefix = commit === 0 ? [] : await this.#store.commits(1, commit);
            checkHeld(this.#held?.engine === life.number ? this.#held.state : undefined, prefix);
            life.checkRestart = false;
          }
        }
        return;
      }
    }
  }

  /** Runs one external input or party timer due strictly before the engine restarts. */
  #downStep(restartAt: number): boolean {
    const input = this.#schedule.inputs[this.#input];
    const dueInput = soonest(input?.at, this.#later[0]?.due);
    if (dueInput === undefined || dueInput >= restartAt || dueInput > this.#until) return false;
    this.#elapsed = Math.max(this.#elapsed, dueInput);
    if (input !== undefined && input.at === dueInput) this.#give(null, this.#schedule.inputs[this.#input++]!);
    else this.#later.shift()!.happen();
    return true;
  }

  /** Moves to the next event and lets it happen; false once none is left. */
  async #step(): Promise<boolean> {
    const life = this.#life!;
    const due: Record<Tie, number | undefined> = {
      store: life.writes[0]?.due,
      time: life.wakeAt === null ? undefined : Math.max(this.#elapsed, life.wakeAt - this.#schedule.start - this.#stepped),
      input: soonest(this.#schedule.inputs[this.#input]?.at, this.#later[0]?.due),
    };
    let next: Tie | null = null;
    for (const tie of this.#schedule.ties) {
      if (due[tie] !== undefined && due[tie] <= this.#until && (next === null || due[tie] < due[next]!)) next = tie;
    }
    if (this.#barrier !== null && (next === null || due[next]! > this.#elapsed)) {
      // Some sender will never send, and time can't pass until the rest are let go.
      if (this.#faults.length === 0) this.#refuse('a barrier was not reached by every sender it names');
      this.#release();
      return true;
    }
    if (next === null) return false;
    this.#elapsed = Math.max(this.#elapsed, due[next]!);
    if (next === 'store') await life.writes[0]!.finish();
    else if (next === 'input') {
      // The schedule's inputs come first at one instant.
      const input = this.#schedule.inputs[this.#input];
      if (input !== undefined && input.at === due.input) this.#give(life, this.#schedule.inputs[this.#input++]!);
      else this.#later.shift()!.happen();
    }
    else {
      life.wakeAt = null;
      this.boundary({ class: 'time', moment: 'deadline' });
      if (life.alive) life.wake();
    }
    return true;
  }

  #give(life: Life | null, input: Input): void {
    if (input.kind === 'clock step') this.#stepped += input.by;
    else if (input.kind === 'connection') this.#transport.connect(input.sender);
    else if (input.kind === 'arrival') this.#watch(life, this.arrive(input.arrival));
    else if (input.kind === 'report') {
      const report = structuredClone(input.report);
      if (this.#life === null) this.#downtime.push({ sender: null, deliver: () => this.#report(this.#life!, report) });
      else this.#deliverReport(this.#life, report);
    }
    else if (input.kind === 'barrier') {
      if (this.#barrier !== null) this.#refuse('one barrier at a time');
      this.#barrier = { order: input.order.map(senderKey), held: input.order.map(() => undefined) };
    } else {
      const party = this.#parties[input.party];
      if (party === undefined || party.party === 'preparer') return this.#refuse(`no party to act: ${input.party}`);
      const { process } = this.#process(input.party, party);
      this.#watch(null, (async () => process.act?.(input.act))());
    }
  }

  #deliverReport(life: Life, report: SupervisorReport): void {
    if (life.report === null || life.heldReports.length > 0) life.heldReports.push(report);
    else this.#report(life, report);
  }

  #report(life: Life, report: SupervisorReport): void {
    this.#observe({ kind: 'report', report });
    this.boundary({ class: 'supervisor', moment: report.kind === 'exited' ? 'exited' : 'disconnected' });
    if (life.alive) life.report?.(report);
  }

  #drainHeld(): void {
    if (this.#draining) return;
    this.#draining = true;
    try {
      for (;;) {
        const life = this.#life;
        if (life === null || !life.alive) return;
        const down = this.#downtime[0];
        if (down !== undefined && (down.sender === null ? life.report !== null : this.#listening !== null)) {
          this.#downtime.shift()!.deliver();
          continue;
        }
        if (life.report !== null && life.heldReports.length > 0) {
          this.#report(life, life.heldReports.shift()!);
          continue;
        }
        // Live traffic waits for nothing held from downtime but its own sender's (ruling #46).
        const next = this.#listening === null ? -1 : this.#liveTransport.findIndex(({ sender }) => !this.#downtime.some((held) => held.sender === sender));
        if (next === -1) return;
        this.#liveTransport.splice(next, 1)[0]!.deliver();
      }
    } finally {
      this.#draining = false;
    }
  }

  /** Holds a request at the barrier, if it is waiting for one from this sender. */
  #stage(sender: string, go: () => Promise<Answer>): Promise<Answer> | null {
    const barrier = this.#barrier;
    const place = barrier === null ? -1 : barrier.order.findIndex((key, i) => key === sender && barrier.held[i] === undefined);
    if (barrier === null || place === -1) return null;
    const answer = new Promise<Answer>((resolve) => (barrier.held[place] = () => resolve(go())));
    if (!barrier.held.includes(undefined)) this.#release();
    return answer;
  }

  #release(): void {
    const { held } = this.#barrier!;
    this.#barrier = null;
    for (const release of held) release?.();
  }

  #happen(ms: number, happen: () => void): void {
    const due = this.#elapsed + ms;
    const after = this.#later.findIndex((l) => l.due > due);
    this.#later.splice(after === -1 ? this.#later.length : after, 0, { due, happen });
  }

  /** A party's process, started if it isn't running. */
  #process(name: string, party: Party): Working {
    return this.#working.find((w) => w.name === name) ?? this.#begin(name, party, null);
  }

  #begin(name: string, party: Party, run: Run | null): Working {
    const working: Working = { name, party, run, alive: true, process: {} };
    this.#working.push(working);
    working.process = party.start(this.#desk(working));
    return working;
  }

  #end(working: Working): void {
    working.alive = false;
    this.#working.splice(this.#working.indexOf(working), 1);
  }

  /** Gives what the engine sent to the party it was for. */
  #deliver(to: Sender, message: string, body: string): void {
    for (const [name, party] of Object.entries(this.#parties)) {
      if (!sameSender(party.sender, to)) continue;
      const reached = party.party === 'preparer' ? this.#working.filter((w) => w.name === name) : [this.#process(name, party)];
      // The engine has gone on before any party can act on it.
      for (const working of reached) this.#watch(null, Promise.resolve().then(() => (working.alive ? working.process.receive?.(message, body) : undefined)));
    }
  }

  /** Whether a party goes on past its moment, and its message with it. */
  #reach(working: Working, moment: string): boolean {
    if (!working.alive) return false;
    const verdict = this.boundary({ class: 'party', party: working.party.party, moment });
    if (verdict !== 'party killed') return verdict !== 'lost' && working.alive; // a preparer ends with its engine
    const life = this.#life;
    const { run } = working;
    this.#end(working);
    if (run !== null && life !== null) this.#happen(0, () => life.alive && this.#deliverReport(life, { kind: 'exited', run }));
    return false;
  }

  /** The same for the relay, which holds nothing to start again from. */
  #relays(moment: string): boolean {
    const verdict = this.boundary({ class: 'party', party: 'relay', moment });
    if (verdict === 'party killed') this.#relay++;
    return verdict !== 'party killed' && verdict !== 'lost';
  }

  #desk(working: Working): Desk {
    const { name, party } = working;
    const connection = new FakeTransport();
    connection.serve(this.#engines);
    const sending = async (arrival: Arrival, moment?: string): Promise<Answer> => {
      const relayed = party.sender.party === 'relay';
      if (!working.alive) return never();
      if (moment !== undefined && !(this.#reach(working, moment) && (!relayed || this.#relays(moment)))) return never();
      const relay = this.#relay;
      const answer = await this.arrive(arrival, connection);
      if (relayed && relay !== this.#relay) return never();
      if (answer.kind === 'reply') {
        if (relayed && !this.#relays('answer received')) return never();
        if (!this.#reach(working, 'answer received')) return never();
      }
      return working.alive ? answer : never();
    };
    return {
      sender: party.sender,
      script: this.#schedule.scripts?.[name] ?? null,
      run: working.run,
      saved: () => JSON.parse(this.#devices.get(name) ?? 'null') as Json,
      save: async (state, moment) => {
        if (!working.alive) return never();
        this.#devices.set(name, canonicalJson(state));
        if (!this.#reach(working, moment)) return never();
      },
      reached: async (moment) => (this.#reach(working, moment) ? undefined : never()),
      send: (arrival, moment) => {
        const answer = sending(arrival, moment);
        this.#watch(null, answer);
        return answer.catch(() => never());
      },
      connect: () => void (working.alive && connection.connect(party.sender)),
      wait: (ms) => new Promise((resolve) => this.#happen(ms, () => working.alive && resolve())),
    };
  }

  #bytes(n: number): Uint8Array {
    this.#random.push(n);
    return this.#randomness.bytes(n);
  }

  #ports(life: Life): Ports {
    const living = <T>(work: () => Promise<T>): Promise<T> => (life.alive ? work().then((value) => (life.alive ? value : never<T>())) : never<T>());
    const store = this.#store;
    return {
      randomness: { bytes: (n) => (life.alive ? this.#bytes(n) : new Uint8Array(n)) },
      opening: (moment) => {
        if (moment === 'open') this.#checkOpened(life);
        if (life.alive) this.boundary({ class: 'opening', moment });
        if (!life.alive) throw new Error('the engine was killed while it opened');
        if (moment === 'open') {
          life.checkRestart ||= life.opened;
          life.opened = true;
        }
      },
      held: (state) => { if (life.alive) this.#held = { engine: life.number, state }; },
      store: {
        genesis: () => living(() => store.genesis()),
        head: () => living(() => store.head()),
        commits: (from, to) => living(() => store.commits(from, to)),
        tails: () => living(() => store.tails()),
        commit: (plan) => this.#commit(life, plan),
      },
      clock: {
        now: () => this.now,
        arm: (at) => living(async () => void (life.wakeAt = at)),
        disarm: () => living(async () => void (life.wakeAt = null)),
        onWake: (listener) => void (life.wake = listener),
      },
      supervisor: {
        start: (run) => {
          if (!life.alive) return;
          this.#observe({ kind: 'run', run, change: 'start' });
          for (const [name, party] of Object.entries(this.#parties)) if (party.party === 'preparer') this.#begin(name, party, structuredClone(run));
        },
        stop: (run) => {
          if (!life.alive) return;
          this.#observe({ kind: 'run', run, change: 'stop' });
          for (const working of [...this.#working]) if (working.run !== null && canonicalJson(working.run) === canonicalJson(run)) this.#end(working);
        },
        onReport: (listener) => {
          if (!life.alive) return;
          life.report = listener;
          this.#drainHeld();
        },
      },
      transport: {
        serve: (handler) => {
          if (!life.alive) return;
          this.#listening = this.#handler(life, handler);
          this.#drainHeld();
        },
        push: (reader, stream) => void this.#send(life, checkSender(reader), 'push', stream),
        send: (to, body) => void this.#send(life, checkSender(to), to.party === 'preparer' ? 'preparer request' : 'notice', body),
      },
    };
  }

  #commit(life: Life, plan: StoredCommit): Promise<Head> {
    if (!life.alive) return never();
    let stored: StoredCommit;
    try {
      stored = snapshotPlan(plan);
    } catch (error) {
      return Promise.reject(error as Error);
    }
    const handed = this.now;
    this.boundary({ class: 'store', moment: 'before call' });
    if (!life.alive) return never();
    return new Promise<Head>((resolve, reject) => {
      const write = {
        plan: stored,
        handed,
        due: (this.#lastDue = Math.max(this.#lastDue, this.#elapsed + (this.#schedule.latency[this.#commits++] ?? 0))),
        finish: async (): Promise<void> => {
          life.writes.shift();
          const held = this.#held?.engine === life.number ? this.#held.state : undefined;
          const receipt = held === undefined ? undefined : refusalReceipt(stored);
          const prefix = receipt === undefined || stored.commit === 1 ? [] : await this.#store.commits(1, stored.commit - 1);
          const head = await this.#write(stored, life.number, this.now, handed);
          if (head instanceof WriteFailed) return reject(head);
          this.boundary({ class: 'store', moment: 'reported' });
          if (life.alive) {
            if (receipt !== undefined) life.refusal = { token: receipt.token, commit: stored, prefix };
            resolve(head);
          }
        },
      };
      life.writes.push(write);
      if (this.boundary({ class: 'store', moment: 'in the store' }) === 'write failed') {
        life.writes.splice(life.writes.indexOf(write), 1);
        reject(new WriteFailed('the harness failed this write'));
      }
    });
  }

  /** P7-I11 at the end of an opening: what a real engine holds then is what its store rebuilds. It is judged at once,
   * before the opening's last boundary, so that neither a request kept through the downtime, whose write would put off
   * the check once the engine settles, nor a kill at that boundary can hide it (M1 round 3, F1). */
  #checkOpened(life: Life): void {
    const start = this.#hookStart;
    if (!life.alive || this.#shim || start === undefined || this.#openings === undefined || this.#openings.reference === true) return;
    const appended = this.events.slice(start.events).flatMap(e => e.kind === 'commit' ? [e.commit] : []);
    try {
      checkHeld(this.#held?.engine === life.number ? this.#held.state : undefined, [...start.commits, ...appended]);
    } catch (error) {
      this.#failure ??= { error };
      throw error;
    }
  }

  /** Observe the living writer after its refusal was reported, before a later life can hide the effect. The state it
   * must leave alone is the one its store held before the refusal, rebuilt: a snapshot of the living engine taken when
   * the write is reported would already hold a change made while the refusal was decided (M1.F2.1-r0-F1). */
  #observeHeldRefusal(life: Life): void {
    const refusal = life.refusal;
    if (!life.alive || refusal === undefined || this.#held?.engine !== life.number) return;
    const after = structuredClone(this.#held.state.live([...refusal.prefix, refusal.commit], false));
    this.#refusalViews.set(refusal.commit.commit, { before: this.#held.state.unmoved(refusal.prefix), after });
    delete life.refusal;
  }

  /** Sends a message, and says whether it reaches the other side. */
  #send(life: Life, to: Sender, message: string, body: Answer | Stream | string, token?: string): boolean {
    if (!life.alive) return false;
    this.boundary({ class: 'send', moment: 'before send', message });
    if (!life.alive) return false;
    // Once the transport has it, a kill of the engine no longer stops it.
    const received = this.boundary({ class: 'send', moment: 'sent', message }) !== 'lost';
    this.#observe({ kind: received ? 'delivery' : 'lost', to, message, ...(token === undefined ? {} : { token }), body });
    if (received && typeof body === 'string') this.#deliver(to, message, body);
    return received;
  }

  #handler(life: Life, engine: TransportHandler): TransportHandler {
    return {
      connected: (sender) => {
        this.#observe({ kind: 'connection', sender });
        engine.connected(sender);
      },
      arrive: async (arrival) => {
        if (!life.alive) return never();
        const submission = arrival.kind === 'request' && arrival.sender.party === 'preparer';
        const [asked, answered] =
          arrival.kind === 'catch-up' ? ['catch-up', 'page'] : arrival.kind === 'status' ? ['status question', 'status answer'] : submission ? ['submission', 'submission reply'] : ['request', 'reply'];
        this.#observe({ kind: 'arrival', arrival });
        this.boundary({ class: 'arrive', moment: 'arrived', message: asked! });
        if (!life.alive) return never();
        const answer = await engine.arrive(arrival).catch((error: unknown) => {
          if (life.alive) throw error;
          return never<Answer>();
        });
        if (arrival.kind === 'request' && life.refusal?.token === arrival.token) this.#observeHeldRefusal(life);
        const reached = this.#send(life, arrival.sender, answered!, answer, arrival.kind === 'catch-up' ? undefined : arrival.token);
        return reached ? answer : never();
      },
    };
  }
}
