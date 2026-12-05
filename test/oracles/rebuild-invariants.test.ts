import { createHash } from 'node:crypto';
import { deepStrictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ChainReader } from '../../src/core/book.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import type { StoredEntry } from '../../src/core/ports/store.ts';
import { checkRebuild, operationalIdentities, type RebuildInput, type RebuildProbe, type RebuildObligations, type HeldRebuild } from './rebuild-invariants.ts';

const run = { generation: 1, key: '["a finding","cup"]', n: 1, life: 1 };
const input: RebuildInput = {
  genesis: '{"campaign":"synthetic"}', release: 'r1', entries: [],
  ledger: [
    { kind: 'admission', token: 'settled-token-001' },
    { kind: 'receipt', token: 'settled-token-001', reply: { refused: 'no-warrant' } },
    { kind: 'admission', token: 'ledger-only-token-002' },
    { kind: 'wait opened', token: 'ledger-only-token-002', deadline: 'ledger-only-deadline' },
    { kind: 'run started', run },
    { kind: 'released', reader: { party: 'table', player: 'alex' }, withheld: [{ at: 1, n: 0 }] },
  ],
};
// Scripted obligations, not read back from either implementation. This is a synthetic
// interface control: actual world records, candidate streams and receipts are bound later.
const expected: RebuildObligations = {
  world: { records: [], chain: 'empty', candidates: ['one', 'two'] },
  operational: { requests: ['ledger-only-token-002'], waits: ['ledger-only-token-002'], runs: [run] },
  released: ['two'],
  replies: { 'settled-token-001': { refused: 'no-warrant' } },
  modelDeliveries: [{ passage: 'two' }],
  ledgerCanaries: ['ledger-only-token-002', 'ledger-only-deadline'],
};
const held: HeldRebuild = structuredClone(expected);
const probe: RebuildProbe = {
  world: () => ({ records: [], chain: 'empty', candidates: ['one', 'two'] }),
  operational: x => operationalIdentities(x.ledger),
  released: x => x.ledger.some(r => r.kind === 'released') ? ['two'] : [],
  reply: (x, token) => x.ledger.find(r => r.kind === 'receipt' && r.token === token)?.reply,
};
test('P7-I11/P8-I3: independently specified book, operational, release and reply views', () => {
  checkRebuild(input, held, probe, expected);
  deepStrictEqual(operationalIdentities([...input.ledger,
    { kind: 'wait settled', token: 'ledger-only-token-002' },
    { kind: 'receipt', token: 'ledger-only-token-002' },
    { kind: 'run ended', run },
    { kind: 'run started', run: { ...run, life: 2 } },
  ]), { requests: [], waits: [], runs: [{ ...run, life: 2 }] });
});
test('P8-I3: identical book, distinct release history and operational state', () => {
  const noLedger: RebuildInput = { ...input, ledger: [] };
  const second = { ...expected, operational: { requests: [], waits: [], runs: [] }, released: [], replies: {}, modelDeliveries: [] };
  checkRebuild(noLedger, second, probe, second);
});
for (const [name, change, error] of [
  ['stale held world', { world: {} }, /P7-I11: held world/],
  ['stale operational state', { operational: {} }, /P7-I11: held operational/],
  ['withheld event leaks', { released: ['one', 'two'] }, /P8-I3: held released/],
  ['receipt changes', { replies: { 'settled-token-001': 'new answer' } }, /P8-I3: held replies/],
  ['nested ledger secret', { modelDeliveries: [{ nested: [{ value: 'ledger-only-deadline' }] }] }, /P8-I3: ledger-only/],
  ['whole ledger record', { modelDeliveries: [{ nested: { position: {}, kind: 'receipt' } }] }, /P8-I3: ledger record/],
] as const) {
  test('broken rebuild control: ' + name, () => throws(() => checkRebuild(input, { ...held, ...change }, probe, expected), error));
}
test('broken rebuild: ledger changes world or candidate stream', () => {
  throws(() => checkRebuild(input, held, { ...probe, world: x => 'ledger' in x ? { ...expected.world as object, candidates: ['two'] } : expected.world }, expected), /P8-I3: world rebuilt with ledger/);
});
test('broken rebuild: stale cache even when held and rebuilt agree', () => {
  throws(() => checkRebuild(input, { ...held, world: {} }, { ...probe, world: () => ({}) }, expected), /P7-I11/);
});
test('broken rebuild: omission, wrong receipt reconstruction, wrong operational fold', () => {
  throws(() => checkRebuild(input, held, probe, { ...expected, replies: {} }), /receipt obligation/);
  throws(() => checkRebuild(input, held, { ...probe, reply: () => null }, expected), /reply rebuilt/);
  throws(() => checkRebuild(input, held, { ...probe, operational: () => null }, expected), /rebuilt operational/);
  throws(() => checkRebuild(input, held, { ...probe, released: () => ['one'] }, expected), /rebuilt released/);
});

// The available M1 chain mechanism: actual incremental reader versus a fresh
// reader of the independent Python book vectors, at EVERY prefix. Hash expectation
// is Node crypto over the durable entry bytes, not the engine's chain implementation.
const { book } = JSON.parse(readFileSync(new URL('../vectors/book/vectors.json', import.meta.url), 'utf8')) as {
  book: { genesis: string; entries: StoredEntry[] };
};
const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
test('P7-I11 real M1 chain view: all prefixes, fresh and incrementally held', () => {
  const kept = new ChainReader(book.genesis, schemas);
  for (let i = 0; i <= book.entries.length; i++) {
    const actual = kept.read(i === 0 ? [] : [book.entries[i - 1]!]);
    const head = { seq: i, digest: createHash('sha256').update(i === 0 ? book.genesis : book.entries[i - 1]!.text).digest('hex') };
    const wanted = { match: true, head };
    deepStrictEqual(actual, wanted);
    deepStrictEqual(new ChainReader(book.genesis, schemas).read(book.entries.slice(0, i)), wanted);
  }
});
