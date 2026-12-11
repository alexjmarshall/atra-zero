// First actual mechanism binding for M1.24oh: real B1 writer/desk, backing
// store observations at each durable write and physical acquisition. Not yet
// a full conformance run (the remaining bundle and other mechanisms are WIP).
import { deepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert/strict';
import canonicalize from 'canonicalize';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalJson } from '../../src/core/canonical.ts';
import { ChainReader } from '../../src/core/book.ts';
import type { Receipt } from '../../src/core/ledger.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { LedgerFold, type LedgerState } from '../../src/core/ledger-fold.ts';
import { messageOperations, type MessageBook } from '../../src/core/messages.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { BookWriter, type WriteOrder } from '../../src/core/writer.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import type { BookEntry } from '../../src/core/audience.ts';
import type { CommitPlan, StoredCommit } from '../../src/core/ports/store.ts';
import { InvariantFailure } from './book-invariants.ts';
import { readDurablePoint } from '../support/invariant-history.ts';
import { Harness, type Boundary, type Checkpoint, type Observed, type Ports, type Schedule } from '../support/harness.ts';
import { faulted, play, rehearse, trace, type ActualScenario, type PartialScenario, type StateObservation } from '../support/harness-runs.ts';
import { checkActualTraffic, durablePrefixObserver, trafficPrefixAudit, type DurablePrefixContract, type TrafficPrefixContract } from './m1-boundary-invariants.ts';
import { checkRefusal, type RefusalObservation } from './refusal-invariants.ts';
import { readStatePrefix, type M1StateBoundaryIdentity, type M1StateObservation } from './m1-invariant-gate.ts';
import { refusalRemedyPlaceholder, requestInvalidRemedy, type SendObligation, type TrafficObligations } from './durability-invariants.ts';
import type { DurablePoint } from '../support/invariant-history.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = '{"campaign":"invariant-real-message"}';
const moment = { day: '1495-09-16', minute: 600 };
const sender = { party: 'relay', campaign: 'p05', player: 'alex' } as const;
const token = 'msg-token-00000001';
const roster = { alex: 'hans' };
const b1Payload = { character: 'hans', text: 'I wait.' };
const schedule: Schedule = {
  start: 1000000, until: 100, seed: '7', latency: [1], ties: ['store', 'time', 'input'], faults: [],
  inputs: [
    { at: 10, kind: 'arrival', arrival: { kind: 'request', sender, generation: 1, token, operation: 'message', payload: JSON.stringify(b1Payload) } },
    { at: 40, kind: 'arrival', arrival: { kind: 'status', sender, generation: 1, token } },
  ],
};
function messageBook(entries: () => readonly BookEntry[]): MessageBook {
  return {
    playerOf: c => c === 'hans' ? 'alex' : undefined, hasCharacter: p => p === 'alex',
    pendingStop: () => undefined, now: () => ({ fiction: moment, scene: null }), sessions: () => 0,
    entry: seq => entries().find(e => e.seq === seq),
    asAt: () => ({ reader: { role: 'player', player: 'alex', character: 'hans' }, options: {} }),
  };
}

function foldState(commits: readonly StoredCommit[]): LedgerFold {
  const fold = new LedgerFold(schemas);
  for (const commit of commits) deepStrictEqual(fold.take(commit), []);
  return fold;
}

function messageState(entries: readonly BookEntry[]) {
  return entries.map(({ kind, payload }) => ({ kind, payload }));
}

function operational(state: LedgerState) {
  return { commit: state.commit, seq: state.seq, generation: state.generation, life: state.life,
    requests: [...state.requests].map(([token, request]) => ({ token, receipt: request.receipt })),
    occasions: [...state.occasions], frontiers: [...state.frontiers], notices: [...state.notices], tails: [...state.tails] };
}

const messageRelease = 'm1-message-fixture';
const written = '2026-12-07T05:00:00Z';
type CaptureMessageState = () => Promise<Pick<M1StateObservation, 'physical' | 'release' | 'held' | 'views' | 'reads' | 'probe'>>;
type MessageObservations = {
  readonly refusal?: (held: unknown) => void;
  readonly settled?: (phase: 'start' | 'request', capture: CaptureMessageState) => Promise<void>;
  readonly payload?: unknown;
  /** Deliberately broken or reworded receipt for the actual B20 control. */
  readonly refusalOverride?: { readonly code: string; readonly path: string; readonly stands_if: string };
};

async function engine({ store, openWriter, transport }: Ports, observations: MessageObservations = {}): Promise<void> {
  // The same independent roster supplies both the message book and the
  // normal writer's semantic checks. A named options object is compatible
  // with the pre-M1.9c base as well as the repaired writer.
  const writerOptions = { store, schemas, secrets: conformanceSecrets(),
    registry: { characterOf: (player: string) => player === 'alex' ? roster.alex : undefined } };
  const writer = await openWriter(writerStore => BookWriter.open({ ...writerOptions, store: writerStore }));
  const prefix = await store.commits(1, (await store.head()).commit);
  const fold = foldState(prefix);
  let entries = prefix.flatMap(c => c.entries.map(e => JSON.parse(e.text) as BookEntry));
  const watched = { write: async (order: WriteOrder) => {
    const revised: WriteOrder = observations.refusalOverride !== undefined && order.receipt?.answer === 'refused'
      ? { ...order, receipt: { ...order.receipt, reply: { refused: [{ ...observations.refusalOverride }] } } }
      : order;
    const result = await writer.write(revised);
    const [commit] = await store.commits(result.commit, result.commit);
    deepStrictEqual(fold.take(commit!), []);
    entries = [...entries, ...commit!.entries.map(e => JSON.parse(e.text) as BookEntry)];
    return result;
  } };
  const desk = new RequestDesk({ writer: watched, generation: () => 1,
    operations: messageOperations({ schemas, book: messageBook(() => entries), written: () => written }) });
  const capture: CaptureMessageState = async () => {
    const physical = await readStatePrefix(store);
    const status = await desk.status({ sender, token, generation: 1 });
    const held = {
      world: { entries: messageState(entries), chain: { match: true, head: writer.head.chain } },
      operational: operational(fold.state), released: {},
      replies: status.kind === 'reply' ? { [token]: JSON.parse(status.body) } : {}, modelDeliveries: [],
    };
    return { physical, held, release: messageRelease, reads: [], views: {}, probe: {
      world: input => ({ entries: messageState(input.entries.map(e => JSON.parse(e.text) as BookEntry)),
        chain: new ChainReader(input.genesis, schemas).read(input.entries) }),
      operational: input => {
        const commits = physical.commits.map(commit => ({
          ...commit, entries: input.entries.filter(e => commit.entries.some(old => old.seq === e.seq)),
          records: input.ledger.filter(r => (r.position as { commit?: number } | undefined)?.commit === commit.commit)
            .map(r => ({ text: json(r) })),
        }));
        deepStrictEqual(commits.flatMap(c => c.entries), input.entries);
        deepStrictEqual(commits.flatMap(c => c.records.map(r => JSON.parse(r.text))), input.ledger);
        return operational(foldState(commits).state);
      },
      released: () => { throw new Error('this message fixture has no release stream'); },
      reply: (input, requestToken) => {
        const rendered = messageOperations({ schemas, written: () => written,
          book: messageBook(() => input.entries.map(e => JSON.parse(e.text) as BookEntry)) }).get('message')!;
        const operation = 'message';
        const payload = (observations.payload ?? b1Payload) as typeof b1Payload;
        const digest = createHash('sha256').update(json({ operation, payload })).digest('hex');
        return JSON.parse(rendered.render(input.receipt as unknown as Receipt, {
          token: requestToken, sender, generation: 1, operation, digest, payload,
        }));
      },
    } };
  };
  const sampleHeld = () => {
    if (observations.refusal === undefined) return;
    const { occasions, frontiers, notices, tails } = fold.state;
    observations.refusal(structuredClone({ entries, chain: writer.head.chain, occasions, frontiers, notices, tails }));
  };
  desk.seed(fold.state);
  sampleHeld();
  await observations.settled?.('start', capture);
  transport.serve({ connected: () => undefined, arrive: async a => {
    if (a.kind === 'catch-up') throw new Error('no catch-up in this M1 mechanism');
    const answer = await (a.kind === 'status' ? desk.status(a) : desk.request(a));
    sampleHeld();
    if (a.kind === 'request') await observations.settled?.('request', capture);
    return answer;
  } });
}
// Independently scripted, fixed expected histories. A message lays no engine
// act on the speaker; it is itself the declaration. It writes one said entry.
function point(kind: DurablePrefixContract['kind'], engine: number, commit: number): DurablePrefixContract {
  return {
    kind, engine, commit,
    book: { genesis, batches: commit === 0 ? [] : [{ commit: 1, entries: ['said'], moment }] },
    warrants: { players: roster, entries: commit === 0 ? [] : [{ seq: 1, signature: 'said', acts: [] }] },
    audiences: { players: roster, written: commit === 0 ? [] : [{ seq: 1, audience: { present: [{ who: 'hans' }] } }] },
    readable: commit === 0 ? {} : { [token]: [1] },
  };
}
const clean = [point('acquire', 1, 0), point('durable', 1, 1), point('end', 1, 1)];
const recovered = [point('acquire', 1, 0), point('durable', 1, 1), point('acquire', 2, 1), point('end', 2, 1)];
function scenario(expected: readonly DurablePrefixContract[], observed: DurablePoint[] = [], store: () => MemoryStore = () => new MemoryStore(genesis)): PartialScenario {
  return { schedule, engine, store, durableAudit: () => {
    const check = durablePrefixObserver(expected);
    return p => { observed.push(p); return check(p); };
  } };
}
// Independent exact B1 receipt and wire bytes, from Part 8 §§4–5 and
// the scheduled first and only message (not a clean engine run).
const json = (value: unknown): string => canonicalize(value) ?? '';
const wrote = json({ token, generation: 1, answer: 'wrote', batches: [1] });
const wroteReceipt = json({ kind: 'receipt', token, generation: 1, answer: 'wrote', batches: [1], as_of: 1,
  position: { commit: 1, at: 1, n: 1 } });
