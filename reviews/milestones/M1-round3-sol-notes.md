# M1 round 3 — Sol working notes (WIP, no verdict)

13 December 2026 UTC. M1.R3a. Agents: none; inline, manual Chat mode. Not an approval or final report.

## Pins and provenance
- Frozen m1-book head 9a2603ed8e6845b82911f8bfcfd7228908cb71a1; main 372f11fd3ee3a0cd25b748462fd3bbfa77ee37c0. Round 2 head 67aa66835dab071f7d356060919e3aba9c21060e. F2.1 merged [x], approved by claude-a. Exact integrated CI 49073301797 green (17 jobs).
- Read RUN, PLAN, milestone/chat-review/task/recovery procedures, S211 as retargeted, round-2 report and consolidation, F2.1 brief and round-0 review/response, M1 done-line and convergence rulings. Current atra-rpg main c89f75ed559c09b66e4e8a7531572d32874b09b0 and round-2 authority 4908aa0c8076a2d11f06a668f1ed4e1307092584 have identical zero/spec tree 6f1664617e7c150da0d0451f521be3210223e68d. Re-read P7 §7 I11 and I12.
- Read gate.mjs and agent.mjs. Prior independent exact gate found Claude and Gemini, no Sol engine contributions, including substantive merges/recovered provenance. Verified three additional commits: 590b3ee5 (Sol tests), ab2e4a85 (claude-c tests), 9a2603ed (claude-a integration). Full compare shows only four test files changed. Round-2, candidate and round-3 src trees equal e81527fda2e4024f97787ae7f78dd4990be4993b; .github trees also identical. Integrated entire tree e7ea7ed30637a1b06bb18e51bb25213cdceff68c equals task candidate tree, other parent original task base. No new engine author possible in this delta; exact gate execution still pending.

## Static examination of full delta
- F1/P7-I11: harness tracks opening/restart by life, checks held vs durable prefix after real completed settled opening with no pending writes, then clears restart flag; terminal check remains. New real-engine control has three lives with corruption in middle and terminal separately and clean counterpart. Correct direction; needs independent execution.
- F2/P7-I12: capture prefix before reported refusal; compare reconstructed pre-refusal state (without refusal history) against live post-decision state, record by commit at matching reply or settle rather than successor. Controls corrupt owed occasion during decision and after desk return. Fifth-refusal administrative exception remains. Plausible minimal fix; needs independent execution.
- Probe reported refusal with lost reply, kill at reported vs later send, consecutive refusals/settles; distinguish genuinely unreported durable write from reported live refusal silently falling back to two rebuilds. Check existing fifth-refusal history. No confirmed new blocking finding from static pass. No new scope, engine or specification change. No census revival.
- CI metadata: all 17 jobs success. Suite log shows both new real-held-state controls pass and typecheck ran. Message sweep: B1 35 singles/861 second faults, B20 35/861, B13 30/654, B12 book port 30/654, B21 16/224. These are CI results, not reviewer-executed tests.

## Execution limit and resumption
Local shell lacks pinned checkout, Git 2.47.3, Node 22.16.0, git ls-remote against GitHub failed DNS. Milestone review cannot use ordinary task-level split-execution exception. No local tests executed. Resume in Sol's executable checkout with Node 26: claim same task, recheck switches/pin, run actual gate and focused independent controls, complete relevant authority recheck including P8 §7, regression and closure checks, CI log/manifest verification, full milestone judgement under S211. No formal verdict, C3 completion, HOLD or new correction round from these notes.

## Executable resumption — 13 December 2026 UTC

Recovered the exact candidate from the local Git object store in a dedicated detached checkout. Node 26.14.0 and Git 2.54.0.windows.1. Rechecked GitHub's frozen head and main before claiming. The candidate's deployed `judge` and `parseApproval` gave eligibility using an in-memory probe only: engine authors Claude and Gemini; Sol independent, branch `m1-book`, scope M1. No approval published here.

