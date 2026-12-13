// Waits: Part 8, section 5 (*Waits*), with the designer's ruling #27 (section 31).
//
// Each request that waits has its own wait, opened by the commit that makes it wait,
// its deadline stamped by the writer as that commit is handed to the store (writer.ts,
// `WaitOrder`). A wait is settled once, by whichever the writer commits first in
// section 8's order: its occasion's finding, which settles every wait open on that
// occasion in its own commit, *found*; or its timer, once due, *waiting*. A glance's
// or `ask`'s settlement carries its receipt in the same commit; a `next`'s doesn't
// (its last batch and receipt come later, as Part 2, section 6 says).
//
// Nothing here is kept but what the durable records say: `observe` reads each commit
// the store reports durable, and an opening builds the waits again from the store.
import { admissionsFirst } from './ledger.ts';
import type { Item, Timer } from './order.ts';
import type { StoredEntry, StoredRecord } from './ports/store.ts';
import type { SettleOrder } from './writer.ts';

/** A wait opened and not yet settled. */
export interface OpenWait {
  readonly token: string;
  readonly occasion: string;
  /** The waiting step its record names. */
  readonly step: number;
  /** Its deadline, operational milliseconds. */
  readonly deadline: number;
  /** Where its *wait opened* record stands: its timer's place among timers due together. */
  readonly position: { readonly commit: number; readonly n: number };
  /** Its request's operation: a `call` (a glance or `ask`) is answered with its settlement; a `next` is not. */
  readonly operation: string;
  readonly generation: number;
  /** The first entry of each batch its request wrote. */
  readonly batches: readonly number[];
}

/** A wait's timer, as the writer's order takes it. */
export interface WaitTimer extends Timer {
  readonly wait: string;
}

interface Request {
  readonly operation: string;
  readonly generation: number;
  readonly batches: number[];
}

/** What a commit reported durable holds, as the waits read it. */
export interface DurableCommit {
  readonly commit: number;
  readonly entries: readonly StoredEntry[];
  readonly records: readonly StoredRecord[];
}

export class Waits {
  readonly #open = new Map<string, OpenWait>();
  readonly #settled = new Set<string>();
  readonly #requests = new Map<string, Request>();
  /** Occasions whose finding is durable: a fresh `ask` gets it replayed, and opens no wait. */
  readonly #found = new Set<string>();

  /** The waits of a store, read from its durable commits in order (Part 8, section 9). */
  static from(commits: Iterable<DurableCommit>): Waits {
    const waits = new Waits();
    for (const c of commits) waits.observe(c);
    return waits;
  }

  /**
   * Reads a commit the store has reported durable: admissions, the batches requests wrote,
   * waits opened and settled, and findings (an occasion closed *committed*, B18).
   */
  observe(c: DurableCommit): void {
    const records = c.records.map(({ text }) => JSON.parse(text) as { kind: string; token?: string; operation?: string; generation?: number; occasion?: string; step?: number; deadline?: string; position: { commit: number; n: number } });
    for (const r of admissionsFirst(records)) {
      if (r.kind === 'admission') this.#requests.set(r.token!, { operation: r.operation!, generation: r.generation!, batches: [] });
      else if (r.kind === 'wait opened') {
        const req = this.#requests.get(r.token!);
        if (req === undefined) throw new RangeError(`a wait opened for ${r.token!}, never admitted`);
        if (this.#open.has(r.token!) || this.#settled.has(r.token!)) throw new RangeError(`${r.token!}'s wait opened twice`);
        this.#open.set(r.token!, {
          token: r.token!, occasion: r.occasion!, step: r.step!, deadline: Date.parse(r.deadline!),
          position: { commit: r.position.commit, n: r.position.n }, operation: req.operation, generation: req.generation, batches: req.batches,
        });
      } else if (r.kind === 'wait settled') {
        if (!this.#open.delete(r.token!)) throw new RangeError(`${r.token!}'s wait settled, and it wasn't open`);
        this.#settled.add(r.token!);
      } else if (r.kind === 'occasion closed' && (r as { outcome?: string }).outcome === 'committed') this.#found.add(r.occasion!);
    }
    const first = c.entries[0];
    if (first !== undefined) {
      const token = (JSON.parse(first.text) as { request?: string }).request;
      if (token !== undefined) this.#requests.get(token)?.batches.push(first.seq);
    }
  }

  /** The waits open now. */
  get open(): readonly OpenWait[] {
    return [...this.#open.values()];
  }

  /** Whether the occasion's finding is durable: a fresh `ask` then opens no wait, and gets it replayed. */
  hasFinding(occasion: string): boolean {
    return this.#found.has(occasion);
  }

  /** Whether the token's wait has been settled. */
  isSettled(token: string): boolean {
    return this.#settled.has(token);
  }

  /**
   * Whether a wait's timer, selected as due, is not yet due again at `now` and still live: its wait still open,
   * the clock stepped back since the timer was selected (section 8). A settled wait's timer is stale.
   */
  notYetDue(token: string, now: number): boolean {
    const w = this.#open.get(token);
    return w !== undefined && w.deadline > now;
  }

  /** The timers of the open waits, for the writer's order. */
  timers(): WaitTimer[] {
    return this.open.map((w) => ({ kind: 'timer', at: w.deadline, position: w.position, wait: w.token }));
  }

  /** What an occasion's finding settles in its own commit: every wait open on it, *found*. */
  onFinding(occasion: string): SettleOrder[] {
    return this.open.filter((w) => w.occasion === occasion).map((w) => this.#settle(w, 'found'));
  }

  /** What a wait's due timer settles, *waiting*; nothing if the wait is already settled (it is settled once). */
  onTimer(token: string): SettleOrder | undefined {
    const w = this.#open.get(token);
    return w === undefined ? undefined : this.#settle(w, 'waiting');
  }

  #settle(w: OpenWait, settled: 'found' | 'waiting'): SettleOrder {
    if (w.operation === 'next') return { token: w.token, settled };
    return { token: w.token, settled, receipt: { generation: w.generation, earlier: [...w.batches], ...(settled === 'waiting' ? { step: w.step } : {}) } };
  }
}

/** Whether an item of the writer's order is a wait's timer. */
export function isWaitTimer(item: Item): item is WaitTimer {
  return item.kind === 'timer' && item.wait !== undefined;
}
