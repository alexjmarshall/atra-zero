// The controls of the conformance harness's second part (M1.22o): parties, barriers, restarts
// and checkpoints, on a made-up engine that is right and on broken ones.
import { deepStrictEqual, notDeepStrictEqual, ok, rejects, strictEqual } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import { WriteFailed, type Head, type StoredCommit } from '../../src/core/ports/store.ts';
import { confirmsExit, type Run } from '../../src/core/ports/supervisor.ts';
import type { Answer, Arrival, Sender } from '../../src/core/ports/transport.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import type { Boundary, Fault, Input, Party, Ports, Schedule } from '../support/harness.ts';
import { narrator, outbox, preparer, submissionToken, type Item, type Scripted, type SenderAct } from '../support/harness-parties.ts';
import { faulted, faultOf, orders, play, rehearse, resumes, trace, type FaultRecord, type Outcome, type Scenario } from '../support/harness-runs.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const campaign = 'p05';
const senders = {
  alex: { party: 'relay', campaign, player: 'alex' },
  bea: { party: 'relay', campaign, player: 'bea' },
  steward: { party: 'steward', campaign },
  narrator: { party: 'narrator', campaign },
  preparer: { party: 'preparer', campaign },
} as const satisfies Record<string, Sender>;
const parties: Record<string, Party> = {
  alex: outbox('table', senders.alex),
  bea: outbox('table', senders.bea),
  steward: outbox('steward', senders.steward),
  narrator: narrator(senders.narrator),
  preparer: preparer(senders.preparer),
};
const key = '["finding",1]';

interface Held {
  readonly kind: 'receipt' | 'run' | 'failed';
  readonly token?: string;
  readonly operation?: string;
  readonly answer?: string;
  readonly run?: Run;
}

/**
 * Writes each request once with its receipt, and answers from the store. Once the steward
 * releases the finding, runs the preparer until it submits one or has failed twice.
 */
function engine(broken?: 'no queue' | 'counts in memory' | 'writes at opening' | 'answers another token' | 'replies without writing' | 'replies before writing'): (ports: Ports) => void {
  return ({ store, clock, transport, supervisor, randomness }) => {
    let queue: Promise<unknown> = Promise.resolve();
    let counted = 0;
    let current: Run | null = null;
    const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
      if (broken === 'no queue') return work();
      const done = queue.then(work);
      queue = done.catch(() => undefined);
      return done;
    };
    const records = async (): Promise<Held[]> => (await store.commits(1, (await store.head()).commit)).map((c) => JSON.parse(c.records[0]!.text) as Held);
    const write = async (record: object): Promise<string> => {
      const text = canonicalJson(record as Json);
      await store.commit({ commit: (await store.head()).commit + 1, row: { text: '{}' }, entries: [], records: [{ text }] });
      return text;
    };
    /** For the engine's own writes, which it must make in the end. */
    const insist = async (record: object): Promise<void> => {
      for (;;) {
        try {
          return void (await write(record));
        } catch (error) {
          if (!(error instanceof WriteFailed)) throw error;
        }
      }
    };
    const ask = (): void => {
      transport.send(senders.preparer, canonicalJson({ run: { ...current! } }));
      void clock.arm(clock.now() + 30_000);
    };
    const prepare = async (): Promise<void> => {
      const held = await records();
      const n = held.filter((r) => r.kind === 'failed').length + 1;
      const owed = held.some((r) => r.operation === 'release') && !held.some((r) => r.operation === 'finding' && r.answer === 'wrote');
      if (!owed || n > 2) return;
      const run = { key, n, generation: 1, life: held.filter((r) => r.kind === 'run').length + 1 };
      await insist({ kind: 'run', run });
      current = run;
      supervisor.start(run);
      ask();
    };
    const answer = async (arrival: Arrival): Promise<Answer> => {
      if (arrival.kind === 'catch-up') return { kind: 'reply', body: '[]' };
      const all = await records();
      const found = all.find((r) => r.token === arrival.token);
      if (found !== undefined && broken === 'answers another token' && arrival.kind === 'status') {
        const other = all.find((r) => r.kind === 'receipt' && r.token !== arrival.token) ?? found;
        return { kind: 'reply', body: canonicalJson(other as unknown as Json) };
      }
      if (found !== undefined) return { kind: 'reply', body: canonicalJson(found as unknown as Json) };
      if (arrival.kind === 'status') return { kind: 'token', state: 'unknown' };
      const { token, operation, payload } = arrival;
      const refused = payload.includes('refuse');
      const count = broken === 'counts in memory' ? { count: ++counted } : {};
      if (broken === 'replies without writing' && token === 'token-pay-000000') {
        return { kind: 'reply', body: canonicalJson({ kind: 'receipt', token, operation, answer: 'wrote', random: [...randomness.bytes(2)] }) };
      }
      if (broken === 'replies before writing' && token === 'token-pay-000000') {
        const record = { kind: 'receipt', token, operation, answer: 'wrote', random: [...randomness.bytes(2)] };
        const written = write(record);
        await Promise.resolve();
        void written.then(() => undefined);
        return { kind: 'reply', body: canonicalJson(record) };
      }
      const body = await write({ kind: 'receipt', token, operation, answer: refused ? 'refused' : 'wrote', random: [...randomness.bytes(2)], ...count });
      if (operation === 'release') await prepare();
      if (operation === 'finding' && !refused) {
        current = null;
        await clock.disarm();
      }
      return { kind: 'reply', body };
    };
    clock.onWake(() => void (current !== null && ask()));
    supervisor.onReport((report) => {
      if (current === null || !confirmsExit(report, current)) return;
      current = null;
      void inTurn(async () => {
        await insist({ kind: 'failed', run: report.run });
        await prepare();
      });
    });
    if (broken === 'writes at opening') void inTurn(() => insist({ kind: 'opened' }));
    void inTurn(prepare);
    transport.serve({
      connected: () => undefined,
      arrive: (arrival) =>
        inTurn(() => answer(arrival)).catch((error: unknown) => {
          if (error instanceof WriteFailed) return { kind: 'status', status: 'engine-fault' } as const;
          throw error;
        }),
    });
  };
}

const act = (at: number, party: string, what: SenderAct | Omit<Extract<SenderAct, { do: 'submit' }>, 'do'>): Input => ({ at, kind: 'party', party, act: what as unknown as Json });
const submit = (at: number, party: string, name: string, operation = 'message', payload: Json = {}): Input => act(at, party, { do: 'submit', token: `token-${name}-000000`, operation, payload });
const connect = (at: number, party: string): Input => act(at, party, { do: 'connect' });
const submission = (n: number, ordinal: number, payload: Json = {}): Scripted => ({ key, n, ordinal, after: 2_000, operation: 'finding', payload });

const schedule: Schedule = {
  start: 1_000_000,
  until: 600_000,
  seed: '7',
  latency: [5, 5, 5],
  ties: ['store', 'time', 'input'],
  inputs: [
    { at: 10, kind: 'barrier', order: [senders.alex, senders.bea] },
    submit(10, 'alex', 'pay'),
    submit(10, 'alex', 'leave', 'message', { say: 'refuse this' }),
    submit(10, 'bea', 'look'),
    act(1_000, 'narrator', { token: 'token-call-000000', operation: 'cite', payload: {} }),
    submit(2_000, 'steward', 'release', 'release'),
    // Every queue drains: each sender connects again once any one fault is over.
    ...[200_000, 400_000].flatMap((at) => ['alex', 'bea', 'steward'].map((party) => connect(at, party))),
  ],
  faults: [],
  scripts: { preparer: [submission(1, 1, 'refuse'), submission(1, 2), submission(2, 1)] as unknown as Json },
};
const scenario: Scenario = { shim: true, schedule, engine: engine(), parties };

const held = ({ store }: Outcome): Held[] => store.map((c) => JSON.parse(c.records[0]!.text) as Held);
const tokens = (outcome: Outcome): string[] => held(outcome).flatMap((r) => (r.token === undefined ? [] : [r.token]));
const states = ({ devices }: Outcome): Record<string, string[]> =>
  Object.fromEntries(Object.entries(devices).map(([name, items]) => [name, (items as unknown as Item[]).map((i) => `${i.operation} ${i.state}`)]));
const settled = { alex: ['message taken', 'message refused'], bea: ['message taken'], steward: ['release taken'] };

