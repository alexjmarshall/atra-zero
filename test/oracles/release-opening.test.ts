// M1.18oc, first part: the release each opening runs under, and its correction (Part 8, section 9; A74; Part 11,
// pin 3). The reference passes; each broken copy fails on a scenario worked by hand.
import { describe, it } from 'node:test';
import { throws } from 'node:assert/strict';
import { check, reference, type ReleaseOpeningUnderTest, type Store, type Bundle } from './release-opening-vectors.ts';

const variant = (f: (store: Store, bundle: Bundle, opts: { killAfterOpening?: boolean; finish?: boolean }) => ReturnType<ReleaseOpeningUnderTest['open']> | undefined): ReleaseOpeningUnderTest => ({
  open: (store, bundle, opts = {}) => f(store, bundle, opts) ?? reference.open(store, bundle, opts),
});
const named = (r: ReturnType<ReleaseOpeningUnderTest['open']>, opening: string) => ('refused' in r ? r : { ...r, opening, store: { ...r.store, openings: [...r.store.openings.slice(0, -1), opening] } });

const broken: readonly [string, ReleaseOpeningUnderTest][] = [
  ['installs the new release under begun work', variant((s, b, o) => (s.begun.length ? named(reference.open(s, b, o), b.current) : undefined))],
  ['never moves to the bundle\'s current release', variant((s, b, o) => (s.openings.length && !s.begun.length ? reference.open({ ...s, begun: ['notice'] }, b, o) : undefined))],
  ['does not count an owed correction as begun', variant((s, b, o) => {
    if (s.begun.length || !s.openings.length) return undefined;
    const r = reference.open({ ...s, corrections: [...s.corrections, ...s.openings] }, b, o);
    return 'refused' in r ? r : { ...r, store: { ...r.store, corrections: r.correction ? [...s.corrections, r.correction] : s.corrections } };
  })],
  ['judges a correction owed only after its own record', variant((s, b, o) => {
    const r = reference.open(s, b, o);
    if ('refused' in r || o.killAfterOpening) return r;
    const [a, c] = [r.store.openings.at(-2), r.store.openings.at(-1)];
    const owed = a !== undefined && c !== undefined && b.changes.some(([f, t]) => f === a && t === c) && !s.corrections.includes(c) ? c : null;
    return { ...r, correction: owed, store: { ...r.store, corrections: owed ? [...s.corrections, owed] : s.corrections } };
  })],
  ['opens a store whose release the bundle lacks under its current release', variant((s, b, o) => (s.openings.length && !b.carries.includes(s.openings.at(-1)!) ? reference.open({ ...s, openings: [...s.openings.slice(0, -1), b.current] }, b, o) : undefined))],
  ['checks the store under the bundle\'s current release', variant((s, b, o) => { const r = reference.open(s, b, o); return 'refused' in r ? r : { ...r, checkedUnder: b.current }; })],
  ['writes its opening record when it refuses', variant((s, b, o) => { const r = reference.open(s, b, o); return 'refused' in r ? { ...r, store: { ...s, openings: [...s.openings, b.current] } } : r; })],
  ['writes the correction even when killed before phase 3', variant((s, b, o) => (o.killAfterOpening ? reference.open(s, b, {}) : undefined))],
];

// The scenario each broken copy must fail on, so none fails only by accident.
const caughtBy: { readonly [name: string]: string } = {
  'installs the new release under begun work': 'pin 3',
  "never moves to the bundle's current release": 'pin 3',
  'does not count an owed correction as begun': 'a fault between',
  'judges a correction owed only after its own record': 'a fault between',
  'opens a store whose release the bundle lacks under its current release': 'refuses to open',
  "checks the store under the bundle's current release": 'pin 3',
  'writes its opening record when it refuses': 'refuses to open',
  'writes the correction even when killed before phase 3': 'a fault between',
};

describe('M1.18oc: the release an opening runs under (Part 8, section 9; A74)', () => {
  it('the reference passes', () => check(reference));
  for (const [name, system] of broken) it(`fails a broken copy that ${name}`, () =>
    throws(() => check(system), (e: Error) => e.message.includes(caughtBy[name]!)));
});
