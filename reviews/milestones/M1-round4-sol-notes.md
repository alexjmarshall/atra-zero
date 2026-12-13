# M1 round 4 — Sol working notes (WIP)

13 December 2026 UTC · M1.R4a · Agents: none; work inline · Chat, dispatch none.

**No verdict yet.** Formal review is incomplete, not a finding or a correction round. Frozen milestone `m1-book@19ee025d517ed2300e5fdf0c179008f3800ea0da`, main/base `372f11fd3ee3a0cd25b748462fd3bbfa77ee37c0`, previous formal round `9a2603ed8e6845b82911f8bfcfd7228908cb71a1`. Spec read at `atra-rpg/main@721bf28038a1db77a907a3f6892386e73679d58c`, same `zero/spec` tree `6f1664617e7c150da0d0451f521be3210223e68d` as the prior review's `c89f75ed`. Main remains unchanged. Ruling #108 permits recording harness-only gaps as due M2, but no engine fault or uncertain classification is waived. Read AGENTS, RUN, PLAN, task-work, recovery, chat-review, milestones, S211, the two M1 rulings, round-three consolidation/report and correction brief. The prior formal review already independently executed the unchanged engine and earlier controls; carry forward that evidence by its exact revision, not as a new execution.

## Pins and eligibility checked

- No STOP, STOP-sol or HOLD; no pending ruling or open blocker. M1.F3.1 archived [x], no other eligible task. Claim published at `7c943123425837be0e080fe7e83e3a1f5b8dcbd0`; review remains round 4.
- Independently enumerated the non-merge src/ history via paginated GitHub commits and subtracted main ancestors: 113 commits, 106 Claude, 7 Gemini, 0 Sol, 0 unknown, no recovered-contributor trailers. Read the gate's authorsFromMessage and substantive-merge rule; the earlier round verified the actual gate locally, and the only new merge has no src/ changes and is tree-identical to the reviewed task candidate. The src/ tree is identical to round 3. Gate unchanged. The prior gate's substantive-merge result therefore carries forward; rerun actual gate eligibility on checkout as final confirmation.
- Exact merge tree `1d8b3c40950d2f0fd08ac95290d3d22a473de42f` equals `t/M1.F3.1@144835af64442a84840a290b56190ee5add46713`. Full round-three-to-four diff is only `test/support/harness.ts` and `test/oracles/m1-invariant-hook.test.ts`. No specification, engine, gate, manifest or test removal.

## Independent source examination: round-three F1

Part 7 §7 P7-I11 / G9.5 requires held and independently rebuilt views equal. Part 8 §9 requires completion of phase 2 before phase-3 ordinary work. The done line 1(a) adds the restart observation obligation. The new `#checkOpened` (harness.ts 937–951) is called synchronously at the open mark, before the fault boundary (845–856). It uses the acquired durable commits plus observed append events (not pending plans); the hook's durable-prefix check later verifies that this event reconstruction equals the backing prefix. A held state from another life cannot substitute; missing state fails. A caught checker error is latched in #failure. The guard excludes the existing reference/shim cases, not real openings. The next-settle and terminal comparisons, interrupted-opening prefix checks and P7-I12 held refusal check remain unchanged. The added committed test exercises sound and corrupt opening for buffered, delayed and open-boundary kills, asserts the intended life and commit-kind history, and requires P7-I11 rather than merely any rejection. No engine fault found in the reviewed delta; final verdict withheld pending independent checkout execution.

One distinction for the next probe: the new committed test registers transport before marking open; the original round-three probe marks open before registering transport and checks explicit live/rebuilt inequality before the marker. Run the original independent probe with expectations updated so both delayed and buffered mutants are rejected at the open mark, before recording life 2 (lives [1], not [1,2]). Keep the sound control's event-order and absence-of-reply assertions. The original probe's precise mutation was before the open marker, after real openEngine returned. Also run a sound and corrupt life with a kill at the opening mark; check the corruption is seen before a kill can mask it. Do not change the pinned candidate. No new finding asserted from the mere difference in fixture ordering.

## Exact CI inspected (not independently run)

