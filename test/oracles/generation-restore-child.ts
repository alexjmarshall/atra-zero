// The parent kills this process at one durable restore boundary.
import { writeSync } from 'node:fs';
import { generationProbe, type CopyRef, type RestoreStep } from '../support/generation-driver.ts';

const [root, copyText, cut] = process.argv.slice(2);
if (!root || !copyText || !cut) throw new Error('generation restore child: root copy step');
const probe = await generationProbe(root);
const copy = JSON.parse(copyText) as CopyRef;
await probe.restore(copy, (step: RestoreStep) => {
  if (step !== cut) return;
  writeSync(1, `CUT ${step}\n`);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30_000);
  throw new Error(`parent did not kill at ${step}`);
});
throw new Error(`restore did not reach ${cut}`);
