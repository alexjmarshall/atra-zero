// M1 round 1 (M1.F1.1): one route to the writer. A request's commit is a delivery in section 8's order, whatever else is
// due: the deadline of a wait already passed, an earlier arrival and a `next`'s hold all come before it (S1; P8-I6). No
// session is opened that nothing can anchor, and an anchor not confirmed kills the life (S4; A72, A73). A release the
// steward grants while the engine runs starts the number it authorises in that same life (G4; sections 7 and 8).
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalJson } from '../../src/core/canonical.ts';
import { openEngine, type Arrival, type EngineOpening, type Life } from '../../src/core/engine-opening.ts';
import { playSecrets } from '../../src/core/genesis.ts';
import { submissionToken } from '../../src/core/ledger.ts';
import { messageOperations, type MessageBook } from '../../src/core/messages.ts';
import { holdFor, type Item } from '../../src/core/order.ts';
import { WriteFailed, type CommitPlan } from '../../src/core/ports/store.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk, type OperationHandler } from '../../src/core/requests.ts';
import { stewardOperations } from '../../src/core/steward.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { WriterKilled } from '../../src/core/writer.ts';
import { options, seed, shown, PASS } from '../support/opening-recovery-fixture.ts';
import { finding, first as RELEASE_TOKEN, fixture as exhausted, genesis as STEWARD_GENESIS, schemas } from '../support/steward-forcing-fixture.ts';

const STEWARD: Sender = { party: 'steward', campaign: 'opening-test' };
const RELAY: Sender = { party: 'relay', campaign: 'opening-test', player: 'lienhart' };
const PREPARER: Sender = { party: 'preparer', campaign: 'opening-test' };
const WRITTEN = '2026-12-08T06:01:00Z';

const turns = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
async function settled(p: Promise<unknown>): Promise<boolean> {
  let done = false;
  void p.then(() => { done = true; }, () => { done = true; });
  await turns();
  return done;
}
const wrote = (a: Answer): boolean => a.kind === 'reply' && (JSON.parse(a.body) as { answer: string }).answer === 'wrote';

type Shape = readonly string[];
/** Each commit after `from`, as what it holds: its entries' kinds, then its records'. */
async function shapes(store: MemoryStore, from: number): Promise<Shape[]> {
  const { commit } = await store.head();
  if (commit <= from) return [];
  return (await store.commits(from + 1, commit)).map((c) => [...c.entries, ...c.records].map((x) => (JSON.parse(x.text) as { kind: string }).kind));
}
const SESSION: Shape = ['world', 'admission', 'receipt'];
const SAID: Shape = ['said', 'admission', 'receipt'];

/** A wake-up the test fires by hand. */
function handWake(clock: FakeClock) {
  let listener: (() => void) | undefined;
  return { arm: (at: number) => clock.arm(at), disarm: () => clock.disarm(), onWake: (l: () => void) => { listener = l; }, fire: () => listener?.() };
}

/** The engine and its desk on a store, every item of the caller's own writing an entry named by its label. */
async function engine(store: MemoryStore, clock: FakeClock, more: Partial<EngineOpening<Item>> = {}, extra: ReadonlyMap<string, OperationHandler> = new Map()) {
  let sessions = 0;
  const book: MessageBook = {
    playerOf: (c) => (c === 'hans' ? 'lienhart' : undefined), hasCharacter: (p) => p === 'lienhart', pendingStop: () => undefined,
    now: () => ({ fiction: { day: '1495-09-16', minute: 600 }, scene: null }), sessions: () => sessions, entry: () => undefined,
    asAt: () => ({ reader: { role: 'steward' }, options: {} }),
  };
  let life: Life<Item> | undefined;
  const desk = new RequestDesk({
    writer: { request: async (decide, occasion) => {
      const w = await life!.request(decide, occasion);
      if (w.entries.some((e) => (JSON.parse(e.text) as { payload: { what?: string } }).payload.what === 'session')) sessions++;
      return w;
    } },
    generation: () => 1,
    operations: new Map([...messageOperations({ schemas, book, written: () => WRITTEN }), ...extra]),
  });
  const wake = handWake(clock);
  life = await openEngine(options(store, clock, wake, {
    registry: { characterOf: (p: string) => (p === 'lienhart' ? 'hans' : undefined) }, requests: desk,
    serve: async (item) => { await life!.write({ entries: [shown((item as { label?: string }).label ?? 'served')] }); },
    ...more,
  }));
  const session = (token = 'route-session-0001') => desk.request({ sender: STEWARD, generation: 1, token, operation: 'session', payload: canonicalJson({ players: ['lienhart'] }) });
  const message = (token = 'route-message-0001') => desk.request({ sender: RELAY, generation: 1, token, operation: 'message', payload: canonicalJson({ character: 'hans', text: 'Good day.' }) });
  return { life, desk, wake, session, message };
}

