// Part 11's P7b vectors, from Python, run against the engine: M0.2's canonical form,
// SHA-256 and HMAC; M0.5's Julian days and Easter; and M0.4's draw and weights once
// it lands (skipped until src/core/draw.ts exists).
import { deepStrictEqual, strictEqual, throws } from 'node:assert';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalBytes, canonicalJson } from '../../src/core/canonical.ts';
import { canonicalDigest, concatBytes, hmacSha256, sha256, toHex, utf8 } from '../../src/core/hash.ts';
import { easter, fromJulianDay, julianDay } from '../../src/core/julian.ts';
import { probeSource, probeVectors, testSecrets } from './probe-vectors.ts';

test('the probe vectors are pinned to an atra-rpg commit, with S204 counts', () => {
  strictEqual(probeSource.repository, 'alexjmarshall/atra-rpg');
  strictEqual(/^[0-9a-f]{40}$/.test(probeSource.commit), true);
  // S204's self-test body held 965 canonicalisation vectors, 300 draws, 33,306 days, 91 Easters and 10,001 weights.
  strictEqual(JSON.stringify(probeSource.counts), JSON.stringify({ jcs: 965, draws: 300, julian: 33306, easter: 91, weights: 10001 }));
});

test('RFC 8785: every document canonicalises to rfc8785\'s bytes and digest (M0.2)', () => {
  let differsFromChecker = 0;
  for (const [i, v] of probeVectors.jcs.entries()) {
    const doc: unknown = JSON.parse(v.checker);
    strictEqual(canonicalJson(doc), v.jcs, `document ${i}`);
    strictEqual(canonicalDigest(doc), v.sha256, `document ${i}: digest`);
    strictEqual(toHex(sha256(utf8(v.jcs))), v.sha256, `document ${i}: SHA-256 of the text`);
    if (v.checker !== v.jcs) differsFromChecker++;
  }
  // Part 11, section 7: the checker's old canon() matched RFC 8785 on 75 of the documents.
  strictEqual(probeVectors.jcs.length - differsFromChecker, 75);
});

test('HMAC-SHA256: every salt from the checker\'s formula (M0.2)', () => {
  for (const d of probeVectors.draws) {
    const mac = hmacSha256(testSecrets.seed, concatBytes(utf8('atra-zero:salt'), Uint8Array.of(0), canonicalBytes(d.key)));
    strictEqual(toHex(mac.subarray(0, 16)), d.salt, JSON.stringify(d.key));
  }
});

// vectors.py gives February 29 days in every year (`29 if m == 2 and y % 4 else ...`),
// so the 33,306-day set holds 29 February of each of the 68 common years from 1440
// to 1530: a day that doesn't exist, whose number the formula makes 1 March's. The
// Julian calendar's leap years are those divisible by 4; the engine must refuse the
// others' 29 February, and every real day must match.
const leap = (year: number): boolean => year % 4 === 0;

test('Julian day numbers for every day from 1440 to 1530, both ways (M0.5)', () => {
  let real = 0;
  const none: string[] = [];
  for (const [i, [year, month, day, jd]] of probeVectors.julian.entries()) {
    const name = `${year}-${month}-${day}`;
    if (month === 2 && day === 29 && !leap(year)) {
      none.push(name);
      throws(() => julianDay({ year, month, day }), RangeError, `${name} doesn't exist`);
      const next = probeVectors.julian[i + 1];
      deepStrictEqual(next?.slice(1), [3, 1, jd], `${name}: vectors.py numbers it as 1 March`);
      continue;
    }
    real++;
    strictEqual(julianDay({ year, month, day }), jd, name);
    const back = fromJulianDay(jd);
    strictEqual(`${back.year}-${back.month}-${back.day}`, name, `day ${jd}`);
  }
  strictEqual(none.length, 68, 'the common years from 1440 to 1530');
  strictEqual(real, 33238);
  // The real days are consecutive: no gap, no repeat, 1 January 1440 to 31 December 1530.
  strictEqual(fromJulianDay(julianDay({ year: 1440, month: 1, day: 1 }) + real - 1).year, 1530);
});

test('Easter from 1440 to 1530 (M0.5)', () => {
  for (const [year, month, day] of probeVectors.easter) {
    const e = easter(year);
    strictEqual(`${e.month}-${e.day}`, `${month}-${day}`, String(year));
  }
});

const drawModule = new URL('../../src/core/draw.ts', import.meta.url);
const noDraw = existsSync(drawModule) ? false : 'M0.4 (src/core/draw.ts) has not landed';

interface Draw {
  numberBelow(secret: Uint8Array, key: unknown, m: number): number;
  salt(secret: Uint8Array, key: unknown): string;
  hundredths(weight: number | string): number;
}

test('numbers below m and salts from the draw (M0.4)', { skip: noDraw }, async () => {
  const draw = (await import(drawModule.href)) as Draw;
  for (const d of probeVectors.draws) {
    strictEqual(draw.numberBelow(testSecrets[d.secret], d.key, d.m), d.below, JSON.stringify(d.key));
    strictEqual(draw.salt(testSecrets.seed, d.key), d.salt, JSON.stringify(d.key));
  }
});

test('weights in hundredths from the text and from the number, 0.00 to 100.00 (M0.4)', { skip: noDraw }, async () => {
  const draw = (await import(drawModule.href)) as Draw;
  for (const [text, want] of probeVectors.weights) {
    strictEqual(draw.hundredths(text), want, text);
    strictEqual(draw.hundredths(Number(text)), want, `${text} as a number`);
  }
});
