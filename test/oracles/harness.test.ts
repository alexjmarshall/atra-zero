// The conformance harness's own controls (M1.21o), on a made-up engine that is right, and
// on broken ones the observer must show to be wrong.
import { deepStrictEqual, notDeepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalJson } from '../../src/core/canonical.ts';
import { WriteFailed, type StoredCommit } from '../../src/core/ports/store.ts';
import type { Answer, Arrival, Sender } from '../../src/core/ports/transport.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { Harness, type Boundary, type Input, type Observed, type Ports, type Schedule, type Verdict } from '../support/harness.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const alex: Sender = { party: 'relay', campaign: 'p05', player: 'alex' };
const steward: Sender = { party: 'steward', campaign: 'p05' };
const run = { key: '["pass",1]', n: 1, generation: 1, life: 1 };
const request = (token: string, sender = alex): Arrival => ({ kind: 'request', sender, generation: 1, token, operation: 'message', payload: '{}' });
const arrival = (at: number, what: Arrival): Input => ({ at, kind: 'arrival', arrival: what });

const schedule: Schedule = {
  start: 1_000_000,
  until: 60_000,
  seed: '7',
  latency: [5, 0, 20],
  ties: ['store', 'time', 'input'],
  inputs: [
    arrival(0, request('token-aaaaaaaaaaa')),
    arrival(0, request('token-bbbbbbbbbbb', steward)),
    { at: 10, kind: 'report', report: { kind: 'exited', run } },
    { at: 20, kind: 'clock step', by: -5_000 },
    { at: 30, kind: 'connection', sender: steward },
    arrival(40, { kind: 'status', sender: alex, generation: 1, token: 'token-aaaaaaaaaaa' }),
  ],
  faults: [],
};

/** Writes each request once, answers a resend from the store, and after 30 seconds pushes. */
function engine(ports: Ports, broken?: 'replies early'): void {
  const { store, clock, transport, supervisor, randomness } = ports;
  let queue: Promise<unknown> = Promise.resolve();
  const handle = async (token: string): Promise<Answer> => {
    const head = await store.head();
    const found = (await store.commits(1, head.commit)).find((c) => c.records[0]!.text.includes(token));
    const text = found?.records[0]!.text ?? canonicalJson({ token, at: clock.now(), random: [...randomness.bytes(2)] });
    if (found === undefined) {
      const commit = store.commit({ commit: head.commit + 1, row: { text: '{}' }, entries: [], records: [{ text }] });
      if (broken === undefined) await commit;
      else void commit;
    }
    return { kind: 'reply', body: text };
  };
  clock.onWake(() => transport.push(alex, 'book'));
  supervisor.onReport(() => transport.send(steward, 'a run ended'));
  supervisor.start(run);
  void clock.arm(clock.now() + 30_000);
  transport.serve({
    connected: (sender) => transport.send(sender, 'a notice'),
    arrive: async (a) => {
      if (a.kind === 'catch-up') return { kind: 'reply', body: '[]' };
      const answer = queue.then(() => handle(a.token));
      queue = answer.catch(() => undefined);
      return answer.catch((error: unknown) => {
        if (error instanceof WriteFailed) return { kind: 'status', status: 'engine-fault' } as const;
        throw error;
      });
    },
  });
}

async function play(of: Partial<Schedule> = {}, decide?: (b: Boundary) => Verdict, start: (ports: Ports) => void = engine): Promise<{ harness: Harness; store: MemoryStore }> {
  const store = new MemoryStore('{}');
  const harness = new Harness({ shim: true, schedule: { ...schedule, ...of }, store, engine: start, ...(decide === undefined ? {} : { decide }) });
  await harness.run();
  return { harness, store };
}

const deliveries = (events: readonly Observed[]): string[] => events.flatMap((e) => (e.kind === 'delivery' ? [`${e.message} to ${e.to.party}`] : []));

/** P8-I1, as this engine's replies show it: no reply before its commit is durable. */
function earlyReplies(events: readonly Observed[]): number {
  return events.filter((e, i) => {
    if (e.kind !== 'delivery' || e.message !== 'reply' || typeof e.body === 'string' || e.body.kind !== 'reply') return false;
    const { body } = e.body;
    return !events.slice(0, i).some((c) => c.kind === 'commit' && c.commit.records[0]!.text === body);
  }).length;
}

