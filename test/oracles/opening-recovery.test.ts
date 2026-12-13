// The actual conformance port harness drives a deliberately small transition
// system. It is not the engine under test; the independent oracle compares
// whole commits, actual observations, outbox state and replayed replies.
import { deepStrictEqual, ok, strictEqual, rejects } from 'node:assert/strict';
import { test } from 'node:test';
import type { Answer, Arrival, Sender } from '../../src/core/ports/transport.ts';
import type { Store } from '../../src/core/ports/store.ts';
import type { Run } from '../../src/core/ports/supervisor.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { Harness, type Fault, type Input, type Ports, type Schedule } from '../support/harness.ts';
import { outbox, preparer } from '../support/harness-parties.ts';
import { admissions, checkJoinedResend, checkOpening, cutoff, decode, dependencyStep, frame, glanceToken, isAdmission, isGlance, kills, messageToken, nextToken,
  occasion, openingBoundaries, prefix, receipt, replyBody, runId, submission, sweepOpening,
  type Fixture, type Frame, type OpeningOutcome, type OpeningUnderTest } from './opening-recovery-vectors.ts';

const narrator: Sender = {party: 'narrator', campaign: 'opening-test'};
const author: Sender = {party: 'preparer', campaign: 'opening-test'};
const player: Sender = {party: 'relay', campaign: 'opening-test', player: 'lienhart'};
const reply = (record: string): Answer => ({kind: 'reply', body: replyBody(record)});
const request = (at: number, token: string, operation: string): Input => ({
  at, kind: 'arrival', arrival: {kind: 'request', sender: narrator, generation: 1, token, operation, payload: '{}'},
});
async function append(store: Store, f: Frame): Promise<void> {
  const head = await store.head();
  await store.commit({commit: head.commit + 1, row: {text: '{}'},
    entries: f.entries.map((e, i) => ({seq: head.seq + i + 1, text: JSON.stringify(e)})),
    records: f.records.map(r => ({text: JSON.stringify(r)}))});
}
async function read(store: Store): Promise<Frame[]> {
  const h = await store.head();
  return (h.commit === 0 ? [] : await store.commits(1, h.commit)).map(decode);
}
const deferred = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => {resolve = r;});
  return {promise, resolve};
};
type Mutation = 'repeat-end' | 'hold-submission' | 'early-player' | 'split-settlement' | 'wrong-refers' | 'write-before-check' | 'count-interruption' | 'skip-supervisor' | 'drop-join' | 'early-join' | 'partial-join' | 'bare-finding' | 'missing-close' | 'wrong-finding-token' | 'wrong-finding-run' | 'duplicate-finding-record' | 'extra-finding-record';
async function play(f: Fixture, faults: readonly Fault[], mutant?: Mutation, join = false, findingReceiptLast = false): Promise<OpeningOutcome> {
  const store = new MemoryStore('{}');
  for (const c of prefix(f)) await append(store, c);
  const inputs: Input[] = [];
  if (join) inputs.push(request(1, nextToken, 'next'));
  if (isAdmission(f)) inputs.push({at: 10, kind: 'party', party: 'lienhart', act: {do: 'submit', token: messageToken, operation: 'message', payload: {text: 'I wait.'}}});
  if (f === 'long' || isAdmission(f)) inputs.push(request(1000, nextToken, 'next'));
  if (f === 'long' || isGlance(f)) inputs.push(request(1001, glanceToken, 'glance'));
  const schedule: Schedule = {start: 100000, until: 2000, latency: Array.from({length: 100}, () => 1),
    ties: ['store', 'time', 'input'], seed: '1', inputs, faults,
    scripts: {preparer: [{key: occasion(f), n: 1, ordinal: 1, after: 20, operation: 'submission', payload: {candidate: f}}]}};
  let harness!: Harness;
  let process = 0; // Test driver knows whether it is launching the pre-fault process, not engine state.
  const engine = async ({store, transport, supervisor}: Ports) => {
    const pid = ++process;
    const write = (c: Frame) => append(store, c);
    if (f === 'long' && pid === 1) {
      // Original run batch; sweep always kills this write in the store.
      await write(frame(['next-run']));
      return;
    }
    const boundary = (moment: string): boolean => harness.boundary({class: 'opening', moment}) === 'go';
    if (!boundary('acquired')) return;
    const rows = await read(store);
    const records = rows.flatMap(c => c.records);
    const entries = rows.flatMap(c => c.entries);
    const has = (r: string) => records.includes(r);
    const priorLife = Number(records.filter(r => r.startsWith('opening|')).at(-1)!.split('|')[1]);
    const life = priorLife + 1;
    const priorRun = records.findLast(r => r.startsWith('start|'))?.slice('start|'.length);
    const live = priorRun !== undefined && !has('interrupted|' + priorRun) && !has('committed|' + priorRun);
    const admin = frame([], ['opening|' + life, ...(live ? ['interrupted|' + priorRun] : [])]);
    if (mutant === 'write-before-check') await write(admin);
    if (!boundary('checked')) return;
    if (mutant !== 'write-before-check') await write(admin);
    if (!boundary('opened') || !boundary('rebuilt')) return;

    const dependency = deferred<Extract<Arrival, {kind: 'request'}>>();
    const depAnswer = deferred<Answer>();
    const nextAnswer = deferred<Answer>();
    const playerArrival = deferred<Extract<Arrival, {kind: 'request'}>>();
    const playerAnswer = deferred<Answer>();
    transport.serve({
      connected() {},
      async arrive(a): Promise<Answer> {
        if (a.kind === 'catch-up') throw Error('not part of the fixture');
        const found = (await read(store)).flatMap(c => c.records).find(r => r.startsWith('receipt|' + a.token + '|'));
        if (found) return reply(found);
        if (a.kind === 'status') return {kind: 'token', state: 'unknown'};
        if (a.sender.party === 'preparer') {
          if (mutant !== 'hold-submission') dependency.resolve(a);
          return depAnswer.promise;
        }
        if (a.token === messageToken) {
          playerArrival.resolve(a);
          if (mutant === 'early-player') {
            const r = receipt(messageToken, 'wrote', 'said');
            await write(frame(['said'], ['admit|' + a.token, r]));
            return reply(r);
          }
          return playerAnswer.promise;
        }
        if (a.token === nextToken) {
          // Open resends share the outcome of this request in this engine life.
          // A later life reconstructs the request from durable state.
          if (mutant === 'drop-join') return deferred<Answer>().promise;
          if (mutant === 'early-join') return reply(receipt(nextToken, 'wrote', 'next-head,next-run,next-end'));
          return nextAnswer.promise;
        }
        throw Error('unexpected request: ' + a.token);
      },
    });
    // Only an open next owes phase 2 anything; elsewhere it ends as it begins.
    if (f !== 'long' && !isAdmission(f) && !boundary('phase 2 ended')) return;
    if (f === 'long') {
      if (!entries.includes('next-run')) {
        await write(frame(['next-run']));
        if (!boundary('recovery commit')) return;
      }
      if (!entries.includes('next-end') || mutant === 'repeat-end') {
        const r = receipt(nextToken, 'wrote', 'next-head,next-run,next-end');
        await write(frame(['next-end'], [r]));
        nextAnswer.resolve(reply(mutant === 'partial-join' ? receipt(nextToken, 'wrote', 'next-end') : r));
        if (!boundary('recovery commit')) return;
      }
      if (!boundary('phase 2 ended')) return;
    }
    if (isAdmission(f) || f === 'pass') {
      const run: Run = {key: occasion(f), n: mutant === 'count-interruption' ? 2 : 1, generation: 1, life};
      const id = [f, run.n, run.life, cutoff(f)].join('|');
      await write(frame([], ['start|' + id]));
      if (mutant !== 'skip-supervisor') supervisor.start(run);
      if (isAdmission(f)) {
        if (!boundary('recovery commit')) return;
        transport.send(author, JSON.stringify({run}));
        const a = await dependency.promise;
        strictEqual(a.token, submission(f, life));
        const r = receipt(a.token, 'wrote', 'prepared-' + f);
        await write(frame(['prepared-' + f], ['admit|' + a.token, 'committed|' + id, 'close|' + f, r,
          ...(f === 'search' ? ['settled|' + nextToken + '|found'] : [])]));
        depAnswer.resolve(reply(r));
        supervisor.stop(run);
        if (!boundary('recovery commit')) return;
        const nextReceipt = receipt(nextToken, 'wrote', 'next-head,' + dependencyStep(f) + ',next-end:prepared-' + f);
        await write(frame(['next-end:prepared-' + f], [nextReceipt]));
        nextAnswer.resolve(reply(nextReceipt));
        if (!boundary('recovery commit') || !boundary('phase 2 ended')) return;
        const msg = await playerArrival.promise;
        if (mutant !== 'early-player') {
          const answer = receipt(msg.token, 'wrote', 'said');
          await write(frame(['said'], ['admit|' + msg.token, answer]));
          playerAnswer.resolve(reply(answer));
        }
      }
    }
    // A finding is an accepted preparer submission, never a bare book write.
    // The waiting step is its source and fixes cutoff 1. An interrupted run
    // is restarted under number 1, with a new life-specific submission token.
    // If the acceptance was durable, the closed occasion owes no further run.
    if (f === 'glance-finding') {
      if (has('close|' + f)) { boundary('open'); return; }
      const run: Run = {key: occasion(f), n: 1, generation: 1, life};
      const id = runId(f, life);
      await write(frame([], ['start|' + id]));
      supervisor.start(run);
      if (!boundary('open')) return;
      transport.send(author, JSON.stringify({run}));
      const a = await dependency.promise;
      strictEqual(a.token, submission(f, life));
      const subReceipt = receipt(a.token, 'wrote', 'finding');
      const glanceReceipt = receipt(glanceToken, 'found', 'waiting-step', mutant === 'wrong-refers' ? 'other-step' : 'finding');
      const settlement = 'settled|' + glanceToken + '|found';
      const lifecycle = mutant === 'bare-finding' ? [] : [
        'admit|' + (mutant === 'wrong-finding-token' ? submission(f, life + 1) : a.token),
        'committed|' + (mutant === 'wrong-finding-run' ? runId(f, life - 1) : id),
        ...(mutant === 'missing-close' ? [] : ['close|' + f]), subReceipt,
      ];
      if (mutant === 'split-settlement') {
        await write(frame(['finding'], [...lifecycle, settlement]));
        await write(frame([], [glanceReceipt]));
      } else {
        const findingRecords = findingReceiptLast
          ? [...lifecycle.slice(0, -1), settlement, glanceReceipt, subReceipt]
          : [...lifecycle, settlement, glanceReceipt];
        if (mutant === 'duplicate-finding-record') findingRecords.push('close|' + f);
        if (mutant === 'extra-finding-record') findingRecords.push('close|unrelated');
        await write(frame(['finding'], findingRecords));
      }
      depAnswer.resolve(reply(subReceipt));
      supervisor.stop(run);
      return;
    }
    // A phase-3 glance is due in the timer fixture. Its unchanged settlement
    // is distinct from the accepted finding above.
    if ((f === 'long' || isGlance(f)) && !records.some(r => r.startsWith('settled|' + glanceToken + '|'))) {
      const answer = 'waiting';
      const refers = mutant === 'wrong-refers' ? 'other-step' : 'waiting-step';
      const settled = 'settled|' + glanceToken + '|' + answer;
      const r = receipt(glanceToken, answer, 'waiting-step', refers);
      const batch: string[] = [];
      if (mutant === 'split-settlement') {
        await write(frame(batch, [settled]));
        await write(frame([], [r]));
      } else await write(frame(batch, [settled, r]));
    }
    boundary('open');
  };
  harness = new Harness({shim: true, schedule, store, engine, parties: {lienhart: outbox('table', player), preparer: preparer(author)}});
  await harness.run();
  const h = await store.head();
  return {events: harness.events, store: await store.commits(1, h.commit), recorded: harness.recorded, alive: harness.alive, devices: harness.devices};
}
const reference: OpeningUnderTest = (f, faults) => play(f, faults);

