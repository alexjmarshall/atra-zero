// M0.6's validator (SchemaSet over schemas/spec.json) checked against all 1089
// samples exported from atra-rpg's check_spec.py by export_samples.py (Part 11,
// section 7; P7a). Both the schemas and every sample's accept/refuse verdict must
// match Python's jsonschema (the version source.json records) identically.
import { deepStrictEqual, strictEqual, throws } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { checkSchemaSamples, sampleExport, sampleSource, type ValidatorUnderTest } from './sample-vectors.ts';

const bundle = JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle;
const spec = new SchemaSet(bundle);

test('the exported checker samples are pinned to the same specification commit as schemas/spec.json', () => {
  strictEqual(sampleSource.repository, 'alexjmarshall/atra-rpg');
  strictEqual(/^[0-9a-f]{40}$/.test(sampleSource.commit), true);
  strictEqual(sampleSource.commit, bundle.source.commit);
  strictEqual(sampleSource.counts.schemas, 223);
  strictEqual(sampleSource.counts.samples, 1089);
  strictEqual(sampleSource.counts.valid, 537);
  strictEqual(sampleSource.counts.invalid, 552);
  strictEqual(sampleSource.counts.schemasCovered, 199);
});

test('the exported schemas match schemas/spec.json schema-for-schema, with no stubs', () => {
  const exportedIds = Object.keys(sampleExport.schemas).sort();
  const bundleIds = spec.ids();
  deepStrictEqual(exportedIds, bundleIds);
  for (const id of bundleIds) {
    deepStrictEqual(bundle.schemas[id], sampleExport.schemas[id], id);
  }
});

test('M0.6 SchemaSet accepts and refuses all 1089 checker samples identically to Python jsonschema (M0.6o)', () => {
  checkSchemaSamples(spec);
});

test('every refused checker sample yields at least one structured SchemaError', () => {
  for (const [i, sample] of sampleExport.samples.entries()) {
    if (sample.python) continue;
    const verdict = spec.validate(sample.sid, sample.instance);
    strictEqual(verdict.valid, false, `sample ${i} (${sample.name})`);
    if (!verdict.valid) {
      strictEqual(verdict.errors.length > 0, true, `sample ${i} (${sample.name}): errors present`);
      for (const err of verdict.errors) {
        strictEqual(typeof err.instanceLocation, 'string');
        strictEqual(typeof err.keywordLocation, 'string');
        strictEqual(typeof err.error, 'string');
        strictEqual(err.error.length > 0, true);
      }
    }
  }
});

test('the check has teeth: a validator that accepts all, refuses all, or flips one sample fails it', () => {
  const alwaysValid: ValidatorUnderTest = { validate: () => ({ valid: true }) };
  const alwaysInvalid: ValidatorUnderTest = { validate: () => ({ valid: false }) };
  const flipped: ValidatorUnderTest = {
    validate(id, instance) {
      const v = spec.validate(id, instance);
      if (id === 'urn:atra:zero:book:class' && instance === 'secret') return { valid: true };
      return v;
    },
  };
  for (const bad of [alwaysValid, alwaysInvalid, flipped]) throws(() => checkSchemaSamples(bad));
});

test('RFC 3339 date-time format is enforced by SchemaSet on written timestamps (zero/spec/README.md)', () => {
  const entrySample = sampleExport.samples.find((s) => s.sid === 'urn:atra:zero:book:entry' && s.expect);
  strictEqual(entrySample !== undefined, true);
  const validEntry = entrySample?.instance as Record<string, unknown>;
  strictEqual(spec.validate('urn:atra:zero:book:entry', validEntry).valid, true);
  strictEqual(spec.validate('urn:atra:zero:book:entry', { ...validEntry, written: 'not-a-timestamp' }).valid, false);
});
