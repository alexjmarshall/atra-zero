// A clock the test or the harness sets (Part 8, section 13): it moves only when told,
// forward or back.
import type { Clock } from '../ports/clock.ts';

export class FakeClock implements Clock {
  #now: number;

  constructor(start = 0) {
    this.#now = FakeClock.#whole(start);
  }

  now(): number {
    return this.#now;
  }

  /** Sets the time, forward or back. */
  set(ms: number): void {
    this.#now = FakeClock.#whole(ms);
  }

  /** Moves the time by `ms`, which may be negative. */
  advance(ms: number): void {
    this.#now = FakeClock.#whole(this.#now + ms);
  }

  static #whole(ms: number): number {
    if (!Number.isSafeInteger(ms)) throw new RangeError(`not a whole millisecond: ${ms}`);
    return ms;
  }
}
