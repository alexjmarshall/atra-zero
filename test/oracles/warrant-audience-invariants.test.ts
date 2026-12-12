import { doesNotThrow, throws } from 'node:assert/strict';
import { test } from 'node:test';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import { checkWarrants, checkAudiences, type WarrantObligations, type Audience,
  type AudienceObligations, type AudienceObservation, type ActWarrant } from './warrant-audience-invariants.ts';
import { closeCorrection, frozenCrowdCorrection, markedCorrection, narrowedCorrection } from '../vectors/book/correction-audience.ts';

// Isolated invariant fixtures: chain, ledger and envelope schemas are other
// invariants. These tests never call an engine warrant/projection function.
type Entry = { seq: number; kind: string; writer: string; payload: object; audience?: Audience; class?: unknown; cites?: readonly number[] };
function book(entries: readonly Entry[]): StoredCommit[] {
  return entries.map(e => ({ commit: e.seq, row: { text: '{}' }, entries: [{ seq: e.seq, text: JSON.stringify(e) }], records: [] }));
}
const players = { alex: 'lienhart', bea: 'veit', cy: 'dorle', dan: 'hans' };
const said = (seq: number, player: string, character: string): Entry => ({ seq, kind: 'said', writer: 'relay', payload: { player, character, text: 'I promise.' } });
const choose = (part = 'drawn', person = 'hug'): Entry => ({ seq: 3, kind: 'return', writer: 'engine', payload: { verb: 'choose', part, fields: { person, act: 'Give the bond.', by: 'his row' } } });
const due = (entry = 4): Entry => ({ seq: 5, kind: 'world', writer: 'engine', payload: { what: 'due', fields: { entry, ran: 'drawn by code' } } });
const cause = (who = 'lienhart'): Entry => ({ seq: 6, kind: 'world', writer: 'engine', payload: { what: 'written', fields: { who } } });
function amendment(pcCites: readonly number[] = [1], npcCites: readonly number[] = [3], engineCites: readonly number[] = [6], pc = 'lienhart'): Entry {
  return { seq: 7, kind: 'correction', writer: 'steward', payload: { does: 'amend', writes: [
    { shape: 'a bond', fields: { bearer: pc }, cites: pcCites },
    { shape: 'a bond', fields: { bearer: 'hug' }, cites: npcCites },
    { shape: 'a wrong', fields: { by: 'lienhart' }, cites: engineCites },
  ] } };
}
const warrantEntries = (): Entry[] => [said(1, 'alex', 'lienhart'), said(2, 'bea', 'veit'), choose(),
  { seq: 4, kind: 'prepared', writer: 'preparer', payload: { what: 'dated-entry', fields: { actor: 'hug' } } },
  due(), cause(), amendment()];