// What the schedule above must leave durable, written from it and not read from any outcome
// (Part 8, sections 5, 6 and 10): each scheduled request's receipt once, with its operation
// and answer; and each run's submissions, a prefix of that run's script, under the token its
// identity gives (a run is lawfully begun again, with the next life, when an engine restarts).
const scheduled: Readonly<Record<string, Pick<Held, 'operation' | 'answer'>>> = {
  'token-pay-000000': { operation: 'message', answer: 'wrote' },
  'token-leave-000000': { operation: 'message', answer: 'refused' },
  'token-look-000000': { operation: 'message', answer: 'wrote' },
  'token-call-000000': { operation: 'cite', answer: 'wrote' },
  'token-release-000000': { operation: 'release', answer: 'wrote' },
};
/** The preparer's script, by run number: each ordinal's answer. */
const scripted: Readonly<Record<number, readonly string[]>> = { 1: ['refused', 'wrote'], 2: ['wrote'] };
/**
 * The narrator keeps nothing and never sends a call again (Part 8, section 7), so a call lost
 * before its receipt is durable is lawfully never written; but then nobody may have been told
 * it was. Every other scheduled sender's outbox drains when it connects again.
 */
const unkept = new Set(['token-call-000000']);
const outboxes: Readonly<Record<string, readonly string[]>> = { alex: ['token-pay-000000', 'token-leave-000000'], bea: ['token-look-000000'], steward: ['token-release-000000'] };

/**
 * What is wrong with an outcome's durable requests, its devices' receipts and its status
 * answers: nothing lost, nothing written twice, nothing a question wrote; a device holds its
 * own token's durable receipt; a status answer is `unknown` only for a token with no durable
 * receipt when the question arrived, and otherwise that token's own receipt.
 */
function audit(outcome: Outcome): string[] {
  const problems: string[] = [];
  const receipts = new Map<string, Held>();
  const expected = new Map(Object.entries(scheduled));
  const runs: Run[] = [];
  let failed = 0;
  for (const record of held(outcome)) {
    if (record.kind === 'receipt') {
      if (receipts.has(record.token!)) problems.push(`${record.token} is written twice`);
      receipts.set(record.token!, record);
    } else if (record.kind === 'run') {
      const run = record.run!;
      const lawful = { key, n: failed + 1, generation: 1, life: runs.length + 1 };
      if (canonicalJson(run as unknown as Json) !== canonicalJson(lawful)) problems.push(`run ${canonicalJson(run as unknown as Json)} is not ${canonicalJson(lawful)}`);
      runs.push(run);
    } else if (record.kind === 'failed' && runs.some((run) => canonicalJson(run as unknown as Json) === canonicalJson(record.run as unknown as Json))) failed++;
    else problems.push(`unexpected record ${canonicalJson(record as unknown as Json)}`);
  }
  runs.forEach((run, i) => {
    const answers = scripted[run.n] ?? [];
    const made = answers.map((_, k) => receipts.has(submissionToken(run, k + 1)));
    // The last run is the one that wrote the finding, so all of its script is durable.
    const count = i === runs.length - 1 ? answers.length : made.filter(Boolean).length;
    answers.slice(0, Math.max(count, made.lastIndexOf(true) + 1)).forEach((answer, k) => expected.set(submissionToken(run, k + 1), { operation: 'finding', answer }));
  });
  const replied = new Set(outcome.events.flatMap((e) => (e.kind === 'delivery' && e.token !== undefined && (e.body as Answer).kind === 'reply' ? [e.token] : [])));
  for (const [token, want] of expected) {
    const got = receipts.get(token);
    if (got === undefined && unkept.has(token) && !replied.has(token)) continue;
    if (got === undefined) problems.push(`${token} has no durable receipt`);
    else if (got.operation !== want.operation || got.answer !== want.answer) problems.push(`${token}'s receipt says ${got.operation} ${got.answer}, not ${want.operation} ${want.answer}`);
  }
  for (const token of receipts.keys()) if (!expected.has(token)) problems.push(`${token} is durable but was never scheduled`);
  for (const [name, mine] of Object.entries(outboxes)) {
    const items = (outcome.devices[name] ?? []) as unknown as Item[];
    if (canonicalJson(items.map((i) => i.token)) !== canonicalJson(mine as Json)) problems.push(`${name} holds ${canonicalJson(items.map((i) => i.token))}`);
    for (const item of items) {
      const receipt = receipts.get(item.token);
      if (item.reply === undefined || receipt === undefined || item.reply !== canonicalJson(receipt as unknown as Json)) problems.push(`${name}'s ${item.token} holds ${item.reply ?? 'no reply'}, not its durable receipt`);
      else if (item.state !== (receipt.answer === 'refused' ? 'refused' : 'taken')) problems.push(`${name}'s ${item.token} is ${item.state} for ${receipt.answer}`);
    }
  }
  // The prefix's durable receipts, from the commits observed durable, in order (Part 1's
  // durability rule): every reply sent, lost or not, is its own token's receipt already durable
  // at that send. Each status question, by the engine that took it, its sender and its token,
  // in order: `unknown` only if no receipt was durable when it arrived. A question that
  // arrived before its token's commit may lawfully be answered once the commit is durable.
  const durable = new Map<string, string>();
  const asked = new Map<string, boolean[]>();
  const of = (engine: number, sender: Sender, token: string): string => `${engine} ${canonicalJson(sender as unknown as Json)} ${token}`;
  for (const event of outcome.events) {
    if (event.kind === 'commit') {
      const text = event.commit.records[0]!.text;
      const { token } = JSON.parse(text) as Held;
      if (token !== undefined) durable.set(token, text);
    } else if (event.kind === 'arrival' && event.arrival.kind === 'status') {
      const at = of(event.engine, event.arrival.sender, event.arrival.token);
      asked.set(at, [...(asked.get(at) ?? []), durable.has(event.arrival.token)]);
    } else if (event.kind === 'delivery' || event.kind === 'lost') {
      if (event.token === undefined) continue;
      const token = event.token;
      const body = event.body as Answer;
      const sent = event.kind === 'lost' ? 'lost' : 'delivered';
      if (body.kind === 'reply' && body.body !== durable.get(token)) {
        problems.push(`the ${sent} ${event.message} to ${token} is ${body.body}, not its own receipt durable at that send`);
      }
      if (event.message !== 'status answer') continue;
      const present = asked.get(of(event.engine, event.to, token))?.shift();
      if (present === undefined) problems.push(`a status answer about ${token} that nobody asked`);
      else if (body.kind === 'token' && (body.state !== 'unknown' || present)) problems.push(`${token}'s status is ${body.state}, with its receipt ${present ? '' : 'not '}durable`);
      else if (body.kind !== 'token' && body.kind !== 'reply') problems.push(`${token}'s status answer is ${canonicalJson(body as unknown as Json)}`);
    }
  }
  return problems;
}

/** Every fault the specification puts at a boundary, as `crash:fault` names it. */
function faults(boundary: Boundary): FaultRecord[] {
  const of = (fault: FaultRecord['fault'], process: string, more: Partial<FaultRecord> = {}): FaultRecord => ({ id: `fault-${boundary.ordinal}`, case: 'P8-L3', trace: 'clean', boundary, fault, process, ...more });
  const inStore = boundary.moment === 'in the store';
  const kills = (inStore ? [{ present: true }, { present: false }] : [{}]).flatMap((present) => [of('killed', 'engine', present), of('killed', 'engine', { ...present, down: 120, step: -60 })]);
  return [
    ...kills,
    ...(inStore ? [of('write failed', 'store')] : []),
    ...(boundary.moment === 'sent' ? [of('lost', 'transport', { direction: 'from engine' })] : []),
    ...(['outbox sent', 'submission sent'].includes(boundary.moment) ? [of('lost', 'transport', { direction: 'to engine' })] : []),
    ...(boundary.class === 'party' ? [of('party killed', boundary.party!)] : []),
  ];
}

test('the scripted parties play a schedule, one item at a time, and it replays from its record', async () => {
  const clean = await play(scenario);
  deepStrictEqual(states(clean), settled);
  deepStrictEqual(audit(clean), []);
  strictEqual(clean.recorded, canonicalJson(schedule as unknown as Json));
  deepStrictEqual(await play({ shim: true, ...scenario, schedule: JSON.parse(clean.recorded) as Schedule }), clean);
  const run = { key, n: 1, generation: 1, life: 1 };
  deepStrictEqual(tokens(clean).slice(-2), [submissionToken(run, 1), submissionToken(run, 2)]);
  deepStrictEqual([...new Set(trace(clean).flatMap((b) => b.party ?? []))].sort(), ['narrator', 'preparer', 'relay', 'steward', 'table']);
});

