// What a sender's device has durably applied to his projection, as the outbox's display
// reads it (Part 8, section 6, as ruled in #86; section 10's catch-ups and restores).
//
// A taken item whose acknowledgement names a batch is shown as pending until either is
// durable on his device: that batch's event applied, or an authenticated catch-up
// completed through a watermark at or past the batch's first entry, on the stream the
// batch's event would reach him on, in the generation he reads. This module keeps that
// evidence; delivering the events and pages is the stream's (M2), which calls it only
// once each is applied and committed.
//
// Its rules:
// - A catch-up proves something only once complete: every page of it committed, the last
//   with no continuation. A page lost, a kill, a restore, or another catch-up begun on the
//   same stream abandons it, and its later pages prove nothing.
// - One catch-up is one sequence: its first page fixes its stream, generation and
//   watermark (section 10, *Cursors and pages*). A later page of it naming another
//   abandons it, without completing anything.
// - Evidence counts only in its own stream, in the generation the device reads: an event
//   or a page of any other generation is not recorded, and a page of another generation
//   neither begins a catch-up nor supersedes the one in progress (an earlier generation's
//   cursor is refused, section 10). A restore discards the device's projection and moves
//   it to the restored generation, so nothing from before it counts there.
//
// It assumes what reaches it is already authenticated and committed: checking a page's
// credential and continuation is the transport's (M2), not this module's.
// - It records nothing about why a batch was absent: an event applied and a batch withheld
//   from him at its first release, then covered by a catch-up, clear an item alike.

/** The stream a batch's event reaches its sender on: the book, his asides, or the steward's. */
export type Stream = 'book' | 'asides' | 'steward';

/** What the device's projection durably holds, as the display reads it. */
export interface Projection {
  /** Whether the event of the batch whose first entry is `batch` is applied on `stream`, in `generation`. */
  applied(stream: Stream, generation: number, batch: number): boolean;
  /** The highest watermark of a catch-up completed on `stream` in `generation`, if any has. */
  caughtUp(stream: Stream, generation: number): number | undefined;
}

/** One page of a catch-up, applied and committed with its cursor. */
export interface Page {
  /** Which catch-up this page belongs to. */
  readonly catchUp: string;
  readonly stream: Stream;
  readonly generation: number;
  /** The catch-up's watermark: the last entry it covers. */
  readonly watermark: number;
  /** True if the page carries no continuation. */
  readonly last: boolean;
}

/** A device's projection evidence: what was applied, and which catch-ups completed. */
export class DeviceProjection implements Projection {
  /** The generation the device reads: the only one whose evidence it records. */
  #generation: number;
  readonly #applied = new Set<string>();
  readonly #caughtUp = new Map<string, number>();
  /** Each catch-up in progress, by id: the stream, generation and watermark its first page fixed. */
  readonly #open = new Map<string, { readonly stream: Stream; readonly generation: number; readonly watermark: number }>();
  /** Catch-ups abandoned: none of their pages counts again. */
  readonly #dead = new Set<string>();

  constructor(generation = 1) {
    checkPositive(generation, 'generation');
    this.#generation = generation;
  }

  /** The generation the device reads. */
  get generation(): number {
    return this.#generation;
  }

  applied(stream: Stream, generation: number, batch: number): boolean {
    return this.#applied.has(key(stream, generation, batch));
  }

  caughtUp(stream: Stream, generation: number): number | undefined {
    return this.#caughtUp.get(key(stream, generation));
  }

  /** A batch's event applied and committed to the projection. */
  event(stream: Stream, generation: number, batch: number): void {
    checkPositive(generation, 'generation');
    checkPositive(batch, 'batch');
    if (generation !== this.#generation) return; // another generation's: not his projection's
    this.#applied.add(key(stream, generation, batch));
  }

  /** A page of a catch-up applied and committed. The last completes it. */
  page(page: Page): void {
    checkPositive(page.generation, 'generation');
    if (!Number.isSafeInteger(page.watermark) || page.watermark < 0) throw new RangeError(`watermark ${page.watermark}`);
    if (this.#dead.has(page.catchUp)) return;
    // Another generation's page proves nothing and supersedes nothing (section 10): only
    // its own sequence, if it had one, is abandoned.
    if (page.generation !== this.#generation) {
      this.#abandon(page.catchUp);
      return;
    }
    const open = this.#open.get(page.catchUp);
    if (open === undefined) {
      // A catch-up begun on a stream abandons the one in progress there.
      for (const [id, other] of this.#open) if (other.stream === page.stream) this.#abandon(id);
      this.#open.set(page.catchUp, { stream: page.stream, generation: page.generation, watermark: page.watermark });
    } else if (open.stream !== page.stream || open.generation !== page.generation || open.watermark !== page.watermark) {
      // Not a page of the sequence its first page began: the catch-up proves nothing.
      this.#abandon(page.catchUp);
      return;
    }
    if (!page.last) return;
    this.#abandon(page.catchUp);
    const k = key(page.stream, page.generation);
    this.#caughtUp.set(k, Math.max(page.watermark, this.#caughtUp.get(k) ?? 0));
  }

  /** A page of a catch-up lost, or its connection dropped: it never completes. */
  lost(catchUp: string): void {
    this.#abandon(catchUp);
  }

  /** The device killed: every catch-up in progress is abandoned; what was committed stays. */
  interrupted(): void {
    for (const id of [...this.#open.keys()]) this.#abandon(id);
  }

  /**
   * A restore installed: the device discards its projection and reads `generation` from
   * here on (section 10). Every catch-up in progress is abandoned.
   */
  restored(generation: number): void {
    checkPositive(generation, 'generation');
    if (generation <= this.#generation) throw new RangeError(`a restore to generation ${generation} from ${this.#generation}`);
    this.interrupted();
    this.#applied.clear();
    this.#caughtUp.clear();
    this.#generation = generation;
  }

  #abandon(catchUp: string): void {
    this.#open.delete(catchUp);
    this.#dead.add(catchUp);
  }
}

function key(stream: Stream, generation: number, batch?: number): string {
  return batch === undefined ? `${stream} ${generation}` : `${stream} ${generation} ${batch}`;
}

function checkPositive(n: number, what: string): void {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError(`${what} ${n}`);
}
