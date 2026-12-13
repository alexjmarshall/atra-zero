// The clock port: operational time, the ledger's (Part 8, section 4). The engine
// reads time only from here, never from the platform (Part 8, S5; Part 11, section 6:
// a deployed Worker's `Date.now()` stands still during computation). In play it is
// real time; in conformance, the harness's fake clock, which may be stepped back or
// forward while the engine is down (Part 8, section 13). Fiction time is the book's,
// never this.

export interface Clock {
  /** Operational time: whole milliseconds since 1970-01-01T00:00:00Z. */
  now(): number;
}

/**
 * The clock's wake-ups for deadlines (Part 11, section 7, *Timers*): a wait's, a
 * run's, a notice's resend and a run's resent request (Part 8, sections 5 and 7).
 *
 * One wake-up at a time, as a Durable Object has one alarm: arming replaces the one
 * set before, and a wake-up that fires is spent. **`arm` resolves only once the
 * wake-up is confirmed set,** because the engine arms before the commit that brings
 * a deadline forward and makes that commit only after the confirmation; a rejected
 * `arm` means the commit isn't made, and the request fails as a kill would.
 *
 * A wake-up is a nudge, never a verdict. It may come early, late, or more than once
 * (an alarm runs at least once and is retried); the engine reads `Clock.now()` on
 * waking, does what is due by section 8's rule (a timer is due when the clock, read
 * by the writer, reaches it), and arms again for the earliest deadline left. Nothing
 * is due because a wake-up fired, and nothing stops being due because one didn't.
 * The local adapter keeps in-process timers, recomputed at every opening; the hosted
 * one arms a watchdog first (both the engine's, above this port).
 */
/**
 * A commit that would record a deadline was refused at its hand-in, writing nothing, because no
 * confirmed wake-up no later than that deadline was set at that moment (Part 11, section 7): arm
 * again, then write again.
 */
export class WakeUpLost extends Error {
  readonly deadline: number;
  constructor(deadline: number) {
    super(`no confirmed wake-up by ${deadline} was set when the commit was handed to the store`);
    this.name = 'WakeUpLost';
    this.deadline = deadline;
  }
}

/**
 * A commit taking a timer was refused at its hand-in, writing nothing, because the clock read there had not
 * reached the timer (Part 8, section 8: a clock stepped back before a due timer is committed makes it not yet
 * due again). The timer is the writer's order's still: give it back, and take it once it is due.
 */
export class NotYetDue extends Error {
  readonly due: number;
  readonly now: number;
  constructor(due: number, now: number) {
    super(`a timer due at ${due} was not yet due at ${now}, when its commit was handed to the store`);
    this.name = 'NotYetDue';
    this.due = due;
    this.now = now;
  }
}

export interface WakeUps {
  /** Sets the one wake-up to operational time `at`, replacing any, and resolves once it is confirmed set. */
  arm(at: number): Promise<void>;

  /** Clears the wake-up, if one is set, and resolves once it is cleared. */
  disarm(): Promise<void>;

  /** Names the one listener a wake-up calls, replacing any earlier one. It is given nothing: the engine reads the clock. */
  onWake(listener: () => void): void;
}