test('a barrier lets requests reach the engine together, in each order', async () => {
  const each = orders(schedule);
  strictEqual(each.length, 2);
  const first = [];
  for (const one of each) {
    const outcome = await play({ shim: true, ...scenario, schedule: one });
    deepStrictEqual(states(outcome), settled);
    const arrived = outcome.events.filter((e) => e.kind === 'arrival' && e.arrival.kind === 'request').slice(0, 2);
    const commit = outcome.events.findIndex((e) => e.kind === 'commit');
    ok(arrived.every((e) => outcome.events.indexOf(e) < commit), 'both arrive before either commits');
    first.push(tokens(outcome)[0]);
  }
  deepStrictEqual(first, ['token-pay-000000', 'token-look-000000']);
  // An engine that takes requests as they come writes over itself, and only the barrier shows it.
  const clashes = async (inputs: readonly Input[]): Promise<number> => {
    const { events } = await play({ shim: true, ...scenario, engine: engine('no queue'), schedule: { ...schedule, latency: [], inputs } });
    return events.filter((e) => e.kind === 'delivery' && canonicalJson(e.body as Json).includes('engine-fault')).length;
  };
  ok((await clashes(schedule.inputs)) > 0);
  strictEqual(await clashes(schedule.inputs.slice(1)), 0);
  await rejects(play({ shim: true, ...scenario, schedule: { ...schedule, inputs: schedule.inputs.slice(0, 3) } }), /not reached by every sender/);
});

test('after any fault at any boundary every queue drains, and nothing is written twice', async () => {
  const { clean, checkpoints } = await rehearse(scenario);
  ok(checkpoints.length > 0);
  const finding = canonicalJson(clean.store.at(-1) as unknown as Json);
  const seen = new Set<string>();
  let questions = 0;
  const unwritten = new Set<number>();
  for (const boundary of trace(clean)) {
    for (const record of faults(boundary)) {
      const name = `${record.fault} at ${canonicalJson(boundary as unknown as Json)} ${record.present} ${record.down}`;
      ok(schemas.validate('urn:atra:zero:crash:fault', record).valid, name);
      if (boundary.message === 'status question') questions += 1;
      const fault: Fault = faultOf(record);
      const outcome = await faulted(scenario, fault);
      deepStrictEqual(await faulted(scenario, fault, checkpoints), outcome, name);
      strictEqual(outcome.alive, true, name);
      deepStrictEqual(states(outcome), settled, name);
      strictEqual(new Set(tokens(outcome)).size, tokens(outcome).length, name);
      deepStrictEqual(audit(outcome), [], name);
      if (!tokens(outcome).includes('token-call-000000')) unwritten.add(boundary.ordinal);
      strictEqual(held(outcome).filter((r) => r.operation === 'finding' && r.answer === 'wrote').length, 1, name);
      // Only the preparer's own death counts against its run, and only before it is done.
      const done = clean.events.findIndex((e) => e.kind === 'commit' && canonicalJson(e.commit as unknown as Json) === finding);
      const before = clean.events.findIndex((e) => e.kind === 'boundary' && e.boundary.ordinal === boundary.ordinal) < done;
      strictEqual(held(outcome).filter((r) => r.kind === 'failed').length, record.process === 'preparer' && before ? 1 : 0, name);
      seen.add(record.fault);
    }
  }
  deepStrictEqual([...seen].sort(), ['killed', 'lost', 'party killed', 'write failed']);
  // The narrator's call goes unwritten exactly when its one sending is lost or killed before its receipt is durable.
  const call = trace(clean).find((b) => b.party === 'narrator' && b.moment === 'outbox sent')!;
  const written = trace(clean).find((b) => b.ordinal > call.ordinal && b.moment === 'in the store')!;
  deepStrictEqual([...unwritten], trace(clean).filter((b) => b.ordinal >= call.ordinal && b.ordinal <= written.ordinal).map((b) => b.ordinal));
  ok(questions > 0, "a status question's arrival is among the faulted boundaries (ruling #39)");
});

/** The final checks the all-faults test made before M1.25oa's round 0 review, which see neither a lost receipt nor another token's. */
const drained = (outcome: Outcome): boolean =>
  outcome.alive &&
  canonicalJson(states(outcome)) === canonicalJson(settled) &&
  new Set(tokens(outcome)).size === tokens(outcome).length &&
  held(outcome).filter((r) => r.operation === 'finding' && r.answer === 'wrote').length === 1;

test("the audit rejects a lost durable receipt and another token's status answer, which draining alone accepts", async () => {
  const clean = await play(scenario);
  const boundaries = trace(clean);
  const question = boundaries.find((b) => b.message === 'status question')!;
  const outcome = await faulted(scenario, faultOf(faults(question)[0]!));
  ok(drained(outcome));
  deepStrictEqual(audit(outcome), []);
  // A durable receipt taken away, its device still showing it taken.
  const lost = { ...outcome, store: outcome.store.filter((c) => !c.records[0]!.text.includes('token-pay-000000')) };
  ok(drained(lost));
  deepStrictEqual(audit(lost), ['token-pay-000000 has no durable receipt', `alex's token-pay-000000 holds ${(outcome.devices.alex as unknown as Item[])[0]!.reply}, not its durable receipt`]);
  // Alex's device holding Bea's receipt, and a status answer giving it.
  const look = canonicalJson(held(outcome).find((r) => r.token === 'token-look-000000') as unknown as Json);
  const devices = { ...outcome.devices, alex: (outcome.devices.alex as unknown as Item[]).map((i, k) => (k === 0 ? { ...i, reply: look } : i)) as unknown as Json };
  ok(drained({ ...outcome, devices }));
  strictEqual(audit({ ...outcome, devices }).length, 1);
  const pay = outcome.events.find((e) => e.kind === 'arrival' && e.arrival.kind === 'status' && e.arrival.token === 'token-pay-000000')!;
  const answered = { at: pay.at, engine: pay.engine, kind: 'delivery', to: senders.alex, message: 'status answer', token: 'token-pay-000000', body: { kind: 'reply', body: look } } as const;
  const events = outcome.events.toSpliced(outcome.events.indexOf(pay) + 1, 0, pay, answered);
  ok(audit({ ...outcome, events }).some((p) => p.includes('status answer to token-pay-000000')));
  // And end to end: engines that reply without writing, or answer a status question with another token's receipt.
  const unwritten = await play({ shim: true, ...scenario, engine: engine('replies without writing') });
  ok(drained(unwritten));
  deepStrictEqual(audit(unwritten), ['token-pay-000000 has no durable receipt', `alex's token-pay-000000 holds ${(unwritten.devices.alex as unknown as Item[])[0]!.reply}, not its durable receipt`, `the delivered reply to token-pay-000000 is ${(unwritten.devices.alex as unknown as Item[])[0]!.reply}, not its own receipt durable at that send`]);
  let caught = 0;
  for (const boundary of boundaries.filter((b) => b.moment === 'sent' && b.message === 'reply')) {
    const other = await faulted({ ...scenario, engine: engine('answers another token') }, faultOf({ id: 'fault-x', case: 'P8-L3', trace: 'clean', boundary, fault: 'lost', process: 'transport', direction: 'from engine' }));
    const problems = audit(other);
    if (problems.some((p) => p.includes('status answer to'))) caught++;
    ok(problems.length > 0 || !other.events.some((e) => e.kind === 'delivery' && e.message === 'status answer' && (e.body as Answer).kind === 'reply'), canonicalJson(boundary as unknown as Json));
  }
  ok(caught > 0, "a lost reply's resend meets the status answer of another token, and the audit sees it");
});

