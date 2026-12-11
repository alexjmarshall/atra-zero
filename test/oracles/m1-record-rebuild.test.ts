// M1.24op: actual records/cache and ledger rebuild at an M1 B13/B20 desk.
// Part 1 §§6,10,13,14,22; Part 7 §7; Part 8 §§4,5,11,15,19,37,42; Part 9 I1.
// A scripted prepared entry supplies the initial record; registration, the full
// opening, model deliveries and restored generations are NOT exercised here.
import { deepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { extractNarrowings, type BookEntry } from '../../src/core/audience.ts';
import { ChainReader } from '../../src/core/book.ts';
import { correctionOperation, type CorrectionBook } from '../../src/core/corrections.ts';
import { playSecrets } from '../../src/core/genesis.ts';
import type { Receipt } from '../../src/core/ledger.ts';
import { LedgerFold, type LedgerState } from '../../src/core/ledger-fold.ts';
import type { Store, StoredCommit, StoredEntry } from '../../src/core/ports/store.ts';
import type { Answer } from '../../src/core/ports/transport.ts';
import { buildRecordsView, cachedRecordsView, lookupRecord, type RecordsView } from '../../src/core/records.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { ViewCache } from '../../src/core/views.ts';
import { BookWriter, type WriteOrder } from '../../src/core/writer.ts';
import { checkRebuild, type HeldRebuild, type RebuildInput, type RebuildObligations, type RebuildProbe } from './rebuild-invariants.ts';
import { checkSchemaBoundary, SchemaInvariant, type SchemaBoundaryObligation } from './schema-invariants.ts';
import { canonical } from './written-ack-vectors.ts';
import { checkM1StatePrefix, m1StateAudit, readStatePrefix, type M1StateObservation, type M1StateContract, type M1StateBoundaryIdentity } from './m1-invariant-gate.ts';
import { InvariantFailure } from './book-invariants.ts';
import { checkNotInBookRemedy, checkRefusal } from './refusal-invariants.ts';
import { refusalRemedyPlaceholder, type TrafficObligations, type SendObligation } from './durability-invariants.ts';
import type { DurablePrefixContract, TrafficPrefixContract } from './m1-boundary-invariants.ts';
import type { Boundary, Checkpoint, Ports, Schedule } from '../support/harness.ts';
import { play, rehearse, faulted, type ActualScenario } from '../support/harness-runs.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = canonical({ seed: 'ab'.repeat(32), confessional_key: 'cd'.repeat(32) });
const release = 'm1-record-fixture';
const day = { day: '1495-09-16' };
const written = '2026-12-08T02:53:00Z';
const steward = { party: 'steward', campaign: 'p05' } as const;
const invalid = 'record-rebuild-token-b20';
const amendment = 'record-rebuild-token-b13';
const reason = 'Entered in error.';
const death = { who: 'hans', when: { day: '1495-09-15' }, where: 'strasbourg',
  how: 'of-sickness', body: 'carried-home', writer: 1 } as const;
const correction = { does: 'amend', concerns: [1], speaks_of: day, text: reason, voids: [{ record: '1', why: reason }] };
const refusedPayload = { ...correction, voids: [{ record: '99', why: reason }] };
const send = (token: string, payload: unknown) => ({ sender: steward, generation: 1, token, operation: 'correction', payload: canonical(payload) });
const status = (token: string) => ({ sender: steward, generation: 1, token });
const decode = (answer: Answer): unknown => {
  if (answer.kind !== 'reply') throw new Error('expected durable reply');
  const value: unknown = JSON.parse(answer.body);
  strictEqual(answer.body, canonical(value));
  return value;
};
const entriesOf = (cs: readonly StoredCommit[]) => cs.flatMap(c => c.entries);
const parse = (es: readonly StoredEntry[]) => es.map(e => JSON.parse(e.text) as BookEntry);
const foldOf = (cs: readonly StoredCommit[]) => {
  const fold = new LedgerFold(schemas);
  for (const c of cs) deepStrictEqual(fold.take(c), [], 'fresh fold accepts durable commit ' + c.commit);
  return fold;
};
function bookFor(entries: readonly BookEntry[], records: () => RecordsView): CorrectionBook {
  return {
    entry: seq => entries.find(e => e.seq === seq),
    hasRecord: id => lookupRecord(records(), id) !== undefined,
    narrowings: () => extractNarrowings(entries),
    scene: () => null,
    asAt: receipt => {
      const prefix = entries.filter(e => e.seq <= receipt.as_of);
      return { steward: { role: 'steward' },
        options: { narrowings: extractNarrowings(prefix), lookupEntry: seq => prefix.find(e => e.seq === seq) } };
    },
  };
}
function operational(s: LedgerState) {
  return {
    commit: s.commit, seq: s.seq, generation: s.generation, life: s.life, opened: s.opened,
    requests: [...s.requests].map(([token, r]) => ({ token, batches: [...r.batches],
      answer: r.receipt?.answer, as_of: r.receipt?.as_of, position: r.receipt?.position })),
    occasions: [...s.occasions], frontiers: [...s.frontiers], notices: [...s.notices], tails: [...s.tails],
  };
}
async function read(store: Store) {
  const { commit } = await store.head();
  return commit === 0 ? [] : await store.commits(1, commit);
}
async function acquire(store: Store, openWriter: Ports['openWriter'] = open => open(store)) {
  const writer = await openWriter(writerStore => BookWriter.open({ store: writerStore, schemas, secrets: playSecrets(genesis) }));
  const before = await read(store);
  const fold = foldOf(before);
  const stored = entriesOf(before);
  const entries = parse(stored);
  const cache = new ViewCache<RecordsView>();
  let held = cachedRecordsView(cache, { generation: 1, lastSeq: stored.length, release }, stored, { schemas }).value;
  const book = bookFor(entries, () => held);
  const watched = { write: async (order: WriteOrder) => {
    const result = await writer.write(order);
    const [c] = await store.commits(result.commit, result.commit);
    deepStrictEqual(fold.take(c!), []);
    stored.push(...c!.entries);
    entries.push(...parse(c!.entries));
    held = cachedRecordsView(cache, { generation: 1, lastSeq: result.head.seq, release }, stored, { schemas }).value;
    return result;
  } };
  const desk = new RequestDesk({ writer: watched, generation: () => 1,
    operations: new Map([['correction', correctionOperation({ schemas, book, written: () => written })]]) });
  desk.seed(fold.state);
  return { writer, fold, watched, desk, held: () => held };
}

// Independent script, not read from the view or a clean engine result. The
// record starts at entry 1, its withdrawal at entry 2, with a ledger-only
// refusal between them. A sealed correction has no permitted batch for a
// steward playing nobody and with no opening.
const worldRecords = (commit: number) => ({
  lastSeq: commit === 0 ? 0 : commit < 3 ? 1 : 2,
  people: {}, households: {}, places: {}, communities: {}, things: {}, affairs: {},
  datedEntries: {}, unknowns: {}, bonds: {},
  deaths: commit === 0 ? {} : { '1': { kind: 'death', key: '1', seq: 1,
    record: { ...death, id: 1 }, ...(commit === 3 ? { voided: { seq: 2, why: reason } } : {}) } },
});
function expectedOperational(commit: number) {
  return {
    commit, seq: commit === 0 ? 0 : commit < 3 ? 1 : 2, generation: 1, life: 0, opened: false,
    requests: [
      ...(commit >= 2 ? [{ token: invalid, batches: [], answer: 'refused', as_of: 1, position: { commit: 2, at: 1, n: 1 } }] : []),
      ...(commit >= 3 ? [{ token: amendment, batches: [2], answer: 'wrote', as_of: 2, position: { commit: 3, at: 2, n: 1 } }] : []),
    ],
    occasions: [], frontiers: [], notices: [], tails: [],
  };
}
function probeFor(commits: readonly StoredCommit[], live: Awaited<ReturnType<typeof acquire>>): RebuildProbe {
  return {
    world: input => ({
      records: buildRecordsView(input.entries, { schemas }),
      chain: new ChainReader(input.genesis, schemas).read(input.entries),
    }),
    operational: input => {
      // The physical commit census supplies only boundaries. Reconstruct each
      // commit's input entries and ledger bytes from the input under test.
      const cs = commits.map(c => ({ ...c,
        entries: input.entries.filter(e => c.entries.some(old => old.seq === e.seq)),
        records: input.ledger.filter(r => (r.position as { commit?: number } | undefined)?.commit === c.commit)
          .map(r => ({ text: canonical(r) })),
      }));
      deepStrictEqual(entriesOf(cs), input.entries);
      deepStrictEqual(cs.flatMap(c => c.records.map(r => JSON.parse(r.text))), input.ledger);
      return operational(foldOf(cs).state);
    },
    released: () => { throw new Error('no reader-release mechanism in this fixture'); },
    reply: (input, token) => {
      const a = live.fold.state.requests.get(token)!.admission;
      const book = bookFor(parse(input.entries), () => buildRecordsView(input.entries, { schemas }));
      const operation = correctionOperation({ schemas, book, written: () => written });
      return JSON.parse(operation.render(input.receipt as unknown as Receipt, {
        token, sender: a.sender, generation: a.generation, operation: a.operation, digest: a.digest, payload: a.request,
      }));
    },
  };
}
function recordPrefix(kind: DurablePrefixContract['kind'], life: number, commit: number): DurablePrefixContract {
  return {
      kind, engine: life, commit,
      book: { genesis, batches: [
        ...(commit >= 1 ? [{ commit: 1, entries: ['prepared:death'], moment: { ...day, minute: 0 } }] : []),
        ...(commit >= 3 ? [{ commit: 3, entries: ['correction:amend'], moment: { ...day, minute: 0 } }] : []),
      ] },
      warrants: { players: {}, entries: [
        ...(commit >= 1 ? [{ seq: 1, signature: 'prepared:death', acts: [] }] : []),
        ...(commit >= 3 ? [{ seq: 2, signature: 'correction:amend', acts: [] }] : []),
      ] },
      audiences: { players: {}, written: [
        ...(commit >= 1 ? [{ seq: 1, audience: { none: true as const } }] : []),
        ...(commit >= 3 ? [{ seq: 2, audience: { none: true as const } }] : []),
      ] },
      readable: { ...(commit >= 2 ? { [invalid]: [] } : {}), ...(commit >= 3 ? { [amendment]: [] } : {}) },
    };
}
async function verify(store: Store, live: Awaited<ReturnType<typeof acquire>>,
    commit: number, actualReplies: Readonly<Record<string, unknown>>, expectedReplies: Readonly<Record<string, unknown>>,
    boundary: M1StateBoundaryIdentity, audit: Pick<ReturnType<typeof m1StateAudit>, 'observe'>,
    alter: (point: M1StateObservation) => M1StateObservation = p => p) {
  const commits = await read(store);
  strictEqual(commits.length, commit);
  const entries = entriesOf(commits);
  const seq = worldRecords(commit).lastSeq;
  // Compute the chain digest independently over the canonical durable bytes.
  const digest = createHash('sha256').update(entries.at(-1)?.text ?? genesis).digest('hex');
  const input: RebuildInput = { genesis: await store.genesis(), release, entries,
    ledger: commits.flatMap(c => c.records.map(r => JSON.parse(r.text))) };
  const expected: RebuildObligations = {
    world: { records: worldRecords(commit), chain: { match: true, head: { seq, digest } } },
    operational: expectedOperational(commit), released: {}, replies: expectedReplies,
    modelDeliveries: [], ledgerCanaries: [invalid, amendment],
  };
  const held: HeldRebuild = {
    world: { records: live.held(), chain: { match: true, head: live.writer.head.chain } },
    operational: operational(live.fold.state), released: {}, replies: actualReplies, modelDeliveries: [],
  };
  const probe = probeFor(commits, live);
  checkRebuild(input, held, probe, expected);
  const id = 'record-prefix-' + commit;
  const actual = { id, commits, views: commit === 0 ? {} : { 'death/1': live.held().deaths['1']!.record } };
  const obligation: SchemaBoundaryObligation = { id, commit, views: commit === 0 ? {} : { 'death/1': 'urn:atra:zero:record:death' } };
  checkSchemaBoundary(new SchemaInvariant(), actual, obligation);
  // Read the physical backing store independently at the held boundary.
  const physical = await readStatePrefix(store);
  const observed: M1StateObservation = { id: boundary.id, kind: boundary.kind, engine: boundary.engine, physical, release, held, views: actual.views, reads: [], probe };
  const contract: M1StateContract = {
    id: boundary.id, release, rebuild: expected, viewSchemas: obligation.views, reads: [],
    prefix: recordPrefix(boundary.kind, boundary.engine, commit),
  };
  audit.observe(alter(observed), contract);
  return { input, held, probe, expected, actual, obligation, observed, contract };
}

test('M1.24op actual record/cache and operational rebuild: B20 preserves book; B13 withdraws forward; reopening the desk replays', async () => {
  // The script, before any engine or store is opened, fixes the required
  // identity of each settled observation. These are desk acquisition/write
  // labels, NOT harness life, event or clock observations.
  const census: readonly M1StateBoundaryIdentity[] = [
    { id: 'initial', kind: 'acquire', engine: 1, commit: 0 },
    { id: 'prepared', kind: 'durable', engine: 1, commit: 1 },
    { id: 'refused', kind: 'durable', engine: 1, commit: 2 },
    { id: 'amended', kind: 'durable', engine: 1, commit: 3 },
    { id: 'reacquired', kind: 'acquire', engine: 2, commit: 3 },
    { id: 'end', kind: 'end', engine: 2, commit: 3 },
  ];
  const audit = m1StateAudit(census);
  const store = new MemoryStore(genesis);
  const live = await acquire(store);
  const initial = await verify(store, live, 0, {}, {}, census[0]!, audit);
  await live.watched.write({ written, entries: [{ kind: 'prepared', writer: 'preparer', class: 'sealed',
    audience: { none: true }, fiction: day, scene: null, payload: { what: 'death', record: death } }] });
  const before = await verify(store, live, 1, {}, {}, census[1]!, audit);
  const denied = decode(await live.desk.request(send(invalid, refusedPayload))) as { refused?: { stands_if?: string }[] };
  const remedy = checkNotInBookRemedy(denied.refused?.[0]?.stands_if);
  // The adopted repair of the reference is ineffective under the old token.
  // It must be judged as a fresh item and cannot change the refused receipt.
  deepStrictEqual(await live.desk.request(send(invalid, correction)),
    { kind: 'status', status: 'token-mismatch' });
  const refused = { token: invalid, generation: 1, answer: 'refused',
    refused: [{ code: 'not-in-book', path: '/voids/0/record', stands_if: remedy }] };
  const after = await verify(store, live, 2, { [invalid]: denied }, { [invalid]: refused }, census[2]!, audit);
  deepStrictEqual(after.held.world, before.held.world);
  deepStrictEqual(after.input.entries, before.input.entries);
  const wrote = { token: amendment, generation: 1, answer: 'wrote', batches: [] };
  const accepted = decode(await live.desk.request(send(amendment, correction)));
  const expectedReplies = { [invalid]: refused, [amendment]: wrote };
  const heldReplies = { [invalid]: denied, [amendment]: accepted };
  const end = await verify(store, live, 3, heldReplies, expectedReplies, census[3]!, audit);
  // A historic view still contains the unvoided record, and the physical
  // prefix remains exactly as written; no rewrite to make the new view agree.
  deepStrictEqual(end.input.entries.slice(0, 1), before.input.entries);
  deepStrictEqual(buildRecordsView(end.input.entries, { schemas, asOf: 1 }), worldRecords(1));
  strictEqual(Object.hasOwn(JSON.parse(end.input.entries[0]!.text).payload.record, 'id'), false);
  const fresh = await acquire(store);
  const reopened = {
    [invalid]: decode(await fresh.desk.status(status(invalid))),
    [amendment]: decode(await fresh.desk.status(status(amendment))),
  };
  const reacquired = await verify(store, fresh, 3, reopened, expectedReplies, census[4]!, audit);
  const replayed = {
    [invalid]: decode(await fresh.desk.request(send(invalid, refusedPayload))),
    [amendment]: decode(await fresh.desk.request(send(amendment, correction))),
  };
  deepStrictEqual(replayed, expectedReplies);
  strictEqual((await store.head()).commit, 3);

  // The combined gate consumes every real settled boundary, including the
  // repeated prefix at reacquisition, rather than a final view alone.
  const ended = await verify(store, fresh, 3, replayed, expectedReplies, census[5]!, audit);
  const history = [initial, before, after, end, reacquired, ended];
  audit.finish();
  const omitted = m1StateAudit(census);
  for (const x of history.slice(0, -1)) omitted.observe(x.observed, x.contract);
  throws(() => omitted.finish(), /P9-I1: unreached combined state obligations/);
  const wrongOrder = m1StateAudit(census);
  wrongOrder.observe(initial.observed, initial.contract);
  throws(() => wrongOrder.observe(after.observed, before.contract), /P9-I1: wrong combined state boundary identity/);
  const wrongContract = m1StateAudit(census);
  wrongContract.observe(initial.observed, initial.contract);
  throws(() => wrongContract.observe(after.observed, after.contract), /P9-I1: combined state contract differs from precommitted census/);
  // A caught failure cannot be erased by later submitting the right point.
  let latched: unknown;
  try { wrongOrder.observe(before.observed, before.contract); } catch (error) { latched = error; }
  ok(latched instanceof Error);
  strictEqual(latched.message, 'P9-I1: wrong combined state boundary identity');
  throws(() => wrongOrder.finish(), error => error === latched);
  throws(() => m1StateAudit([]), /P9-I1: empty or malformed independent state census/);
  throws(() => m1StateAudit([census[3]!, census[3]!]), /P9-I1: duplicate independent state census/);
  throws(() => m1StateAudit([{ ...census[0]!, engine: 0 }]), /P9-I1: empty or malformed independent state census/);
  // Negative controls on the combined gate itself, from actual physical and
  // held evidence, not merely isolated checker self-tests.
  const { views: _missingViews, ...noViews } = end.observed;
  throws(() => checkM1StatePrefix(noViews as M1StateObservation, end.contract), /P9-I1: missing combined state observation/);
  const { readable: _missingReadable, ...noReadable } = end.contract.prefix;
  throws(() => checkM1StatePrefix(end.observed, { ...end.contract, prefix: noReadable as M1StateContract['prefix'] }), /P9-I1: missing physical prefix/);
  throws(() => checkM1StatePrefix(end.observed, { ...end.contract, release: 'another-release' }), /P7-I11: wrong or missing rules release/);
  throws(() => checkM1StatePrefix({ ...end.observed, held: { ...end.held, world: before.held.world } }, end.contract), /P7-I11: held world/);
  throws(() => checkM1StatePrefix({ ...end.observed, views: {} }, end.contract), /P9-I1: missing or extraneous held view/);
  throws(() => checkM1StatePrefix({ ...end.observed, held: { ...end.held, replies: {} } }, end.contract), /P8-I3: held replies/);
  throws(() => checkM1StatePrefix(end.observed, { ...end.contract, prefix: { ...end.contract.prefix,
    warrants: { players: {}, entries: [] } } }), /P7-I3: unclassified entry/);
  throws(() => checkM1StatePrefix(end.observed, { ...end.contract, prefix: { ...end.contract.prefix,
    audiences: { players: {}, written: [] } } }), /P7-I8: missing or duplicate written audience/);
  throws(() => checkM1StatePrefix(end.observed, { ...end.contract, prefix: { ...end.contract.prefix,
    book: { genesis, batches: [] } } }), /P7-I1: no independent obligation/);
  // A lawful chain with the wrong independently expected fiction moment fails
  // the time invariant through the combined gate, not just the chain checker.
  throws(() => checkM1StatePrefix(end.observed, { ...end.contract, prefix: { ...end.contract.prefix,
    book: { genesis, batches: end.contract.prefix.book.batches.map((b, i) =>
      i === 0 ? { ...b, moment: { day: '1495-09-14', minute: 0 } } : b) } } }), /P4-T17: entry 1 is later/);
  // Retain a schema-valid ledger record with an incorrect physical position.
  // The whole-commit fold, not the schema or chain, must reject it.
  const wrongLedger = end.observed.physical.commits.map(c => c.commit !== 2 ? c : {
    ...c, records: c.records.map((r, i) => i !== 1 ? r : {
      text: canonical({ ...JSON.parse(r.text), position: { commit: 2, at: 1, n: 9 } }),
    }),
  });
  throws(() => checkM1StatePrefix({ ...end.observed,
    physical: { ...end.observed.physical, commits: wrongLedger } }, end.contract), /P8-I5: record-position/);
  const { reads: _absentReads, ...noReads } = end.observed;
  throws(() => checkM1StatePrefix(noReads as M1StateObservation, end.contract), /P9-I1: missing combined state observation/);
  const mutablePlan = [{ ...census[3]! }];
  const detachedPlan = m1StateAudit(mutablePlan);
  mutablePlan[0]!.id = 'altered-after-start';
  detachedPlan.observe(end.observed, end.contract);
  detachedPlan.finish();
  const finished = m1StateAudit([census[3]!]); finished.observe(end.observed, end.contract); finished.finish();
  throws(() => finished.observe(end.observed, end.contract), /P9-I1: unlisted combined state observation/);

  // Mutate one real observed/probed value at a time. In particular identical
  // wrong held/rebuilt views must not pass their independent obligation.
  throws(() => checkRebuild(end.input, { ...end.held, world: before.held.world }, end.probe, end.expected), /P7-I11: held world/);
  throws(() => checkRebuild(end.input, end.held, { ...end.probe, world: x =>
    'ledger' in x ? before.held.world : end.probe.world(x) }, end.expected), /P8-I3: world rebuilt with ledger/);
  throws(() => checkRebuild(end.input, { ...end.held, operational: after.held.operational }, end.probe, end.expected), /P7-I11: held operational/);
  throws(() => checkRebuild(end.input, end.held, { ...end.probe, operational: () => after.held.operational }, end.expected), /P7-I11: rebuilt operational/);
  throws(() => checkRebuild(end.input, end.held, { ...end.probe, reply: () => refused }, end.expected), /P8-I3: reply rebuilt/);
  throws(() => checkRebuild(end.input, { ...end.held, replies: {} }, end.probe, end.expected), /P8-I3: held replies/);
  const schema = new SchemaInvariant();
  throws(() => checkSchemaBoundary(schema, { ...end.actual, views: {} }, end.obligation), /missing or extraneous held view/);
  const { id: _id, ...noId } = { ...death, id: 1 };
  throws(() => checkSchemaBoundary(schema, { ...end.actual, views: { 'death/1': noId } }, end.obligation), /held death view missing computed id/);
});

test('the actual correction refusal must explain the reference repair and the fresh item', async () => {
  const store = new MemoryStore(genesis);
  const live = await acquire(store);
  const reply = decode(await live.desk.request(send(invalid, refusedPayload))) as { refused: { stands_if: string }[] };
  const actual = reply.refused[0]!.stands_if;
  strictEqual(checkNotInBookRemedy(actual), actual);
  checkNotInBookRemedy('Submit as a fresh request using only entries and records the book already contains.');
  for (const broken of [
    'The correction naming only existing entries and records.',
    'Submit the correction as a new item.',
    'Use entries and records in the book and resend the same token.',
    'Use a new item with records absent from the book.',
  ]) {
    throws(() => checkNotInBookRemedy(broken),
      { name: 'InvariantFailure', message: 'P7-I12: correction remedy must name held references and a fresh item' });
  }
});


// M1.24ou: the same actual records cache, desk, writer and fold now run
// through the required actual harness. The prepared entry is scripted setup
// on the real writer (not a built preparer submission). No reader stream,
// registration, full opening or restore mechanism is asserted by this case.
const recordSchedule: Schedule = {
  start: 1000000, until: 100, seed: '29', latency: [1, 1, 1], ties: ['store', 'time', 'input'], faults: [],
  inputs: [
    { at: 10, kind: 'arrival', arrival: { kind: 'request', ...send(invalid, refusedPayload) } },
    { at: 25, kind: 'arrival', arrival: { kind: 'request', ...send(invalid, refusedPayload) } },
    { at: 40, kind: 'arrival', arrival: { kind: 'request', ...send(amendment, correction) } },
    { at: 65, kind: 'arrival', arrival: { kind: 'status', ...status(amendment) } },
  ],
};
const refusalReply = (remedy: string) => ({ refused: [{ code: 'not-in-book', path: '/voids/0/record', stands_if: remedy }] });
const refusalWire = (remedy: string) => ({ token: invalid, generation: 1, answer: 'refused', ...refusalReply(remedy) });
const refusalReceipt = (remedy: string) => ({ kind: 'receipt', token: invalid, generation: 1, answer: 'refused',
  reply: refusalReply(remedy), as_of: 1, position: { commit: 2, at: 1, n: 1 } });
const amendmentWire = { token: amendment, generation: 1, answer: 'wrote', batches: [] };
const amendmentReceipt = { kind: 'receipt', token: amendment, generation: 1, answer: 'wrote',
  as_of: 2, batches: [2], position: { commit: 3, at: 2, n: 1 } };
const presentCorrection: Boundary = { class: 'store', ordinal: 15, moment: 'in the store' };
const lostCorrection: Boundary = { class: 'send', ordinal: 21, moment: 'sent', message: 'status answer' };
function recordFault(s: Schedule): 'clean' | 'present' | 'lost' {
  if (s.faults.length === 0) return 'clean';
  const f = s.faults[0]!;
  if (s.faults.length === 1 && canonical(f.boundary) === canonical(presentCorrection) &&
      typeof f.verdict === 'object' && f.verdict.present && f.verdict.down === 5 && (f.verdict.step ?? 0) === 0) return 'present';
  if (s.faults.length === 1 && canonical(f.boundary) === canonical(lostCorrection) && f.verdict === 'lost') return 'lost';
  throw new InvariantFailure('P8-I1', 'no independent record fixture fault script');
}
// Precommitted checkpoint census: the prepared report, refusal reply,
// refusal replay, amendment reply and status answer. No commit count is
// inferred from the checkpoint's store or the tested writer.
function recordCheckpoint(from: Checkpoint | undefined, fault: ReturnType<typeof recordFault>): number {
  if (from === undefined) return 0;
  const commits: Readonly<Record<number, number>> = { 3: 1, 9: 2, 12: 2, 18: 3, 21: 3 };
  const n = commits[from.boundaries];
  if (from.lives !== 1 || n === undefined || (fault === 'present' && from.boundaries >= 15) ||
      (fault === 'lost' && from.boundaries >= 21))
    throw new InvariantFailure('P9-I1', 'unlisted independent record checkpoint');
  return n;
}
function recordPhysical(s: Schedule, from?: Checkpoint): readonly DurablePrefixContract[] {
  const fault = recordFault(s), n = recordCheckpoint(from, fault);
  return [recordPrefix(from === undefined ? 'acquire' : 'resume', 1, n),
    ...[1, 2, 3].filter(c => c > n).map(c => recordPrefix('durable', 1, c)),
    ...(fault === 'present' ? [recordPrefix('acquire', 2, 3)] : []),
    recordPrefix('end', fault === 'present' ? 2 : 1, 3)];
}
function recordTraffic(s: Schedule): TrafficObligations {
  const fault = recordFault(s);
  const remedy = refusalRemedyPlaceholder;
  const send = (token: string, message: string, wire: unknown, commit: number, receipt: unknown): SendObligation => ({
    to: steward, message, token, body: { kind: 'reply', body: canonical(wire) },
    dependencies: [{ kind: 'record', commit, text: canonical(receipt) }],
  });
  return { sends: [
    send(invalid, 'reply', refusalWire(remedy), 2, refusalReceipt(remedy)),
    send(invalid, 'reply', refusalWire(remedy), 2, refusalReceipt(remedy)),
    ...(fault === 'present' ? [] : [send(amendment, 'reply', amendmentWire, 3, amendmentReceipt)]),
    send(amendment, 'status answer', amendmentWire, 3, amendmentReceipt),
  ], answers: {
    [invalid]: { first: canonical(refusalWire(remedy)), receiptReply: canonical(refusalReply(remedy)), refusalProse: 'not-in-book' },
    [amendment]: { first: canonical(amendmentWire) },
  } };
}
function recordTrafficPrefixes(s: Schedule): readonly TrafficPrefixContract[] {
  const fault = recordFault(s);
  let life = 1, ordinal = 0, sends = 0;
  let receipts: readonly string[] = [];
  const script: TrafficPrefixContract[] = [];
  const event = (kind: TrafficPrefixContract['kind'], boundary?: Boundary) => {
    if (kind === 'delivery' || kind === 'lost') sends++;
    script.push({ kind, engine: life, sends, receipts, ...(boundary === undefined ? {} : { boundary }) });
  };
  const boundary = (cls: Boundary['class'], moment: string, message?: string) =>
    event('boundary', { class: cls, ordinal: ++ordinal, moment, ...(message === undefined ? {} : { message }) });
  const commit = (tokens: readonly string[], present = false) => {
    boundary('store', 'before call'); boundary('store', 'in the store');
    receipts = tokens; event('commit');
    if (!present) boundary('store', 'reported');
  };
  const arrival = (message: string) => { event('arrival'); boundary('arrive', 'arrived', message); };
  const answer = (message: string, lost = false) => {
    boundary('send', 'before send', message); boundary('send', 'sent', message);
    event(lost ? 'lost' : 'delivery');
  };
  commit([]); // prepared death; no receipt
  arrival('request'); commit([invalid]); answer('reply'); // B20
  arrival('request'); answer('reply'); // exact replay
  arrival('request'); commit([invalid, amendment], fault === 'present'); // B13
  if (fault === 'present') life = 2; else answer('reply');
  arrival('status question'); answer('status answer', fault === 'lost');
  return script;
}
type RecordSample = Awaited<ReturnType<typeof verify>>;
function refusalSnapshot(p: RecordSample) {
  const { occasions, frontiers, notices, tails } = p.held.operational as ReturnType<typeof operational>;
  return { commits: p.observed.physical.commits,
    state: { world: p.held.world, occasions, frontiers, notices, tails } };
}
function actualRecord(s: Schedule = recordSchedule,
    alter: (point: M1StateObservation) => M1StateObservation = p => p): ActualScenario {
  return { kind: 'actual', schedule: s, store: () => new MemoryStore(genesis),
    physicalPrefixes: recordPhysical, trafficObligations: recordTraffic, trafficPrefixes: recordTrafficPrefixes,
    wakePlan: () => ({ prefix: [], invocation: [] }),
    bindState(planned, from, observe) {
      const fault = recordFault(planned);
      const plan = recordPhysical(planned, from).filter(p => !(fault === 'present' && p.kind === 'durable' && p.commit === 3))
        .map(p => ({ id: p.kind + ':' + p.engine + ':' + p.commit, kind: p.kind, engine: p.engine, commit: p.commit }));
      let life = 0, next = 0;
      let current: { store: Store; live: Awaited<ReturnType<typeof acquire>> } | undefined;
      let before: RecordSample | undefined, refused: RecordSample | undefined;
      let replaySeen = false;
      const inspect = async (store: Store, live: Awaited<ReturnType<typeof acquire>>, boundary: M1StateBoundaryIdentity,
          audit: Pick<ReturnType<typeof m1StateAudit>, 'observe'>, mutate = alter) => {
        const n = boundary.commit;
        const replies: Record<string, unknown> = {};
        for (const token of [invalid, amendment]) {
          const answer = await live.desk.status(status(token));
          if (answer.kind === 'reply') replies[token] = decode(answer);
        }
        const expected: Record<string, unknown> = {};
        if (n >= 2) {
          const commits = await read(store);
          const receipt = JSON.parse(commits[1]!.records[1]!.text);
          expected[invalid] = refusalWire(checkNotInBookRemedy(receipt.reply?.refused?.[0]?.stands_if));
        }
        if (n >= 3) expected[amendment] = amendmentWire;
        return verify(store, live, n, replies, expected, boundary, audit, mutate);
      };
      const sample = async (kind: M1StateBoundaryIdentity['kind'], store: Store, live: Awaited<ReturnType<typeof acquire>>) => {
        const boundary = plan[next++];
        if (boundary?.kind !== kind || boundary.engine !== life)
          throw new InvariantFailure('P9-I1', 'unexpected actual record settled point');
        return inspect(store, live, boundary, { observe });
      };
      return { plan, engine: async ({ store, openWriter, transport }) => {
        life++;
        const live = await acquire(store, openWriter);
        current = { store, live };
        const initial = await sample(from !== undefined && life === 1 ? 'resume' : 'acquire', store, live);
        const start = initial.contract.prefix.commit;
        if (start === 0) {
          await live.watched.write({ written, entries: [{ kind: 'prepared', writer: 'preparer', class: 'sealed',
            audience: { none: true }, fiction: day, scene: null, payload: { what: 'death', record: death } }] });
          before = await sample('durable', store, live);
        } else if (start === 1) before = initial;
        else if (start === 2) refused = initial;
        transport.serve({ connected: () => undefined, arrive: async arrival => {
          if (arrival.kind === 'catch-up') throw new Error('no reader stream in record fixture');
          if (arrival.kind === 'status') return live.desk.status(arrival);
          const answer = await live.desk.request(arrival);
          if (arrival.token === invalid) {
            if (refused === undefined) {
              refused = await sample('durable', store, live);
              if (before === undefined) throw new InvariantFailure('P7-I12', 'missing pre-refusal held state');
              deepStrictEqual(refused.held.world, before.held.world);
              deepStrictEqual(decode(answer), refused.expected.replies[invalid]);
            } else {
              if (replaySeen) throw new InvariantFailure('P7-I12', 'unexpected repeat refusal');
              replaySeen = true;
              const replay = await inspect(store, live, { id: 'refusal-replay', kind: 'durable', engine: life, commit: 2 },
                { observe: checkM1StatePrefix }, p => p);
              if (before !== undefined) checkRefusal({
                before: refusalSnapshot(before), after: refusalSnapshot(refused), reply: refused.held.replies[invalid],
                afterReplay: refusalSnapshot(replay), replay: decode(answer),
              }, { token: invalid, generation: 1, sender: steward, operation: 'correction', payload: refusedPayload,
                reply: refusalReply(checkNotInBookRemedy((refused.expected.replies[invalid] as ReturnType<typeof refusalWire>).refused[0]!.stands_if)) });
              else {
                deepStrictEqual(refusalSnapshot(replay), refusalSnapshot(refused));
                deepStrictEqual(decode(answer), refused.expected.replies[invalid]);
              }
            }
          } else if (arrival.token === amendment) {
            const amended = await sample('durable', store, live);
            deepStrictEqual(decode(answer), amendmentWire);
            deepStrictEqual(buildRecordsView(amended.input.entries, { schemas, asOf: 1 }), worldRecords(1));
          } else throw new InvariantFailure('P8-I4', 'unexpected record request');
          return answer;
        } });
      }, async finish() {
        if (current === undefined) throw new InvariantFailure('P9-I1', 'missing actual record acquisition');
        const end = await sample('end', current.store, current.live);
        deepStrictEqual(buildRecordsView(end.input.entries, { schemas, asOf: 1 }), worldRecords(1));
        if ((from === undefined || from.boundaries < 12) && !replaySeen)
          throw new InvariantFailure('P7-I12', 'missing actual correction refusal replay');
      } };
    },
  };
}
test('actual B13/B20 required runner checks record withdrawal, replay, checkpoint, lost status and durable unreported correction', async () => {
  const scenario = actualRecord();
  const { clean, checkpoints } = await rehearse(scenario);
  const afterRefusal = checkpoints.find(cp => cp.boundaries === 9);
  ok(afterRefusal, 'must rehearse the post-refusal checkpoint');
  deepStrictEqual(await play(scenario, afterRefusal), clean);
  strictEqual(clean.store.length, 3);
  deepStrictEqual(clean.store.map(c => c.entries.length), [1, 0, 1]);
  const lost = await faulted(scenario, { boundary: lostCorrection, verdict: 'lost' }, checkpoints);
  strictEqual(lost.events.filter(e => e.kind === 'lost').length, 1);
  const present = { boundary: presentCorrection, verdict: { killed: true, present: true, down: 5 } } as const;
  const recovered = await faulted(scenario, present);
  deepStrictEqual(recovered.store, clean.store);
  strictEqual(recovered.events.filter(e => e.kind === 'delivery').length, 3);
  const resumedRecovery = await faulted(scenario, present, checkpoints);
  deepStrictEqual(resumedRecovery, recovered);
});
test('actual record runner rejects stale held state, absent held death schema and missing physical obligation', async () => {
  await rejects(play(actualRecord(recordSchedule, p => p.physical.head.commit !== 3 ? p :
    { ...p, held: { ...p.held, world: { records: worldRecords(1), chain: (p.held.world as { chain: unknown }).chain } } })),
    /P7-I11: held world/);
  await rejects(play(actualRecord(recordSchedule, p => p.physical.head.commit !== 3 ? p :
    { ...p, views: {} })), /P9-I1: missing or extraneous held view/);
  await rejects(play({ ...actualRecord(), physicalPrefixes: (s: Schedule, from?: Checkpoint) =>
    recordPhysical(s, from).filter(p => p.kind !== 'durable' || p.commit !== 3) }),
    /P9-I1: missing, extra or misplaced durable observation/);
});
