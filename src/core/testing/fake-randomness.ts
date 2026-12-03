// Randomness that repeats from a seed, for tests and the conformance build only,
// never for play: SplitMix64, so two runs with one seed mint the same bytes.
// Not cryptographically secure, and not meant to be.
import type { Randomness } from '../ports/randomness.ts';

const MASK = (1n << 64n) - 1n;

export class SeededRandomness implements Randomness {
  #state: bigint;

  constructor(seed: bigint) {
    this.#state = seed & MASK;
  }

  bytes(n: number): Uint8Array {
    if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`not a byte count: ${n}`);
    const out = new Uint8Array(n);
    for (let at = 0; at < n; at += 8) {
      let z = (this.#state = (this.#state + 0x9e3779b97f4a7c15n) & MASK);
      z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK;
      z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK;
      z ^= z >> 31n;
      for (let i = 0; i < 8 && at + i < n; i++) out[at + i] = Number((z >> BigInt(56 - 8 * i)) & 0xffn);
    }
    return out;
  }
}