test('one schedule gives one run, event for event, and is recorded', async () => {
  const one = await play();
  const two = await play();
  deepStrictEqual(one.harness.events, two.harness.events);
  strictEqual(one.harness.recorded, canonicalJson(schedule));
  deepStrictEqual(deliveries(one.harness.events), ['reply to relay', 'reply to steward', 'notice to steward', 'notice to steward', 'status answer to relay', 'push to relay']);
  strictEqual((await one.store.head()).commit, 2);
  const other = await play({ seed: '8' });
  notDeepStrictEqual(one.harness.events, other.harness.events);
});

test('the schedule decides what comes first at one instant, and when each commit is reported', async () => {
  const at = async (of: Partial<Schedule>, kind: string): Promise<number[]> =>
    (await play(of)).harness.events.flatMap((e) => (e.kind === kind ? [e.at - schedule.start] : []));
  deepStrictEqual(await at({}, 'commit'), [5, 5]);
  deepStrictEqual(await at({ latency: [1, 8] }, 'commit'), [1, 9]);
  const inputs = [{ at: 30_000, kind: 'connection', sender: steward } as const];
  const first = async (ties: Schedule['ties']): Promise<string | undefined> => deliveries((await play({ inputs, ties })).harness.events)[0];
  strictEqual(await first(['store', 'time', 'input']), 'push to relay');
  strictEqual(await first(['input', 'store', 'time']), 'notice to steward');
});

test('a wake-up comes when the clock reads its time, a step back included', async () => {
  const { harness } = await play();
  const deadline = harness.events.find((e) => e.kind === 'boundary' && e.boundary.class === 'time');
  strictEqual(deadline?.at, schedule.start + 30_000);
});

test("every boundary is numbered by its place, and named as the specification's fault record names it", async () => {
  const { harness } = await play();
  const { trace } = harness;
  deepStrictEqual(trace.map((b) => b.ordinal), trace.map((_, i) => i + 1));
  deepStrictEqual([...new Set(trace.map((b) => b.class))].sort(), ['arrive', 'send', 'store', 'supervisor', 'time']);
  const refused = trace.filter((boundary) => {
    const present = boundary.moment === 'in the store' ? { present: true } : {};
    return !schemas.validate('urn:atra:zero:crash:fault', { id: 'control-1', case: 'P8-L1', trace: 'clean', boundary, fault: 'killed', process: 'engine', ...present }).valid;
  });
  // Since ruling #39 (Part 8, section 32) the schema names every boundary the harness records.
  deepStrictEqual(refused.map((b) => b.message), []);
  ok(trace.some((b) => b.class === 'arrive' && b.message === 'status question'), 'the trace reaches a status question');
});

test('a status question arrives and is never sent; a status answer is sent and never arrives (ruling #39)', () => {
  // Written from Part 8's section 32 and `crash:fault`, apart from the harness's own names.
  const fault = (boundary: Record<string, unknown>): boolean =>
    schemas.validate('urn:atra:zero:crash:fault', { id: 'control-1', case: 'P8-L1', trace: 'clean', boundary, fault: 'killed', process: 'engine' }).valid;
  strictEqual(fault({ class: 'arrive', ordinal: 3, moment: 'arrived', message: 'status question' }), true, 'arriving');
  strictEqual(fault({ class: 'arrive', ordinal: 3, moment: 'before send', message: 'status question' }), false, "arriving at a send's moment");
  strictEqual(fault({ class: 'send', ordinal: 3, moment: 'before send', message: 'status question' }), false, 'sent before');
  strictEqual(fault({ class: 'send', ordinal: 3, moment: 'sent', message: 'status question' }), false, 'sent');
  strictEqual(fault({ class: 'send', ordinal: 3, moment: 'sent', message: 'status answer' }), true, 'an answer sent');
  strictEqual(fault({ class: 'arrive', ordinal: 3, moment: 'arrived', message: 'status answer' }), false, 'an answer arriving');
  strictEqual(fault({ class: 'arrive', ordinal: 3, moment: 'arrived' }), false, 'an arrival naming no message');
});

