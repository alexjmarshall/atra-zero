import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { TestContext } from 'node:test';
import { canonical } from '../oracles/written-ack-vectors.ts';
import { boundaries, continuation, coverageTable, faultsAt, reached } from '../oracles/m1-crash-matrix.ts';
import { LedgerFailure } from '../oracles/ledger-invariants.ts';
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
import { Harness, type Fault, type Ports, type Schedule, type Party } from '../support/harness.ts';
import { glanceToken } from '../oracles/opening-recovery-vectors.ts';
import { submissionToken } from '../support/harness-parties.ts';
import { RELEASE, GENESIS, PASS, options, seed, NARRATOR, GLANCE_OPERATION, GLANCE_OCCASION, PREPARER, glanceOperation, parse } from '../support/opening-recovery-fixture.ts';
import { heldBy } from './held-state.ts';

/** M1.25o B20: M1.18i's already-owed pass, with the actual supervisor
 * delivery path. A disconnect proves nothing; only the exact live run's
 * exit counts. A second engine kill must not turn interruption into failure.
 * The input script supplies at most one confirmed death, so this is not
 * the pass's second-failure/empty-batch case. */
/** The test body; each sweep file registers it under a literal title, so the
 * coverage manifest can name it (M1.30c). */
export function passMatrix(mode: 'supervisor' | 'submission' | 'party') { return async (t: TestContext) => {
  const seeded = await seed('pass');
  const initial = await seeded.commits(1, (await seeded.head()).commit);
  const at = Date.parse('2026-12-08T07:00:00Z');
  const reported: Run = { generation: 1, key: PASS, life: 2, n: 1 };
  const hash = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
  const recordCommit = (commit: number, drafts: readonly Record<string, unknown>[]): StoredCommit => {
    const records = drafts.map((draft, n) => ({ text: canonical({ ...draft, position: { commit, at: 1, n } }) }));
    return { commit, records, entries: [], row: { text: canonical({ commit, entries: [], records: records.map(r => hash(r.text)) }) } };
  };
  const status = { kind: 'status', sender: NARRATOR, token: 'matrix-pass-status-1', generation: 1 } as const;
  const refused = { refused: [{ code: 'made-up', path: '/items/0', stands_if: 'a scripted refusal' }] };
  const refusal: Answer = { kind: 'reply', body: canonical(refused) };
  const sub = (ordinal: number, run: Run = reported) => {
    const payload = { from: { run, ordinal }, items: [{ opaque: true }] };
    return { kind: 'request', sender: PREPARER, generation: 1, token: submissionToken(run, ordinal), operation: 'submission', payload: canonical(payload) } as const;
  };
  // Five distinct refusals, with the fourth and fifth resent. The fifth,
  // and only the fifth, fails the live attempt atomically with its receipt.
  const submissions = [1, 2, 3, 4, 4, 5, 5].map((ordinal, i) => ({ at: 20 + i * 20, kind: 'arrival' as const, arrival: sub(ordinal) }));
  async function execute(faults: readonly Fault[], model: boolean, brokenFifth = false) {
    const store = new MemoryStore(GENESIS);
    for (const c of initial) await store.commit(c);
    const schedule: Schedule = {
      start: at, until: faults.length === 2 ? 2500 : 2000, seed: '1', latency: Array.from({length: 100}, () => 1), ties: ['store', 'time', 'input'],
      inputs: [
        ...(mode === 'supervisor' ? [
          { at: 100, kind: 'report' as const, report: { kind: 'lost' as const, run: reported } },
          { at: 200, kind: 'report' as const, report: { kind: 'exited' as const, run: reported } },
        ] : mode === 'submission' ? submissions : []),
        ...[500, 1000, 1500].map(at => ({ at, kind: 'arrival' as const, arrival: status })),
        // Once both scheduled faults have happened, make a fault-free
        // recovery probe, even if the final fault stopped the writer on
        // the last input. No probe boundaries enter clean/single sweeps.
        ...(faults.length === 2 ? [{ at: 2200, kind: 'arrival' as const, arrival: status }] : []),
      ], faults,
    };
    const engine = async (ports: Ports) => {
      const publish = (run: Run) => {
        ports.supervisor.start(run);
        ports.transport.send(PREPARER, canonical({ run }));
      };
      if (model) {
        let active: Run | undefined;
        let life = 0, failures = 0;
        let failed = false;
        let pending: Promise<void> | undefined, starting: Promise<void> | undefined, fault: unknown;
        const append = async (drafts: readonly Record<string, unknown>[]) => {
          const head = await ports.store.head();
          const committed = head.commit + 1;
          await ports.store.commit(recordCommit(committed, drafts));
          return committed;
        };
        const start = async (after?: number) => {
          const run = { generation: 1, key: PASS, life, n: failures + 1 };
          const deadline = new Date(ports.clock.now() + 5 * 60_000).toISOString();
          const drafts = [{ kind: 'run started', run, occasion_kind: 'the pass', as_of: 1, deadline }];
          // The failure's durable commit fixes the next position. An owed
          // start is eligible at that durability boundary (§8), not after
          // a redundant asynchronous head read and the submission reply.
          if (after === undefined) await append(drafts);
          else await ports.store.commit(recordCommit(after + 1, drafts));
          active = run;
          publish(run);
        };
        async function open() {
          for (;;) {
            const head = await ports.store.head();
            const rows = (await ports.store.commits(1, head.commit)).flatMap(c => parse(c));
            life = rows.filter(r => r.kind === 'opening').length + 1;
            failures = rows.filter(r => r.kind === 'run ended' && r.outcome === 'failed').length;
            const last = rows.filter(r => r.kind === 'run started' || r.kind === 'run ended').at(-1);
            const before = last?.kind === 'run started' ? last.run as Run : undefined;
            try {
              await append([{ kind: 'opening', generation: 1, life, release: RELEASE },
                ...(before === undefined ? [] : [{ kind: 'run ended', run: before, outcome: 'interrupted' }])]);
              active = undefined; failed = false;
              break;
            } catch (error) {
              if (!(error instanceof WriteFailed)) throw error;
            }
          }
          ports.opening('rebuilt'); ports.opening('phase 2 ended');
          // Phase 3 starts the owed run without holding an unknown status
          // question behind its commit. A supervisor report, unlike status,
          // is ordered with the writer's work.
          starting = start().catch(error => {
            if (!(error instanceof WriteFailed)) { fault = error; return; }
            failed = true;
          });
          ports.opening('open');
        }
        const report = async (r: import('../../src/core/ports/supervisor.ts').SupervisorReport) => {
          if (starting !== undefined) await starting;
          if (failed || r.kind !== 'exited' || active === undefined || canonical(r.run) !== canonical(active)) return;
          try {
            await append([{ kind: 'run ended', run: active, outcome: 'failed', failure: 'preparer died' }]);
            active = undefined; failures++;
            await start();
          } catch (error) {
            if (!(error instanceof WriteFailed)) throw error;
            failed = true;
          }
        };
        await open();
        ports.supervisor.onReport(r => { pending = report(r).catch(error => { fault = error; }); });
        ports.transport.serve({ connected() {}, async arrive(a) {
          if (pending !== undefined) await pending;
          if (fault !== undefined) throw fault;
          if (failed) await open();
          if (a.kind === 'status') {
            deepStrictEqual(a, status);
            return { kind: 'token', state: 'unknown' };
          }
          ok(a.kind === 'request' && mode !== 'supervisor');
          const payload = JSON.parse(a.payload) as { from: { run: Run; ordinal: number }; items: { opaque: boolean }[] };
          deepStrictEqual(a, sub(payload.from.ordinal, mode === 'party' ? payload.from.run : reported));
          const head = await ports.store.head();
          const rows = (await ports.store.commits(1, head.commit)).flatMap(parse);
          // A durable receipt wins before the live-attempt check (section 5).
          if (rows.some(r => r.kind === 'receipt' && r.token === a.token)) return refusal;
          if (active === undefined || canonical(active) !== canonical(payload.from.run)) return { kind: 'status', status: 'attempt-closed' };
          const distinct = new Set(rows.filter(r => r.kind === 'admission' && r.operation === 'submission')
            .map(r => r.request as { from: { run: Run; ordinal: number } })
            .filter(r => canonical(r.from.run) === canonical(active)).map(r => r.from.ordinal));
          distinct.add(payload.from.ordinal);
          const fifth = distinct.size === 5;
          try {
            const committed = await append([
              { kind: 'admission', token: a.token, sender: PREPARER, generation: 1, operation: 'submission', digest: hash(canonical({ operation: 'submission', payload })), request: payload },
              ...(fifth ? [{ kind: 'run ended', run: active, outcome: 'failed', failure: 'submissions refused' }] : []),
              { kind: 'receipt', token: a.token, generation: 1, as_of: 1, answer: 'refused', reply: refused },
            ]);
            if (fifth) {
              active = undefined; failures++;
              starting = start(committed).catch(cause => {
                if (!(cause instanceof WriteFailed)) { fault = cause; return; }
                failed = true;
              });
            }
            return refusal;
          } catch (cause) {
            if (!(cause instanceof WriteFailed)) throw cause;
            failed = true;
            return { kind: 'status', status: 'engine-fault' };
          }
        } });
        return;
      }
      let life: Life<Item> | undefined;
      let desk: RequestDesk;
      const submission: OperationHandler = {
        parties: ['preparer'],
        gate: request => {
          const { from } = request.payload as unknown as { from: { run: Run; ordinal: number } };
          return life!.occasions.admit(from.run, from.ordinal).as === 'attempt-closed' ? 'attempt-closed' : undefined;
        },
        serve: async context => {
          const { from } = context.request.payload as unknown as { from: { run: Run; ordinal: number } };
          const l = life!;
          let failure: ReturnType<typeof l.occasions.onRefused>;
          await context.write(() => {
            failure = l.occasions.onRefused(from.run, from.ordinal);
            return { records: brokenFifth ? [] : failure?.records ?? [], settle: { answer: 'refused', reply: refused }, written: '2026-12-08T07:00:00Z' };
          });
          // This made-up submission operation is the preparer binding,
          // not M3's actual adjudicator. The writer takes the owed start
          // as it does after a supervisor failure.
          if (failure !== undefined && !brokenFifth) l.loop.add({ kind: 'owed', at: ports.clock.now(), entry: 1, occasion: PASS, start: true });
        },
        render: r => canonicalJson(r.reply as Json),
      };
      async function open() {
        for (;;) {
          desk = new RequestDesk({ writer: { request: (decide, occasion) => life!.request(decide, occasion) }, generation: () => 1, operations: new Map([['submission', submission]]) });
          try {
            life = await openEngine(options(ports.store, ports.clock, ports.clock, {
              requests: desk, onRunStarted: publish,
              onPhase: phase => ports.opening(phase === 2 ? 'rebuilt' : 'phase 2 ended'),
            }));
            ports.held(heldBy(() => life!));
            ports.opening('open');
            return;
          } catch (error) {
            if (!(error instanceof EngineFault && error.cause instanceof WriteFailed)) throw error;
          }
        }
      }
      await open();
      ports.supervisor.onReport(r => { if (!life!.loop.stopped) life!.report(r); });
      ports.transport.serve({ connected() {}, async arrive(a) {
        if (life!.loop.stopped) await open();
        if (a.kind === 'status') return desk.status(a);
        ok(a.kind === 'request');
        return desk.request(a);
      } });
    };
    // A preparer script really receives the first number's request and
    // sends one refusal-producing submission. Repeated lives use their own
    // run identity. Number 2 receives no submission in this short scenario:
    // its outcome is not part of the party boundary exercise.
    const parties: Record<string, Party> = mode === 'party' ? {
      preparer: { party: 'preparer', sender: PREPARER, start: desk => ({
        async receive(message, body) {
          strictEqual(message, 'preparer request');
          const run = (JSON.parse(body) as { run: Run }).run;
          // Like the existing conformance preparer, a worker ignores a
          // request for another life, even if the old process is still present.
          if (canonical(run) !== canonical(desk.run) || run.n !== 1) return;
          await desk.reached('request received');
          await desk.send(sub(1, run), 'submission sent');
        },
      }) },
    } : {};
    const harness = new Harness({ store, schedule, engine, parties, openings: { release: () => RELEASE, ...(model ? { reference: true } : {}) } });
    await harness.run();
    reached(harness.events, harness.recorded, faults);
    return { events: harness.events, recorded: harness.recorded, store: await store.commits(1, (await store.head()).commit), alive: harness.alive };
  }
  async function judged(faults: readonly Fault[]) {
    const want = await execute(faults, true).catch(cause => { throw new Error('reference: ' + canonical(faults), { cause }); });
    const got = await execute(faults, false).catch(cause => { throw new Error('engine: ' + canonical(faults), { cause }); });
    deepStrictEqual(got, want, canonical(faults));
    ok(got.alive);
    deepStrictEqual(got.store.slice(0, initial.length), initial);
    const rows = got.store.flatMap(c => parse(c));
    const counted = rows.filter(r => r.kind === 'run ended' && r.outcome === 'failed');
    ok(counted.length <= 1);
    for (const r of counted) {
      if (mode === 'party') {
        const run = r.run as Run;
        deepStrictEqual([run.key, run.generation, run.n, r.failure], [PASS, 1, 1, 'preparer died']);
        ok(rows.some(s => s.kind === 'run started' && canonical(s.run) === canonical(run)));
      } else deepStrictEqual([r.run, r.failure], [reported, mode === 'supervisor' ? 'preparer died' : 'submissions refused']);
      if (mode === 'submission') {
        const failureCommit = got.store.find(c => parse(c).some(x => x.kind === 'run ended' && x.failure === 'submissions refused'));
        ok(failureCommit && parse(failureCommit).some(x => x.kind === 'receipt' && x.token === sub(5).token && x.answer === 'refused'));
        for (const ordinal of [1, 2, 3, 4, 5]) strictEqual(rows.filter(x => x.kind === 'receipt' && x.token === sub(ordinal).token).length, 1);
      }
    }
    const last = rows.filter(r => r.kind === 'run started' || r.kind === 'run ended').at(-1);
    strictEqual(last?.kind, 'run started', canonical({ faults, last, events: got.events.slice(-20) }));
    return got;
  }
  const clean = await judged([]);
  const cuts = boundaries(clean.events);
  if (mode === 'supervisor') deepStrictEqual(cuts.filter(e => e.boundary.class === 'supervisor').map(e => e.boundary.moment), ['disconnected', 'exited']);
  else if (mode === 'submission') {
    const rows = clean.store.slice(initial.length).flatMap(parse);
    strictEqual(rows.filter(r => r.kind === 'receipt' && r.answer === 'refused').length, 5);
    strictEqual(rows.filter(r => r.kind === 'run ended' && r.failure === 'submissions refused').length, 1);
    ok(cuts.some(e => e.boundary.class === 'arrive' && e.boundary.message === 'submission'));
    // X17: the same driver durably writes the fifth refusal without the
    // co-committed failure; the shared ledger hook, not R, must reject it.
    await t.test('M1.26o X17: P8-I5 rejects a fifth refusal without failure', async () => {
      await rejects(execute([], false, true), (err: unknown) =>
        err instanceof LedgerFailure && err.rule === 'fifth-refusal');
    });
  } else {
    deepStrictEqual(cuts.filter(e => e.boundary.class === 'party' && e.boundary.party === 'preparer').map(e => e.boundary.moment),
      ['request received', 'submission sent', 'answer received']);
    const rows = clean.store.slice(initial.length).flatMap(parse);
    strictEqual(rows.filter(r => r.kind === 'receipt' && r.answer === 'refused').length, 1);
    strictEqual(rows.filter(r => r.kind === 'run ended' && r.outcome === 'failed').length, 0);
  }
  const report = coverageTable("B20", "pass " + mode, line => t.diagnostic(line));
  let singles = 0, doubles = 0;
  for (const first of cuts.flatMap(e => faultsAt(e.boundary, false))) {
    const once = await judged([first]); singles++; report.count(once.recorded);
    for (const second of continuation(once.events, first, false)) {
      const twice = await judged([first, second]); doubles++; report.count(twice.recorded);
    }
  }
  ok(singles > 0 && doubles > 0);
  report.finish();
  t.diagnostic('B20 | pass ' + mode + ' | ' + singles + ' single, ' + doubles + ' second faults');
};
}
