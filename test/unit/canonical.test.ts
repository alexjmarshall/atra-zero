import { deepStrictEqual, strictEqual, throws } from 'node:assert';
import { test } from 'node:test';
import { assertJson, canonicalBytes, canonicalJson, NotCanonicalisable } from '../../src/core/canonical.ts';

const fromBits = (hex: string): number => {
  const view = new DataView(new ArrayBuffer(8));
  view.setBigUint64(0, BigInt(`0x${hex}`));
  return view.getFloat64(0);
};

test('RFC 8785, section 3.2.4: the worked example', () => {
  const input = JSON.parse(
    '{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],' +
      '"string":"\\u20ac$\\u000F\\u000aA\'\\u0042\\u0022\\u005c\\\\\\"\\/",' +
      '"literals":[null,true,false]}',
  );
  strictEqual(
    canonicalJson(input),
    '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],' +
      '"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}',
  );
});

test('RFC 8785, section 3.2.3: keys sorted by UTF-16 code units', () => {
  const input = {
    '€': 'Euro Sign',
    '\r': 'Carriage Return',
    'דּ': 'Hebrew Letter Dalet With Dagesh',
    '1': 'One',
    '😀': 'Emoji: Grinning Face',
    '\u0080': 'Control',
    'ö': 'Latin Small Letter O With Diaeresis',
  };
  strictEqual(
    canonicalJson(input),
    '{"\\r":"Carriage Return","1":"One","\u0080":"Control","ö":"Latin Small Letter O With Diaeresis",' +
      '"€":"Euro Sign","😀":"Emoji: Grinning Face","דּ":"Hebrew Letter Dalet With Dagesh"}',
  );
});

test('RFC 8785, appendix B: numbers from their IEEE 754 bits', () => {
  const cases: [string, string][] = [
    ['0000000000000000', '0'],
    ['8000000000000000', '0'],
    ['0000000000000001', '5e-324'],
    ['8000000000000001', '-5e-324'],
    ['7fefffffffffffff', '1.7976931348623157e+308'],
    ['ffefffffffffffff', '-1.7976931348623157e+308'],
    ['4340000000000000', '9007199254740992'],
    ['c340000000000000', '-9007199254740992'],
    ['4430000000000000', '295147905179352830000'],
    ['44b52d02c7e14af5', '9.999999999999997e+22'],
    ['44b52d02c7e14af6', '1e+23'],
    ['44b52d02c7e14af7', '1.0000000000000001e+23'],
    ['444b1ae4d6e2ef4e', '999999999999999700000'],
    ['444b1ae4d6e2ef4f', '999999999999999900000'],
    ['444b1ae4d6e2ef50', '1e+21'],
    ['3eb0c6f7a0b5ed8c', '9.999999999999997e-7'],
    ['3eb0c6f7a0b5ed8d', '0.000001'],
    ['41b3de4355555553', '333333333.3333332'],
    ['41b3de4355555554', '333333333.33333325'],
    ['41b3de4355555555', '333333333.3333333'],
    ['41b3de4355555556', '333333333.3333334'],
    ['41b3de4355555557', '333333333.33333343'],
    ['becbf647612f3696', '-0.0000033333333333333333'],
    ['43143ff3c1cb0959', '1424953923781206.2'],
  ];
  for (const [bits, text] of cases) strictEqual(canonicalJson(fromBits(bits)), text, bits);
});

test('nesting, empty containers, and keys sorted at every depth', () => {
  strictEqual(canonicalJson({ b: [], a: {}, c: [{ z: 1, y: [true, null] }] }), '{"a":{},"b":[],"c":[{"y":[true,null],"z":1}]}');
  strictEqual(canonicalJson(Object.assign(Object.create(null) as object, { b: 1, a: 2 })), '{"a":2,"b":1}');
  strictEqual(canonicalJson(JSON.parse('{"__proto__":1}')), '{"__proto__":1}');
});

test('canonical bytes are the canonical text in UTF-8', () => {
  deepStrictEqual([...canonicalBytes({ é: '€' })], [0x7b, 0x22, 0xc3, 0xa9, 0x22, 0x3a, 0x22, 0xe2, 0x82, 0xac, 0x22, 0x7d]);
});

test('what has no canonical form is refused, naming where', () => {
  class Thing {
    x = 1;
  }
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  const holes: unknown[] = [1];
  holes[2] = 3;
  const extra = Object.assign([1], { note: 'x' });
  const refused: [unknown, string][] = [
    [Number.NaN, '$'],
    [Number.POSITIVE_INFINITY, '$'],
    [{ a: [1, Number.NEGATIVE_INFINITY] }, '$["a"][1]'],
    [undefined, '$'],
    [{ a: undefined }, '$["a"]'],
    [[undefined], '$[0]'],
    [() => 1, '$'],
    [Symbol('s'), '$'],
    [10n, '$'],
    ['\ud800', '$'],
    [{ '\udc00': 1 }, '$["\\udc00"]'],
    [{ a: 'x\udbff' }, '$["a"]'],
    [new Date(0), '$'],
    [new Map(), '$'],
    [new Thing(), '$'],
    [new String('x'), '$'],
    [{ toJSON: () => 1 }, '$["toJSON"]'],
    [cycle, '$["self"]'],
    [holes, '$'],
    [extra, '$'],
    [{ [Symbol('k')]: 1 }, '$'],
    [Object.defineProperty({}, 'a', { get: () => 1, enumerable: true }), '$["a"]'],
    [Object.defineProperty({}, 'a', { value: 1, enumerable: false }), '$["a"]'],
  ];
  for (const [value, path] of refused) {
    throws(
      () => canonicalJson(value),
      (e: unknown) => e instanceof NotCanonicalisable && e.path === path,
      `expected refusal at ${path}`,
    );
  }
});

test('shared (not circular) references are allowed', () => {
  const shared = { a: 1 };
  strictEqual(canonicalJson([shared, shared]), '[{"a":1},{"a":1}]');
  assertJson({ x: shared, y: [shared] });
});