test('a kill at any boundary: nothing more leaves, and the store holds whole commits, each reported one among them', async () => {
  const clean = (await play()).harness.trace;
  for (const { ordinal, moment } of clean) {
    for (const present of [false, true]) {
      const { harness, store } = await play({}, (b) => (b.ordinal === ordinal ? { killed: true, present } : 'go'));
      const name = `${ordinal} ${moment} ${present}`;
      strictEqual(harness.alive, false, name);
      const end = harness.events.findIndex((e) => e.kind === 'boundary' && e.boundary.ordinal === ordinal);
      const after = harness.events.slice(end + 1);
      deepStrictEqual(harness.trace, clean.slice(0, ordinal), name);
      // Only a message the transport already had, and commits already in the store.
      strictEqual(deliveries(after).length, moment === 'sent' ? 1 : 0, name);
      if (!present) ok(!after.some((e) => e.kind === 'commit'), name);
      if (moment === 'in the store') strictEqual(after.filter((e) => e.kind === 'commit').length, present ? 1 : 0, name);
      const commits = harness.events.filter((e) => e.kind === 'commit').length;
      strictEqual((await store.head()).commit, commits, name);
      strictEqual(earlyReplies(harness.events), 0, name);
    }
  }
});

test('a new engine on the same store answers a resend with what was written', async () => {
  const { harness, store } = await play({ inputs: schedule.inputs.slice(0, 1) }, (b) => (b.moment === 'reported' ? { killed: true, present: true } : 'go'));
  deepStrictEqual(deliveries(harness.events), []);
  await harness.start();
  const answer = await harness.arrive(request('token-aaaaaaaaaaa'));
  deepStrictEqual(answer, { kind: 'reply', body: (await store.commits(1, 1))[0]!.records[0]!.text });
  strictEqual((await store.head()).commit, 1);
  strictEqual(harness.events.at(-1)!.engine, 2);
});

test('a failed write commits nothing and the engine lives; a lost reply is written and not received', async () => {
  const inputs = schedule.inputs.slice(0, 1);
  const failed = await play({ inputs }, (b) => (b.moment === 'in the store' ? 'write failed' : 'go'));
  strictEqual((await failed.store.head()).commit, 0);
  ok(failed.harness.alive);
  const reply = failed.harness.events.find((e) => e.kind === 'delivery');
  deepStrictEqual(reply?.kind === 'delivery' && reply.body, { kind: 'status', status: 'engine-fault' });

  const lost = await play({ inputs }, (b) => (b.moment === 'sent' && b.message === 'reply' ? 'lost' : 'go'));
  strictEqual((await lost.store.head()).commit, 1);
  deepStrictEqual(deliveries(lost.harness.events), ['push to relay']);
});

test('the observer shows an engine that replies before its commit is durable', async () => {
  strictEqual(earlyReplies((await play()).harness.events), 0);
  const { harness } = await play({ inputs: schedule.inputs.slice(0, 1) }, undefined, (ports) => engine(ports, 'replies early'));
  ok(earlyReplies(harness.events) > 0);
});

/** Takes what arrives, and never answers. */
const silent = ({ transport }: Ports): void => transport.serve({ connected: () => undefined, arrive: () => new Promise(() => undefined) });

test('the observer tells who arrived, and what a lost message said', async () => {
  const [a, b] = schedule.inputs;
  const one = await play({ inputs: [a!, b!] }, undefined, silent);
  const two = await play({ inputs: [b!, a!] }, undefined, silent);
  notDeepStrictEqual(one.harness.events, two.harness.events);

  const loses = async (body: string): Promise<Observed> =>
    (await play({ inputs: [] }, (at) => (at.moment === 'sent' ? 'lost' : 'go'), ({ transport }) => transport.send(steward, body))).harness.events.at(-1)!;
  for (const body of ['x', 'y']) deepStrictEqual(await loses(body), { at: schedule.start, engine: 1, kind: 'lost', to: steward, message: 'notice', body });
});

