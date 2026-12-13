import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { deepStrictEqual, throws } from 'node:assert/strict';
import { test } from 'node:test';
import canonicalize from 'canonicalize';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import type { Arrival, Answer, Sender } from '../../src/core/ports/transport.ts';
import { Harness, type Boundary, type Observed, type Ports, type Schedule } from '../support/harness.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { checkTraffic, checkOpening, checkOpeningPrefix, transportStatuses, type SendObligation, type TrafficObligations, type OpeningObservation } from './durability-invariants.ts';

const sender: Sender = { party: 'relay', campaign: 'p05', player: 'alex' };
const foreign: Sender = { ...sender, player: 'bea' };
const token = 'oracle-durable-token-01';
const json = (value: unknown): string => canonicalize(value) ?? '';
const request = (who = sender, generation = 1, payload = '{}'): Arrival => ({ kind: 'request', sender: who, generation, token, operation: 'message', payload });
const rawRefusal = { refused: [{ code: 'quotation-malformed', path: '/text/0', stands_if: 'Close the quotation.' }] };
const receiptBody = json(rawRefusal);
const body = json({ token, generation: 1, answer: 'refused', refused: rawRefusal.refused });
const reply: Answer = { kind: 'reply', body };
const commit: StoredCommit = { commit: 1, row: { text: '{}' }, entries: [], records: [
  { text: json({ position: { commit: 1, at: 0, n: 0 }, kind: 'admission', token, sender, generation: 1, operation: 'message', request: {},
    digest: createHash('sha256').update(json({ operation: 'message', payload: {} })).digest('hex') }) },
  { text: json({ position: { commit: 1, at: 0, n: 1 }, kind: 'receipt', token, generation: 1, as_of: 0, answer: 'refused', reply: rawRefusal }) },
] };
const dep = { commit: 1, kind: 'record', text: commit.records[1]!.text } as const;
const sent: SendObligation = { to: sender, token, message: 'reply', body: reply, dependencies: [dep] };
const expected = (sends: readonly SendObligation[]): TrafficObligations => ({ sends, answers: { [token]: { first: body, receiptReply: receiptBody } } });
const evt = <T extends Omit<Extract<Observed, { kind: 'commit' }>, 'at' | 'engine'>>(e: T, engine = 1): Observed => ({ at: 1, engine, ...e });
const arrival = (a: Arrival = request(), engine = 1): Observed => ({ at: 1, engine, kind: 'arrival', arrival: a });
const reported = (engine = 1): Observed => ({ at: 1, engine, kind: 'boundary', boundary: { class: 'store', moment: 'reported', ordinal: 1 } });
const delivery = (send: SendObligation = sent, engine = 1, kind: 'delivery' | 'lost' = 'delivery'): Observed =>
  ({ at: 1, engine, kind, to: send.to, message: send.message, ...(send.token === undefined ? {} : { token: send.token }), body: send.body });