test('a reply, delivered or lost, must be its own receipt already durable when it is sent (Part 1, durability)', async () => {
  const outcome = await play(scenario);
  deepStrictEqual(audit(outcome), []);
  const at = (find: (e: Outcome['events'][number]) => boolean): number => outcome.events.findIndex(find);
  const commit = at((e) => e.kind === 'commit' && e.commit.records[0]!.text.includes('token-pay-000000'));
  const reply = at((e) => e.kind === 'delivery' && e.message === 'reply' && e.token === 'token-pay-000000');
  ok(commit >= 0 && reply > commit);
  const receipt = outcome.events[commit]!.kind === 'commit' ? (outcome.events[commit] as Extract<Outcome['events'][number], { kind: 'commit' }>).commit.records[0]!.text : '';
  const look = held(outcome).find((r) => r.token === 'token-look-000000')!;
  const base = outcome.events[commit]!;
  const question = { at: base.at, engine: base.engine, kind: 'arrival', arrival: { kind: 'status', sender: senders.alex, generation: 1, token: 'token-pay-000000' } } as const;
  const answer = (kind: 'delivery' | 'lost', body: string) => ({ at: base.at, engine: base.engine, kind, to: senders.alex, message: 'status answer', token: 'token-pay-000000', body: { kind: 'reply', body } }) as const;
  const unknown = { ...answer('delivery', ''), body: { kind: 'token', state: 'unknown' } } as const;
  const insert = (index: number, ...more: unknown[]): Outcome => ({ ...outcome, events: outcome.events.toSpliced(index, 0, ...(more as Outcome['events'])) });
  const premature = (kind: 'delivery' | 'lost'): string => `the ${kind === 'lost' ? 'lost' : 'delivered'} status answer to token-pay-000000 is ${receipt}, not its own receipt durable at that send`;
  // Lawful: asked before the commit and answered unknown then, or asked before it and answered once it is durable.
  deepStrictEqual(audit(insert(commit, question, unknown)), []);
  deepStrictEqual(audit({ ...outcome, events: outcome.events.toSpliced(commit, 1, question, base, answer('delivery', receipt)) as Outcome['events'] }), []);
  // The same eventual store, but the right receipt answered before it was durable, delivered or lost.
  for (const kind of ['delivery', 'lost'] as const) deepStrictEqual(audit(insert(commit, question, answer(kind, receipt))), [premature(kind)], kind);
  // An ordinary reply sent before its commit, delivered or lost; and a lost reply carrying another token's receipt.
  const moved = (kind: 'delivery' | 'lost'): Outcome => {
    const events = [...outcome.events];
    const [sent] = events.splice(reply, 1);
    events.splice(commit, 0, { ...sent!, kind } as Outcome['events'][number]);
    return { ...outcome, events };
  };
  for (const kind of ['delivery', 'lost'] as const) deepStrictEqual(audit(moved(kind)), [`the ${kind === 'lost' ? 'lost' : 'delivered'} reply to token-pay-000000 is ${receipt}, not its own receipt durable at that send`], kind);
  const wrong = outcome.events.map((e, i) => (i === reply ? { ...e, kind: 'lost', body: { kind: 'reply', body: canonicalJson(look as unknown as Json) } } : e)) as Outcome['events'];
  deepStrictEqual(audit({ ...outcome, events: wrong }), [`the lost reply to token-pay-000000 is ${canonicalJson(look as unknown as Json)}, not its own receipt durable at that send`]);
  // And end to end: an engine that sends a receipt before it is durable, with the same eventual store.
  const early = await play({ shim: true, ...scenario, engine: engine('replies before writing') });
  ok(drained(early));
  deepStrictEqual(audit(early).filter((p) => p.startsWith('the delivered reply to token-pay-000000')).length, 1, canonicalJson(audit(early)));
});

test('a restart takes the time the engine was down, and steps its clock', async () => {
  const clean = await play(scenario);
  const boundary = trace(clean).find((b) => b.moment === 'request received')!; // the next engine starts the run again at once
  const at = async (down: number, step: number): Promise<number> => {
    const { events } = await faulted(scenario, { boundary, verdict: { killed: true, present: true, down, step } });
    return events.find((e) => e.engine === 2)!.at - events.filter((e) => e.engine === 1).at(-1)!.at;
  };
  strictEqual(await at(0, 0), 0);
  strictEqual(await at(30_000, 0), 30_000);
  strictEqual(await at(30_000, 60_000), 90_000);
  strictEqual(await at(120_000, -60_000), 60_000);
});

test('a checkpoint is trusted only if the run resumed from it equals the uninterrupted one', async () => {
  const { clean, checkpoints } = await rehearse(scenario);
  ok(checkpoints.length > 0);
  for (const broken of ['counts in memory', 'writes at opening'] as const) {
    const other = await rehearse({ ...scenario, engine: engine(broken) });
    notDeepStrictEqual(other.clean, clean);
    deepStrictEqual(other.checkpoints, [], broken);
  }
  const early = checkpoints.find((c) => c.random.length > 0 && c.random.length < 4)!;
  strictEqual(await resumes(scenario, early, clean), true);
  strictEqual(await resumes(scenario, { ...early, random: [] }, clean), false);
  strictEqual(await resumes(scenario, { ...early, devices: [] }, clean), false);
  strictEqual(await resumes(scenario, { ...early, stepped: 1 }, clean), false);
});

test('recovery waits for delayed present commits in order and credits the killed life', async () => {
  for (const present of [true, false] as const) {
    let commitsCalled = 0;
    let releaseGate: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => (releaseGate = resolve));
    class DelayedStore extends MemoryStore {
      override async commit(plan: StoredCommit): Promise<Head> {
        commitsCalled++;
        await gate;
        return super.commit(plan);
      }
    }
    let lives = 0;
    let engine2Started = false;
    let engine2Head: number | null = null;
    const commitOrder: number[] = [];
    class OrderedDelayedStore extends DelayedStore {
      override async commit(plan: StoredCommit): Promise<Head> {
        const head = await super.commit(plan);
        commitOrder.push(plan.commit);
        return head;
      }
    }
    const delayedEngine = ({ store, transport }: Ports): void => {
      const life = ++lives;
      if (life === 1) {
        void store.commit({ commit: 1, row: { text: '{}' }, entries: [], records: [{ text: '{"n":1}' }] });
        void store.commit({ commit: 2, row: { text: '{}' }, entries: [], records: [{ text: '{"n":2}' }] });
      } else {
        engine2Started = true;
        void store.head().then((head) => {
          engine2Head = head.commit;
          transport.serve({ connected: () => undefined, arrive: async () => ({ kind: 'reply', body: '{}' }) });
        });
      }
    };
    const fault: Fault = { boundary: { class: 'store', ordinal: 4, moment: 'in the store' }, verdict: { killed: true, present, down: 0 } };
    const runSchedule: Schedule = { start: 1_000_000, until: 1_000, seed: '7', latency: [5, 5], ties: ['store', 'time', 'input'], inputs: [], faults: [fault] };
    const running = play({ shim: true, schedule: runSchedule, engine: delayedEngine, store: () => new OrderedDelayedStore('{}') });
    for (let i = 0; i < 4; i++) await new Promise((resolve) => setImmediate(resolve));
    if (present) {
      strictEqual(commitsCalled, 1, 'second write waits for first write to finish');
      strictEqual(engine2Started, false, 'engine 2 must not open before the present commits are durable');
    } else {
      strictEqual(commitsCalled, 0);
    }
    releaseGate!();
    const outcome = await running;
    strictEqual(engine2Started, true);
    strictEqual(engine2Head, present ? 2 : 0);
    strictEqual(outcome.store.length, present ? 2 : 0);
    deepStrictEqual(commitOrder, present ? [1, 2] : []);
    const commitEvents = outcome.events.filter((e) => e.kind === 'commit');
    strictEqual(commitEvents.length, present ? 2 : 0);
    if (present) deepStrictEqual(commitEvents.map((e) => e.engine), [1, 1]);
  }
});

test('a barrier preserves a prerequisite write latency and fails if time must stay held', async () => {
  const base: Schedule = {
    start: 1_000_000,
    until: 1_000,
    seed: '7',
    latency: [30],
    ties: ['store', 'time', 'input'],
    inputs: [
      { at: 0, kind: 'barrier', order: [senders.alex, senders.bea] },
      submit(0, 'alex', 'pay'),
      submit(0, 'bea', 'look'),
    ],
    faults: [],
  };
  await rejects(play({ shim: true, schedule: base, engine: engine('writes at opening'), parties }), /not reached by every sender/);

  const afterWrite: Schedule = {
    ...base,
    inputs: [
      { at: 30, kind: 'barrier', order: [senders.alex, senders.bea] },
      submit(30, 'alex', 'pay'),
      submit(30, 'bea', 'look'),
    ],
  };
  const firstTokens: string[] = [];
  for (const one of orders(afterWrite)) {
    const outcome = await play({ shim: true, schedule: one, engine: engine('writes at opening'), parties });
    const startupCommit = outcome.events.find((e) => e.kind === 'commit')!;
    strictEqual(startupCommit.at, afterWrite.start + 30);
    const arrivals = outcome.events.flatMap((e) => (e.kind === 'arrival' && e.arrival.kind === 'request' ? [{ at: e.at, token: e.arrival.token }] : []));
    strictEqual(arrivals.length, 2);
    deepStrictEqual(arrivals.map((e) => e.at), [afterWrite.start + 30, afterWrite.start + 30]);
    firstTokens.push(arrivals[0]!.token);
  }
  deepStrictEqual(firstTokens, ['token-pay-000000', 'token-look-000000']);
});

