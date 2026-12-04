import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import {
  closeCorrection,
  frozenCrowdCorrection,
  markedCorrection,
  narrowedCorrection,
} from '../vectors/book/correction-audience.ts';

const schemas = new SchemaSet(JSON.parse(
  readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8'),
) as SchemaBundle);

for (const [name, fixture] of [
  ['mixed source marks', markedCorrection],
  ['prior and later narrowings', narrowedCorrection],
  ['frozen crowds', frozenCrowdCorrection],
  ['close and patent citations', closeCorrection],
] as const) {
  test(`Ruling #31 correction fixtures are valid book envelopes: ${name}`, () => {
    for (const entry of fixture.entries) {
      const envelope = { ...entry, written: '2026-12-04T08:00:00Z', prev: '0'.repeat(64) };
      strictEqual(schemas.validate('urn:atra:zero:book:entry', envelope).valid, true,
        `entry ${entry.seq}`);
      if (entry.kind !== 'correction') continue;
      deepStrictEqual(entry.cites, entry.payload.concerns);
      for (const seq of entry.cites) {
        ok(fixture.entries.some((source) => source.seq === seq && seq < entry.seq),
          `correction ${entry.seq} must cite an earlier source`);
      }
    }
    const { seq, audience } = fixture.expectedCorrection;
    deepStrictEqual(fixture.entries.find((entry) => entry.seq === seq)?.audience, audience);
  });
}