const act = (i: number, actor: string, field: string, mode: ActWarrant['mode']): ActWarrant => ({
  actor, actorAt: ['payload', 'writes', i, 'fields', field], citesAt: ['payload', 'writes', i, 'cites'], mode,
});
const warrants: WarrantObligations = { players, entries: [
  ...['said', 'said', 'return:choose:drawn', 'prepared:dated-entry', 'world:due', 'world:written'].map((signature, i) => ({ seq: i + 1, signature, acts: [] })),
  { seq: 7, signature: 'correction:amend', acts: [
    act(0, 'lienhart', 'bearer', 'declared'),
    { ...act(1, 'hug', 'bearer', 'npc'), causes: [{ signature: 'world:due', actor: { ref: ['payload', 'fields', 'entry'], signature: 'prepared:dated-entry', path: ['payload', 'fields', 'actor'] } }] },
    { ...act(2, 'lienhart', 'by', 'caused'), causes: [{ signature: 'world:written', actor: { path: ['payload', 'fields', 'who'] } }] },
  ] },
] };
function changed(index: number, e: Entry): Entry[] {
  return warrantEntries().map(x => x.seq === index ? e : x);
}
test('P7-I3 accepts player declaration, NPC choice and engine-caused act in one amendment', () => {
  doesNotThrow(() => checkWarrants(book(warrantEntries()), warrants));
  doesNotThrow(() => checkWarrants(book(changed(7, amendment([1], [5]))), warrants));
});
test('P7-I3 detects a missing warrant, nonexistent citation, and a citation to the act itself', () => {
  for (const [refs, message] of [
    [[], /P7-I3: no earlier right-kind warrant/], [[88], /P7-I3: missing citation 88/],
    [[7], /P7-I3: citation 7 is not earlier/],
  ] as const) throws(() => checkWarrants(book(changed(7, amendment(refs))), warrants), message);
});
test('P7-I3 rejects a different player, forged player-character pairing, and wrong PC warrant kind', () => {
  throws(() => checkWarrants(book(changed(7, amendment([2]))), warrants), /P7-I3: no earlier right-kind warrant/);
  throws(() => checkWarrants(book(changed(1, said(1, 'bea', 'lienhart'))), warrants), /P7-I3: no earlier right-kind warrant/);
  throws(() => checkWarrants(book(changed(7, amendment([6]))), warrants), /P7-I3: no earlier right-kind warrant/);
  throws(() => checkWarrants(book(changed(7, amendment([1], [3], [6], 'veit'))), warrants), /P7-I3: act actor differs/);
});
test('P7-I3 rejects NPC wrong actor, options rather than a drawn choice, and a due step by someone else', () => {
  throws(() => checkWarrants(book(changed(3, choose('drawn', 'hans'))), warrants), /P7-I3: no earlier right-kind warrant/);
  const optionsContract = { ...warrants, entries: warrants.entries.map(e => e.seq === 3 ? { ...e, signature: 'return:choose:options' } : e) };
  throws(() => checkWarrants(book(changed(3, choose('options'))), optionsContract), /P7-I3: no earlier right-kind warrant/);
  const wrongDue = changed(7, amendment([1], [5])).map(e => e.seq === 4 ? { ...e, payload: { what: 'dated-entry', fields: { actor: 'hans' } } } : e);
  throws(() => checkWarrants(book(wrongDue), warrants), /P7-I3: no earlier right-kind warrant/);
  throws(() => checkWarrants(book(changed(7, amendment([1], [6]))), warrants), /P7-I3: no earlier right-kind warrant/);
});
test('P7-I3 rejects engine cause with wrong actor and incomplete independent obligations', () => {
  throws(() => checkWarrants(book(changed(6, cause('veit'))), warrants), /P7-I3: no earlier right-kind warrant/);
  throws(() => checkWarrants(book(warrantEntries()), { ...warrants, entries: warrants.entries.slice(0, -1) }), /P7-I3: unclassified entry/);
});

const full = { present: [{ who: 'lienhart', marks: ['drunk'] }, { who: 'veit' }, { crowd: 'drinkers' }] } as const;
const unmarked = { present: [{ who: 'lienhart' }, { who: 'veit' }, { crowd: 'drinkers' }] } as const;
const narrowed = { present: [{ who: 'lienhart', marks: ['drunk'] }, { crowd: 'drinkers' }] } as const;
const shared = { present: [{ who: 'lienhart' }, { crowd: 'drinkers' }] } as const;
const show = (seq: number, audience: Audience): Entry => ({ seq, kind: 'shown', writer: 'narrator', class: 'patent', audience, payload: { text: 'The cup.' } });
const correction = (seq: number, audience: Audience, concerns: readonly number[], narrows?: { entry: number; to: readonly string[] }): Entry => ({
  seq, kind: 'correction', writer: 'steward', class: 'patent', audience, cites: concerns,
  payload: { concerns, does: narrows === undefined ? 'clarify' : 'narrow', ...(narrows === undefined ? {} : { narrows }), text: 'The cup.' },
});
function audienceEntries(): Entry[] {
  return [show(1, full), show(2, full), correction(3, unmarked, [1], { entry: 1, to: ['lienhart', 'drinkers'] }),
    correction(4, shared, [1, 2]), correction(5, unmarked, [2], { entry: 2, to: ['veit'] })];
}
const audiences: AudienceObligations = { players, written: [full, full, unmarked, shared, unmarked].map((audience, i) => ({ seq: i + 1, audience })) };
const release = (reader: string, entry: number, asOf: number, decision: 'released' | 'withheld' = 'released'): AudienceObservation =>
  ({ kind: 'release', reader, entry, asOf, decision });
