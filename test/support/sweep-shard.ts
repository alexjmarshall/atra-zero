// M1.CIS2: the two longest crash sweeps, each run whole or as one of n parts. A sweep is divided by its first faults,
// in the order its clean run meets them: every first fault is one part's, with all the second faults its own recovery
// gives. Each part makes the clean run and its checks itself.
import { createHash } from 'node:crypto';

export interface SweepShard {
  /** What this run takes of the sweep's first faults: each in exactly one part, all of them when the sweep runs whole. */
  of<T>(firsts: readonly T[]): T[];
  /**
   * What was run for one first fault, as a line to report: the fault, how many second faults, and the digest of every
   * run's recorded schedule in order. The parts' lines together are the whole sweep's.
   */
  ran(first: unknown, recorded: readonly string[]): string;
}

/** The part `SWEEP_SHARD` names, as `k/n`; the whole sweep if it isn't set. Anything else, an empty value too, throws. */
export function sweepShard(given: string | undefined = process.env.SWEEP_SHARD): SweepShard {
  const named = given === undefined ? ['', '1', '1'] : /^([1-9][0-9]*)\/([1-9][0-9]*)$/.exec(given);
  const k = Number(named?.[1]), n = Number(named?.[2]);
  if (!named || k > n) throw new RangeError(`SWEEP_SHARD is ${JSON.stringify(given)}, not a part k/n`);
  return {
    of: (firsts) => firsts.filter((_, i) => i % n === k - 1),
    ran: (first, recorded) => {
      const digest = createHash('sha256');
      for (const schedule of recorded) digest.update(schedule).update('\n');
      return `first fault | ${JSON.stringify(first)} | ${recorded.length - 1} second | ${digest.digest('hex')}`;
    },
  };
}
