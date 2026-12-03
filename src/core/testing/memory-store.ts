// A store held in memory, for tests of the engine above the store port. It keeps
// the port's contract (numbering, order, atomicity, durable on resolve, as-of reads)
// but nothing survives the process, so it stands in for no adapter's durability.
import { PlanRefused, type CommitPlan, type Head, type Store, type StoredCommit, type TailReport } from '../ports/store.ts';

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
    const frozen = MemoryStore.#check(plan, this.#commits.length, this.#seq);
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

  /**
   * Checks a plan against the head and returns a frozen copy, so the caller can't
   * change it after. It runs before `commit`'s first await, so the whole plan is
   * taken at the call: nothing the caller does later is written late.
   */
  static #check(plan: CommitPlan, head: number, seq: number): StoredCommit {
    if (plan.commit !== head + 1) throw new PlanRefused(`commit ${plan.commit} is not the head ${head} plus one`);
    if (plan.entries.length === 0 && plan.records.length === 0) throw new PlanRefused(`commit ${plan.commit} has nothing to write`);
    if (typeof plan.row?.text !== 'string' || plan.row.text === '') throw new PlanRefused(`commit ${plan.commit} has no row`);
    const row = Object.freeze({ text: plan.row.text });
    const entries = plan.entries.map((e, i) => {
      if (e.seq !== seq + 1 + i) throw new PlanRefused(`entry ${e.seq} in commit ${plan.commit} should be ${seq + 1 + i}`);
      if (typeof e.text !== 'string' || e.text === '') throw new PlanRefused(`entry ${e.seq} has no text`);
      return Object.freeze({ seq: e.seq, text: e.text });
    });
    const records = plan.records.map((r, i) => {
      if (typeof r.text !== 'string' || r.text === '') throw new PlanRefused(`record ${i} of commit ${plan.commit} has no text`);
      return Object.freeze({ text: r.text });
    });
    return Object.freeze({ commit: plan.commit, row, entries: Object.freeze(entries), records: Object.freeze(records) });
  }
}
