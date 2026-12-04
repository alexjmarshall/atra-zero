// The genesis record of a play campaign (Part 4, section 7, *Two secrets*; Part 7,
// section 5, with its A33 and P7-I13).
//
// - A play record holds the campaign's two secrets and nothing else, under the names
//   and in the hex Part 7's schema gives a conformance record's.
// - Every campaign entry point (`adapters/node/generations.ts`) admits the record it
//   is given through `admitGenesis`, before it touches anything. It refuses the mark
//   `conformance` and a forcing table, whatever either holds, the published test
//   secrets, and a record without both secrets. The store and the log inspector lie
//   beneath those entry points.
// - The secrets are made once, by `newPlayGenesis`, when the campaign is created (Part 4,
//   section 7; Part 8, B0). Nothing else makes them: a campaign is opened, copied and
//   restored only with the record its store already holds.
// - A conformance record gets past only as an `AdmittedGenesis` object, which no file,
//   call or copy can carry. Only `src/conformance/` makes one, and no other source
//   imports it (`test/unit/genesis.test.ts` checks both).
import { canonicalJson, type Json } from './canonical.ts';
import { SECRET_BYTES, type Secrets } from './draw.ts';
import { toHex } from './hash.ts';
import type { Randomness } from './ports/randomness.ts';
import { readJson } from './strict-json.ts';

/** The published test secrets: the bytes 0 to 31, and 32 to 63 (Part 4's T8). */
const PUBLISHED: readonly string[] = [0, SECRET_BYTES].map((from) => toHex(Uint8Array.from({ length: SECRET_BYTES }, (_, i) => from + i)));

/** The platform's refusal of a genesis record. It never quotes the record, which holds secrets. */
export class GenesisRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GenesisRefused';
  }
}

/** A genesis record some other build's own check has already admitted, in RFC 8785 form. */
export abstract class AdmittedGenesis {
  abstract readonly text: string;
}

/** A genesis record as an entry point takes it: text, which is checked as play's, or a record already admitted. */
export type Genesis = string | AdmittedGenesis;

/** The record's RFC 8785 text, refused if play may not create, open, import or restore it. */
export function admitGenesis(genesis: Genesis): string {
  if (genesis instanceof AdmittedGenesis) return genesis.text;
  const record = readJson(genesis);
  playRecord(record);
  return canonicalJson(record);
}

/** The two secrets of a play record, refused unless it holds exactly them. */
function playRecord(record: Json): Secrets {
  refuseConformance(record);
  if (typeof record !== 'object' || record === null || Array.isArray(record)) {
    throw new GenesisRefused('a genesis record is an object');
  }
  const fields = record as { readonly [name: string]: Json };
  if (Object.keys(fields).sort().join() !== 'confessional_key,seed') {
    throw new GenesisRefused('a play genesis record holds "seed" and "confessional_key", and nothing else');
  }
  return secretsOf(fields);
}

function refuseConformance(value: Json): void {
  if (typeof value === 'string') {
    if (PUBLISHED.includes(value.toLowerCase())) throw new GenesisRefused('a play campaign never uses the published test secrets');
  } else if (Array.isArray(value)) {
    for (const item of value as readonly Json[]) refuseConformance(item);
  } else if (typeof value === 'object' && value !== null) {
    for (const [name, item] of Object.entries(value)) {
      if (name === 'conformance' || name === 'forcing') {
        throw new GenesisRefused(`a play build refuses a genesis record holding "${name}"`);
      }
      refuseConformance(item);
    }
  }
}

/** A new play campaign's genesis record, its two secrets fresh from the port, in RFC 8785 form. */
export function newPlayGenesis(randomness: Randomness): string {
  const text = canonicalJson({
    seed: toHex(randomness.bytes(SECRET_BYTES)),
    confessional_key: toHex(randomness.bytes(SECRET_BYTES)),
  });
  playSecrets(text);
  return text;
}

/** Checks a play campaign's genesis record whole, and gives its secrets. */
export function playSecrets(genesis: string): Secrets {
  return playRecord(readJson(genesis));
}

/** The two secrets of a record, from their hex. */
export function secretsOf(record: { readonly [name: string]: Json }): Secrets {
  return Object.freeze({ seed: secret(record, 'seed'), confessionalKey: secret(record, 'confessional_key') });
}

function secret(record: { readonly [name: string]: Json }, name: string): Uint8Array {
  const hex = record[name];
  if (typeof hex !== 'string' || !/^[0-9a-f]{64}$/.test(hex)) {
    throw new GenesisRefused(`"${name}" must be ${SECRET_BYTES} bytes in lowercase hex`);
  }
  return Uint8Array.from({ length: SECRET_BYTES }, (_, i) => Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16));
}
