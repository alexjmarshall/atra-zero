// M1.18oc, first part: the release each opening runs under, and its correction (Part 8, section 9 and its section 35;
// A74; Part 11, pin 3). The reference passes; each broken copy fails on a scenario worked by hand, those whose reported
// fields are right on the durable store alone.
import { describe, it } from 'node:test';
import { throws } from 'node:assert/strict';
import { check, reference, openingWith, type ReleaseOpeningUnderTest, type Store, type Bundle } from './release-opening-vectors.ts';

const variant = (f: (store: Store, bundle: Bundle, opts: { killAfterOpening?: boolean; finish?: boolean }) => ReturnType<ReleaseOpeningUnderTest['open']> | undefined): ReleaseOpeningUnderTest => ({
  open: (store, bundle, opts = {}) => f(store, bundle, opts) ?? reference.open(store, bundle, opts),
});
const named = (r: ReturnType<ReleaseOpeningUnderTest['open']>, opening: string) => ('refused' in r ? r : { ...r, opening, store: { ...r.store, openings: [...r.store.openings.slice(0, -1), opening] } });

const broken: readonly [string, ReleaseOpeningUnderTest][] = [
  ['installs the new release under begun work', variant((s, b, o) => (s.begun.length ? named(reference.open(s, b, o), b.current) : undefined))],
  ['never moves to the bundle\'s current release', variant((s, b, o) => (s.openings.length && !s.begun.length ? reference.open({ ...s, begun: ['next'] }, b, o) : undefined))],
  ['does not count an owed correction as begun', variant((s, b, o) => {
    if (s.begun.length || !s.openings.length) return undefined;
    const r = reference.open({ ...s, corrections: [...s.corrections, ...s.openings] }, b, o);
    return 'refused' in r ? r : { ...r, store: { ...r.store, corrections: r.correction ? [...s.corrections, r.correction] : s.corrections } };
  })],
  // Part 8, section 9, before section 35: "owed" judged from the two latest opening records only.
  ['judges a correction owed from the two latest openings only', openingWith((s, b) => {
    const [a, c] = [s.openings.at(-2), s.openings.at(-1)];
    return a !== undefined && c !== undefined && b.changes.some(([f, t]) => f === a && t === c) && !s.corrections.includes(c) ? c : null;
  })],
  ['compares with the campaign\'s first release, not the release in force before', openingWith((s, b) => {
    const [a, c] = [s.openings[0], s.openings.at(-1)];
    return a !== undefined && c !== undefined && a !== c && b.changes.some(([f, t]) => f === a && t === c) && !s.corrections.includes(c) ? c : null;
  })],
  ['opens a store whose release the bundle lacks under its current release', variant((s, b, o) => (s.openings.length && !b.carries.includes(s.openings.at(-1)!) ? reference.open({ ...s, openings: [...s.openings.slice(0, -1), b.current] }, b, o) : undefined))],
  ['checks the store under the bundle\'s current release', variant((s, b, o) => { const r = reference.open(s, b, o); return 'refused' in r ? r : { ...r, checkedUnder: b.current }; })],
  ['writes its opening record when it refuses', variant((s, b, o) => { const r = reference.open(s, b, o); return 'refused' in r ? { ...r, store: { ...s, openings: [...s.openings, b.current] } } : r; })],
  ['writes the correction even when killed before phase 3', variant((s, b, o) => (o.killAfterOpening ? reference.open(s, b, {}) : undefined))],
  // Sol's round 1 finding: each reports the right fields, and only its durable store is wrong.
  ['writes its opening record twice', variant((s, b, o) => { const r = reference.open(s, b, o); return 'refused' in r ? r : { ...r, store: { ...r.store, openings: [...r.store.openings, r.opening] } }; })],
  ['writes its release correction twice', variant((s, b, o) => { const r = reference.open(s, b, o); return 'refused' in r || !r.correction ? r : { ...r, store: { ...r.store, corrections: [...r.store.corrections, r.correction] } }; })],
  ['writes no opening record for a campaign just created', variant((s, b, o) => { const r = reference.open(s, b, o); return 'refused' in r || s.openings.length ? r : { ...r, store: { ...r.store, openings: [] } }; })],
  ['finishes begun work though killed after its opening commit', variant((s, b, o) => { const r = reference.open(s, b, o); return 'refused' in r || !o.killAfterOpening || !o.finish ? r : { ...r, store: { ...r.store, begun: [] } }; })],
  ['alters the store it is given', variant((s, b, o) => { const r = reference.open(s, b, o); (s.openings as string[]).push('r0'); return r; })],
];

// The scenario (and, for the store's controls, the step and the check) each broken copy must fail on, so none fails
// only by accident.
const caughtBy: { readonly [name: string]: string } = {
  'installs the new release under begun work': 'pin 3',
  "never moves to the bundle's current release": 'pin 3',
  'does not count an owed correction as begun': 'a fault between',
  'judges a correction owed from the two latest openings only': 'two kills in a row',
  "compares with the campaign's first release, not the release in force before": 'not the campaign',
  'opens a store whose release the bundle lacks under its current release': 'refuses to open',
  "checks the store under the bundle's current release": 'pin 3',
  'writes its opening record when it refuses': 'refuses to open',
  'writes the correction even when killed before phase 3': 'a fault between',
  'writes its opening record twice': "owing no correction, opening 1: durable store",
  'writes its release correction twice': "come at the next opening with nothing begun, opening 2: durable store",
  'writes no opening record for a campaign just created': "owing no correction, opening 1: durable store",
  'finishes begun work though killed after its opening commit': "still begun at the next opening, opening 1: durable store",
  'alters the store it is given': "owing no correction, opening 1: the store it was given was altered",
};

describe('M1.18oc / M1.20o: the release an opening runs under (Part 8, section 9; A74)', () => {
  it('the reference passes', () => check(reference));
  for (const [name, system] of broken) it(`fails a broken copy that ${name}`, () =>
    throws(() => check(system), (e: Error) => e.message.includes(caughtBy[name]!)));
});

describe('M1.20o: each row of the amended table has independent controls', () => {
  for (const row of ['finding', 'answer', 'pass', 'ruling', 'notice'] as const) {
    it('rejects treating ' + row + ' as a blocker', () => throws(() => check(variant((s, b, o) =>
      s.begun.includes(row) && !s.begun.some(x => x === 'next' || x === "fight's step" || x === "opening's turn")
        ? named(reference.open(s, b, o), s.openings.at(-1)!) : undefined)),
      (e: Error) => e.message.includes(row) || (row === 'pass' && e.message.includes('refuses to open'))));
  }
  for (const row of ['next', "fight's step", "opening's turn"] as const) {
    it('rejects ignoring ' + row, () => throws(() => check(variant((s, b, o) =>
      s.begun.includes(row) ? named(reference.open(s, b, o), b.current) : undefined)),
      (e: Error) => e.message.includes(row) || (row === 'next' && e.message.includes('pin 3'))));
  }
});
