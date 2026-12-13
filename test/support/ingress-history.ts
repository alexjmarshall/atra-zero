// Test-only physical observation after the actual backing commit and before
// the writer receives its report. No expectation is consulted here.
import { deepStrictEqual, rejects } from 'node:assert/strict';
import { checkRejectedIngress } from '../oracles/refusal-invariants.ts';
import { RequestUnserved, type RequestDesk } from '../../src/core/requests.ts';
import type { Sender } from '../../src/core/ports/transport.ts';
import type { CommitPlan, Head } from '../../src/core/ports/store.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { checkM1PhysicalPrefix, readStatePrefix, type PhysicalStatePrefix } from '../oracles/m1-invariant-gate.ts';

export class IngressStore extends MemoryStore {
  readonly physical: PhysicalStatePrefix[] = [];
  async prefix(): Promise<PhysicalStatePrefix> {
    const prefix = await readStatePrefix(this);
    checkM1PhysicalPrefix(prefix);
    return prefix;
  }
  override async commit(plan: CommitPlan): Promise<Head> {
    const head = await super.commit(plan);
    this.physical.push(await this.prefix());
    return head;
  }
}

// The desk receives authenticated identities from the transport. These
// controls prove role admission and token isolation, not authentication.
type DeskRequest = Parameters<RequestDesk['request']>[0];
const parties: readonly Sender[] = [
  { party: 'relay', campaign: 'p05', player: 'barbara' },
  { party: 'steward', campaign: 'p05' },
  { party: 'narrator', campaign: 'p05' },
  { party: 'preparer', campaign: 'p05' },
  { party: 'author', campaign: 'p05' },
];
export async function checkFreshIngressRoles(desk: RequestDesk, request: DeskRequest, snapshot: () => Promise<unknown>): Promise<void> {
  const before = await snapshot();
  for (const sender of parties.filter(s => s.party !== request.sender.party)) {
    await rejects(desk.request({ ...request, sender }), RequestUnserved);
    deepStrictEqual(await desk.status({ sender, token: request.token, generation: request.generation }), { kind: 'token', state: 'unknown' });
    checkRejectedIngress({ admitted: false, before, after: await snapshot() });
  }
  // Non-object or non-strict JSON is outside B20; it cannot take the token.
  for (const payload of ['null', '[]', 'false', '1', '"word"', '{"text":1,"text":2}', '{"text":']) {
    await rejects(desk.request({ ...request, payload }), RequestUnserved);
    deepStrictEqual(await desk.status(request), { kind: 'token', state: 'unknown' });
    checkRejectedIngress({ admitted: false, before, after: await snapshot() });
  }
}
export async function checkAnsweredIngressRoles(desk: RequestDesk, request: DeskRequest, snapshot: () => Promise<unknown>): Promise<void> {
  const before = await snapshot();
  for (const sender of parties.filter(s => s.party !== request.sender.party || (s.party === 'relay' && s.player !== request.sender.player))) {
    deepStrictEqual(await desk.request({ ...request, sender }), { kind: 'status', status: 'token-foreign' });
    deepStrictEqual(await desk.status({ sender, token: request.token, generation: request.generation }), { kind: 'token', state: 'unknown' });
    checkRejectedIngress({ admitted: false, before, after: await snapshot() });
  }
}