function gate() {
  let release!: () => void;
  const open = new Promise<void>((r) => { release = r; });
  return { open, release };
}

test('M1.F1.1 S1: a wait whose deadline passed before a message was sent is settled before it, though the message reached the writer while it was busy', async () => {
  // Sol's schedule: the glance's wait ends at 06:01:30; a session is stalled at its anchor from 06:01:00.
  const store = await seed('glance-timer');
  const clock = new FakeClock(Date.parse('2026-12-08T06:01:00Z'));
  const g = gate();
  const { life, wake, session, message } = await engine(store, clock, { anchor: () => g.open });
  await life.loop.whenIdle();
  const from = (await store.head()).commit;
  const opened = session();
  await turns();
  deepStrictEqual(await shapes(store, from), [SESSION], 'the session is durable, its anchor pending');
  clock.set(Date.parse('2026-12-08T06:01:31Z'));
  wake.fire();
  const said = message();
  await turns();
  g.release();
  ok(wrote(await opened) && wrote(await said));
  await life.loop.whenIdle();
  deepStrictEqual(await shapes(store, from), [SESSION, ['wait settled', 'receipt'], SAID], 'the commit begun finishes, then the deadline, then the message');
  life.loop.halt(new Error('the process ends'));
});

test('M1.F1.1 S1: requests and other deliveries are written in the order they were handed over', async () => {
  const store = new MemoryStore(canonicalJson({ campaign: 'opening-test' }));
  const clock = new FakeClock(Date.parse(WRITTEN));
  const g = gate();
  const { life, session, message } = await engine(store, clock, { anchor: () => g.open });
  const from = (await store.head()).commit;
  const opened = session();
  await turns();
  life.arrive({ kind: 'delivery', label: 'earlier' } as unknown as Arrival<Item>);
  const said = message();
  await turns();
  life.arrive({ kind: 'delivery', label: 'later' } as unknown as Arrival<Item>);
  g.release();
  ok(wrote(await opened) && wrote(await said));
  await life.loop.whenIdle();
  deepStrictEqual(await shapes(store, from), [SESSION, ['shown'], SAID, ['shown']]);
  life.loop.halt(new Error('the process ends'));
});

test('M1.F1.1-r1-F1: a request and a delivery handed over in one turn, at one instant, are written in that order, whichever came first', async () => {
  for (const first of ['request', 'delivery'] as const) {
    const store = new MemoryStore(canonicalJson({ campaign: 'opening-test' }));
    const g = gate();
    const { life, session, message } = await engine(store, new FakeClock(Date.parse(WRITTEN)), { anchor: () => g.open });
    const from = (await store.head()).commit;
    const opened = session();
    await turns();
    deepStrictEqual(await shapes(store, from), [SESSION], 'the writer is busy');
    // Back to back: nothing is awaited between the two.
    const other = (): void => life.arrive({ kind: 'delivery', label: 'other' } as unknown as Arrival<Item>);
    if (first === 'delivery') other();
    const said = message();
    if (first === 'request') other();
    g.release();
    ok(wrote(await opened) && wrote(await said));
    await life.loop.whenIdle();
    deepStrictEqual(await shapes(store, from), first === 'request' ? [SESSION, SAID, ['shown']] : [SESSION, ['shown'], SAID], first);
    life.loop.halt(new Error('the process ends'));
  }
});