const send = (message: string, body: string, receipt: string): SendObligation => ({
  to: sender, token, message, body: { kind: 'reply', body },
  dependencies: [{ kind: 'record', commit: 1, text: receipt }],
});
const writtenTraffic = (restart: boolean): TrafficObligations => ({
  sends: [...(restart ? [] : [send('reply', wrote, wroteReceipt)]), send('status answer', wrote, wroteReceipt)],
  answers: { [token]: { first: wrote } },
});
test('actual B1 durable prefixes satisfy independent chain, time, warrant, audience, ledger and stored schemas', async () => {
  const seen: DurablePoint[] = [];
  const outcome = await play(scenario(clean, seen));
  strictEqual(outcome.store.length, 1);
  checkActualTraffic(outcome.events, seen, writtenTraffic(false));
  throws(() => checkActualTraffic(outcome.events, seen.filter(p => p.kind !== 'durable'), writtenTraffic(false)), /missing actual durable/);
  deepStrictEqual(seen.map(p => [p.kind, p.engine, p.head.commit]), [['acquire', 1, 0], ['durable', 1, 1], ['end', 1, 1]]);
  const replies = outcome.events.flatMap(e => e.kind === 'delivery' ? [e.body] : []);
  strictEqual(replies.length, 2);
  deepStrictEqual(replies, [ { kind: 'reply', body: '{"answer":"wrote","batches":[1],"generation":1,"token":"msg-token-00000001"}' },
    { kind: 'reply', body: '{"answer":"wrote","batches":[1],"generation":1,"token":"msg-token-00000001"}' } ]);
});
test('present kill retains old-life durable observation and independently checks fresh acquisition', async () => {
  const unfaulted = await play(scenario(clean));
  const inStore = trace(unfaulted).find(b => b.class === 'store' && b.moment === 'in the store')!;
  const seen: DurablePoint[] = [];
  const s = scenario(recovered, seen);
  const outcome = await play({ ...s, schedule: { ...schedule, faults: [{ boundary: inStore, verdict: { killed: true, present: true, down: 5 } }] } });
  strictEqual(outcome.store.length, 1);
  checkActualTraffic(outcome.events, seen, writtenTraffic(true));
  deepStrictEqual(seen.map(p => [p.kind, p.engine, p.head.commit]), [['acquire', 1, 0], ['durable', 1, 1], ['acquire', 2, 1], ['end', 2, 1]]);
  deepStrictEqual(seen[1]!.commits, seen[2]!.commits);
  const replies = outcome.events.flatMap(e => e.kind === 'delivery' ? [e.body] : []);
  strictEqual(replies.length, 1);
  deepStrictEqual(replies[0]!, { kind: 'reply', body: '{"answer":"wrote","batches":[1],"generation":1,"token":"msg-token-00000001"}' });
});
test('actual B1 checkpoint resume observes the restored durable prefix and remaining status', async () => {
  const checkpoints: Checkpoint[] = [];
  const whole = await play(scenario(clean), undefined, async h => {
    const cp = await h.checkpoint();
    if (cp !== null && cp.input === 1 && cp.store.length === 1) checkpoints.push(cp);
  });
  const checkpoint = checkpoints.at(-1);
  ok(checkpoint, 'a quiescent checkpoint after B1 and before the status input must exist');
  strictEqual(checkpoint.lives, 1);
  strictEqual(checkpoint.events.filter(e => e.kind === 'delivery').length, 1);
  const expected = [point('resume', 1, 1), point('end', 1, 1)];
  const seen: DurablePoint[] = [];
  const resumed = await play({
    ...scenario(expected, seen),
    durableAudit: (_schedule, from) => {
      deepStrictEqual(from, checkpoint);
      const check = durablePrefixObserver(expected);
      return p => { seen.push(p); return check(p); };
    },
  }, checkpoint);
  deepStrictEqual(resumed, whole);
  deepStrictEqual(seen.map(p => [p.kind, p.engine, p.head.commit]), [['resume', 1, 1], ['end', 1, 1]]);
  deepStrictEqual(seen[0]!.commits, checkpoint.store);
  // Check all traffic, including the message reply from before the checkpoint.
  // The old commit is supported by the retained physical observation, not by
  // an observation fabricated from the plan recorded in the event trace.
  checkActualTraffic(resumed.events, seen, writtenTraffic(false), checkpoint);
  throws(() => checkActualTraffic(resumed.events, seen, writtenTraffic(false)), /P8-I1: resume lacks its checkpoint prefix/);
  const history = checkpoint.durablePoints;
  ok(history, 'audited checkpoint must retain detached physical observations');
  const missing = { ...checkpoint, durablePoints: history.filter(p => p.kind !== 'durable') };
  throws(() => checkActualTraffic(resumed.events, seen, writtenTraffic(false), missing),
    { name: 'InvariantFailure', message: 'P8-I1: resumed physical prefix or event history differs from checkpoint' });

  // M1.24oi-r0-F1: mutate exactly one reconciliation input at a time on the
  // actual audited B1 history. Match the reconciliation diagnostic, so a
  // later traffic check (or an unrelated exception) cannot mask a removed
  // reconciliation branch. The unchanged history passed just above.
  const mismatch = { name: 'InvariantFailure', message: 'P8-I1: resumed physical prefix or event history differs from checkpoint' };
  const misplaced = { name: 'InvariantFailure', message: 'P8-I1: missing or misplaced physical checkpoint observations' };
  const wrongEvents = resumed.events.map((e, i) => i === 0 ? { ...e, at: e.at + 1 } : e);
  throws(() => checkActualTraffic(wrongEvents, seen, writtenTraffic(false), checkpoint), mismatch, 'prior event changed');
  const wrongPrefixStore = { ...checkpoint, durablePoints: history.map((p, i) =>
    i === history.length - 1 ? { ...p, commits: [] } : p) };
  throws(() => checkActualTraffic(resumed.events, seen, writtenTraffic(false), wrongPrefixStore), mismatch, 'checkpoint physical commits differ');
  const wrongResumeStore = seen.map(p => p.kind === 'resume' ? { ...p, commits: [] } : p);
  throws(() => checkActualTraffic(resumed.events, wrongResumeStore, writtenTraffic(false), checkpoint), mismatch, 'resume physical commits differ despite unchanged head');
  const wrongHead = seen.map(p => p.kind === 'resume' ? { ...p, head: { ...p.head, seq: p.head.seq + 1 } } : p);
  throws(() => checkActualTraffic(resumed.events, wrongHead, writtenTraffic(false), checkpoint), mismatch, 'resume head differs');
  const wrongResumeLife = seen.map(p => p.kind === 'resume' ? { ...p, engine: p.engine + 1 } : p);
  throws(() => checkActualTraffic(resumed.events, wrongResumeLife, writtenTraffic(false), checkpoint), misplaced, 'wrong resumed life');
  const wrongPrefixLife = { ...checkpoint, durablePoints: history.map((p, i) =>
    i === history.length - 1 ? { ...p, engine: p.engine + 1 } : p) };
  throws(() => checkActualTraffic(resumed.events, seen, writtenTraffic(false), wrongPrefixLife), misplaced, 'wrong last prefix life');
  const wrongFirst = { ...checkpoint, durablePoints: history.map((p, i) =>
    i === 0 ? { ...p, kind: 'resume' as const } : p) };
  throws(() => checkActualTraffic(resumed.events, seen, writtenTraffic(false), wrongFirst), misplaced, 'prefix does not start with acquisition');

  // M1.24oi-r1 N1: isolate all remaining physical checkpoint shape guards.
  strictEqual(history.length, 2);
  ok(history[1]!.events < checkpoint.events.length);
  const prematureEnd = { ...checkpoint, durablePoints: history.map((p, i) =>
    i === 1 ? { ...p, kind: 'end' as const } : p) };
  throws(() => checkActualTraffic(resumed.events, seen, writtenTraffic(false), prematureEnd), misplaced, 'end inside checkpoint prefix');
  const futurePoint = { ...checkpoint, durablePoints: history.map((p, i) =>
    i === 1 ? { ...p, events: checkpoint.events.length + 1 } : p) };
  throws(() => checkActualTraffic(resumed.events, seen, writtenTraffic(false), futurePoint), misplaced, 'point beyond checkpoint events');
  const reversedPoints = { ...checkpoint, durablePoints: history.map((p, i) =>
    i === 0 ? { ...p, events: history[1]!.events + 1 } : p) };
  throws(() => checkActualTraffic(resumed.events, seen, writtenTraffic(false), reversedPoints), misplaced, 'nonmonotonic event positions');
  const wrongResumeKind = seen.map((p, i) => i === 0 ? { ...p, kind: 'acquire' as const } : p);
  throws(() => checkActualTraffic(resumed.events, wrongResumeKind, writtenTraffic(false), checkpoint), misplaced, 'fresh acquisition instead of resume');

  const changed = { ...checkpoint, durablePoints: history.map(p => p.kind === 'durable' ? { ...p, genesis: 'changed' } : p) };
  throws(() => checkActualTraffic(resumed.events, seen, writtenTraffic(false), changed), /P8-I1: resumed physical prefix/);
  const { durablePoints: _discarded, ...withoutHistory } = checkpoint;
  await rejects(play(scenario(expected), withoutHistory), /P8-I1: audited resume lacks physical checkpoint history/);
  const wrongResume = seen.map(p => p.kind === 'resume' ? { ...p, events: p.events - 1 } : p);
  throws(() => checkActualTraffic(resumed.events, wrongResume, writtenTraffic(false), checkpoint), /P8-I1: missing or misplaced/);
  // A census that mistakes the checkpoint restoration for a fresh acquisition
  // must fail on the actual resume observation, not merely on an end count.
  await rejects(play(scenario([point('acquire', 1, 1), point('end', 1, 1)]), checkpoint),
    /P9-I1: missing, extra or misplaced/);
});
test('actual B1 traffic binding runs on clean, rehearsal and checkpoint-prefixed fault schedules', async () => {
  const s: PartialScenario = {
    ...scenario(clean),
    durableAudit: (_schedule, from) => {
      if (from === undefined) return durablePrefixObserver(clean);
      // A quiescent checkpoint after the message input is processed must have
      // its one durable commit. Derive the expectation from the schedule's
      // position, not from the checkpoint store or a held engine view.
      const written = from.input >= 1;
      return durablePrefixObserver([point('resume', 1, written ? 1 : 0),
        ...(written ? [] : [point('durable', 1, 1)]), point('end', 1, 1)]);
    },
    trafficObligations: () => writtenTraffic(false),
  };
  const rehearsed = await rehearse(s);
  ok(rehearsed.checkpoints.some(cp => cp.input === 1 && cp.store.length === 1), 'no trusted checkpoint after B1');
  const statusSent = trace(rehearsed.clean).find(b => b.class === 'send' && b.moment === 'sent' && b.message === 'status answer')!;
  const cp = rehearsed.checkpoints.filter(c => c.boundaries < statusSent.ordinal).at(-1);
  ok(cp && cp.input === 1, 'fault must use the post-B1 checkpoint');
  const outcome = await faulted(s, { boundary: statusSent, verdict: 'lost' }, rehearsed.checkpoints);
  strictEqual(outcome.events.filter(e => e.kind === 'lost' && e.message === 'status answer').length, 1);
  // Wrong independent obligations must fail through play/faulted, not merely
  // when a caller remembers to invoke the checker afterwards.
  await rejects(faulted({ ...s, trafficObligations: () => ({ ...writtenTraffic(false), sends: [] }) },
    { boundary: statusSent, verdict: 'lost' }, rehearsed.checkpoints), /P8-I1: unaccounted send/);
  await rejects(play({ schedule, engine, store: () => new MemoryStore(genesis),
    trafficObligations: () => writtenTraffic(false) }), /P8-I1: traffic binding needs independent obligations and a physical audit/);
});

