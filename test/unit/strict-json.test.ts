import { deepStrictEqual, strictEqual, throws } from 'node:assert';
import { test } from 'node:test';
import { readJson, StrictJsonError } from '../../src/core/strict-json.ts';

const refuses = (text: string, reason: string, offset?: number) =>
  throws(
    () => readJson(text),
    (e: unknown) => e instanceof StrictJsonError && e.message.includes(reason) && (offset === undefined || e.offset === offset),
    `${JSON.stringify(text)} should be refused: ${reason}`,
  );

test('reads what JSON.parse reads, the same', () => {
  const texts = [
    'null',
    'true',
    ' false ',
    '0',
    '-0',
    '12',
    '-9007199254740991',
    '9007199254740991',
    '1.5',
    '-2.5e-3',
    '1E2',
    '1e+2',
    '0.1',
    '1.7976931348623157e308',
    '5e-324',
    '"plain"',
    '"esc \\" \\\\ \\/ \\b \\f \\n \\r \\t \\u00e9 \\u20AC \\ud83d\\ude00"',
    '"raw \u00e9 \u20ac \ud83d\ude00"',
    '[]',
    '{}',
    ' [1, [2, [3, {"a": [{}]}]], "x"] ',
    '{"b": 1, "a": {"c": null, "d": [true, false]}}',
    '\t\r\n{"k"\n:\r1}\n',
  ];
  for (const t of texts) deepStrictEqual(readJson(t), JSON.parse(t), t);
});

test('keeps key order as written and "__proto__" as an ordinary key', () => {
  deepStrictEqual(Object.keys(readJson('{"z":1,"a":2,"m":3}') as object), ['z', 'a', 'm']);
  const o = readJson('{"__proto__": {"x": 1}}') as Record<string, unknown>;
  strictEqual(Object.getPrototypeOf(o), Object.prototype);
  deepStrictEqual(Object.keys(o), ['__proto__']);
  strictEqual((o as { x?: unknown }).x, undefined);
});

test('refuses a duplicate key, compared after unescaping', () => {
  refuses('{"a":1,"a":2}', 'duplicate key "a"', 7);
  refuses('{"a":1,"\\u0061":2}', 'duplicate key "a"');
  refuses('[{"x":{"y":1,"y":1}}]', 'duplicate key "y"');
  deepStrictEqual(readJson('[{"a":1},{"a":2}]'), [{ a: 1 }, { a: 2 }]);
});

test('refuses an integer past 2^53 - 1, either sign; a double stays a double', () => {
  refuses('9007199254740992', 'integer past 2^53 - 1', 0);
  refuses('-9007199254740992', 'integer past 2^53 - 1');
  refuses('[1, 123456789012345678901234567890]', 'integer past 2^53 - 1', 4);
  strictEqual(readJson('9007199254740991'), 9007199254740991);
  strictEqual(readJson('9007199254740993.0'), 9007199254740992);
  strictEqual(readJson('1e20'), 1e20);
});

test('refuses a lone surrogate, escaped or raw, in a string or a key', () => {
  refuses('"\\ud800"', 'lone surrogate', 0);
  refuses('"\\udc00\\ud800"', 'lone surrogate');
  refuses('"a\\ud83d"', 'lone surrogate');
  refuses('{"\\udfff":1}', 'lone surrogate', 1);
  refuses('"raw \ud800"', 'lone surrogate');
  strictEqual(readJson('"\\uD83D\\uDE00"'), '\u{1F600}');
});

test('refuses numbers that are not finite, and NaN and Infinity', () => {
  refuses('1e400', 'not finite', 0);
  refuses('-1e400', 'not finite');
  refuses('NaN', 'unexpected');
  refuses('Infinity', 'unexpected');
  refuses('-Infinity', 'malformed number');
});

test('refuses what RFC 8259 does not allow', () => {
  const bad: [string, string][] = [
    ['', 'end of text'],
    [' ', 'end of text'],
    ['\ufeff{}', 'unexpected'],
    ['{} x', 'text after the value'],
    ['{}{}', 'text after the value'],
    ['01', 'malformed number'],
    ['1.', 'malformed number'],
    ['.5', 'unexpected'],
    ['1e', 'malformed number'],
    ['+1', 'unexpected'],
    ['0x10', 'text after the value'],
    ['[1,]', 'unexpected'],
    ['{"a":1,}', 'expected a key'],
    ["{'a':1}", 'expected a key'],
    ['{"a" 1}', "expected ':'"],
    ['{a:1}', 'expected a key'],
    ['[1 2]', "expected ',' or ']'"],
    ['{"a":1 "b":2}', "expected ',' or '}'"],
    ['"tab\there"', 'unescaped control character'],
    ['"line\nbreak"', 'unescaped control character'],
    ['"\\x41"', 'unknown escape'],
    ['"\\u12G4"', 'malformed \\u escape'],
    ['"open', 'unterminated string'],
    ['[1', "expected ',' or ']'"],
    ['tru', 'unexpected'],
    ['nul', 'unexpected'],
    ['/* c */ 1', 'unexpected'],
    ['\u00a01', 'unexpected'],
  ];
  for (const [text, reason] of bad) refuses(text, reason);
});

test('refuses nesting deeper than the stack, as a refusal', () => {
  refuses('['.repeat(1_000_000), 'nesting too deep');
  deepStrictEqual(readJson(`${'['.repeat(500)}${']'.repeat(500)}`), JSON.parse(`${'['.repeat(500)}${']'.repeat(500)}`));
});
