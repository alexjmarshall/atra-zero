import { notDeepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

interface EntryFixture {
  readonly payload: Readonly<Record<string, unknown>>;
}

interface CheckFixture {
  readonly name: string;
  readonly entry: EntryFixture;
  readonly fault: {
    readonly path: readonly (string | number)[];
    readonly replacement: unknown;
  };
  readonly content?: {
    readonly path: string;
    readonly schema: string;
    readonly faultSchemaValid: boolean;
  };
}

const { cases } = JSON.parse(
  readFileSync(new URL('../vectors/book/writer-checks.json', import.meta.url), 'utf8'),
) as { readonly cases: readonly CheckFixture[] };
const schemas = new SchemaSet(JSON.parse(
  readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8'),
) as SchemaBundle);

function withFault(entry: EntryFixture, fault: CheckFixture['fault']): EntryFixture {
  const changed = structuredClone(entry);
  let parent: unknown = changed;
  for (const part of fault.path.slice(0, -1)) {
    ok(parent !== null && typeof parent === 'object' && Object.hasOwn(parent, part));
    parent = (parent as Record<string | number, unknown>)[part];
  }
  const key = fault.path.at(-1);
  ok(key !== undefined && parent !== null && typeof parent === 'object' && Object.hasOwn(parent, key));
  const fields = parent as Record<string | number, unknown>;
  notDeepStrictEqual(fields[key], fault.replacement);
  fields[key] = fault.replacement;
  return changed;
}

// The envelope schema alone cannot enforce these checks. The writer conformance
// tests will use the same controls to check successful commits and atomic refusals.
for (const { name, entry, fault, content } of cases) {
  test(`Part 1 writer-check fixture: ${name}`, () => {
    const changed = withFault(entry, fault);
    strictEqual(schemas.validate('urn:atra:zero:book:entry', entry).valid, true);
    strictEqual(schemas.validate('urn:atra:zero:book:entry', changed).valid, true);
    if (content !== undefined) {
      strictEqual(schemas.validate(content.schema, entry.payload[content.path]).valid, true);
      strictEqual(schemas.validate(content.schema, changed.payload[content.path]).valid, content.faultSchemaValid);
    }
  });
}
