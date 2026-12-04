// The conformance harness, part 2 controls (M1.22o; Part 7, section 5; Part 8, sections 12 and 13):
// scripted relay, narrator, preparer, steward and tables; barriers staging two requests in each
// order; restarts with downtime and clock steps; lost replies, failed writes and kills at any
// boundary; and checkpoints trusted only once a fault-free resume equals the uninterrupted run.
import { deepStrictEqual, notDeepStrictEqual, ok, strictEqual } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalJson } from '../../src/core/canonical.ts';
import { WriteFailed } from '../../src/core/ports/store.ts';
import type { Answer, Arrival, Sender } from '../../src/core/ports/transport.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { Harness, type Boundary, type Input, type Ports, type Schedule, type Verdict } from '../support/harness.ts';
import {
  RequestBarrier,
  ScriptedNarrator,
  ScriptedPreparer,
  ScriptedRelay,
  ScriptedSteward,
  pairOrders,
  restoreStore,
  runFaultWithCheckpoint,
  runWithFault,
  snapshotStore,
  stagePair,
  verifyCheckpoint,
  type Checkpoint,
  type FaultRecord,
  type RunComparison,
} from '../support/harness-parties.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const campaign = 'p05';
const lienhart: Sender = { party: 'relay', campaign, player: 'lienhart' };
const stewardSender: Sender = { party: 'steward', campaign };
const preparerSender: Sender = { party: 'preparer', campaign };

/** Store-backed test engine: writes each request once, answers resends from the store, serves catch-ups and notices. */
function makeEngine(opts: { readonly volatileCounter?: boolean; readonly sendPreparerRequestOnConnect?: boolean } = {}): (ports: Ports) => void {
  return (ports: Ports) => {
    const { store, clock, transport, randomness } = ports;
    let queue: Promise<unknown> = Promise.resolve();
    let inMemoryCounter = 0;

    const handle = async (arrival: Arrival): Promise<Answer> => {
      if (arrival.kind === 'catch-up') {
        const head = await store.head();
        const commits = head.commit > 0 ? await store.commits(1, head.commit) : [];
        const events = commits.map((c) => ({ commit: c.commit, body: c.records[0]?.text ?? '{}' }));
        return { kind: 'reply', body: canonicalJson(events) };
      }
      const head = await store.head();
      const commits = head.commit > 0 ? await store.commits(1, head.commit) : [];
      const found = commits.find((c) => c.records[0]?.text.includes(`"token":"${arrival.token}"`));
      if (arrival.kind === 'status') {
        if (found !== undefined) return { kind: 'reply', body: found.records[0]!.text };
        return { kind: 'token', state: 'unknown' };
      }
      if (found !== undefined) return { kind: 'reply', body: found.records[0]!.text };
      const extra = opts.volatileCounter ? { seq: ++inMemoryCounter } : {};
      const text = canonicalJson({
        token: arrival.token,
        operation: arrival.operation,
        at: clock.now(),
        random: [...randomness.bytes(2)],
        ...extra,
      });
      await store.commit({ commit: head.commit + 1, row: { text: '{}' }, entries: [], records: [{ text }] });
      return { kind: 'reply', body: text };
    };

    transport.serve({
      connected: (sender) => {
        if (sender.party === 'steward') transport.send(sender, 'notice: connected');
        if (opts.sendPreparerRequestOnConnect && sender.party === 'preparer') {
          transport.send(preparerSender, canonicalJson({ occasion: 1, attempt: 1 }));
        }
      },
      arrive: async (arrival) => {
        const answer = queue.then(() => handle(arrival));
        queue = answer.catch(() => undefined);
        return answer.catch((error: unknown) => {
          if (error instanceof WriteFailed) return { kind: 'status', status: 'engine-fault' } as const;
          throw error;
        });
      },
    });
  };
}

const baseSchedule = (overrides: Partial<Schedule> = {}): Schedule => ({
  start: 1_000_000,
  until: 300_000,
  seed: '42',
  latency: [0, 0, 0, 0],
  ties: ['store', 'time', 'input'],
  inputs: [],
  faults: [],
  ...overrides,
});

function validateFaultRecord(record: FaultRecord): void {
  const verdict = schemas.validate('urn:atra:zero:crash:fault', record);
  ok(verdict.valid, `expected valid crash:fault: ${JSON.stringify(verdict)}`);
}

