import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { canonical } from '../oracles/written-ack-vectors.ts';
import { boundaries, continuation, coverageTable, faultsAt, reached } from '../oracles/m1-crash-matrix.ts';
import { EngineFault } from '../../src/core/writer.ts';
import { Waits, type DurableCommit } from '../../src/core/waits.ts';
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
import { RELEASE, GENESIS, PASS, options, seed, NARRATOR, GLANCE_OPERATION, GLANCE_OCCASION, PREPARER, glanceOperation, parse } from '../support/opening-recovery-fixture.ts';
import { heldBy } from '../support/held-state.ts';

/** M1.25o: reuse the admitted glance from M1.18j, opening 30 seconds
 * before its 90-second deadline instead of already overdue. A restart
 * can therefore cross the deadline, or step back behind it. The independent
 * R slice has only opening, timer, and replay transitions; it neither
 * invokes the engine's writer nor uses its timing/receipt decision. */
test('M1.25o B20: admitted glance, operational time and recovery faults', async t => {
  const seeded = await seed('glance-timer');
  const initial = await seeded.commits(1, (await seeded.head()).commit);
  const deadline = Date.parse('2026-12-08T06:01:30Z');
  const wait = initial.flatMap(c => parse(c)).find(r => r.kind === 'wait opened');
  ok(wait);
  strictEqual(Date.parse(String(wait.deadline)), deadline, 'the independent 90 second deadline');
  const digest = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
  const recordCommit = (commit: number, drafts: readonly Record<string, unknown>[]): StoredCommit => {
    const records = drafts.map((draft, n) => ({ text: canonical({ ...draft, position: { commit, at: 1, n } }) }));
    return { commit, records, entries: [], row: { text: canonical({ commit, entries: [], records: records.map(r => digest(r.text)) }) } };
  };
  const reply: Answer = { kind: 'reply', body: canonical({ answer: 'waiting', batches: [1], refers: [1] }) };
  const resend = { kind: 'request', sender: NARRATOR, generation: 1, token: glanceToken, operation: GLANCE_OPERATION, payload: '{}' } as const;
  async function execute(faults: readonly Fault[], model: boolean) {
    const store = new MemoryStore(GENESIS);
    for (const c of initial) await store.commit(c);
    const schedule: Schedule = {
      start: deadline - 30_000, until: 950_000, seed: '1', latency: Array.from({length: 100}, () => 1),
      ties: ['store', 'time', 'input'],
      inputs: [300_000, 600_000, 900_000].map(at => ({ at, kind: 'arrival' as const, arrival: resend })),
      faults,
    };
    const engine = async (ports: Ports) => {
      if (model) {
        let failed = false;
        let settled = false;
        let pending: Promise<void> | undefined;
        let fault: unknown;
        const settle = async (opened?: number) => {
          if (settled) return;
          if (ports.clock.now() < deadline) { await ports.clock.arm(deadline); return; }
          try {
            // The opening's commit fixes the next position: a timer already due is handed in as phase 3 begins.
            await ports.store.commit(recordCommit((opened ?? (await ports.store.head()).commit) + 1, [
              { kind: 'wait settled', token: glanceToken, settled: 'waiting' },
              { kind: 'receipt', token: glanceToken, generation: 1, as_of: 1, answer: 'waiting', batches: [1], refers: [1] },
            ]));
            settled = true;
            await ports.clock.disarm();
          } catch (error) {
            if (!(error instanceof WriteFailed)) throw error;
            failed = true;
          }
        };
        async function open() {
          for (;;) {
            const head = await ports.store.head();
            const rows = (await ports.store.commits(1, head.commit)).flatMap(c => parse(c));
            const life = rows.filter(r => r.kind === 'opening').length + 1;
            settled = rows.some(r => r.kind === 'receipt' && r.token === glanceToken);
            try {
              await ports.store.commit(recordCommit(head.commit + 1, [{ kind: 'opening', generation: 1, life, release: RELEASE }]));
              failed = false;
            } catch (error) {
              if (!(error instanceof WriteFailed)) throw error;
              continue;
            }
            // This standalone glance is not a next dependency: section 9
            // step 7 puts its timer in phase 3. A known failed timer write
            // stops the life; the next transport input reopens it, not an
            // eager retry inside phase 2.
            ports.opening('rebuilt'); ports.opening('phase 2 ended');
            ports.clock.onWake(() => { pending = settle().catch(error => { fault = error; }); });
            if (!settled) pending = settle(head.commit + 1).catch(error => { fault = error; });
            ports.opening('open');
            return;
          }
        }
        await open();
        ports.transport.serve({ connected() {}, async arrive(a) {
          if (fault !== undefined) throw fault;
          if (pending !== undefined) await pending;
          if (failed) {
            await open();
            if (pending !== undefined) await pending;
          }
          deepStrictEqual(a, resend);
          // A seeded wait has no worker to return engine-fault: a failed
          // timer leaves this desk's replay pending. The later resend
          // reaches the next life, whose receipt answers it.
          return settled ? reply : new Promise<Answer>(() => {});
        } });
        return;
      }
      let life: Life<Item> | undefined;
      let desk: RequestDesk;
      async function open() {
        for (;;) {
          desk = new RequestDesk({ writer: { request: (decide, occasion) => life!.request(decide, occasion) },
            generation: () => 1, operations: new Map([[GLANCE_OPERATION, glanceOperation]]) });
          try {
            life = await openEngine(options(ports.store, ports.clock, ports.clock, { requests: desk,
              onPhase: phase => ports.opening(phase === 2 ? 'rebuilt' : 'phase 2 ended') }));
            ports.held(heldBy(() => life!));
            ports.opening('open');
            return;
          } catch (error) {
            if (!(error instanceof EngineFault && error.cause instanceof WriteFailed)) throw error;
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
    const harness = new Harness({ store, schedule, engine, openings: { release: () => RELEASE, ...(model ? { reference: true } : {}) } });
    await harness.run();
    reached(harness.events, harness.recorded, faults);
    return { events: harness.events, recorded: harness.recorded, store: await store.commits(1, (await store.head()).commit), alive: harness.alive };
  }
  async function judged(faults: readonly Fault[]) {
    const want = await execute(faults, true).catch(cause => { throw new Error('reference: ' + canonical(faults), { cause }); });
    const got = await execute(faults, false).catch(cause => { throw new Error('engine: ' + canonical(faults), { cause }); });
    deepStrictEqual(got, want, 'R: admitted glance ' + canonical(faults));
    ok(got.alive);
    deepStrictEqual(got.store.slice(0, initial.length), initial);
    const settled = got.store.flatMap(c => parse(c)).filter(r => r.kind === 'wait settled');
    strictEqual(settled.length, 1);
    strictEqual(settled[0]!.settled, 'waiting');
    const committed = got.events.find(e => e.kind === 'commit' && parse(e.commit).some(r => r.kind === 'wait settled'));
    ok(committed !== undefined && committed.at >= deadline, 'the timer cannot settle before its deadline');
    ok(got.events.some(e => e.kind === 'delivery' && e.token === glanceToken), 'the admitted request is answered');
    return got;
  }
  const clean = await judged([]);
  const cuts = boundaries(clean.events);
  ok(cuts.some(e => e.boundary.class === 'time'), 'the clean run reaches a real deadline');
  // M1.26o X9: only the engine's reconstructed in-memory wait is
  // broken. The real stored deadline, R, and the hook remain untouched.
  // The fixture deliberately has written later than the hand-in.
  await t.test('M1.26o X9: R rejects a wait reconstructed from written', async t => {
    const step = initial.flatMap(c => c.entries).find(e => e.seq === Number(wait.step));
    ok(step);
    const wrong = Date.parse(String(JSON.parse(step.text).written)) + 90_000;
    ok(wrong > deadline + 950_000, 'written and the recorded deadline differ observably');
    const cut = cuts.find(e => e.boundary.class === 'store' && e.boundary.moment === 'reported');
    ok(cut);
    const fault: Fault = { boundary: cut.boundary, verdict: { killed: true, present: false, down: 30_000, step: 0 } };
    await judged([fault]);
    const from = Waits.from;
    const broken = t.mock.method(Waits, 'from', (commits: Iterable<DurableCommit>) =>
      from(Array.from(commits, c => ({ ...c, records: c.records.map(r => {
        const row = JSON.parse(r.text);
        return row.kind === 'wait opened' ? { ...r, text: canonical({ ...row, deadline: new Date(wrong).toISOString() }) } : r;
      }) }))));
    try {
      await rejects(judged([fault]), { code: 'ERR_ASSERTION', message: /R: admitted glance/ });
    } finally { broken.mock.restore(); }
  });
  const report = coverageTable("B20", "admitted glance timer", line => t.diagnostic(line));
  let singles = 0, doubles = 0;
  for (const first of cuts.flatMap(e => faultsAt(e.boundary, true))) {
    const once = await judged([first]); singles++; report.count(once.recorded);
    for (const second of continuation(once.events, first, true)) {
      const twice = await judged([first, second]); doubles++; report.count(twice.recorded);
    }
  }
  ok(singles > 0 && doubles > 0);
  report.finish();
  t.diagnostic('B20 | admitted glance clock matrix | ' + singles + ' single, ' + doubles + ' second faults');
});
