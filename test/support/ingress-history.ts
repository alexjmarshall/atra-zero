// Test-only physical observation after the actual backing commit and before
// the writer receives its report. No expectation is consulted here.
import type { CommitPlan, Head } from '../../src/core/ports/store.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { readStatePrefix, type PhysicalStatePrefix } from '../oracles/m1-invariant-gate.ts';

export class IngressStore extends MemoryStore {
  readonly physical: PhysicalStatePrefix[] = [];
  prefix(): Promise<PhysicalStatePrefix> { return readStatePrefix(this); }
  override async commit(plan: CommitPlan): Promise<Head> {
    const head = await super.commit(plan);
    this.physical.push(await this.prefix());
    return head;
  }
}
