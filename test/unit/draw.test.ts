import { deepStrictEqual, notStrictEqual, strictEqual, throws } from 'node:assert';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import {
  ACCOUNT_KEY,
  DrawError,
  conformanceSecrets,
  drawAccount,
  drawStream,
  hundredths,
  keyText,
  numberBelow,
  numberingSecret,
  salt,
  weightedPick,
  type DrawKey,
} from '../../src/core/draw.ts';

const { seed, confessionalKey } = conformanceSecrets();

test('T8 (Part 4, section 18): the numbers, picks and salts under the test seed', () => {
  strictEqual(numberBelow(seed, ['z1', 'roll', 'test'], 100), 47);
  strictEqual(numberBelow(seed, ['z1', 'due', 2060], 100), 12);
  const due: DrawKey = ['z1', 'due', 2060];
  deepStrictEqual([weightedPick(seed, due, ['0', '0', '1']).option, weightedPick(seed, due, ['0', '0', '1']).r], [2, 12]);
  deepStrictEqual([weightedPick(seed, due, [3, 0, 1]).option, weightedPick(seed, due, [3, 0, 1]).r], [2, 312]);
  deepStrictEqual([weightedPick(seed, due, [1, 0, 1]).option, weightedPick(seed, due, [1, 0, 1]).r], [2, 112]);
  const watch = weightedPick(seed, ['z1', 'row', 'the watch in the street', 'lienhart', '1495-10-17', 1270], [1, 2]);
  deepStrictEqual([watch.option, watch.r], [1, 140]);
  strictEqual(salt(seed, ['z1', 'night', '1495-09-16']), 'cf11885344e9db44f393ce4594febcc2');
});

test('T8: the account and a disputed draw under the test confessional key', () => {
  const account = drawAccount(confessionalKey);
  strictEqual(account.account, 'reformers');
  strictEqual(account.pick.r, 190);
  strictEqual(account.salt, '39b4d726c71b2774c24fb8777b9b9a56');
  strictEqual(salt(confessionalKey, ACCOUNT_KEY), '39b4d726c71b2774c24fb8777b9b9a56');
  const rest: DrawKey = ['z1', 'night', '1495-09-16', 'rest', 'lienhart'];
  const disputed = weightedPick(numberingSecret({ seed, confessionalKey }, true), rest, [3, 1]);
  deepStrictEqual([disputed.option, disputed.r], [0, 86]);
  const ordinary = weightedPick(numberingSecret({ seed, confessionalKey }, false), rest, [3, 1]);
  deepStrictEqual([ordinary.option, ordinary.r], [0, 145]);
});

test('the conformance secrets are the bytes 0 to 31 and 32 to 63', () => {
  deepStrictEqual([...seed], Array.from({ length: 32 }, (_, i) => i));
  deepStrictEqual([...confessionalKey], Array.from({ length: 32 }, (_, i) => 32 + i));
  notStrictEqual(conformanceSecrets().seed, seed, 'a fresh copy each time, so nobody can change the published secrets');
});

test('the stream is HMAC-SHA256 of the label, the canonical key and a big-endian counter', () => {
  const key: DrawKey = ['z1', 'test', 'ä', 7];
  const block = (i: number): Buffer => {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(i);
    return createHmac('sha256', seed)
      .update(Buffer.concat([Buffer.from('atra-zero:draw'), Buffer.of(0), Buffer.from('["z1","test","ä",7]', 'utf8'), Buffer.of(0), counter]))
      .digest();
  };
  const want = [block(0), block(1)].flatMap((b) => [0, 8, 16, 24].map((o) => b.readBigUInt64BE(o)));
  const got: bigint[] = [];
  for (const v of drawStream(seed, key)) {
    got.push(v);
    if (got.length === 8) break;
  }
  deepStrictEqual(got, want);
});

test('a number below m is in range, and below 1 is always 0', () => {
  for (let n = 0; n < 200; n++) {
    const v = numberBelow(seed, ['z1', 'test', n], 7);
    strictEqual(Number.isInteger(v) && v >= 0 && v < 7, true);
    strictEqual(numberBelow(seed, ['z1', 'test', n], 1), 0);
  }
  const big = numberBelow(seed, ['z1', 'test', 'big'], Number.MAX_SAFE_INTEGER);
  strictEqual(Number.isSafeInteger(big) && big < Number.MAX_SAFE_INTEGER, true);
});

test('a bound that is not a positive safe integer is refused', () => {
  for (const m of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
    throws(() => numberBelow(seed, ['z1', 'test'], m), DrawError);
  }
});

test('weights in hundredths are read from the decimal text, never from a float times 100', () => {
  deepStrictEqual(['0', '1', '0.5', '0.05', '1.50', '12.34', '100'].map(hundredths), [0, 100, 50, 5, 150, 1234, 10000]);
  // Each of these is wrong when multiplied as a float and truncated: 0.29 * 100 is 28.999…
  deepStrictEqual([0.29, 0.57, 1.15, 4.35, 9.95].map(hundredths), [29, 57, 115, 435, 995]);
  strictEqual(hundredths(-0), 0);
  for (let i = 0; i <= 10000; i++) {
    const text = `${Math.floor(i / 100)}.${String(i % 100).padStart(2, '0')}`;
    strictEqual(hundredths(text), i);
    strictEqual(hundredths(Number(text)), i);
  }
});

