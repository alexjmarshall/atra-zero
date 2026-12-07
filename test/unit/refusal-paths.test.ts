// The shared check-1 path helper against M1.AMYo's independent vectors (Part 8 §5, *Which paths a schema
// fault names*; §43, adopted at atra-rpg 8379b3d), for every request the vectors name, and the walk's own
// verdict against the validator's on each payload.
import { deepStrictEqual, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Json } from '../../src/core/canonical.ts';
import { comparePointers, schemaFaults, walkMeets } from '../../src/core/refusal-paths.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { auditRefusalPaths, refusalPathCases } from '../oracles/refusal-path-vectors.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);

for (const c of refusalPathCases) {
  test(`refusal paths (M1.AMYo): ${c.operation} ${c.id}`, () => {
    const id = 'urn:atra:zero:crash:request:' + c.operation;
    const payload = c.payload as unknown as Json;
    const got = schemaFaults(schemas, id, payload);
    deepStrictEqual(got, c.paths);
    strictEqual(auditRefusalPaths(c, got.map((path) => ({ code: 'request-invalid', path }))), true);
    strictEqual(walkMeets(schemas, id, payload), schemas.validate(id, payload).valid, 'the walk and the validator agree');
  });
}

test('refusal paths: never empty for a refused payload, and nothing invented for a valid one', () => {
  for (const c of refusalPathCases) {
    const id = 'urn:atra:zero:crash:request:' + c.operation;
    strictEqual(schemaFaults(schemas, id, c.payload as unknown as Json).length === 0, schemas.validate(id, c.payload).valid);
  }
});

test("refusal paths: section 38's order for the later checks' pointers", () => {
  const payload = { concerns: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], voids: [{ record: 'r' }], '10': 1, '2': 1 };
  const sorted = ['/voids/0/record', '/concerns/10', '/2', '/concerns/2', '/10'].sort((a, b) => comparePointers(a, b, payload));
  deepStrictEqual(sorted, ['/10', '/2', '/concerns/2', '/concerns/10', '/voids/0/record']);
});
