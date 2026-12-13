// M1.11o: Part 1 §§14, 22; Part 3 §17; Part 6 §§4, 22.
// Independent obligations, not derived from engine projections or dispatch.
import { strictEqual, ok } from 'node:assert/strict';

type Fields = Readonly<Record<string, unknown>>;

export interface DeathIdentity {
  readonly who: string;
  readonly firstSeq: number;
  readonly writer: number;
  readonly found?: number;
}
export interface ObservedDeath {
  readonly key: string;
  readonly record: Fields;
}

/** For a complete authorised projection of the subject at the specified cut. */
export function assertDeathIdentity(expected: DeathIdentity, observed: readonly ObservedDeath[]): void {
  ok(Number.isSafeInteger(expected.firstSeq) && expected.firstSeq > 0, 'independent first sequence');
  const matches = observed.filter(({ record }) => record.who === expected.who);
  strictEqual(matches.length, 1, 'exactly one death for the subject');
  const death = matches[0]!;
  strictEqual(death.key, String(expected.firstSeq), 'death key is first sequence');
  ok(Object.hasOwn(death.record, 'id'), 'view must carry id');
  strictEqual(death.record.id, expected.firstSeq, 'death id is first sequence');
  strictEqual(death.record.writer, expected.writer, 'death writer reference is unchanged');
  if (expected.found === undefined) {
    strictEqual(Object.hasOwn(death.record, 'found'), false, 'no discovery before its entry');
  } else {
    strictEqual(death.record.found, expected.found, 'discovery is a later state change');
  }
}

/** Only the extra no-id rule, not a complete writer/registration validator. */
export function deathHasNoStoredId(fields: Fields): boolean {
  return !Object.hasOwn(fields, 'id');
}

export const preparedDeath = {
  who: 'hans', when: { day: '1498-09-01' }, where: 'strasbourg',
  how: 'of-sickness', body: 'carried-home', writer: 11,
} as const;

export const worldDeath = {
  who: 'peter', when: { day: '1499-09-01' }, where: 'strasbourg',
  how: 'by-mischance', body: 'hidden', writer: 21,
} as const;

// Scripted book positions, not positions inferred from the observed view.
// The world death's writer references a different entry than its own seq 23.
export const preparedIdentity: DeathIdentity = { who: 'hans', firstSeq: 11, writer: 11 };
export const worldIdentity: DeathIdentity = { who: 'peter', firstSeq: 23, writer: 21 };
export const discoveredIdentity: DeathIdentity = { ...worldIdentity, found: 37 };

export interface DeathStorageCase {
  readonly name: string;
  readonly fields: Fields;
  readonly sharedValid: boolean;
  readonly storedAllowed: boolean;
}

/** Paired controls: integer shape alone says nothing about lawful storage. */
export function deathStorageCases(base: Fields, firstSeq: number): readonly DeathStorageCase[] {
  return [
    { name: 'absent', fields: { ...base }, sharedValid: true, storedAllowed: true },
    ...([
      ['first-sequence', firstSeq], ['forged', 99], ['zero', 0], ['negative', -1],
    ] as const).map(([name, id]) => ({ name, fields: { ...base, id }, sharedValid: true, storedAllowed: false })),
    ...([
      ['fraction', 1.5], ['string', '23'], ['null', null], ['boolean', false],
    ] as const).map(([name, id]) => ({ name, fields: { ...base, id }, sharedValid: false, storedAllowed: false })),
  ];
}