const positive = [arrival(), evt({ kind: 'commit', commit }), reported(), delivery()];
test('P8-I1/I4: reported before reply; lost reply, resend and recovered unreported commit', () => {
  checkTraffic(positive, expected([sent]));
  checkTraffic([arrival(), evt({ kind: 'commit', commit }), reported(), delivery(sent, 1, 'lost'), arrival(request(), 2), delivery(sent, 2)], expected([sent, sent]));
  checkTraffic([arrival(), evt({ kind: 'commit', commit }), arrival(request(), 2), delivery(sent, 2)], expected([sent]));
});
test('P8-I1: broken early send, unreported same-life send, wrong durable bytes, omitted send and lost early reply', () => {
  throws(() => checkTraffic([arrival(), delivery(), evt({ kind: 'commit', commit }), reported()], expected([sent])), /before durable/);
  throws(() => checkTraffic([arrival(), evt({ kind: 'commit', commit }), delivery()], expected([sent])), /before durable/);
  throws(() => checkTraffic(positive, expected([{ ...sent, dependencies: [{ ...dep, text: '{}' }] }])), /exact send dependency/);
  throws(() => checkTraffic(positive.slice(0, 3), expected([sent])), /missing expected/);
  throws(() => checkTraffic([arrival(), delivery(sent, 1, 'lost'), evt({ kind: 'commit', commit }), reported()], expected([sent])), /before durable/);
});
test('P8-I4: every transport status is an envelope, never a receipt, and leaks nothing', () => {
  const prep: Sender = { party: 'preparer', campaign: 'p05' };
  for (const status of transportStatuses) {
    // The control concerns the status/receipt boundary. Each status is sent on
    // its own route; the transition checker supplies generation/run eligibility.
    const who = status === 'token-foreign' ? foreign : status === 'attempt-closed' ? prep : sender;
    const a: Arrival = status === 'cursor-invalid'
      ? { kind: 'catch-up', sender, body: '{}' }
      : status === 'attempt-closed'
        ? { kind: 'request', sender: prep, generation: 1, token: 'sub-unanswered-token', operation: 'submission', payload: '{}' }
        : request(who, status === 'generation-changed' ? 2 : 1, status === 'token-mismatch' ? '{"different":true}' : '{}');
    const s: SendObligation = { to: who,
      ...(a.kind === 'request' ? { token: a.token } : {}),
      message: a.kind === 'catch-up' ? 'page' : who.party === 'preparer' ? 'submission reply' : 'reply',
      body: { kind: 'status', status }, dependencies: [] };
    const prefix = status === 'engine-fault' || status === 'attempt-closed' || status === 'cursor-invalid' ? [] : positive;
    const sends = prefix.length ? [sent, s] : [s];
    const obligations = prefix.length ? expected(sends) : { sends, answers: {} };
    checkTraffic([...prefix, arrival(a), delivery(s)], obligations);
    const changed: SendObligation = { ...s, body: { kind: 'status', status, secret: body } as unknown as Answer };
    const broken = prefix.length ? expected([sent, changed]) : { sends: [changed], answers: {} };
    throws(() => checkTraffic([...prefix, arrival(a), delivery(changed)], broken), /leaks fields/);
    const bad = { ...commit, records: [commit.records[0]!, { text: json({ ...JSON.parse(commit.records[1]!.text), answer: status }) }] };
    throws(() => checkTraffic([arrival(), evt({ kind: 'commit', commit: bad })], expected([])), /status or invalid/);
  }
  const wrong = { ...sent, to: foreign };
  throws(() => checkTraffic([...positive, arrival(request(foreign)), delivery(wrong)], expected([sent, wrong])), /not owned/);
  throws(() => checkTraffic([...positive, arrival(request(sender, 1, '{"different":true}')), delivery(sent)], expected([sent, sent])), /mismatched request/);
});
test('P8-I4: status questions are not admissions; unknown is also the foreign answer', () => {
  const ask = (s: Sender): Arrival => ({ kind: 'status', sender: s, generation: 1, token });
  const unknown: SendObligation = { to: foreign, message: 'status answer', token, body: { kind: 'token', state: 'unknown' }, dependencies: [] };
  const answered: SendObligation = { ...sent, message: 'status answer' };
  checkTraffic([...positive, arrival(ask(foreign)), delivery(unknown), arrival(ask(sender)), delivery(answered)], expected([sent, unknown, answered]));
  const open = { ...unknown, to: sender, body: { kind: 'token', state: 'open' } as Answer };
  const first = { ...commit, records: [commit.records[0]!] };
  checkTraffic([arrival(), evt({ kind: 'commit', commit: first }), reported(), arrival(ask(sender)), delivery(open)], { sends: [open], answers: {} });
  throws(() => checkTraffic([...positive, arrival(ask(sender)), delivery(open)], expected([sent, open])), /wrong status answer/);
});
test('P8-I4: duplicate admission/receipt, wrong generation, durable body mismatch', () => {
  const second = (records: StoredCommit['records']): Observed => evt({ kind: 'commit', commit: { ...commit, commit: 2, records } });
  throws(() => checkTraffic([...positive, second([commit.records[0]!])], expected([sent])), /duplicate admission/);
  throws(() => checkTraffic([...positive, second([commit.records[1]!])], expected([sent])), /duplicate receipt/);
  const mutate = (change: object) => ({ ...commit, records: [commit.records[0]!, { text: json({ ...JSON.parse(commit.records[1]!.text), ...change }) }] });
  throws(() => checkTraffic([evt({ kind: 'commit', commit: mutate({ generation: 2 }) })], expected([])), /own admission/);
  throws(() => checkTraffic([evt({ kind: 'commit', commit: mutate({ reply: {} }) })], expected([])), /receipt body/);
});
test('P8-I1: page, push, preparer request, submission reply, notice, session anchor and damage exception', () => {
  const steward: Sender = { party: 'steward', campaign: 'p05' }, preparer: Sender = { party: 'preparer', campaign: 'p05' };
  const sends: SendObligation[] = [
    { to: sender, message: 'page', body: { kind: 'reply', body: '[]' }, dependencies: [dep] },
    { to: sender, message: 'push', body: 'book', dependencies: [dep] },
    { to: preparer, message: 'preparer request', body: '{}', dependencies: [dep] },
    { to: steward, message: 'notice', body: '{"kind":"copy-failed"}', dependencies: [dep] },
  ];
  for (const s of sends) {
    checkTraffic([...positive, delivery(s)], expected([sent, s]));
    throws(() => checkTraffic([delivery(s), ...positive], expected([s, sent])), /before durable/);
  }
  const sub = { ...commit, records: [{ text: json({ ...JSON.parse(commit.records[0]!.text), sender: preparer, operation: 'submission',
    digest: createHash('sha256').update(json({ operation: 'submission', payload: {} })).digest('hex') }) }, commit.records[1]!] };
  const submission: SendObligation = { ...sent, to: preparer, message: 'submission reply', body: { kind: 'reply', body: receiptBody },
    dependencies: [{ ...dep, text: sub.records[1]!.text }] };
  const subArrival: Arrival = { kind: 'request', sender: preparer, generation: 1, token, operation: 'submission', payload: '{}' };
  checkTraffic([arrival(subArrival), evt({ kind: 'commit', commit: sub }), reported(), delivery(submission)], { sends: [submission], answers: { [token]: { first: receiptBody, receiptReply: receiptBody } } });
  const empty: SendObligation = { to: sender, message: 'page', body: { kind: 'reply', body: '{"events":[]}' }, dependencies: [] };
  checkTraffic([delivery(empty)], { sends: [empty], answers: {} });
  const session = { ...sent, anchor: { generation: 1, commit: 1 } };
  throws(() => checkTraffic(positive, expected([session])), /before anchor/);
  checkTraffic(positive, { ...expected([session]), anchors: [{ before: 3, generation: 1, commit: 1 }] });
  const damage: SendObligation = { to: steward, message: 'notice', body: '{"kind":"book-damaged"}', dependencies: [] };
  checkTraffic([delivery(damage)], { sends: [damage], answers: {} });
});