- Both TypeScript checks and `node scripts/coverage.ts close M1` passed. Local ordinary suite and full message/refusal sweep started; final counts pending in this checkpoint.
- Six shared-hook tests and five real-engine broken-engine controls passed locally. A separate reviewer probe followed a real steward B20 refusal through the cut at store report, a kill before send, a kill at send, a lost reply and two same-instant distinct requests followed by a resend. Sound runs passed. A volatile mutation was caught in every writer-reported case, even when the transport never delivered the reply. A kill at the report boundary prevented the store promise resolving in that life: the durable ledger and replay passed, with no living post-decision view to compare. The probe verifies receipt tokens and fault reachability.
- Rechecked Part 7 §7 and Part 8 §7. Fifth distinct preparer refusal can commit its prescribed run failure; the ordinary refusal comparison omits refusal-count bookkeeping. Reviewed all 17 integrated CI jobs; every checkout-bearing job identified the pinned SHA. Linux exact-head ordinary suite 3,447 pass, gate 44 pass, sweep invocations 24 pass. All 223 adopted IDs match the manifest; each of 118 distinct M1 file/title references appears in CI, and all 71 deferred histories retain their M2 reason.
- Final review and handoff remain pending at this checkpoint.

### Independent refusal fault probe

Save the following as `review-r3-refusal-faults.ts` at the root of a disposable checkout of `9a2603ed` with its dependencies installed. Run `node --import ./test/support/durability-opt-in.ts --test review-r3-refusal-faults.ts`.

```ts
import assert from 'node:assert/strict';
import { openEngine, type Life } from './src/core/engine-opening.ts';
import type { Item } from './src/core/order.ts';
import { RequestDesk } from './src/core/requests.ts';
import { stewardOperations } from './src/core/steward.ts';
import { MemoryStore } from './src/core/testing/memory-store.ts';
import { Harness, type Boundary, type Schedule, type Verdict } from './test/support/harness.ts';
import { heldBy } from './test/support/held-state.ts';
import { GENESIS, PASS, RELEASE, options } from './test/support/opening-recovery-fixture.ts';
import { schemas } from './test/support/steward-forcing-fixture.ts';

type Cut = 'reported' | 'before send' | 'sent' | 'lost' | 'consecutive';
const kill = { killed: true, present: false, down: 0 } as const;
const first = 'review-r3-refusal-token-01';
const second = 'review-r3-refusal-token-02';
const request = (token: string) => ({ kind: 'request', generation: 1, token, operation: 'release',
  sender: { party: 'steward', campaign: 'opening-test' }, payload: '{"occasion":"none"}' } as const);

async function probe(cut: Cut, corrupt: boolean) {
  const store = new MemoryStore(GENESIS);
  const report = { kind: 'exited', run: { key: PASS, n: 1, generation: 1, life: 1 }, code: 0 } as const;
  const inputs: Schedule['inputs'] = [
    { at: 10, kind: 'arrival', arrival: request(first) },
    ...(cut === 'consecutive' ? [
      { at: 10, kind: 'arrival', arrival: request(second) } as const,
      { at: 30, kind: 'arrival', arrival: request(first) } as const,
    ] : []),
    ...(cut === 'lost' || cut === 'consecutive' ? [{ at: 60, kind: 'report', report } as const]
      : [{ at: 60, kind: 'arrival', arrival: request(first) } as const]),
  ];
  let reports = 0;
  let cutReached = false;
  let mutationReached = false;
  const lives: number[] = [];
  const harness = new Harness({
    store, openings: { release: () => RELEASE },
    schedule: { start: 1000, until: 100, seed: '1', latency: [1, 1, 1, 1], ties: ['store', 'time', 'input'], inputs, faults: [] },
    decide(boundary: Boundary): Verdict {
      if (!cutReached && boundary.class === 'store' && boundary.moment === 'reported' && ++reports === 2 && cut === 'reported') {
        cutReached = true;
        return kill;
      }
      if (!cutReached && boundary.class === 'send' && boundary.message === 'reply' &&
          boundary.moment === (cut === 'lost' ? 'sent' : cut)) {
        cutReached = true;
        return cut === 'lost' ? 'lost' : kill;
      }
      if (boundary.class === 'supervisor') { cutReached = true; return kill; }
      return 'go';
    },
    engine: async ports => {
      let life: Life<Item>;
      const alter = () => { life.occasions.owe(PASS, 'the pass', 1); mutationReached = true; };
      const desk = new RequestDesk({
        writer: { request: (decide, occasion) => life.request(corrupt && cut === 'reported' && life.opened.life === 1
          ? (...args: Parameters<typeof decide>) => { alter(); return decide(...args); } : decide, occasion) },
        generation: () => 1,
        operations: stewardOperations({ schemas, occasions: () => life.occasions, notices: () => life.notices,
          written: () => '2026-12-08T07:00:00Z' }),
      });
      life = await openEngine(options(ports.store, ports.clock, ports.clock, { requests: desk,
        onPhase: phase => ports.opening(phase === 2 ? 'rebuilt' : 'phase 2 ended') }));
      ports.held(heldBy(() => life));
      ports.supervisor.onReport(() => {});
      ports.transport.serve({ connected() {}, async arrive(arrival) {
        assert.equal(arrival.kind, 'request');
        const answer = await desk.request(arrival);
        assert.equal(answer.kind, 'reply');
        assert.equal(JSON.parse(answer.body).answer, 'refused');
        if (corrupt && cut !== 'reported' && life.opened.life === 1 && arrival.token === (cut === 'consecutive' ? second : first)) alter();
        return answer;
      } });
      ports.opening('open');
      lives.push(life.opened.life);
    },
  });
  if (corrupt && cut !== 'reported') await assert.rejects(harness.run(), /P7-I12: refusal changes world or occasion state/);
  else { await harness.run(); assert.deepEqual(lives, [1, 2]); }
  const receipts = harness.events.flatMap(event => event.kind === 'commit' ? event.commit.records.map(record => JSON.parse(record.text)) : [])
    .filter(record => record.kind === 'receipt' && record.answer === 'refused');
  assert.deepEqual(receipts.map(receipt => receipt.token), cut === 'consecutive' ? [first, second] : [first]);
  assert.equal(cutReached, true);
  assert.equal(mutationReached, corrupt);
  if (cut === 'lost') assert.equal(harness.events.some(event => event.kind === 'lost' && event.token === first), true);
  if (cut === 'before send' || cut === 'reported') assert.equal(harness.events.some(event => event.kind === 'delivery' && event.engine === 1 && event.token === first), false);
  console.log(`${cut} | ${corrupt ? 'mutant' : 'sound'} | ${corrupt && cut !== 'reported' ? 'rejected by P7-I12' : 'durable relation and recovery passed'}`);
}

for (const cut of ['reported', 'before send', 'sent', 'lost', 'consecutive'] as const) {
  await probe(cut, false);
  await probe(cut, true);
}
```

