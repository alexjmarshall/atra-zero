// What a real engine's driver shows the shared hook of the state it holds (P7-I11; M1.F1.5, S6): its occasions, waits
// and notices, read as the engine reads them, beside the same views built afresh from the store.
import type { StoredCommit } from '../../src/core/ports/store.ts';
import type { Run } from '../../src/core/ports/supervisor.ts';
import { Notices } from '../../src/core/notices.ts';
import { Occasions, REFUSALS } from '../../src/core/occasions.ts';
import { Waits } from '../../src/core/waits.ts';
import type { HeldState } from '../oracles/m1-run-invariants.ts';

interface Views { readonly occasions: Occasions; readonly notices: Notices; readonly waits?: Waits }

function view({ occasions, notices, waits }: Views, commits: readonly StoredCommit[], history = true): unknown {
  const runs = commits.flatMap(c => c.records.map(r => JSON.parse(r.text) as { kind: string; run: Run })).filter(r => r.kind === 'run started');
  return {
    occasions: [...new Set(runs.map(r => r.run.key))].map(key => {
      const running = occasions.running(key);
      return { key, state: occasions.state(key), runs: occasions.runs(key), grant: occasions.grant(key),
        refused: running === undefined || !history ? [] : Array.from({ length: REFUSALS }, (_, i) => occasions.admit(running, i + 1).as) };
    }),
    owed: occasions.owed(), deadlines: occasions.timers(), notices: notices.unacknowledged(), waits: waits?.timers() ?? [],
  };
}

/** The views of the life serving now: read when the hook asks, so one reopened since is the one read. */
export function heldBy(life: () => Views): HeldState {
  const rebuild = (commits: readonly StoredCommit[]): Views => ({ occasions: Occasions.from(commits), notices: Notices.from(commits), waits: Waits.from(commits) });
  return {
    live: (commits, includeRefusalHistory) => view(life(), commits, includeRefusalHistory),
    rebuilt: commits => view(rebuild(commits), commits),
    unmoved: commits => view(rebuild(commits), commits, false),
  };
}
