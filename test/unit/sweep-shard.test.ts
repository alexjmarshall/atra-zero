import { deepStrictEqual, notStrictEqual, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { sweepShard } from '../support/sweep-shard.ts';

test('M1.CIS2: a sweep\'s parts take every first fault once between them; unset, one run takes them all', () => {
  for (const size of [0, 1, 3, 4, 5, 168, 182]) {
    const firsts = Array.from({ length: size }, (_, i) => ({ ordinal: i }));
    for (const n of [1, 2, 4]) {
      const taken = Array.from({ length: n }, (_, k) => sweepShard(`${k + 1}/${n}`).of(firsts)).flat();
      deepStrictEqual(taken.sort((a, b) => a.ordinal - b.ordinal), firsts, `${size} in ${n}`);
    }
    const set = process.env.SWEEP_SHARD;
    delete process.env.SWEEP_SHARD;
    try { deepStrictEqual(sweepShard().of(firsts), firsts); } finally { if (set !== undefined) process.env.SWEEP_SHARD = set; }
  }
});

test('M1.CIS2: a part that names none is refused, never run as nothing or as everything', () => {
  for (const bad of ['', ' ', '0/4', '5/4', '1/0', '1', '/4', '1/', '1/4/4', '01/4', '-1/4', '1.5/4', 'a/b', '1/4 ', ' 1/4', '1/4\n']) throws(() => sweepShard(bad), RangeError, JSON.stringify(bad));
});

test('M1.CIS2: a first fault\'s line changes with the fault and with any run made for it', () => {
  const { ran } = sweepShard('1/4');
  const line = ran({ ordinal: 1 }, ['a', 'b', 'c']);
  for (const other of [ran({ ordinal: 2 }, ['a', 'b', 'c']), ran({ ordinal: 1 }, ['a', 'b']), ran({ ordinal: 1 }, ['a', 'c', 'b']), ran({ ordinal: 1 }, ['a', 'bc', ''])]) notStrictEqual(other, line);
});