[Integrated CI 49081570457](https://github.com/alexjmarshall/atra-zero/actions/runs/49081570457) completed success at the full frozen SHA, 17/17 jobs green. Suite job 150977605088: 44 gate tests, 3448 ordinary tests, no failures, skips or TODOs; typecheck and the new reopened-life control passed. Task-only attribution step skipped as expected on milestone CI. All 14 sweep jobs' logs inspected: 24 test invocations, zero failed/skipped/TODO. Message sweep 150977605441: 7/7, B1 and B20 each 35 single/861 second, B13 and B12 each 30/654, B21 16/224. Fresh-ask shards: 51/6980, 51/6769, 51/6929, 50/6689; deadline shards: 48/6697, 47/6618, 47/6602, 47/6551. Admitted glance 152/16792, pass supervisor 43/1113, pass submission 89/2736, preparer party 44/1597. No claim of comparing digest strings or rerunning any of these in this chat. The earlier round-three report contains independent Windows execution and the manifest/deferral and delegated amendment assessment. The current exact CI supplements, but does not substitute for, final milestone verification.

## Independent isolated control, executed in Chat

Node v22.16.0, `node --test /tmp/atra-r4-open-probe.mjs`: 6/6 passed. This is a transcription of the changed methods (types removed) with mock held states and boundary, not the real engine, store or complete harness. It specifically verifies prefix composition, check-before-kill, persistent failure, stale life, interrupted phase, and reference exclusions. Reproduce:

```js
import { deepStrictEqual, equal, throws } from 'node:assert/strict';
import { test } from 'node:test';
class InvariantFailure extends Error { constructor(id, message) { super(id + ': ' + message); } }
function checkHeld(held, commits) {
  if (held === undefined) throw new InvariantFailure('P7-I11', 'missing held state: an engine opened and its driver shows none');
  try { deepStrictEqual(held.live(commits), held.rebuilt(commits)); }
  catch (error) { throw new InvariantFailure('P7-I11', 'held state is not what the store rebuilds: ' + String(error)); }
}
class IsolatedOpening {
  #hookStart; #shim; #openings; #held; #failure; events; boundaryCalls = 0;
  constructor({ start, shim = false, openings = {}, held, events = [], kill = false }) { this.#hookStart = start; this.#shim = shim; this.#openings = openings; this.#held = held; this.events = events; this.kill = kill; }
  get failure() { return this.#failure; }
  boundary(_, life) { this.boundaryCalls++; if (this.kill) life.alive = false; }
  open(life, moment = 'open') {
    if (moment === 'open') this.#checkOpened(life);
    if (life.alive) this.boundary({ class: 'opening', moment }, life);
    if (!life.alive) throw new Error('the engine was killed while it opened');
    if (moment === 'open') {
      life.checkRestart ||= life.opened;
      life.opened = true;
    }
  }
  #checkOpened(life) {
    const start = this.#hookStart;
    if (!life.alive || this.#shim || start === undefined || this.#openings === undefined || this.#openings.reference === true) return;
    const appended = this.events.slice(start.events).flatMap(e => e.kind === 'commit' ? [e.commit] : []);
    try {
      checkHeld(this.#held?.engine === life.number ? this.#held.state : undefined, [...start.commits, ...appended]);
    } catch (error) {
      this.#failure ??= { error };
      throw error;
    }
  }
}
const fixture = ({mutant=false, stale=false, kill=false, reference=false}={}) => {
  const a={commit:1}, b={commit:2}; let seen;
  const life={number:2,alive:true,opened:false,writes:[{pending: true}],checkRestart:true};
  const h=new IsolatedOpening({start:{events:1,commits:[a]}, openings:{reference}, held:{engine:stale?1:2,state:{live:commits=>(seen=commits,mutant?{owed:1}:{owed:0}),rebuilt:()=>({owed:0})}},events:[{kind:'commit',commit:a},{kind:'arrival'},{kind:'commit',commit:b}],kill});
  return {h,life,prefix:[a,b],seen:()=>seen};
};
test('sound pending write: exact acquired plus appended prefix',()=>{const {h,life,prefix,seen}=fixture();h.open(life);deepStrictEqual(seen(),prefix);equal(h.boundaryCalls,1);equal(life.opened,true);});
test('corrupt pending write: observed before a possible kill',()=>{const {h,life}=fixture({mutant:true,kill:true});throws(()=>h.open(life),/P7-I11: held state is not what/);equal(h.boundaryCalls,0);equal(life.alive,true);equal(life.opened,false);equal(h.failure.error instanceof InvariantFailure,true);});
test('sound life still killed at open boundary',()=>{const {h,life,prefix,seen}=fixture({kill:true});throws(()=>h.open(life),/engine was killed/);deepStrictEqual(seen(),prefix);equal(h.boundaryCalls,1);equal(life.alive,false);equal(h.failure,undefined);});
test('stale prior-life state fails closed',()=>{const {h,life}=fixture({stale:true});throws(()=>h.open(life),/P7-I11: missing held state/);equal(h.boundaryCalls,0);});
test('interrupted phase has no open check',()=>{const {h,life,seen}=fixture({mutant:true});h.open(life,'phase 2 ended');equal(seen(),undefined);equal(life.opened,false);});
test('reference excluded from live-held check',()=>{const {h,life,seen}=fixture({mutant:true,reference:true});h.open(life);equal(seen(),undefined);equal(life.opened,true);});
```

## Resume target

This chat has a working GitHub connector, but no executable checkout: local git ls-remote failed with "Could not resolve host: github.com", and local Node is 22.16.0 rather than the adopted Node 26. The ordinary task-level split-execution exception explicitly does not apply to milestone reviews. Do not publish an approval on these isolated controls alone. Resume with a checkout-capable Sol session, verify pins and gate, execute the original buffered-restart probe as revised above and the integrated hook, retain P7-I12 and durable-prefix controls, complete exact-revision full milestone verification, and publish immutable report/verdict. Recheck the prior round-three results and the continued unchanged authority/engine/manifest. Classify any new findings under #108. No agents, no engine changes, no approval, no milestone merge. Queue released at unchanged round 4; M1.C4 remains dependent. This WIP is a platform interruption, not a failed review or an engine fault.

## Executable resumption · 13 December 2026 UTC

Claim `a321b8ed18fce0683aea6c78eae664cf7c40f3bd`. Linux x86-64, Node v26.14.0, dedicated detached checkout. The candidate and main match the recorded pins. The reviewed task and integrated trees are identical. The specification tree, engine, coverage and gate match the prior round. The deployed gate's `judge` accepted an in-memory Sol eligibility input, identified Claude and Gemini as engine contributors, and rejected inputs naming either contributor. The manifest closure command passed. The 223 adopted IDs match 223 rows, and 71 case members retain their M2 deferral. All 44 gate tests passed with a workspace `TMPDIR`, which the sandbox requires; the first gate attempt could not create its temporary directories.

Independently ran the original real-engine probe with the marker before transport registration. On both memory and SQLite, the buffered and delayed sound controls reached the B20 report cut with no life-2 reply; the open marker was event 15 and B20 became durable at event 20. For each arrival timing, corrupting the held occasion after opening returned produced P7-I11 before the life-2 marker or the scheduled kill; the durable prefix still had two opening commits. At the opening-boundary cut the sound run recovered through life 3 with three opening commits, and the mutant was rejected before the cut. All 12 cases passed. The original [round-three P7-I12 probe](https://github.com/alexjmarshall/atra-zero/blob/13dbd6298bb19d6ca1a400300d75dbd3aa1f1a15/reviews/milestones/M1-round3-sol-notes.md#independent-refusal-fault-probe) also passed all ten sound and mutation controls on the current commit, including the durable receipt and replay at the store-report cut.

The full milestone suite is running. This checkpoint records execution evidence. The verdict is pending.

### Independent opening probe

Save this as `r4-opening-probe.ts` alongside the detached `atra-zero/` checkout with its locked dependencies installed, then run `node --import ./atra-zero/test/support/durability-opt-in.ts --test ./r4-opening-probe.ts` with Node 26.

```ts
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Store } from './atra-zero/src/core/ports/store.ts';
import { openNodeStore } from './atra-zero/test/support/node-store-driver.ts';
import { openEngine, type Life } from './atra-zero/src/core/engine-opening.ts';
import type { Item } from './atra-zero/src/core/order.ts';
import { RequestDesk } from './atra-zero/src/core/requests.ts';
import { stewardOperations } from './atra-zero/src/core/steward.ts';
import { MemoryStore } from './atra-zero/src/core/testing/memory-store.ts';
import { Harness, type Boundary, type Verdict } from './atra-zero/test/support/harness.ts';
import { heldBy } from './atra-zero/test/support/held-state.ts';
import { GENESIS, PASS, RELEASE, options } from './atra-zero/test/support/opening-recovery-fixture.ts';
import { schemas } from './atra-zero/test/support/steward-forcing-fixture.ts';

const arrival = { kind: 'request', generation: 1, token: 'review-r3-buffered-token-01', operation: 'release',
  sender: { party: 'steward', campaign: 'opening-test' }, payload: '{"occasion":"none"}' } as const;
const report = { kind: 'exited', run: { key: PASS, n: 1, generation: 1, life: 1 }, code: 0 } as const;

type Cut = 'buffered' | 'delayed' | 'open';
async function run(store: Store, corrupt: boolean, cut: Cut) {
  const buffered = cut === 'buffered';
  const lives: number[] = [];
  let reports = 0;
  let openMarks = 0;
  let cutReached = false;
  let provedCorruption = false;
  const harness = new Harness({
    store, openings: { release: () => RELEASE },
    schedule: { start: 1000, until: 100, seed: '1', latency: [1, 1, 1, 1], ties: ['store', 'time', 'input'],
      inputs: [{ kind: 'report', at: 10, report }, ...(cut === 'open' ? [] :
        [{ kind: 'arrival', at: buffered ? 20 : 60, arrival } as const])], faults: [] },
    decide(boundary: Boundary): Verdict {
      if (boundary.class === 'supervisor') return { killed: true, present: false, down: 20 };
      const secondOpen = boundary.class === 'opening' && boundary.moment === 'open' && ++openMarks === 2;
      const refusalReport = boundary.class === 'store' && boundary.moment === 'reported' && ++reports === 3;
      if (cut === 'open' ? secondOpen : refusalReport) {
        cutReached = true;
        return { killed: true, present: false, down: 0 };
      }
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

  if (corrupt) {
    await assert.rejects(harness.run(), /P7-I11: held state is not what the store rebuilds/);
    assert.deepEqual(lives, [1]);
    assert.equal(openMarks, 1);
    assert.equal(cutReached, false);
    assert.ok(harness.events.some(e => e.kind === 'boundary' && e.engine === 2 && e.boundary.class === 'opening' && e.boundary.moment === 'phase 2 ended'));
    assert.equal(harness.events.some(e => e.kind === 'boundary' && e.engine === 2 && e.boundary.class === 'opening' && e.boundary.moment === 'open'), false);
    assert.equal((await store.head()).commit, 2);
    console.log(`${cut} | mutant | P7-I11 rejected before life 2 open or kill, durable prefix 2`);
  } else if (cut === 'open') {
    await harness.run();
    assert.deepEqual(lives, [1, 3]);
    assert.equal(cutReached, true);
    const events = harness.events;
    const open = events.findIndex(e => e.kind === 'boundary' && e.engine === 2 && e.boundary.class === 'opening' && e.boundary.moment === 'open');
    assert.ok(open >= 0 && events.slice(0, open).some(e => e.kind === 'boundary' && e.engine === 2 && e.boundary.class === 'opening' && e.boundary.moment === 'phase 2 ended'));
    const commits = await store.commits(1, (await store.head()).commit);
    assert.deepEqual(commits.map(c => JSON.parse(c.records.at(-1)!.text).kind), ['opening', 'opening', 'opening']);
    assert.equal(events.some(e => e.kind === 'delivery' && e.engine === 2 && e.token === arrival.token), false);
    console.log('open | sound | cut reached, life 3 rebuilt, three durable opening records');
  } else {
    await harness.run();
    assert.deepEqual(lives, [1, 2, 3]);
    assert.equal(cutReached, true);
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

for (const backend of ['memory', 'sqlite'] as const) {
  console.log(`backing store: ${backend}`);
  for (const cut of ['buffered', 'delayed', 'open'] as const) {
    for (const corrupt of [false, true]) {
      if (backend === 'memory') {
        await run(new MemoryStore(GENESIS), corrupt, cut);
        continue;
      }
      const dir = mkdtempSync(join(tmpdir(), 'atra-r4-opening-'));
      try {
        const store = await openNodeStore(join(dir, 'book.sqlite'), GENESIS);
        try {
          await run(store, corrupt, cut);
        } finally {
          await store.close();
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
}
```

### Ordinary suite and platform rerun

Both TypeScript checks and the targeted hook, crash-matrix and broken-engine tests passed locally (15/15 targeted). The local ordinary suite executed 3,448 tests. Of those, 3,441 passed. Seven failed before they could exercise the intended platform behaviour: P1b at `strace PTRACE_TRACEME` with `Operation not permitted`, and all six P5 tests at `listen EPERM` on a Unix-domain socket. A separate run of the two test files reproduced those same sandbox errors. Neither test file was changed by M1.F3.1. The original Linux CI suite recorded all seven passing at the exact frozen commit.

I triggered the [exact suite job again on GitHub's Linux runner](https://github.com/alexjmarshall/atra-zero/actions/runs/49081570457/attempts/2), at the same full SHA. Its result is pending. The local fresh-ask shards passed and independently matched all 203 first-fault records, second-fault counts and schedule digests from original exact CI. The local deadline and remaining sweep jobs are still running. The review is open while the execution evidence comes in.

### Completed verification

Both TypeScript checks, manifest closure and all 44 gate tests passed. The local 14-job crash-sweep partition passed all 24 invocations and matched CI for all 392 schedule digests and second-fault counts. All 118 M1 test references appear as passes in the local logs. The [Linux suite rerun](https://github.com/alexjmarshall/atra-zero/actions/runs/49081570457/job/151008629895) passed the seven sandbox-blocked tests and all 3,448 ordinary tests at the exact revision. The formal verdict is **approve** with zero findings under ruling #108. Round-three F1 is closed. [Immutable report](https://github.com/alexjmarshall/atra-rpg/blob/6313a8249c91d47011cc98a9f2e7707142a6d095/research/platform/Atra%20Zero%20%E2%80%94%20M1%20Milestone%20Review%2C%20round%204%2C%2019ee025%2C%20Sol.md).
