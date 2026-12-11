// M1.24G2 O4(a): the store shim's report is evidence, not a guess based on
// the last commit in the trace. Part 8 §§3, 13, 15 (P8-I1).
import { InvariantFailure } from './book-invariants.ts';
import type { Head } from '../../src/core/ports/store.ts';
import type { Observed } from '../support/harness.ts';

export interface ReportPair {
  readonly writeIndex: number;
  readonly reportIndex: number;
  readonly head: Head;
}

/** Works on a live prefix, including a present kill's unreported writes.
 * A dead life may have several physically present, unreported writes, but
 * cannot subsequently report any of them. In a live life a report belongs
 * to exactly one outstanding physical write, before another is reported.
 * Physical reconciliation separately checks the returned sequence number. */
export function checkReportOrder(events: readonly Observed[]): readonly ReportPair[] {
  const outstanding = new Map<number, { index: number; commit: number }[]>();
  const paired: ReportPair[] = [];
  let latestLife = 0;
  for (const [index, event] of events.entries()) {
    if (event.engine > latestLife) latestLife = event.engine;
    if (event.kind === 'commit') {
      const pending = outstanding.get(event.engine) ?? [];
      pending.push({ index, commit: event.commit.commit });
      outstanding.set(event.engine, pending);
      continue;
    }
    if (event.kind !== 'boundary') continue;
    if (event.boundary.class !== 'store' || event.boundary.moment !== 'reported') {
      if (event.reported !== undefined) {
        throw new InvariantFailure('P8-I1', 'store report identity at a non-report boundary');
      }
      continue;
    }
    const head = event.reported;
    if (head == null || !Number.isSafeInteger(head.commit) || head.commit < 1 ||
        !Number.isSafeInteger(head.seq) || head.seq < 0) {
      throw new InvariantFailure('P9-I1', 'missing or invalid actual store report identity');
    }
    const pending = outstanding.get(event.engine);
    if (event.engine !== latestLife || pending === undefined || pending.length === 0) {
      throw new InvariantFailure('P8-I1', 'report without an outstanding write in its life');
    }
    if (pending.length !== 1) {
      throw new InvariantFailure('P8-I1', 'multiple durable writes before a report in one life');
    }
    const write = pending[0]!;
    if (head.commit !== write.commit) {
      throw new InvariantFailure('P8-I1', 'report names a different durable commit');
    }
    paired.push({ writeIndex: write.index, reportIndex: index, head: structuredClone(head) });
    outstanding.delete(event.engine);
  }
  return paired;
}