test('all five scripted parties record schema-valid party boundaries and survive party kills and lost sends', async () => {
  const store = new MemoryStore('{}');
  let dropFirstTableSend = true;
  let killPreparerOnSend = true;
  const harness = new Harness({
    schedule: baseSchedule(),
    store,
    engine: makeEngine({ sendPreparerRequestOnConnect: true }),
    decide: (b): Verdict => {
      if (b.class === 'party' && b.party === 'table' && b.moment === 'outbox sent' && dropFirstTableSend) {
        dropFirstTableSend = false;
        return 'lost';
      }
      if (b.class === 'party' && b.party === 'preparer' && b.moment === 'submission sent' && killPreparerOnSend) {
        killPreparerOnSend = false;
        return 'party killed';
      }
      return 'go';
    },
  });
  await harness.start();

  const relay = new ScriptedRelay({ campaign, players: ['lienhart'], harness });
  const table = relay.table('lienhart');
  const steward = new ScriptedSteward({ campaign, harness });
  const narrator = new ScriptedNarrator({ campaign, harness });
  const preparer = new ScriptedPreparer({
    campaign,
    harness,
    script: [{ token: 'prep-tok-0001', operation: 'submit', payload: { item: 'card-1' } }],
  });

  // Table submits, first send is lost (to engine), second succeeds, then catch-up applies event.
  const item = table.submit('message', { text: 'I pay Kirchner.' });
  ok(item !== null);
  strictEqual((await table.sendNext()).outcome, 'lost');
  strictEqual((await store.head()).commit, 0, 'lost send never reached the engine');
  strictEqual((await table.sendNext()).outcome, 'settled');
  strictEqual((await store.head()).commit, 1);
  await table.catchUp({ stream: 'book' }, 'c1');
  strictEqual(table.cursor, 'c1');
  strictEqual(table.events.length, 1);

  // Relay forwards a request directly under the relay party boundary.
  const forwarded = await relay.forward('lienhart', {
    kind: 'request',
    sender: lienhart,
    generation: 1,
    token: 'relay-tok-0001',
    operation: 'aside',
    payload: canonicalJson({ text: 'OOC note' }),
  });
  ok(typeof forwarded === 'object' && forwarded.kind === 'reply');

  // Steward connects (receives notice), submits and settles a steward operation.
  steward.connect();
  deepStrictEqual(steward.notices, ['notice: connected']);
  steward.submit('release', { occasion: 1 });
  strictEqual((await steward.sendNext()).outcome, 'settled');

  // Narrator asks for seed and sends a request.
  strictEqual(narrator.askSeed(), 'asked');
  const narReply = await narrator.send('next', { step: 1 }, 'nar-tok-0001');
  ok(typeof narReply === 'object' && narReply.kind === 'reply');

  // Preparer receives a request, is killed on its first submission send (engine stays alive!), restarts and delivers.
  harness.connect(preparerSender);
  strictEqual(preparer.received.length, 1);
  strictEqual(await preparer.submitNext(), 'killed');
  strictEqual(preparer.alive, false);
  strictEqual(harness.alive, true, 'party kill must not kill the engine');
  strictEqual(preparer.position, 0, 'script position did not advance on killed send');
  preparer.restart();
  const prepReply = await preparer.submitNext();
  ok(typeof prepReply === 'object' && prepReply.kind === 'reply');
  strictEqual(preparer.position, 1);

  // Every recorded party boundary validates against crash:fault.
  const partyBoundaries = harness.trace.filter((b) => b.class === 'party');
  const seenParties = new Set(partyBoundaries.map((b) => b.party));
  deepStrictEqual([...seenParties].sort(), ['narrator', 'preparer', 'relay', 'steward', 'table']);
  for (const boundary of partyBoundaries) {
    validateFaultRecord({
      id: `party-${boundary.ordinal}`,
      case: 'P8-L3',
      trace: 'clean',
      boundary,
      fault: 'party killed',
      process: boundary.party as FaultRecord['process'],
    });
  }

  steward.dispose();
  preparer.dispose();
});

