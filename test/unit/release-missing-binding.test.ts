// M1.20b: M1.AMVo's missing-release case (P8-L2; `test/oracles/release-missing-vectors.ts`) bound to `openEngine` on a
// real store (Part 8, section 9, step 1, and section 44; A74; Part 11, section 7 and pin 3).
//
// The store is built by the engine itself: an opening under the oracle's earlier release, then one under the release the
// oracle calls missing, so its latest *opening* record, in commit 2, names a release the oracle's first two bundles
// don't carry. Each of the oracle's attempts is then an opening by `openEngine` under the attempt's bundle. What the
// oracle is told is observed at the engine's own boundaries, never reconstructed from an error or the expected result:
// - `check`: each use of a release's check boundaries (its chain reader, ledger fold, batch and receipt checks), named by
//   the release whose object it was, until the opening's first write: step 2's checks. The engine reads the store again
//   once phase 1 has written, under the release it then runs, and that is phase 3's reading, not step 2's.
// - `commit`: each commit the store was asked for, read back as the store holds it.
// - `send`: each notice the engine gives `damaged.send` (outside the store) and each it gives `sendNotice` (a ledger
//   notice, sent once its raising commit is durable), to the steward.
// - `projection`: each request the engine hands the platform to send (`onRunStarted`, `packet`).
// - `admission`: the request desk seeded or told of a commit (`requests`), which only an opened life does.
// The refusal's code is the engine's error's own status.
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { openEngine, type EngineOpening } from '../../src/core/engine-opening.ts';
import { buildRelease, ReleaseMissing, StoreDamaged, type Bundle, type ReleaseChecks } from '../../src/core/opening.ts';
import type { Item } from '../../src/core/order.ts';
import type { WakeUps } from '../../src/core/ports/clock.ts';
import type { CommitPlan, Head } from '../../src/core/ports/store.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import {
  checkReleaseMissing,
  earlier,
  initial,
  missing,
  missingReleaseNotice,
  type Bundle as OracleBundle,
  type Commit,
  type Handle,
  type OpeningUnderTest,
} from '../oracles/release-missing-vectors.ts';
import { checkRefusedOpening, type OpeningRefusalObservation } from '../oracles/durability-invariants.ts';
import { observeRefusedOpening } from '../support/refused-opening.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const knowledge = { characterOf: () => undefined, readerOf: () => ({ role: 'narrator' }) as const, readOptions: () => ({}) };
const base = buildRelease(schemas, knowledge);
const WRITTEN = '2026-12-09T01:00:00Z';
const DAY = { day: '1495-09-16' };
const shown = (text: string): EntryDraft => ({ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text } });

/** Where the engine's boundaries are reported: the oracle's handle once an attempt runs; nowhere while the store is built. */
let handle: Handle | undefined;
let written = false;

/** A release's own check boundaries, each use reported as a check under that release, until the opening's first write. */
type RefusalRecorder = Awaited<ReturnType<typeof observeRefusedOpening>>;

function instrumented(id: string, evidence?: RefusalRecorder): ReleaseChecks {
  const use = (): void => {
    if (!written) {
      evidence?.mark('check');
      handle?.check(id);
    }
  };
  return {
    schemas: base.schemas,
    chain: (genesis) => { use(); return base.chain(genesis); },
    fold: () => { use(); return base.fold(); },
    checks: {
      batches: (reading) => { use(); return base.checks.batches(reading); },
      receipts: (reading) => { use(); return base.checks.receipts(reading); },
    },
  };
}

/** A memory store reporting each commit, as it holds it, to the oracle's handle. */
class Observed extends MemoryStore {
  attempt: (() => void) | undefined;
  override async commit(plan: CommitPlan): Promise<Head> {
    this.attempt?.();
    written = true;
    const head = await super.commit(plan);
    const [held] = await this.commits(plan.commit, plan.commit);
    const records = held!.records.map((r, n) => ({ ...(JSON.parse(r.text) as { kind: string }), position: { commit: held!.commit, at: 0, n } }));
    await handle?.commit({ commit: held!.commit, entries: held!.entries.map((e) => JSON.parse(e.text) as unknown), records });
    return head;
  }
}