test('an unlisted durable write or restart cannot silently pass the independent prefix census', async () => {
  await rejects(play(scenario([clean[0]!, clean[2]!])), /P9-I1: missing, extra or misplaced/);
  const unfaulted = await play(scenario(clean));
  const inStore = trace(unfaulted).find(b => b.class === 'store' && b.moment === 'in the store')!;
  await rejects(play({ ...scenario(clean), schedule: { ...schedule, faults: [{ boundary: inStore, verdict: { killed: true, present: true, down: 5 } }] } }), /P9-I1: missing, extra or misplaced/);
});
test('observer reads the backing bytes, not the valid proposed commit', async () => {
  class WrongBytes extends MemoryStore {
    override async commit(plan: CommitPlan) {
      return super.commit({ ...plan, entries: plan.entries.map(e => {
        const value = JSON.parse(e.text);
        return { ...e, text: canonicalJson({ ...value, prev: '0'.repeat(64) }) };
      }) });
    }
  }
  await rejects(play(scenario(clean, [], () => new WrongBytes(genesis))), /P7-I1: wrong predecessor/);
});

test('actual B20 refusal and repeated token preserve the book and use the adopted acknowledgement', async () => {
  // Schema rejection of a missing text, without an act or a world fact.
  const payload = { character: 'hans' };
  const request = { kind: 'request', sender, generation: 1, token, operation: 'message', payload: json(payload) } as const;
  const refusedSchedule: Schedule = { ...schedule, inputs: [
    { at: 10, kind: 'arrival', arrival: request },
    { at: 40, kind: 'arrival', arrival: request },
  ] };
  const census = clean.map((p): DurablePrefixContract => ({ ...p, book: { genesis, batches: [] }, warrants: { players: roster, entries: [] },
    audiences: { players: roster, written: [] }, readable: p.commit === 0 ? {} : { [token]: [] } }));
  const seen: DurablePoint[] = [];
  const held: unknown[] = [];
  const outcome = await play({ ...scenario(census, seen), schedule: refusedSchedule,
    engine: ports => engine(ports, { refusal: state => held.push(state) }),
  });
  const committed = outcome.store[0]!;
  strictEqual(outcome.store.length, 1);
  strictEqual(committed.entries.length, 0);
  const receipt = JSON.parse(committed.records[1]!.text);
  // The adopted schema requires a prose stands_if; the specification does not
  // freeze its exact wording. Independently fix the code and path, require the
  // actual nonempty remedy, then demand the same remedy on the wire.
  const remedy = receipt.reply?.refused?.[0]?.stands_if;
  if (typeof remedy !== 'string' || remedy.trim() === '') throw new Error('missing refusal remedy');
  const reply = { refused: [{ code: 'request-invalid', path: '/text', stands_if: remedy }] };
  const wire = json({ token, generation: 1, answer: 'refused', ...reply });
  const rawReceipt = json({ kind: 'receipt', token, generation: 1, answer: 'refused', reply, as_of: 0,
    position: { commit: 1, at: 0, n: 1 } });
  const expected = { sends: [send('reply', wire, rawReceipt), send('reply', wire, rawReceipt)],
    answers: { [token]: { first: wire, receiptReply: json(reply) } } };
  checkActualTraffic(outcome.events, seen, expected);
  // The actual wire must not be reconstructed from the receipt for observation.
  const bodies = outcome.events.flatMap(e => e.kind === 'delivery' && typeof e.body === 'object' && e.body.kind === 'reply'
    ? [JSON.parse(e.body.body)] : []);
  strictEqual(bodies.length, 2);
  // The raw prefix is separate from the state's live sample. The refusal
  // may add one ledger-only receipt while leaving the held chain, fiction
  // and occasion/disclosure state as the original desk held them.
  strictEqual(held.length, 3, 'acquisition, refused request and exact replay must all be sampled');
  const before = seen[0]!, after = seen[1]!, replayed = seen.at(-1)!;
  const observed: RefusalObservation = {
    before: { commits: before.commits, state: held[0] },
    after: { commits: after.commits, state: held[1] }, reply: bodies[0],
    afterReplay: { commits: replayed.commits, state: held[2] }, replay: bodies[1],
  };
  const obligation = { token, generation: 1, sender, operation: 'message', payload, reply };
  checkRefusal(observed, obligation);
  const changedHeld = { ...observed, after: {
    ...observed.after, state: { ...(held[1] as object), occasions: new Map([['unexpected', 'working']]) },
  } };
  throws(() => checkRefusal(changedHeld, obligation),
    { name: 'InvariantFailure', message: 'P7-I12: refusal changes world or occasion state' });
});

// M1.24oj/ozq: independent schedules, not transcripts of a clean run.
// Each loss is named in the precommitted trace, including the new life after
// a store cut. A present cut keeps the first write; an absent cut does not.
// The absent schedules explicitly provide the sender's subsequent inputs.
// These are focused B1/B20 mechanisms, not an opening-phase or whole matrix.
type MessageCut = 'none' | 'present' | 'absent';
type MessageFaultPlan = { readonly cut: MessageCut; readonly lost: readonly number[] };
type MessageSend = { readonly ordinal: number; readonly message: 'reply' | 'status answer' };
const loss = (ordinal: number, message: MessageSend['message']) =>
  ({ boundary: { class: 'send', ordinal, moment: 'sent', message }, verdict: 'lost' } as const);
const storeCut = (present: boolean) =>
  ({ boundary: { class: 'store', ordinal: 3, moment: 'in the store' },
    verdict: { killed: true, present, down: 5 } } as const);
const b1Absent: Schedule = { ...schedule, inputs: [
  ...schedule.inputs,
  { at: 70, kind: 'arrival', arrival: { kind: 'request', sender, generation: 1, token, operation: 'message', payload: JSON.stringify(b1Payload) } },
  { at: 90, kind: 'arrival', arrival: { kind: 'status', sender, generation: 1, token } },
] };
const b1AbsentSends = [{ ordinal: 6, message: 'status answer' }, { ordinal: 12, message: 'reply' },
  { ordinal: 15, message: 'status answer' }] as const;