test('independent party work runs on schedule during engine downtime and queues engine-bound traffic', async () => {
  const downSchedule: Schedule = {
    start: 1_000_000,
    until: 1_000,
    seed: '7',
    latency: [0],
    ties: ['store', 'time', 'input'],
    inputs: [submit(10, 'alex', 'during-downtime')],
    faults: [{ boundary: { class: 'store', ordinal: 2, moment: 'in the store' }, verdict: { killed: true, present: true, down: 50 } }],
  };
  const outcome = await play({ shim: true, schedule: downSchedule, engine: engine('writes at opening'), parties });
  const durable = outcome.events.find((e) => e.kind === 'boundary' && e.boundary.party === 'table' && e.boundary.moment === 'outbox durable');
  ok(durable !== undefined);
  strictEqual(durable.at, downSchedule.start + 10);
  strictEqual(durable.engine, 1);
  const reached = outcome.events.find((e) => e.kind === 'arrival' && e.arrival.kind === 'request' && e.arrival.token === 'token-during-downtime-000000');
  ok(reached !== undefined);
  strictEqual(reached.at, downSchedule.start + 50);
  strictEqual(reached.engine, 2);
  deepStrictEqual(states(outcome), { alex: ['message taken'] });
});

test('recovery delivers held arrivals, supervisor reports and connections in scheduled order with original run identity', async () => {
  const staleRun: Run = { key, n: 1, generation: 1, life: 1 };
  const schedule: Schedule = {
    start: 1_000_000,
    until: 1_000,
    seed: '7',
    latency: [0],
    ties: ['store', 'time', 'input'],
    inputs: [
      { at: 0, kind: 'arrival', arrival: { kind: 'request', sender: senders.alex, generation: 1, token: 'token-kill-00000000', operation: 'say', payload: '"hi"' } },
      { at: 10, kind: 'arrival', arrival: { kind: 'request', sender: senders.bea, generation: 1, token: 'token-first-0000000', operation: 'say', payload: '"first"' } },
      { at: 20, kind: 'report', report: { kind: 'exited', run: staleRun } },
      { at: 30, kind: 'connection', sender: senders.steward },
      { at: 40, kind: 'arrival', arrival: { kind: 'request', sender: senders.steward, generation: 1, token: 'token-second-000000', operation: 'say', payload: '"second"' } },
    ],
    faults: [
      { boundary: { class: 'arrive', ordinal: 1, moment: 'arrived', message: 'request' }, verdict: { killed: true, present: false, down: 50 } },
    ],
  };

  let lifeNumber = 0;
  const callbacks: string[] = [];
  const mixedEngine = ({ supervisor, transport }: Ports): void => {
    const myLife = ++lifeNumber;
    const currentRun: Run = { key, n: 1, generation: 1, life: myLife };
    supervisor.onReport((report) => {
      const confirmed = confirmsExit(report, currentRun);
      callbacks.push(`life${myLife}:report:${report.kind}:runLife=${report.run.life}:confirmed=${confirmed}`);
    });
    transport.serve({
      connected: (sender) => callbacks.push(`life${myLife}:connected:${sender.party}`),
      arrive: async (arrival) => {
        callbacks.push(`life${myLife}:arrive:${arrival.kind === 'request' ? arrival.token : arrival.kind}`);
        return { kind: 'reply', body: '"ok"' };
      },
    });
  };

  const outcome = await play({ shim: true, schedule, engine: mixedEngine });
  deepStrictEqual(callbacks, [
    'life2:arrive:token-first-0000000',
    'life2:report:exited:runLife=1:confirmed=false',
    'life2:connected:steward',
    'life2:arrive:token-second-000000',
  ]);

  const observed = outcome.events.flatMap((e) => {
    if (e.engine !== 2) return [];
    if (e.kind === 'arrival') {
      strictEqual(e.at, schedule.start + 50);
      return [`arrival:${e.arrival.kind === 'request' ? e.arrival.token : e.arrival.kind}`];
    }
    if (e.kind === 'report') {
      strictEqual(e.at, schedule.start + 50);
      return [`report:${e.report.kind}:runLife=${e.report.run.life}`];
    }
    if (e.kind === 'connection') {
      strictEqual(e.at, schedule.start + 50);
      return [`connection:${e.sender.party}`];
    }
    return [];
  });
  deepStrictEqual(observed, [
    'arrival:token-first-0000000',
    'report:exited:runLife=1',
    'connection:steward',
    'arrival:token-second-000000',
  ]);
});

test('a backing-store WriteFailed during a present kill fails the run as inconclusive before opening', async () => {
  const backing = new MemoryStore('{"campaign":"p05"}');
  const refusingStore = {
    genesis: () => backing.genesis(),
    head: () => backing.head(),
    commits: (from: number, to: number) => backing.commits(from, to),
    tails: () => backing.tails(),
    commit: async (_plan: StoredCommit): Promise<Head> => {
      throw new WriteFailed('backing store refused commit');
    },
  };
  let starts = 0;
  const writingEngine = (ports: Ports): void => {
    starts++;
    engine('writes at opening')(ports);
  };
  const schedule: Schedule = {
    start: 1_000_000,
    until: 1_000,
    seed: '7',
    latency: [0],
    ties: ['store', 'time', 'input'],
    inputs: [],
    faults: [{ boundary: { class: 'store', ordinal: 2, moment: 'in the store' }, verdict: { killed: true, present: true, down: 0 } }],
  };

  await rejects(play({ shim: true, schedule, engine: writingEngine, store: () => refusingStore }), /inconclusive/i);
  strictEqual(starts, 1);
  strictEqual((await backing.head()).commit, 0);
});