const send = (reader: string, entry: number, asOf: number, audience: Audience): AudienceObservation =>
  ({ kind: 'delivery', reader, entry, asOf, audience });

test('P7-I8 first release before narrowing survives replay; first release after narrowing withholds', () => {
  const b = book(audienceEntries());
  doesNotThrow(() => checkAudiences(b, audiences, [
    release('bea', 1, 2), send('bea', 1, 2, full),
    release('alex', 1, 3), send('alex', 1, 3, narrowed),
    release('alex', 4, 4), send('alex', 4, 4, shared),
    send('bea', 1, 5, full), send('alex', 4, 5, shared),
  ]));
  doesNotThrow(() => checkAudiences(b, audiences, [release('bea', 1, 3, 'withheld'), release('alex', 4, 5, 'withheld')]));
});
test('P7-I8 rejects widening at write even when no delivery occurs', () => {
  const bad = audienceEntries().map(e => e.seq === 1 ? show(1, { present: [...full.present, { who: 'hans' }] }) : e);
  throws(() => checkAudiences(book(bad), audiences, []), /P7-I8: written audience differs/);
  throws(() => checkAudiences(book(audienceEntries()), { ...audiences, written: audiences.written.slice(1) }, []), /P7-I8: missing or duplicate/);
});
test('P7-I8 only a correction may narrow; a correction cannot add a new audience member', () => {
  const bad = audienceEntries().map(e => e.seq === 3 ? correction(3, unmarked, [1], { entry: 1, to: ['hans'] }) : e);
  throws(() => checkAudiences(book(bad), audiences, []), /P7-I8: narrowing names a new/);
  const fake = audienceEntries().map(e => e.seq === 3 ? { ...e, kind: 'world' } : e);
  throws(() => checkAudiences(book(fake), audiences, []), /P7-I8: narrowing not by correction/);
});
test('P7-I8 rejects a correction carrying marks or including a previously excluded person, even with a permissive contract', () => {
  for (const [replacement, message] of [[narrowed, /P7-I8: correction carries perception marks/], [unmarked, /P7-I8: correction audience differs from cited intersection/]] as const) {
    const bad = audienceEntries().map(e => e.seq === 4 ? correction(4, replacement, [1, 2]) : e);
    const permissive = { ...audiences, written: audiences.written.map(w => w.seq === 4 ? { ...w, audience: replacement } : w) };
    throws(() => checkAudiences(book(bad), permissive, []), message);
  }
});
test('P7-I8 rejects late first release, false withholding, replay of withheld, changed projection and no durable release', () => {
  const b = book(audienceEntries());
  throws(() => checkAudiences(b, audiences, [release('bea', 1, 3)]), /P7-I8: unlawful first-release/);
  throws(() => checkAudiences(b, audiences, [release('bea', 1, 2, 'withheld')]), /P7-I8: unlawful first-release/);
  throws(() => checkAudiences(b, audiences, [release('bea', 1, 3, 'withheld'), send('bea', 1, 5, full)]), /P7-I8: delivery without lawful first release/);
  throws(() => checkAudiences(b, audiences, [release('bea', 1, 2), send('bea', 1, 5, narrowed)]), /P7-I8: released audience changed/);
  throws(() => checkAudiences(b, audiences, [send('bea', 1, 2, full)]), /P7-I8: delivery without lawful first release/);
  throws(() => checkAudiences(b, audiences, [release('alex', 4, 5)]), /P7-I8: unlawful first-release/);
  throws(() => checkAudiences(b, audiences, [release('bea', 1, 2), release('bea', 1, 3, 'withheld')]), /P7-I8: second first-release/);
});
test('P7-I8 crowd handles never become individual witnesses or recipients', () => {
  const entries = frozenCrowdCorrection.entries;
  const expected = { players: frozenCrowdCorrection.players, written: entries.map(e => ({ seq: e.seq, audience: e.audience })) };
  doesNotThrow(() => checkAudiences(book(entries), expected, [release('dan', 3, 4), send('dan', 3, 4, entries[2].audience)]));
  throws(() => checkAudiences(book(entries), expected, [release('dan', 1, 4)]), /P7-I8: unlawful first-release/);
});
test('P7-I8 existing correction vectors agree with independent audience intersections', () => {
  for (const fixture of [markedCorrection, narrowedCorrection, frozenCrowdCorrection, closeCorrection]) {
    const expected = { players: fixture.players, written: fixture.entries.map(e => ({ seq: e.seq, audience: e.audience })) };
    doesNotThrow(() => checkAudiences(book(fixture.entries), expected, []));
  }
  const fixture = closeCorrection;
  const b = book(fixture.entries);
  const expected = { players: fixture.players, written: fixture.entries.map(e => ({ seq: e.seq, audience: e.audience })) };
  doesNotThrow(() => checkAudiences(b, expected, [release('alex', 4, 5), send('alex', 4, 5, fixture.entries[3].audience)]));
  throws(() => checkAudiences(b, expected, [release('alex', 5, 5)]), /P7-I8: unlawful first-release/);
});
test('P7-I8 direct close messages can be narrowed without expanding an aside audience', () => {
  const whisper: Entry = { seq: 1, kind: 'whispered', writer: 'narrator', class: { close: 'alex' }, audience: { present: [{ who: 'lienhart' }] }, payload: { player: 'alex' } };
  const n = { ...correction(2, { present: [{ who: 'lienhart' }] }, [1], { entry: 1, to: [] }), class: { close: 'alex' } };
  const aside: Entry = { seq: 3, kind: 'aside', writer: 'relay', class: { close: 'alex' }, audience: { none: true }, payload: { player: 'alex' } };
  const b = book([whisper, n, aside]);
  const expected = { players, written: [whisper, n, aside].map(e => ({ seq: e.seq, audience: e.audience! })) };
  doesNotThrow(() => checkAudiences(b, expected, [release('alex', 1, 2, 'withheld'), release('alex', 3, 3), send('alex', 3, 3, { none: true })]));
  throws(() => checkAudiences(b, expected, [release('alex', 1, 2)]), /P7-I8: unlawful first-release/);
  throws(() => checkAudiences(b, expected, [release('bea', 3, 3)]), /P7-I8: unlawful first-release/);
});