// Real observer, transport and memory-store boundary, with a deliberately simple
// synthetic ledger-only request. The early control writes exactly the same commit
// eventually; only event order differs.
const schedule: Schedule = { start: 1_000_000, until: 50, seed: '7', latency: [5], ties: ['store','time','input'],
  inputs: [{ at: 0, kind: 'arrival', arrival: request() }], faults: [] };
function engine(early: boolean): (ports: Ports) => void {
  return ({ store, transport }) => transport.serve({ connected: () => {}, arrive: async () => {
    const write = store.commit(commit);
    if (!early) await write;
    return reply;
  } });
}
test('P8-I1 actual harness: real store reports before send, including a lost send; early shim is caught', async () => {
  const run = async (early: boolean, lose = false): Promise<Harness> => {
    const h = new Harness({ schedule, engine: engine(early), store: new MemoryStore('{}'),
      decide: (b: Boundary) => lose && b.class === 'send' && b.moment === 'sent' ? 'lost' : 'go' });
    if (early) await assert.rejects(h.run(), /P8-I[14]:/);
    else await h.run();
    return h;
  };
  checkTraffic((await run(false)).events, expected([sent]));
  checkTraffic((await run(false, true)).events, expected([sent]));
  const early = await run(true);
  throws(() => checkTraffic(early.events, expected([sent])), /before durable/);
});

function opening(n: number, life: number, extra: object[] = []): StoredCommit {
  return { commit: n, row: { text: '{}' }, entries: [], records: [
    { kind: 'opening', position: { commit: n, at: 0, n: 0 }, generation: 1, life, release: 'a'.repeat(64) }, ...extra,
  ].map(r => ({ text: json(r) })) };
}
function observation(before: readonly StoredCommit[], admin: StoredCommit, owed: readonly StoredCommit[] = []): OpeningObservation {
  return { before, beforeCheck: before, attemptedBeforeCheck: [], phase1: [...before, admin], phase2: [...before, admin, ...owed] };
}
test('P8-I2: repeated quiescent opens, nothing written except one administrative record each', () => {
  const a = opening(1, 1), b = opening(2, 2);
  checkOpening(observation([], a), { whole: true, administrative: a, owed: [] });
  checkOpening(observation([a], b), { whole: true, administrative: b, owed: [] });
  throws(() => checkOpening(observation([a], b, [opening(3, 3)]), { whole: true, administrative: b, owed: [] }), /exactly owed/);
});
test('P8-I2: only prior-life interruption and owed stage; damaged store never written', () => {
  const a = opening(1, 1), interrupted = { kind: 'run ended', outcome: 'interrupted', run: { generation: 1, life: 1, key: '["pass",1]', n: 1 } };
  const b = opening(2, 2, [interrupted]), stage: StoredCommit = { ...commit, commit: 3 };
  const actual = observation([a], b, [stage]);
  checkOpening(actual, { whole: true, administrative: b, owed: [stage] });
  throws(() => checkOpening({ ...actual, attemptedBeforeCheck: [b] }, { whole: true, administrative: b, owed: [stage] }), /before check/);
  throws(() => checkOpening(observation([a], opening(2, 2), [stage]), { whole: true, administrative: b, owed: [stage] }), /wrong phase 1/);
  throws(() => checkOpening(observation([a], b), { whole: true, administrative: b, owed: [stage] }), /exactly owed/);
  const wrong = opening(2, 2, [{ kind: 'generation' }]);
  throws(() => checkOpening(observation([a], wrong), { whole: true, administrative: wrong, owed: [] }), /not an administrative/);
  const damaged: OpeningObservation = { before: [a], beforeCheck: [a], attemptedBeforeCheck: [], phase1: [a], phase2: [a], damageNotice: { kind: 'book-damaged' } };
  checkOpening(damaged, { whole: false, owed: [] });
  throws(() => checkOpening({ ...damaged, phase1: [a, b] }, { whole: false, owed: [] }), /damaged book was written/);
  deepStrictEqual(damaged.phase2, [a]);
});

