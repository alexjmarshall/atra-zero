// The clock port: operational time, the ledger's (Part 8, section 4). The engine
// reads time only from here, never from the platform (Part 8, S5; Part 11, section 6:
// a deployed Worker's `Date.now()` stands still during computation). In play it is
// real time; in conformance, the harness's fake clock, which may be stepped back or
// forward while the engine is down (Part 8, section 13). Fiction time is the book's,
// never this.
//
// Arming wake-ups for deadlines (Part 11, section 7, *Timers*) joins this port with
// the waits that need it.

export interface Clock {
  /** Operational time: whole milliseconds since 1970-01-01T00:00:00Z. */
  now(): number;
}
