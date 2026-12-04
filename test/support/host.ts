// Runs a function as if on another host, for the local adapter's durability tests
// (Part 11, section 19): `process.platform` stands in for the platform, and the
// development and test opt-in is set or cleared. Both are restored afterwards.
import { WINDOWS_OPT_IN } from '../../src/adapters/node/durability.ts';

export async function asHost<T>(platform: NodeJS.Platform, optIn: boolean, fn: () => T | Promise<T>): Promise<T> {
  const saved = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const env = process.env[WINDOWS_OPT_IN];
  Object.defineProperty(process, 'platform', { ...saved, value: platform });
  if (optIn) process.env[WINDOWS_OPT_IN] = '1';
  else delete process.env[WINDOWS_OPT_IN];
  try {
    return await fn();
  } finally {
    Object.defineProperty(process, 'platform', saved);
    if (env === undefined) delete process.env[WINDOWS_OPT_IN];
    else process.env[WINDOWS_OPT_IN] = env;
  }
}
