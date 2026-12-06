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
// - Evidence counts only in its own stream and generation: an event or a catch-up on
//   another stream, or of an earlier generation, clears nothing.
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
  readonly #applied = new Set<string>();
  readonly #caughtUp = new Map<string, number>();
  /** The catch-up in progress on each stream, by key: its id and generation. */
  readonly #open = new Map<Stream, { readonly catchUp: string; readonly generation: number }>();
  /** Catch-ups abandoned: none of their pages counts again. */
  readonly #dead = new Set<string>();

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
    this.#applied.add(key(stream, generation, batch));
  }

  /** A page of a catch-up applied and committed. The last completes it. */
  page(page: Page): void {
    checkPositive(page.generation, 'generation');
    if (!Number.isSafeInteger(page.watermark) || page.watermark < 0) throw new RangeError(`watermark ${page.watermark}`);
    if (this.#dead.has(page.catchUp)) return;
    const open = this.#open.get(page.stream);
    if (open !== undefined && (open.catchUp !== page.catchUp || open.generation !== page.generation)) {
      this.#dead.add(open.catchUp);
    }
    this.#open.set(page.stream, { catchUp: page.catchUp, generation: page.generation });
    if (!page.last) return;
    this.#open.delete(page.stream);
    this.#dead.add(page.catchUp);
    const k = key(page.stream, page.generation);
    this.#caughtUp.set(k, Math.max(page.watermark, this.#caughtUp.get(k) ?? 0));
  }

  /** A page of a catch-up lost, or its connection dropped: it never completes. */
  lost(catchUp: string): void {
    this.#dead.add(catchUp);
    for (const [stream, open] of this.#open) if (open.catchUp === catchUp) this.#open.delete(stream);
  }

  /** The device killed, or a restore installed: every catch-up in progress is abandoned. */
  interrupted(): void {
    for (const open of this.#open.values()) this.#dead.add(open.catchUp);
    this.#open.clear();
  }
}

function key(stream: Stream, generation: number, batch?: number): string {
  return batch === undefined ? `${stream} ${generation}` : `${stream} ${generation} ${batch}`;
}

function checkPositive(n: number, what: string): void {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError(`${what} ${n}`);
}
