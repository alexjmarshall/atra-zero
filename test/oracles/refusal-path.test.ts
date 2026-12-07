// Independent fixture validity and ordered-path oracle controls.
// The existing steward helper is tested only for the already-built release and acknowledgement.
import { deepStrictEqual, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { schemaFaults } from '../../src/core/steward.ts';
import { auditRefusalPaths, refusalPathCases, type PathFault } from './refusal-path-vectors.ts';
const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
for (const c of refusalPathCases) test('adopted refusal paths: ' + c.id, () => {
  const schema = 'urn:atra:zero:crash:request:' + c.operation;
  strictEqual(schemas.validate(schema, c.payload).valid, c.paths.length === 0, 'unchanged schema validity');
  const exact = c.paths.map(path => ({code: 'request-invalid', path}));
  strictEqual(auditRefusalPaths(c, exact), true);
  if (exact.length) {
    const first = exact[0]!;
    const variants: PathFault[][] = [
      exact.slice(1), [...exact, first], [{...first, path: '/invented'}, ...exact.slice(1)],
      [{...first, code: 'not-in-book'}, ...exact.slice(1)],
      ...(exact.length > 1 ? [[...exact].reverse()] : []),
    ];
    for (const variant of variants) strictEqual(auditRefusalPaths(c, variant), false, 'reject altered faults');
  } else strictEqual(auditRefusalPaths(c, [{code: 'request-invalid', path: '/invented'}]), false);
  if (c.operation === 'release' || c.operation === 'acknowledgement')
    deepStrictEqual(schemaFaults(schemas, schema, c.payload), c.paths, 'existing steward check-1 implementation');
});