class Wake implements WakeUps {
  readonly #clock: FakeClock;
  constructor(clock: FakeClock) { this.#clock = clock; }
  arm(at: number): Promise<void> { return this.#clock.arm(at); }
  disarm(): Promise<void> { return this.#clock.disarm(); }
  onWake(): void {}
}
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

/** One opening by the engine under `b`, its life ended once it is idle. The handle's identity stands for the platform's. */
async function open(store: Observed, clock: FakeClock, b: OracleBundle,
    h: { readonly campaign: string; readonly generation: number; report(n: number): string },
    evidence?: RefusalRecorder): Promise<{ refused?: string }> {
  written = false;
  const releases = new Map(b.carries.map((id) => [id, instrumented(id, evidence)]));
  const bundle: Bundle = { current: b.current, release: (id) => releases.get(id) };
  const steward = (channel: 'outside-store' | 'ledger') => (body: unknown): void => {
    if (channel === 'outside-store') evidence?.notice('steward', body);
    else evidence?.mark('ledger-notice');
    handle?.send('steward', channel, body);
  };
  store.attempt = () => evidence?.mark('write');
  const options: EngineOpening<Item> = {
    store, schemas, secrets: conformanceSecrets(), clock, wakeUps: new Wake(clock), bundle,
    empty: () => shown('The empty commit.'),
    owed: { changesViews: () => false },
    campaign: h.campaign, written: () => WRITTEN, source: (o) => o.asOf,
    correction: () => { throw new RangeError('no correction is owed: no release here changes views'); },
    damaged: { generation: h.generation, report: (n) => h.report(n), send: steward('outside-store') },
    sendNotice: (raised) => steward('ledger')(raised),
    onRunStarted: () => { evidence?.mark('projection'); handle?.projection(); },
    packet: () => { evidence?.mark('projection'); handle?.projection(); return ''; },
    onPhase: () => evidence?.mark('phase'),
    requests: {
      seed: () => { evidence?.mark('admission'); handle?.admission(); },
      observe: () => { evidence?.mark('admission'); handle?.admission(); },
    },
  };
  try {
    const life = await openEngine(options);
    await life.loop.whenIdle();
    life.loop.halt(new Error('the process ends'));
    await settle();
    return {};
  } catch (error) {
    if (error instanceof ReleaseMissing) return { refused: error.status };
    if (error instanceof StoreDamaged) return { refused: error.status };
    throw error;
  } finally {
    store.attempt = undefined;
  }
}

/**
 * The oracle's initial store, built by the engine: its two openings, each under a bundle whose current release is the
 * one the oracle's opening names. What the engine wrote is compared with the oracle's commits, record by record.
 */
async function build(identity: { readonly campaign: string; readonly generation: number; report(n: number): string }): Promise<{ store: Observed; clock: FakeClock }> {
  const store = new Observed(canonicalJson({ campaign: identity.campaign }));
  const clock = new FakeClock(Date.parse(WRITTEN));
  handle = undefined;
  for (const c of initial) {
    const release = String(c.records[0]!['release']);
    const result = await open(store, clock, { current: release, carries: [earlier, missing] }, identity);
    ok(result.refused === undefined, `the builder's opening under ${release}`);
  }
  const head = await store.head();
  const held = await store.commits(1, head.commit);
  const shape = (cs: readonly { commit: number; records: readonly { kind: string; [k: string]: unknown }[] }[]): unknown =>
    cs.map((c) => ({ commit: c.commit, records: c.records.map((r) => [r.kind, r['life'], r['release']]) }));
  ok(
    canonicalJson(shape(held.map((c) => ({ commit: c.commit, records: c.records.map((r) => JSON.parse(r.text) as { kind: string }) }))) as never)
      === canonicalJson(shape(initial as readonly Commit[]) as never),
    `the engine built the oracle's store: ${JSON.stringify(held.map((c) => c.records.map((r) => r.text)))}`,
  );
  return { store, clock };
}

/** What each attempt's boundaries reported, counted by kind: the binding's own check that its observers are live. */
type Counts = Record<'check' | 'commit' | 'send' | 'projection' | 'admission', number>;

/** The oracle's opening under test: each attempt, the engine's opening of the one real store built for it. */
async function engineUnderTest(attempts: Counts[], refused: OpeningRefusalObservation[]): Promise<OpeningUnderTest> {
  let built: { store: Observed; clock: FakeClock } | undefined;
  return async (h, b) => {
    built ??= await build(h);
    const n: Counts = { check: 0, commit: 0, send: 0, projection: 0, admission: 0 };
    attempts.push(n);
    handle = {
      ...h, genesis: () => h.genesis(), read: () => h.read(), report: (c) => h.report(c),
      check: (r) => { n.check++; h.check(r); },
      commit: async (c) => { n.commit++; await h.commit(c); },
      send: (to, channel, body) => { n.send++; h.send(to, channel, body); },
      projection: () => { n.projection++; h.projection(); },
      admission: () => { n.admission++; h.admission(); },
    };
    try {
      if (b.carries.includes(missing)) return await open(built.store, built.clock, b, h);
      const recorder = await observeRefusedOpening(built.store);
      const result = await open(built.store, built.clock, b, h, recorder);
      const seen = await recorder.finish(result.refused);
      checkRefusedOpening(seen, { status: 'release-missing', notices: [missingReleaseNotice()] });
      refused.push(seen);
      return result;
    } finally {
      handle = undefined;
    }
  };
}

test('M1.20b: the missing-release case (M1.AMVo, P8-L2) bound to openEngine on a real store', async () => {
  ok(missing !== earlier);
  const attempts: Counts[] = [];
  const refused: OpeningRefusalObservation[] = [];
  await checkReleaseMissing(await engineUnderTest(attempts, refused));
  // The oracle's three attempts: two refused, each telling the steward once; the third, with the release carried, opens.
  // Its checks, its commit and its admission were observed, so those observers are live, and silent on the refusals.
  strictEqual(attempts.length, 3);
  const [first, second, third] = attempts as [Counts, Counts, Counts];
  for (const refused of [first, second]) deepStrictEqual(refused, { check: 0, commit: 0, send: 1, projection: 0, admission: 0 });
  ok(third.check >= 4 && third.commit >= 1 && third.admission >= 1 && third.send === 0, `the opening observed: ${JSON.stringify(third)}`);
  strictEqual(refused.length, 2);
  const later = refused[1]!;
  deepStrictEqual(refused[0]!.after, later.before, 'retry acquires the same backing bytes');
  const expected = { status: 'release-missing', notices: [missingReleaseNotice()] } as const;
  throws(() => checkRefusedOpening({ ...later, events: [{ kind: 'check' }, ...later.events] }, expected),
    /P8-I2: refused opening performed an unowed action/);
  const notice = later.events[0]!;
  ok(notice.kind === 'outside-notice');
  throws(() => checkRefusedOpening({ ...later, events: [{ ...notice, body: { ...missingReleaseNotice(), release: earlier } }] }, expected),
    /P8-I1: outside notice differs/);
});