test('a live supervisor listener receives scheduled reports before transport listens, with deadline tie order preserved', async () => {
  const run1: Run = { key, n: 1, generation: 1, life: 1 };

  const makeOpeningEngine = (log: string[]) => ({ clock, supervisor, transport }: Ports): void => {
    let settled: 'confirmed-exit' | 'timed-out' | null = null;
    const openTransport = (): void => {
      log.push(`serve@${clock.now()}`);
      transport.serve({ connected: () => undefined, arrive: async () => ({ kind: 'reply', body: '"ok"' }) });
    };
    supervisor.onReport((report) => {
      log.push(`report@${clock.now()}:confirmed=${confirmsExit(report, run1)}`);
      if (settled === null && confirmsExit(report, run1)) {
        settled = 'confirmed-exit';
        void clock.disarm();
        openTransport();
      }
    });
    clock.onWake(() => {
      log.push(`deadline@${clock.now()}`);
      if (settled === null) {
        settled = 'timed-out';
        openTransport();
      }
    });
    supervisor.start(run1);
    void clock.arm(clock.now() + 20);
  };

  // 10 ms confirmation beats 20 ms deadline before transport listens.
  const earlierLog: string[] = [];
  const earlierSchedule: Schedule = {
    start: 1_000_000,
    until: 1_000,
    seed: '7',
    latency: [0],
    ties: ['store', 'time', 'input'],
    inputs: [{ at: 10, kind: 'report', report: { kind: 'exited', run: run1 } }],
    faults: [],
  };
  const earlier = await play({ shim: true, schedule: earlierSchedule, engine: makeOpeningEngine(earlierLog) });
  deepStrictEqual(earlierLog, ['report@1000010:confirmed=true', 'serve@1000010']);
  const reportEvent = earlier.events.find((e) => e.kind === 'report');
  ok(reportEvent !== undefined);
  strictEqual(reportEvent.at, earlierSchedule.start + 10);
  strictEqual(earlier.events.some((e) => e.kind === 'boundary' && e.boundary.class === 'time'), false);

  // Exact tie at 20 ms: deadline wins under ['store', 'time', 'input'].
  const tieLog: string[] = [];
  const tieSchedule: Schedule = {
    ...earlierSchedule,
    inputs: [{ at: 20, kind: 'report', report: { kind: 'exited', run: run1 } }],
  };
  const tied = await play({ shim: true, schedule: tieSchedule, engine: makeOpeningEngine(tieLog) });
  deepStrictEqual(tieLog, ['deadline@1000020', 'serve@1000020', 'report@1000020:confirmed=true']);
  const deadlineIdx = tied.events.findIndex((e) => e.kind === 'boundary' && e.boundary.class === 'time');
  const reportIdx = tied.events.findIndex((e) => e.kind === 'report');
  ok(deadlineIdx !== -1 && reportIdx !== -1 && deadlineIdx < reportIdx);
  strictEqual(tied.events[deadlineIdx]!.at, tieSchedule.start + 20);
  strictEqual(tied.events[reportIdx]!.at, tieSchedule.start + 20);

  // Opening after a kill with held ordinary traffic: live report still progresses before transport serves.
  const run2: Run = { key, n: 1, generation: 1, life: 2 };
  const phase2Log: string[] = [];
  let lifeCount = 0;
  const phase2Engine = ({ clock, supervisor, transport }: Ports): void => {
    const myLife = ++lifeCount;
    if (myLife === 1) {
      transport.serve({ connected: () => undefined, arrive: async () => ({ kind: 'reply', body: '"ok"' }) });
      return;
    }
    let settled = false;
    supervisor.onReport((report) => {
      phase2Log.push(`life2:report@${clock.now()}:runLife=${report.run.life}:confirmed=${confirmsExit(report, run2)}`);
      if (!settled && confirmsExit(report, run2)) {
        settled = true;
        void clock.disarm();
        transport.serve({
          connected: () => undefined,
          arrive: async (arrival) => {
            phase2Log.push(`life2:arrive@${clock.now()}:${arrival.kind === 'request' ? arrival.token : arrival.kind}`);
            return { kind: 'reply', body: '"ok"' };
          },
        });
      }
    });
    clock.onWake(() => phase2Log.push(`life2:deadline@${clock.now()}`));
    supervisor.start(run2);
    void clock.arm(clock.now() + 20);
  };
  const phase2Schedule: Schedule = {
    start: 1_000_000,
    until: 1_000,
    seed: '7',
    latency: [0],
    ties: ['store', 'time', 'input'],
    inputs: [
      { at: 0, kind: 'arrival', arrival: { kind: 'request', sender: senders.alex, generation: 1, token: 'token-kill-00000000', operation: 'say', payload: '"hi"' } },
      { at: 10, kind: 'arrival', arrival: { kind: 'request', sender: senders.bea, generation: 1, token: 'token-held-00000000', operation: 'say', payload: '"wait"' } },
      { at: 60, kind: 'report', report: { kind: 'exited', run: run2 } },
    ],
    faults: [{ boundary: { class: 'arrive', ordinal: 1, moment: 'arrived', message: 'request' }, verdict: { killed: true, present: false, down: 50 } }],
  };
  await play({ shim: true, schedule: phase2Schedule, engine: phase2Engine });
  deepStrictEqual(phase2Log, [
    'life2:report@1000060:runLife=2:confirmed=true',
    'life2:arrive@1000060:token-held-00000000',
  ]);
});

test('a second kill during held-queue drainage preserves remaining mixed inputs in order for the next life', async () => {
  const staleRun: Run = { key, n: 1, generation: 1, life: 1 };
  const schedule: Schedule = {
    start: 1_000_000,
    until: 1_000,
    seed: '7',
    latency: [0],
    ties: ['store', 'time', 'input'],
    inputs: [
      { at: 0, kind: 'arrival', arrival: { kind: 'request', sender: senders.alex, generation: 1, token: 'token-kill-00000000', operation: 'say', payload: '"hi"' } },
      { at: 10, kind: 'arrival', arrival: { kind: 'request', sender: senders.bea, generation: 1, token: 'token-first-0000000', operation: 'say', payload: '"first"' } },
      { at: 20, kind: 'report', report: { kind: 'exited', run: staleRun } },
      { at: 30, kind: 'connection', sender: senders.steward },
      { at: 40, kind: 'arrival', arrival: { kind: 'request', sender: senders.steward, generation: 1, token: 'token-second-000000', operation: 'say', payload: '"second"' } },
    ],
    faults: [
      { boundary: { class: 'arrive', ordinal: 1, moment: 'arrived', message: 'request' }, verdict: { killed: true, present: false, down: 50 } },
      { boundary: { class: 'arrive', ordinal: 2, moment: 'arrived', message: 'request' }, verdict: { killed: true, present: false, down: 50 } },
    ],
  };

  let lifeNumber = 0;
  const callbacks: string[] = [];
  const drainEngine = ({ supervisor, transport }: Ports): void => {
    const myLife = ++lifeNumber;
    const currentRun: Run = { key, n: 1, generation: 1, life: myLife };
    supervisor.onReport((report) => {
      const confirmed = confirmsExit(report, currentRun);
      callbacks.push(`life${myLife}:report:${report.kind}:runLife=${report.run.life}:confirmed=${confirmed}`);
    });
    transport.serve({
      connected: (sender) => callbacks.push(`life${myLife}:connected:${sender.party}`),
      arrive: async (arrival) => {
        callbacks.push(`life${myLife}:arrive:${arrival.kind === 'request' ? arrival.token : arrival.kind}`);
        return { kind: 'reply', body: '"ok"' };
      },
    });
  };

  const outcome = await play({ shim: true, schedule, engine: drainEngine });
  deepStrictEqual(callbacks, [
    'life3:report:exited:runLife=1:confirmed=false',
    'life3:connected:steward',
    'life3:arrive:token-second-000000',
  ]);
  const life3Observed = outcome.events.flatMap((e) => {
    if (e.engine !== 3) return [];
    if (e.kind === 'report') {
      strictEqual(e.at, schedule.start + 100);
      return [`report:${e.report.kind}:runLife=${e.report.run.life}`];
    }
    if (e.kind === 'connection') {
      strictEqual(e.at, schedule.start + 100);
      return [`connection:${e.sender.party}`];
    }
    if (e.kind === 'arrival') {
      strictEqual(e.at, schedule.start + 100);
      return [`arrival:${e.arrival.kind === 'request' ? e.arrival.token : e.arrival.kind}`];
    }
    return [];
  });
  deepStrictEqual(life3Observed, [
    'report:exited:runLife=1',
    'connection:steward',
    'arrival:token-second-000000',
  ]);
});

test('pre-registration supervisor reports in a live life drain at onReport independently of held transport arrivals (ruling #44)', async () => {
  const run1: Run = { key, n: 1, generation: 1, life: 1 };

  const makeLiveOpeningEngine = (log: string[]) => ({ clock, supervisor, transport }: Ports): void => {
    let phase: 'wait-register' | 'wait-deadline' | 'wait-serve' = 'wait-register';
    let settled: 'confirmed' | 'timed-out' | null = null;
    supervisor.start(run1);
    clock.onWake(() => {
      if (phase === 'wait-register') {
        phase = 'wait-deadline';
        log.push(`register@${clock.now()}`);
        void clock.arm(clock.now() + 40); // deadline at +50
        supervisor.onReport((report) => {
          const confirmed = confirmsExit(report, run1);
          log.push(`report@${clock.now()}:confirmed=${confirmed}`);
          if (settled === null && confirmed) {
            settled = 'confirmed';
            phase = 'wait-serve';
            void clock.arm(clock.now() + 15); // open transport later at +25
          }
        });
      } else if (phase === 'wait-deadline') {
        if (settled === null) {
          settled = 'timed-out';
          log.push(`timed-out@${clock.now()}`);
          transport.serve({
            connected: () => undefined,
            arrive: async (arrival) => {
              log.push(`arrive@${clock.now()}:${arrival.kind === 'request' ? arrival.token : arrival.kind}`);
              return { kind: 'reply', body: '"ok"' };
            },
          });
        }
      } else {
        log.push(`serve@${clock.now()}`);
        transport.serve({
          connected: () => undefined,
          arrive: async (arrival) => {
            log.push(`arrive@${clock.now()}:${arrival.kind === 'request' ? arrival.token : arrival.kind}`);
            return { kind: 'reply', body: '"ok"' };
          },
        });
      }
    });
    void clock.arm(clock.now() + 10);
  };

  // Reported +2 arrival / +5 confirmation / +10 registration / +50 deadline case:
  // confirmation delivers at +10, no timeout at +50, and the held arrival delivers only once served at +25.
  const withArrivalLog: string[] = [];
  const withArrivalSchedule: Schedule = {
    start: 1_000_000,
    until: 1_000,
    seed: '7',
    latency: [0],
    ties: ['store', 'time', 'input'],
    inputs: [
      { at: 2, kind: 'arrival', arrival: { kind: 'request', sender: senders.alex, generation: 1, token: 'token-pre-serve-0000', operation: 'say', payload: '"early"' } },
      { at: 5, kind: 'report', report: { kind: 'exited', run: run1 } },
    ],
    faults: [],
  };
  await play({ shim: true, schedule: withArrivalSchedule, engine: makeLiveOpeningEngine(withArrivalLog) });
  deepStrictEqual(withArrivalLog, [
    'register@1000010',
    'report@1000010:confirmed=true',
    'serve@1000025',
    'arrive@1000025:token-pre-serve-0000',
  ]);

  // No-arrival control: same confirmation at +10 and no timeout.
  const noArrivalLog: string[] = [];
  const noArrivalSchedule: Schedule = {
    ...withArrivalSchedule,
    inputs: [{ at: 5, kind: 'report', report: { kind: 'exited', run: run1 } }],
  };
  await play({ shim: true, schedule: noArrivalSchedule, engine: makeLiveOpeningEngine(noArrivalLog) });
  deepStrictEqual(noArrivalLog, [
    'register@1000010',
    'report@1000010:confirmed=true',
    'serve@1000025',
  ]);
});

