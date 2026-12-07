// Opening a book, phases 2 and 3 (src/core/recovery.ts), on made-up staged operations: the store is the
// list of what each commit wrote, durable the instant it is begun unless a fault refuses it. Each life
// reads only that list to find what is owed (as owed.ts reads the real store), so a restart can show that
// nothing is written twice (P8-L5). The `next`'s real stages, fights' steps and the opening's turn are M3's.
import { deepStrictEqual, equal, ok, rejects } from 'node:assert/strict';
import { test } from 'node:test';
import { WriterLoop } from '../../src/core/loop.ts';
import type { Dependency, Item } from '../../src/core/order.ts';
import type { Begun, Owing } from '../../src/core/owed.ts';
import type { WakeUps } from '../../src/core/ports/clock.ts';
import { openBook, recover, type RecoveryOptions } from '../../src/core/recovery.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { readFileSync } from 'node:fs';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { requestDigest, type Sender } from '../../src/core/ledger.ts';
import { buildRelease, checkStore, openPhase1, type Bundle } from '../../src/core/opening.ts';
import { begunAtOpening, owing } from '../../src/core/owed.ts';
import { WriteFailed, type CommitPlan, type Head } from '../../src/core/ports/store.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter, EngineFault, WriterKilled } from '../../src/core/writer.ts';

type Labelled = Item & { readonly label: string };

