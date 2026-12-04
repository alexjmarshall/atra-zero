// The campaign format (Part 11, G4): exact bytes, a byte-for-byte round trip, every
// refusal, and the two digests over it, recomputed here with node:crypto rather than
// the core's hashing.
import { deepStrictEqual, strictEqual, throws } from 'node:assert';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { anchorDigest, copyIdentity, copyIdentityDigest, FormatRefused, PrefixReader, PrefixWriter, readPrefix, writePrefix, type FormatCommit } from '../../src/core/format.ts';

const genesis = '{ "secret": "sésame", "campaign": "g4" }';
const commits: FormatCommit[] = [
  { commit: 1, entries: [{ seq: 1, text: '{"seq":1,"b":2,"a":1}' }, { seq: 2, text: '{"seq":2}' }], records: [{ text: '{"position":{"commit":1,"at":2,"n":0},"kind":"run"}' }] },
  { commit: 2, entries: [], records: [{ text: '{"kind":"notice","position":{"n":0,"at":2,"commit":2}}' }] },
  { commit: 3, entries: [{ seq: 3, text: '{"seq":3,"x":" "}' }], records: [] },
];
const expected =
  '{"genesis":{"campaign":"g4","secret":"sésame"}}\n' +
  '{"commit":1,"entries":[{"a":1,"b":2,"seq":1},{"seq":2}],"records":[{"kind":"run","position":{"at":2,"commit":1,"n":0}}]}\n' +
  '{"commit":2,"entries":[],"records":[{"kind":"notice","position":{"at":2,"commit":2,"n":0}}]}\n' +
  '{"commit":3,"entries":[{"seq":3,"x":" "}],"records":[]}\n';

const bytes = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf8'));
const text = (b: Uint8Array): string => Buffer.from(b).toString('utf8');

test('G4: the exact bytes, UTF-8, one line feed after every line, keys in RFC 8785 order', () => {
  const written = writePrefix(genesis, commits);
  strictEqual(text(written), expected);
  deepStrictEqual(Buffer.from(written).subarray(0, 3), Buffer.from('{"g'), 'no byte-order mark');
  strictEqual(text(writePrefix(genesis, [])), '{"genesis":{"campaign":"g4","secret":"sésame"}}\n', 'the prefix through commit 0 is line 0 alone');
});

test('G4: read back, a prefix gives the same commits, and written again the same bytes', () => {
  const read = readPrefix(bytes(expected));
  strictEqual(read.genesis, '{"campaign":"g4","secret":"sésame"}');
  deepStrictEqual(read.commits.map((c) => c.commit), [1, 2, 3]);
  deepStrictEqual(read.commits[0]!.entries, [{ seq: 1, text: '{"a":1,"b":2,"seq":1}' }, { seq: 2, text: '{"seq":2}' }]);
  deepStrictEqual(read.commits[1]!.records, [{ text: '{"kind":"notice","position":{"at":2,"commit":2,"n":0}}' }]);
  deepStrictEqual(read.commits[2]!.records, []);
  strictEqual(text(writePrefix(read.genesis, read.commits)), expected);
});

test('G4: a copy identity and an anchor digest, recomputed independently', () => {
  const prefix = bytes(expected);
  const independent = (header: string) => createHash('sha256').update(Buffer.concat([Buffer.from(header + '\n', 'utf8'), Buffer.from(prefix)])).digest('hex');
  strictEqual(copyIdentity(2, 3, prefix), independent('["atra-zero:copy",2,3]'));
  strictEqual(anchorDigest(2, 3, prefix), independent('["atra-zero:prefix",2,3]'));
  strictEqual(copyIdentity(1, 0, bytes('{"genesis":1}\n')), createHash('sha256').update('["atra-zero:copy",1,0]\n{"genesis":1}\n').digest('hex'));
  for (const [g, n] of [[0, 1], [1, -1], [1.5, 1], [1, 2 ** 53]] as const) {
    throws(() => copyIdentity(g, n, prefix), RangeError, `${g}, ${n}`);
    throws(() => anchorDigest(g, n, prefix), RangeError, `${g}, ${n}`);
  }
});

