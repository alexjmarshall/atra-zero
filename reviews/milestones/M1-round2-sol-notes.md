# M1 round 2 — Sol's working notes (WIP, no verdict)

Agents: none; work inline. Manual Chat run, 13 December 2026 UTC. Formal review M1.R2a. Frozen milestone head `67aa66835dab071f7d356060919e3aba9c21060e`, previous review `4926eeb922f86bd088b11a2e1f77cb2246714813`, main/base `372f11fd3ee3a0cd25b748462fd3bbfa77ee37c0`. Specification main observed at `2d18e98bf3dcb7360e7ec743d4933405cddfd2a0`. S211, RUN.md, AGENTS.md, milestone/task/chat/recovery procedures, PLAN.md, both binding M1 rulings and round-1 consolidation govern. Round 2 is already authorised by the queue, all seven prerequisite corrections/CIS2 are archived [x]. M1.C2 depends on this review. No STOP, STOP-sol, HOLD or open/rule-to-carry blocker at claim. Claim `1d87364f2c4eca6e005cd04f32cf3bcc55910ade`, lease 04:26Z. No other reviewer's round-2 conclusion consulted.

## Eligibility

Carried forward the actual round-1 provenance inspection in [Sol's notes](M1-round1-sol-notes.md) at the unchanged main/base and old reviewed head (689 commits; 104 nonmerge engine commits: 97 Claude, 7 Gemini; checked Sol's mechanical merges and the unattributed 02c4bc6 against parent trees). Independently examined all 48 subsequent commit messages with the gate's Agent and Recovered-From-Runner semantics, and the changed-file lists of each possible Sol contribution. Nine nonmerge Sol commits change only tests/oracles/support, not src. The one Sol merge `9f3b478240da8688508e259023860e6117b074b6` is mechanical: parents `adcb1bf95e298a9b695fd5b5333d595d4353cbe9` and `dfc8ca3014e8e47b6d61364f4df9b40ddcc1927b`; first is merge base of the parents and the merge's tree equals the second's `d2f8eb05937378c5bf07683f5c362dd756cd52b4`. Remaining 38 commits have Claude attribution, with no unknown or recovered Sol engine contributor. Thus Sol remains eligible. The gate-count figures on the queue (106 Claude/7 Gemini) were not independently recounted for Claude's new commits; the independence check does not depend on that count.

## Exact-revision CI evidence (not independent execution)