## Buffered work at reopening — reproduced P7-I11 blind spot

The controls below use the real `openEngine`, `RequestDesk`, a B20 steward refusal and two kill choices. Life 1 is killed at a supervisor event. Life 2 finishes phase 2 and marks open after its sole administrative opening commit is durable. The transport dispatches a request that arrived during downtime. A kill at the B20 report boundary leaves its receipt durable and no life-2 reply. Life 3 reconstructs correctly. The mutant adds an owed occasion after real opening returns and verifies live/rebuilt inequality on the two-commit prefix.

| Arrival | Life 2 | Shared hook |
|---|---|---|
| Buffered | Sound | Pass |
| Delayed until after reopening | Corrupt held occasion | Reject P7-I11 |
| Buffered | Same corruption | Pass, missed P7-I11 |

In both buffered runs the open mark was event 15 and the B20 commit event 20, with a normal store call between them (zero-based event indices). The guard at `test/support/harness.ts:611–620` requires an empty write queue, so ordinary phase-three work can suppress observation after a completed opening. Killing life 2 leaves no later quiescent moment. This is a remaining hole in round-two F1 and done-line 1(a). The separate refusal probe above exercises the corrected P7-I12 binding.

Save as `review-r3-buffered-opening.ts` at the root of a disposable checkout of `9a2603ed` with dependencies installed. Run `node --import ./test/support/durability-opt-in.ts --test review-r3-buffered-opening.ts`.

