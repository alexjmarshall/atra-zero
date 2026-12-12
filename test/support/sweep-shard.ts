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

/**
 * The part `SWEEP_SHARD` names, as `k/n`; the whole sweep if it isn't set. Anything else throws: an empty value, a
 * number too large to count by, and any part at all under `npm test` (so `npm run check`), which is always the whole
 * suite: there, a part can only be a setting left behind in the shell.
 */
export function sweepShard(env: Readonly<Record<string, string | undefined>> = process.env): SweepShard {
  const given = env.SWEEP_SHARD;
  if (given !== undefined && env.npm_lifecycle_event === 'test') throw new RangeError(`SWEEP_SHARD is ${JSON.stringify(given)}, and npm test runs every sweep whole: unset it`);
  const named = given === undefined ? ['', '1', '1'] : /^([1-9][0-9]*)\/([1-9][0-9]*)$/.exec(given);
  const k = Number(named?.[1]), n = Number(named?.[2]);
  if (!Number.isSafeInteger(k) || !Number.isSafeInteger(n) || k > n) throw new RangeError(`SWEEP_SHARD is ${JSON.stringify(given)}, not a part k/n`);
  return {
    of: (firsts) => firsts.filter((_, i) => i % n === k - 1),
    ran: (first, recorded) => {
      const digest = createHash('sha256');
      for (const schedule of recorded) digest.update(schedule).update('\n');
      return `first fault | ${JSON.stringify(first)} | ${recorded.length - 1} second | ${digest.digest('hex')}`;
    },
  };
}
