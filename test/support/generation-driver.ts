// M0.10 wires its local generation/journal adapter here. This test bridge may
// translate production names and storage layout; the oracle uses only behavior.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type RestoreStep = 'after-intent' | 'mid-build' | 'before-rename' | 'after-rename' | 'after-witness';
export interface CopyRef { readonly identity: string; readonly file: string; readonly at: number }
export interface GenerationState {
  readonly counter: number;
  readonly generation: number;
  readonly head: number;
  readonly latestIntentGeneration: number | null;
  readonly latestWitnessGeneration: number;
}
export interface GenerationProbe {
  /** First generation, witnessed at creation, with `commits` synthetic commits. */
  seed(commits: number): Promise<void>;
  /** Checked copy of a durable prefix; repeats at the same position have one identity. */
  takeCopy(at: number): Promise<CopyRef>;
  /** Intent, staged build, directory rename, witness; hook is called after each step. */
  restore(copy: CopyRef, onStep?: (step: RestoreStep) => void): Promise<void>;
  /** Perform opening's generation/journal checks and complete any owed witness. */
  open(): Promise<GenerationState>;
}

const adapter = new URL('../../src/adapters/node/generations.ts', import.meta.url);
export function nodeGenerationsAvailable(): boolean { return existsSync(fileURLToPath(adapter)); }

export async function generationProbe(root: string): Promise<GenerationProbe> {
  const module: unknown = await import(adapter.href);
  const create = (module as { generationProbe?: (root: string) => GenerationProbe | Promise<GenerationProbe> }).generationProbe;
  if (typeof create !== 'function') throw new Error('M0.10 must wire generationProbe in test/support/generation-driver.ts');
  return create(root);
}
