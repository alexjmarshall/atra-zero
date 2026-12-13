// M1.25o — Part 8 §§7,9,11–14: the authorised third finding failure,
// its operational deadline and the resulting notice's minute resend.
// Reuses the actual exhausted finding fixture. This is a mechanism history,
// not a claim to a full P8-L4 case member.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { canonical } from '../oracles/written-ack-vectors.ts';
import { boundaries, continuation, coverageTable, faultsAt, reached } from '../oracles/m1-crash-matrix.ts';
import { EngineFault } from '../../src/core/writer.ts';
import { playSecrets } from '../../src/core/genesis.ts';
import { openEngine, type Life } from '../../src/core/engine-opening.ts';
import type { Item } from '../../src/core/order.ts';
import { WriteFailed, type StoredCommit, type Store } from '../../src/core/ports/store.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import type { Run } from '../../src/core/ports/supervisor.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { Harness, type Fault, type Ports, type Schedule } from '../support/harness.ts';
import { options } from '../support/opening-recovery-fixture.ts';
import { sweepShard } from '../support/sweep-shard.ts';
import { fixture, genesis, written, finding, steward, notice, first, fresh } from '../support/steward-forcing-fixture.ts';
import { heldBy } from '../support/held-state.ts';

test('M1.25o B20: authorised finding deadline and notice traffic, every fault and recovery', async t => {
  const seeded = await fixture();
  for (const [operation, token, payload, done] of [
    ['release', first, { occasion: finding }, 'granted'],
    ['acknowledgement', fresh, { notice }, 'acknowledged'],
  ] as const) {
    const answer = await seeded.desk.request({ sender: steward, generation: 1, operation, token, payload: canonical(payload) });
    deepStrictEqual(answer, { kind: 'reply', body: canonical({ token, generation: 1, answer: 'operational', done }) });
  }
  const initial = (await seeded.snapshot()).commits;
  const rows = (prefix: readonly StoredCommit[]) => prefix.flatMap(cm => cm.records.map(r => JSON.parse(r.text) as Record<string, unknown>));
  const grant = { commit: 6, at: 0, n: 1 };
  deepStrictEqual(rows(initial).filter(r => r.kind === 'release granted').map(r => r.position), [grant]);
  strictEqual(rows(initial).filter(r => r.kind === 'release used').length, 0);
  const read = async (store: Store) => store.commits(1, (await store.head()).commit);
  const hash = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
  const recordCommit = (commit: number, drafts: readonly Record<string, unknown>[]): StoredCommit => {
    const records = drafts.map((draft, n) => ({ text: canonical({ ...draft, position: { commit, at: 0, n } }) }));
    return { commit, records, entries: [], row: { text: canonical({ commit, entries: [], records: records.map(r => hash(r.text)) }) } };
  };
  const release = 'ab'.repeat(32);
  const sender = { party: 'narrator', campaign: 'p05' } as const;
  const preparer = { party: 'preparer', campaign: 'p05' } as const;
  const status = { kind: 'status', sender, token: 'matrix-deadline-status-1', generation: 1 } as const;
  const publish = (ports: Ports, run: Run) => {
    ports.supervisor.start(run);
    ports.transport.send(preparer, canonical({ run }));
  };
  async function reference(ports: Ports) {
    let active: Run | undefined, used = false, life = 0, failed = false;
    let deadline: number | undefined, resend: number | undefined, raised: unknown;
    let error: unknown;
    const append = async (drafts: readonly Record<string, unknown>[]) => {
      const committed = (await ports.store.head()).commit + 1;
      await ports.store.commit(recordCommit(committed, drafts));
      return committed;
    };
    const knownFailure = (cause: unknown) => {
      if (!(cause instanceof WriteFailed)) { error = cause; return; }
      failed = true;
    };
    const sendNotice = async () => {
      if (raised === undefined || failed) return;
      ports.transport.send(steward, canonical(raised));
      resend = ports.clock.now() + 60_000;
      await ports.clock.arm(resend);
    };
    const expire = async () => {
      if (failed) return;
      if (active !== undefined && deadline !== undefined && ports.clock.now() >= deadline) {
        const commit = (await ports.store.head()).commit + 1;
        const notice = { campaign: 'p05', generation: 1, kind: 'preparer-exhausted',
          cause: { commit, at: 0, n: 1 }, concerns: { key: finding, n: 3 } };
        await ports.store.commit(recordCommit(commit, [
          { kind: 'run ended', run: active, outcome: 'failed', failure: 'timed out' },
          { kind: 'notice raised', notice },
        ]));
        active = undefined;
        raised = notice;
        await sendNotice();
      } else if (raised !== undefined && resend !== undefined && ports.clock.now() >= resend) {
        await sendNotice();
      } else if (active !== undefined && deadline !== undefined) {
        await ports.clock.arm(deadline);
      } else if (resend !== undefined) {
        await ports.clock.arm(resend);
      }
    };
    const start = async (after: number) => {
      const run = { key: finding, n: 3, generation: 1, life };
      deadline = ports.clock.now() + 300_000;
      await ports.clock.arm(deadline);
      // Opening's durability fixes the next position and makes the run
      // eligible (§8). Do not insert a new asynchronous head read here.
      await ports.store.commit(recordCommit(after + 1, [{ kind: 'run started', run, occasion_kind: 'a finding', as_of: 0, deadline: new Date(deadline).toISOString(), grant },
        ...(used ? [] : [{ kind: 'release used', occasion: finding, grant, run }])]));
      active = run;
      used = true;
      publish(ports, run);
    };
    async function open() {
      let committed: number;
      for (;;) {
        const prior = rows(await read(ports.store));
        life = prior.filter(r => r.kind === 'opening').length + 1;
        used = prior.some(r => r.kind === 'release used');
        const last = prior.filter(r => r.kind === 'run started' || r.kind === 'run ended').at(-1);
        const interrupted = last?.kind === 'run started' ? last.run : undefined;
        const third = prior.filter(r => r.kind === 'notice raised').find(r =>
          (r.notice as { concerns?: { n?: number } }).concerns?.n === 3);
        try {
          committed = await append([{ kind: 'opening', generation: 1, life, release },
            ...(interrupted === undefined ? [] : [{ kind: 'run ended', run: interrupted, outcome: 'interrupted' }])]);
          active = undefined; deadline = undefined; resend = undefined;
          raised = third?.notice; failed = false;
          break;
        } catch (cause) {
          if (!(cause instanceof WriteFailed)) throw cause;
        }
      }
      ports.clock.onWake(() => { void expire().catch(knownFailure); });
      // A notice found unacknowledged is sent at once, never waiting for the opening to end (Part 8 §9); the owed run is phase 3's.
      if (raised !== undefined) void sendNotice().catch(knownFailure);
      ports.opening('rebuilt'); ports.opening('phase 2 ended');
      if (raised === undefined) void start(committed).catch(knownFailure);
      ports.opening('open');
    }
    await open();
    ports.transport.serve({ connected() {}, async arrive(a) {
      if (error !== undefined) throw error;
      if (failed) await open();
      deepStrictEqual(a, status);
      return { kind: 'token', state: 'unknown' };
    } });
  }
  async function actual(ports: Ports) {
    let life: Life<Item> | undefined;
    let desk: RequestDesk;
    async function open() {
      for (;;) {
        desk = new RequestDesk({ writer: { request: (decide, occasion) => life!.request(decide, occasion) },
          generation: () => 1, operations: new Map() });
        try {
          life = await openEngine(options(ports.store, ports.clock, ports.clock, {
            secrets: playSecrets(genesis), campaign: 'p05', source: () => 0,
            written: () => written, requests: desk, onRunStarted: run => publish(ports, run),
            sendNotice: ({ notice }) => ports.transport.send(steward, canonical(notice)),
            onPhase: phase => ports.opening(phase === 2 ? 'rebuilt' : 'phase 2 ended'),
          }));
          ports.held(heldBy(() => life!));
          ports.opening('open');
          return;
        } catch (cause) {
          if (!(cause instanceof EngineFault && cause.cause instanceof WriteFailed)) throw cause;
        }
      }
    }
    await open();
    ports.transport.serve({ connected() {}, async arrive(a) {
      if (life!.loop.stopped) await open();
      ok(a.kind === 'status');
      return desk.status(a);
    } });
  }
  async function execute(faults: readonly Fault[], model: boolean) {
    const store = new MemoryStore(genesis);
    for (const cm of initial) await store.commit(cm);
    const schedule: Schedule = {
      start: Date.parse(written) + 1_000_000,
      // Identical external inputs in the clean and first/second runs. A
      // new probe in a double run could overtake its trace-selected fault
      // when the first fault's downtime has extended the original run.
      until: 361_000,
      seed: '1', latency: Array.from({ length: 100 }, () => 1), ties: ['store', 'time', 'input'],
      inputs: [
        { at: 360_900, kind: 'arrival', arrival: status },
      ], faults,
    };
    const harness = new Harness({ store, schedule, engine: model ? reference : actual, openings: { release: () => release, ...(model ? { reference: true } : {}) } });
    await harness.run();
    reached(harness.events, harness.recorded, faults);
    return { events: harness.events, recorded: harness.recorded, store: await read(store), alive: harness.alive };
  }
  async function judged(faults: readonly Fault[]) {
    const want = await execute(faults, true).catch(cause => { throw new Error('reference: ' + canonical(faults), { cause }); });
    const got = await execute(faults, false).catch(cause => { throw new Error('engine: ' + canonical(faults), { cause }); });
    deepStrictEqual(got, want, canonical(faults));
    ok(got.alive);
    deepStrictEqual(got.store.slice(0, initial.length), initial);
    const appended = got.store.slice(initial.length);
    const starts = rows(appended).filter(r => r.kind === 'run started');
    const uses = rows(appended).filter(r => r.kind === 'release used');
    ok(uses.length <= 1);
    if (starts.length) {
      strictEqual(uses.length, 1);
      deepStrictEqual([uses[0]!.grant, uses[0]!.run], [grant, starts[0]!.run]);
      for (const start of starts) {
        deepStrictEqual(start.grant, grant);
        strictEqual((start.run as Run).n, 3);
        strictEqual(start.as_of, 0);
      }
    }
    const failures = rows(appended).filter(r => r.kind === 'run ended' && r.outcome === 'failed');
    const notices = rows(appended).filter(r => r.kind === 'notice raised');
    ok(failures.length <= 1);
    strictEqual(notices.length, failures.length);
    for (const failure of failures) {
      strictEqual(failure.failure, 'timed out');
      const start = starts.find(s => canonical(s.run) === canonical(failure.run))!;
      ok(start);
      const committed = got.events.find(e => e.kind === 'commit' && rows([e.commit]).some(r =>
        r.kind === 'run ended' && r.outcome === 'failed'));
      ok(committed && committed.at >= Date.parse(String(start.deadline)));
      deepStrictEqual(rows([appended.find(c => rows([c]).some(r => r.kind === 'run ended' && r.outcome === 'failed'))!]).map(r => r.kind),
        ['run ended', 'notice raised']);
    }
    for (const e of got.events) if ((e.kind === 'delivery' || e.kind === 'lost') && e.message === 'notice') {
      strictEqual(notices.length, 1);
      strictEqual(e.body, canonical(notices[0]!.notice));
    }
    if (!faults.length) {
      strictEqual(failures.length, 1);
      const sends = got.events.filter(e => e.kind === 'delivery' && e.message === 'notice');
      strictEqual(sends.length, 2, 'raise and minute resend');
      strictEqual(sends[1]!.at - sends[0]!.at, 60_000);
    }
    return got;
  }
  const clean = await judged([]);
  const cuts = boundaries(clean.events);
  ok(cuts.some(e => e.boundary.class === 'time'));
  ok(cuts.some(e => e.boundary.class === 'send' && e.boundary.message === 'notice'));
  const report = coverageTable('B20', 'authorised finding deadline and notice', line => t.diagnostic(line));
  const shard = sweepShard();
  let singles = 0, doubles = 0;
  for (const first of shard.of(cuts.flatMap(e => faultsAt(e.boundary, true)))) {
    const once = await judged([first]); singles++; report.count(once.recorded);
    const ran = [once.recorded];
    for (const second of continuation(once.events, first, true)) {
      const twice = await judged([first, second]); doubles++; report.count(twice.recorded);
      ran.push(twice.recorded);
    }
    t.diagnostic(shard.ran(first, ran));
  }
  ok(singles > 0 && doubles > 0);
  report.finish();
  t.diagnostic('B20 | authorised finding deadline and notice | ' + singles + ' single, ' + doubles + ' second faults');
});
