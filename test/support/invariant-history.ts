// M1.24oh WIP: actual durable prefix observations, at each successful store write,
// physical acquisition (including restart/checkpoint resumption), and end.
// The store's bytes, not the commit plan or an engine verdict, are observed.
// A caller retaining these detached observations can also retain a replaced branch.
import type { Head, Store, StoredCommit } from '../../src/core/ports/store.ts';
import { InvariantFailure } from '../oracles/book-invariants.ts';

export type DurablePointKind = 'acquire' | 'resume' | 'durable' | 'end';
export interface DurablePointIdentity {
  readonly kind: DurablePointKind;
  readonly engine: number;
  readonly at: number;
  /** Count of observer events preceding this observation; not an engine clock. */
  readonly events: number;
}
export interface DurablePoint extends DurablePointIdentity {
  readonly head: Head;
  readonly genesis: string;
  readonly commits: readonly StoredCommit[];
}
export type DurableObserver = (point: DurablePoint) => void | Promise<void>;

export async function readDurablePoint(store: Store, identity: DurablePointIdentity, reported?: Head): Promise<DurablePoint> {
  const head = await store.head();
  const genesis = await store.genesis();
  const commits = head.commit === 0 ? [] : await store.commits(1, head.commit);
  const after = await store.head();
  if (head.commit !== after.commit || head.seq !== after.seq ||
      (reported !== undefined && (reported.commit !== head.commit || reported.seq !== head.seq)) ||
      commits.length !== head.commit || commits.some((c, i) => c.commit !== i + 1) ||
      commits.reduce((n, c) => n + c.entries.length, 0) !== head.seq) {
    throw new InvariantFailure('P7-I1', 'inconsistent durable prefix observation');
  }
  // No retained reference to mutable adapter/engine data. In particular, a later
  // restore cannot overwrite an earlier observation of the displaced generation.
  return structuredClone({ ...identity, head, genesis, commits });
}