test('barriers stage two concurrent requests at once and release them in each deterministic order', async () => {
  const runOrder = async (order: 1 | 2): Promise<{ readonly released: readonly number[]; readonly commitTokens: readonly string[] }> => {
    const store = new MemoryStore('{}');
    const harness = new Harness({ schedule: baseSchedule(), store, engine: makeEngine() });
    await harness.start();
    const relay = new ScriptedRelay({ campaign, players: ['lienhart'], harness });
    const table = relay.table('lienhart');
    const steward = new ScriptedSteward({ campaign, harness });
    table.submit('message', { text: 'first sender' }, 'tok-table-0001');
    steward.submit('correction', { note: 'second sender' }, 'tok-steward-0001');

    const staged = await stagePair(() => table.sendNext(), () => steward.sendNext(), order);
    const commits = await store.commits(1, (await store.head()).commit);
    const commitTokens = commits.map((c) => (JSON.parse(c.records[0]!.text) as { token: string }).token);
    steward.dispose();
    return { released: staged.released, commitTokens };
  };

  const first = await runOrder(1);
  const second = await runOrder(2);
  deepStrictEqual(first.released, [0, 1]);
  deepStrictEqual(second.released, [1, 0]);
  deepStrictEqual(first.commitTokens, ['tok-table-0001', 'tok-steward-0001']);
  deepStrictEqual(second.commitTokens, ['tok-steward-0001', 'tok-table-0001']);

  // Schedule-level pairOrders stages two inputs at the same instant in both orders.
  const inputA: Input = {
    at: 100,
    kind: 'arrival',
    arrival: { kind: 'request', sender: lienhart, generation: 1, token: 'pair-a-0001', operation: 'message', payload: '{}' },
  };
  const inputB: Input = {
    at: 100,
    kind: 'arrival',
    arrival: { kind: 'request', sender: stewardSender, generation: 1, token: 'pair-b-0001', operation: 'release', payload: '{}' },
  };
  const [order1, order2] = pairOrders(inputA, inputB);
  const tokensFor = async (inputs: readonly Input[]): Promise<string[]> => {
    const store = new MemoryStore('{}');
    const harness = new Harness({ schedule: baseSchedule({ inputs }), store, engine: makeEngine() });
    await harness.run();
    const commits = await store.commits(1, (await store.head()).commit);
    return commits.map((c) => (JSON.parse(c.records[0]!.text) as { token: string }).token);
  };
  deepStrictEqual(await tokensFor(order1), ['pair-a-0001', 'pair-b-0001']);
  deepStrictEqual(await tokensFor(order2), ['pair-b-0001', 'pair-a-0001']);

  // RequestBarrier rejects invalid configurations.
  let threw = false;
  try {
    new RequestBarrier([0, 0]);
  } catch {
    threw = true;
  }
  strictEqual(threw, true);
});