const b20AbsentSends = [{ ordinal: 9, message: 'reply' }, { ordinal: 12, message: 'reply' }] as const;
function messageSends(cut: MessageCut, lastMessage: MessageSend['message'],
    absentSends: readonly MessageSend[]): readonly MessageSend[] {
  return cut === 'absent' ? absentSends : cut === 'present' ? [{ ordinal: 6, message: lastMessage }] :
    [{ ordinal: 6, message: 'reply' }, { ordinal: 9, message: lastMessage }];
}
function messageFaultPlan(s: Schedule, ordinary: Schedule, absent: Schedule,
    lastMessage: MessageSend['message'], absentSends: readonly MessageSend[]): MessageFaultPlan {
  const noScript = (): never => { throw new InvariantFailure('P8-I1', 'no independent traffic script for this fault or input schedule'); };
  let cut: MessageCut = 'none';
  const first = s.faults[0];
  if (first !== undefined && typeof first.verdict === 'object') {
    const v = first.verdict;
    if (json(first.boundary) !== json(storeCut(true).boundary) || v.killed !== true ||
        typeof v.present !== 'boolean' || v.down !== 5 || (v.step ?? 0) !== 0) noScript();
    cut = v.present ? 'present' : 'absent';
  }
  if (json({ ...s, faults: [] }) !== json(cut === 'absent' ? absent : ordinary)) noScript();
  const available = messageSends(cut, lastMessage, absentSends);
  const lost: number[] = [];
  for (const f of s.faults.slice(cut === 'none' ? 0 : 1)) {
    if (f.verdict !== 'lost' || f.boundary.ordinal <= (lost.at(-1) ?? 0) ||
        !available.some(b => json(loss(b.ordinal, b.message).boundary) === json(f.boundary))) noScript();
    lost.push(f.boundary.ordinal);
  }
  return { cut, lost };
}
function b1Fault(s: Schedule): MessageFaultPlan {
  return messageFaultPlan(s, schedule, b1Absent, 'status answer', b1AbsentSends);
}
function messagePrefixes(fault: MessageFaultPlan, lastMessage: MessageSend['message']): readonly TrafficPrefixContract[] {
  let life = 1, ordinal = 0, sends = 0;
  let receipts: readonly string[] = [];
  const result: TrafficPrefixContract[] = [];
  const event = (kind: TrafficPrefixContract['kind'], boundary?: Boundary) => {
    if (kind === 'commit') receipts = [token];
    if (kind === 'delivery' || kind === 'lost') sends++;
    result.push({ kind, engine: life, sends, receipts, ...(boundary === undefined ? {} : { boundary }) });
  };
  const boundary = (cls: Boundary['class'], moment: string, message?: string) =>
    event('boundary', { class: cls, ordinal: ++ordinal, moment, ...(message === undefined ? {} : { message }) });
  const arrival = (message: 'request' | 'status question') => {
    event('arrival'); boundary('arrive', 'arrived', message);
  };
  const write = () => {
    boundary('store', 'before call'); boundary('store', 'in the store');
  };
  const deliver = (message: MessageSend['message']) => {
    boundary('send', 'before send', message); boundary('send', 'sent', message);
    event(fault.lost.includes(ordinal) ? 'lost' : 'delivery');
  };
  arrival('request'); write();
  if (fault.cut !== 'absent') event('commit');
  if (fault.cut === 'none') {
    boundary('store', 'reported'); deliver('reply');
  } else life = 2;
  arrival(lastMessage === 'reply' ? 'request' : 'status question');
  if (fault.cut === 'absent' && lastMessage === 'reply') {
    write(); event('commit'); boundary('store', 'reported');
  }
  deliver(lastMessage);
  if (fault.cut === 'absent') {
    arrival('request');
    if (lastMessage === 'status answer') {
      write(); event('commit'); boundary('store', 'reported');
    }
    deliver('reply');
    if (lastMessage === 'status answer') {
      arrival('status question'); deliver('status answer');
    }
  }
  return result;
}
function b1Prefixes(s: Schedule): readonly TrafficPrefixContract[] {
  return messagePrefixes(b1Fault(s), 'status answer');
}
function b1Traffic(s: Schedule): TrafficObligations {
  const fault = b1Fault(s);
  if (fault.cut !== 'absent') return writtenTraffic(fault.cut === 'present');
  const ordinary = writtenTraffic(false);
  return { ...ordinary, sends: [
    { to: sender, token, message: 'status answer', body: { kind: 'token', state: 'unknown' }, dependencies: [] },
    ...ordinary.sends,
  ] };
}
function b1PhysicalPrefixes(s: Schedule, from?: Checkpoint): readonly DurablePrefixContract[] {
  const fault = b1Fault(s);
  if (from === undefined) {
    if (fault.cut === 'absent') return [point('acquire', 1, 0), point('acquire', 2, 0),
      point('durable', 2, 1), point('end', 2, 1)];
    return fault.cut === 'present' ? recovered : clean;
  }
  // A clean checkpoint cannot stand in for a fault which already fell.
  if (fault.cut !== 'none' || fault.lost.some(n => n <= from.boundaries) || ![6, 9].includes(from.boundaries))
    throw new InvariantFailure('P9-I1', 'unlisted independent checkpoint boundary');
  return [point('resume', 1, 1), point('end', 1, 1)];
}
function auditedB1() {
  return {
    ...scenario(clean),
    trafficObligations: b1Traffic,
    trafficPrefixes: b1Prefixes,
    durableAudit: (s: Schedule, from?: Checkpoint) => durablePrefixObserver(b1PhysicalPrefixes(s, from)),
  };
}

test('actual B1 checks each traffic prefix online: clean, rehearsed, lost status and present kill', async () => {
  const s = auditedB1();
  const rehearsed = await rehearse(s);
  const checkpoint = rehearsed.checkpoints.find(cp => cp.boundaries === 6);
  ok(checkpoint, 'independent post-reply checkpoint must be trusted');
  const lost: Boundary = { class: 'send', ordinal: 9, moment: 'sent', message: 'status answer' };
  const outcome = await faulted(s, { boundary: lost, verdict: 'lost' }, rehearsed.checkpoints);
  strictEqual(outcome.events.filter(e => e.kind === 'lost').length, 1);
  const present: Boundary = { class: 'store', ordinal: 3, moment: 'in the store' };
  const restarted = await faulted(s, { boundary: present, verdict: { killed: true, present: true, down: 5 } });
  strictEqual(restarted.events.filter(e => e.kind === 'delivery').length, 1);
  strictEqual(restarted.store.length, 1);
});

test('actual B1 prefix checks fail closed on omitted, extra, wrong boundary, receipt and send obligations', async () => {
  const s = auditedB1();
  const alter = (f: (p: readonly TrafficPrefixContract[]) => readonly TrafficPrefixContract[]): PartialScenario =>
    ({ ...s, trafficPrefixes: schedule => f(b1Prefixes(schedule)) });
  await rejects(play(alter(p => p.slice(1))), /P8-I1: missing, extra or misplaced independent traffic prefix/);
  await rejects(play(alter(p => [...p, p.at(-1)!])), /P8-I1: unreached independent traffic prefix/);
  await rejects(play(alter(p => p.map((x, i) => i === 1 ? { ...x, boundary: { ...x.boundary!, ordinal: 99 } } : x))),
    /P8-I1: traffic prefix boundary differs/);
  await rejects(play(alter(p => p.map(x => x.kind === 'commit' ? { ...x, receipts: [] } : x))),
    /P8-I4: missing independent answer obligation/);
  await rejects(play(alter(p => p.map(x => x.kind === 'delivery' && x.sends === 1 ? { ...x, sends: 0 } : x))),
    /P8-I1: unaccounted send/);
  const { trafficObligations: _absent, ...noTraffic } = s;
  await rejects(play(noTraffic), /P8-I1: traffic prefixes need independent obligations and a physical audit/);
  // A bad checkpoint prefix must be rejected before the new life starts.
  const { checkpoints } = await rehearse(s);
  const cp = checkpoints.find(c => c.boundaries === 6)!;
  await rejects(play(s, { ...cp, events: cp.events.map((e, i) => i === 0 ? { ...e, engine: 9 } : e) }),
    /P8-I1: missing, extra or misplaced independent traffic prefix/);
});

test('actual physical prefix reconciliation runs before a wrong store write can be reported', async () => {
  class WrongBytes extends MemoryStore {
    override async commit(plan: CommitPlan) {
      return super.commit({ ...plan, entries: plan.entries.map(e => ({ ...e, text: e.text + ' ' })) });
    }
  }
  await rejects(play({ ...auditedB1(), store: () => new WrongBytes(genesis) }),
    /P8-I1: commit event differs from actual durable bytes or boundary/);
});

