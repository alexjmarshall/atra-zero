// A reference draw, written from Part 4, section 7, apart from the engine and with
// node:crypto rather than the engine's library, run through the T8 vectors. It
// checks the vectors as much as the reference: two implementations agreeing with the
// recorded numbers.
import { strictEqual, throws } from 'node:assert';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { checkDrawVectors, vectors, type DrawUnderTest } from './draw-vectors.ts';

// RFC 8785 of an array of strings and safe integers is JSON.stringify's output; the
// reference refuses anything else rather than canonicalising it.
const canonicalKey = (key: readonly (string | number)[]): Buffer => {
  for (const k of key) {
    if (typeof k === 'number' ? !Number.isSafeInteger(k) : !k.isWellFormed()) throw new TypeError('key outside the reference');
  }
  return Buffer.from(JSON.stringify(key), 'utf8');
};

function* stream(secret: Uint8Array, key: readonly (string | number)[]): Generator<bigint> {
  for (let i = 0; ; i++) {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(i);
    const block = createHmac('sha256', secret)
      .update(Buffer.concat([Buffer.from('atra-zero:draw'), Buffer.of(0), canonicalKey(key), Buffer.of(0), counter]))
      .digest();
    for (let j = 0; j < 4; j++) yield block.readBigUInt64BE(8 * j);
  }
}

const hundredths = (text: string): number => {
  const m = /^(0|[1-9][0-9]*)(?:\.([0-9]{1,2}))?$/.exec(text);
  if (m === null) throw new RangeError(`not a weight to two places: ${text}`);
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
};

export const reference: DrawUnderTest = {
  below(secret, key, m) {
    const M = BigInt(m);
    const limit = ((1n << 64n) / M) * M;
    for (const v of stream(secret, key)) if (v < limit) return Number(v % M);
    throw new Error('unreachable');
  },
  pick(secret, key, weights) {
    const w = weights.map(hundredths);
    const r = this.below(secret, key, w.reduce((a, b) => a + b, 0));
    let run = 0;
    for (const [option, x] of w.entries()) {
      run += x;
      if (r < run) return { option, r };
    }
    throw new Error('unreachable');
  },
  salt(secret, key) {
    return createHmac('sha256', secret)
      .update(Buffer.concat([Buffer.from('atra-zero:salt'), Buffer.of(0), canonicalKey(key)]))
      .digest()
      .subarray(0, 16)
      .toString('hex');
  },
};

test('the T8 vectors are pinned to the specification', () => {
  strictEqual(/^[0-9a-f]{40}$/.test(vectors.source.commit), true);
  strictEqual(vectors.cases.length, 11);
});

test('a reference draw, apart from the engine, gives every T8 vector', () => {
  checkDrawVectors(reference);
});

test('the check has teeth: a draw that sorts its weights, salts the wrong key or reads the key as text fails it', () => {
  const sorted: DrawUnderTest = { ...reference, pick: (s, k, w) => reference.pick(s, k, [...w].sort()) };
  const wrongSalt: DrawUnderTest = { ...reference, salt: (s, k) => reference.salt(s, [...k, 'x']) };
  const keyAsText: DrawUnderTest = { ...reference, below: (s, k, m) => reference.below(s, [k.join(',')], m) };
  for (const bad of [sorted, wrongSalt, keyAsText]) throws(() => checkDrawVectors(bad));
});
