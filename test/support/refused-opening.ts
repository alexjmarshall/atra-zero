import { deepStrictEqual } from 'node:assert/strict';
import type { Store } from '../../src/core/ports/store.ts';
import { InvariantFailure } from '../oracles/book-invariants.ts';
import type { OpeningRefusalEvent, OpeningRefusalObservation, OpeningStoreImage } from '../oracles/durability-invariants.ts';

async function image(store: Store): Promise<OpeningStoreImage> {
  const head = structuredClone(await store.head());
  const genesis = await store.genesis();
  const commits = head.commit === 0 ? [] : structuredClone(await store.commits(1, head.commit));
  try { deepStrictEqual(await store.head(), head); }
  catch { throw new InvariantFailure('P8-I2', 'store moved while observing a refused opening'); }
  return { head, genesis, commits };
}

/** Observe the backing bytes without validating an already damaged image. */
export async function observeRefusedOpening(store: Store) {
  const before = await image(store);
  const events: (OpeningRefusalEvent | Promise<OpeningRefusalEvent>)[] = [];
  return {
    mark(kind: Exclude<OpeningRefusalEvent['kind'], 'outside-notice'>): void {
      events.push({ kind });
    },
    notice(recipient: string, body: unknown): void {
      const detached = structuredClone(body);
      const pending = image(store).then((store): OpeningRefusalEvent =>
        ({ kind: 'outside-notice', recipient, body: detached, store }));
      void pending.catch(() => {}); // finish propagates failures from this synchronous send port.
      events.push(pending);
    },
    async finish(status: unknown): Promise<OpeningRefusalObservation> {
      return { before, events: await Promise.all(events), after: await image(store), status };
    },
  };
}
