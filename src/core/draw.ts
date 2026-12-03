// The draw: Part 4, section 7 (*Keys*, *The number*, the confessional key) and
// section 8's hundredths; Part 11, section 7 (BigInt throughout, weights read from
// the decimal text). Every number comes from a secret and a key, and nothing else:
// no platform randomness, no clock, no floating point.
import { canonicalBytes, canonicalJson, type Json } from './canonical.ts';
import { concatBytes, hmacSha256, toHex, utf8 } from './hash.ts';

/** The key format every key begins with (Part 4, section 7, *Keys*). */
export const KEY_FORMAT = 'z1';

/**
 * A key: the format `"z1"`, the occasion's tag, then the typed fields that
 * identify the occasion, in the order the owning part lists them.
 */
export type DrawKey = readonly [typeof KEY_FORMAT, string, ...Json[]];

/** A secret is 256 bits (Part 4, section 7, *Two secrets*). */
export const SECRET_BYTES = 32;

/** A campaign's two secrets, held in its genesis record and never delivered. */
export interface Secrets {
  readonly seed: Uint8Array;
  readonly confessionalKey: Uint8Array;
}

/** Thrown for a key, secret, bound or weight the draw can't take. */
export class DrawError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'DrawError';
  }
}

const DRAW_LABEL = utf8('atra-zero:draw');
const SALT_LABEL = utf8('atra-zero:salt');
const ZERO = Uint8Array.of(0);
const TWO_64 = 1n << 64n;

function checkSecret(secret: Uint8Array): void {
  if (!(secret instanceof Uint8Array) || secret.length !== SECRET_BYTES) {
    throw new DrawError(`a secret is ${SECRET_BYTES} bytes`);
  }
}

/**
 * A key's canonical form (RFC 8785), as text: what the book keeps as an
 * adjudication's `draw.key` (Part 1, section 12). Refuses a key that isn't an
 * array beginning with the format and a non-empty tag, or that holds anything
 * that isn't JSON.
 */
export function keyText(key: DrawKey): string {
  if (!Array.isArray(key)) throw new DrawError('a key is an array');
  if (key[0] !== KEY_FORMAT) throw new DrawError(`a key begins with the format "${KEY_FORMAT}"`);
  if (typeof key[1] !== 'string' || key[1] === '') throw new DrawError("a key's second element is the occasion's tag");
  return canonicalJson(key);
}

function keyBytes(key: DrawKey): Uint8Array {
  keyText(key);
  return canonicalBytes(key);
}

/**
 * The stream: block i is HMAC-SHA256 under the secret of `atra-zero:draw`, a zero
 * byte, the canonical key in UTF-8, a zero byte, and i as four bytes big-endian;
 * each block gives four 64-bit unsigned integers, big-endian.
 */
export function* drawStream(secret: Uint8Array, key: DrawKey): Generator<bigint, never, void> {
  checkSecret(secret);
  const prefix = concatBytes(DRAW_LABEL, ZERO, keyBytes(key), ZERO);
  for (let i = 0; i <= 0xffffffff; i++) {
    const counter = new Uint8Array(4);
    new DataView(counter.buffer).setUint32(0, i, false);
    const block = hmacSha256(secret, concatBytes(prefix, counter));
    const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
    for (let j = 0; j < 4; j++) yield view.getBigUint64(8 * j, false);
  }
  // 2³⁴ integers, each refused with probability under one half: never reached.
  throw new DrawError('the stream ran out');
}

/**
 * A number below m: the first of the stream's integers, from block 0, that falls
 * below the largest multiple of m not above 2⁶⁴, taken modulo m. So every value
 * below m is equally likely. A die is this with its own m (a d100 is m = 100).
 */
export function numberBelow(secret: Uint8Array, key: DrawKey, m: number): number {
  if (!Number.isSafeInteger(m) || m < 1) throw new DrawError(`a bound is a positive safe integer, not ${m}`);
  const bound = BigInt(m);
  const limit = (TWO_64 / bound) * bound;
  for (const v of drawStream(secret, key)) if (v < limit) return Number(v % bound);
  throw new DrawError('unreachable');
}

const WEIGHT_TEXT = /^(0|[1-9][0-9]*)(?:\.([0-9]{1,2}))?$/;

/**
 * A weight in hundredths, read from its decimal text and never by multiplying a
 * float by 100 (Part 11, section 7). A number is read through its shortest
 * round-trip text, the form RFC 8785 writes. A third decimal place, a negative,
 * an exponent or a leading zero is refused, never rounded.
 */