class QuietWakeUps implements WakeUps {
  readonly #clock: FakeClock;
  constructor(clock: FakeClock) {
    this.#clock = clock;
  }
  arm(at: number): Promise<void> {
    return this.#clock.arm(at);
  }
  disarm(): Promise<void> {
    return this.#clock.disarm();
  }
  onWake(): void {}
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

/** The store: what each commit wrote, in order, with a fault plan refusing chosen writes once each. */
class Store {
  readonly commits: string[] = [];
  /** Labels whose first write fails, and how. */
  readonly refuse = new Map<string, () => Error>();
  write(label: string): Promise<void> {
    const fault = this.refuse.get(label);
    if (fault !== undefined) {
      this.refuse.delete(label);
      return Promise.reject(fault());
    }
    this.commits.push(label);
    return Promise.resolve();
  }
  has(label: string): boolean {
    return this.commits.includes(label);
  }
}

const at = (commit: number) => ({ commit, at: 0, n: 0 });

/**
 * One life of the campaign: phase 1's administrative commit, then what the store owes, read from it alone:
 * an open `next` (its head written, its end not) that waits for the occasion `answer` (its run's batch not
 * yet written), a begun step, a correction, an unrelated glance's due timer, an owed pass and a delivery.
 */
function life(store: Store, served: string[]): RecoveryOptions<Labelled> {
  const clock = new FakeClock(0);
  const loop = new WriterLoop<Labelled>({
    clock,
    wakeUps: new QuietWakeUps(clock),
    serve: async (item) => {
      served.push(item.label);
      await store.write(item.label);
    },
  });
  store.commits.push('opening');
  const nextOpen = store.has('next-head') && !store.has('next-end');
  const stepOpen = store.has('step-begun') && !store.has('step-end');
  const corrected = store.has('correction') || !store.has('release-changed');
  const items: Labelled[] = [];
  // The open next's dependency: an owed run of `answer`, its packet's cutoff as first fixed.
  if (!store.has('answer-run')) items.push({ kind: 'owed', at: 0, entry: 2, occasion: 'answer', label: 'answer-run' });
  // An unrelated glance's wait, due: settled *waiting* only in phase 3.
  if (!store.has('glance-waiting')) items.push({ kind: 'timer', at: 0, position: at(1), wait: 'glance', label: 'glance-waiting' });
  // The pass, owed, and a message delivered: phase 3's.
  if (!store.has('pass-run')) items.push({ kind: 'owed', at: 0, entry: 1, occasion: 'pass', label: 'pass-run' });
  items.push({ kind: 'delivery', at: 0, arrival: 1, label: 'said' });
  // An administrative record, taken whatever the hold.
  items.push({ kind: 'delivery', at: 0, arrival: 0, administrative: true, label: 'notice' });
  const deps = (): Dependency[] => [{ occasion: 'answer', ended: store.has('answer-run') }];
  const begun: Begun[] = stepOpen ? [{ kind: 'step', token: 'step-1', admission: at(3) }] : [];
  const owing: Owing = {
    ...(nextOpen ? { next: { token: 'next-1', admission: at(2) } } : {}),
    begun,
    ...(corrected ? {} : { correction: { release: 'r2', from: 'r1' } }),
    notices: [],
  };
  return {
    owing,
    loop,
    next: {
      dependencies: () => deps(),
      async finish(token, hold) {
        equal(token, 'next-1');
        // Waits where it would have waited: until its dependency's batch is written.
        while (!store.has('answer-run')) {
          await loop.whenIdle();
          if (loop.stopped) throw new EngineFault('the loop stopped');
          await settle();
        }
        hold(deps());
        await store.write('next-end');
      },
    },
    begun: {
      dependencies: () => [],
      finish: async (b) => {
        equal(b.token, 'step-1');
        await store.write('step-end');
      },
    },
    correct: async (c) => {
      deepStrictEqual(c, { release: 'r2', from: 'r1' });
      await store.write('correction');
    },
    items,
  };
}

const before = ['next-head', 'step-begun', 'release-changed'];

test('phase 2 finishes the open next, holding the writer for its dependency, then the rest begun; phase 3 writes the correction first', async () => {
  const store = new Store();
  store.commits.push(...before);
  const served: string[] = [];
  const phases: number[] = [];
  const options = life(store, served);
  // Every item is given as phase 2 begins: the hold keeps all but the dependency and the administrative record.
  const recovered = await recover({ ...options, onPhase: (p) => phases.push(p) });
  deepStrictEqual(recovered, { phase: 3 });
  await options.loop.whenIdle();
  await settle();
  deepStrictEqual(phases, [2, 3]);
  deepStrictEqual(store.commits, [
    ...before,
    'opening',
    // Taken under the hold as it was given at the start of phase 2: the administrative record and the dependency.
    'notice',
    'answer-run',
    'next-end',
    'step-end',
    // The first commit of phase 3.
    'correction',
    // Then section 8's rule: owed occasions by entry, timers, deliveries.
    'pass-run',
    'glance-waiting',
    'said',
  ]);
});

test('with nothing begun, phase 3 starts at once: the correction first, then the loop takes everything', async () => {
  const store = new Store();
  store.commits.push('release-changed', 'answer-run');
  const options = life(store, []);
  const phases: number[] = [];
  deepStrictEqual(await recover({ ...options, onPhase: (p) => phases.push(p) }), { phase: 3 });
  deepStrictEqual(phases, [2, 3]);
  await options.loop.whenIdle();
  await settle();
  // The administrative record is taken under the hold; the correction is still phase 3's first commit.
  deepStrictEqual(store.commits, ['release-changed', 'answer-run', 'opening', 'notice', 'correction', 'pass-run', 'glance-waiting', 'said']);
});

for (const [failing, how] of [
  ['answer-run', 'the dependency (the loop stops)'],
  ['next-end', "the next's end"],
  ['step-end', 'the begun step'],
  ['correction', 'the correction'],
] as const) {
  test(`P8-L5: a failed write of ${how} in the opening sends it back to phase 1, and nothing is written twice`, async () => {
    const store = new Store();
    store.commits.push(...before);
    store.refuse.set(failing, () => new EngineFault(`commit refused: ${failing}`));
    const lives: RecoveryOptions<Labelled>[] = [];
    const { openings } = await openBook(async () => {
      const options = life(store, []);
      lives.push(options);
      return options;
    });
    equal(openings, 2);
    const last = lives.at(-1)!;
    await last.loop.whenIdle();
    await settle();
    const work = store.commits.filter((c) => c !== 'opening' && c !== 'notice' && c !== 'said');
    // Each piece of work exactly once, in section 9's order, whichever life wrote it.
    deepStrictEqual(work, [...before, 'answer-run', 'next-end', 'step-end', 'correction', 'pass-run', 'glance-waiting']);
    equal(store.commits.filter((c) => c === 'opening').length, 2);
    // Phase 3's own items were not taken by the failed life.
    const firstOpening = store.commits.indexOf('opening');
    const secondOpening = store.commits.lastIndexOf('opening');
    ok(!store.commits.slice(firstOpening, secondOpening).includes('pass-run'));
    ok(!store.commits.slice(firstOpening, secondOpening).includes('glance-waiting'));
  });
}

test('a write whose outcome is unknown stops the engine instead of reopening in this process (A72)', async () => {
  const store = new Store();
  store.commits.push(...before);
  store.refuse.set('next-end', () => new WriterKilled('the store went away'));
  await rejects(openBook(async () => life(store, [])), WriterKilled);
  equal(store.commits.filter((c) => c === 'opening').length, 1);
});

test('an opening that fails every time is a fault, not a loop without end', async () => {
  const store = new Store();
  store.commits.push(...before);
  const options = (): RecoveryOptions<Labelled> => {
    store.refuse.set('next-end', () => new EngineFault('refused again'));
    return life(store, []);
  };
  await rejects(openBook(async () => options(), 3), (e: unknown) => e instanceof EngineFault && /opened 3 times/.test(e.message));
  equal(store.commits.filter((c) => c === 'opening').length, 3);
});

test('something begun with no stages to finish it is refused, not skipped', async () => {
  const store = new Store();
  store.commits.push(...before);
  const { owing, loop } = life(store, []);
  await rejects(recover({ owing, loop }), (e: unknown) => e instanceof RangeError && /open next/.test(e.message));
  const owingStep: Owing = { begun: [{ kind: 'turn', token: 't', admission: at(4) }], notices: [] };
  await rejects(recover({ owing: owingStep, loop }), (e: unknown) => e instanceof RangeError && /begun turn t/.test(e.message));
});

// Through the engine's own store, writer, phase 1 and owed reading: the open next's end and the release's
// correction are real commits, and a known failed write of the end sends the opening back to phase 1.
const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const [A, B, C] = ['aa', 'bb', 'cc'].map((x) => x.repeat(32)) as [string, string, string];
const WRITTEN = '2026-12-07T12:00:00Z';
const DAY = { day: '1495-09-16' };
const NEXT = 'narr-next-00000001';
const nextRequest = { verb: 'next', fields: { to: { place: 'the press' }, company: [], unentered: 'none' } };
const narrator: Sender = { party: 'narrator', campaign: 'p05' };

/** A memory store that refuses the next commit it is handed, knowing it wrote nothing (`WriteFailed`). */
class Refusing extends MemoryStore {
  refuse = false;
  override commit(plan: CommitPlan): Promise<Head> {
    if (this.refuse) {
      this.refuse = false;
      return Promise.reject(new WriteFailed('disk full'));
    }
    return super.commit(plan);
  }
}

test('through the engine: phase 2 writes the open next\'s end, phase 3 the correction first; a failed end reopens from phase 1, and nothing is written twice', async () => {
  const store = new Refusing(canonicalJson({ campaign: 'an opening that finishes a next' }));
  const knowledge = { characterOf: () => undefined, readerOf: () => ({ role: 'narrator' }) as const, readOptions: () => ({}) };
  const release = buildRelease(schemas, knowledge);
  const bundle = (current: string): Bundle => ({ current, release: (id) => ([A, B, C].includes(id) ? release : undefined) });
  const owedOptions = { changesViews: (from: string, to: string) => from === A && to === B };
  const begun = begunAtOpening(owedOptions);
  const writerOf = () => BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  const releases: string[] = [];
  const life = async (current: string): Promise<RecoveryOptions<Labelled>> => {
    const writer = await writerOf();
    const opened = await openPhase1({ store, writer, bundle: bundle(current), begun, campaign: 'p05', written: WRITTEN });
    releases.push(opened.release);
    // What is owed is read from the store as phase 1 left it: its own opening names the release whose
    // correction may now be owed, and its own notices are to send.
    const checked = await checkStore(store, bundle(current));
    const clock = new FakeClock(0);
    const loop = new WriterLoop<Labelled>({ clock, wakeUps: new QuietWakeUps(clock), serve: async () => undefined });
    return {
      owing: owing(checked.fold.state, checked, owedOptions),
      loop,
      next: {
        dependencies: () => [],
        async finish(token) {
          const headSeq = checked.entries.find((e) => e.kind === 'call')!.seq;
          const seq = writer.head.chain.seq + 1;
          await writer.write({
            entries: [{ kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: DAY, answers: headSeq,
              payload: { verb: 'next', part: 'block', fields: { day: { feast: 'St Cornelius', kind: 'a working day', hour: 'terce', weather: 'dry' }, place: 'the press' } } }],
            request: token, written: WRITTEN,
            records: [{ kind: 'receipt', token, generation: 1, as_of: seq, answer: 'wrote', batches: [headSeq, seq] }],
          });
        },
      },
      correct: async (c) => {
        await writer.write({
          entries: [{ kind: 'correction', writer: 'steward', class: 'patent', audience: { none: true }, fiction: DAY,
            payload: { does: 'release', release: c.release, concerns: [], speaks_of: DAY, text: 'New rules.' } }],
          written: WRITTEN,
        });
      },
    };
  };
  deepStrictEqual(await recover(await life(A)), { phase: 3 });   // commit 1: a new campaign, nothing owed
  deepStrictEqual(await recover(await life(B)), { phase: 3 });   // commit 2: B installed, nothing begun; commit 3, its correction
  const kindsOf = async (from: number) => (await store.commits(from, (await store.head()).commit)).map((c) =>
    [...c.entries.map((e) => (JSON.parse(e.text) as { kind: string }).kind), ...c.records.map((r) => (JSON.parse(r.text) as { kind: string }).kind)].join(','));
  deepStrictEqual(await kindsOf(1), ['opening', 'opening', 'correction']);
  const before = (await store.head()).commit;
  // Now a next's head, and its end not: begun.
  const w = await writerOf();
  await w.write({
    entries: [{ kind: 'call', writer: 'narrator', class: 'sealed', audience: { none: true }, fiction: DAY, key: ['z1', 'next', 0], payload: nextRequest }],
    request: NEXT, written: WRITTEN,
    records: [{ kind: 'admission', token: NEXT, sender: narrator, generation: 1, operation: 'next', digest: requestDigest('next', nextRequest), request: nextRequest }],
  });
  let lives = 0;
  const { openings } = await openBook(async () => {
    const options = await life(C);
    if (++lives === 1) store.refuse = true;     // the first life's end is refused, knowing nothing was written
    return options;
  });
  equal(openings, 2);
  deepStrictEqual(releases, [A, B, B, B]);           // begun: each opening names B again, not C
  // The refused end wrote nothing; the second life wrote it once. No correction is owed again.
  deepStrictEqual(await kindsOf(before + 1), ['call,admission', 'opening', 'opening', 'return,receipt']);
  // Finished: nothing begun, so the bundle's release is installed, and nothing is owed.
  const last = await life(C);
  deepStrictEqual(last.owing, { begun: [], notices: [] });
  deepStrictEqual(releases.at(-1), C);
});