test('a recorded schedule holds its faults, and replays the run by itself', async () => {
  const faults: [string, Verdict][] = [['sent', 'lost'], ['in the store', 'write failed'], ['in the store', { killed: true, present: true }], ['in the store', { killed: true, present: false }]];
  const recorded = new Set([(await play()).harness.recorded]);
  for (const [moment, verdict] of faults) {
    const { harness } = await play({}, (b) => (b.moment === moment ? verdict : 'go'));
    const replay = await play(JSON.parse(harness.recorded) as Schedule);
    deepStrictEqual(replay.harness.events, harness.events);
    strictEqual(replay.harness.recorded, harness.recorded);
    recorded.add(harness.recorded);
  }
  strictEqual(recorded.size, faults.length + 1);
  await rejects(play({ faults: [{ boundary: { class: 'store', ordinal: 1, moment: 'in the store' }, verdict: 'write failed' }] }), /isn't the one the schedule faults/);
});

test('what the transport holds outlives the engine, and reaches the next one in order', async () => {
  let lives = 0;
  const inputs = [arrival(0, request('token-aaaaaaaaaaa')), arrival(1, request('token-ccccccccccc')), arrival(2, request('token-bbbbbbbbbbb', steward))];
  const { harness } = await play({ inputs }, (b) => (b.ordinal === 2 ? { killed: true, present: false } : 'go'), (ports) => (++lives === 1 ? silent : engine)(ports));
  strictEqual(harness.alive, false);
  const down = [harness.arrive(request('token-ddddddddddd', { party: 'narrator', campaign: 'p05' })), harness.arrive(request('token-aaaaaaaaaaa'))];
  await harness.run();
  deepStrictEqual((await Promise.all(down)).map((answer) => answer.kind), ['reply', 'reply']);
  const reached = harness.events.flatMap((e) => (e.kind === 'arrival' && e.engine === 2 && e.arrival.kind === 'request' ? [e.arrival.token] : []));
  deepStrictEqual(reached, ['token-ddddddddddd', 'token-aaaaaaaaaaa', 'token-ccccccccccc']);
});

test('a write whose outcome the engine cannot know: the trace has the commit exactly when the store does, and the engine hears nothing', async () => {
  for (const present of [false, true]) {
    let heard = false;
    const hear = (): void => void (heard = true);
    const { harness, store } = await play({ inputs: [] }, (b) => (b.moment === 'in the store' ? { killed: true, present } : 'go'), (ports) =>
      void ports.store.commit({ commit: 1, row: { text: '{}' }, entries: [], records: [{ text: '{}' }] }).then(hear, hear));
    strictEqual((await store.head()).commit, present ? 1 : 0);
    strictEqual(harness.events.filter((e) => e.kind === 'commit').length, present ? 1 : 0);
    strictEqual(heard, false);
  }
});

test("a store that doesn't say what became of a commit makes the run inconclusive", async () => {
  class Unsure extends MemoryStore {
    override async commit(plan: StoredCommit): Promise<never> {
      await super.commit(plan);
      throw new Error('the connection dropped');
    }
  }
  const killed = (b: Boundary): Verdict => (b.moment === 'in the store' ? { killed: true, present: true } : 'go');
  for (const decide of [(): Verdict => 'go', killed]) {
    await rejects(new Harness({ shim: true, schedule, store: new Unsure('{}'), engine, decide }).run(), /inconclusive/);
  }
});

test('an engine that fails ends the run, and a fault that cannot fall where it is put is refused', async () => {
  await rejects(play({}, undefined, () => { throw new Error('the engine broke'); }), /the engine broke/);
  await rejects(play({}, (b) => (b.moment === 'arrived' ? 'lost' : 'go')), /no message to lose/);
  await rejects(play({}, (b) => (b.moment === 'before call' ? 'write failed' : 'go')), /no write to fail/);
  throws(() => new Harness({ shim: true, schedule: { ...schedule, inputs: [...schedule.inputs].reverse() }, store: new MemoryStore('{}'), engine }), /in order of time/);
});
