// A supervisor the test or the harness drives (Part 8, section 13: faults come in
// through the platform's supervisor of the preparer). It starts nothing: it records
// which runs the engine started and stopped, and delivers the reports the harness
// decides, an exit confirmed or a connection lost, for any run, current or not.
import { checkRun, type Run, type Supervisor, type SupervisorReport } from '../ports/supervisor.ts';

export class FakeSupervisor implements Supervisor {
  readonly started: Run[] = [];
  readonly stopped: Run[] = [];
  #listener: ((report: SupervisorReport) => void) | null = null;

  start(run: Run): void {
    this.started.push(checkRun(run));
  }

  stop(run: Run): void {
    this.stopped.push(checkRun(run));
  }

  onReport(listener: (report: SupervisorReport) => void): void {
    this.#listener = listener;
  }

  /** Reports `run`'s process as exited, confirmed. */
  exit(run: Run): void {
    this.#report({ kind: 'exited', run: checkRun(run) });
  }

  /** Reports `run`'s connection lost, or the watch over it failed: no confirmation of anything. */
  lose(run: Run): void {
    this.#report({ kind: 'lost', run: checkRun(run) });
  }

  #report(report: SupervisorReport): void {
    if (this.#listener === null) throw new Error('no listener for the supervisor’s report');
    this.#listener(report);
  }
}
