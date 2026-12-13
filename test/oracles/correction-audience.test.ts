import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  canReadEntry, correctionVisibility, deliverEntry, extractNarrowings, type Audience, type BookEntry,
} from '../../src/core/audience.ts';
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

function unordered(audience: Audience) {
  if (!('present' in audience)) return audience;
  return { present: audience.present.map((party) => JSON.stringify('crowd' in party ? party : {
    who: party.who, ...(party.marks === undefined ? {} : { marks: [...party.marks].sort() }),
  })).sort() };
}

interface Delivery {
  readonly seq: number;
  readonly asOf: number;
  readonly allowedPlayers: readonly string[];
}

interface SourceDelivery {
  readonly seq: number;
  readonly asOf: number;
  readonly player: string;
  readonly audience: Audience;
}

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

  test(`Ruling #31 audience and delivery oracle: ${name}`, () => {
    const entries = new Map<number, BookEntry>(fixture.entries.map((entry) => [
      entry.seq, { ...entry, written: '2026-12-04T08:00:00Z', prev: '0'.repeat(64) },
    ]));
    const narrowings = extractNarrowings(entries.values());
    const { seq, audience } = fixture.expectedCorrection;
    const correction = entries.get(seq);
    ok(correction?.cites);
    const cited = correction.cites.map((source) => {
      const entry = entries.get(source);
      ok(entry);
      return entry;
    });
    const written = correctionVisibility(cited, { narrowings, asOf: seq - 1 });
    deepStrictEqual(unordered(written.audience), unordered(audience));
    deepStrictEqual(written.class, correction.class);

    const deliveries: readonly Delivery[] = 'deliveries' in fixture
      ? fixture.deliveries
      : [{ seq, asOf: seq, allowedPlayers: fixture.expectedCorrection.allowedPlayers }];
    for (const { seq, asOf, allowedPlayers } of deliveries) {
      const entry = entries.get(seq);
      ok(entry);
      const options = { asOf, narrowings, lookupEntry: entries, schemas };
      for (const [player, character] of Object.entries(fixture.players)) {
        const reader = { role: 'player', player, character } as const;
        const expected = allowedPlayers.includes(player);
        const context = `entry ${seq}, ${player} at ${asOf}`;
        strictEqual(canReadEntry(entry, reader, options), expected, context);
        const delivered = deliverEntry(entry, reader, options);
        strictEqual(delivered !== undefined, expected, context);
        if (delivered !== undefined && entry.seq === correction.seq) {
          deepStrictEqual(unordered(delivered.audience), unordered(audience), context);
        }
      }
    }

    const sources: readonly SourceDelivery[] = 'sourceDeliveries' in fixture ? fixture.sourceDeliveries
      : 'sourceDelivery' in fixture ? [fixture.sourceDelivery] : [];
    for (const { seq, asOf, player, audience } of sources) {
      const entry = entries.get(seq);
      const character = Object.entries(fixture.players).find(([name]) => name === player)?.[1];
      ok(entry && character !== undefined);
      const sent = deliverEntry(entry, { role: 'player', player, character }, { asOf, narrowings, lookupEntry: entries, schemas });
      ok(sent);
      deepStrictEqual(unordered(sent.audience), unordered(audience));
    }
  });
}