const erratumRelease = (reader: string, entry: number, trigger: number, asOf: number, decision: 'released' | 'withheld' = 'released'): AudienceObservation =>
  ({ kind: 'erratum-release', reader, entry, trigger, asOf, decision });
const erratumSend = (reader: string, entry: number, trigger: number, asOf: number, payload: unknown = { entry }): AudienceObservation =>
  ({ kind: 'erratum-delivery', reader, entry, trigger, asOf, payload });

// The review's precise scenario, extended to recursive citation and a direct
// narrowing of the original source, not of either correction.
const corrected = [show(1, full), correction(2, unmarked, [1]), correction(3, unmarked, [2]),
  correction(4, unmarked, [1], { entry: 1, to: ['lienhart', 'drinkers'] })];
const correctionContract = { players, written: corrected.map(e => ({ seq: e.seq, audience: e.audience! })) };
test('adopted C: source narrowed before first correction release, with or without previous source disclosure', () => {
  const b = book(corrected);
  for (const prior of [[], [release('bea', 1, 1)]] as const) {
    doesNotThrow(() => checkAudiences(b, correctionContract, [...prior,
      release('bea', 2, 4, 'withheld'), release('bea', 3, 4, 'withheld')]));
    for (const entry of [2, 3]) {
      throws(() => checkAudiences(b, correctionContract, [...prior, release('bea', entry, 4)]), /unlawful first-release/);
    }
  }
  doesNotThrow(() => checkAudiences(b, correctionContract, [release('alex', 2, 4), release('alex', 3, 4)]));
  // A correction already released is not recalled even if a cited source narrows.
  doesNotThrow(() => checkAudiences(b, correctionContract, [
    release('bea', 1, 1), release('bea', 2, 2), release('bea', 3, 3),
    send('bea', 2, 4, unmarked), send('bea', 3, 4, unmarked),
  ]));
});
test('C plus erratum: a durable prior release (even lost) qualifies; never tell unexposed readers', () => {
  const b = book(corrected);
  const prior = [release('bea', 1, 1)];
  const notice = erratumRelease('bea', 1, 4, 4);
  const page = erratumSend('bea', 1, 4, 4);
  doesNotThrow(() => checkAudiences(b, correctionContract, [...prior, notice, page, page]));
  doesNotThrow(() => checkAudiences(b, correctionContract, [erratumRelease('bea', 1, 4, 4, 'withheld')]));
  throws(() => checkAudiences(b, correctionContract, [notice]), /unlawful erratum release/);
  throws(() => checkAudiences(b, correctionContract, [...prior, erratumRelease('bea', 1, 4, 4, 'withheld')]), /unlawful erratum release/);
  throws(() => checkAudiences(b, correctionContract, [...prior, page]), /erratum delivery without/);
  throws(() => checkAudiences(b, correctionContract, [...prior, notice, notice]), /second first erratum/);
  for (const payload of [{ entry: 2 }, { entry: 1, correction: 2 }, { entry: 1, text: 'hidden' }, { entry: 1, audience: full }]) {
    throws(() => checkAudiences(b, correctionContract, [...prior, notice, erratumSend('bea', 1, 4, 4, payload)]), /erratum reveals more/);
  }
  throws(() => checkAudiences(b, correctionContract, [release('alex', 1, 1), erratumRelease('alex', 1, 4, 4)]), /not a direct book erratum/);
  throws(() => checkAudiences(b, correctionContract, [release('bea', 2, 2), erratumRelease('bea', 2, 4, 4)]), /not a direct book erratum/);
});

