// Stand-in engine for probe P5 (`supervisor-p5.test.ts`): starts one preparer
// under NodeSupervisor and waits to be killed so P5 can observe orphan behaviour.
import { fileURLToPath } from 'node:url';
import { NodeSupervisor } from '../../src/adapters/node/supervisor.ts';
import type { Run } from '../../src/core/ports/supervisor.ts';

const [endpoint, watchFlag, runJson] = process.argv.slice(2);
const preparer = fileURLToPath(new URL('./supervisor-p5-preparer.ts', import.meta.url));
const run = JSON.parse(runJson!) as Run;

const supervisor = new NodeSupervisor((target) => ({
  command: process.execPath,
  args: [preparer, endpoint!, JSON.stringify(target)],
  env: { ...process.env, WATCH_PARENT: watchFlag ?? '1', LATE: '1' },
  output: 'ignore',
}));
supervisor.onReport(() => {});
supervisor.start(run);
setInterval(() => {}, 1000);
