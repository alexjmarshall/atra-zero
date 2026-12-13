import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { canonical } from '../oracles/written-ack-vectors.ts';
import { boundaries, continuation, coverageTable, faultsAt, reached } from '../oracles/m1-crash-matrix.ts';
import { EngineFault } from '../../src/core/writer.ts';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import { openEngine, type Life } from '../../src/core/engine-opening.ts';
import type { Item } from '../../src/core/order.ts';
import { WriteFailed, type StoredCommit } from '../../src/core/ports/store.ts';
import type { Answer } from '../../src/core/ports/transport.ts';
import { RequestDesk, type OperationHandler } from '../../src/core/requests.ts';
import type { Run } from '../../src/core/ports/supervisor.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { Harness, type Fault, type Ports, type Schedule } from '../support/harness.ts';
import { glanceToken } from '../oracles/opening-recovery-vectors.ts';
import { submissionToken } from '../support/harness-parties.ts';
import { sweepShard } from '../support/sweep-shard.ts';
import { RELEASE, GENESIS, PASS, options, seed, NARRATOR, GLANCE_OPERATION, GLANCE_OCCASION, PREPARER, glanceOperation, parse } from '../support/opening-recovery-fixture.ts';
import { heldBy } from '../support/held-state.ts';

/** M1.25o B20: the fresh ask mechanism in M1.15o/M1.15's waits
 * binding. Its earlier waiting step is already durable; a new token opens
 * its own ledger-only wait. The request remains open until that wait's
 * timer supplies its receipt. Neither the seed nor the timer alone earns
 * credit for the wait-opened commit. */
