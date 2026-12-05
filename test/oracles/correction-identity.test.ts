// M1.ACNo round 1, F2: a recovered book whose entry numbers changed must still name
// the submitted logical targets (Part 8 §34, P8-L8). The commit-shift control in
// correction-notice-schema.test.ts keeps every number; these fixtures change them.
import { deepStrictEqual, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { bindScript, checkReleases, logical } from './correction-notice.ts';
import {
  identityMutants, narrowClean, narrowLogical, narrowRecords, narrowRecovered, narrowScript,
  openClean, openLogical, openRecords, openRecovered, openScript,
} from './correction-notice-vectors.ts';

test('clean and recovered narrowing runs write the script and release the same logical events', () => {
  for (const [run, expected] of [[narrowClean, narrowLogical.clean], [narrowRecovered, narrowLogical.recovered]] as const) {
    bindScript(narrowScript, run.book, run.ids);
    deepStrictEqual(logical(checkReleases(run.book, 'cy', 1, narrowRecords), run.ids), expected);
  }
});

test('clean and recovered opening runs open A, not whatever now holds its old number', () => {
  for (const run of [openClean, openRecovered]) {
    bindScript(openScript, run.book, run.ids);
    deepStrictEqual(logical(checkReleases(run.book, 'cy', 1, openRecords), run.ids), openLogical);
  }
});

test('stale, omitted, wrong and future references are refused against the script', () => {
  for (const m of identityMutants) throws(() => bindScript(m.script, m.book, m.ids), m.refused, m.name);
});

test('without the script binding, a stale-number book is locally consistent and discloses the wrong source', () => {
  // Why the binding is needed: checkReleases accepts the numbers it is given.
  const stale = identityMutants[0]!;
  deepStrictEqual(logical(checkReleases(stale.book, 'cy', 1, narrowRecords), stale.ids),
    [['entry', 'B'], ['entry', 'A'], ['entry', 'C'], ['erratum', 'B']]);
});
