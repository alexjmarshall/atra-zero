// The randomness port. Randomness is only for tokens and secrets, never for what the
// world does: draws come from the genesis record's secrets by HMAC (Part 4, section 7;
// Part 11, section 7, *Determinism and replay*). An adapter fills it from
// `crypto.getRandomValues`, never from `crypto.randomUUID()` (Part 11, section 8,
// pin 8; S11).

export interface Randomness {
  /** `n` bytes from a cryptographically secure source. */
  bytes(n: number): Uint8Array;
}