test('multiple pre-registration reports drain in order before same-instant and later live reports, and reverse readiness drains transport first', async () => {
  const run1: Run = { key, n: 1, generation: 1, life: 1 };
  const run2: Run = { key, n: 2, generation: 1, life: 1 };
  const run3: Run = { key, n: 3, generation: 1, life: 1 };

  // Multiple pre-registration reports followed by same-instant and later live reports, with held transport traffic.
  const multiLog: string[] = [];
  const multiSchedule: Schedule = {
    start: 1_000_000,
    until: 1_000,
    seed: '7',
    latency: [0],
    ties: ['store', 'time', 'input'],
    inputs: [
      { at: 1, kind: 'arrival', arrival: { kind: 'request', sender: senders.alex, generation: 1, token: 'token-wait-00000000', operation: 'say', payload: '"wait"' } },
      { at: 2, kind: 'report', report: { kind: 'lost', run: run1 } },
      { at: 5, kind: 'report', report: { kind: 'exited', run: run2 } },
      { at: 8, kind: 'report', report: { kind: 'exited', run: run1 } },
      { at: 10, kind: 'report', report: { kind: 'lost', run: run3 } },
      { at: 15, kind: 'report', report: { kind: 'exited', run: run3 } },
    ],
    faults: [],
  };
  const multiEngine = ({ clock, supervisor, transport }: Ports): void => {
    let step = 0;
    clock.onWake(() => {
      if (step++ === 0) {
        supervisor.onReport((report) => multiLog.push(`report@${clock.now()}:n=${report.run.n}:${report.kind}`));
        void clock.arm(clock.now() + 20);
      } else {
        transport.serve({
          connected: () => undefined,
          arrive: async (arrival) => {
            multiLog.push(`arrive@${clock.now()}:${arrival.kind === 'request' ? arrival.token : arrival.kind}`);
            return { kind: 'reply', body: '"ok"' };
          },
        });
      }
    });
    void clock.arm(clock.now() + 10);
  };
  await play({ shim: true, schedule: multiSchedule, engine: multiEngine });
  deepStrictEqual(multiLog, [
    'report@1000010:n=1:lost',
    'report@1000010:n=2:exited',
    'report@1000010:n=1:exited',
    'report@1000010:n=3:lost',
    'report@1000015:n=3:exited',
    'arrive@1000030:token-wait-00000000',
  ]);

  // Reverse readiness order: transport serves at +10 before supervisor registers at +20.
  const reverseLog: string[] = [];
  const reverseSchedule: Schedule = {
    start: 1_000_000,
    until: 1_000,
    seed: '7',
    latency: [0],
    ties: ['store', 'time', 'input'],
    inputs: [
      { at: 2, kind: 'report', report: { kind: 'exited', run: run1 } },
      { at: 5, kind: 'arrival', arrival: { kind: 'request', sender: senders.alex, generation: 1, token: 'token-first-0000000', operation: 'say', payload: '"1"' } },
      { at: 7, kind: 'arrival', arrival: { kind: 'request', sender: senders.bea, generation: 1, token: 'token-second-000000', operation: 'say', payload: '"2"' } },
    ],
    faults: [],
  };
  const reverseEngine = ({ clock, supervisor, transport }: Ports): void => {
    let step = 0;
    clock.onWake(() => {
      if (step++ === 0) {
        transport.serve({
          connected: () => undefined,
          arrive: async (arrival) => {
            reverseLog.push(`arrive@${clock.now()}:${arrival.kind === 'request' ? arrival.token : arrival.kind}`);
            return { kind: 'reply', body: '"ok"' };
          },
        });
        void clock.arm(clock.now() + 10);
      } else {
        supervisor.onReport((report) => reverseLog.push(`report@${clock.now()}:n=${report.run.n}:${report.kind}`));
      }
    });
    void clock.arm(clock.now() + 10);
  };
  await play({ shim: true, schedule: reverseSchedule, engine: reverseEngine });
  deepStrictEqual(reverseLog, [
    'arrive@1000010:token-first-0000000',
    'arrive@1000010:token-second-000000',
    'report@1000020:n=1:exited',
  ]);
});

test('pre-registration report eligibility is not backdated at an exact deadline tie, and kill during registration drainage prevents duplicate or stale-life delivery', async () => {
  const run1: Run = { key, n: 1, generation: 1, life: 1 };
  const run2: Run = { key, n: 2, generation: 1, life: 1 };

  // Exact eligibility tie at +10: report arrived at +5 before onReport, but onReport registers via an arrival at +10.
  // Eligibility is at +10 (not backdated to +5), so the +10 deadline wins under ['store', 'time', 'input'].
  const tieLog: string[] = [];
  const tieSchedule: Schedule = {
    start: 1_000_000,
    until: 1_000,
    seed: '7',
    latency: [0],
    ties: ['store', 'time', 'input'],
    inputs: [
      { at: 5, kind: 'report', report: { kind: 'exited', run: run1 } },
      { at: 10, kind: 'arrival', arrival: { kind: 'request', sender: senders.alex, generation: 1, token: 'token-trigger-00000', operation: 'say', payload: '"go"' } },
    ],
    faults: [],
  };
  const tieEngine = ({ clock, supervisor, transport }: Ports): void => {
    let settled: 'confirmed' | 'timed-out' | null = null;
    supervisor.start(run1);
    clock.onWake(() => {
      tieLog.push(`deadline@${clock.now()}`);
      if (settled === null) settled = 'timed-out';
    });
    void clock.arm(clock.now() + 10);
    transport.serve({
      connected: () => undefined,
      arrive: async () => {
        tieLog.push(`register-on-arrival@${clock.now()}`);
        supervisor.onReport((report) => {
          const confirmed = confirmsExit(report, run1);
          tieLog.push(`report@${clock.now()}:confirmed=${confirmed}:settled=${settled}`);
          if (settled === null && confirmed) settled = 'confirmed';
        });
        return { kind: 'reply', body: '"ok"' };
      },
    });
  };
  const tieOutcome = await play({ shim: true, schedule: tieSchedule, engine: tieEngine });
  deepStrictEqual(tieLog, [
    'deadline@1000010',
    'register-on-arrival@1000010',
    'report@1000010:confirmed=true:settled=timed-out',
  ]);
  const deadlineIdx = tieOutcome.events.findIndex((e) => e.kind === 'boundary' && e.boundary.class === 'time');
  const reportIdx = tieOutcome.events.findIndex((e) => e.kind === 'report');
  ok(deadlineIdx !== -1 && reportIdx !== -1 && deadlineIdx < reportIdx);
  strictEqual(tieOutcome.events[reportIdx]!.at, tieSchedule.start + 10);

  // Kill during registration drainage: life 1 receives R1 once, is killed at R2's supervisor boundary,
  // and restarted life 2 receives neither R1 (no duplicate) nor R2 (no stale-life confirmation),
  // while still receiving the unserved transport arrival once served.
  const killLog: string[] = [];
  let lifeNumber = 0;
  const killSchedule: Schedule = {
    start: 1_000_000,
    until: 1_000,
    seed: '7',
    latency: [0],
    ties: ['store', 'time', 'input'],
    inputs: [
      { at: 2, kind: 'arrival', arrival: { kind: 'request', sender: senders.alex, generation: 1, token: 'token-survives-0000', operation: 'say', payload: '"hi"' } },
      { at: 4, kind: 'report', report: { kind: 'exited', run: run1 } },
      { at: 6, kind: 'report', report: { kind: 'exited', run: run2 } },
    ],
    faults: [
      // Ordinal 1 is time:deadline (+10 wake), ordinal 2 is supervisor:exited (R1), ordinal 3 is supervisor:exited (R2).
      { boundary: { class: 'supervisor', ordinal: 3, moment: 'exited' }, verdict: { killed: true, present: false, down: 50 } },
    ],
  };
  const killEngine = ({ clock, supervisor, transport }: Ports): void => {
    const myLife = ++lifeNumber;
    if (myLife === 1) {
      clock.onWake(() => {
        supervisor.onReport((report) => {
          killLog.push(`life1:report@${clock.now()}:n=${report.run.n}:runLife=${report.run.life}`);
        });
      });
      void clock.arm(clock.now() + 10);
    } else {
      supervisor.onReport((report) => {
        killLog.push(`life${myLife}:report@${clock.now()}:n=${report.run.n}:runLife=${report.run.life}`);
      });
      transport.serve({
        connected: () => undefined,
        arrive: async (arrival) => {
          killLog.push(`life${myLife}:arrive@${clock.now()}:${arrival.kind === 'request' ? arrival.token : arrival.kind}`);
          return { kind: 'reply', body: '"ok"' };
        },
      });
    }
  };
  await play({ shim: true, schedule: killSchedule, engine: killEngine });
  deepStrictEqual(killLog, [
    'life1:report@1000010:n=1:runLife=1',
    'life2:arrive@1000060:token-survives-0000',
  ]);

  // Killing at the first pre-registration report's boundary also delivers neither R1 nor R2 to life 1 or life 2.
  const firstKillLog: string[] = [];
  lifeNumber = 0;
  const firstKillSchedule: Schedule = {
    ...killSchedule,
    faults: [
      { boundary: { class: 'supervisor', ordinal: 2, moment: 'exited' }, verdict: { killed: true, present: false, down: 50 } },
    ],
  };
  await play({ shim: true,
    schedule: firstKillSchedule,
    engine: ({ clock, supervisor, transport }: Ports): void => {
      const myLife = ++lifeNumber;
      if (myLife === 1) {
        clock.onWake(() => {
          supervisor.onReport((report) => firstKillLog.push(`life1:report@${clock.now()}:n=${report.run.n}`));
        });
        void clock.arm(clock.now() + 10);
      } else {
        supervisor.onReport((report) => firstKillLog.push(`life${myLife}:report@${clock.now()}:n=${report.run.n}`));
        transport.serve({
          connected: () => undefined,
          arrive: async (arrival) => {
            firstKillLog.push(`life${myLife}:arrive@${clock.now()}:${arrival.kind === 'request' ? arrival.token : arrival.kind}`);
            return { kind: 'reply', body: '"ok"' };
          },
        });
      }
    },
  });
  deepStrictEqual(firstKillLog, ['life2:arrive@1000060:token-survives-0000']);
});

