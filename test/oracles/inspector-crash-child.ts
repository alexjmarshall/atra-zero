// The parent kills this process while an inspector persistence step is stopped.
// A timeout makes a missing parent kill fail instead of hanging the test suite.
import { writeSync } from 'node:fs';
import { forgetRecorded, inspectGeneration, type InspectorStep, type StepHook } from '../support/inspector-driver.ts';
import { openNodeStore } from '../support/node-store-driver.ts';

const [mode, directory, cut, ids] = process.argv.slice(2);
if (!directory || !cut || (mode !== 'inspect' && mode !== 'clear' && mode !== 'opening')) throw new Error('inspector child: inspect|clear|opening directory step [identities]');

function stopAt(step: string): void {
  if (step !== cut) return;
  writeSync(1, `CUT ${step}\n`);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30_000);
  throw new Error(`parent did not kill at ${step}`);
}

const onStep: StepHook = (step: InspectorStep) => {
  stopAt(step);
};

if (mode === 'inspect') await inspectGeneration(directory, onStep);
else if (mode === 'clear') await forgetRecorded(directory, JSON.parse(ids ?? '[]') as string[], onStep);
else {
  const store = await openNodeStore(`${directory}/store.sqlite`, '{"campaign":"inspector-oracle"}');
  try {
    stopAt('before-opening-commit');
    const identities = JSON.parse(ids ?? '[]') as string[];
    await store.commit({
      commit: 2,
      row: { text: '{"commit":2}' },
      entries: [],
      records: [{ text: JSON.stringify({ openingTails: identities }) }],
    });
    stopAt('after-opening-commit');
  } finally { await store.close(); }
}
throw new Error(`inspector did not reach ${cut}`);
