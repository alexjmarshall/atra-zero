// Part 4's T8 draw vectors, and the checker's (test/vectors/draw/t8.json), as a check
// any implementation of the draw can be run through. M0.4's draw passes it by
// calling `checkDrawVectors` with its own functions, adapted to this shape; the
// reference below, written apart from the engine, passes it now.
import { strictEqual } from 'node:assert';
import { readFileSync } from 'node:fs';

/** The draw, as Part 4, section 7, gives it: a number below m, a weighted pick, a salt. */
export interface DrawUnderTest {
  /** A number below `m` from the secret and the key. */
  below(secret: Uint8Array, key: readonly (string | number)[], m: number): number;
  /** A weighted pick: weights as decimal text, in printed order; the option drawn and r. */
  pick(secret: Uint8Array, key: readonly (string | number)[], weights: readonly string[]): { option: number; r: number };
  /** A blind entry's salt, in hex. */
  salt(secret: Uint8Array, key: readonly (string | number)[]): string;
}

interface Case {
  name: string;
  secret: string;
  key: (string | number)[];
  below?: number;
  number?: number;
  weights?: string[];
  option?: number;
  r?: number;
  salt?: string;
}

interface Vectors {
  source: { repository: string; commit: string; from: string };
  secrets: Record<string, string>;
  cases: Case[];
  uniformity: { secret: string; below: number; counts: number[] };
}

export const vectors = JSON.parse(readFileSync(new URL('../vectors/draw/t8.json', import.meta.url), 'utf8')) as Vectors;

const bytes = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g) ?? [], (b) => Number.parseInt(b, 16));

/** Runs every case, and the checker's uniformity sample, through `draw`. Throws on the first difference. */
export function checkDrawVectors(draw: DrawUnderTest): void {
  for (const c of vectors.cases) {
    const secret = bytes(vectors.secrets[c.secret] ?? '');
    strictEqual(secret.length, 32, `${c.name}: secret ${c.secret}`);
    if (c.below !== undefined) strictEqual(draw.below(secret, c.key, c.below), c.number, c.name);
    else if (c.weights !== undefined) {
      const got = draw.pick(secret, c.key, c.weights);
      strictEqual(got.option, c.option, `${c.name}: option`);
      strictEqual(got.r, c.r, `${c.name}: r`);
    } else strictEqual(draw.salt(secret, c.key), c.salt, c.name);
  }
  const u = vectors.uniformity;
  const seed = bytes(vectors.secrets[u.secret] ?? '');
  const counts = Array.from({ length: u.below }, () => 0);
  for (let n = 0; n < 6000; n++) {
    const v = draw.below(seed, ['z1', 'test', n], u.below);
    counts[v] = (counts[v] ?? 0) + 1;
  }
  strictEqual(JSON.stringify(counts), JSON.stringify(u.counts), 'uniformity sample');
}
