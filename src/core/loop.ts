// The writer's loop: Part 8, section 8 (*The writer's order*), joined to the clock's
// wake-ups (Part 11, section 7, *Timers*) and to whatever serves an item by writing
// it (the writer, `writer.ts`). M1.5's `takeNext` chooses; this loop asks it only when
// the writer is free, so a commit once begun is never overtaken, and asks again each
// time a commit is reported durable, a new item becomes eligible or a wake-up fires.
//
// The loop holds nothing durable. Timers and owed occasions are in the store; at every
// opening the engine rebuilds the loop from it (section 9, phase 2), putting the open
// `next`'s hold in place before anything is taken. A failed or unknowable serve stops
// the loop for good: section 9 sends the engine back to phase 1, which builds a new one.
import type { Clock, WakeUps } from './ports/clock.ts';
import { takeNext, type Hold, type Item } from './order.ts';

/** Serves the item taken: writes its commit, and resolves once the store reports it durable. */
export type Serve<T extends Item> = (item: T) => Promise<void>;

export interface LoopOptions<T extends Item> {
  readonly clock: Clock;
  readonly wakeUps: WakeUps;
  readonly serve: Serve<T>;
  /** Called once if a serve rejects: the loop has stopped and takes nothing more. */
  readonly onStop?: (reason: unknown) => void;
}

/** A loop that has stopped after a serve failed; nothing more is taken. */
export class LoopStopped extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'LoopStopped';
  }
}

export class WriterLoop<T extends Item> {
  readonly #clock: Clock;
  readonly #wakeUps: WakeUps;
  readonly #serve: Serve<T>;
  readonly #onStop: ((reason: unknown) => void) | undefined;
  #items: T[] = [];
  #hold: Hold | undefined;
  #busy = false;
  #stopped: unknown = undefined;
  #isStopped = false;
  /**
   * The wake-up this loop has had confirmed, if any. `null` when none is known to be set: none was,
   * it fired, or a wake-up fired while an arm was unconfirmed, so the one left set is unknown.
   */
  #armed: number | null = null;
  /** Every `arm` goes through this one chain, in order, so the last requested is the one left set. */
  #chain: Promise<void> = Promise.resolve();
  /** Arms requested and not yet confirmed or refused. */
  #pending = 0;
  /** The time the last requested arm sets, while any is pending. */
  #requested: number | null = null;
  /** Wake-ups fired so far, to tell whether one fired while an arm was unconfirmed. */
  #wakes = 0;
  #arrivals = 0;
  #idle: (() => void)[] = [];