[Run 49059351459](https://github.com/alexjmarshall/atra-zero/actions/runs/49059351459) is a push run on the exact frozen head. All 17 jobs succeeded: plan, suite, six unsharded sweeps (admitted glance, preparer party, crash matrix, pass submission, message, pass supervisor), four fresh-ask shards, four run-deadline shards, final test aggregate. Suite job 150907024113 logs: gate regression tests 44/44; ordinary tests 3445/3445; both zero failures, skipped, cancelled or TODO. Install/typecheck succeeded. Milestone job skips task-only attribution step by design. Read sweep summaries from each job: admitted glance 152 first/16792 second faults; preparer party 44/1597; pass submission 89/2736; pass supervisor 43/1113. Fresh ask shards 1–4 respectively 51/6980, 51/6769, 51/6929, 50/6689 (203 first, 27367 second). Run deadline shards respectively 48/6697, 47/6618, 47/6602, 47/6551 (189 first, 26468 second). Logs give a line for every first fault in those eight shards (51,51,51,50 and 48,47,47,47); still compare exact first-fault sets/disjointness and check full message sweep and all other actual log counts, not just job status. No approval inferred from CI.

Independent local execution available in this Chat: Node 22.16.0, no executable clone, GitHub DNS resolution failed. Transcribed the exact pinned blobs test/support/sweep-shard.ts (`9929cb2fd450dbb4dfbbfe3bbd0d52ad8f00f255`) and test/unit/sweep-shard.test.ts (`3fb9346903f11009a5a966b43b488b9e005a63f2`) and confirmed both with git hash-object. `node --experimental-strip-types --test test/unit/sweep-shard.test.ts` gave 4/4, zero fail/skip/cancel/TODO. This is a bounded helper check on an older runtime, not independent Node 26 milestone verification.

## Static progress and next checks

Diff is 69 changed files across 48 commits. Read the revised writer/desk/loop and shared run-hook code, CIS2 helper/test, opening invariants, held-state and shared-hook tests. Relevant Part 7 invariant and Part 8 anchor/opening/order provisions located; not yet full reread of all relied-on specification at current pin. Do not consider this review complete. Round-1 findings must each be traced to exact new implementation and independent evidence, including S1/S4/G4 (single writer route, anchor, live release), S2/S5/G1/G3/G5 (atomic relations, identities, correction citations and ordering), S3/G2 and F1.4 designer option A (whole B12 recognition and validate before journal reconciliation), S6/S7 (shared gate, opening-boundary matrix), G7 (real broken engines), G6/S7 (manifest credit), plus amendment/oracle trace and CIS2. Assess proportionality, no new scope. Read remaining diff in full and run independent checks under Node 26, including the revised crash sweeps, hook/mutation checks and manifest validation. Previous round's work is evidence at the previous SHA, not a pass at this revision.

- S1: engine-opening.ts 675–682 now enqueues a request as delivery with clock/arrival; selection/decision occurs in serve (593–615); requests.ts 383–400 reserves then starts handler synchronously; 461–479 rechecks gate on selected turn. S4: write path 453–516 includes mandatory anchor for B12 (457) and WriterKilled handling (489–496). G4: newly owed starts are enqueued after observed commit (498–508). These are promising changes, not verified resolutions.
- Investigate S4/A72 on the **direct serve route**: RequestDesk marks its killed state when a worker catches WriterKilled (requests.ts 433–438); publication checks supersession (223–227); engine-opening.ts 567–569 onStop fails queued request items. Determine whether the exposed desk could still answer a cached status/resend if a direct Life.write is killed at the anchor without any desk worker. Check actual platform owner/transport shutdown contract first; not a confirmed finding.
- Priority S6/done-line 1(a): harness.ts 359–379 checks the backing prefix before a successor, and again after settling at restart. But checkHeld at 435–439 is guarded by `ended`, which is passed true only from run() at 409. At an intermediate settled reopened life the live-versus-rebuilt assertion is skipped, even when a held state is registered and no write is in flight. Existing hook tests cover end-of-run held corruption (m1-invariant-hook.test.ts 107–112) and opening corruption at restart (93–105), not intermediate held corruption. Test using a valid multi-restart history, mutate held view only for an intermediate fully reopened settled life and repair by the terminal life; establish whether the bad view escapes both the shared hook and any independent per-history observer. Also check whether held-state.ts has all applicable M1 held views (requests outstanding by token are expressly named in P7-I11, Part 7 line 370). Preserve the distinction between a pending opening/write and an already settled live engine. Do not demand new per-member apparatus outside the 11 Dec done-line ruling.
- Check P7-I12: checkRefusals supplies held?.unmoved; held-state's unmoved view is rebuilt-only. Establish whether actual held-state effects of a refusal can be missed. Again a review question, not a final finding.

## Resume

Platform here cannot clone/fetch (git ls-remote fails Could not resolve host: github.com), no persisted checkout, no required Node 26 environment/dependencies. GitHub text connector works; full independent execution is not attainable in this environment. The task-level split-execution exception explicitly does not apply to milestones; do not publish a final verdict or approval just because CI is green. Resume M1.R2a from these notes at the same head in a new chat, preferably with executable checkout/runtime. Recheck switches, claim, exact head, governing spec and authority; complete full independent milestone verification and report before any queue transition, approval or consolidation. No branch or specification changes. No scope expansion, new histories or formal findings. This interruption is not a failed implementation run.


## Resumption — executable review

The designer authorised takeover. Claim `8eed88592dcd1ecd568a56512156e0947fc943fd` retains `67aa66835dab071f7d356060919e3aba9c21060e` through 04:35Z. Rechecked the pin and switches. Materialised the exact Git tree in an isolated local workspace using the machine's Git objects. Node v26.14.0. The dependency versions and integrity declarations match the lock. Offline npm cache lacked undici-types, so copied the lock-matching installation. The exact gate's `judge`, called with an in-memory Sol candidate record, found engine code by Claude and Gemini only, including substantive merges. Typecheck passed. Independent ordinary suite, gate/closure and all seven whole crash sweeps are running. See exact-revision CI separately for its Linux and sharded executions.

### Reproduced S6 / done line 1(a) gap

`test/support/harness.ts:359–379,409,435–439`: only the terminal call enables `checkHeld`. The surrounding prefix checks omit it. The first check after `start()` can precede the administrative commit's report and thus a complete opening. A real engine that finishes reopening can hold a wrong view, then be killed before the terminal check. Three real `openEngine` lives completed opening, writing three administrative commits. The sound control passed. Inserting an owed occasion solely into life 2 produced unequal live and rebuilt views and still passed. The same mutation in life 3 failed P7-I11. Nothing in the pinned tree was edited.

Reproduce by placing this file at the candidate root as `review-held-restart.ts` and running `node --import ./test/support/durability-opt-in.ts review-held-restart.ts` under Node 26.

```ts
import assert from 'node:assert/strict';
import { openEngine } from './src/core/engine-opening.ts';
import { MemoryStore } from './src/core/testing/memory-store.ts';
import { Harness } from './test/support/harness.ts';
import { heldBy } from './test/support/held-state.ts';
import { GENESIS, PASS, RELEASE, options } from './test/support/opening-recovery-fixture.ts';

async function run(corrupt: number) {
  const store = new MemoryStore(GENESIS);
  const opened: number[] = [];
  let unequal = false;
  const report = { kind: 'exited', run: { key: PASS, n: 1, life: 1 }, code: 0 } as const;
  const harness = new Harness({
    store, openings: { release: () => RELEASE },
    schedule: { start: 1000, until: 100, seed: '1', latency: [1], ties: ['store', 'time', 'input'],
      inputs: [{ kind: 'report', at: 20, report }, { kind: 'report', at: 40, report }], faults: [] },
    decide(boundary) {
      return boundary.class === 'supervisor' ? { killed: true, present: false, down: 0 } : 'go';
    },
    engine: async ports => {
      const life = await openEngine(options(ports.store, ports.clock, ports.clock, {
        onPhase: phase => ports.opening(phase === 2 ? 'rebuilt' : 'phase 2 ended'),
      }));
      const held = heldBy(() => life);
      ports.held(held);
      ports.supervisor.onReport(() => {});
      ports.opening('open');
      opened.push(life.opened.life);
      if (life.opened.life === corrupt) {
        life.occasions.owe(PASS, 'the pass', 1);
        const prefix = await ports.store.commits(1, (await ports.store.head()).commit);
        assert.notDeepEqual(held.live(prefix), held.rebuilt(prefix));
        unequal = true;
      }
    },
  });
  await harness.run();
  assert.deepEqual(opened, [1, 2, 3]);
  assert.equal((await store.head()).commit, 3);
  assert.equal(unequal, corrupt !== 0);
  console.log({ corrupt, opened, unequal, hook: 'accepted' });
}

await run(0);
await run(2);
await assert.rejects(run(3), /P7-I11: held state is not what the store rebuilds/);
console.log('terminal corruption rejected by P7-I11');
```


## Chat continuation after the executable-review checkpoint

User: "continue here" (same manual build conversation, taking the existing Sol claim under the user's one-Sol instruction). The latest ops checkpoint at this continuation is `0692ad2bd4e1c01845d480a56729dadafc182f60`, with Sol's 04:35Z lease and frozen head unchanged. Preserved the intervening executable Sol review's evidence above; it is not execution performed by this Chat container. Current atra-rpg main `4908aa0c8076a2d11f06a668f1ed4e1307092584` differs from the earlier pin only in arms-balance research, design material and Current Work, not zero/spec. No open or ruled blocker and no stop switches.

### Independent checks completed in this continuation

- Read all fourteen sweep job logs, not only the status. All 24 sweep test invocations passed, no failures, skips, cancelled tests or TODOs (including the eight shards, which each run one test). The six unsharded job counts are 2 admitted glance, 1 party, 3 matrix helper, 2 pass submission, 7 message, 1 pass supervisor. Together with suite 3445 and gate 44 this gives 3513 passed invocations, not unique tests. The message job's actual diagnostics are B1 35/861, B20 refusal 35/861, B13 30/654, B12 30/654, B21 16/224 single/second faults.
- CIS2: programmatically parsed each first-fault identity, its count and digest from all eight exact CI shard logs. Reconstructed the distinct boundaries in ordinal order and independently derived the expected legal fault list using the seven down/step pairs from Part 8 §§3,13 and the pinned `test/oracles/m1-crash-matrix.ts` (`e522f8fd0d38980c3a0eaf46447523b00b1da01a`): both durable outcomes inside the store and write failure there; party kills and appropriate lost sends. Fresh ask has contiguous ordinals 1–25, 203 distinct first faults, 27,367 second faults. Run deadline has ordinals 1–23, 189 distinct first faults, 26,468 second faults. All eight ordered first-fault lists equal their expected modulo-four partitions exactly. Both traces include rebuilt, phase 2 ended, open at ordinals 4–6. This checks exact partition of reported boundaries, not independent execution of every second recovery, nor a proof of omitted boundary classes.
- F1.4 / S3/G2: read pinned `src/core/copies.ts` (`15ccf63cfd75cda398e3b2291dbab42288a4614c`), the Node recovery path and `openPhase1`. Executed 405 bounded checks of the exact retrieved `sessionOpened` and `copiesOwed` function bodies in a JS isolate after erasing TypeScript annotations. Used JSON.parse in place of readJson, **only plain valid JSON inputs**; not a full Node adapter or strict reader test. Crossed 3 generations x 3 commit numbers x 3 entry numbers, each with valid and receipt-first controls (receipt position moved to its actual index), three invalid entry variants, nine invalid admission/receipt variants (including missing/duplicate receipt, refused, wrong batch, generation, position or operation) and inherited generation. All matched the independent expectations. `generations.ts:702–707,731–740` calculates owed anchors then writes them through reconciliation, gated by `opening.ts:267–274`'s completed checkStore and release check. `generations.ts:621–632` fences commits while reconciliation is owed. Confirm the real Node negative controls and full executable evidence from the resumed review rather than claiming this helper probe proves recovery.
- F1.6: compared all 223 unique manifest IDs with all 223 adopted index IDs: exact equality. 71 explicit 11-Dec deferrals. No unfinished run/member assigned M1. All 192 M1 reference occurrences (118 distinct file/title pairs) found by title in exact CI successful test lines. Title match alone does not prove the claimed invariant runs at every required point. The intermediate held-state defect already reproduced above means the coverage claim must not be treated as sufficient for done-line 1(a).

### Further review of corrections, bounded static evidence

- F1.3: `ledger-fold.ts:447–488` now checks desk admission/batch/receipt relations both ways, limits open-message exception to tap alone and separately restricts B20 refusals. `checks.ts:214–225,260–288` checks named character/credential, one-character audience, declarations and correction fiction as well as entry fields; `writer.ts:410–413` and `opening.ts:420–439` bind request-field comparison to both boundaries. `messages.ts` and `steward.ts` defer decisions to selected writer turns and share refusal paths. The skip on an absent request field was expressly disclosed in the prior task review N2 because an earlier oracle vector omits character; do not count it as a newly reproduced engine defect without a lawful full scenario. The optional reverse registry lookup must be composed consistently in M2 (prior N1). `test/oracles/ledger-invariants.ts:164–205` independently enforces the M1 atomic shape; does not accept M3's unbuilt B9 staged tap.
- F1.5/G7: read all five new real-engine mutant controls and their named checks. X2: same token refused then erroneously granted without receipt. X4 and X5: completed failure/interruption changed at reconstruction, erroneous starts recorded. X12: stale submission accepted. X16: steward told granted but no durable grant. They exercise actual RequestDesk/openEngine/Occasions/steward and compare sound controls, with exact CI titles present. X3, X6, X15 R remain on the reference until M3 by explicit ruling; no expansion recommended.
- B12 and B21: the message matrix compares the simulated persistent journal/answer sequence against the reference and faults store/phase and copy-port boundaries (`m1-crash-message.test.ts:91–126,273–277,310–426`). The real Node A73 test separately kills after durable B12 before anchor, checks actual journal and copy bytes, and verifies recovery's first publication is preceded by the owed anchor. This is distinct evidence, not proof of physical power loss. Earlier S4 direct serve question: A72 requires the owner to stop a killed engine; writer's onKill contract says so. A direct-serve kill without a desk worker should not be declared a new defect on the basis of RequestDesk's internal flag alone; evaluate actual owner shutdown.
- P7-I11/S6 remains the demonstrated blocking candidate from the immediately preceding executable checkpoint: a wrong settled held state at an intermediate restart passes the shared hook, the same terminal corruption fails. Done-line 1(a) explicitly requires the hook after each restart. Small correction is to trigger the existing held check on a completed, settled reopening (not before administrative report nor during an in-flight write); preserve terminal check. Do not revive per-member apparatus. `held-state.ts`'s held view covers occasions, waits, notices; request-token state and any remaining M1 held views need assessing against the existing checkRebuild path and done line. No additional formal finding from this continuation yet. The earlier notes' real Node 26 reproduction is stronger evidence than the static inspection here.

### Outstanding and execution limitation

No final report or approval. This environment is still Node 22.16.0, DNS for GitHub Git fetch fails, no executable checkout/dependency install. The intervening executable review checkpoint reports Node 26 typecheck passed and suite/gate/closure/whole sweeps started but records no completion yet. Do not claim completion from a running or unreported suite. Resume with those exact-revision independent results and complete remaining delta/spec/probes and verdict; do not rerun sufficient already recorded independent evidence. No engine/acceptance/scope changes. Claim stays with Sol, no round consumed.

## Executable Chat takeover at `e073bf622ced7999ed33946f2a2183af7496b5b7`

The isolated review worktree is at the full frozen revision, with Node 26.14.0. The previous Sol runtime limitation is resolved for this checkout. Re-running the three-life probe above gave both accepted controls (sound and corrupt intermediate life) and the expected P7-I11 rejection when the terminal life was corrupted.

A second real-engine probe used an actual RequestDesk and steward release at a missing occasion, obtaining `release-pending` in a ledger-only refusal. The control changed no held state. The mutant added an owed occasion in the live engine after the refusal committed but before its reply left the transport. The captured live view and the rebuilt view differed at that point. Both runs passed the shared hook and reopened normally after a supervisor cut. `test/oracles/m1-run-invariants.ts:49–54` passes two calls to `unmoved` into the comparison, and `test/support/held-state.ts:25–30` implements both calls by rebuilding from commits alone. The subsequent restart removes the volatile difference before the terminal held check. This is the held-state part of done-line 1(a), separate from deferred general refusal conformance.

Exact controls and the complete sweep suite were started on the pinned tree. The controls are independent of the CI results previously recorded. No engine code, milestones, or rule text changed. No verdict yet in this checkpoint.

Reproduce the refusal check by placing this at the candidate root as `review-held-refusal.ts` and running `node --import ./test/support/durability-opt-in.ts review-held-refusal.ts`.

```ts
import assert from 'node:assert/strict';
import { openEngine, type Life } from './src/core/engine-opening.ts';
import { MemoryStore } from './src/core/testing/memory-store.ts';
import { RequestDesk } from './src/core/requests.ts';
import { stewardOperations } from './src/core/steward.ts';
import type { Item } from './src/core/order.ts';
import { Harness } from './test/support/harness.ts';
import { heldBy } from './test/support/held-state.ts';
import { GENESIS, PASS, RELEASE, options } from './test/support/opening-recovery-fixture.ts';
import { schemas } from './test/support/steward-forcing-fixture.ts';

async function run(corrupt: boolean) {
  const store = new MemoryStore(GENESIS);
  const arrival = { kind: 'request', sender: { party: 'steward', campaign: 'opening-test' },
    generation: 1, token: 'review-refusal-held-0001', operation: 'release', payload: '{"occasion":"none"}' } as const;
  const report = { kind: 'exited', run: { key: PASS, n: 1, life: 1 }, code: 0 } as const;
  const reopened: number[] = [];
  let sawRefusal = false;
  const harness = new Harness({
    store, openings: { release: () => RELEASE },
    schedule: { start: 1000, until: 100, seed: '1', latency: [1], ties: ['store', 'time', 'input'],
      inputs: [{ kind: 'arrival', at: 20, arrival }, { kind: 'report', at: 50, report }], faults: [] },
    decide: boundary => boundary.class === 'supervisor' ? { killed: true, present: false, down: 0 } : 'go',
    engine: async ports => {
      let life: Life<Item>;
      const desk = new RequestDesk({
        writer: { request: (decide, occasion) => life.request(decide, occasion) },
        generation: () => 1,
        operations: stewardOperations({ schemas, occasions: () => life.occasions, notices: () => life.notices,
          written: () => '2026-12-08T07:00:00Z' }),
      });
      life = await openEngine(options(ports.store, ports.clock, ports.clock, {
        requests: desk,
        onPhase: phase => ports.opening(phase === 2 ? 'rebuilt' : 'phase 2 ended'),
      }));
      const held = heldBy(() => life);
      ports.held(held);
      ports.supervisor.onReport(() => {});
      ports.transport.serve({ connected() {}, async arrive(a) {
        assert.equal(a.kind, 'request');
        const before = await ports.store.commits(1, (await ports.store.head()).commit);
        assert.deepEqual(held.live(before), held.rebuilt(before));
        const answer = await desk.request(a);
        assert.equal(answer.kind, 'reply');
        assert.equal(JSON.parse(answer.body).answer, 'refused');
        if (corrupt) life.occasions.owe(PASS, 'the pass', 1);
        const after = await ports.store.commits(1, (await ports.store.head()).commit);
        assert.equal(after.length, before.length + 1);
        assert.equal(after.at(-1)?.entries.length, 0);
        if (corrupt) assert.notDeepEqual(held.live(after), held.rebuilt(after));
        assert.deepEqual(held.unmoved(before), held.unmoved(after));
        sawRefusal = true;
        return answer;
      } });
      ports.opening('open');
      reopened.push(life.opened.life);
    },
  });
  await harness.run();
  assert.equal(sawRefusal, true);
  assert.deepEqual(reopened, [1, 2]);
  console.log({ corrupt, sawRefusal, reopened, hook: 'accepted' });
}
await run(false);
await run(true);
```
