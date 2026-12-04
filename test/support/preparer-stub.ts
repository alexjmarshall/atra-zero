// A stand-in preparer for the supervisor's tests: it watches the supervisor's pipe
// when its first argument is `watch`, and otherwise ignores it, living until killed.
import { watchSupervisor } from '../../src/adapters/node/supervisor.ts';

if (process.argv[2] === 'watch') watchSupervisor();
setInterval(() => {}, 1000);
