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
// M1.22o adds the scripted parties, barriers, restarts and checkpoints. They name their own
// boundaries (`party`, `copy`, `opening`) through `boundary`. A narrator's seed is M2's.
//
// **Not decided here:** Part 8 lists a status question's delivery as a boundary, but
// `crash:fault` has no name for that message. It is recorded by the text's name, and no
// fault record can be placed there until the designer rules.
import { canonicalJson } from '../../src/core/canonical.ts';
import type { Clock, WakeUps } from '../../src/core/ports/clock.ts';
import type { Randomness } from '../../src/core/ports/randomness.ts';
import { snapshotPlan, WriteFailed, type Head, type Store, type StoredCommit } from '../../src/core/ports/store.ts';
import type { Run, Supervisor, SupervisorReport } from '../../src/core/ports/supervisor.ts';
import { checkSender, type Answer, type Arrival, type Sender, type Stream, type Transport, type TransportHandler } from '../../src/core/ports/transport.ts';
import { SeededRandomness } from '../../src/core/testing/fake-randomness.ts';
import { FakeTransport } from '../../src/core/testing/fake-transport.ts';

/** An input from outside the engine, `at` milliseconds after the run begins. */
export type Input = { readonly at: number } & (
  | { readonly kind: 'arrival'; readonly arrival: Arrival }
  | { readonly kind: 'connection'; readonly sender: Sender }
  | { readonly kind: 'report'; readonly report: SupervisorReport }
  | { readonly kind: 'clock step'; readonly by: number }
);

export type Tie = 'store' | 'time' | 'input';

export interface Schedule {
  /** Operational time when the run begins. */
  readonly start: number;
  /** The run ends this many milliseconds after it begins. */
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
}

export interface Boundary {
  readonly class: 'arrive' | 'store' | 'send' | 'time' | 'supervisor' | 'party' | 'copy' | 'opening';
  readonly ordinal: number;
  readonly moment: string;
  readonly message?: string;
  readonly party?: string;
}

/**
 * What happens at a boundary. `write failed` is for a commit in the store, and `lost` for
 * a message sent. `present` says whether the commits in the store reach durable media.
 */
export type Verdict = 'go' | 'write failed' | 'lost' | { readonly killed: true; readonly present: boolean };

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
}

/** One engine process: what it has registered, and what the store hasn't yet reported to it. */
interface Life {
  readonly number: number;
  alive: boolean;
  wakeAt: number | null;
  wake: () => void;
  report: (report: SupervisorReport) => void;
  readonly writes: { readonly due: number; readonly finish: () => Promise<void>; readonly plan: StoredCommit }[];
}

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

export class Harness {
  /** Everything observed, in order. */
  readonly events: Observed[] = [];
  readonly #schedule: Schedule;
  readonly #store: Store;
  readonly #engine: (ports: Ports) => void | Promise<void>;
  readonly #decide: (boundary: Boundary) => Verdict;
  /** Those that have happened. */
  readonly #faults: Fault[] = [];
  readonly #transport = new FakeTransport();
  readonly #randomness: Randomness;
  #life: Life | null = null;
  /** The living engine's handler, once it listens. */
  #listening: TransportHandler | null = null;
  /** Releases each arrival held until an engine listens, in order. */
  readonly #held: (() => void)[] = [];
  #lives = 0;
  #boundaries = 0;
  #commits = 0;
  #elapsed = 0;
  #stepped = 0;
  #input = 0;
  #lastDue = 0;
  #failure: { readonly error: unknown } | null = null;

