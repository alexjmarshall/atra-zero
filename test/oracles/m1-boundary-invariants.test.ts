// First actual mechanism binding for M1.24oh: real B1 writer/desk, backing
// store observations at each durable write and physical acquisition. Not yet
// a full conformance run (the remaining bundle and other mechanisms are WIP).
import { deepStrictEqual, rejects, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import { messageOperations, type MessageBook } from '../../src/core/messages.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { BookWriter, type WriteOrder } from '../../src/core/writer.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import type { BookEntry } from '../../src/core/audience.ts';
import type { CommitPlan } from '../../src/core/ports/store.ts';
import type { Ports, Schedule } from '../support/harness.ts';
import { play, trace, type Scenario } from '../support/harness-runs.ts';
import { durablePrefixObserver, type DurablePrefixContract } from './m1-boundary-invariants.ts';
import type { DurablePoint } from '../support/invariant-history.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = '{"campaign":"invariant-real-message"}';
const moment = { day: '1495-09-16', minute: 600 };
const sender = { party: 'relay', campaign: 'p05', player: 'alex' } as const;
const token = 'msg-token-00000001';
const roster = { alex: 'hans' };
const schedule: Schedule = {
  start: 1000000, until: 100, seed: '7', latency: [1], ties: ['store', 'time', 'input'], faults: [],
  inputs: [
    { at: 10, kind: 'arrival', arrival: { kind: 'request', sender, generation: 1, token, operation: 'message', payload: '{"character":"hans","text":"I wait."}' } },
    { at: 40, kind: 'arrival', arrival: { kind: 'status', sender, generation: 1, token } },
  ],
};
async function engine({ store, transport }: Ports): Promise<void> {
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  const fold = new LedgerFold(schemas);
  const prefix = await store.commits(1, (await store.head()).commit);
  let entries = prefix.flatMap(c => c.entries.map(e => JSON.parse(e.text) as BookEntry));
  for (const c of prefix) deepStrictEqual(fold.take(c), []);
  const watched = { write: async (order: WriteOrder) => {
    const result = await writer.write(order);
    const [commit] = await store.commits(result.commit, result.commit);
    deepStrictEqual(fold.take(commit!), []);
    entries = [...entries, ...commit!.entries.map(e => JSON.parse(e.text) as BookEntry)];
    return result;
  } };
  const book: MessageBook = {
    playerOf: c => c === 'hans' ? 'alex' : undefined, hasCharacter: p => p === 'alex',
    pendingStop: () => undefined, now: () => ({ fiction: moment, scene: null }), sessions: () => 0,
    entry: seq => entries.find(e => e.seq === seq),
    asAt: () => ({ reader: { role: 'player', player: 'alex', character: 'hans' }, options: {} }),
  };
  const desk = new RequestDesk({ writer: watched, generation: () => 1,
    operations: messageOperations({ schemas, book, written: () => '2026-12-07T05:00:00Z' }) });
  desk.seed(fold.state);
  transport.serve({ connected: () => undefined, arrive: async a => {
    if (a.kind === 'catch-up') throw new Error('no catch-up in this M1 mechanism');
    return a.kind === 'status' ? desk.status(a) : desk.request(a);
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
function scenario(expected: readonly DurablePrefixContract[], observed: DurablePoint[] = [], store: () => MemoryStore = () => new MemoryStore(genesis)): Scenario {
  return { schedule, engine, store, durableAudit: () => {
    const check = durablePrefixObserver(expected);
    return p => { observed.push(p); return check(p); };
  } };
}
test('actual B1 durable prefixes satisfy independent chain, time, warrant, audience, ledger and stored schemas', async () => {
  const seen: DurablePoint[] = [];
  const outcome = await play(scenario(clean, seen));
  strictEqual(outcome.store.length, 1);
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
  deepStrictEqual(seen.map(p => [p.kind, p.engine, p.head.commit]), [['acquire', 1, 0], ['durable', 1, 1], ['acquire', 2, 1], ['end', 2, 1]]);
  deepStrictEqual(seen[1]!.commits, seen[2]!.commits);
  const replies = outcome.events.flatMap(e => e.kind === 'delivery' ? [e.body] : []);
  strictEqual(replies.length, 1);
  deepStrictEqual(replies[0]!, { kind: 'reply', body: '{"answer":"wrote","batches":[1],"generation":1,"token":"msg-token-00000001"}' });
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
