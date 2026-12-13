// Opening a book, phases 2 and 3 (Part 8, section 9, steps 5 to 7): what phase 1 found owed (owed.ts,
// `owing`) is finished in section 9's order, and then the writer takes everything by section 8's rule.
//
// - **Phase 2, step 5: the open `next` first.** The writer is held for it from the start (section 8):
//   only what it depends on, and administrative records, are taken meanwhile. Its dependencies are read
//   from the store by its stages (`NextStages`); due waits among them settle *waiting* and owed runs among
//   them start as the loop's items, which the hold lets through. Its stages then finish it, waiting where
//   it would have waited, and say each time what it now waits for (`hold`).
// - **Phase 2, step 6: the rest begun**, one at a time, in the order of their admissions (`owing` sorts
//   them), each held for what it depends on in the same way.
// - **Phase 3, step 7.** Phase 2 ends only once the loop has finished what it was serving, and only if
//   that succeeded. A release's correction owed is then written first, with the writer held exclusively
//   (`WriterLoop.exclusive`: nothing, not even an administrative record, is taken meanwhile); then the hold
//   is lifted and the loop takes every other item it was given
//   (due timers, owed occasions, held requests and submissions, catch-ups, notices to resend) by
//   section 8's rule. The items are given to the loop here, once the hold is set (`items`), so none of
//   them is taken early: a loop given items before its hold takes them at once.
//
// Faults. The opening's failure is the first one: the loop's own (`stopReason`: a serve's rejection, or a
// stage's write or the correction that failed, which stop it as soon as the failure is known) once it has
// stopped, else what the stage threw, with `LoopStopped` read through to
// its cause. The failed life's loop is halted, so it takes nothing more. A known failed write (`EngineFault`,
// or `WriterClosed` from a writer left to be reopened) sends the opening back to phase 1 (`openBook`),
// which reads only the store, so whatever the failed life wrote durably is found done and nothing is
// written twice (P8-L5). A write whose outcome can't be known (`WriterKilled`, A72), or `WriterClosed`
// from a writer that was killed or whose state isn't given, stops the engine instead, with no new
// opening in this process; the next process opens from phase 1 in the same way (M1.18b-r0-F1).
// Everything else (a damaged store, a missing release, a refused arm) is the caller's.
//
// What stays M3's: a `next`'s real stages, a fight's step and the opening's turn (`BegunStages`), and the
// triggers that make occasions owed. The tests bind these to made-up staged operations.
import type { WriterLoop } from './loop.ts';
import { LoopStopped } from './loop.ts';
import { holdFor, type Dependency, type Item } from './order.ts';
import type { Begun, Owing } from './owed.ts';
import { EngineFault, WriterClosed, type WriterState } from './writer.ts';

/**
 * Runs one of a stage's own writes with the writer alone (`WriterLoop.exclusive`): once the serve in flight
 * is done, and with nothing taken while it runs. If it rejects, the loop is stopped with that rejection
 * before the writer is let go, and the rejection goes on to the stage (M1.18b-r1-F1). A loop already
 * stopped rejects with its own reason, and the write is not made.
 */
export type Guard = <R>(write: () => Promise<R>) => Promise<R>;

/** The open `next`'s stages, as its release has them (M3). */
export interface NextStages {
  /** What it waits for, read from the store (section 8's table). */
  dependencies(token: string): readonly Dependency[];
  /**
   * Writes the rest of its batches and its end, with its receipt, each write through `guard`. Each time
   * what it waits for changes (a dependency ended, or one bringing another), it says so through `hold`.
   */
  finish(token: string, hold: (dependencies: readonly Dependency[]) => void, guard: Guard): Promise<void>;
}

/** A fight's step or the opening's turn, as its release has them (M3). */
export interface BegunStages {
  dependencies(begun: Begun): readonly Dependency[];
  finish(begun: Begun, hold: (dependencies: readonly Dependency[]) => void, guard: Guard): Promise<void>;
}

