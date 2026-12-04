// The supervisor port: the platform's watch over the preparer's processes (Part 8,
// section 7, R9; S8; Part 11, section 8, pin 10, and C3).
//
// The preparer always runs as its own process, one per run, under a supervisor that
// knows it by its run: the occasion's key, the run's number, the generation and the
// engine's life (`crash:run`). Locally it is a child process (P5) that exits when its
// supervisor's pipe closes, so a preparer is never orphaned to keep submitting and
// spending after its engine dies.
//
// **A confirmed exit and a lost connection are different reports,** and only the
// first is a death: a lost connection, or a monitor that failed, confirms nothing,
// and the run's deadline decides (Part 8, section 7). A report for an earlier life or
// another run counts nothing (`confirmsExit`). A report is eligible when it arrives
// (Part 8, section 8); a failure counts only once the engine has committed it, so a
// report the engine held only in memory when it stopped counts nothing either.

/** One attempt of the preparer (`crash:run`). */
export interface Run {
  /** The occasion's key: the canonical JSON of Part 6, section 2's key, the same string on the wire and in the ledger. */
  readonly key: string;
  /** Its completed failures before it, plus one. */
  readonly n: number;
  readonly generation: number;
  /** The opening that began the engine life it runs in. */
  readonly life: number;
}

/**
 * What the supervisor saw of a run's process: `exited`, the platform confirms the
 * process has ended; `lost`, its connection was lost or the supervisor's own watch
 * failed, which says nothing about whether it lives. A launch that fails is `lost`,
 * never `exited`: nothing confirmed a process that ran.
 */
export interface SupervisorReport {
  readonly kind: 'exited' | 'lost';
  readonly run: Run;
}

export interface Supervisor {
  /** Starts the preparer's process for `run`, after the run's record is committed. Its fate comes back as reports. */
  start(run: Run): void;

  /** Closes the supervisor's pipe to `run`'s process, which then exits; a run not started, or already ended, is ignored. */
  stop(run: Run): void;

  /** Names the one listener reports go to, replacing any earlier one. */
  onReport(listener: (report: SupervisorReport) => void): void;
}

/**
 * Whether `report` confirms the death of `run` (pin 10): a confirmed exit naming the
 * same key, number, generation and life. A lost connection, or an exit of an earlier
 * life, another generation or another run, confirms nothing.
 */
export function confirmsExit(report: SupervisorReport, run: Run): boolean {
  return (
    report.kind === 'exited' &&
    report.run.key === run.key &&
    report.run.n === run.n &&
    report.run.generation === run.generation &&
    report.run.life === run.life
  );
}

/** Refuses a run that isn't one (`crash:run`): a key shorter than two characters, or a number, generation or life that isn't a whole number from 1. */
export function checkRun(run: Run): Run {
  if (typeof run.key !== 'string' || run.key.length < 2) throw new RangeError('a run needs its occasion key');
  for (const field of ['n', 'generation', 'life'] as const) {
    const value = run[field];
    if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`a run's ${field} must be a whole number from 1: ${value}`);
  }
  return run;
}