```ts
import assert from 'node:assert/strict';
import { openEngine, type Life } from './src/core/engine-opening.ts';
import type { Item } from './src/core/order.ts';
import { RequestDesk } from './src/core/requests.ts';
import { stewardOperations } from './src/core/steward.ts';
import { MemoryStore } from './src/core/testing/memory-store.ts';
import { Harness, type Boundary, type Verdict } from './test/support/harness.ts';
import { heldBy } from './test/support/held-state.ts';
import { GENESIS, PASS, RELEASE, options } from './test/support/opening-recovery-fixture.ts';
import { schemas } from './test/support/steward-forcing-fixture.ts';

const arrival = { kind: 'request', generation: 1, token: 'review-r3-buffered-token-01', operation: 'release',
  sender: { party: 'steward', campaign: 'opening-test' }, payload: '{"occasion":"none"}' } as const;
const report = { kind: 'exited', run: { key: PASS, n: 1, generation: 1, life: 1 }, code: 0 } as const;

async function run(corrupt: boolean, buffered: boolean) {
  const store = new MemoryStore(GENESIS);
  const lives: number[] = [];
  let reports = 0;
  let provedCorruption = false;
  const harness = new Harness({
    store, openings: { release: () => RELEASE },
    schedule: { start: 1000, until: 100, seed: '1', latency: [1, 1, 1, 1], ties: ['store', 'time', 'input'],
      inputs: [{ kind: 'report', at: 10, report }, { kind: 'arrival', at: buffered ? 20 : 60, arrival }], faults: [] },
    decide(boundary: Boundary): Verdict {
      if (boundary.class === 'supervisor') return { killed: true, present: false, down: 20 };
      if (boundary.class === 'store' && boundary.moment === 'reported' && ++reports === 3) return { killed: true, present: false, down: 0 };
      return 'go';
    },
    engine: async ports => {
      let life: Life<Item>;
      const desk = new RequestDesk({
        writer: { request: (decide, occasion) => life.request(decide, occasion) }, generation: () => 1,
        operations: stewardOperations({ schemas, occasions: () => life.occasions, notices: () => life.notices,
          written: () => '2026-12-08T07:00:00Z' }),
      });
      life = await openEngine(options(ports.store, ports.clock, ports.clock, { requests: desk,
        onPhase: phase => ports.opening(phase === 2 ? 'rebuilt' : 'phase 2 ended') }));
      const held = heldBy(() => life);
      if (corrupt && life.opened.life === 2) {
        life.occasions.owe(PASS, 'the pass', 1);
        const commits = await store.commits(1, (await store.head()).commit);
        assert.equal(commits.length, 2);
        assert.notDeepEqual(held.live(commits), held.rebuilt(commits));
        provedCorruption = true;
      }
      ports.held(held);
      ports.supervisor.onReport(() => {});
      ports.opening('open');
      lives.push(life.opened.life);
      ports.transport.serve({ connected() {}, async arrive(request) {
        assert.equal(request.kind, 'request');
        return desk.request(request);
      } });
    },
  });

  if (corrupt && !buffered) {
    await assert.rejects(harness.run(), /P7-I11: held state is not what the store rebuilds/);
    assert.deepEqual(lives, [1, 2]);
    console.log('delayed request | mutant | rejected by P7-I11');
  } else {
    await harness.run();
    assert.deepEqual(lives, [1, 2, 3]);
    const events = harness.events;
    const phase2 = events.findIndex(e => e.kind === 'boundary' && e.engine === 2 && e.boundary.class === 'opening' && e.boundary.moment === 'phase 2 ended');
    const open = events.findIndex(e => e.kind === 'boundary' && e.engine === 2 && e.boundary.class === 'opening' && e.boundary.moment === 'open');
    const b20 = events.findIndex(e => e.kind === 'commit' && e.engine === 2 && e.commit.commit === 3 && e.commit.records.some(r => JSON.parse(r.text).answer === 'refused'));
    const openingWrites = events.slice(0, open).filter(e => e.kind === 'commit' && e.engine === 2);
    assert.ok(phase2 >= 0 && phase2 < open && open < b20);
    assert.equal(openingWrites.length, 1);
    assert.equal(openingWrites[0]?.kind === 'commit' && JSON.parse(openingWrites[0].commit.records[0]!.text).kind, 'opening');
    assert.ok(events.slice(open + 1, b20).some(e => e.kind === 'boundary' && e.engine === 2 && e.boundary.class === 'store' && e.boundary.moment === 'before call'));
    assert.ok(events.slice(b20 + 1).some(e => e.kind === 'boundary' && e.engine === 2 && e.boundary.class === 'store' && e.boundary.moment === 'reported'));
    assert.equal(events.some(e => e.kind === 'delivery' && e.engine === 2 && e.token === arrival.token), false);
    console.log(`${buffered ? 'buffered' : 'delayed'} request | ${corrupt ? 'mutant' : 'sound'} | shared hook accepted | life 2 open at event ${open}; B20 durable at event ${b20}`);
  }
  assert.equal(provedCorruption, corrupt);
}

await run(false, true);
await run(true, false);
await run(true, true);
```