test("M1.F1.1 S1: while a `next` holds the writer a message is held, and a submission for an occasion it waits for is taken", async () => {
  const store = await seed('pass');
  const clock = new FakeClock(Date.parse('2026-12-08T06:01:00Z'));
  let life: Life<Item> | undefined;
  const refuse: OperationHandler = {
    parties: ['preparer'],
    serve: async (c) => { await c.write({ settle: { answer: 'refused', reply: { refused: [{ code: 'made-up', path: '/items/0', stands_if: 'a scripted refusal' }] } }, written: WRITTEN }); },
    render: () => 'refused',
  };
  const e = await engine(store, clock, {}, new Map([['submission', refuse]]));
  life = e.life;
  await life.loop.whenIdle();
  const run = life.occasions.running(PASS)!;
  const submit = (ordinal: number) => e.desk.request({ sender: PREPARER, generation: 1, token: submissionToken(run, ordinal), operation: 'submission', payload: canonicalJson({ from: { run: { ...run }, ordinal }, items: [{ opaque: true }] }) });
  const from = (await store.head()).commit;
  // A `next` in progress, waiting for something else: neither may be written.
  life.loop.setHold(holdFor([{ occasion: 'exam-1', ended: false }]));
  const said = e.message(), submitted = submit(1);
  ok(!(await settled(said)) && !(await settled(submitted)));
  deepStrictEqual(await shapes(store, from), [], 'nothing is written under the hold');
  // Now it waits for the pass: the submission, handed over after the message, is taken alone.
  life.loop.setHold(holdFor([{ occasion: PASS, ended: false }]));
  deepStrictEqual(await submitted, { kind: 'reply', body: 'refused' }, String(life.loop.stopReason));
  ok(!(await settled(said)), 'the message is still held');
  deepStrictEqual(await shapes(store, from), [['admission', 'receipt']]);
  life.loop.setHold(undefined);
  ok(wrote(await said), 'and written once the `next` ends');
  deepStrictEqual(await shapes(store, from), [['admission', 'receipt'], SAID]);
  life.loop.halt(new Error('the process ends'));
});

test('M1.F1.1 S1, S4: requests waiting behind a commit that fails are never written: a kill leaves them unanswered, a known failed write answers engine-fault', async () => {
  for (const how of ['kill', 'failed write'] as const) {
    let failing = false;
    const store = new (class extends MemoryStore {
      override async commit(plan: CommitPlan) {
        if (failing) throw new WriteFailed('refused');
        return super.commit(plan);
      }
    })(canonicalJson({ campaign: 'opening-test' }));
    const g = gate();
    const { life, session, message } = await engine(store, new FakeClock(Date.parse(WRITTEN)), { anchor: async () => { await g.open; if (how === 'kill') throw new Error('the journal is lost'); } });
    const from = (await store.head()).commit;
    const opened = session();
    await turns();
    const said = message(), next = message('route-message-0002');
    await turns();
    failing = true;
    g.release();
    if (how === 'kill') {
      for (const a of [opened, said, next]) ok(!(await settled(a)), 'nothing is answered by a killed life');
      ok(life.loop.stopReason instanceof WriterKilled);
    } else {
      ok(wrote(await opened));
      for (const a of [said, next]) deepStrictEqual(await a, { kind: 'status', status: 'engine-fault' });
      ok(life.loop.stopped);
    }
    deepStrictEqual(await shapes(store, from), [SESSION]);
  }
});

test('M1.F1.1 S4: without an anchor port no session is opened by a request or a serve, and nothing is written; what is no session still is', async () => {
  const store = new MemoryStore(canonicalJson({ campaign: 'opening-test' }));
  const one = await engine(store, new FakeClock(Date.parse(WRITTEN)));
  ok(wrote(await one.message()), 'a message needs no anchor');
  const { commit } = await store.head();
  deepStrictEqual(await one.session(), { kind: 'status', status: 'engine-fault' }, 'refused before the store: nothing was committed');
  strictEqual((await store.head()).commit, commit);
  ok(one.life.loop.stopped && /anchor port/.test(String(one.life.loop.stopReason)));
  const session = { kind: 'world', writer: 'engine', class: 'patent', audience: { none: true }, fiction: { day: '1495-09-16' }, payload: { what: 'session', fields: { session: 1, players: ['lienhart'] } } } as const;
  const fresh = new MemoryStore(canonicalJson({ campaign: 'opening-test' }));
  const two = await engine(fresh, new FakeClock(Date.parse(WRITTEN)), { serve: async () => { await two.life.write({ entries: [session] }); } });
  const opened = (await fresh.head()).commit;
  two.life.arrive({ kind: 'delivery', label: 'a session' } as unknown as Arrival<Item>);
  await two.life.loop.whenIdle();
  ok(two.life.loop.stopped && /anchor port/.test(String(two.life.loop.stopReason)));
  strictEqual((await fresh.head()).commit, opened, 'nothing is written by the serve either');
});