test('M1.25o B20: fresh ask opens its own wait, every cut and recovery', async t => {
  const seedStore = await seed('glance-timer');
  const start = Date.parse('2026-12-08T06:02:00Z');
  const clock = new FakeClock(start);
  const seeded = await openEngine(options(seedStore, clock, { arm: at => clock.arm(at), disarm: () => clock.disarm(), onWake() {} }));
  await seeded.loop.whenIdle();
  seeded.loop.halt(new Error('the earlier glance has settled waiting'));
  const initial = await seedStore.commits(1, (await seedStore.head()).commit);
  ok(initial.flatMap(parse).some(r => r.kind === 'receipt' && r.token === glanceToken && r.answer === 'waiting'));
  const token = 'matrix-fresh-ask-0001';
  const request = { kind: 'request', sender: NARRATOR, generation: 1, token, operation: GLANCE_OPERATION, payload: '{}' } as const;
  const answer: Answer = { kind: 'reply', body: canonical({ answer: 'waiting', batches: [], refers: [1] }) };
  const digest = (s: string) => createHash('sha256').update(s).digest('hex');
  const admission = { kind: 'admission', token, sender: NARRATOR, generation: 1, operation: GLANCE_OPERATION, digest: digest(canonical({ operation: GLANCE_OPERATION, payload: {} })), request: {} };
  const commit = (n: number, drafts: readonly Record<string, unknown>[]): StoredCommit => {
    const records = drafts.map((r, i) => ({ text: canonical({ ...r, position: { commit: n, at: 1, n: i } }) }));
    return { commit: n, entries: [], records, row: { text: canonical({ commit: n, entries: [], records: records.map(r => digest(r.text)) }) } };
  };
  async function execute(faults: readonly Fault[], reference: boolean) {
    const store = new MemoryStore(GENESIS);
    for (const c of initial) await store.commit(c);
    const schedule: Schedule = {
      start, until: 1_000_000, seed: '1', latency: Array.from({ length: 100 }, () => 1),
      ties: ['store', 'time', 'input'],
      inputs: [100, 300_000, 600_000, 900_000].map(at => ({ at, kind: 'arrival' as const, arrival: request })),
      faults,
    };
    const engine = async (ports: Ports) => {
      if (reference) {
        let failed = false, settled = false, due: number | undefined;
        let error: unknown;
        let waiters: ((a: Answer) => void)[] = [];
        let cursor = 0;
        const append = async (drafts: readonly Record<string, unknown>[]) => {
          // The opening reads the durable prefix; phase 3 hands in its
          // due timer before releasing held arrivals. Maintain the
          // reference's own commit cursor, with no extra asynchronous
          // store read inserted between hand-in and that release.
          await ports.store.commit(commit(cursor + 1, drafts));
          cursor++;
        };
        const timer = async () => {
          if (failed || settled || due === undefined) return;
          if (ports.clock.now() < due) { await ports.clock.arm(due); return; }
          try {
            await append([{ kind: 'wait settled', token, settled: 'waiting' },
              { kind: 'receipt', token, generation: 1, as_of: 1, answer: 'waiting', refers: [1] }]);
            settled = true;
            await ports.clock.disarm();
            for (const resolve of waiters.splice(0)) resolve(answer);
          } catch (cause) {
            if (!(cause instanceof WriteFailed)) throw cause;
            failed = true;
          }
        };
        const wake = () => { void timer().catch(cause => { error = cause; }); };
        async function open() {
          for (;;) {
            const head = await ports.store.head();
            const rows = (await ports.store.commits(1, head.commit)).flatMap(parse);
            const life = rows.filter(r => r.kind === 'opening').length + 1;
            cursor = head.commit;
            const wait = rows.find(r => r.kind === 'wait opened' && r.token === token);
            due = wait === undefined ? undefined : Date.parse(String(wait.deadline));
            settled = rows.some(r => r.kind === 'receipt' && r.token === token);
            try {
              await append([{ kind: 'opening', generation: 1, life, release: RELEASE }]);
              failed = false;
              waiters = [];
              break;
            } catch (cause) {
              if (!(cause instanceof WriteFailed)) throw cause;
            }
          }
          ports.opening('rebuilt'); ports.opening('phase 2 ended');
          ports.clock.onWake(wake);
          // A standalone ask's wait is phase 3, not phase 2.
          wake();
          ports.opening('open');
        }
        await open();
        ports.transport.serve({ connected() {}, async arrive(a) {
          if (error !== undefined) throw error;
          if (failed) await open();
          deepStrictEqual(a, request);
          if (settled) return answer;
          if (due === undefined) {
            const deadline = ports.clock.now() + 90_000;
            await ports.clock.arm(deadline);
            try {
              await append([admission, { kind: 'wait opened', token, occasion: GLANCE_OCCASION, step: 1, deadline: new Date(deadline).toISOString() }]);
              due = deadline;
            } catch (cause) {
              if (!(cause instanceof WriteFailed)) throw cause;
              failed = true;
              return { kind: 'status', status: 'engine-fault' };
            }
          }
          return settled ? answer : new Promise<Answer>(resolve => { waiters.push(resolve); });
        } });
        return;
      }
      let life: Life<Item> | undefined;
      let desk: RequestDesk;
      const fresh: OperationHandler = {
        render: glanceOperation.render,
        serve: async context => {
          strictEqual(context.request.token, token);
          await context.write({ wait: { occasion: GLANCE_OCCASION, step: 1 }, written: '2026-12-08T07:00:00Z' });
        },
      };
      async function open() {
        for (;;) {
          desk = new RequestDesk({ writer: { request: (decide, occasion) => life!.request(decide, occasion) },
            generation: () => 1, operations: new Map([[GLANCE_OPERATION, fresh]]) });
          try {
            life = await openEngine(options(ports.store, ports.clock, ports.clock, { requests: desk,
              onPhase: phase => ports.opening(phase === 2 ? 'rebuilt' : 'phase 2 ended') }));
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
        ok(a.kind === 'request');
        return desk.request(a);
      } });
    };
    const harness = new Harness({ store, schedule, engine, openings: { release: () => RELEASE, ...(reference ? { reference: true } : {}) } });
    await harness.run();
    reached(harness.events, harness.recorded, faults);
    return { events: harness.events, recorded: harness.recorded, store: await store.commits(1, (await store.head()).commit), alive: harness.alive };
  }
  async function judged(faults: readonly Fault[]) {
    const want = await execute(faults, true).catch(cause => { throw new Error('reference fresh ask: ' + canonical(faults), { cause }); });
    const got = await execute(faults, false).catch(cause => { throw new Error('engine fresh ask: ' + canonical(faults), { cause }); });
    deepStrictEqual(got, want, canonical(faults));
    ok(got.alive);
    deepStrictEqual(got.store.slice(0, initial.length), initial);
    const rows = got.store.flatMap(parse).filter(r => r.token === token);
    deepStrictEqual(rows.map(r => r.kind), ['admission', 'wait opened', 'wait settled', 'receipt'], canonical(faults));
    const opened = got.events.find(e => e.kind === 'commit' && parse(e.commit).some(r => r.kind === 'wait opened' && r.token === token));
    ok(opened?.kind === 'commit' && opened.commit.entries.length === 0);
    const openingCall = got.events.findLast(e => e.kind === 'boundary' && e.boundary.class === 'store' && e.boundary.moment === 'before call' && got.events.indexOf(e) < got.events.indexOf(opened));
    ok(openingCall !== undefined);
    strictEqual(Date.parse(String(rows[1]!.deadline)), openingCall.at + 90_000);
    const settled = got.events.find(e => e.kind === 'commit' && parse(e.commit).some(r => r.kind === 'wait settled' && r.token === token));
    ok(settled !== undefined && settled.at >= Date.parse(String(rows[1]!.deadline)));
    ok(got.events.some(e => e.kind === 'delivery' && e.token === token && deepReply(e.body)));
    return got;
  }
  function deepReply(body: Answer | string | object) {
    return typeof body === 'object' && 'kind' in body && body.kind === 'reply' && 'body' in body && body.body === canonical({ answer: 'waiting', batches: [], refers: [1] });
  }
  const clean = await judged([]);
  const cuts = boundaries(clean.events);
  ok(cuts.some(e => e.boundary.class === 'time'));
  const report = coverageTable('B20', 'fresh ask admission and wait', line => t.diagnostic(line));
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
  t.diagnostic('B20 | fresh ask | ' + singles + ' single, ' + doubles + ' second faults');
});
