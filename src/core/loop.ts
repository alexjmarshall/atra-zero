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
  /** The wake-up this loop has had confirmed, if any. */
  #armed: number | null = null;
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
   */
  async armBy(at: number): Promise<void> {
    if (this.#armed !== null && this.#armed <= at) return;
    await this.#wakeUps.arm(at);
    this.#armed = at;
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
      void this.#rearm(now);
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
  async #rearm(now: number): Promise<void> {
    let earliest: number | undefined;
    for (const i of this.#items) if (i.kind === 'timer' && i.at > now && (earliest === undefined || i.at < earliest)) earliest = i.at;
    if (earliest === undefined || this.#armed === earliest) return;
    try {
      await this.#wakeUps.arm(earliest);
      this.#armed = earliest;
    } catch (error) {
      // A timer already durable can't be left without a wake-up (Part 11, section 7).
      this.#stop(error);
    }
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
