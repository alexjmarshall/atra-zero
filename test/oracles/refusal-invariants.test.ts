import { deepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as ts from 'typescript';
import { anchorSession, campaignGenesis, createCampaign, createPlayCampaign, openActive, openGeneration, restoreFromCopy, takeCheckedCopy } from '../../src/adapters/node/generations.ts';
import { GenesisRefused } from '../../src/core/genesis.ts';
import { ConformanceGenesis } from '../../src/conformance/genesis.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import { checkRefusal, checkRejectedIngress, checkPlaySourceSeparation, checkRequestInvalidRemedy, forcingMutations, type RefusalObligation, type RefusalObservation } from './refusal-invariants.ts';

const token = 'oracle-refusal-token-01', sender = { party: 'narrator', campaign: 'p05' };
const call = { verb: 'enter', fields: { cites: [1] } };
const refused = { verb: 'enter', part: 'refused', fields: {}, refused: { why: 'no-warrant', stands_if: 'Cite an earlier warrant.' } };
const obligation: RefusalObligation = { token, generation: 1, sender, operation: 'call', payload: call, reply: refused, book: { call, refusal: refused } };
const state = { purses: { lienhart: 9 }, draft: 'I agree.', said: [], occasion: 'unbegun', moment: 600 };
function fixture(expected: RefusalObligation): RefusalObservation {
  const entries = expected.book ? [
    { seq: 1, text: JSON.stringify({ seq: 1, batch: 1, request: token, kind: 'call', writer: 'narrator', payload: expected.book.call }) },
    { seq: 2, text: JSON.stringify({ seq: 2, batch: 1, kind: 'return', writer: 'engine', payload: expected.book.refusal }) },
  ] : [];
  const ledger = [
    { kind: 'admission', token, generation: 1, sender: expected.sender, operation: expected.operation, request: expected.payload },
    { kind: 'receipt', token, generation: 1, ...(expected.book ? { answer: 'wrote', batches: [1] } : { answer: 'refused', reply: expected.reply }) },
    ...(expected.administrative ?? []),
  ];
  const commits: StoredCommit[] = [{ commit: 1, row: { text: '{}' }, entries, records: ledger.map(r => ({ text: JSON.stringify(r) })) }];
  const reply = expected.sender.party === 'relay' || expected.sender.party === 'steward'
    ? { token, generation: 1, answer: 'refused', ...(expected.reply as object) }
    : expected.reply;
  return { before: { commits: [], state }, after: { commits, state }, reply,
    afterReplay: { commits: structuredClone(commits), state: structuredClone(state) }, replay: reply };
}
test('P7-I12 narrator refusal: exactly call/refusal, unchanged state and idempotent token', () => {
  checkRefusal(fixture(obligation), obligation);
});
const submission: RefusalObligation = { token, generation: 1, sender: { party: 'preparer', campaign: 'p05' }, operation: 'submission',
  payload: { items: [{ what: 'bond' }] }, reply: { refused: [{ code: 'no-warrant', path: '/items/0', stands_if: 'Cite an entry.' }] } };
const relay: RefusalObligation = { ...submission, sender: { party: 'relay', campaign: 'p05', player: 'alex' }, operation: 'message',
  payload: { text: 'malformed quotation' }, reply: { refused: [{ code: 'quotation-malformed', path: '/text', stands_if: 'Close the quotation.' }] } };
test('P7-I12 preparer and relay refusals: durable ledger-only answer, nothing in book', () => {
  checkRefusal(fixture(submission), submission);
  checkRefusal(fixture(relay), relay);
  const f = fixture(relay);
  throws(() => checkRefusal({ ...f, reply: relay.reply }, relay), /wrong refusal answer/);
  throws(() => checkRefusal({ ...f, replay: { ...(f.replay as object), position: 1 } }, relay), /same token changes refusal/);
});
test('P7-I12 refusal gold is lawful by adopted shape; malformed gold cannot make a false positive', () => {
  const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
  strictEqual(schemas.validate('urn:atra:zero:book:refusal', refused.refused).valid, true);
  for (const expected of [submission, relay]) strictEqual(schemas.validate('urn:atra:zero:preparer:refusals', expected.reply as never).valid, true);
  for (const bad of [
    { code: 'no-warrant' }, { why: 'no-warrant' }, { why: 1, stands_if: 'Cite.' },
    { why: 'no-warrant', stands_if: 'Cite.', rule: 1 }, { why: 'no-warrant', stands_if: 'Cite.', extra: true },
  ]) {
    const wrong = { ...refused, refused: bad };
    const gold = { ...obligation, reply: wrong, book: { call, refusal: wrong } };
    throws(() => checkRefusal(fixture(gold), gold), /book refusal shape/);
  }
  const withRule = { ...refused, refused: { ...refused.refused, rule: 'Part 1, section 9' } };
  const lawful = { ...obligation, reply: withRule, book: { call, refusal: withRule } };
  checkRefusal(fixture(lawful), lawful);
  for (const bad of [
    [{ code: 'no-warrant', path: '/items/0', remedy: 'Cite.' }],
    { code: 'quotation-malformed' }, { refused: [] }, { refused: [{ code: 'no-warrant', path: '/items/0' }] },
    { refused: [{ code: 'no warrant', path: '/items/0', stands_if: 'Cite.' }] },
    { refused: [{ code: 'no-warrant', path: 1, stands_if: 'Cite.' }] },
    { refused: [{ code: 'no-warrant', path: '/items/0', stands_if: 'Cite.', extra: true }] },
    { refused: [{ code: 'no-warrant', path: '/items/0', stands_if: 'Cite.' }], extra: true },
  ]) {
    const gold = { ...submission, reply: bad };
    throws(() => checkRefusal(fixture(gold), gold), /ledger refusal shape/);
  }
});
test('P7-I12 broken controls: partial effect, extra speech, missing admission, wrong receipt, replay write', () => {
  const f = fixture(obligation);
  const c = f.after.commits[0]!;
  const alter = (changed: StoredCommit): RefusalObservation => ({ ...f, after: { ...f.after, commits: [changed] } });
  throws(() => checkRefusal({ ...f, after: { ...f.after, state: { ...state, draft: '' } } }, obligation), /changes world/);
  throws(() => checkRefusal(alter({ ...c, entries: [...c.entries, { seq: 3, text: '{"kind":"speech"}' }] }), obligation), /exactly two/);
  throws(() => checkRefusal(alter({ ...c, records: c.records.slice(1) }), obligation), /atomic/);
  throws(() => checkRefusal(alter({ ...c, records: [c.records[0]!, { text: JSON.stringify({ ...JSON.parse(c.records[1]!.text), batches: [2] }) }] }), obligation), /wrong refusal batch/);
  throws(() => checkRefusal({ ...f, replay: { code: 'another' } }, obligation), /changes refusal/);
  throws(() => checkRefusal({ ...f, afterReplay: { ...f.afterReplay, commits: [...f.afterReplay.commits, c] } }, obligation), /again/);
  const p = fixture(submission), pc = p.after.commits[0]!;
  throws(() => checkRefusal({ ...p, after: { ...p.after, commits: [{ ...pc, entries: c.entries }] } }, submission), /writes book entries/);
});
test('P7-I13 nested forcing mutations and deliberately broken ingress controls', () => {
  const body = { items: [{ fields: { citations: [1] } }], text: 'forcing is only a word here' };
  const variants = forcingMutations(body);
  strictEqual(variants.length, 3);
  strictEqual(Object.hasOwn(body, 'forcing'), false);
  for (const variant of variants) ok(JSON.stringify(variant).includes('"forcing":'));
  // Observation-checker self-test, not real-route execution.
  checkRejectedIngress({ admitted: false, before: state, after: structuredClone(state) });
  throws(() => checkRejectedIngress({ admitted: true, before: state, after: state }), /admitted/);
  throws(() => checkRejectedIngress({ admitted: false, before: state, after: {} }), /changed state/);
});

test('P7-I13 M1 non-conformance source inventory excludes forcing module dependencies', () => {
  const root = new URL('../../src/', import.meta.url);
  const imported = (source: string): string[] => ts.preProcessFile(source, true, true).importedFiles.map(f => f.fileName);
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'));
  ok(files.length > 10);
  checkPlaySourceSeparation(Object.fromEntries(files.map(file => [file, imported(readFileSync(new URL(file.replaceAll('\\', '/'), root), 'utf8'))])));
  const goodImports = { 'core/use.ts': imported("import { draw } from './draw.ts';"), 'conformance/test.ts': imported("import './genesis.ts';") };
  checkPlaySourceSeparation(goodImports);
  for (const source of [
    "import '../conformance/genesis.ts';",
    "export { ConformanceGenesis } from '../conformance/genesis.ts';",
    "const module = import('../conformance/genesis.ts');",
  ]) {
    const refs = imported(source);
    ok(refs.includes('../conformance/genesis.ts'), 'the inventory detects the broken dependency');
    throws(() => checkPlaySourceSeparation({ ...goodImports, 'core/broken.ts': refs }), /includes conformance dependency/);
  }
});

// Real M1 play entry points: each bad input is rejected before any change to
// persistent campaign bytes, not just before a new directory appears.
const seed = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('hex');
const key = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 32)).toString('hex');
const good = { seed: 'ab'.repeat(32), confessional_key: 'cd'.repeat(32) };
const forcing = { draws: [{ key: ['z1', 'account'], number: 0 }] };
const bad = [
  { ...good, conformance: true }, { ...good, forcing }, { ...good, conformance: true, forcing },
  ...[false, null, 'yes', 0, [], {}].map(conformance => ({ ...good, conformance })),
  { ...good, forcing: null }, { ...good, other: [{ nested: { forcing } }] },
  { ...good, seed }, { ...good, confessional_key: key }, { seed: key, confessional_key: seed },
  { seed, confessional_key: key, conformance: true, forcing },
];
function snapshot(root: string): Record<string, string> {
  return Object.fromEntries(readdirSync(root, { recursive: true, encoding: 'utf8' }).sort().map(name => {
    const path = join(root, name);
    return [name, statSync(path).isDirectory() ? 'directory' : createHash('sha256').update(readFileSync(path)).digest('hex')];
  }));
}
test('P7-I13 actual M1 offered genesis, all six supplied-record routes; persistent bytes unchanged', async () => {
  const base = mkdtempSync(join(tmpdir(), 'atra-refusal-oracle-'));
  try {
    const root = join(base, 'play');
    const genesis = JSON.stringify(good);
    createCampaign(root, genesis);
    const copy = await takeCheckedCopy(root, genesis, 0);
    const before = snapshot(root);
    for (const record of bad) {
      const raw = JSON.stringify(record);
      throws(() => createCampaign(join(base, 'forbidden'), raw), GenesisRefused);
      strictEqual(existsSync(join(base, 'forbidden')), false);
      await rejects(openActive(root, raw), GenesisRefused);
      await rejects(openGeneration(root, raw, 1), GenesisRefused);
      await rejects(takeCheckedCopy(root, raw, 0), GenesisRefused);
      await rejects(restoreFromCopy(root, raw, copy), GenesisRefused);
      await rejects(anchorSession(root, raw, 1, 1), GenesisRefused);
      deepStrictEqual(snapshot(root), before);
    }
  } finally { rmSync(base, { recursive: true, force: true }); }
});
test('P7-I13 actual loading without supplied genesis rejects a stored conformance campaign; fresh play secrets differ', async () => {
  const base = mkdtempSync(join(tmpdir(), 'atra-refusal-load-'));
  try {
    const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
    const root = join(base, 'conformance');
    const marked = new ConformanceGenesis(JSON.stringify({ seed, confessional_key: key, conformance: true, forcing }), schemas);
    createCampaign(root, marked);
    await rejects(campaignGenesis(root), GenesisRefused);
    // A lawful positive: the same shared platform opens the admitted conformance
    // object, while play loads only a fresh record.
    (await openActive(root, marked)).close();
    const a = createPlayCampaign(join(base, 'one')), b = createPlayCampaign(join(base, 'two'));
    ok(a !== b);
    for (const text of [a, b]) {
      const record = JSON.parse(text) as { seed: string; confessional_key: string };
      ok(record.seed !== record.confessional_key && ![seed, key].includes(record.seed) && ![seed, key].includes(record.confessional_key));
    }
    strictEqual(await campaignGenesis(join(base, 'one')), a);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('M1.24ozn schema remedy: repair and fresh submission, not frozen words', () => {
  for (const words of [
    'The payload corrected and submitted as a new item',
    'A fresh request with a valid payload.',
    'Repair the malformed fields and send it under a fresh token.',
    'The correction mended and submitted as a new item',
    'A new submission conforming to its schema',
    'Fix the message and submit a new request.',
  ]) strictEqual(checkRequestInvalidRemedy(words), words);
  for (const words of [
    null, '', 'Try again.', 'Correct the payload.', 'Submit as a new item.',
    'Correct the payload and resend using the original token.',
    'Do not correct the payload; submit as a new item.',
    'Submit as a new item without correcting the payload.',
    'A fresh item with an unchanged payload.',
    'Correct the payload as a new item but keep the old token.',
  ]) throws(() => checkRequestInvalidRemedy(words), /P7-I12/);
});
