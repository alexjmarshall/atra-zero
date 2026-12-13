import { strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import {
  assertDeathIdentity, deathHasNoStoredId, deathStorageCases,
  preparedDeath, worldDeath, preparedIdentity, worldIdentity, discoveredIdentity,
  type ObservedDeath,
} from './death-identity.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(
  new URL('../../schemas/spec.json', import.meta.url), 'utf8',
)) as SchemaBundle);
const DEATH = 'urn:atra:zero:record:death';
const ITEM = 'urn:atra:zero:preparer:item';
const REGISTRATION = 'urn:atra:zero:preparer:registration';
const WORLD = 'urn:atra:zero:book:payload:world';
const PREPARED = 'urn:atra:zero:book:payload:prepared';

for (const c of deathStorageCases(preparedDeath, preparedIdentity.firstSeq)) {
  test(`M1.11o prepared death: ${c.name}`, () => {
    const item = { what: 'death', record: c.fields };
    strictEqual(schemas.validate(DEATH, c.fields).valid, c.sharedValid);
    strictEqual(schemas.validate(PREPARED, item).valid, true, 'payload is not dispatch');
    strictEqual(schemas.validate(ITEM, item).valid, c.storedAllowed);
    strictEqual(schemas.validate(REGISTRATION, {
      from: { token: 'death-identity-0001' }, items: [item],
    }).valid, c.storedAllowed);
    strictEqual(deathHasNoStoredId(c.fields), c.storedAllowed);
  });
}

for (const c of deathStorageCases(worldDeath, worldIdentity.firstSeq)) {
  test(`M1.11o world death dispatch obligation: ${c.name}`, () => {
    const payload = { what: 'death', fields: c.fields };
    strictEqual(schemas.validate(WORLD, payload).valid, true, 'payload envelope is not dispatch');
    strictEqual(schemas.validate(DEATH, c.fields).valid, c.sharedValid);
    // M1.9 must bind the separate dispatch obligation to the actual writer.
    strictEqual(schemas.validate(DEATH, c.fields).valid && deathHasNoStoredId(c.fields), c.storedAllowed);
    if (c.sharedValid && !c.storedAllowed) {
      // A mutant that only dispatches to the shared record schema accepts this.
      strictEqual(schemas.validate(DEATH, c.fields).valid, !c.storedAllowed);
    }
  });
}

const prepared: ObservedDeath = { key: '11', record: { ...preparedDeath, id: 11 } };
const initial: ObservedDeath = { key: '23', record: { ...worldDeath, id: 23 } };
const discovered: ObservedDeath = { key: '23', record: { ...worldDeath, id: 23, found: 37 } };

test('M1.11o positive view controls: registration, world writing, later discovery', () => {
  for (const death of [prepared, initial, discovered]) {
    strictEqual(schemas.validate(DEATH, death.record).valid, true);
  }
  assertDeathIdentity(preparedIdentity, [prepared, initial]);
  assertDeathIdentity(worldIdentity, [prepared, initial]);
  assertDeathIdentity(discoveredIdentity, [prepared, discovered]);
});

for (const [name, id] of [
  ['forged', 99], ['zero', 0], ['negative', -1], ['writer rather than first entry', 21],
  ['discovery rather than first entry', 37], ['string', '23'], ['fraction', 23.5],
] as const) {
  test(`M1.11o view oracle rejects ${name} id`, () => {
    const mutated = { ...discovered, record: { ...discovered.record, id } };
    strictEqual(schemas.validate(DEATH, mutated.record).valid, typeof id === 'number' && Number.isInteger(id));
    throws(() => assertDeathIdentity(discoveredIdentity, [prepared, mutated]), /death id is first sequence/);
  });
}

test('M1.11o view oracle rejects absent id even though shared shape accepts', () => {
  const without = { key: '23', record: { ...worldDeath, found: 37 } };
  strictEqual(schemas.validate(DEATH, without.record).valid, true);
  throws(() => assertDeathIdentity(discoveredIdentity, [without]), /view must carry id/);
});

test('M1.11o view oracle rejects wrong key, changed writer, missing and duplicate death', () => {
  throws(() => assertDeathIdentity(discoveredIdentity, [{ ...discovered, key: '37' }]), /death key/);
  throws(() => assertDeathIdentity(discoveredIdentity, [{ ...discovered, record: { ...discovered.record, writer: 37 } }]), /writer reference/);
  throws(() => assertDeathIdentity(discoveredIdentity, [initial, discovered]), /exactly one death/);
  throws(() => assertDeathIdentity(discoveredIdentity, []), /exactly one death/);
});

test('M1.11o discovery must not be premature, absent or misattributed', () => {
  throws(() => assertDeathIdentity(worldIdentity, [discovered]), /no discovery before/);
  throws(() => assertDeathIdentity(discoveredIdentity, [initial]), /discovery is a later state change/);
  throws(() => assertDeathIdentity(discoveredIdentity, [{ ...discovered, record: { ...discovered.record, found: 38 } }]), /discovery is a later state change/);
});