  constructor(of: {
    readonly schedule: Schedule;
    /** The durable store, which outlives every engine. */
    readonly store: Store;
    /** Starts an engine on these ports. */
    readonly engine: (ports: Ports) => void | Promise<void>;
    /** Asked at each boundary where the schedule has no fault. */
    readonly decide?: (boundary: Boundary) => Verdict;
  }) {
    this.#schedule = JSON.parse(canonicalJson(of.schedule)) as Schedule; // what runs is what is recorded
    const { inputs, ties, latency, until } = this.#schedule;
    if (inputs.some((input, i) => input.at < (inputs[i - 1]?.at ?? 0) || input.at > until)) throw new RangeError('inputs run in order of time, within the run');
    if (new Set(ties).size !== 3) throw new RangeError('ties name each of store, time and input once');
    if (latency.some((ms) => !Number.isSafeInteger(ms) || ms < 0)) throw new RangeError('a latency is a whole number of milliseconds');
    this.#store = of.store;
    this.#engine = of.engine;
    this.#decide = of.decide ?? (() => 'go');
    this.#randomness = new SeededRandomness(BigInt(this.#schedule.seed));
    // One handler for every engine, so what the transport holds outlives the one it was sent to.
    this.#transport.serve({
      connected: (sender) => {
        if (this.#listening === null) throw new Error('no engine is listening');
        this.#listening.connected(sender);
      },
      arrive: async (arrival) => {
        while (this.#listening === null) await new Promise<void>((resolve) => this.#held.push(resolve));
        return this.#listening.arrive(arrival);
      },
    });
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
    const life: Life = { number: ++this.#lives, alive: true, wakeAt: null, wake: () => undefined, report: () => undefined, writes: [] };
    this.#life = life;
    this.#watch(life, (async () => this.#engine(this.#ports(life)))());
    await this.#settle();
  }

  /** Starts an engine if none runs, and plays the schedule until it ends or the engine is killed. */
  async run(): Promise<void> {
    if (this.#life === null) await this.start();
    while (this.#life !== null && (await this.#step())) await this.#settle();
  }

  /** Carries an arrival to the engine, and gives the answer its sender receives. One that is lost never comes. */
  arrive(arrival: Arrival): Promise<Answer> {
    return this.#transport.arrive(arrival);
  }

  /** Records a boundary a party, a copy or an opening reaches, and gives what happens there. */
  boundary(at: Omit<Boundary, 'ordinal'>): Verdict {
    const boundary: Boundary = { class: at.class, ordinal: ++this.#boundaries, moment: at.moment, ...(at.message === undefined ? {} : { message: at.message }), ...(at.party === undefined ? {} : { party: at.party }) };
    this.#observe({ kind: 'boundary', boundary });
    const fault = this.#schedule.faults.find((f) => f.boundary.ordinal === boundary.ordinal);
    if (fault !== undefined && canonicalJson(fault.boundary) !== canonicalJson(boundary)) this.#refuse(`boundary ${boundary.ordinal} isn't the one the schedule faults`);
    const verdict = fault?.verdict ?? this.#decide(boundary);
    if (verdict === 'write failed' && boundary.moment !== 'in the store') this.#refuse(`no write to fail at boundary ${boundary.ordinal}`);
    if (verdict === 'lost' && boundary.moment !== 'sent' && boundary.class !== 'party') this.#refuse(`no message to lose at boundary ${boundary.ordinal}`);
    if (verdict !== 'go') this.#faults.push({ boundary, verdict });
    if (typeof verdict === 'object') this.#kill(verdict.present);
    return verdict;
  }

  /** Ends the run, even if the engine catches what is thrown into it. */
  #refuse(message: string): never {
    const error = new Error(message);
    this.#failure ??= { error };
    throw error;
  }

  #observe(what: Observed extends infer O ? (O extends Observed ? Omit<O, 'at' | 'engine'> : never) : never): void {
    this.events.push({ at: this.now, engine: this.#lives, ...what } as Observed);
  }

  #kill(present: boolean): void {
    const life = this.#life;
    if (life === null) return;
    life.alive = false;
    this.#life = null;
    this.#listening = null;
    // Whole commits, in order (S2, S3). The store is told before anything else can happen.
    if (present) for (const write of life.writes) this.#watch(null, this.#write(write.plan));
    life.writes.length = 0;
  }

  /** Commits to the store beneath, or gives its refusal, which wrote nothing. */
  async #write(plan: StoredCommit): Promise<Head | WriteFailed> {
    let head: Head;
    try {
      head = await this.#store.commit(plan);
    } catch (error) {
      if (error instanceof WriteFailed) return error;
      throw new Error(`inconclusive: the store didn't say whether commit ${plan.commit} is durable`, { cause: error });
    }
    this.#observe({ kind: 'commit', commit: plan });
    return head;
  }

  /** An engine's own failure ends the run; a dead engine's is nothing. */
  #watch(life: Life | null, work: Promise<unknown>): void {
    work.catch((error: unknown) => {
      if (life === null || life.alive) this.#failure ??= { error };
    });
  }

  /** Every promise the engine can settle is settled before an immediate runs. */
  async #settle(): Promise<void> {
    await new Promise((resolve) => setImmediate(resolve));
    if (this.#failure !== null) throw this.#failure.error;
  }

  /** Moves to the next event and lets it happen; false once none is left. */
  async #step(): Promise<boolean> {
    const life = this.#life!;
    const due: Record<Tie, number | undefined> = {
      store: life.writes[0]?.due,
      time: life.wakeAt === null ? undefined : Math.max(this.#elapsed, life.wakeAt - this.#schedule.start - this.#stepped),
      input: this.#schedule.inputs[this.#input]?.at,
    };
    let next: Tie | null = null;
    for (const tie of this.#schedule.ties) {
      if (due[tie] !== undefined && due[tie] <= this.#schedule.until && (next === null || due[tie] < due[next]!)) next = tie;
    }
    if (next === null) return false;
    this.#elapsed = Math.max(this.#elapsed, due[next]!);
    if (next === 'store') await life.writes[0]!.finish();
    else if (next === 'input') this.#give(life, this.#schedule.inputs[this.#input++]!);
    else {
      life.wakeAt = null;
      this.boundary({ class: 'time', moment: 'deadline' });
      if (life.alive) life.wake();
    }
    return true;
  }

  #give(life: Life, input: Input): void {
    if (input.kind === 'clock step') this.#stepped += input.by;
    else if (input.kind === 'connection') this.#transport.connect(input.sender);
    else if (input.kind === 'arrival') this.#watch(life, this.arrive(input.arrival));
    else {
      this.#observe({ kind: 'report', report: input.report });
      this.boundary({ class: 'supervisor', moment: input.report.kind === 'exited' ? 'exited' : 'disconnected' });
      if (life.alive) life.report(input.report);
    }
  }

  #ports(life: Life): Ports {
    const living = <T>(work: () => Promise<T>): Promise<T> => (life.alive ? work().then((value) => (life.alive ? value : never<T>())) : never<T>());
    const store = this.#store;
    return {
      randomness: { bytes: (n) => (life.alive ? this.#randomness.bytes(n) : new Uint8Array(n)) },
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
        start: (run) => life.alive && this.#observe({ kind: 'run', run, change: 'start' }),
        stop: (run) => life.alive && this.#observe({ kind: 'run', run, change: 'stop' }),
        onReport: (listener) => void (life.report = listener),
      },
      transport: {
        serve: (handler) => {
          if (!life.alive) return;
          this.#listening = this.#handler(life, handler);
          for (const release of this.#held.splice(0)) release();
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
    this.boundary({ class: 'store', moment: 'before call' });
    if (!life.alive) return never();
    return new Promise<Head>((resolve, reject) => {
      const write = {
        plan: stored,
        due: (this.#lastDue = Math.max(this.#lastDue, this.#elapsed + (this.#schedule.latency[this.#commits++] ?? 0))),
        finish: async (): Promise<void> => {
          life.writes.shift();
          const head = await this.#write(stored);
          if (head instanceof WriteFailed) return reject(head);
          this.boundary({ class: 'store', moment: 'reported' });
          if (life.alive) resolve(head);
        },
      };
      life.writes.push(write);
      if (this.boundary({ class: 'store', moment: 'in the store' }) === 'write failed') {
        life.writes.splice(life.writes.indexOf(write), 1);
        reject(new WriteFailed('the harness failed this write'));
      }
    });
  }

  /** Sends a message, and says whether it reaches the other side. */
  #send(life: Life, to: Sender, message: string, body: Answer | Stream | string, token?: string): boolean {
    if (!life.alive) return false;
    this.boundary({ class: 'send', moment: 'before send', message });
    if (!life.alive) return false;
    // Once the transport has it, a kill of the engine no longer stops it.
    const received = this.boundary({ class: 'send', moment: 'sent', message }) !== 'lost';
    this.#observe({ kind: received ? 'delivery' : 'lost', to, message, ...(token === undefined ? {} : { token }), body });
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
        const answer = await engine.arrive(arrival);
        const reached = this.#send(life, arrival.sender, answered!, answer, arrival.kind === 'catch-up' ? undefined : arrival.token);
        return reached ? answer : never();
      },
    };
  }
}
