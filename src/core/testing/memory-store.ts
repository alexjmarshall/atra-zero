// A store held in memory, for tests of the engine above the store port. It keeps
// the port's contract (numbering, order, atomicity, durable on resolve, as-of reads)
// but nothing survives the process, so it stands in for no adapter's durability.
import { checkNumbering, snapshotPlan, type CommitPlan, type Head, type Store, type StoredCommit, type TailReport } from '../ports/store.ts';

export class MemoryStore implements Store {
  readonly #genesis: string;
  readonly #commits: StoredCommit[] = [];
  #seq = 0;

  constructor(genesis: string) {
    this.#genesis = genesis;
  }

  async genesis(): Promise<string> {
    return this.#genesis;
  }

  async head(): Promise<Head> {
    return { commit: this.#commits.length, seq: this.#seq };
  }

  async commit(plan: CommitPlan): Promise<Head> {
    // Copied before the first await, so the whole plan is taken at the call. The head
    // is read only after the copy: the copy runs caller code (getters), which may
    // itself commit, and a head read before it would let a stale plan through.
    const frozen = snapshotPlan(plan);
    checkNumbering(frozen, { commit: this.#commits.length, seq: this.#seq });
    this.#commits.push(frozen);
    this.#seq += frozen.entries.length;
    return this.head();
  }

  async commits(from: number, to: number): Promise<StoredCommit[]> {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from - 1 || to > this.#commits.length) {
      throw new RangeError(`no commits ${from} to ${to}; the head is ${this.#commits.length}`);
    }
    return this.#commits.slice(from - 1, to);
  }

  async tails(): Promise<TailReport[]> {
    return [];
  }
}
