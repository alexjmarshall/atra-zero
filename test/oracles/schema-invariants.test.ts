import { deepStrictEqual, doesNotThrow, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import { SchemaInvariant, checkSchemaBoundary, checkSchemaHistory, type SchemaBoundary, type SchemaBoundaryObligation } from './schema-invariants.ts';
import { checkSchemaSamples, sampleExport, sampleSource } from './sample-vectors.ts';

const oracle = new SchemaInvariant(), ns = 'urn:atra:zero:';
const sample = (id: string, name?: string): Record<string, unknown> => {
  const s = sampleExport.samples.find(x => x.sid === ns + id && x.expect && (name === undefined || x.name === name));
  if (!s) throw new Error('missing independent sample ' + id + ' ' + name);
  return structuredClone(s.instance) as Record<string, unknown>;
};
const entry = (seq: number, kind: string, payload: unknown, extras: Record<string, unknown> = {}) => ({
  seq, batch: seq, kind, writer: 'engine', class: 'sealed', audience: { none: true },
  prev: '0'.repeat(64), fiction: { day: '1495-09-22', minute: 1140 },
  written: '2026-11-29T22:00:00Z', payload, ...extras,
});
type Entry = ReturnType<typeof entry>;
const commit = (n: number, entries: readonly Entry[], records: readonly unknown[] = []): StoredCommit => ({
  commit: n, row: { text: '{}' }, entries: entries.map(e => ({ seq: e.seq, text: JSON.stringify(e) })),
  records: records.map(r => ({ text: JSON.stringify(r) })),
});
const call = (fields: unknown = sample('interface:choose:call')) => entry(1, 'call', { verb: 'choose', fields }, { writer: 'narrator', key: 'choose:script' });
const returned = entry(2, 'return', { verb: 'choose', part: 'drawn', fields: sample('interface:choose:drawn') }, { batch: 1, audience: { present: [{ who: 'kirchner' }] } });
const refused = entry(2, 'return', { verb: 'choose', part: 'refused', fields: {}, refused: { why: 'bad-fields', stands_if: 'Supply a person.' } }, { batch: 1 });
const death = sample('record:death', 'a death');
const deathView = sample('record:death', "a death's view, with its id (Part 1, section 22)");
const session = entry(3, 'world', { what: 'session', fields: { session: 1, players: ['alex'] } }, { class: 'patent' });
const prepared = entry(4, 'prepared', { what: 'death', record: death }, { writer: 'preparer' });
const receipt = { position: { commit: 1, at: 2, n: 0 }, kind: 'receipt', token: 'narrator-00000001',
  generation: 1, as_of: 2, answer: 'wrote', batches: [1] };
const held = { purse: sample('record:purse'), death: deathView };
const views = { purse: ns + 'record:purse', death: ns + 'record:death' };
const good = [commit(1, [call(), returned], [receipt]), commit(2, [session]), commit(3, [prepared])];
const boundary = (commits: readonly StoredCommit[], values: Readonly<Record<string, unknown>> = held): SchemaBoundary =>
  ({ id: 'observed', commits, views: values });
const check = (commits: readonly StoredCommit[], values: Readonly<Record<string, unknown>> = held): void =>
  checkSchemaBoundary(oracle, boundary(commits, values), { id: 'observed', commit: commits.length, views });
test('P9-I1 independent schema source matches adopted bundle and all Python verdicts', () => {
  const bundle = JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8'));
  strictEqual(bundle.source.commit, sampleSource.commit);
  deepStrictEqual(bundle.schemas, sampleExport.schemas);
  checkSchemaSamples(oracle);
});
test('P9-I1 valid envelope, call, return, world, prepared, ledger and held record schemas', () => {
  doesNotThrow(() => check(good));
  doesNotThrow(() => check([commit(1, [entry(1, 'world', { what: 'carried-move', fields: sample('episode:carried-move') })])]));
  doesNotThrow(() => check([commit(1, [entry(1, 'return', { verb: 'ask', part: 'registered', fields: sample('record:place') })])]));
});
test('P9-I1 malformed call is lawful only in its actual two-entry matching refusal batch', () => {
  const malformed = call({});
  doesNotThrow(() => check([commit(1, [malformed, refused])]));
  throws(() => check([commit(1, [malformed, returned])]), /malformed call without/);
  throws(() => check([commit(1, [malformed])]), /malformed call without/);
  throws(() => check([commit(1, [malformed, { ...refused, payload: { ...(refused.payload as object), verb: 'enter' } }])]), /malformed call without/);
  throws(() => check([commit(1, [malformed, refused, session])]), /malformed call without/);
  throws(() => check([commit(1, [malformed, { ...refused, batch: 2 }])]), /malformed call without/);
  throws(() => check([commit(1, [malformed, { ...refused, payload: { ...(refused.payload as object), refused: {} } }])]), /book:entry/);
  throws(() => check([commit(1, [malformed, { ...refused, class: 'patent' }])]), /malformed call without/);
});
test('P9-I1 fails broken envelope, malformed known payload and unknown dispatch even when generic payload is valid', () => {
  throws(() => check([commit(1, [{ ...session, prev: 'invalid' }])]), /book:entry/);
  throws(() => check([commit(1, [{ ...session, payload: { what: 'session', fields: { session: 0, players: [] } } }])]), /world fields/);
  // A schema exists for purse, but it is not a world dispatch row.
  throws(() => check([commit(1, [{ ...session, payload: { what: 'purse', fields: held.purse } }])]), /missing world dispatch/);
  throws(() => check([commit(1, [{ ...returned, payload: { verb: 'choose', part: 'drawn', fields: {} } }])]), /return fields/);
  throws(() => check([commit(1, [{ ...returned, payload: { verb: 'ask', part: 'drawn', fields: sample('interface:choose:drawn') } }])]), /missing return dispatch/);
  throws(() => check([commit(1, [{ ...prepared, payload: { what: 'death', record: {} } }])]), /prepared record/);
  throws(() => check([commit(1, [{ ...prepared, payload: { what: 'death', record: deathView } }])]), /prepared record/);
  throws(() => check([commit(1, [entry(1, 'world', { what: 'death', fields: deathView })])]), /death id supplied/);
});
test('P9-I1 ledger union and held records fail independently of a valid book', () => {
  throws(() => check([commit(1, [call(), returned], [{ ...receipt, batches: [] }])]), /ledger record/);
  throws(() => check([commit(1, [], [{ ...receipt, kind: 'not-a-ledger-kind' }])]), /ledger record/);
  throws(() => check(good, { ...held, purse: { owner: 'alex', stores: [{ at: 'pocket', coins: [{ coin: 'gulden', count: -1 }] }] } }), /held view purse/);
  throws(() => check(good, { ...held, death }), /computed id/);
  throws(() => check(good, { purse: held.purse }), /missing or extraneous held view/);
  throws(() => check(good, { ...held, unknown: {} }), /missing or extraneous held view/);
  throws(() => checkSchemaBoundary(oracle, boundary(good), { id: 'observed', commit: 3, views: { ...views, purse: ns + 'record:no-such-kind' } }), /missing schema/);
});
test('P9-I1 checks every boundary and separately named restart, including earlier corrupt held view', () => {
  const expected: SchemaBoundaryObligation[] = [
    { id: 'initial', commit: 0, views: {} },
    { id: 'first', commit: 1, views },
    { id: 'restart', commit: 1, views },
    { id: 'second', commit: 2, views },
    { id: 'third', commit: 3, views },
  ];
  const actual: SchemaBoundary[] = expected.map(o => ({ id: o.id, commits: good.slice(0, o.commit), views: o.commit === 0 ? {} : held }));
  doesNotThrow(() => checkSchemaHistory(oracle, 3, actual, expected));
  throws(() => checkSchemaHistory(oracle, 3, actual.filter(x => x.id !== 'restart'), expected), /missing or extraneous boundary/);
  const noSecond = expected.filter(x => x.id !== 'second');
  throws(() => checkSchemaHistory(oracle, 3, actual.filter(x => x.id !== 'second'), noSecond), /missing boundary at commit 2/);
  throws(() => checkSchemaHistory(oracle, 3, actual.map(o => o.id === 'restart' ? { ...o, views: { ...held, purse: {} } } : o), expected), /held view purse/);
});
test('P9-I1 adopted erratum page is a closed held view: no secret text or correction', () => {
  const page = { generation: 1, watermark: 4, events: [{ event: { generation: 1, stream: 'book', at: 4, n: 1, kind: 'erratum', entry: 1 } }] };
  const expected = { id: 'observed', commit: 0, views: { book: ns + 'knowledge:book' } };
  doesNotThrow(() => checkSchemaBoundary(oracle, boundary([], { book: page }), expected));
  throws(() => checkSchemaBoundary(oracle, boundary([], { book: { ...page, events: [{ ...page.events[0], text: 'secret' }] } }), expected), /held view book/);
});
