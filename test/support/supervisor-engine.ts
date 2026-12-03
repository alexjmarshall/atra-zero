// A stand-in engine for the supervisor's tests: it starts one preparer under the
// local supervisor, prints the preparer's process id, and waits to be killed.
import { fileURLToPath } from 'node:url';
import { NodeSupervisor } from '../../src/adapters/node/supervisor.ts';

const stub = fileURLToPath(new URL('./preparer-stub.ts', import.meta.url));
const watch = process.argv[2] ?? 'watch';
const supervisor = new NodeSupervisor(() => ({ command: process.execPath, args: [stub, watch], output: 'ignore' }));
supervisor.onReport(() => {});
const run = { key: '{"occasion":"engine-test"}', n: 1, generation: 1, life: 1 };
supervisor.start(run);
process.stdout.write(`${supervisor.pid(run)}\n`);
setInterval(() => {}, 1000);
