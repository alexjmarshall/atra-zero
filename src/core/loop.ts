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
import { WakeUpLost, type Clock, type WakeUps } from './ports/clock.ts';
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

/**
 * The wake-up armed for a write fired while its arm was unconfirmed, and the clock has already
 * reached the write's own deadline: no wake-up can be left set for it, so the commit must not be made.
 * (An earlier timer's deadline reached meanwhile is no reason: that timer is simply due.)
 */
export class ArmSpent extends Error {
  readonly at: number;
  constructor(at: number) {
    super(`the wake-up for ${at} fired before it was confirmed, and its deadline has been reached`);
    this.name = 'ArmSpent';
    this.at = at;
  }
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
  /** While set, nothing is taken: `exclusive`'s work has the writer. */
  #exclusive = false;
  /** Work waiting for the writer behind `exclusive`'s, each to be given it in turn. */
  #exclusiveNext: (() => void)[] = [];
  /**
   * The wake-up this loop has had confirmed, if any. `null` when none is known to be set: none was,
   * it fired, or a wake-up fired while an arm was unconfirmed, so the one left set is unknown.
   */
  #armed: number | null = null;
  /** Every `arm` goes through this one chain, in order, so the last requested is the one left set. */
  #chain: Promise<void> = Promise.resolve();
  /** Arms requested and not yet confirmed or refused. */
  #pending = 0;
  /**
   * The time the last requested arm sets, while any is pending; `null` once a wake-up has fired
   * since it was asked, since that wake-up may spend it as soon as it is set.
   */
  #requested: number | null = null;
  /** Deadlines `armBy` has been asked for during the serve in flight, whose timers may not be added yet. */
  #promised: number[] = [];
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
      // A wake-up is spent once it fires, even one whose arm is still unconfirmed: none is known to
      // be set now. Read the clock and take what is due; while a serve is in flight, set the wake-up
      // again at once for what it must still cover (an early wake-up sets itself again).
      this.#armed = null;
      this.#requested = null;
      this.#wakes++;
      if (this.#busy) this.#rearm(this.#clock.now());
      else this.#pump();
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
   * Why the loop stopped: the serve's own rejection (a known failed write, `EngineFault`; a write whose
   * outcome is unknown, `WriterKilled`, A72), a refused arm, or what `halt` was given. `undefined` while it runs.
   */
  get stopReason(): unknown {
    return this.#stopped;
  }

  /** Stops the loop: it takes nothing more (an opening that failed, whose life is over). */
  halt(reason: unknown): void {
    this.#stop(reason);
  }

  /**
   * Gives `work` the writer alone: waits for the serve in flight, takes nothing while `work` runs (an
   * administrative record included), then goes on. A loop stopped before `work` would begin rejects with
   * its reason, and `work` is not run. If `work` rejects, its write failed: the loop is stopped with that
   * very rejection before the writer is let go, so nothing more is taken and no later failure can stand
   * for it (M1.18b-r1-F1). Work given while other work has the writer waits for it, in the order given, and
   * the writer passes straight from one to the next: nothing is taken between them. It is the opening's own (its
   * stages and phase 2's end): everything else, a request's commit too, is an item, taken by section 8's rule.
   */
  async exclusive<R>(work: () => Promise<R>): Promise<R> {
    if (this.#exclusive) await new Promise<void>((resolve) => this.#exclusiveNext.push(resolve));
    this.#exclusive = true;
    try {
      await this.whenIdle();
      if (this.#isStopped) throw this.#stopped;
      try {
        return await work();
      } catch (error) {
        this.#stop(error);
        throw error;
      }
    } finally {
      const next = this.#exclusiveNext.shift();
      if (next !== undefined) next();
      else {
        this.#exclusive = false;
        this.#pump();
      }
    }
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
   * after it resolves (or uses `armFor`, which also checks the wake-up is still set at the hand-in).
   * A rejection means the commit must not be made.
   *
   * It never trusts a wake-up while another arm is unconfirmed, since that arm replaces it, nor one
   * confirmed after a wake-up fired, since the wake-up fired may have been that one, spent: it waits
   * for every arm in flight, then looks again, and arms again until a confirmation stands. Until the
   * serve in flight ends, the loop's own re-arms never move the wake-up later than `at`. If the loop
   * stops meanwhile (a re-arm refused) it rejects with `LoopStopped`; if its own wake-up fired before
   * it was confirmed and the clock has already reached `at` itself, with `ArmSpent`.
   */
  async armBy(at: number): Promise<void> {
    if (this.#busy) this.#promised.push(at);
    for (;;) {
      if (this.#isStopped) throw new LoopStopped('the loop has stopped', { cause: this.#stopped });
      if (this.#pending > 0) {
        await this.#chain;
        continue;
      }
      if (this.#armed !== null && this.#armed <= at) return;
      // Never later than a timer already held and not yet due, which this arm replaces.
      const needed = this.#needed(this.#clock.now());
      const target = needed === undefined ? at : Math.min(at, needed);
      const wakes = this.#wakes;
      await this.#arm(target);
      // Spent before it was confirmed. Only the write's own deadline, reached, can't be covered: an
      // earlier timer chosen as the target and now due is served in writer order once this serve ends,
      // and the loop has already asked for a wake-up for what is still to come, so look again.
      if (this.#wakes !== wakes && this.#armed === null && this.#clock.now() >= at) throw new ArmSpent(at);
    }
  }

  /** Whether a confirmed wake-up no later than `at` is set now, with no arm in flight to replace it. */
  covers(at: number): boolean {
    return !this.#isStopped && this.#pending === 0 && this.#armed !== null && this.#armed <= at;
  }

  /**
   * Arms by `at` as `armBy` does, then calls `handIn` with `covers`, for the writer to call at the
   * hand-in itself (`WriteOrder.covered`). A write refused there with `WakeUpLost`, because a wake-up
   * fired between the confirmation and the hand-in, wrote nothing: arm again and write again.
   * Resolves to what `handIn` resolves to.
   */
  async armFor<R>(at: number, handIn: (covered: (deadline: number) => boolean) => Promise<R>): Promise<R> {
    for (;;) {
      await this.armBy(at);
      try {
        return await handIn((deadline) => this.covers(deadline));
      } catch (error) {
        if (!(error instanceof WakeUpLost)) throw error;
      }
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
    if (this.#exclusive) {
      this.#settleIdle();
      return;
    }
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
        this.#promised = [];
        this.#pump();
      },
      (reason: unknown) => {
        this.#busy = false;
        this.#promised = [];
        this.#stop(reason);
      },
    );
  }

  /**
   * Arms for the earliest timer not yet due, and while a serve is in flight for the earliest deadline
   * it has been promised; the wake-up is a nudge, and the clock decides.
   */
  #rearm(now: number): void {
    if (this.#isStopped) return;
    const needed = this.#needed(now);
    if (needed === undefined) return;
    if ((this.#pending > 0 ? this.#requested : this.#armed) === needed) return;
    // A timer already durable, or a deadline promised, can't be left without a wake-up (Part 11, section 7).
    this.#arm(needed).catch((error: unknown) => this.#stop(error));
  }

  /** The earliest time not yet reached that a wake-up must cover: a timer held, or a deadline promised. */
  #needed(now: number): number | undefined {
    let earliest: number | undefined;
    const consider = (at: number): void => {
      if (at > now && (earliest === undefined || at < earliest)) earliest = at;
    };
    for (const i of this.#items) if (i.kind === 'timer') consider(i.at);
    if (this.#busy) for (const at of this.#promised) consider(at);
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