test('a weight past two places, negative, written with an exponent or a leading zero is refused, never rounded', () => {
  for (const w of ['0.333', '1.005', '-1', '1e2', '01', '.5', '1.', '', ' 1', '1 ', '+1', 'one', '0x10']) {
    throws(() => hundredths(w), DrawError, w);
  }
  for (const w of [0.1 + 0.2, 0.001, -1, 1e21, Number.NaN, Number.POSITIVE_INFINITY]) {
    throws(() => hundredths(w), DrawError, String(w));
  }
  throws(() => hundredths(null as unknown as number), DrawError);
});

test('a pick keeps the printed order and takes the first option whose running total exceeds r', () => {
  const key: DrawKey = ['z1', 'test', 'order'];
  const forward = weightedPick(seed, key, [1, 2, 3]);
  const reversed = weightedPick(seed, key, [3, 2, 1]);
  strictEqual(forward.r, reversed.r, 'the same total, so the same r');
  strictEqual(forward.total, 600);
  deepStrictEqual(forward.hundredths, [100, 200, 300]);
  const at = (w: number[], r: number): number => {
    let run = 0;
    return w.findIndex((x) => (run += x) > r);
  };
  strictEqual(forward.option, at([100, 200, 300], forward.r));
  strictEqual(reversed.option, at([300, 200, 100], reversed.r));
  for (let n = 0; n < 100; n++) {
    strictEqual(weightedPick(seed, ['z1', 'test', n], [0, 1, 0]).option, 1, 'a 0 is never drawn');
  }
});

test('a pick with no options, or with every weight 0, is refused', () => {
  throws(() => weightedPick(seed, ['z1', 'test'], []), DrawError);
  throws(() => weightedPick(seed, ['z1', 'test'], [0, '0', 0.0]), DrawError);
  throws(() => weightedPick(seed, ['z1', 'test'], [1, 0.333]), DrawError);
  throws(() => weightedPick(seed, ['z1', 'test'], [Number.MAX_SAFE_INTEGER / 100, Number.MAX_SAFE_INTEGER / 100]), DrawError);
});

test('a key is the format, a tag and typed fields, canonical, never prose', () => {
  strictEqual(keyText(['z1', 'row', 'the watch', 1270]), '["z1","row","the watch",1270]');
  strictEqual(keyText(['z1', 'x', { b: 1, a: [2, 'é'] }]), '["z1","x",{"a":[2,"é"],"b":1}]');
  notStrictEqual(numberBelow(seed, ['z1', 'test', 1, 2], 2 ** 40), numberBelow(seed, ['z1', 'test', 2, 1], 2 ** 40));
  notStrictEqual(numberBelow(seed, ['z1', 'test', 1], 2 ** 40), numberBelow(seed, ['z1', 'test', '1'], 2 ** 40));
  const bad: unknown[] = [
    'z1,test',
    [],
    ['z2', 'test'],
    ['z1'],
    ['z1', ''],
    ['z1', 7],
    ['z1', 'test', Number.NaN],
    ['z1', 'test', '\ud800'],
    ['z1', 'test', undefined],
  ];
  for (const key of bad) {
    throws(() => keyText(key as DrawKey), JSON.stringify(key) ?? String(key));
    throws(() => numberBelow(seed, key as DrawKey, 2), JSON.stringify(key) ?? String(key));
    throws(() => salt(seed, key as DrawKey), JSON.stringify(key) ?? String(key));
  }
});

test('a secret is 32 bytes', () => {
  for (const secret of [new Uint8Array(31), new Uint8Array(33), new Uint8Array(0)]) {
    throws(() => numberBelow(secret, ['z1', 'test'], 2), DrawError);
    throws(() => salt(secret, ['z1', 'test']), DrawError);
  }
  throws(() => numberBelow([...seed] as unknown as Uint8Array, ['z1', 'test'], 2), DrawError);
});

test('a salt is 16 bytes in hex, derived from its own secret and key', () => {
  const s = salt(seed, ['z1', 'night', '1495-09-17']);
  strictEqual(/^[0-9a-f]{32}$/.test(s), true);
  notStrictEqual(s, salt(confessionalKey, ['z1', 'night', '1495-09-17']));
  notStrictEqual(s, salt(seed, ['z1', 'night', '1495-09-16']));
  const direct = createHmac('sha256', seed).update(Buffer.concat([Buffer.from('atra-zero:salt'), Buffer.of(0), Buffer.from('["z1","night","1495-09-17"]')])).digest();
  strictEqual(s, direct.subarray(0, 16).toString('hex'));
});

test('a draw is a function of its secret and key alone', () => {
  const key: DrawKey = ['z1', 'test', 'again'];
  strictEqual(numberBelow(seed, key, 1000), numberBelow(Uint8Array.from(seed), [...key] as unknown as DrawKey, 1000));
});
