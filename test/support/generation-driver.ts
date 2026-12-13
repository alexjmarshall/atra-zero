// M0.10 wires its local generation/journal adapter here. This test bridge may
// translate production names and storage layout; the oracle uses only behavior.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { playGenesis } from './play-genesis.ts';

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

/** The secrets of the probe's campaigns, which are the tests' own: no source holds them. */
const genesis = playGenesis('p3');

export async function generationProbe(root: string): Promise<GenerationProbe> {
  const { createCampaign, openActive, restoreFromCopy, takeCheckedCopy } = await import('../../src/adapters/node/generations.ts');
  return {
    async seed(commits) {
      createCampaign(root, genesis);
      const opened = await openActive(root, genesis);
      try {
        for (let n = 1; n <= commits; n++) {
          await opened.store.commit({
            commit: n,
            row: { text: `{"commit":${n}}` },
            entries: [{ seq: n, text: `{"seq":${n}}` }],
            records: [{ text: `{"n":${n}}` }],
          });
        }
      } finally {
        opened.close();
      }
    },
    async takeCopy(at) {
      const { identity, file, at: taken } = await takeCheckedCopy(root, genesis, at);
      return { identity, file, at: taken };
    },
    async restore(copy, onStep) {
      await restoreFromCopy(root, genesis, copy, onStep);
    },
    async open() {
      const opened = await openActive(root, genesis);
      try {
        opened.reconcile(); // what the engine does once the store is checked whole, before its own record
        return {
          counter: opened.journalState.counter,
          generation: opened.generation,
          head: opened.head.commit,
          latestIntentGeneration: opened.journalState.latestIntent?.generation ?? null,
          latestWitnessGeneration: opened.journalState.latestWitness?.generation ?? 0,
        };
      } finally {
        opened.close();
      }
    },
  };
}
