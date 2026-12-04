import { strictEqual, throws } from 'node:assert';
import { createHash, createHmac } from 'node:crypto';
import { test } from 'node:test';
import { canonicalDigest, concatBytes, hmacSha256, sha256, toHex, utf8 } from '../../src/core/hash.ts';

const bytesOfHex = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g) ?? [], (b) => Number.parseInt(b, 16));

test('SHA-256: FIPS 180-2 vectors', () => {
  strictEqual(toHex(sha256(utf8(''))), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  strictEqual(toHex(sha256(utf8('abc'))), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  strictEqual(
    toHex(sha256(utf8('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
  );
});

test('HMAC-SHA256: RFC 4231 test cases 1, 2 and 6', () => {
  strictEqual(
    toHex(hmacSha256(new Uint8Array(20).fill(0x0b), utf8('Hi There'))),
    'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7',
  );
  strictEqual(
    toHex(hmacSha256(utf8('Jefe'), utf8('what do ya want for nothing?'))),
    '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
  );
  strictEqual(
    toHex(hmacSha256(new Uint8Array(131).fill(0xaa), utf8('Test Using Larger Than Block-Size Key - Hash Key First'))),
    '60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54',
  );
});

test('the same bytes as Node, over lengths around the block size', () => {
  const key = bytesOfHex('000102030405060708090a0b0c0d0e0f');
  for (let n = 0; n <= 130; n++) {
    const data = Uint8Array.from({ length: n }, (_, i) => (i * 7 + n) & 0xff);
    strictEqual(toHex(sha256(data)), createHash('sha256').update(data).digest('hex'), `sha256, ${n} bytes`);
    strictEqual(toHex(hmacSha256(key, data)), createHmac('sha256', key).update(data).digest('hex'), `hmac, ${n} bytes`);
  }
});

test('a digest is SHA-256 of the canonical form, in lowercase hex', () => {
  strictEqual(canonicalDigest({ b: 1, a: [true] }), createHash('sha256').update('{"a":[true],"b":1}').digest('hex'));
  strictEqual(/^[0-9a-f]{64}$/.test(canonicalDigest(null)), true);
});

test('UTF-8 refuses a lone surrogate rather than replacing it', () => {
  strictEqual(toHex(utf8('€😀')), 'e282acf09f9880');
  throws(() => utf8('a\ud800'), TypeError);
});

test('bytes joined in order', () => {
  strictEqual(toHex(concatBytes(utf8('atra-zero:draw'), Uint8Array.of(0), Uint8Array.of(1, 2))), `${toHex(utf8('atra-zero:draw'))}000102`);
});