test('P7-I8 narrowing target is a citation even if omitted from concerns and envelope', () => {
  const privateAudience = { present: [{ who: 'lienhart' }] } as const;
  const sources = [show(1, unmarked), show(2, privateAudience)];
  const entry = correction(3, privateAudience, [1, 2], { entry: 2, to: [] });
  const malformed = { ...entry, cites: [1], payload: { ...entry.payload, concerns: [1] } };
  const widened = { ...malformed, audience: unmarked };
  const check = (last: Entry) => checkAudiences(book([...sources, last]), {
    players, written: [...sources, last].map(e => ({ seq: e.seq, audience: e.audience! })),
  }, []);
  doesNotThrow(() => check(entry));
  throws(() => check(widened), /P7-I8: correction audience differs from cited intersection/);
});

test('P7-I8 every typed fact citation binds written audience and recursive first release', () => {
  const privateAudience = { present: [{ who: 'lienhart' }] } as const;
  const sources = [show(1, unmarked), show(2, privateAudience)];
  const fact = { shape: 'a bond', fields: { bearer: 'lienhart' }, cites: [2] };
  const entry: Entry = { ...correction(3, privateAudience, [1, 2]),
    payload: { does: 'amend', concerns: [1, 2], writes: [fact] } };
  const missing = { ...entry, cites: [1], payload: { ...entry.payload, concerns: [1] } };
  const widened = { ...missing, audience: unmarked };
  const check = (last: Entry, prefix = sources) => checkAudiences(book([...prefix, last]), {
    players, written: [...prefix, last].map(e => ({ seq: e.seq, audience: e.audience! })),
  }, []);
  doesNotThrow(() => check(entry));
  throws(() => check(widened), /P7-I8: correction audience differs from cited intersection/);
  // Equal audiences alone do not give a reader a sealed source.
  const sealed = [show(1, unmarked), { ...show(2, unmarked), class: 'sealed' }];
  const leaked = { ...missing, audience: unmarked };
  const b = book([...sealed, leaked]);
  const obligations = { players, written: [...sealed, leaked].map(e => ({ seq: e.seq, audience: e.audience! })) };
  doesNotThrow(() => checkAudiences(b, obligations, [release('alex', 3, 3, 'withheld')]));
  throws(() => checkAudiences(b, obligations, [release('alex', 3, 3)]), /P7-I8: unlawful first-release/);
});
