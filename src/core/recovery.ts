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
// - **Phase 3, step 7.** A release's correction owed is written first, while the hold still admits only
//   administrative records; then the hold is lifted and the loop takes every other item it was given
//   (due timers, owed occasions, held requests and submissions, catch-ups, notices to resend) by
//   section 8's rule. The items are given to the loop here, once the hold is set (`items`), so none of
//   them is taken early: a loop given items before its hold takes them at once.
//
// Faults. A failed write in phase 2, or of the correction, leaves the writer to be opened again
// (`EngineFault`, `WriterClosed`; writer.ts) or stops the loop (`LoopStopped`): the opening goes back to
// phase 1 (`openBook`), which reads only the store, so whatever the failed life wrote durably is found
// done and nothing is written twice (P8-L5). A write whose outcome can't be known (`WriterKilled`, A72)
// stops the engine instead; the next process opens from phase 1 in the same way. Everything else
// (a damaged store, a missing release) is the caller's.
//
// What stays M3's: a `next`'s real stages, a fight's step and the opening's turn (`BegunStages`), and the
// triggers that make occasions owed. The tests bind these to made-up staged operations.
import type { WriterLoop } from './loop.ts';
import { LoopStopped } from './loop.ts';
import { holdFor, type Dependency, type Item } from './order.ts';
import type { Begun, Owing } from './owed.ts';
import { EngineFault, WriterClosed } from './writer.ts';

/** The open `next`'s stages, as its release has them (M3). */
export interface NextStages {
  /** What it waits for, read from the store (section 8's table). */
  dependencies(token: string): readonly Dependency[];
  /**
   * Writes the rest of its batches and its end, with its receipt. Each time what it waits for changes
   * (a dependency ended, or one bringing another), it says so through `hold`.
   */
  finish(token: string, hold: (dependencies: readonly Dependency[]) => void): Promise<void>;
}

/** A fight's step or the opening's turn, as its release has them (M3). */
export interface BegunStages {
  dependencies(begun: Begun): readonly Dependency[];
  finish(begun: Begun, hold: (dependencies: readonly Dependency[]) => void): Promise<void>;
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
}

/** What the opening reached: phase 3 begun, or a failed write that sends it back to phase 1. */
export type Recovered = { readonly phase: 3 } | { readonly restart: unknown };

/** Whether a failure in phase 2 sends the opening back to phase 1 (a failed write), rather than out. */
export function restarts(error: unknown): boolean {
  return error instanceof EngineFault || error instanceof WriterClosed || error instanceof LoopStopped;
}

/** Phases 2 and 3: finishes what was begun, in section 9's order, then lets the loop take everything. */
export async function recover<T extends Item>(options: RecoveryOptions<T>): Promise<Recovered> {
  const { owing, loop } = options;
  const hold = (dependencies: readonly Dependency[]): void => loop.setHold(holdFor(dependencies));
  // Held from the first: nothing but administrative records until phase 2 says otherwise.
  hold([]);
  if (options.items !== undefined && options.items.length > 0) loop.add(...options.items);
  options.onPhase?.(2);
  try {
    if (owing.next !== undefined) {
      const stages = required(options.next, 'the open next');
      hold(stages.dependencies(owing.next.token));
      await stages.finish(owing.next.token, hold);
      hold([]);
      await idle(loop);
    }
    for (const b of owing.begun) {
      const stages = required(options.begun, `the begun ${b.kind} ${b.token}`);
      hold(stages.dependencies(b));
      await stages.finish(b, hold);
      hold([]);
      await idle(loop);
    }
    options.onPhase?.(3);
    if (owing.correction !== undefined) await required(options.correct, 'the release correction')(owing.correction);
  } catch (error) {
    // The failed life's loop takes nothing more of the opening's work; the next opening reads the store.
    if (!loop.stopped) hold([]);
    if (restarts(error)) return { restart: error };
    throw error;
  }
  loop.setHold(undefined);
  return { phase: 3 };
}

/** Waits for the loop to finish what it was serving; a loop stopped by a failed serve is a failed write. */
async function idle<T extends Item>(loop: WriterLoop<T>): Promise<void> {
  await loop.whenIdle();
  if (loop.stopped) throw new LoopStopped('the loop stopped during the opening', { cause: loop.stopped });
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
