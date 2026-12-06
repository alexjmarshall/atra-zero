// M1.AMCo: Part 8 §§5, 37, 39 at 320cc3209d2cb95cfecc456029fe569589af36da.
import { strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const base = { does: 'clarify', concerns: [1], speaks_of: { day: '1495-09-16' }, text: 'The cause was otherwise.' };
const narrows = { entry: 1, to: ['lienhart'] };
const voids = [{ record: 'bond-1', why: 'Entered twice.' }];
const fact = { shape: 'a bond', cites: [1], fields: { bearer: 'gerbott', to: ['lienhart'], rung: 'word', what: 'Pay the debt.' } };
const amend = { ...base, does: 'amend', writes: [fact] };
const cases: readonly (readonly [string, Record<string, unknown>, boolean])[] = [
  ['clarify', base, true],
  ['amend writes', amend, true],
  ['amend voids', { ...base, does: 'amend', voids }, true],
  ['amend writes and voids', { ...amend, voids }, true],
  ['fault', { ...base, does: 'fault', remedy: 'stands' }, true],
  ['narrow', { ...base, does: 'narrow', narrows }, true],
  ['narrow to none', { ...base, does: 'narrow', narrows: { ...narrows, to: [] } }, true],
  ['missing concern', { does: 'clarify', speaks_of: base.speaks_of, text: base.text }, false],
  ['empty concerns', { ...base, concerns: [] }, false],
  ['zero concern', { ...base, concerns: [0] }, false],
  ['noninteger concern', { ...base, concerns: [1.5] }, false],
  ['bad fiction time', { ...base, speaks_of: { day: '2026-12-06' } }, false],
  ['caller supplies salt', { ...base, salt: 'a'.repeat(32) }, false],
  ['caller supplies writer', { ...base, writer: 'steward' }, false],
  ['caller supplies key', { ...base, key: 'key' }, false],
  ['caller supplies scene', { ...base, scene: 1 }, false],
  ['caller supplies envelope citations', { ...base, cites: [1] }, false],
  ['release', { ...base, does: 'release', release: 'r1' }, false],
  ['close', { ...base, does: 'close', confirmed_by: ['lienhart'] }, false],
  ['clarification with writes', { ...base, writes: [fact] }, false],
  ['clarification with voids', { ...base, voids }, false],
  ['clarification with narrow', { ...base, narrows }, false],
  ['clarification with remedy', { ...base, remedy: 'stands' }, false],
  ['amend without effect', { ...base, does: 'amend' }, false],
  ['amend with empty writes', { ...amend, writes: [] }, false],
  ['amend with empty voids', { ...base, does: 'amend', voids: [] }, false],
  ['amend with remedy', { ...amend, remedy: 'stands' }, false],
  ['amend with narrows', { ...amend, narrows }, false],
  ['fault without remedy', { ...base, does: 'fault' }, false],
  ['fault with voids', { ...base, does: 'fault', remedy: 'stands', voids }, false],
  ['fault with writes', { ...base, does: 'fault', remedy: 'stands', writes: [fact] }, false],
  ['fault with narrows', { ...base, does: 'fault', remedy: 'stands', narrows }, false],
  ['narrow without narrows', { ...base, does: 'narrow' }, false],
  ['narrow with writes', { ...base, does: 'narrow', narrows, writes: [fact] }, false],
  ['narrow with voids', { ...base, does: 'narrow', narrows, voids }, false],
  ['narrow with remedy', { ...base, does: 'narrow', narrows, remedy: 'stands' }, false],
  ['narrow missing target', { ...base, does: 'narrow', narrows: { to: [] } }, false],
  ['invalid typed fact', { ...amend, writes: [{ ...fact, fields: {} }] }, false],
  ['not-concerned is semantic', { ...base, does: 'narrow', narrows: { entry: 2, to: [] } }, true],
  ['absent entry is semantic', { ...base, concerns: [9001] }, true],
  ['not-built is semantic', amend, true],
  ...(['speech', 'accepts', 'declines', 'carries', 'releases', 'new', 'continues'] as const).map(field => [
    'fact carrying narrator turn field ' + field, { ...amend, writes: [{ ...fact, [field]: field === 'continues' ? 2 : [] }] }, false,
  ] as const),
];

for (const [name, payload, valid] of cases) test('correction request schema: ' + name, () => {
  strictEqual(schemas.validate('urn:atra:zero:crash:request:correction', payload).valid, valid);
  const sender = { party: 'steward', campaign: 'p05' };
  const token = 'correction-schema-token-01';
  strictEqual(schemas.validate('urn:atra:zero:crash:outbox-item', {
    sender, generation: 1, seq: 1, token, operation: 'correction', payload, state: 'queued',
  }).valid, true, 'outbox retains even malformed objects');
  strictEqual(schemas.validate('urn:atra:zero:crash:record:admission', {
    position: { commit: 3, at: 2, n: 0 }, kind: 'admission', sender, token, generation: 1,
    operation: 'correction', digest: '0'.repeat(64), request: payload,
  }).valid, true, 'admission retains even malformed objects');
});