test('G4: reading refuses anything that would not write back to the same bytes', () => {
  const cases: Array<[string, Uint8Array, string]> = [
    ['a byte-order mark', bytes('﻿' + expected), 'genesis'],
    ['invalid UTF-8', new Uint8Array([...bytes('{"genesis":"'), 0xc3, 0x28, ...bytes('"}\n')]), 'genesis'],
    ['no line feed after the last line', bytes(expected.slice(0, -1)), 'genesis'],
    ['an empty file', new Uint8Array(0), 'genesis'],
    ['a blank line at the end', bytes(expected + '\n'), 'schema'],
    ['a carriage return', bytes(expected.replace('\n', '\r\n')), 'genesis'],
    ['line 0 not canonical (space)', bytes(expected.replace('{"genesis":', '{"genesis": ')), 'genesis'],
    ['line 0 with another key', bytes(expected.replace('{"genesis":{', '{"a":1,"genesis":{')), 'genesis'],
    ['line 0 not an object', bytes('["genesis"]\n'), 'genesis'],
    ['a commit line out of key order', bytes(expected.replace('{"commit":2,"entries":[],', '{"entries":[],"commit":2,')), 'schema'],
    ['a commit line with a fourth key', bytes(expected.replace('{"commit":3,', '{"commit":3,"row":1,').replace('"records":[]}\n', '"records":[]}\n')), 'schema'],
    ['a commit line without records', bytes(expected.replace(',"records":[]}', '}')), 'schema'],
    ['a commit numbered out of turn', bytes(expected.replace('{"commit":2,', '{"commit":4,')), 'gap'],
    ['a commit number as text', bytes(expected.replace('{"commit":2,', '{"commit":"2",')), 'gap'],
    ['an entry without seq', bytes(expected.replace('{"seq":2}', '{"q":2}')), 'schema'],
    ['an entry that is not an object', bytes(expected.replace('{"seq":2}', '2')), 'schema'],
    ['a gap in seq', bytes(expected.replace('{"seq":3,', '{"seq":4,')), 'gap'],
    ['seq restarting in a later commit', bytes(expected.replace('{"seq":3,', '{"seq":1,')), 'gap'],
    ['a duplicate key', bytes(expected.replace('{"seq":2}', '{"seq":2,"seq":2}')), 'schema'],
    ['an integer past 2^53 - 1', bytes(expected.replace('{"seq":2}', '{"big":9007199254740993,"seq":2}')), 'schema'],
    ['a non-canonical number', bytes(expected.replace('"at":2,"commit":1', '"at":2.0,"commit":1')), 'schema'],
  ];
  for (const [what, input, failed] of cases) {
    throws(() => readPrefix(input), (e: unknown) => e instanceof FormatRefused && e.failed === failed, what);
  }
});

test('G4: writing refuses commits out of turn and entries whose seq is not carried or continued', () => {
  throws(() => writePrefix(genesis, [commits[1]!]), RangeError);
  throws(() => writePrefix(genesis, [{ commit: 1, entries: [{ seq: 1, text: '{"a":1}' }], records: [] }]), RangeError, 'seq not in the text');
  throws(() => writePrefix(genesis, [{ commit: 1, entries: [{ seq: 1, text: '{"seq":2}' }], records: [] }]), RangeError, 'text and store disagree');
  throws(() => writePrefix(genesis, [{ commit: 1, entries: [{ seq: 2, text: '{"seq":2}' }], records: [] }]), RangeError, 'not from 1');
  throws(() => writePrefix('{"a":1,"a":2}', []), SyntaxError, 'a genesis the strict reader refuses');
});

test('the line-at-a-time writer and reader, and the identity taken in portions, match the whole prefix (M0.F1.4)', () => {
  const genesisText = '{"campaign":"portions","place":"Augsburg"}';
  const commits = [1, 2, 3].map((n) => ({
    commit: n,
    entries: n === 2 ? [] : [{ seq: n === 1 ? 1 : 2, text: `{"seq":${n === 1 ? 1 : 2},"t":"é${n}"}` }],
    records: [{ text: `{"n":${n}}` }],
  }));
  const whole = writePrefix(genesisText, commits);
  const writer = new PrefixWriter(genesisText);
  const lines = [writer.genesisLine, ...commits.map((c) => writer.line(c))];
  deepStrictEqual(new TextEncoder().encode(lines.join('\n') + '\n'), whole);
  const reader = new PrefixReader();
  const read = lines.map((l) => reader.line(l)).filter((c) => c !== null);
  deepStrictEqual(read, readPrefix(whole).commits);
  strictEqual(reader.genesis, readPrefix(whole).genesis);
  strictEqual(reader.commits, 3);
  for (const size of [1, 5, 64, whole.length]) {
    const digest = copyIdentityDigest(2, 3);
    for (let i = 0; i < whole.length; i += size) digest.update(whole.subarray(i, i + size));
    strictEqual(digest.hex(), copyIdentity(2, 3, whole), `portions of ${size}`);
  }
  throws(() => new PrefixReader().line('{"genesis":{} }'), FormatRefused);
});
