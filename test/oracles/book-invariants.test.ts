import { createHash } from 'node:crypto';
import { doesNotThrow, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { checkBook, type BookObligations } from './book-invariants.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';

const genesis = '{"confessional_key":"2020202020202020202020202020202020202020202020202020202020202020","seed":"1010101010101010101010101010101010101010101010101010101010101010"}';
const now = { day: '1500-02-29', minute: 600 }; // Julian leap day, not Gregorian.
const future = { day: '1500-03-01', minute: 1 };
const earlier = { day: '1500-02-28' };
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
// Test fixture emitter, distinct from checker; property insertion order is deliberately
// canonical. Rehashing a broken batch makes the shape/time checks do the work.
function entry(seq: number, batch: number, prev: string, kind: string, fiction: object, payload: object, writer: string): string {
  const close = kind === 'said' || kind === 'aside' || kind === 'correction';
  const audience = kind === 'aside' || !close ? { none: true } : { present: [{ who: 'lienhart' }] };
  return JSON.stringify({ audience, batch, class: close ? { close: 'alex' } : 'sealed', fiction, kind, payload, prev, ...(seq === batch ? { request: `test-token-${String(seq).padStart(8, '0')}` } : {}), seq, writer, written: '2026-12-05T01:00:00Z' });
}
function fixture(options: { badPrev?: boolean; gap?: boolean; wrongBatch?: boolean; truncate?: boolean; future?: boolean; laterMinute?: boolean; futureSpan?: boolean; wrongAmendedDay?: boolean; futureAmendment?: boolean; wrongCorrectionDay?: boolean; nonCanonical?: boolean } = {}): StoredCommit[] {
  const a = entry(1, 1, sha(genesis), 'said', options.future ? future : options.laterMinute ? { ...now, minute: 601 } : options.futureSpan ? { ...now, until: future } : now, { character: 'lienhart', player: 'alex', text: 'I give the bond.' }, 'relay');
  const speaksOf = options.futureAmendment ? future : earlier;
  const b = entry(options.gap ? 3 : 2, options.wrongBatch ? 1 : 2, options.badPrev ? sha(genesis) : sha(a), 'correction', options.wrongCorrectionDay ? future : speaksOf, { concerns: [1], does: 'amend', speaks_of: speaksOf, text: 'The bond.', writes: [{ cites: [1], fields: { bearer: 'lienhart', rung: 'word', to: ['veit'], what: 'bring the cup' }, shape: 'a bond' }] }, 'steward');
  const c = entry(3, 2, sha(b), 'return', options.wrongAmendedDay ? now : speaksOf, { fields: { named: 'a promise', wrote: [3] }, part: 'written', verb: 'enter' }, 'engine');
  return [
    { commit: 1, row: { text: '{}' }, entries: [{ seq: 1, text: options.nonCanonical ? ` ${a}` : a }], records: [] },
    { commit: 2, row: { text: '{}' }, entries: [], records: [{ text: '{}' }] },
    { commit: 3, row: { text: '{}' }, entries: [{ seq: 2, text: b }, ...(options.truncate ? [] : [{ seq: 3, text: c }])], records: [] },
  ];
}
const expected: BookObligations = { genesis, batches: [
  { commit: 1, entries: ['said'], moment: now },
  { commit: 3, entries: ['correction:amend', 'return:enter:written'], moment: now },
] };
// These are isolated invariant controls, not schema or engine conformance fixtures.
test('P7-I1 / P4-T17 positive: gapless chained book, ledger-only commit, correction and its typed fact', () => {
  doesNotThrow(() => checkBook(genesis, fixture(), expected));
  doesNotThrow(() => checkBook(genesis, fixture().slice(0, 2), { genesis, batches: expected.batches.slice(0, 1) }));
});
for (const [label, options, message] of [
  ['wrong predecessor', { badPrev: true }, /P7-I1: wrong predecessor/],
  ['gap', { gap: true }, /P7-I1: sequence gap/],
  ['wrong batch', { wrongBatch: true }, /P7-I1: entry 2 does not name batch/],
  ['truncated but valid hash prefix', { truncate: true }, /P7-I1: incomplete or wrong batch/],
  ['noncanonical bytes', { nonCanonical: true }, /P7-I1: entry 1 is not canonical/],
  ['future day', { future: true }, /P4-T17: entry 1 is later/],
  ['future minute', { laterMinute: true }, /P4-T17: entry 1 is later/],
  ['future span end', { futureSpan: true }, /P4-T17: entry 1 is later/],
  ['future amended fact matching speaks_of', { futureAmendment: true }, /P4-T17: entry 3 is later/],
  ['future correction with past speaks_of', { wrongCorrectionDay: true }, /P4-T17: entry 2 is later/],
  ['amended fact loses its own day', { wrongAmendedDay: true }, /P4-T17: amended fact 3/],
] as const) {
  test(`broken book control: ${label}`, () => throws(() => checkBook(genesis, fixture(options), expected), message));
}
test('P7-I1 rejects missing entire batch, absent obligation, changed genesis and empty commit', () => {
  throws(() => checkBook(genesis, fixture().slice(0, 2), expected), /P7-I1: missing required batch/);
  throws(() => checkBook(genesis, fixture(), { genesis, batches: expected.batches.slice(0, 1) }), /P7-I1: no independent obligation/);
  throws(() => checkBook('{}', fixture(), expected), /P7-I1: genesis differs/);
  const broken = fixture().map(c => c.commit === 2 ? { ...c, records: [] } : c);
  throws(() => checkBook(genesis, broken, expected), /P7-I1: empty commit/);
});

// B1, B12 and B15 also have intrinsic singleton requirements in M1; these
// controls defeat even a mistakenly permissive external batch obligation.
for (const [kind, payload, writer, sig] of [
  ['said', { character: 'lienhart', player: 'alex', text: 'Hello.' }, 'relay', 'said'],
  ['aside', { from: 'player', player: 'alex', text: 'A question.' }, 'relay', 'aside'],
  ['world', { fields: { players: ['alex'], session: 1 }, what: 'session' }, 'engine', 'world:session'],
  ['correction', { concerns: [], does: 'release', release: 'v2', speaks_of: now, text: 'Release correction.' }, 'steward', 'correction:release'],
] as const) {
  test(`M1 singleton batch: ${sig}`, () => {
    const a = entry(1, 1, sha(genesis), kind, now, payload, writer);
    const b = entry(2, 1, sha(a), kind, now, payload, writer);
    const one: StoredCommit = { commit: 1, row: { text: '{}' }, entries: [{ seq: 1, text: a }], records: [] };
    doesNotThrow(() => checkBook(genesis, [one], { genesis, batches: [{ commit: 1, moment: now, entries: [sig] }] }));
    throws(() => checkBook(genesis, [{ ...one, entries: [...one.entries, { seq: 2, text: b }] }],
      { genesis, batches: [{ commit: 1, moment: now, entries: [sig, sig] }] }), /P7-I1:.*batch/);
  });
}

// The exception attaches to a correction entry, not to every entry in its batch.
test('P4-T17 preserves the explicit correction-entry exception', () => {
  const text = entry(1, 1, sha(genesis), 'correction', future,
    { concerns: [], does: 'clarify', speaks_of: future, text: 'Clarification.' }, 'steward');
  doesNotThrow(() => checkBook(genesis, [{ commit: 1, row: { text: '{}' }, entries: [{ seq: 1, text }], records: [] }],
    { genesis, batches: [{ commit: 1, entries: ['correction:clarify'], moment: now }] }));
});

// The ordinary time limit is sufficient for a correction that does not need
// the exception: its envelope may name the present, its payload the past.
for (const [label, speaksOf] of [
  ['a past day', earlier],
  ['today without a minute', { day: now.day }],
] as const) {
  test(`P4-T17 accepts a correction dated now speaking of ${label}`, () => {
    const text = entry(1, 1, sha(genesis), 'correction', now,
      { concerns: [], does: 'clarify', speaks_of: speaksOf, text: 'Clarification.' }, 'steward');
    doesNotThrow(() => checkBook(genesis, [{ commit: 1, row: { text: '{}' }, entries: [{ seq: 1, text }], records: [] }],
      { genesis, batches: [{ commit: 1, entries: ['correction:clarify'], moment: now }] }));
  });
}