test('physical observations are detached from an aliasing store and auditor mutation cannot rewrite checkpoint history', async () => {
  // A store adapter is allowed to expose references; the observer owns the
  // detachment. Mutate the actual nested entry and head after observing.
  const whole = await play(auditedB1());
  const raw = whole.store[0]!;
  const entry = { ...raw.entries[0]! };
  const mutable = { ...raw, entries: [entry] };
  const head = { commit: 1, seq: 1 };
  class AliasingStore extends MemoryStore {
    override async head() { return head; }
    override async commits(_from: number, _to: number) { return [mutable]; }
  }
  const observed = await readDurablePoint(new AliasingStore(genesis), { kind: 'durable', engine: 1, at: 0, events: 5 });
  const original = structuredClone(observed);
  entry.text = 'displaced branch';
  head.seq = 99;
  deepStrictEqual(observed, original, 'later store mutation must not change the observed prefix');

  const s = auditedB1();
  const checkpoints: Checkpoint[] = [];
  await play({ ...s, durableAudit: (schedule, from) => {
    const audit = s.durableAudit!(schedule, from);
    return async p => {
      await audit(p);
      if (p.kind === 'durable') (p.commits[0]!.entries[0]! as { text: string }).text = 'auditor mutation';
    };
  } }, undefined, async h => {
    const cp = await h.checkpoint();
    if (cp !== null && cp.boundaries === 6) checkpoints.push(cp);
  });
  const cp = checkpoints.at(-1);
  ok(cp?.durablePoints);
  deepStrictEqual(cp.durablePoints.find(p => p.kind === 'durable')!.commits, whole.store);
  deepStrictEqual(await play(s, cp), whole);
});

test('r0-F1: each malformed independent B1 traffic prefix guard rejects at its own diagnostic', async () => {
  const s = auditedB1();
  const baseline = b1Prefixes(schedule);
  const cases: readonly [string, (x: TrafficPrefixContract, i: number, p: readonly TrafficPrefixContract[]) => TrafficPrefixContract][] = [
    ['send count decreases after the first reply', (x, i, p) =>
      p[i - 1]?.kind === 'delivery' && p[i - 1]!.sends === 1 ? { ...x, sends: 0 } : x],
    ['send count exceeds the complete script', (x, i, p) =>
      i === p.length - 1 ? { ...x, sends: writtenTraffic(false).sends.length + 1 } : x],
    ['duplicate receipt token', x => x.kind === 'commit' ? { ...x, receipts: [token, token] } : x],
    ['unknown receipt token', x => x.kind === 'commit' ? { ...x, receipts: [token, 'unknown-token-00001'] } : x],
    ['receipt disappears after its commit', (x, i, p) =>
      p[i - 1]?.kind === 'commit' ? { ...x, receipts: [] } : x],
  ];
  for (const [label, mutate] of cases) {
    const script = baseline.map((x, i, p) => mutate(x, i, p));
    strictEqual(script.filter((x, i) => x !== baseline[i]).length, 1, label);
    await rejects(play({ ...s, trafficPrefixes: () => script }),
      { name: 'InvariantFailure', message: 'P8-I4: invalid independent traffic prefix obligations' }, label);
  }
});

test('r0-F2: play propagates the exact traffic audit failure even when the engine catches it', async () => {
  // The actual B1 engine opens normally. A minimally wrapped engine then
  // attempts an unplanned notice before the first scheduled arrival.
  const s = auditedB1();
  let caught: unknown;
  let continued = false;
  await rejects(play({ ...s, engine: async ports => {
    await engine(ports);
    try {
      ports.transport.send({ party: 'steward', campaign: 'p05' }, 'unexpected notice');
    } catch (error) {
      caught = error;
    }
    continued = true; // the engine did not propagate the failure
  } }), (error: unknown) => {
    ok(continued, 'the wrapped engine must have caught the failure and continued');
    ok(caught instanceof InvariantFailure);
    strictEqual(caught.message, 'P8-I1: missing, extra or misplaced independent traffic prefix at event 1');
    // A later mismatch is not evidence that the original audit refusal was
    // latched; compare the actual error identity rather than a broad regex.
    strictEqual(error, caught, 'play must report the swallowed audit error itself');
    return true;
  });
});

test('r0-F2: mutating the auditor event after observe cannot change either traffic history', async () => {
  const whole = await play(auditedB1());
  const audit = trafficPrefixAudit(b1Prefixes(schedule), writtenTraffic(false));
  const durable = durablePrefixObserver(clean);
  const points: DurablePoint[] = [];
  let mutated = 0;
  // Use the actual B1 engine and both real observers, with an intervening
  // auditor that deliberately mutates its own detached event after observe.
  const h = new Harness({
    schedule, engine, store: new MemoryStore(genesis),
    durableAudit: async p => {
      points.push(structuredClone(p));
      audit.physical(points);
      await durable(p);
    },
    eventAudit: event => {
      audit.observe(event);
      if (event.kind === 'delivery') {
        ok(typeof event.body === 'object' && event.body.kind === 'reply');
        (event.body as { body: string }).body = 'auditor mutation';
        mutated++;
      }
    },
  });
  await h.run();
  // Mutating the first reply tests the oracle's retained prefix at the next
  // event; mutating the last also tests its physical/end checks and finish.
  audit.finish();
  strictEqual(mutated, 2, 'both actual reply observations must be mutated');
  deepStrictEqual(h.events, whole.events, 'the harness history must not alias the auditor argument');
  checkActualTraffic(h.events, points, writtenTraffic(false));
});

test('a checkpoint taken after actual B1 resumption retains the original physical history', async () => {
  const s = auditedB1();
  const { clean: whole, checkpoints } = await rehearse(s);
  const first = checkpoints.find(cp => cp.boundaries === 6);
  ok(first?.durablePoints);
  const second: Checkpoint[] = [];
  deepStrictEqual(await play(s, first, async h => {
    const cp = await h.checkpoint();
    if (cp !== null && cp.boundaries === 9) second.push(cp);
  }), whole);
  const later = second.at(-1);
  ok(later?.durablePoints, 'the resumed run must itself yield a physical checkpoint');
  deepStrictEqual(later.durablePoints.map(p => [p.kind, p.engine, p.head.commit]),
    [['acquire', 1, 0], ['durable', 1, 1], ['resume', 1, 1]]);
  deepStrictEqual(later.durablePoints.slice(0, first.durablePoints.length), first.durablePoints);
  strictEqual(later.durablePoints[2]!.events, first.events.length);
  // A second resume must reconcile the original commit and both acquisitions,
  // not rely on a manufactured durable observation or a new empty history.
  deepStrictEqual(await play(s, later), whole);
});

test('actual B1 rejects a rewrite of a reported entry at the physical end', async () => {
  const s = auditedB1();
  const store = new MemoryStore(genesis);
  await play({ ...s, store: () => store });

  let rewrite = false;
  class RewritingStore extends MemoryStore {
    override async commits(from: number, to: number) {
      const commits = await super.commits(from, to);
      if (!rewrite) return commits;
      return commits.map(commit => ({ ...commit, entries: commit.entries.map(entry => {
        const value = JSON.parse(entry.text);
        return { ...entry, text: canonicalJson({ ...value, payload: { ...value.payload, text: 'I leave.' } }) };
      }) }));
    }
  }

  await rejects(play({ ...s, store: () => new RewritingStore(genesis) }, undefined, async h => {
    rewrite ||= h.events.some(e => e.kind === 'delivery' && e.message === 'status answer');
  }), { name: 'InvariantFailure', message: 'P8-I1: physical prefix changed without an observed append' });
  ok(rewrite, 'the rewrite is armed after the actual status answer');
});

test('actual checkpoint resume rejects a changed historical acquisition even when the copied state agrees', async () => {
  const s = auditedB1();
  const { clean, checkpoints } = await rehearse(s);
  const checkpoint = checkpoints.find(cp => cp.boundaries === 6);
  ok(checkpoint?.durablePoints);
  deepStrictEqual(await play(s, checkpoint), clean);

  // Keep the last physical observation and the actual checkpoint copy intact.
  const changed = { ...checkpoint, durablePoints: checkpoint.durablePoints.map((point, index) =>
    index === 0 ? { ...point, genesis: '{"campaign":"another-campaign"}' } : point) };
  await rejects(play(s, changed),
    { name: 'InvariantFailure', message: 'P8-I1: physical prefix changed without an observed append' });
});

// The held census is fixed before running, alongside the separate physical
// and traffic scripts. A present kill leaves a physical B1 write but cannot
// produce a held reply observation from the dead first engine.
function bindB1State(s: Schedule, from: Checkpoint | undefined, observe: StateObservation,
    alter: (point: M1StateObservation) => M1StateObservation) {
  const fault = b1Fault(s);
  if (from !== undefined && from.lives !== 1) {
    throw new InvariantFailure('P9-I1', 'no independent held-state census for this checkpoint');
  }
  const plan: M1StateBoundaryIdentity[] = b1PhysicalPrefixes(s, from)
    .filter(p => !(fault.cut === 'present' && p.kind === 'durable'))
    .map(p => ({ id: p.kind + ':' + p.engine, kind: p.kind, engine: p.engine, commit: p.commit }));
  let next = 0;
  let engineNumber = 0;
  let lastCapture: CaptureMessageState | undefined;
  const sample = async (kind: M1StateBoundaryIdentity['kind'], capture: CaptureMessageState) => {
    const expected = plan[next++];
    if (expected === undefined || expected.kind !== kind || expected.engine !== engineNumber) {
      throw new InvariantFailure('P9-I1', 'unexpected settled B1 observation');
    }
    const observed = alter({ id: expected.id, kind, engine: engineNumber, ...await capture() });
    const n = expected.commit;
    const digest = createHash('sha256').update(observed.physical.commits[n - 1]?.entries.at(-1)?.text ?? genesis).digest('hex');
    observe(observed, {
      id: expected.id, prefix: point(kind, engineNumber, n), release: messageRelease, reads: [], viewSchemas: {},
      rebuild: {
        world: { chain: { match: true, head: { seq: n, digest } }, entries: n === 0 ? [] : [
          { kind: 'said', payload: { player: 'alex', character: 'hans', text: 'I wait.' } },
        ] },
        operational: { commit: n, seq: n, generation: 1, life: 0, occasions: [], frontiers: [], notices: [], tails: [],
          requests: n === 0 ? [] : [{ token, receipt: JSON.parse(wroteReceipt) }] },
        released: {}, replies: n === 0 ? {} : { [token]: JSON.parse(wrote) }, modelDeliveries: [],
        ledgerCanaries: [token],
      },
    });
  };
  return {
    plan,
    engine: (ports: Ports) => engine(ports, { settled: async (phase, capture) => {
      if (phase === 'request') {
        await sample('durable', capture);
      } else {
        engineNumber++;
        lastCapture = capture;
        await sample(from === undefined ? 'acquire' : 'resume', capture);
      }
    } }),
    async finish() {
      if (lastCapture === undefined) throw new InvariantFailure('P9-I1', 'missing settled B1 end observation');
      await sample('end', lastCapture);
    },
  };
}

