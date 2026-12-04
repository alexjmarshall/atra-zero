// The randomness port, filled by the operating system's cryptographic source (Part 4,
// section 7; Part 11, section 8, pin 8; S11).
import type { Randomness } from '../../core/ports/randomness.ts';

export const osRandomness: Randomness = Object.freeze({
  bytes: (n: number): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(n)),
});
