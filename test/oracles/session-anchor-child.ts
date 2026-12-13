// Parent kills this process after B12 is durable, before anchor journal hand-in.
import { writeSync } from 'node:fs';
import { openActive } from '../../src/adapters/node/generations.ts';
import { deferred, engine, genesis, turns } from '../support/session-anchor-driver.ts';
const root = process.argv[2];
if (!root) throw Error('session anchor child: root required');
const o = await openActive(root, genesis);
const reached = deferred(), hold = deferred();
const e = await engine(o, event => { writeSync(1, JSON.stringify(event)+'\n'); }, async () => {
  reached.release();
  await hold.promise;
});
void e.answer('first');
await reached.promise;
void e.answer('resend');
void e.answer('status');
await turns();
writeSync(1,'CUT anchor\n');
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,30_000);
throw Error('parent did not kill at anchor');
