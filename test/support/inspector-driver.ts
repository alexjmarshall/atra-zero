// M0.9 wires its local log inspector here. This bridge is only for the oracle:
// production names and layout may differ. The hook lets a child stop immediately
// after a named persistence step; it must run synchronously, while the lock is held.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { TailReport } from '../../src/core/ports/store.ts';

export type InspectorStep =
  | 'locked'
  | 'header-checked'
  | 'tail-found'
  | 'pending-temp-written'
  | 'pending-temp-synced'
  | 'pending-renamed'
  | 'pending-dir-synced'
  | 'pending-dir-unsupported'
  | 'pending-cleared'
  | 'clear-dir-synced'
  | 'clear-dir-unsupported';

export type StepHook = (step: InspectorStep) => void;

const adapter = new URL('../../src/adapters/node/log-inspector.ts', import.meta.url);
const durability = new URL('../../src/adapters/node/durability.ts', import.meta.url);

// This oracle lands before M0.F1.6, so the current milestone still uses the
// legacy cut names. With the amendment's adapter present, require the distinct
// unsupported diagnostic on Windows.
export const directoryBarrierCut = process.platform === 'win32' && existsSync(fileURLToPath(durability))
  ? 'unsupported' : 'synced';

export function nodeInspectorAvailable(): boolean {
  return existsSync(fileURLToPath(adapter));
}

export async function inspectGeneration(directory: string, onStep?: StepHook): Promise<readonly TailReport[]> {
  const module: unknown = await import(adapter.href);
  const inspect = (module as { inspectGeneration?: (directory: string, onStep?: StepHook) => readonly TailReport[] | Promise<readonly TailReport[]> }).inspectGeneration;
  if (typeof inspect !== 'function') throw new Error('M0.9 must wire inspectGeneration in test/support/inspector-driver.ts');
  return inspect(directory, onStep);
}

export async function forgetRecorded(directory: string, identities: readonly string[], onStep?: StepHook): Promise<void> {
  const module: unknown = await import(adapter.href);
  const forget = (module as { forgetRecorded?: (directory: string, identities: readonly string[], onStep?: StepHook) => void | Promise<void> }).forgetRecorded;
  if (typeof forget !== 'function') throw new Error('M0.9 must wire forgetRecorded in test/support/inspector-driver.ts');
  await forget(directory, identities, onStep);
}
