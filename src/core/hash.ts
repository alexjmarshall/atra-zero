// SHA-256 and HMAC-SHA256, synchronous and platform-free (Part 11, sections 3 and
// 7): `@noble/hashes`, the same bytes in Node, workerd and the browser. Digests are
// written as 64 lowercase hex digits, the form Part 1's `prev` takes.
import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';
import { hmac } from '@noble/hashes/hmac.js';
import { bytesToHex, concatBytes as nobleConcat, utf8ToBytes } from '@noble/hashes/utils.js';
import { canonicalBytes } from './canonical.ts';

/** SHA-256 taken in portions: `update` each in order, then `digest` once. */
export function sha256Stream(): { update(bytes: Uint8Array): void; digest(): Uint8Array } {
  const hash = nobleSha256.create();
  return {
    update(bytes: Uint8Array): void {
      hash.update(bytes);
    },
    digest(): Uint8Array {
      return hash.digest();
    },
  };
}

/** SHA-256 of bytes. */
export function sha256(bytes: Uint8Array): Uint8Array {
  return nobleSha256(bytes);
}

/** HMAC-SHA256 of a message under a key. */
export function hmacSha256(key: Uint8Array, message: Uint8Array): Uint8Array {
  return hmac(nobleSha256, key, message);
}

/** Bytes as lowercase hex. */
export function toHex(bytes: Uint8Array): string {
  return bytesToHex(bytes);
}

/**
 * A string as UTF-8 bytes. Refuses a lone surrogate, which the platform's
 * encoder would replace silently with U+FFFD, so two different strings would
 * hash alike.
 */
export function utf8(text: string): Uint8Array {
  if (!text.isWellFormed()) throw new TypeError('lone surrogate in a string to encode');
  return utf8ToBytes(text);
}

/** Byte arrays joined, in order. */
export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  return nobleConcat(...parts);
}

/** SHA-256 of a JSON value's RFC 8785 form, in hex (the specification's README, *Canonical form*). */
export function canonicalDigest(value: unknown): string {
  return toHex(sha256(canonicalBytes(value)));
}