  constructor(options: LoopOptions<T>) {
    this.#clock = options.clock;
    this.#wakeUps = options.wakeUps;
    this.#serve = options.serve;
    this.#onStop = options.onStop;
    this.#wakeUps.onWake(() => {
      // A wake-up is spent once it fires; read the clock and take what is due.
      this.#armed = null;
      this.#wakes++;
      this.#pump();
    });
  }

  /** The next arrival number, in the order deliveries are handed over (section 8). */
  arrival(): number {
    return ++this.#arrivals;
  }

  /** Items eligible or waiting to be, in no particular order. */
  get items(): readonly T[] {
    return this.#items;
  }

  get hold(): Hold | undefined {
    return this.#hold;
  }

  get stopped(): boolean {
    return this.#isStopped;
  }

  /**
   * Adds items: a delivery as it is handed over, a timer once its record is durable, an occasion
   * once the commit that makes it owed is durable (or, found at opening, when phase 1 ends).
   */
  add(...items: readonly T[]): void {
    if (this.#isStopped) throw new LoopStopped('the loop has stopped', { cause: this.#stopped });
    this.#items.push(...items);
    this.#pump();
  }

  /** Removes items no longer to be taken (a confirmation after its run ended writes nothing). */
  remove(match: (item: T) => boolean): void {
    this.#items = this.#items.filter((i) => !match(i));
  }

  /**
   * Sets the hold of a `next` in progress, from its head to its end (section 8): only what it depends
   * on, and administrative records, are taken meanwhile. `undefined` lifts it.
   */
  setHold(hold: Hold | undefined): void {
    this.#hold = hold;
    this.#pump();
  }

  /**
   * Makes sure a wake-up is set no later than `at`, and resolves once it is confirmed (Part 11,
   * section 7): a serve that records a timer calls this before its commit, and makes the commit only
   * after it resolves. A rejection means the commit must not be made.
   *
   * It never trusts a wake-up while another arm is unconfirmed, since that arm replaces it: it waits
   * for every arm in flight, then looks again. While a serve is in flight the loop starts no re-arm
   * of its own, so the wake-up confirmed here stays set until the timer it covers has been added.
   * If the loop stops meanwhile (a re-arm refused), it rejects with `LoopStopped`.
   */
  async armBy(at: number): Promise<void> {
    for (;;) {
      if (this.#isStopped) throw new LoopStopped('the loop has stopped', { cause: this.#stopped });
      if (this.#pending > 0) {
        await this.#chain;
        continue;
      }
      if (this.#armed !== null && this.#armed <= at) return;
      // Never later than a timer already held and not yet due, which this arm replaces.
      const earliest = this.#earliestTimer(this.#clock.now());
      await this.#arm(earliest === undefined ? at : Math.min(at, earliest));
      // Confirmed, and nothing queued since to replace it. (If a wake-up fired meanwhile it may have
      // been this one; the loop then serves what is due, and a later `armBy` arms afresh.)
      if (this.#pending === 0) return;
    }
  }

  /** Resolves once nothing is being served and nothing eligible may be taken, or the loop has stopped. */
  whenIdle(): Promise<void> {
    if (!this.#busy) return Promise.resolve();
    return new Promise((resolve) => this.#idle.push(resolve));
  }

  /** Takes items one at a time while the writer is free and one may be taken. */
  #pump(): void {
    if (this.#busy || this.#isStopped) return;
    const now = this.#clock.now();
    const item = takeNext(this.#items, now, this.#hold);
    if (item === undefined) {
      this.#rearm(now);
      this.#settleIdle();
      return;
    }
    this.#items = this.#items.filter((i) => i !== item);
    this.#busy = true;
    // The serve may add items or change the hold; they are read again only once it is durable.
    void this.#serve(item).then(
      () => {
        this.#busy = false;
        this.#pump();
      },
      (reason: unknown) => {
        this.#busy = false;
        this.#stop(reason);
      },
    );
  }

  /** Arms for the earliest timer not yet due; the wake-up is a nudge, and the clock decides. */
  #rearm(now: number): void {
    const earliest = this.#earliestTimer(now);
    if (earliest === undefined) return;
    if ((this.#pending > 0 ? this.#requested : this.#armed) === earliest) return;
    // A timer already durable can't be left without a wake-up (Part 11, section 7).
    this.#arm(earliest).catch((error: unknown) => this.#stop(error));
  }

  #earliestTimer(now: number): number | undefined {
    let earliest: number | undefined;
    for (const i of this.#items) if (i.kind === 'timer' && i.at > now && (earliest === undefined || i.at < earliest)) earliest = i.at;
    return earliest;
  }

  /**
   * Queues an arm on the one chain, and resolves once it is confirmed. A refused arm leaves the
   * wake-up unknown. An arm queued after the loop stopped is not made.
   */
  #arm(at: number): Promise<void> {
    this.#pending++;
    this.#requested = at;
    const run = this.#chain.then(async () => {
      if (this.#isStopped) throw new LoopStopped('the loop has stopped', { cause: this.#stopped });
      const wakes = this.#wakes;
      try {
        await this.#wakeUps.arm(at);
      } catch (error) {
        this.#armed = null;
        throw error;
      }
      // A wake-up that fired meanwhile may have been this one, now spent: assume nothing is set.
      this.#armed = this.#wakes === wakes ? at : null;
    });
    const done = run.then(
      () => this.#settleArm(),
      () => this.#settleArm(),
    );
    this.#chain = done;
    return run;
  }

  #settleArm(): void {
    this.#pending--;
    if (this.#pending === 0) this.#requested = null;
  }

  #stop(reason: unknown): void {
    if (this.#isStopped) return;
    this.#isStopped = true;
    this.#stopped = reason;
    this.#onStop?.(reason);
    this.#settleIdle();
  }

  #settleIdle(): void {
    const waiting = this.#idle;
    this.#idle = [];
    for (const resolve of waiting) resolve();
  }
}