test('restarts with downtime and clock steps, failed writes, lost replies, and kills at every boundary', async () => {
  const inputs: readonly Input[] = [
    { at: 0, kind: 'arrival', arrival: { kind: 'request', sender: lienhart, generation: 1, token: 'req-one-0001', operation: 'message', payload: '{}' } },
    { at: 10_000, kind: 'arrival', arrival: { kind: 'request', sender: stewardSender, generation: 1, token: 'req-two-0001', operation: 'release', payload: '{}' } },
  ];
  const cleanStore = new MemoryStore('{}');
  const cleanHarness = new Harness({ schedule: baseSchedule({ inputs }), store: cleanStore, engine: makeEngine() });
  await cleanHarness.run();
  const cleanTrace = cleanHarness.trace;

  // 1. Kill at every boundary with downtime (30s) and clock step (-60s), then restart and drain remaining inputs.
  for (const boundary of cleanTrace) {
    const present = boundary.moment === 'in the store' ? true : undefined;
    const record: FaultRecord = {
      id: `kill-${boundary.ordinal}`,
      case: 'P8-L1',
      trace: 'clean',
      boundary,
      fault: 'killed',
      process: 'engine',
      ...(present === undefined ? {} : { present }),
      down: 30,
      step: -60,
    };
    validateFaultRecord(record);
    const store = new MemoryStore('{}');
    const { harness } = await runWithFault({
      schedule: baseSchedule({ inputs }),
      store,
      engine: makeEngine(),
      record,
      afterRestart: async (h) => {
        // Resend the first request after restart to ensure idempotent convergence.
        await h.arrive(inputs[0]!.kind === 'arrival' ? inputs[0]!.arrival : (() => { throw new Error('unreachable'); })());
      },
    });
    strictEqual(harness.alive, true, `engine restarted after boundary ${boundary.ordinal}`);
    strictEqual((await store.head()).commit, 2, `both requests durable after recovery from boundary ${boundary.ordinal}`);
    ok(harness.events.some((e) => e.engine === 2), `second engine life observed after boundary ${boundary.ordinal}`);
    // Operational time moved forward by down (30_000ms) and stepped back by 60_000ms on restart.
    const firstEngine2 = harness.events.find((e) => e.engine === 2);
    ok(firstEngine2 !== undefined && firstEngine2.at < 1_000_000, 'clock step applied while down');
  }

  // 2. Failed write at 'in the store': engine lives, commits nothing, replies with engine-fault.
  const storeBoundary = cleanTrace.find((b) => b.class === 'store' && b.moment === 'in the store')!;
  const failRecord: FaultRecord = {
    id: 'write-fail-1',
    case: 'P8-L9',
    trace: 'clean',
    boundary: storeBoundary,
    fault: 'write failed',
    process: 'store',
    down: 0,
  };
  validateFaultRecord(failRecord);
  const failStore = new MemoryStore('{}');
  const failed = await runWithFault({ schedule: baseSchedule({ inputs: inputs.slice(0, 1) }), store: failStore, engine: makeEngine(), record: failRecord });
  strictEqual(failed.harness.alive, true);
  strictEqual((await failStore.head()).commit, 0);
  const faultReply = failed.harness.events.find((e) => e.kind === 'delivery');
  deepStrictEqual(faultReply?.kind === 'delivery' && faultReply.body, { kind: 'status', status: 'engine-fault' });

  // 3. Lost reply at 'sent' (from engine): commit stays durable, resend returns the original reply.
  const sendBoundary = cleanTrace.find((b) => b.class === 'send' && b.moment === 'sent' && b.message === 'reply')!;
  const lostRecord: FaultRecord = {
    id: 'lost-reply-1',
    case: 'P8-L1',
    trace: 'clean',
    boundary: sendBoundary,
    fault: 'lost',
    process: 'transport',
    direction: 'from engine',
  };
  validateFaultRecord(lostRecord);
  const lostStore = new MemoryStore('{}');
  const lostRun = await runWithFault({ schedule: baseSchedule({ inputs: inputs.slice(0, 1) }), store: lostStore, engine: makeEngine(), record: lostRecord });
  strictEqual((await lostStore.head()).commit, 1);
  ok(lostRun.harness.events.some((e) => e.kind === 'lost' && e.message === 'reply'));
  const resend = await lostRun.harness.arrive(inputs[0]!.kind === 'arrival' ? inputs[0]!.arrival : (() => { throw new Error('unreachable'); })());
  deepStrictEqual(resend, { kind: 'reply', body: (await lostStore.commits(1, 1))[0]!.records[0]!.text });
});

