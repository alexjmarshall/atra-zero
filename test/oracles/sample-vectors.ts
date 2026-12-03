// The loader for the checker's samples (test/vectors/samples/), exported from
// atra-rpg's design/zero-spec/check_spec.py by export_samples.py in Python, apart
// from the engine. Checks the file's digest and counts before handing it out.
import { strictEqual } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface CheckerSample {
  readonly sid: string;
  readonly instance: unknown;
  readonly name: string;
  readonly expect: boolean;
  readonly python: boolean;
}

export interface SampleExport {
  readonly schemas: Readonly<Record<string, Record<string, unknown>>>;
  readonly samples: readonly CheckerSample[];
}

export interface SampleSource {
  readonly repository: string;
  readonly commit: string;
  readonly sha256: string;
  readonly counts: Readonly<Record<'schemas' | 'samples' | 'valid' | 'invalid' | 'schemasCovered', number>>;
}

export interface ValidatorUnderTest {
  validate(id: string, instance: unknown): { readonly valid: boolean };
}

const here = (name: string): URL => new URL(`../vectors/samples/${name}`, import.meta.url);

export const sampleSource = JSON.parse(readFileSync(here('source.json'), 'utf8')) as SampleSource;

const raw = readFileSync(here('samples.json'));
strictEqual(createHash('sha256').update(raw).digest('hex'), sampleSource.sha256, 'samples.json is the file source.json records');

export const sampleExport = JSON.parse(raw.toString('utf8')) as SampleExport;

strictEqual(Object.keys(sampleExport.schemas).length, sampleSource.counts.schemas, 'schema count');
strictEqual(sampleExport.samples.length, sampleSource.counts.samples, 'sample count');
strictEqual(sampleExport.samples.filter((s) => s.expect).length, sampleSource.counts.valid, 'valid count');
strictEqual(sampleExport.samples.filter((s) => !s.expect).length, sampleSource.counts.invalid, 'invalid count');
strictEqual(new Set(sampleExport.samples.map((s) => s.sid)).size, sampleSource.counts.schemasCovered, 'schemas covered');

/** Runs every checker sample through `validator`, requiring exact agreement with Python's jsonschema and the checker's expect. */
export function checkSchemaSamples(validator: ValidatorUnderTest): void {
  for (const [i, sample] of sampleExport.samples.entries()) {
    strictEqual(sample.python, sample.expect, `sample ${i} (${sample.name}): checker expectation matches Python jsonschema`);
    const result = validator.validate(sample.sid, sample.instance);
    strictEqual(result.valid, sample.python, `sample ${i} (${sample.sid} · ${sample.name})`);
  }
}