test('P8-I4: a request cannot be answered on the status-question route', () => {
  const wrong: SendObligation = { ...sent, message: 'status answer' };
  throws(() => checkTraffic([...positive.slice(0, 3), delivery(wrong)], expected([wrong])), /corresponding arrival on its route/);
});

test('P8-I4 adopted acknowledgement: raw ledger reply and extra fields cannot be blessed by matching script', () => {
  for (const wrong of [receiptBody, json({ ...JSON.parse(body), position: { commit: 1 } })]) {
    const send: SendObligation = { ...sent, body: { kind: 'reply', body: wrong } };
    throws(() => checkTraffic([...positive.slice(0, 3), delivery(send)],
      { sends: [send], answers: { [token]: { first: wrong, receiptReply: receiptBody } } }), /wrong wire acknowledgement/);
  }
});
test('P8-I4 steward operational acknowledgement is distinct from the internal done value', () => {
  const steward: Sender = { party: 'steward', campaign: 'p05' };
  const a: Arrival = { kind: 'request', sender: steward, generation: 1, token, operation: 'release', payload: '{}' };
  const raw = { done: 'granted' };
  const c = { ...commit, records: [
    { text: json({ ...JSON.parse(commit.records[0]!.text), sender: steward, operation: 'release',
      digest: createHash('sha256').update(json({ operation: 'release', payload: {} })).digest('hex') }) },
    { text: json({ ...JSON.parse(commit.records[1]!.text), answer: 'operational', reply: raw }) },
  ] };
  const wire = json({ token, generation: 1, answer: 'operational', done: 'granted' });
  const send: SendObligation = { ...sent, to: steward, body: { kind: 'reply', body: wire },
    dependencies: [{ ...dep, text: c.records[1]!.text }] };
  const events = [arrival(a), evt({ kind: 'commit', commit: c }), reported(), delivery(send)];
  checkTraffic(events, { sends: [send], answers: { [token]: { first: wire, receiptReply: json(raw) } } });
  throws(() => checkTraffic(events, { sends: [send], answers: { [token]: { first: wire, receiptReply: json({ done: 'acknowledged' }) } } }), /receipt body/);
});


test('P8-I2 interrupted opening accepts only the exact independently selected owed prefix', () => {
  const a = opening(1, 1), b = opening(2, 2);
  const stages = [{ ...commit, commit: 3 }, { ...commit, commit: 4 }];
  const contract = { whole: true, administrative: b, owed: stages,
    administrativePresent: true, owedWritten: 0, phase2Complete: false };
  const noAdmin = { before: [a], beforeCheck: [a], phase1: [a], phase2: [a], attemptedBeforeCheck: [] };
  checkOpeningPrefix(noAdmin, { ...contract, administrativePresent: false });
  checkOpeningPrefix(observation([a], b), contract); // present but unreported administrative commit
  checkOpeningPrefix(observation([a], b, stages.slice(0, 1)), { ...contract, owedWritten: 1 });
  checkOpeningPrefix(observation([a], b, stages), { ...contract, owedWritten: 2, phase2Complete: true });
  throws(() => checkOpeningPrefix(noAdmin, contract), /wrong interrupted phase 1/);
  throws(() => checkOpeningPrefix(observation([a], b), { ...contract, administrativePresent: false }), /wrong interrupted phase 1/);
  throws(() => checkOpeningPrefix(observation([a], b, stages), { ...contract, owedWritten: 1 }), /independently owed prefix/);
  throws(() => checkOpeningPrefix(observation([a], b), { ...contract, owedWritten: 1 }), /independently owed prefix/);
  throws(() => checkOpeningPrefix(observation([a], b), { ...contract, phase2Complete: true }), /invalid independent interrupted/);
  throws(() => checkOpeningPrefix(noAdmin, { ...contract, administrativePresent: false, owedWritten: 1 }), /invalid independent interrupted/);
  throws(() => checkOpeningPrefix({ ...noAdmin, attemptedBeforeCheck: [b] }, { ...contract, administrativePresent: false }), /attempted a write before check/);
});
