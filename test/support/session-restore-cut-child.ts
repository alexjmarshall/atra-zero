// Kill the actual Node restore at a named hook, while the staged/installed
// bytes and journal are observed from disk. A process kill is not power loss.
import { writeSync } from 'node:fs';
import { openActive, type RestoreCopy } from '../../src/adapters/node/generations.ts';
import { rawRestoreImage } from './restore-history.ts';
const [root,genesis,copyText,cut]=process.argv.slice(2);
if(!root||!genesis||!copyText||!cut)throw Error('session restore child arguments');
const copy=JSON.parse(copyText) as RestoreCopy;
function line(value:string):void {
  const bytes=Buffer.from(value+'\n');
  let offset=0;
  while(offset<bytes.length)offset+=writeSync(1,bytes,offset,bytes.length-offset);
}
const o=await openActive(root,genesis);
try {
  await o.restore(copy,step=>{
    line(JSON.stringify({label:step,image:rawRestoreImage(root)}));
    if(step!==cut)return;
    line('CUT '+step);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,30_000);
    throw Error('parent did not kill at '+step);
  });
  throw Error('restore did not reach '+cut);
} finally {o.close();}