export function hundredths(weight: number | string): number {
  let text: string;
  if (typeof weight === 'number') {
    if (!Number.isFinite(weight)) throw new DrawError(`a weight is finite, not ${weight}`);
    text = Object.is(weight, -0) ? '0' : String(weight);
  } else if (typeof weight === 'string') text = weight;
  else throw new DrawError('a weight is a number or its decimal text');
  const m = WEIGHT_TEXT.exec(text);
  if (m === null) throw new DrawError(`a weight is to at most two decimal places, not ${text}`);
  const whole = Number(m[1]);
  const result = whole * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(result)) throw new DrawError(`a weight too large: ${text}`);
  return result;
}

/** What a weighted pick gives: the option drawn (its place in printed order) and r. */
export interface Pick {
  /** The option drawn, as its index in the table's printed order. */
  readonly option: number;
  /** The number drawn, below the total: what the inputs keep as `number`. */
  readonly r: number;
  /** The weights in hundredths, in printed order, and their total. */
  readonly hundredths: readonly number[];
  readonly total: number;
}

/**
 * A weighted pick: each weight in hundredths, in the table's printed order (never
 * sorted), totalling T; r is a number below T; the option drawn is the first whose
 * running total exceeds r. Refuses an empty table, or one whose weights total 0
 * (section 8's guard is the caller's, before the draw).
 */
export function weightedPick(secret: Uint8Array, key: DrawKey, weights: readonly (number | string)[]): Pick {
  if (!Array.isArray(weights) || weights.length === 0) throw new DrawError('a pick needs at least one option');
  const w = weights.map(hundredths);
  let total = 0;
  for (const x of w) {
    total += x;
    if (!Number.isSafeInteger(total)) throw new DrawError('weights total too large');
  }
  if (total === 0) throw new DrawError('every weight is 0');
  const r = numberBelow(secret, key, total);
  let run = 0;
  for (let option = 0; option < w.length; option++) {
    run += w[option] ?? 0;
    if (r < run) return { option, r, hundredths: w, total };
  }
  throw new DrawError('unreachable');
}

/**
 * A blind entry's salt: the first 16 bytes of HMAC-SHA256 under the secret of
 * `atra-zero:salt`, a zero byte and the entry's key, in hex. Under the seed,
 * except the `account` entry's, under the confessional key.
 */
export function salt(secret: Uint8Array, key: DrawKey): string {
  checkSecret(secret);
  return toHex(hmacSha256(secret, concatBytes(SALT_LABEL, ZERO, keyBytes(key))).subarray(0, 16));
}

/**
 * The secret that numbers a draw: the confessional key for a disputed draw (one
 * whose tables differ between the two accounts), the seed for every other.
 * Classing a draw as disputed is the caller's, by building both tables.
 */
export function numberingSecret(secrets: Secrets, disputed: boolean): Uint8Array {
  return disputed ? secrets.confessionalKey : secrets.seed;
}

/** The confessional account's key (Part 4, section 7, *The confessional dispute*). */
export const ACCOUNT_KEY: DrawKey = [KEY_FORMAT, 'account'];

/** The two accounts, in the printed order of the account's draw. */
export const ACCOUNTS = ['old-church', 'reformers'] as const;
export type Account = (typeof ACCOUNTS)[number];

/**
 * The account, drawn once at registration from the confessional key: weights
 * *the old Church 1 · the reformers 1*. Returns the account, the pick, and the
 * blind `account` entry's salt, also under the confessional key.
 */
export function drawAccount(confessionalKey: Uint8Array): { account: Account; pick: Pick; salt: string } {
  const pick = weightedPick(confessionalKey, ACCOUNT_KEY, ['1', '1']);
  const account = ACCOUNTS[pick.option];
  if (account === undefined) throw new DrawError('unreachable');
  return { account, pick, salt: salt(confessionalKey, ACCOUNT_KEY) };
}

/**
 * The published test secrets of a conformance campaign (Part 4, section 7): the
 * seed is the bytes 0 to 31, the confessional key the bytes 32 to 63.
 */
export function conformanceSecrets(): Secrets {
  return {
    seed: Uint8Array.from({ length: SECRET_BYTES }, (_, i) => i),
    confessionalKey: Uint8Array.from({ length: SECRET_BYTES }, (_, i) => i + SECRET_BYTES),
  };
}