export interface RecoveryOptions<T extends Item> {
  /**
   * What is owed, read from the store as phase 1 left it (`owing` over `checkStore` after `openPhase1`):
   * phase 1's own opening names the release whose correction may now be owed, and raises its notices.
   * Read from phase 1's reading before its commit, a release installed by this opening would owe its
   * correction only from the next opening on.
   */
  readonly owing: Owing;
  /** The writer's loop, given nothing yet: an item given before the hold is set may be taken at once. */
  readonly loop: WriterLoop<T>;
  /**
   * Everything the store makes due or owed, and what has arrived: given to the loop under the hold, so
   * only the open work's dependencies and administrative records are taken before phase 3.
   */
  readonly items?: readonly T[];
  /** Required when `owing.next` is set. */
  readonly next?: NextStages;
  /** Required when `owing.begun` is not empty. */
  readonly begun?: BegunStages;
  /** Writes the release's correction (section 35). Required when `owing.correction` is set. */
  readonly correct?: (correction: NonNullable<Owing['correction']>) => Promise<void>;
  /** Called as each phase begins, for the caller's own record. */
  readonly onPhase?: (phase: 2 | 3) => void;
  /** The writer, read only for its state: `WriterClosed` restarts only from one left to be reopened. */
  readonly writer?: { readonly state: WriterState };
}

/** What the opening reached: phase 3 begun, or a failed write that sends it back to phase 1. */
export type Recovered = { readonly phase: 3 } | { readonly restart: unknown };

/** A failure read through `LoopStopped` to what stopped the loop. */
export function causeOf(error: unknown): unknown {
  let e = error;
  while (e instanceof LoopStopped && e.cause !== undefined) e = e.cause;
  return e;
}

/**
 * Whether a failure in the opening sends it back to phase 1: a known failed write only. A kill (A72) never
 * does, nor `WriterClosed` unless the writer is known to be waiting to be reopened.
 */
export function restarts(error: unknown, writer?: WriterState): boolean {
  const e = causeOf(error);
  if (e instanceof EngineFault) return true;
  if (e instanceof WriterClosed) return writer === 'reopen';
  return false;
}

/** Phases 2 and 3: finishes what was begun, in section 9's order, then lets the loop take everything. */
export async function recover<T extends Item>(options: RecoveryOptions<T>): Promise<Recovered> {
  const { owing, loop } = options;
  const hold = (dependencies: readonly Dependency[]): void => loop.setHold(holdFor(dependencies));
  const guard: Guard = (write) => loop.exclusive(write);
  // Held from the first: nothing but administrative records until phase 2 says otherwise.
  hold([]);
  if (options.items !== undefined && options.items.length > 0) loop.add(...options.items);
  options.onPhase?.(2);
  try {
    if (owing.next !== undefined) {
      const stages = required(options.next, 'the open next');
      hold(stages.dependencies(owing.next.token));
      await stages.finish(owing.next.token, hold, guard);
      hold([]);
      await idle(loop);
    }
    for (const b of owing.begun) {
      const stages = required(options.begun, `the begun ${b.kind} ${b.token}`);
      hold(stages.dependencies(b));
      await stages.finish(b, hold, guard);
      hold([]);
      await idle(loop);
    }
    // The end of phase 2: the serve in flight finished, and none failed (`exclusive` rejects with the
    // loop's reason if one did); then the correction alone, and only then everything else. A failed
    // correction stops the loop with its own rejection before the writer is let go (M1.18b-r1-F1).
    await loop.exclusive(async () => {
      options.onPhase?.(3);
      if (owing.correction !== undefined) await required(options.correct, 'the release correction')(owing.correction);
      loop.setHold(undefined);
    });
  } catch (error) {
    // The first failure: the loop's, once it has stopped. The failed life's loop takes nothing more.
    const failure = loop.stopped ? loop.stopReason : error;
    if (!loop.stopped) loop.halt(failure);
    if (restarts(failure, options.writer?.state)) return { restart: failure };
    throw causeOf(failure);
  }
  return { phase: 3 };
}

/** Waits for the loop to finish what it was serving, and rejects with its reason if it has stopped. */
async function idle<T extends Item>(loop: WriterLoop<T>): Promise<void> {
  await loop.whenIdle();
  if (loop.stopped) throw loop.stopReason;
}

function required<S>(stages: S | undefined, what: string): S {
  if (stages === undefined) throw new RangeError(`${what} is owed, and this build has no stages to finish it`);
  return stages;
}

/**
 * An opening from phase 1 to phase 3. `open` runs phase 1 on a fresh writer and loop and says what is
 * owed; a failed write in phase 2 opens again from phase 1, at most `limit` openings in all.
 */
export async function openBook<T extends Item>(open: () => Promise<RecoveryOptions<T>>, limit = 3): Promise<{ readonly openings: number }> {
  let last: unknown;
  for (let openings = 1; openings <= limit; openings++) {
    const recovered = await recover(await open());
    if ('phase' in recovered) return { openings };
    last = recovered.restart;
  }
  throw new EngineFault(`the book was opened ${limit} times and each opening failed in phase 2`, { cause: last });
}