test('P8-L5: every observed boundary of an opening and of its next recovery, both run-batch write outcomes', async t => {
  const counts = await sweepOpening(reference);
  t.diagnostic(JSON.stringify(counts));
  ok(counts.singles > 20 && counts.doubles > counts.singles, JSON.stringify(counts));
});
// The sweep above retains its late receipt-replay schedule and its fault
// ordinals. This separate schedule proves an actual open join after the
// original run-batch fault and after one and two further opening faults.
test('P8-L5: open resend joins after repeated opening faults, then replays', async () => {
  for (const initial of kills({class: 'store', moment: 'in the store', ordinal: 2})) {
    const faults: Fault[] = [initial];
    for (let killedOpenings = 0; killedOpenings <= 2; killedOpenings++) {
      const outcome = await play('long', faults, undefined, true);
      checkOpening('long', outcome, faults);
      checkJoinedResend(outcome);
      if (killedOpenings < 2) {
        const checked = openingBoundaries(outcome, killedOpenings + 2)
          .find(b => b.class === 'opening' && b.moment === 'checked');
        ok(checked, 'missing check boundary in recovery');
        faults.push(...kills(checked));
      }
    }
  }
});
for (const [mutant, expected] of [
  ['drop-join', /joined and replay resends each need one answer/],
  ['early-join', /reply before receipt/],
  ['partial-join', /reply differs from durable receipt/],
] as const) test('P8-L5 joined resend rejects ' + mutant, async () => {
  const faults = [kills({class: 'store', moment: 'in the store', ordinal: 2})[0]];
  const outcome = await play('long', faults, mutant, true);
  await rejects(async () => {
    checkOpening('long', outcome, faults);
    checkJoinedResend(outcome);
  }, expected);
});
test('P8-L5 joined resend rejects duplicate delivery', async () => {
  const faults = [kills({class: 'store', moment: 'in the store', ordinal: 2})[0]];
  const outcome = await play('long', faults, undefined, true);
  checkOpening('long', outcome, faults);
  checkJoinedResend(outcome);
  const i = outcome.events.findIndex(e => e.kind === 'delivery' && e.token === nextToken);
  ok(i >= 0);
  const events = [...outcome.events];
  events.splice(i, 0, events[i]);
  await rejects(async () => checkJoinedResend({...outcome, events}), /joined and replay resends each need one answer/);
});
for (const f of ['idle', 'pass'] as const) test('P8-L5: open twice, ' + f, async () => {
  const first = await reference(f, []);
  const end = openingBoundaries(first, 1).find(b => b.class === 'opening' && b.moment === 'open')!;
  const faults = kills(end);
  checkOpening(f, await reference(f, faults), faults);
});
for (const f of admissions) test('P8-L12: dependency submission during phase 2, player waits: ' + f, async () => {
  checkOpening(f, await reference(f, []), []);
});
for (const f of ['glance-timer', 'glance-finding'] as const) test('ruling #27: atomic ' + f + ' settlement replayed after restart', async () => {
  const clean = await reference(f, []);
  checkOpening(f, clean, []);
  const storeBoundaries = f === 'glance-finding'
    ? clean.events.flatMap(e => e.engine === 1 && e.kind === 'boundary' && e.boundary.class === 'store' ? [e.boundary] : [])
    : openingBoundaries(clean, 1).filter(b => b.class === 'store');
  strictEqual(storeBoundaries.length, f === 'glance-finding' ? 9 : 6); // admin, (start), settlement
  for (const b of storeBoundaries.slice(-3)) for (const fault of kills(b)) {
    checkOpening(f, await reference(f, [fault]), [fault]);
  }
});
test('X3: a finished next written again on recovery is detected', async () => {
  const initial = kills({class: 'store', moment: 'in the store', ordinal: 2})[1];
  const one = await reference('long', [initial]);
  const last = openingBoundaries(one, 2).find(b => b.class === 'opening' && b.moment === 'recovery commit')!;
  const faults = [initial, ...kills(last)];
  await rejects(async () => checkOpening('long', await play('long', faults, 'repeat-end'), faults), /duplicated|receipt/);
});
for (const [f, mutant, expected] of [
  ['answer', 'hold-submission', /duplicated, lost, split or reordered/],
  ['search', 'early-player', /duplicated|reordered/],
  ['glance-timer', 'split-settlement', /split|reordered/],
  ['glance-finding', 'wrong-refers', /duplicated|reordered/],
  ['glance-finding', 'bare-finding', /no committed run/],
  ['glance-finding', 'missing-close', /duplicated|reordered/],
  ['glance-finding', 'wrong-finding-token', /duplicated|reordered/],
  ['glance-finding', 'wrong-finding-run', /wrong or interrupted run/],
  ['glance-finding', 'split-settlement', /duplicated|reordered/],
  ['glance-finding', 'duplicate-finding-record', /duplicated|reordered/],
  ['glance-finding', 'extra-finding-record', /duplicated|reordered/],
  ['horizon', 'count-interruption', /wrong run|token/],
] as const) test('negative control: ' + mutant, async () => {
  await rejects(async () => checkOpening(f, await play(f, [], mutant), []), expected);
});