/** Plays inputs to engines that each register their ports at the given times, and tells what reached them, and when. */
async function reached(inputs: readonly Input[], lives: readonly { readonly serve: number; readonly onReport: number }[], faults: readonly Fault[] = []): Promise<string[]> {
  const log: string[] = [];
  const start = 1_000_000;
  let life = 0;
  const starts = ({ clock, supervisor, transport }: Ports): void => {
    const mine = ++life;
    const tell = (what: string): void => void log.push(`life ${mine}: ${what}@${clock.now() - start}`);
    const ports = [
      { at: lives[mine - 1]!.serve, register: () => transport.serve({
        connected: (sender) => tell(`connected ${sender.player}`),
        arrive: async (arrival) => {
          tell(arrival.kind === 'request' ? arrival.token : arrival.kind);
          return { kind: 'reply', body: '"ok"' };
        },
      }) },
      { at: lives[mine - 1]!.onReport, register: () => supervisor.onReport((report) => tell(`report of life ${report.run.life}`)) },
    ].sort((a, b) => a.at - b.at);
    const register = (): void => {
      while (ports.length > 0 && ports[0]!.at <= clock.now() - start) ports.shift()!.register();
      if (ports.length > 0) void clock.arm(start + ports[0]!.at);
    };
    clock.onWake(register);
    register();
  };
  const killed: Fault = { boundary: { class: 'arrive', ordinal: 1, moment: 'arrived', message: 'request' }, verdict: { killed: true, present: false, down: 50 } };
  const outcome = await play({ shim: true,
    schedule: { start, until: 1_000, seed: '7', latency: [], ties: ['store', 'time', 'input'], inputs: [says(0, 'alex', 'kill'), ...inputs], faults: [killed, ...faults] },
    engine: starts,
  });
  strictEqual((JSON.parse(outcome.recorded) as Schedule).faults.length, faults.length + 1);
  return log;
}

const player = (name: string): Sender => ({ party: 'relay', campaign, player: name });
const says = (at: number, name: string, token: string): Input => ({ at, kind: 'arrival', arrival: { kind: 'request', sender: player(name), generation: 1, token, operation: 'message', payload: '{}' } });
const exit: Input = { at: 10, kind: 'report', report: { kind: 'exited', run: { key, n: 1, generation: 1, life: 1 } } };
const ready = { serve: 0, onReport: 0 };

test('live traffic does not wait for what another sender or port holds from downtime (ruling #46)', async () => {
  const late = [ready, { serve: 50, onReport: 80 }];
  deepStrictEqual(await reached([exit, says(20, 'bea', 'bea'), says(55, 'clara', 'clara')], late), ['life 2: clara@55', 'life 2: report of life 1@80', 'life 2: bea@80']);
  deepStrictEqual(await reached([exit, says(55, 'clara', 'clara')], late), ['life 2: clara@55', 'life 2: report of life 1@80']);

  // One that came before the engine listened is let go when it does.
  deepStrictEqual(await reached([exit, says(20, 'bea', 'bea'), says(55, 'clara', 'clara')], [ready, { serve: 60, onReport: 80 }]), ['life 2: clara@60', 'life 2: report of life 1@80', 'life 2: bea@80']);
});

test("a sender's own traffic keeps its order behind what it sent in downtime, and holds up nobody else's", async () => {
  const inputs: Input[] = [exit, says(20, 'bea', 'bea 1'), { at: 55, kind: 'connection', sender: player('bea') }, { at: 56, kind: 'arrival', arrival: { kind: 'status', sender: player('bea'), generation: 1, token: 'bea 1' } }, says(57, 'clara', 'clara'), says(58, 'bea', 'bea 2')];
  deepStrictEqual(await reached(inputs, [ready, { serve: 50, onReport: 80 }]), [
    'life 2: clara@57',
    'life 2: report of life 1@80',
    'life 2: bea 1@80',
    'life 2: connected bea@80',
    'life 2: status@80',
    'life 2: bea 2@80',
  ]);
});

test('with the ports ready in the other order, live traffic follows what downtime held', async () => {
  const late = [ready, { serve: 80, onReport: 50 }];
  const live = says(55, 'clara', 'clara');
  deepStrictEqual(await reached([exit, says(20, 'bea', 'bea'), live], late), ['life 2: report of life 1@50', 'life 2: bea@80', 'life 2: clara@80']);
  // The report came second, so it waits for the arrival before it.
  deepStrictEqual(await reached([says(5, 'bea', 'bea'), exit, live], late), ['life 2: bea@80', 'life 2: report of life 1@80', 'life 2: clara@80']);
});

test('a kill as live traffic overtakes, or as downtime drains, loses, repeats and reorders nothing', async () => {
  const inputs = [exit, says(20, 'bea', 'bea 1'), says(55, 'bea', 'bea 2'), says(56, 'clara', 'clara')];
  const lives = [ready, { serve: 50, onReport: 80 }, ready];
  const killed = { killed: true, present: false, down: 50 } as const;
  const asClaraArrives: Fault = { boundary: { class: 'arrive', ordinal: 2, moment: 'arrived', message: 'request' }, verdict: killed };
  deepStrictEqual(await reached(inputs, lives, [asClaraArrives]), ['life 3: report of life 1@106', 'life 3: bea 1@106', 'life 3: bea 2@106']);
  const asTheReportDoes: Fault = { boundary: { class: 'supervisor', ordinal: 6, moment: 'exited' }, verdict: killed };
  deepStrictEqual(await reached(inputs, lives, [asTheReportDoes]), ['life 2: clara@56', 'life 3: bea 1@130', 'life 3: bea 2@130']);
});
