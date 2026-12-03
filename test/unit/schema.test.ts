import { deepStrictEqual, strictEqual, throws } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SchemaSet, UnknownSchema, type SchemaBundle } from '../../src/core/schema.ts';
import { extractSchemas } from '../../scripts/schemas.ts';

const bundle = JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle & {
  source: { files: { path: string; schemas: number }[] };
};
const spec = new SchemaSet(bundle);

test('the generated schemas: pinned, complete, sorted, every $ref resolved', () => {
  strictEqual(bundle.source.repository, 'alexjmarshall/atra-rpg');
  strictEqual(/^[0-9a-f]{40}$/.test(bundle.source.commit), true);
  const ids = spec.ids();
  strictEqual(ids.length, bundle.source.files.reduce((n, f) => n + f.schemas, 0));
  deepStrictEqual(ids, [...ids].sort());
  for (const id of ids) strictEqual(/^urn:atra:zero:[a-z]+:/.test(id), true, id);
  strictEqual(spec.has('urn:atra:zero:book:entry'), true);
});

test('validating against the specification: a handle, a token, a ref by URN', () => {
  strictEqual(spec.validate('urn:atra:zero:book:handle', 'kraft-house').valid, true);
  strictEqual(spec.validate('urn:atra:zero:book:handle', 'Kraft House').valid, false);
  strictEqual(spec.validate('urn:atra:zero:crash:token', 'abcdefghijklmnop').valid, true);
  strictEqual(spec.validate('urn:atra:zero:crash:token', 'short').valid, false);
  const drawn = { person: 'Gerbott', act: 'He grants respite.', by: 'his row' };
  strictEqual(spec.validate('urn:atra:zero:interface:enter:drawn', drawn).valid, true);
  const wrong = spec.validate('urn:atra:zero:interface:enter:drawn', { ...drawn, by: 'a guess' });
  strictEqual(wrong.valid, false);
  if (!wrong.valid) strictEqual(wrong.errors.some((e) => e.instanceLocation === '#/by'), true);
  throws(() => spec.validate('urn:atra:zero:book:nothing', {}), UnknownSchema);
});

test('the validator leaves the bundle it was given untouched', () => {
  const before = JSON.stringify(bundle.schemas);
  new SchemaSet(bundle).validate('urn:atra:zero:ledger:index', { checks: [] });
  strictEqual(JSON.stringify(bundle.schemas), before);
});

const md = (...blocks: string[]): string => blocks.map((b) => `Prose.\n\n\`\`\`json\n${b}\n\`\`\`\n`).join('\n');
const S = '"$schema":"https://json-schema.org/draft/2020-12/schema"';

test('extraction: every fenced json block, keyed by $id, refs across files', () => {
  const b = extractSchemas(
    [
      { path: 'zero/spec/01 A.md', text: `${md(`{${S},"$id":"urn:atra:zero:a:two","type":"integer","x-owner":"a §1"}`)}\n\`\`\`ts\nconst notJson = 1;\n\`\`\`\n` },
      { path: 'zero/spec/02 B.md', text: md(`{${S},"$id":"urn:atra:zero:b:one","type":"array","items":{"$ref":"urn:atra:zero:a:two"}}`) },
    ],
    'c'.repeat(40),
  );
  deepStrictEqual(Object.keys(b.schemas), ['urn:atra:zero:a:two', 'urn:atra:zero:b:one']);
  deepStrictEqual(b.source.files, [
    { path: 'zero/spec/01 A.md', schemas: 1 },
    { path: 'zero/spec/02 B.md', schemas: 1 },
  ]);
  const set = new SchemaSet(b);
  strictEqual(set.validate('urn:atra:zero:b:one', [1, 2]).valid, true);
  const bad = set.validate('urn:atra:zero:b:one', [1, 'two', 3.5]);
  strictEqual(bad.valid, false);
  if (!bad.valid) deepStrictEqual([...new Set(bad.errors.map((e) => e.instanceLocation))].filter((l) => l !== '#').sort(), ['#/1', '#/2']);
});

test('extraction refuses what the checker refuses, listing every problem', () => {
  const file = (text: string) => [{ path: 'x.md', text }];
  const refuses = (text: string, ...needles: string[]) =>
    throws(
      () => extractSchemas(file(text), 'c'.repeat(40)),
      (e: unknown) => e instanceof Error && needles.every((n) => e.message.includes(n)),
    );
  refuses(md('{"$id": "urn:atra:zero:a:b",}'), 'does not parse');
  refuses(md(`{${S},"type":"string"}`), 'no URN $id');
  refuses(md(`{${S},"$id":"https://example.org/s"}`), 'no URN $id');
  refuses(md(`{${S},"$id":"urn:atra:zero:a:b"}`, `{${S},"$id":"urn:atra:zero:a:b"}`), 'duplicate $id urn:atra:zero:a:b');
  refuses(md(`{${S},"$id":"urn:atra:zero:a:b","$ref":"urn:atra:zero:a:c"}`, '[1]'), 'unresolved $ref urn:atra:zero:a:c', 'not a schema object');
});