test('negative control: phase 1 writes before checking', async () => {
  const first = await reference('idle', []);
  // A simple mutation has a different trace; use two complete openings by
  // restarting at its own open boundary, then check the trace ordering.
  const broken = await play('idle', [], 'write-before-check');
  const end = openingBoundaries(broken, 1).find(b => b.class === 'opening' && b.moment === 'open')!;
  ok(first.alive);
  const faults = kills(end);
  await rejects(async () => checkOpening('idle', await play('idle', faults, 'write-before-check'), faults), /write before checks/);
});

test('negative control: pass recorded running but not actually restarted', async () => {
  const first = await play('pass', [], 'skip-supervisor');
  const end = openingBoundaries(first, 1).find(b => b.class === 'opening' && b.moment === 'open')!;
  const faults = kills(end);
  await rejects(async () => checkOpening('pass', await play('pass', faults, 'skip-supervisor'), faults), /supervisor launch/);
});

test('M1.18oh: a lawful finding is accepted once; a lost acceptance restarts its interrupted run, a durable acceptance never does', async () => {
  const clean = await reference('glance-finding', []);
  const boundaries = clean.events.flatMap(e => e.engine === 1 && e.kind === 'boundary' && e.boundary.class === 'store' ? [e.boundary] : []);
  strictEqual(boundaries.length, 9);
  const inStore = boundaries[7]!;
  strictEqual(inStore.moment, 'in the store');
  for (const fault of kills(inStore)) {
    const o = await reference('glance-finding', [fault]);
    checkOpening('glance-finding', o, [fault]);
    const records = o.store.flatMap(c => decode(c).records);
    const present = typeof fault.verdict === 'object' && fault.verdict.present;
    deepStrictEqual(records.filter(r => r.startsWith('start|')),
      [1, 2, ...(present ? [] : [3])].map(l => 'start|' + runId('glance-finding', l)));
    deepStrictEqual(records.filter(r => r.startsWith('committed|')), ['committed|' + runId('glance-finding', present ? 2 : 3)]);
    deepStrictEqual(records.filter(r => r.startsWith('close|')), ['close|glance-finding']);
  }
});
test('M1.18oh: finding acceptance needs the actual current preparer submission and supervisor launch', async () => {
  const o = await reference('glance-finding', []);
  checkOpening('glance-finding', o, []);
  const without = (predicate: (e: OpeningOutcome['events'][number]) => boolean): OpeningOutcome =>
    ({...o, events: o.events.filter(e => !predicate(e))});
  await rejects(async () => checkOpening('glance-finding', without(e => e.kind === 'arrival' && e.arrival.kind === 'request' && e.arrival.sender.party === 'preparer'), []), /current preparer submission/);
  await rejects(async () => checkOpening('glance-finding', without(e => e.kind === 'run' && e.change === 'start'), []), /supervisor launch census/);
});

test('M1.18oh-r0-F1: finding accepts request receipt last, including every settlement kill', async () => {
  const f = 'glance-finding';
  const clean = await play(f, [], undefined, false, true);
  checkOpening(f, clean, []);
  const accepted = clean.store.map(decode).find(c => c.entries.includes('finding'));
  ok(accepted);
  const sub = submission(f, 2);
  strictEqual(accepted.records.at(-1), receipt(sub, 'wrote', 'finding'));
  strictEqual(accepted.records.at(-2), receipt(glanceToken, 'found', 'waiting-step', 'finding'));
  const boundaries = clean.events.flatMap(e => e.engine === 1 && e.kind === 'boundary' && e.boundary.class === 'store' ? [e.boundary] : []);
  strictEqual(boundaries.length, 9);
  for (const b of boundaries.slice(-3)) for (const fault of kills(b)) {
    checkOpening(f, await play(f, [fault], undefined, false, true), [fault]);
  }
});
