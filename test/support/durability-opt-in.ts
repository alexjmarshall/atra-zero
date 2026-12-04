// The test suite's explicit development and test opt-in (Part 11, section 19): on
// Windows the local adapter fails closed unless it is set. Loaded by `npm test`
// (`--import`) before any test file, in the runner's own process, so every test
// process and every child a test spawns inherits it. It changes nothing on POSIX.
import { WINDOWS_OPT_IN } from '../../src/adapters/node/durability.ts';

process.env[WINDOWS_OPT_IN] = '1';