test('checkpoints are trusted only when a fault-free resume equals the uninterrupted run exactly', async () => {
  const inputs: readonly Input[] = [
    { at: 0, kind: 'arrival', arrival: { kind: 'request', sender: lienhart, generation: 1, token: 'cp-req-0001', operation: 'message', payload: '{}' } },
    { at: 5_000, kind: 'arrival', arrival: { kind: 'request', sender: stewardSender, generation: 1, token: 'cp-req-0002', operation: 'release', payload: '{}' } },
  ];
  const sched = baseSchedule({ inputs });

  interface PartySnap {
    readonly preparerPosition: number;
  }

  const runScenario = async (engineOpts: { readonly volatileCounter?: boolean } = {}, decide?: (b: Boundary) => Verdict): Promise<RunComparison<PartySnap>> => {
    const store = new MemoryStore('{}');
    const harness = new Harness({ schedule: sched, store, engine: makeEngine(engineOpts), ...(decide === undefined ? {} : { decide }) });
    const preparer = new ScriptedPreparer({ campaign, harness, script: [{ token: 'p1', operation: 'submit', payload: {} }] });
    await harness.run();
    preparer.dispose();
    return {
      events: harness.events,
      recorded: harness.recorded,
      store: await snapshotStore(store),
      parties: { preparerPosition: preparer.position },
    };
  };

  // Capture a checkpoint after the first input settles (before the second input at t=5_000).
  const captureAfterFirstInput = async (engineOpts: { readonly volatileCounter?: boolean } = {}): Promise<Checkpoint<PartySnap>> => {
    const store = new MemoryStore('{}');
    const harness = new Harness({ schedule: sched, store, engine: makeEngine(engineOpts) });
    const preparer = new ScriptedPreparer({ campaign, harness, script: [{ token: 'p1', operation: 'submit', payload: {} }] });
    await harness.start();
    // Advance through input 0 and its commit completion.
    ok(await harness.step());
    ok(await harness.step());
    const lastBoundary = harness.trace.at(-1)!;
    const cp: Checkpoint<PartySnap> = {
      ordinal: lastBoundary.ordinal,
      boundary: lastBoundary,
      harness: harness.snapshot(),
      store: await snapshotStore(store),
      parties: { preparerPosition: preparer.position },
      trusted: false,
    };
    preparer.dispose();
    return cp;
  };

  const resumeFrom = (engineOpts: { readonly volatileCounter?: boolean } = {}, decide?: (b: Boundary) => Verdict) =>
    async (cp: Checkpoint<PartySnap>): Promise<RunComparison<PartySnap>> => {
      const store = await restoreStore(cp.store);
      const harness = new Harness({
        schedule: cp.harness.schedule,
        store,
        engine: makeEngine(engineOpts),
        from: cp.harness,
        ...(decide === undefined ? {} : { decide }),
      });
      await harness.resumeFromCheckpoint();
      await harness.run();
      return {
        events: harness.events,
        recorded: harness.recorded,
        store: await snapshotStore(store),
        parties: structuredClone(cp.parties),
      };
    };

  // 1. Positive control: store-backed engine + faithful checkpoint => trusted === true, exact equality.
  const clean = await runScenario();
  const rawCp = await captureAfterFirstInput();
  const verified = await verifyCheckpoint({ checkpoint: rawCp, clean, resume: resumeFrom() });
  strictEqual(verified.trusted, true, verified.reason);

  // Injecting a fault after the trusted checkpoint uses the checkpoint and matches running from start.
  const faultAtSecondWrite = (b: Boundary): Verdict => (b.ordinal > verified.checkpoint.ordinal && b.moment === 'in the store' ? 'write failed' : 'go');
  const fromStart = await runScenario({}, faultAtSecondWrite);
  const viaCheckpoint = await runFaultWithCheckpoint({
    checkpoint: verified.checkpoint,
    fromCheckpoint: resumeFrom({}, faultAtSecondWrite),
    fromStart: () => runScenario({}, faultAtSecondWrite),
  });
  strictEqual(viaCheckpoint.usedCheckpoint, true);
  deepStrictEqual(viaCheckpoint.result, fromStart);

  // 2. Negative control: checkpoint missing randomness history fails verification and falls back to start.
  const badCp: Checkpoint<PartySnap> = {
    ...rawCp,
    harness: { ...rawCp.harness, randomCalls: [] },
  };
  const badVerified = await verifyCheckpoint({ checkpoint: badCp, clean, resume: resumeFrom() });
  strictEqual(badVerified.trusted, false);
  ok(badVerified.reason?.includes('events'));
  const fallback = await runFaultWithCheckpoint({
    checkpoint: badVerified.checkpoint,
    fromCheckpoint: async () => { throw new Error('must not run untrusted checkpoint'); },
    fromStart: () => runScenario({}, faultAtSecondWrite),
  });
  strictEqual(fallback.usedCheckpoint, false);
  deepStrictEqual(fallback.result, fromStart);

  // 3. Negative control: engine with unpersisted in-memory state fails checkpoint verification.
  const volatileClean = await runScenario({ volatileCounter: true });
  const volatileCp = await captureAfterFirstInput({ volatileCounter: true });
  const volatileVerified = await verifyCheckpoint({
    checkpoint: volatileCp,
    clean: volatileClean,
    resume: resumeFrom({ volatileCounter: true }),
  });
  strictEqual(volatileVerified.trusted, false);
  notDeepStrictEqual(volatileClean.store, clean.store);
});
