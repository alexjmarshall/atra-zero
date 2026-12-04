// The loader for Part 11's P7b vectors (test/vectors/probes/), written by atra-rpg's
// design/zero-runtime-probes/vectors.py in Python, apart from the engine. It checks
// the file against its recorded digest and counts before handing it out.
import { strictEqual } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** One document's RFC 8785 form (Trail of Bits' `rfc8785`), the checker's own `canon()` text of it, and SHA-256 of the RFC form. */
export interface JcsVector {
  readonly jcs: string;
  /** The document as Python's `json.dumps` writes it: keys in their original order. Parsed, it is the input. */
  readonly checker: string;
  readonly sha256: string;
}

/** A number below m and a salt, from the checker's formulas. `secret` names the test seed or the test confessional key. */
export interface DrawVector {
  readonly key: readonly (string | number)[];
  readonly m: number;
  readonly secret: 'seed' | 'key';
  readonly below: number;
  /** Always under the seed. */
  readonly salt: string;
}

export interface ProbeVectors {
  readonly jcs: readonly JcsVector[];
  readonly draws: readonly DrawVector[];
  /** [year, month, day, Julian day number], every day of 1440 to 1530. */
  readonly julian: readonly (readonly [number, number, number, number])[];
  /** [year, month, day] of Easter, 1440 to 1530. */
  readonly easter: readonly (readonly [number, number, number])[];
  /** [weight as two-place decimal text, the weight in hundredths], 0.00 to 100.00. */
  readonly weights: readonly (readonly [string, number])[];
}

export interface ProbeSource {
  readonly repository: string;
  readonly commit: string;
  readonly sha256: string;
  readonly counts: Readonly<Record<'jcs' | 'draws' | 'julian' | 'easter' | 'weights', number>>;
}

const here = (name: string): URL => new URL(`../vectors/probes/${name}`, import.meta.url);

export const probeSource = JSON.parse(readFileSync(here('source.json'), 'utf8')) as ProbeSource;

const raw = readFileSync(here('vectors.json'));
strictEqual(createHash('sha256').update(raw).digest('hex'), probeSource.sha256, 'vectors.json is the file source.json records');

export const probeVectors = JSON.parse(raw.toString('utf8')) as ProbeVectors;
for (const [part, n] of Object.entries(probeSource.counts)) {
  strictEqual(probeVectors[part as keyof ProbeVectors].length, n, `${part}: the count source.json records`);
}

/** The published test secrets (Part 4, section 7): the seed the bytes 0 to 31, the confessional key 32 to 63. */
export const testSecrets = {
  seed: Uint8Array.from({ length: 32 }, (_, i) => i),
  key: Uint8Array.from({ length: 32 }, (_, i) => 32 + i),
} as const;
