// M1.AMZo: Part 1 §4's shared fiction-time span end has exactly day
// and optional minute. This inventory comes from the adopted schema's
// fourteen reference sites, not from the engine's validation result.
import { strictEqual, deepStrictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { sampleExport } from './sample-vectors.ts';
const prefix = 'urn:atra:zero:';
const bundle = JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle;
const schemas = new SchemaSet(bundle);
const sites = [
  ['book:entry', 'said', ['fiction']],
  ['book:payload:correction', 'correction', ['speaks_of']],
  ['crash:request:correction', 'a correction: a clarification of one passage', ['speaks_of']],
  ['episode:care-plan', "Roder's care of Lienhart", ['procedures', 0, 'starts']],
  ['interface:ask:begun', "an hour's search begun", ['ends']],
  ['knowledge:reach-item', 'reach: Hug within call of the blow', ['since']],
  ['preparer:request', 'request: a finding', ['moment']],
  ['record:birth', 'a birth', ['when']],
  ['record:death', 'a death', ['when']],
  ['record:wrong', "Kunz's insult", ['deed_day']],
  ['scheduler:agenda-item', "a search's end on the agenda, never a stop", ['at']],
  ['scheduler:span', 'span: home from the Steltz', ['from']],
  ['scheduler:span', 'span: home from the Steltz', ['to']],
  ['scheduler:span', 'span: home from the Steltz', ['until', 'at']],
] as const;
type Obj = Record<string | number, unknown>;
function replace(value: unknown, path: readonly (string | number)[], at: unknown): unknown {
  const clone = structuredClone(value);
  let target = clone as Obj;
  for (const key of path.slice(0, -1)) target = target[key] as Obj;
  target[path.at(-1)!] = at;
  return clone;
}
const starts = { day: '1495-09-15', minute: 700 };
const day = { day: '1495-09-16' };
const minute = { ...day, minute: 60 };
const forcing = { draws: [{ key: ['z1', 'account'], number: 0 }] };
const controls = [
  { until: day, expected: true },
  { until: minute, expected: true },
  { until: { ...minute, forcing }, expected: false },
  { until: { ...day, note: 'at vespers' }, expected: false },
  { until: { minute: 60 }, expected: false },
  { until: { ...day, minute: 1440 }, expected: false },
] as const;
test('M1.AMZo shared fiction-time: lawful ends and undeclared members', () => {
  for (const { until, expected } of controls)
    strictEqual(schemas.validate(prefix + 'book:fiction-time', { ...starts, until }).valid, expected);
});
for (const [id, name, path] of sites) {
  test('M1.AMZo shared consumer ' + id + ' /' + path.join('/'), () => {
    const sample = sampleExport.samples.find(s => s.sid === prefix + id && s.name === name && s.expect);
    if (!sample) throw new Error('missing independently checked fixture: ' + name);
    strictEqual(schemas.validate(prefix + id, sample.instance).valid, true);
    const untouched = structuredClone(sample.instance);
    for (const { until, expected } of controls) {
      const candidate = replace(sample.instance, path, { ...starts, until });
      strictEqual(schemas.validate(prefix + id, candidate).valid, expected, JSON.stringify({ id, path, until }));
    }
    deepStrictEqual(sample.instance, untouched);
  });
}
