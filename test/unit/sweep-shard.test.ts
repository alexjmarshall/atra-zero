import { deepStrictEqual, notStrictEqual, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { sweepShard } from '../support/sweep-shard.ts';

const part = (given: string) => sweepShard({ SWEEP_SHARD: given });

test('M1.CIS2: a sweep\'s parts take every first fault once between them; unset, one run takes them all', () => {
  for (const size of [0, 1, 3, 4, 5, 168, 182]) {
    const firsts = Array.from({ length: size }, (_, i) => ({ ordinal: i }));
    for (const n of [1, 2, 4]) {
      const taken = Array.from({ length: n }, (_, k) => part(`${k + 1}/${n}`).of(firsts)).flat();
      deepStrictEqual(taken.sort((a, b) => a.ordinal - b.ordinal), firsts, `${size} in ${n}`);
    }
    for (const env of [{}, { npm_lifecycle_event: 'test' }]) deepStrictEqual(sweepShard(env).of(firsts), firsts);
  }
});

test('M1.CIS2: a part that names none is refused, never run as nothing or as everything', () => {
  for (const bad of ['', ' ', '0/4', '5/4', '1/0', '1', '/4', '1/', '1/4/4', '01/4', '-1/4', '1.5/4', 'a/b', '1/4 ', ' 1/4', '1/4\n']) throws(() => part(bad), RangeError, JSON.stringify(bad));
  // M1.CIS2-r0-F1: past the safe integers a number is rounded, so 2^53 + 1 of 2^53 reads as a part in range.
  for (const bad of ['1/9007199254740993', '9007199254740993/9007199254740992', `1/${'9'.repeat(310)}`, `${'9'.repeat(310)}/${'9'.repeat(310)}`]) throws(() => part(bad), RangeError, bad);
});

test('M1.CIS2-r0-F1: a part left set in the shell fails npm test, and so npm run check; a sweep run directly takes it', () => {
  const left = { SWEEP_SHARD: '1/4' };
  throws(() => sweepShard({ ...left, npm_lifecycle_event: 'test' }), /npm test runs every sweep whole/);
  deepStrictEqual(sweepShard(left).of([1, 2, 3, 4, 5]), [1, 5]);
});

test('M1.CIS2: a first fault\'s line changes with the fault and with any run made for it', () => {
  const { ran } = part('1/4');
  const line = ran({ ordinal: 1 }, ['a', 'b', 'c']);
  for (const other of [ran({ ordinal: 2 }, ['a', 'b', 'c']), ran({ ordinal: 1 }, ['a', 'b']), ran({ ordinal: 1 }, ['a', 'c', 'b']), ran({ ordinal: 1 }, ['a', 'bc', ''])]) notStrictEqual(other, line);
});
