// A clock the test or the harness sets (Part 8, section 13): it moves only when told,
// forward or back. Its wake-up fires when a move reaches it, synchronously, inside
// `set` or `advance`, so a test decides exactly when the engine is nudged. The
// harness can also fire a spurious wake-up, as a retried alarm would, or refuse the
// next arming, as an alarm that can't be set would.
import type { Clock, WakeUps } from '../ports/clock.ts';

/** An arming the fake clock was told to refuse. */
export class ArmRefused extends Error {
  constructor(at: number) {
    super(`wake-up at ${at} not set`);
    this.name = 'ArmRefused';
  }
}

export class FakeClock implements Clock, WakeUps {
  #now: number;
  #armed: number | null = null;
  #listener: (() => void) | null = null;
  #refusals = 0;

  constructor(start = 0) {
    this.#now = FakeClock.#whole(start);
  }

  now(): number {
    return this.#now;
  }

  /** Sets the time, forward or back, firing the wake-up if the time reaches it. */
  set(ms: number): void {
    this.#now = FakeClock.#whole(ms);
    this.#reach();
  }

  /** Moves the time by `ms`, which may be negative, firing the wake-up if the time reaches it. */
  advance(ms: number): void {
    this.set(this.#now + ms);
  }

  async arm(at: number): Promise<void> {
    const when = FakeClock.#whole(at);
    if (this.#refusals > 0) {
      this.#refusals--;
      throw new ArmRefused(when);
    }
    this.#armed = when;
  }

  async disarm(): Promise<void> {
    this.#armed = null;
  }

  onWake(listener: () => void): void {
    this.#listener = listener;
  }

  /** The wake-up set and not yet fired, or null. */
  get armed(): number | null {
    return this.#armed;
  }

  /** Refuses the next `count` armings, which set nothing and reject with `ArmRefused`. */
  refuseArming(count = 1): void {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError(`not a count: ${count}`);
    this.#refusals = count;
  }

  /** Fires a wake-up now, whatever is armed, as a retried or early alarm would; what was armed stays armed. */
  spuriousWake(): void {
    this.#listener?.();
  }

  #reach(): void {
    if (this.#armed === null || this.#now < this.#armed) return;
    this.#armed = null;
    this.#listener?.();
  }

  static #whole(ms: number): number {
    if (!Number.isSafeInteger(ms)) throw new RangeError(`not a whole millisecond: ${ms}`);
    return ms;
  }
}