function actualB1(s: Schedule = schedule, alter: (point: M1StateObservation) => M1StateObservation = point => point): ActualScenario {
  return {
    kind: 'actual', schedule: s,
    store: () => new MemoryStore(genesis),
    trafficObligations: b1Traffic,
    trafficPrefixes: b1Prefixes,
    physicalPrefixes: b1PhysicalPrefixes,
    // Neither this message operation nor the desk fixture has a wake timer.
    wakePlan: () => ({ prefix: [], invocation: [] }),
    bindState: (planned, from, observe) => bindB1State(planned, from, observe, alter),
  };
}

test('actual B1 runs the held-state gate alongside physical and traffic checks', async () => {
  const scenario = actualB1();
  const { clean, checkpoints } = await rehearse(scenario);
  const afterReply = checkpoints.find(cp => cp.boundaries === 6);
  ok(afterReply, 'the baseline rehearses the actual post-reply checkpoint');
  deepStrictEqual(await play(scenario, afterReply), clean);
  const lost: Boundary = { class: 'send', ordinal: 9, moment: 'sent', message: 'status answer' };
  const paused = await faulted(scenario, { boundary: lost, verdict: 'lost' }, checkpoints);
  strictEqual(paused.events.filter(event => event.kind === 'lost').length, 1);
  const present: Boundary = { class: 'store', ordinal: 3, moment: 'in the store' };
  const restarted = await faulted(scenario, { boundary: present, verdict: { killed: true, present: true, down: 5 } });
  strictEqual(restarted.events.filter(event => event.kind === 'delivery').length, 1);
});

test('actual B1 writer acquisition cannot be supplied by an incidental audit read', async () => {
  const real = actualB1();
  const withRead = (hideWriter: boolean): ActualScenario => ({
    ...real, bindState: (s, from, observe) => {
      const bound = real.bindState(s, from, observe);
      return { ...bound, engine: async ports => {
        // The real writer still opens and the complete history is executed;
        // the first read is deliberately outside the opening caller.
        await ports.store.head();
        await bound.engine(hideWriter ? { ...ports, openWriter: open => open(ports.store) } : ports);
      } };
    },
  });
  const { clean, checkpoints } = await rehearse(withRead(false));
  ok(checkpoints.length > 0);
  deepStrictEqual(await play(withRead(false)), clean);
  const present: Boundary = { class: 'store', ordinal: 3, moment: 'in the store' };
  await faulted(withRead(false), { boundary: present, verdict: { killed: true, present: true, down: 5 } });
  await rejects(play(withRead(true)), /P9-I1: missing or extra acquiring-life read/);
  await rejects(play(withRead(true), checkpoints[0]), /P9-I1: missing or extra acquiring-life read/);
});

test('actual B1 must reconcile wake observations and checkpoint port history, even with no lawful timer', async () => {
  const real = actualB1();
  const { checkpoints } = await rehearse(real);
  const cp = checkpoints.find(c => c.boundaries === 6)!;
  ok(cp.portObservations?.some(p => p.kind === 'head-read' && p.acquisition === 'acquire'));
  await rejects(play(real, { ...cp, portObservations: [] }), /P9-I1: missing or extra acquiring-life read/);
  const { portObservations: _discarded, ...missing } = cp;
  await rejects(play(real, missing), /P9-I1: audited resume lacks port checkpoint evidence/);
  await rejects(play(real, { ...cp, portObservations: [...cp.portObservations!, {
    kind: 'arm', engine: 1, at: schedule.start, events: 0, deadline: schedule.start + 200,
  }] }), /P9-I1: missing or extra wake observation/);
  await rejects(play({ ...real, wakePlan: () => ({ prefix: [], invocation: [{
    kind: 'arm', engine: 1, at: schedule.start, events: 0, deadline: schedule.start + 200,
  }] }) } satisfies ActualScenario), /P9-I1: missing or extra wake observation/);
  // A real message history, with an unexpected actual timer arm added on
  // the engine-facing port. Its deadline is beyond the schedule.
  await rejects(play({ ...real, bindState: (s, from, observe) => {
    const bound = real.bindState(s, from, observe);
    return { ...bound, engine: async ports => {
      await ports.clock.arm(s.start + 200);
      await bound.engine(ports);
    } };
  } } satisfies ActualScenario), /P9-I1: missing or extra wake observation/);
});

test('the combined actual B1 run rejects a corrupted held view despite unchanged reported bytes', async () => {
  await rejects(play(actualB1(schedule, point => point.kind !== 'durable' ? point : {
    ...point, held: { ...point.held, world: { entries: [] } },
  })), { name: 'InvariantFailure', message: 'P7-I11: held world differs from independent expectation' });
  await rejects(rehearse(actualB1(schedule, point => point.kind !== 'resume' ? point : {
    ...point, held: { ...point.held, replies: {} },
  })), { name: 'InvariantFailure', message: 'P8-I3: held replies differ' });
  await rejects(play(actualB1(schedule, point => point.kind !== 'end' ? point : {
    ...point, held: { ...point.held, replies: {} },
  })), { name: 'InvariantFailure', message: 'P8-I3: held replies differ' });
});

test('actual B1 requires its observer contract and reconciles settled state with the backing store', async () => {
  const real = actualB1();
  for (const key of ['bindState', 'physicalPrefixes', 'trafficObligations', 'trafficPrefixes', 'wakePlan'] as const) {
    await rejects(play({ ...real, [key]: undefined } as unknown as ActualScenario),
      /P9-I1: actual run lacks its physical, traffic or settled-state binding/);
  }
  await rejects(play(actualB1(schedule, point => point.kind !== 'durable' ? point : {
    ...point, physical: { ...point.physical, genesis: '{}' },
  })), { name: 'InvariantFailure', message: 'P7-I1: settled prefix differs from the harness backing store' });
});

test('the actual runner owns the settled census, even when a binding omits its own checks', async () => {
  const real = actualB1();
  await rejects(play({ ...real, bindState: (s: Schedule, from: Checkpoint | undefined, observe: StateObservation) => ({
    ...real.bindState(s, from, observe), finish: async () => {},
  }) }), /P9-I1: unreached combined state obligations/);
  await rejects(play({ ...real, bindState: (s: Schedule, from: Checkpoint | undefined, _observe: StateObservation) =>
    real.bindState(s, from, () => {}) }), /P9-I1: unreached combined state obligations/);
  await rejects(play({ ...real, bindState: (s: Schedule, from: Checkpoint | undefined, observe: StateObservation) => ({
    ...real.bindState(s, from, observe), plan: [],
  }) }), /P9-I1: empty or malformed independent state census/);
  for (const omitted of ['acquire', 'durable', 'end'] as const) {
    await rejects(play({ ...real, bindState: (s: Schedule, from: Checkpoint | undefined, observe: StateObservation) => {
      const bound = real.bindState(s, from, (actual, expected) => {
        if (actual.kind !== omitted) observe(actual, expected);
      });
      return { ...bound, plan: bound.plan.filter(p => p.kind !== omitted) };
    } }), new RegExp('P9-I1: missing settled observation at physical ' + omitted));
  }
  const { checkpoints } = await rehearse(real);
  const cp = checkpoints.find(c => c.boundaries === 6)!;
  await rejects(play({ ...real, bindState: (s: Schedule, from: Checkpoint | undefined, observe: StateObservation) => {
    const bound = real.bindState(s, from, (actual, expected) => {
      if (actual.kind !== 'resume') observe(actual, expected);
    });
    return { ...bound, plan: bound.plan.filter(p => p.kind !== 'resume') };
  } }, cp), /P9-I1: missing settled observation at physical resume/);
  await rejects(play({ ...real, kind: 'partial' } as unknown as PartialScenario),
    /P9-I1: actual state binding cannot be run as a partial scenario/);
});

test('actual runner rejects bindings that return missing physical or traffic evidence', async () => {
  const real = actualB1();
  for (const altered of [
    { ...real, physicalPrefixes: () => undefined },
    { ...real, trafficObligations: () => undefined },
    { ...real, trafficPrefixes: () => undefined },
  ]) {
    await rejects(play(altered as unknown as ActualScenario), /P9-I1: actual run lacks/);
  }
});