test('M1.F1.1 G4: a release the steward grants while the engine runs starts run 3 in that life, using its grant, with no reopening', async () => {
  const past = (await (await exhausted()).snapshot()).commits;
  const store = new MemoryStore(STEWARD_GENESIS);
  for (const c of past) await store.commit(c);
  const clock = new FakeClock(Date.parse(WRITTEN));
  const steward: Sender = { party: 'steward', campaign: 'p05' };
  let life: Life<Item> | undefined;
  const desk = new RequestDesk({
    writer: { request: (decide, occasion) => life!.request(decide, occasion) }, generation: () => 1,
    operations: stewardOperations({ schemas, occasions: () => life!.occasions, notices: () => life!.notices, written: () => WRITTEN }),
  });
  const started: unknown[] = [];
  life = await openEngine(options(store, clock, handWake(clock), { secrets: playSecrets(STEWARD_GENESIS), campaign: 'p05', source: () => 0, requests: desk, onRunStarted: (run) => { started.push(run); } }));
  await life.loop.whenIdle();
  const from = (await store.head()).commit;
  deepStrictEqual(started, [], 'the finding is exhausted: no run is owed');
  const answer = await desk.request({ sender: steward, generation: 1, token: RELEASE_TOKEN, operation: 'release', payload: canonicalJson({ occasion: finding }) });
  ok(answer.kind === 'reply' && (JSON.parse(answer.body) as { done: string }).done === 'granted');
  await life.loop.whenIdle();
  const run = { generation: 1, key: finding, life: life.opened.life, n: 3 };
  deepStrictEqual(started, [run], 'run 3 starts at once');
  const after = await store.commits(from + 1, (await store.head()).commit);
  deepStrictEqual(await shapes(store, from), [['admission', 'release granted', 'receipt'], ['run started', 'release used']]);
  const grant = (JSON.parse(after[0]!.records[1]!.text) as { position: unknown }).position;
  const [start, used] = after[1]!.records.map((r) => JSON.parse(r.text) as { run: unknown; grant: unknown });
  deepStrictEqual([start!.run, start!.grant, used!.run, used!.grant], [run, grant, run, grant], 'both name the grant just given');
  life.loop.halt(new Error('the process ends'));
});

test('M1.F1.1 r0-F1: two releases waiting behind a busy writer: the first is granted, the second is judged after it and refused release-pending, and the book opens again', async () => {
  const store = new MemoryStore(STEWARD_GENESIS);
  for (const c of (await (await exhausted()).snapshot()).commits) await store.commit(c);
  const clock = new FakeClock(Date.parse(WRITTEN));
  const steward: Sender = { party: 'steward', campaign: 'p05' };
  const g = gate();
  const started: unknown[] = [];
  const open = async (serve?: EngineOpening<Item>['serve']) => {
    let life: Life<Item> | undefined;
    const desk = new RequestDesk({
      writer: { request: (decide, occasion) => life!.request(decide, occasion) }, generation: () => 1,
      operations: stewardOperations({ schemas, occasions: () => life!.occasions, notices: () => life!.notices, written: () => WRITTEN }),
    });
    life = await openEngine(options(store, clock, handWake(clock), { secrets: playSecrets(STEWARD_GENESIS), campaign: 'p05', source: () => 0, requests: desk, onRunStarted: (run) => { started.push(run); }, ...(serve === undefined ? {} : { serve }) }));
    await life.loop.whenIdle();
    return { life, desk };
  };
  const { life, desk } = await open(() => g.open);
  const from = (await store.head()).commit;
  life.arrive({ kind: 'delivery', label: 'busy' } as unknown as Arrival<Item>);
  const release = (token: string) => desk.request({ sender: steward, generation: 1, token, operation: 'release', payload: canonicalJson({ occasion: finding }) });
  const one = release('route-release-0001');
  await turns();
  const two = release('route-release-0002');
  ok(!(await settled(one)) && !(await settled(two)), 'both wait for the writer');
  g.release();
  const body = (a: Answer) => JSON.parse(a.kind === 'reply' ? a.body : '{}') as { answer?: string; done?: string; refused?: { code: string; path: string }[] };
  strictEqual(body(await one).done, 'granted');
  const second = body(await two);
  deepStrictEqual([second.answer, second.refused?.map((r) => [r.code, r.path])], ['refused', [['release-pending', '/occasion']]]);
  await life.loop.whenIdle();
  const after = await shapes(store, from);
  deepStrictEqual([...after].sort(), [['admission', 'receipt'], ['admission', 'release granted', 'receipt'], ['run started', 'release used']], 'one grant, one refusal, one number started');
  deepStrictEqual(started, [{ generation: 1, key: finding, life: life.opened.life, n: 3 }]);
  life.loop.halt(new Error('the process ends'));
  const again = await open();
  ok(again.life.opened.life > life.opened.life, 'the store passes the opening');
  deepStrictEqual(await again.desk.request({ sender: steward, generation: 1, token: 'route-release-0002', operation: 'release', payload: canonicalJson({ occasion: finding }) }), await two, 'and its refusal is the same');
  again.life.loop.halt(new Error('the process ends'));
});

