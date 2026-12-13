import { readFileSync } from 'node:fs';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { openEngine, type EngineOpening } from '../../src/core/engine-opening.ts';
import type { Item } from '../../src/core/order.ts';
import { buildRelease, type Bundle } from '../../src/core/opening.ts';
import type { Store, StoredCommit } from '../../src/core/ports/store.ts';
import type { Sender } from '../../src/core/ports/transport.ts';
import { requestDigest, type RecordDraft } from '../../src/core/ledger.ts';
import type { OperationHandler } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { glanceToken, isGlance, occasion, type Fixture } from '../oracles/opening-recovery-vectors.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const RELEASE = 'ab'.repeat(32);
const DAY = { day: '1495-09-16' };
const GENESIS = canonicalJson({ campaign: 'opening-test' });
const PASS = canonicalJson(['pass', 'summer']);
/** Section 7: a run's deadline is five minutes after its start. */
const RUN_MINUTES = 5;
const knowledge = { characterOf: () => undefined, readerOf: () => ({ role: 'narrator' }) as const, readOptions: () => ({}) };
const bundle: Bundle = { current: RELEASE, release: ((r) => (id: string) => (id === RELEASE ? r : undefined))(buildRelease(schemas, knowledge)) };

const shown = (text: string): EntryDraft => ({ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text } });
/** The finding's entry, as its writer is given it. */
const shownEntry = canonicalJson(shown('finding') as unknown as Json);

function options(store: Store, clock: EngineOpening<Item>['clock'], wakeUps: EngineOpening<Item>['wakeUps'], more: Partial<EngineOpening<Item>> = {}): EngineOpening<Item> {
  return {
    store, schemas, secrets: conformanceSecrets(), clock, wakeUps, bundle,
    owed: { changesViews: () => false }, campaign: 'opening-test', written: () => '2026-12-08T07:00:00Z',
    correction: () => { throw new RangeError('no release correction is owed here'); },
    // The pass is owed by the fixture's one entry, its cutoff (the triggers are M3's).
    source: () => 1,
    damaged: { generation: 1, report: (n) => `opening-test-log-1@${n}`, send: (n) => { throw new Error(`a whole store reported damaged: ${JSON.stringify(n)}`); } },
    ...more,
  };
}

/** The fixture's book before the fault, written by the engine itself outside the harness: its prefix, in real records. */
async function seed(f: Fixture): Promise<MemoryStore> {
  const store = new MemoryStore(GENESIS);
  // The finding fixture's glance is not yet due when the harness's engine opens: its finding settles it.
  const clock = new FakeClock(Date.parse(f === 'glance-finding' ? '2026-12-08T06:59:30Z' : '2026-12-08T06:00:00Z'));
  const wakeUps = { arm: (at: number) => clock.arm(at), disarm: () => clock.disarm(), onWake: () => {} };
  const life = await openEngine(options(store, clock, wakeUps));
  if (f === 'pass') {
    await life.write({ entries: [shown('owed-pass')] });
    // The pass falls due on that entry and its first run starts: running when the engine dies (the fixture's fault).
    life.occasions.owe(PASS, 'the pass', 1);
    await life.write({ records: life.occasions.starting(PASS, 1, life.opened.life, clock.now())! });
  }
  if (isGlance(f)) {
    // Ruling #27's glance, admitted and waiting on its own step when the engine dies. In the timer fixture its wait's
    // deadline (WAIT_MS) is long past when the harness's engine opens an hour later, so that opening settles it by
    // its timer. In the finding fixture it waits on the occasion whose finding settles it (M1.18oh): its step is that
    // occasion's source (cutoff 1), and the occasion's first run is running when the engine dies.
    const admission: RecordDraft = { kind: 'admission', token: glanceToken, sender: NARRATOR, generation: 1, operation: GLANCE_OPERATION, digest: requestDigest(GLANCE_OPERATION, {}), request: {} };
    await life.write({ entries: [shown('waiting-step')], request: glanceToken, records: [admission], wait: { token: glanceToken, occasion: f === 'glance-finding' ? FINDING : GLANCE_OCCASION } });
    if (f === 'glance-finding') {
      life.occasions.owe(FINDING, 'the pass', 1);
      await life.write({ records: life.occasions.starting(FINDING, 1, life.opened.life, clock.now())! });
    }
  }
  await life.loop.whenIdle();
  life.loop.halt(new Error('the seed is written'));
  return store;
}

/** The glance's sender, as M1.18og's resend names it, and its operation: Part 8's for a glance (the oracle's toy names it `glance`). */
const NARRATOR: Sender = { party: 'narrator', campaign: 'opening-test' };
const GLANCE_OPERATION = 'call';
/** What the timer fixture's glance waits on: an occasion that finds nothing here, so its timer settles it. */
const GLANCE_OCCASION = 'exam-1';
/** The finding fixture's occasion, keyed as M1.18og names it, so its runs' submission tokens are the oracle's own. */
const FINDING = occasion('glance-finding');
/** The preparer, as the harness authenticates it. */
const PREPARER: Sender = { party: 'preparer', campaign: 'opening-test' };
/**
 * The glance's operation on the engine's request desk. Its reply is Part 2's (M2 and M3); this one renders the receipt's
 * answer and its batches and refers, by seq. Nothing serves it afresh: the fixture admitted it before the fault.
 */
const glanceOperation: OperationHandler = {
  serve: () => Promise.reject(new Error('the glance was admitted before the fault: nothing serves it afresh')),
  render: (r) => canonicalJson({ answer: r.answer, batches: [...(r.batches ?? [])], refers: [...(r.refers ?? [])] }),
};

const parse = (c: StoredCommit): Record<string, unknown>[] => c.records.map((r) => JSON.parse(r.text) as Record<string, unknown>);

export { RELEASE, DAY, GENESIS, PASS, RUN_MINUTES, shown, shownEntry, options, seed, NARRATOR, GLANCE_OPERATION, GLANCE_OCCASION, FINDING, PREPARER, glanceOperation, parse };