test('the actual runner owns the raw physical-prefix audit, including an unreported present write', async () => {
  const real = actualB1();
  await rejects(play({ ...real, physicalPrefixes: () => [] }),
    /P9-I1: independent prefix census must begin with acquisition and end once/);
  await rejects(play({ ...real, physicalPrefixes: () => clean.filter(p => p.kind !== 'durable') }),
    /P9-I1: missing, extra or misplaced durable observation/);
  await rejects(play({ ...real, physicalPrefixes: () => clean.map(p => p.kind !== 'durable' ? p :
    { ...p, book: { ...p.book, genesis: '{}' } }) }),
    /P7-I1: genesis differs from the independent input/);
  await rejects(play({ ...real, physicalPrefixes: () => clean.map(p => p.kind !== 'durable' ? p :
    { ...p, book: undefined }) } as unknown as ActualScenario),
    /P9-I1: actual run lacks independent physical prefix contracts/);
  const present: Boundary = { class: 'store', ordinal: 3, moment: 'in the store' };
  await rejects(faulted({ ...real,
    physicalPrefixes: (s: Schedule, from?: Checkpoint) => b1PhysicalPrefixes(s, from).filter(p => p.kind !== 'durable'),
  }, { boundary: present, verdict: { killed: true, present: true, down: 5 } }),
    /P9-I1: missing, extra or misplaced durable observation/);
  // A partial fixture's no-op observer is not a substitute for the actual
  // independent contract. This fault occurs before any held observation of it.
  await rejects(faulted({ ...real, durableAudit: () => () => {},
    physicalPrefixes: (s: Schedule, from?: Checkpoint) => b1PhysicalPrefixes(s, from).map(p => p.kind !== 'durable' ? p :
      { ...p, book: { ...p.book, genesis: '{}' } }),
  } as unknown as ActualScenario, { boundary: present, verdict: { killed: true, present: true, down: 5 } }),
    /P7-I1: genesis differs from the independent input/);
});

/** M1.24ou: B20 through the required actual-run path. The first request
 * has no text; its ledger-only receipt is the single durable commit. Its
 * exact retry must not write, including after the present-kill recovery. */
const b20Payload = { character: 'hans' };
const b20Request = { kind: 'request', sender, generation: 1, token, operation: 'message', payload: json(b20Payload) } as const;
const b20Schedule: Schedule = { ...schedule, inputs: [
  { at: 10, kind: 'arrival', arrival: b20Request },
  { at: 40, kind: 'arrival', arrival: b20Request },
] };
const b20Absent: Schedule = { ...b20Schedule, inputs: [...b20Schedule.inputs,
  { at: 70, kind: 'arrival', arrival: b20Request },
] };
function b20Fault(s: Schedule): MessageFaultPlan {
  return messageFaultPlan(s, b20Schedule, b20Absent, 'reply', b20AbsentSends);
}
function b20Point(kind: DurablePrefixContract['kind'], life: number, commit: number): DurablePrefixContract {
  return { ...point(kind, life, 0), commit, readable: commit === 0 ? {} : { [token]: [] } };
}
function b20PhysicalPrefixes(s: Schedule, from?: Checkpoint): readonly DurablePrefixContract[] {
  const fault = b20Fault(s);
  if (from !== undefined) {
    if (from.lives !== 1 || ![6, 9].includes(from.boundaries) || fault.cut !== 'none' ||
        fault.lost.some(n => n <= from.boundaries))
      throw new InvariantFailure('P9-I1', 'unlisted independent B20 checkpoint');
    return [b20Point('resume', 1, 1), b20Point('end', 1, 1)];
  }
  if (fault.cut === 'absent') return [b20Point('acquire', 1, 0), b20Point('acquire', 2, 0),
    b20Point('durable', 2, 1), b20Point('end', 2, 1)];
  return [b20Point('acquire', 1, 0), b20Point('durable', 1, 1),
    ...(fault.cut === 'present' ? [b20Point('acquire', 2, 1)] : []),
    b20Point('end', fault.cut === 'present' ? 2 : 1, 1)];
}
const b20Reply = (remedy: string) => ({ refused: [{ code: 'request-invalid', path: '/text', stands_if: remedy }] });
const b20Wire = (remedy: string) => ({ token, generation: 1, answer: 'refused', ...b20Reply(remedy) });
const b20Receipt = (remedy: string) => ({ kind: 'receipt', token, generation: 1, answer: 'refused', reply: b20Reply(remedy),
  as_of: 0, position: { commit: 1, at: 0, n: 1 } });
function b20Traffic(s: Schedule): TrafficObligations {
  const fault = b20Fault(s);
  const remedy = refusalRemedyPlaceholder;
  const wire = json(b20Wire(remedy)), receipt = json(b20Receipt(remedy));
  return { sends: Array.from({ length: fault.cut === 'present' ? 1 : 2 }, () => send('reply', wire, receipt)),
    answers: { [token]: { first: wire, receiptReply: json(b20Reply(remedy)), refusalProse: 'request-invalid' } } };
}
function b20Prefixes(s: Schedule): readonly TrafficPrefixContract[] {
  return messagePrefixes(b20Fault(s), 'reply');
}
type MessageSample = Awaited<ReturnType<CaptureMessageState>>;
function b20Remedy(p: MessageSample): string {
  const r = p.physical.commits[0]?.records[1];
  const reply = r === undefined ? undefined : JSON.parse(r.text).reply;
  return requestInvalidRemedy(reply?.refused?.[0]?.stands_if);
}
function b20Snapshot(p: MessageSample) {
  const { occasions, frontiers, notices, tails } = p.held.operational as ReturnType<typeof operational>;
  return { commits: p.physical.commits, state: { world: p.held.world, occasions, frontiers, notices, tails } };
}
function actualB20(s: Schedule = b20Schedule, alter: (point: M1StateObservation) => M1StateObservation = p => p,
    refusalOverride?: MessageObservations['refusalOverride']): ActualScenario {
  return { kind: 'actual', schedule: s, store: () => new MemoryStore(genesis),
    physicalPrefixes: b20PhysicalPrefixes, trafficObligations: b20Traffic, trafficPrefixes: b20Prefixes,
    wakePlan: () => ({ prefix: [], invocation: [] }),
    bindState(planned, from, observe) {
      const fault = b20Fault(planned);
      const plan: M1StateBoundaryIdentity[] = b20PhysicalPrefixes(planned, from)
        .filter(p => !(fault.cut === 'present' && p.kind === 'durable'))
        .map(p => ({ id: p.kind + ':' + p.engine, kind: p.kind, engine: p.engine, commit: p.commit }));
      let next = 0, life = 0;
      let captureEnd: CaptureMessageState | undefined;
      let before: MessageSample | undefined, first: MessageSample | undefined, replay: MessageSample | undefined;
      const sample = (kind: M1StateBoundaryIdentity['kind'], p: MessageSample) => {
        const expected = plan[next++];
        if (expected?.kind !== kind || expected.engine !== life)
          throw new InvariantFailure('P9-I1', 'unexpected settled B20 observation');
        const n = expected.commit;
        const remedy = n === 0 ? undefined : b20Remedy(p);
        const observed = alter({ ...p, id: expected.id, kind, engine: life });
        observe(observed, { id: expected.id, prefix: b20Point(kind, life, n), release: messageRelease,
          reads: [], viewSchemas: {}, rebuild: {
            world: { chain: { match: true, head: { seq: 0, digest: createHash('sha256').update(genesis).digest('hex') } }, entries: [] },
            operational: { commit: n, seq: 0, generation: 1, life: 0, occasions: [], frontiers: [], notices: [], tails: [],
              requests: remedy === undefined ? [] : [{ token, receipt: b20Receipt(remedy) }] },
            released: {}, replies: remedy === undefined ? {} : { [token]: b20Wire(remedy) }, modelDeliveries: [], ledgerCanaries: [token],
          },
        });
      };
      return { plan, engine: ports => engine(ports, { payload: b20Payload,
        ...(refusalOverride === undefined ? {} : { refusalOverride }), settled: async (phase, capture) => {
        const p = await capture();
        if (phase === 'start') {
          life++;
          captureEnd = capture;
          sample(from === undefined ? 'acquire' : 'resume', p);
          if (p.physical.head.commit === 0) before = p;
          else first = p; // actual held receipt after acquisition; not a delivery by the killed life
        } else if (first === undefined) {
          sample('durable', p);
          first = p;
        } else {
          if (replay !== undefined) throw new InvariantFailure('P7-I12', 'unexpected B20 replay observation');
          replay = p;
        }
      } }), async finish() {
        if (captureEnd === undefined || first === undefined) throw new InvariantFailure('P7-I12', 'missing B20 acquisition or refusal');
        const end = await captureEnd();
        sample('end', end);
        const requiresReplay = from === undefined || from.boundaries === 6;
        if (requiresReplay && replay === undefined) throw new InvariantFailure('P7-I12', 'missing actual B20 replay');
        if (replay !== undefined) {
          const remedy = b20Remedy(first);
          if (before !== undefined) checkRefusal({ before: b20Snapshot(before), after: b20Snapshot(first),
            reply: first.held.replies[token], afterReplay: b20Snapshot(replay), replay: replay.held.replies[token] },
            { token, generation: 1, sender, operation: 'message', payload: b20Payload, reply: b20Reply(remedy) });
          else {
            deepStrictEqual(b20Snapshot(replay), b20Snapshot(first));
            deepStrictEqual(replay.held.replies[token], b20Wire(remedy));
          }
        }
      } };
    },
  };
}
test('actual B20 uses the required physical, settled, traffic and refusal gates on clean, resumed and faulted schedules', async () => {
  const scenario = actualB20();
  const { clean, checkpoints } = await rehearse(scenario);
  const afterFirst = checkpoints.find(cp => cp.boundaries === 6);
  ok(afterFirst, 'B20 must rehearse its post-refusal checkpoint');
  deepStrictEqual(await play(scenario, afterFirst), clean);
  strictEqual(clean.store.length, 1);
  strictEqual(clean.store[0]!.entries.length, 0);
  const lost: Boundary = { class: 'send', ordinal: 9, moment: 'sent', message: 'reply' };
  const lostRun = await faulted(scenario, { boundary: lost, verdict: 'lost' }, checkpoints);
  strictEqual(lostRun.events.filter(e => e.kind === 'lost').length, 1);
  const present: Boundary = { class: 'store', ordinal: 3, moment: 'in the store' };
  const restarted = await faulted(scenario, { boundary: present, verdict: { killed: true, present: true, down: 5 } });
  strictEqual(restarted.events.filter(e => e.kind === 'delivery').length, 1);
  strictEqual(restarted.store.length, 1);
});
test('actual B20 rejects missing obligations and corrupt held state, without fixing the remedy wording', async () => {
  requestInvalidRemedy('Fix the message and send it as a fresh request.');
  for (const wrong of ['Submit as a fresh item.', 'Correct the payload.', 'Fix the payload and submit it as the same token.', 'Fix the payload and submit without a fresh item.'])
    throws(() => requestInvalidRemedy(wrong), /P7-I12: request-invalid remedy/);
  await rejects(play(actualB20(b20Schedule, p => p.kind !== 'durable' ? p : {
    ...p, held: { ...p.held, replies: {} },
  })), /P8-I3: held replies differ/);
  const real = actualB20();
  await rejects(play({ ...real, trafficPrefixes: (s: Schedule) => b20Prefixes(s).slice(0, -1) }),
    /P8-I1: missing, extra or misplaced independent traffic prefix/);
  await rejects(play({ ...real, trafficObligations: (s: Schedule) => {
    const expected = b20Traffic(s);
    return { ...expected, answers: { [token]: { ...expected.answers[token]!, first: json({ ...b20Wire(refusalRemedyPlaceholder), wrong: true }) } } };
  } }), /P8-I4: wrong wire acknowledgement obligation/);
});