test('M1.F1.1 r0-F1: a submission admissible when it arrived, whose run ends before its turn, is answered attempt-closed and writes nothing', async () => {
  const store = await seed('pass');
  const clock = new FakeClock(Date.parse('2026-12-08T06:01:00Z'));
  let life: Life<Item> | undefined;
  let judged = 0;
  const submission: OperationHandler = {
    parties: ['preparer'],
    gate: (r) => {
      const { from } = r.payload as unknown as { from: { run: Parameters<Life<Item>['occasions']['admit']>[0]; ordinal: number } };
      return life!.occasions.admit(from.run, from.ordinal).as === 'attempt-closed' ? 'attempt-closed' : undefined;
    },
    serve: async (c) => { await c.write(() => { judged++; return { settle: { answer: 'refused', reply: { refused: [{ code: 'made-up', path: '/items/0', stands_if: 'a scripted refusal' }] } }, written: WRITTEN }; }); },
    render: () => 'refused',
  };
  const g = gate();
  const e = await engine(store, clock, { serve: () => g.open }, new Map([['submission', submission]]));
  life = e.life;
  await life.loop.whenIdle();
  const run = life.occasions.running(PASS)!;
  const deadline = life.occasions.timers()[0]!.at;
  const from = (await store.head()).commit;
  life.arrive({ kind: 'delivery', label: 'busy' } as unknown as Arrival<Item>);
  clock.set(deadline);
  e.wake.fire();
  const token = submissionToken(run, 1);
  const submitted = e.desk.request({ sender: PREPARER, generation: 1, token, operation: 'submission', payload: canonicalJson({ from: { run: { ...run }, ordinal: 1 } }) });
  ok(!(await settled(submitted)), 'its run is still running, its deadline waiting for the writer too');
  g.release();
  deepStrictEqual(await submitted, { kind: 'status', status: 'attempt-closed' });
  strictEqual(judged, 0, 'nothing is decided for it');
  deepStrictEqual(await e.desk.status({ sender: PREPARER, generation: 1, token }), { kind: 'token', state: 'unknown' }, 'it claimed nothing');
  ok(!(await shapes(store, from)).some((s) => s.includes('admission')));
  await life.loop.whenIdle();
  deepStrictEqual(await shapes(store, from), [['run ended'], ['run started']], 'the deadline was taken first, and the next number started');
  ok(!life.loop.stopped, 'the writer goes on');
  life.loop.halt(new Error('the process ends'));
});

test('M1.F1.1 r0-F1: sessions and a message waiting together are numbered and written in the order they were handed over', async () => {
  const store = new MemoryStore(canonicalJson({ campaign: 'opening-test' }));
  const g = gate();
  const { life, session, message } = await engine(store, new FakeClock(Date.parse(WRITTEN)), { anchor: async () => undefined, serve: () => g.open });
  const from = (await store.head()).commit;
  life.arrive({ kind: 'delivery', label: 'busy' } as unknown as Arrival<Item>);
  const all = [session('route-session-0001')];
  await turns();
  all.push(session('route-session-0002'));
  await turns();
  all.push(message());
  await turns();
  g.release();
  for (const a of all) ok(wrote(await a));
  deepStrictEqual(await shapes(store, from), [SESSION, SESSION, SAID]);
  const numbers = (await store.commits(from + 1, from + 2)).map((c) => (JSON.parse(c.entries[0]!.text) as { payload: { fields: { session: number } } }).payload.fields.session);
  deepStrictEqual(numbers, [1, 2]);
  life.loop.halt(new Error('the process ends'));
});
