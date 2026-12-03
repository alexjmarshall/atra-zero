// M0.4's draw run through its oracle partner's check (M0.4o: Part 4's T8 vectors,
// the checker's, and its uniformity sample), adapted to the oracle's shape.
import { test } from 'node:test';
import { numberBelow, salt, weightedPick, type DrawKey } from '../../src/core/draw.ts';
import { checkDrawVectors } from '../oracles/draw-vectors.ts';

// The oracle's keys are arrays of strings and numbers; the engine's type also
// says the first is the format and the second the tag, which it checks at run time.
const asKey = (key: readonly (string | number)[]): DrawKey => key as unknown as DrawKey;

test("the engine's draw gives every T8 vector and the checker's uniformity sample (M0.4o)", () => {
  checkDrawVectors({
    below: (secret, key, m) => numberBelow(secret, asKey(key), m),
    pick: (secret, key, weights) => {
      const { option, r } = weightedPick(secret, asKey(key), weights);
      return { option, r };
    },
    salt: (secret, key) => salt(secret, asKey(key)),
  });
});