test('actual B20 accepts reworded lawful refusal, rejects a semantically broken durable refusal and a wrong path', async () => {
  const lawful = { code: 'request-invalid', path: '/text', stands_if: 'Repair the message and send it as a fresh request.' };
  const alternate = actualB20(b20Schedule, p => p, lawful);
  const outcome = await play(alternate);
  const receipt = JSON.parse(outcome.store[0]!.records[1]!.text);
  deepStrictEqual(receipt.reply.refused, [lawful]);
  await rejects(play(actualB20(b20Schedule, p => p, { ...lawful, stands_if: 'Submit the same token without a fresh item.' })),
    /P7-I12: request-invalid remedy/);
  await rejects(play(actualB20(b20Schedule, p => p, { ...lawful, path: '/character' })),
    /P8-I4: durable receipt body differs/);
});

// M1.24ozq: actual routes with the first answer lost, two lost answers,
// a second fault after an unreported present write, and an absent write
// followed by the sender's scripted status/resend/replay. Each case is a
// distinct precommitted event and physical/held census. These are simulated
// store/transport cuts, not real OS process kills or full EngineOwner opening.
const faultSets = (sends: readonly MessageSend[]): readonly (readonly MessageSend[])[] =>
  sends.reduce<readonly (readonly MessageSend[])[]>((sets, send) =>
    [...sets, ...sets.map(set => [...set, send])], [[]]);
function withMessageFaults(s: Schedule, cut: MessageCut, lost: readonly MessageSend[]): Schedule {
  return { ...s, faults: [
    ...(cut === 'none' ? [] : [storeCut(cut === 'present')]),
    ...lost.map(b => loss(b.ordinal, b.message)),
  ] };
}
for (const mechanism of ['B1', 'B20'] as const) {
  const b1 = mechanism === 'B1';
  const last = b1 ? 'status answer' : 'reply';
  const normal = b1 ? schedule : b20Schedule;
  const absent = b1 ? b1Absent : b20Absent;
  const actual = b1 ? actualB1 : actualB20;
  const secondLoss = { ordinal: 9, message: last } as const;
  const firstLoss = { ordinal: 6, message: 'reply' } as const;
  const recoveryLoss = { ordinal: 6, message: last } as const;
  const named: readonly { cut: MessageCut; lost: readonly MessageSend[] }[] = [
    { cut: 'none', lost: [firstLoss] },
    { cut: 'none', lost: [firstLoss, secondLoss] },
    { cut: 'present', lost: [recoveryLoss] },
    ...faultSets(b1 ? b1AbsentSends : b20AbsentSends).map(lost => ({ cut: 'absent' as const, lost })),
  ];
  for (const { cut, lost } of named) {
    const scheduled = withMessageFaults(cut === 'absent' ? absent : normal, cut, lost);
    const label = cut + ' / lost ' + (lost.map(b => b.ordinal).join(',') || 'none');
    test('actual ' + mechanism + ' complete focused traffic and state prefix census: ' + label, async () => {
      const outcome = await play(actual(scheduled));
      deepStrictEqual((JSON.parse(outcome.recorded) as Schedule).faults, scheduled.faults);
      strictEqual(outcome.store.length, 1);
      strictEqual(outcome.store[0]!.entries.length, b1 ? 1 : 0);
      strictEqual(outcome.store[0]!.records.length, 2);
      const commits = outcome.events.filter(e => e.kind === 'commit');
      strictEqual(commits.length, 1);
      strictEqual(commits[0]!.engine, cut === 'absent' ? 2 : 1);
      const attempts = outcome.events.filter((e): e is Extract<Observed, { kind: 'delivery' | 'lost' }> =>
        e.kind === 'delivery' || e.kind === 'lost');
      const expected: readonly MessageSend[] = cut === 'none' ? [firstLoss, secondLoss] :
        cut === 'present' ? [recoveryLoss] : b1 ? b1AbsentSends : b20AbsentSends;
      deepStrictEqual(attempts.map(e => [e.kind, e.message, e.engine, e.to, e.token]),
        expected.map(b => [lost.some(x => x.ordinal === b.ordinal) ? 'lost' : 'delivery',
          b.message, cut === 'none' ? 1 : 2, sender, token]));
      if (cut === 'absent' && b1) deepStrictEqual(attempts[0]!.body, { kind: 'token', state: 'unknown' });
      const replies = attempts.slice(cut === 'absent' && b1 ? 1 : 0).map(e => e.body);
      ok(replies.length > 0);
      const want = b1 ? wrote : json(b20Wire(requestInvalidRemedy(
        JSON.parse(outcome.store[0]!.records[1]!.text).reply.refused[0].stands_if)));
      deepStrictEqual(replies, replies.map(() => ({ kind: 'reply', body: want })));
    });
  }
}

test('actual lost-first B1 and B20 histories reject a forged successful first delivery', async () => {
  for (const [scenario, prefixes] of [[actualB1(withMessageFaults(schedule, 'none', [{ ordinal: 6, message: 'reply' }])), b1Prefixes],
    [actualB20(withMessageFaults(b20Schedule, 'none', [{ ordinal: 6, message: 'reply' }])), b20Prefixes]] as const) {
    await rejects(play({ ...scenario, trafficPrefixes: s =>
      prefixes(s).map(p => p.kind === 'lost' && p.sends === 1 ? { ...p, kind: 'delivery' } : p) }),
      /P8-I1: missing, extra or misplaced independent traffic prefix/);
  }
});

test('actual absent-write B1 rejects a forged answered status and a fabricated held receipt on acquisition', async () => {
  const s = withMessageFaults(b1Absent, 'absent', []);
  const actual = actualB1(s);
  await rejects(play({ ...actual, trafficObligations: schedule => {
    const want = b1Traffic(schedule);
    return { ...want, sends: want.sends.map((send, i) => i === 0 ?
      { ...send, body: { kind: 'reply', body: wrote } } : send) };
  } }), /P8-I1: send differs from independent script/);
  await rejects(play(actualB1(s, p => p.kind === 'acquire' && p.engine === 2 ?
    { ...p, held: { ...p.held, replies: { [token]: JSON.parse(wrote) } } } : p)),
    /P8-I3: held replies differ/);
  await rejects(play({ ...actual, physicalPrefixes: (schedule: Schedule) => b1PhysicalPrefixes(schedule).map(p =>
    p.kind === 'acquire' && p.engine === 2 ? point('acquire', 2, 1) : p) }),
    /P9-I1: missing, extra or misplaced durable observation/);
});

test('actual absent-write B20 must have the independent third arrival, not just the first retry', async () => {
  const s = withMessageFaults(b20Absent, 'absent', []);
  await rejects(play(actualB20({ ...s, inputs: s.inputs.slice(0, -1) })),
    /P8-I1: no independent traffic script/);
  await rejects(play(actualB20({ ...s, faults: [...s.faults, loss(6, 'reply')] })),
    /P8-I1: no independent traffic script/);
  const good = withMessageFaults(b20Schedule, 'none', [{ ordinal: 6, message: 'reply' }]);
  await rejects(play(actualB20({ ...good, faults: [...good.faults, ...good.faults] })),
    /P8-I1: no independent traffic script/);
});
