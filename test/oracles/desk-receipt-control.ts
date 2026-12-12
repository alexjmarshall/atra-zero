import { strictEqual, throws } from 'node:assert/strict';
import { commitRow } from '../../src/core/row.ts';
import { LedgerFailure } from './ledger-invariants.ts';
import { checkM1PhysicalPrefix, type PhysicalStatePrefix } from './m1-invariant-gate.ts';

// S2. The caller obtains an intact B1/B12/B13 through the actual desk.
// Recompute the physical row after removing exactly the last receipt.
// This is inconsistent writer/store evidence, not a claim that a conforming
// atomic store can tear a receipt out of a committed row.
export function checkMissingDeskReceipt(prefix:PhysicalStatePrefix):void{
  checkM1PhysicalPrefix(prefix);
  const last=prefix.commits.at(-1)!;
  const records=last.records.filter(r=>JSON.parse(r.text).kind!=='receipt');
  strictEqual(records.length,last.records.length-1);
  strictEqual(JSON.parse(last.records.at(-1)!.text).kind,'receipt');
  const damaged={...last,records,row:commitRow(last.commit,last.entries,records)};
  throws(()=>checkM1PhysicalPrefix({...prefix,commits:[...prefix.commits.slice(0,-1),damaged]}),
    (e:unknown)=>e instanceof LedgerFailure&&e.rule==='desk-receipt'&&e.commit===last.commit);
}
