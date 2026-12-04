// The local supervisor: the supervisor port (Part 11, section 8, pin 10; C3) over
// child processes (P5; C6).
//
// Each run is one child process, started as the caller's launcher says: the
// preparer's own protocol (how it learns its occasion and reaches the engine) is the
// preparer interface's (Part 6, M3), not the supervisor's. The supervisor owns one
// thing the child has, its standard input, which is **the supervisor's pipe**.
// `stop` closes it; a preparer watching it (`watchSupervisor`, below) exits, and so
// does one whose engine dies, since the system closes a dead process's pipes. A
// preparer that doesn't watch is orphaned when its engine dies and keeps going (P5's
// negative control).
//
// **Reports.** The platform's `exit` of the child is `exited`, naming the run's key,
// number, generation and life: the only report that confirms a death. A launch that
// fails is `lost`, never `exited`, even if the platform reports an exit after it:
// nothing confirmed a process that ran. A later failure of the watch itself (the
// platform's `error` on a running child) is `lost` too. A lost connection between
// the preparer and the engine is the transport's, not the supervisor's, and is never
// an exit (P5, case B). Reports that come before any listener is named are held and
// delivered, in order, when one is.
//
// **The run's identity is taken once, at `start`:** its key, number, generation and
// life are copied into a frozen value the supervisor owns, and that copy, never the
// caller's object, goes to the launcher, keys the live map and names every report.
// A caller that changes its object afterwards changes nothing the supervisor says
// (pin 10: an exit names the life the process ran in).
import { spawn, type ChildProcess } from 'node:child_process';
import { checkRun, type Run, type Supervisor, type SupervisorReport } from '../../core/ports/supervisor.ts';

/** How to start one run's process. */
export interface Launch {
  readonly command: string;
  readonly args?: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
  readonly cwd?: string;
  /** Where the child's standard output and error go: the engine's own (`inherit`, the default) or nowhere. */
  readonly output?: 'inherit' | 'ignore';
}

/** Says how to start `run`'s process; it may put the run's identity in the arguments or environment. */
export type Launcher = (run: Run) => Launch;

interface Live {
  readonly run: Run;
  readonly child: ChildProcess;
}

/** Copies a run's four identity fields, each read once, into a frozen value the supervisor owns. */
function snapshotRun(run: Run): Run {
  return Object.freeze({ key: run.key, n: run.n, generation: run.generation, life: run.life });
}

function identity(run: Run): string {
  return JSON.stringify([run.key, run.n, run.generation, run.life]);
}

export class NodeSupervisor implements Supervisor {
  readonly #launch: Launcher;
  readonly #live = new Map<string, Live>();
  #listener: ((report: SupervisorReport) => void) | null = null;
  readonly #held: SupervisorReport[] = [];

  constructor(launch: Launcher) {
    this.#launch = launch;
  }

  start(caller: Run): void {
    const run = checkRun(snapshotRun(caller));
    const id = identity(run);
    if (this.#live.has(id)) throw new Error(`run ${id} is already started`);
    const launch = this.#launch(run);
    const output = launch.output ?? 'inherit';
    const child = spawn(launch.command, launch.args ?? [], {
      stdio: ['pipe', output, output],
      ...(launch.env === undefined ? {} : { env: launch.env }),
      ...(launch.cwd === undefined ? {} : { cwd: launch.cwd }),
    });
    const live: Live = { run, child };
    this.#live.set(id, live);
    let ended = false;
    const end = (kind: SupervisorReport['kind']): void => {
      if (ended) return;
      ended = true;
      if (this.#live.get(id) === live) this.#live.delete(id);
      this.#report({ kind, run });
    };
    // The supervisor never writes to the pipe; a broken pipe says nothing of the child.
    child.stdin?.on('error', () => {});
    child.on('error', () => {
      // No pid: the launch failed, and no process ran. Otherwise the watch failed.
      if (child.pid === undefined) end('lost');
      else if (!ended) this.#report({ kind: 'lost', run });
    });
    child.on('exit', () => {
      if (child.pid === undefined) return;
      end('exited');
    });
  }

  stop(run: Run): void {
    checkRun(run);
    const live = this.#live.get(identity(run));
    if (live === undefined) return;
    live.child.stdin?.end();
    live.child.stdin?.destroy();
  }

  onReport(listener: (report: SupervisorReport) => void): void {
    this.#listener = listener;
    while (this.#held.length > 0 && this.#listener === listener) listener(this.#held.shift()!);
  }

  /** The process id of `run`'s process while the supervisor knows it running, for diagnostics and tests. */
  pid(run: Run): number | undefined {
    return this.#live.get(identity(run))?.child.pid;
  }

  /** Closes the pipe of every run still running, as `stop` does for each. */
  stopAll(): void {
    for (const live of [...this.#live.values()]) this.stop(live.run);
  }

  #report(report: SupervisorReport): void {
    if (this.#listener === null) this.#held.push(report);
    else this.#listener(report);
  }
}

/**
 * The preparer's side of the pipe: calls `onClosed` (by default, exits the process)
 * once the supervisor's pipe, its standard input, closes or fails. The watch doesn't
 * keep the process alive by itself.
 */
export function watchSupervisor(
  pipe: NodeJS.ReadableStream & { unref?: () => void } = process.stdin,
  onClosed: () => void = () => process.exit(0),
): void {
  let fired = false;
  const fire = (): void => {
    if (fired) return;
    fired = true;
    onClosed();
  };
  pipe.on('end', fire);
  pipe.on('close', fire);
  pipe.on('error', fire);
  pipe.on('data', () => {});
  pipe.resume();
  pipe.unref?.();
}
