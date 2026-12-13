// Rebuildable views and their cache: Part 1, section 13; Part 7, P7-I11;
// Part 8, section 9 (step 4) and section 10.
//
// The book is the only authority. A view may be cached for speed, but a cache is
// used only if its generation, last entry and rules release all match, and must
// rebuild from the book to the exact same canonical bytes. Where a cache and a
// rebuild disagree, the cache is wrong.
import { canonicalJson, type Json } from './canonical.ts';
import { readJson } from './strict-json.ts';

/** The three-part identity that binds a cached view to one book state (Part 8, section 9, step 4). */
export interface ViewStamp {
  /** Campaign generation number (strictly increasing positive integer; Part 8, section 10). */
  readonly generation: number;
  /** Sequence number of the last book entry included in the view (0 for an empty book). */
  readonly lastSeq: number;
  /** Rules release identifier under which the view was computed. */
  readonly release: string;
}

/** Result of resolving a view through a cache. */
export interface ViewResolution<T> {
  readonly value: T;
  readonly bytes: string;
  readonly hit: boolean;
}

/** Result of comparing a cached view against a fresh rebuild from the book. */
export interface ViewVerification<T> {
  readonly match: boolean;
  readonly cachedBytes?: string;
  readonly rebuiltBytes: string;
  readonly value: T;
}

/** Checks that a view stamp has a valid positive generation, non-negative sequence number and non-empty release. */
export function assertViewStamp(stamp: ViewStamp): void {
  if (!Number.isSafeInteger(stamp.generation) || stamp.generation < 1) {
    throw new RangeError(`view stamp generation must be a positive safe integer, got ${stamp.generation}`);
  }
  if (!Number.isSafeInteger(stamp.lastSeq) || stamp.lastSeq < 0) {
    throw new RangeError(`view stamp lastSeq must be a non-negative safe integer, got ${stamp.lastSeq}`);
  }
  if (typeof stamp.release !== 'string' || stamp.release.length === 0) {
    throw new RangeError('view stamp release must be a non-empty string');
  }
}

/** True only when generation, last entry and release all match (Part 8, section 9, step 4). */
export function sameViewStamp(a: ViewStamp, b: ViewStamp): boolean {
  return a.generation === b.generation && a.lastSeq === b.lastSeq && a.release === b.release;
}

/** Deterministic RFC 8785 canonical JSON text for any view, for byte-for-byte rebuild comparison. */
export function viewBytes(view: unknown): string {
  return canonicalJson(view);
}

/**
 * In-memory cache for a single rebuildable view.
 *
 * The cached value is stored as canonical JSON bytes and parsed back on every read,
 * so mutating a returned object can never poison the cache, and `viewBytes(get(stamp))`
 * is always byte-identical to `getBytes(stamp)`.
 */
export class ViewCache<T> {
  #entry: { readonly stamp: ViewStamp; readonly bytes: string } | undefined;

  /** The stamp of the currently cached value, if any. */
  stamp(): ViewStamp | undefined {
    return this.#entry?.stamp;
  }

  /** Returns the cached view only if generation, lastSeq and release all match; otherwise undefined. */
  get(stamp: ViewStamp): T | undefined {
    assertViewStamp(stamp);
    if (this.#entry === undefined || !sameViewStamp(this.#entry.stamp, stamp)) return undefined;
    return readJson(this.#entry.bytes) as T;
  }

  /** Returns the cached canonical JSON bytes only if generation, lastSeq and release all match. */
  getBytes(stamp: ViewStamp): string | undefined {
    assertViewStamp(stamp);
    if (this.#entry === undefined || !sameViewStamp(this.#entry.stamp, stamp)) return undefined;
    return this.#entry.bytes;
  }

  /** Stores a view under `stamp` as canonical JSON bytes and returns those bytes. */
  set(stamp: ViewStamp, value: T): string {
    assertViewStamp(stamp);
    const bytes = viewBytes(value);
    const frozenStamp: ViewStamp = Object.freeze({
      generation: stamp.generation,
      lastSeq: stamp.lastSeq,
      release: stamp.release,
    });
    this.#entry = Object.freeze({ stamp: frozenStamp, bytes });
    return bytes;
  }

  /**
   * Returns the cached view if all three stamp fields match; otherwise runs `rebuild`,
   * caches the rebuilt view under `stamp`, and returns it.
   */
  resolve(stamp: ViewStamp, rebuild: () => T): ViewResolution<T> {
    assertViewStamp(stamp);
    if (this.#entry !== undefined && sameViewStamp(this.#entry.stamp, stamp)) {
      return Object.freeze({
        value: readJson(this.#entry.bytes) as T,
        bytes: this.#entry.bytes,
        hit: true,
      });
    }
    const rebuilt = rebuild();
    const bytes = this.set(stamp, rebuilt);
    return Object.freeze({
      value: readJson(bytes) as T,
      bytes,
      hit: false,
    });
  }

  /**
   * Rebuilds the view from scratch and compares its canonical bytes against the cache
   * (if the cache holds an entry for `stamp`). Where they disagree, the cache is wrong
   * (Part 1, section 13): `match` is `false`, the cache is replaced with the rebuild,
   * and the rebuilt value and bytes are returned.
   */
  verify(stamp: ViewStamp, rebuild: () => T): ViewVerification<T> {
    assertViewStamp(stamp);
    const cachedBytes = this.getBytes(stamp);
    const rebuilt = rebuild();
    const rebuiltBytes = viewBytes(rebuilt);
    const match = cachedBytes !== undefined && cachedBytes === rebuiltBytes;
    if (!match) {
      this.set(stamp, rebuilt);
    }
    return Object.freeze({
      match,
      ...(cachedBytes !== undefined ? { cachedBytes } : {}),
      rebuiltBytes,
      value: readJson(rebuiltBytes) as T,
    });
  }

  /** Discards any cached view. */
  invalidate(): void {
    this.#entry = undefined;
  }
}
