// Opening a book, phases 2 and 3 (src/core/recovery.ts), on made-up staged operations: the store is the
// list of what each commit wrote, durable the instant it is begun unless a fault refuses it. Each life
// reads only that list to find what is owed (as owed.ts reads the real store), so a restart can show that
// nothing is written twice (P8-L5). The `next`'s real stages, fights' steps and the opening's turn are M3's.
import { deepStrictEqual, equal, ok, rejects, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { LoopStopped, WriterLoop } from '../../src/core/loop.ts';
import type { Dependency, Item } from '../../src/core/order.ts';
import type { Begun, Owing } from '../../src/core/owed.ts';
import type { WakeUps } from '../../src/core/ports/clock.ts';
import { openBook, recover, restarts, type RecoveryOptions } from '../../src/core/recovery.ts';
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
import { BookWriter, EngineFault, WriterClosed, WriterKilled } from '../../src/core/writer.ts';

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
  /** Labels whose writes take a while to be reported durable. */
  readonly slow = new Set<string>();
  /** Every write begun, in order, refused or not. */
  readonly begun: string[] = [];
  async write(label: string): Promise<void> {
    this.begun.push(label);
    const fault = this.refuse.get(label);
    if (fault !== undefined) {
      this.refuse.delete(label);
      throw fault();
    }
    if (this.slow.has(label)) await settle();
    this.commits.push(label);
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
function life(store: Store, served: string[], onStop: 'throws' | 'returns' = 'throws'): RecoveryOptions<Labelled> {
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
      async finish(token, hold, guard) {
        equal(token, 'next-1');
        // Waits where it would have waited: until its dependency's batch is written.
        while (!store.has('answer-run')) {
          await loop.whenIdle();
          // A stage that sees the loop stopped gives up, naming why; or simply returns, leaving the opening to see it.
          if (loop.stopped) {
            if (onStop === 'throws') throw new LoopStopped('the dependency was not written', { cause: loop.stopReason });
            return;
          }
          await settle();
        }
        hold(deps());
        await guard(() => store.write('next-end'));
      },
    },
    begun: {
      dependencies: () => [],
      finish: async (b, _hold, guard) => {
        equal(b.token, 'step-1');
        await guard(() => store.write('step-end'));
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
  ok(loop.stopped, 'the refused opening\'s loop takes nothing more');
  const owingStep: Owing = { begun: [{ kind: 'turn', token: 't', admission: at(4) }], notices: [] };
  await rejects(recover({ owing: owingStep, loop: life(store, []).loop }), (e: unknown) => e instanceof RangeError && /begun turn t/.test(e.message));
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
        async finish(token, _hold, guard) {
          const headSeq = checked.entries.find((e) => e.kind === 'call')!.seq;
          const seq = writer.head.chain.seq + 1;
          await guard(() => writer.write({
            entries: [{ kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: DAY, answers: headSeq,
              payload: { verb: 'next', part: 'block', fields: { day: { feast: 'St Cornelius', kind: 'a working day', hour: 'terce', weather: 'dry' }, place: 'the press' } } }],
            request: token, written: WRITTEN,
            records: [{ kind: 'receipt', token, generation: 1, as_of: seq, answer: 'wrote', batches: [headSeq, seq] }],
          }));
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

// M1.18b-r0-F1: a dependency served through the loop whose write's outcome is unknown (A72) stops the engine: no
// second opening in this process, whether the stage sees the stopped loop and gives up or simply returns. A known
// failed write of the same dependency still opens again from phase 1, and writes nothing twice.
for (const onStop of ['throws', 'returns'] as const) {
  test(`M1.18b-r0-F1: a kill in a loop-served dependency propagates, with one opening (the stage ${onStop === 'throws' ? 'gives up' : 'returns'})`, async () => {
    const store = new Store();
    store.commits.push(...before);
    store.refuse.set('answer-run', () => new WriterKilled('the store went away mid-commit'));
    let lives = 0;
    await rejects(openBook(async () => { lives++; return life(store, [], onStop); }), WriterKilled);
    equal(lives, 1, 'no new phase 1 on the kill path');
    deepStrictEqual(store.commits, [...before, 'opening', 'notice'], 'nothing after the kill');
  });
  test(`M1.18b-r0-F1 control: a known failed write in a loop-served dependency opens again (the stage ${onStop === 'throws' ? 'gives up' : 'returns'})`, async () => {
    const store = new Store();
    store.commits.push(...before);
    store.refuse.set('answer-run', () => new EngineFault('commit refused'));
    const lives: RecoveryOptions<Labelled>[] = [];
    const { openings } = await openBook(async () => { const l = life(store, [], onStop); lives.push(l); return l; });
    equal(openings, 2);
    await lives.at(-1)!.loop.whenIdle();
    await settle();
    deepStrictEqual(store.commits.filter((c) => c !== 'opening' && c !== 'notice' && c !== 'said'),
      [...before, 'answer-run', 'next-end', 'step-end', 'correction', 'pass-run', 'glance-waiting']);
  });
}

test('M1.18b-r0-F1: only a known failed write restarts; WriterClosed only from a writer left to be reopened', () => {
  ok(restarts(new EngineFault('x')));
  ok(restarts(new LoopStopped('x', { cause: new EngineFault('x') })));
  ok(!restarts(new WriterKilled('x')));
  ok(!restarts(new LoopStopped('x', { cause: new WriterKilled('x') })));
  ok(restarts(new WriterClosed('x'), 'reopen'));
  ok(!restarts(new WriterClosed('x'), 'killed'));
  ok(!restarts(new WriterClosed('x')), 'a writer whose state is not known is not assumed reopenable');
  ok(!restarts(new RangeError('x')));
});

test('M1.18b-r0-F1: a writer closed after a kill is not mistaken for a known failed write', async () => {
  const store = new Store();
  store.commits.push(...before);
  const options = life(store, []);
  const writer = { state: 'killed' as const };
  const stages = options.next!;
  await rejects(recover({ ...options, writer, next: { ...stages, finish: async () => { throw new WriterClosed('the writer was killed'); } } }), WriterClosed);
  const again = life(store, []);
  deepStrictEqual(await recover({ ...again, writer: { state: 'reopen' }, next: { ...again.next!, finish: async () => { throw new WriterClosed('reopen first'); } } }),
    { restart: new WriterClosed('reopen first') });
});

// M1.18b-r0-F2: with nothing begun, an administrative write failing in phase 2 is still phase 2's failed write: the
// opening goes back to phase 1, never into phase 3, and the correction is not attempted by the failed life.
for (const correction of [false, true]) {
  test(`M1.18b-r0-F2: nothing begun, a failed administrative write in phase 2 reopens from phase 1 (${correction ? 'with' : 'no'} correction owed)`, async () => {
    const store = new Store();
    store.commits.push(...(correction ? ['release-changed'] : []), 'answer-run');
    store.refuse.set('notice', () => new EngineFault('commit refused'));
    const phases: number[][] = [];
    const corrections: number[] = [];
    const lives: RecoveryOptions<Labelled>[] = [];
    const { openings } = await openBook(async () => {
      const l = life(store, []);
      const n = lives.push(l);
      phases.push([]);
      return { ...l, onPhase: (p) => phases[n - 1]!.push(p), correct: async (c) => { await Promise.resolve(); corrections.push(n); await l.correct!(c); } };
    });
    equal(openings, 2);
    deepStrictEqual(phases, [[2], [2, 3]], 'the failed life never reached phase 3');
    deepStrictEqual(corrections, correction ? [2] : []);
    ok(lives[0]!.loop.stopped);
    await lives[1]!.loop.whenIdle();
    await settle();
    deepStrictEqual(store.commits.filter((c) => c !== 'opening'),
      [...(correction ? ['release-changed'] : []), 'answer-run', 'notice', ...(correction ? ['correction'] : []), 'pass-run', 'glance-waiting', 'said']);
  });
}

test('M1.18b-r0-F2: an administrative write in flight at the end of phase 2 is durable before the correction, and one arriving during the correction waits for it', async () => {
  const store = new Store();
  store.commits.push('release-changed', 'answer-run');
  store.slow.add('notice');
  const options = life(store, []);
  const recovered = await recover({
    ...options,
    correct: async (c) => {
      // An administrative record handed over while the correction is being written.
      options.loop.add({ kind: 'delivery', at: 0, arrival: 2, administrative: true, label: 'late-notice' });
      await settle();
      await options.correct!(c);
    },
  });
  deepStrictEqual(recovered, { phase: 3 });
  await options.loop.whenIdle();
  await settle();
  deepStrictEqual(store.commits, ['release-changed', 'answer-run', 'opening', 'notice', 'correction', 'pass-run', 'glance-waiting', 'said', 'late-notice']);
  deepStrictEqual(store.begun.slice(0, 2), ['notice', 'correction'], 'the correction was begun only once the administrative write was durable');
});

// M1.18b-r1-F1: a failed correction stops the failed life's loop with its own rejection before the writer is let
// go. An administrative record handed over during the correction is never served by that life, and no later
// failure (here, the record's write refused at once) can stand for the correction's.
for (const fault of ['known', 'unknown'] as const) {
  test(`M1.18b-r1-F1: a correction whose write ${fault === 'known' ? 'is known to have failed' : 'has an unknown outcome'}, with an administrative record arriving during it: no old-life serve, the original failure`, async () => {
    const store = new Store();
    store.commits.push('release-changed', 'answer-run');
    // Were the record taken in the failed life, its write would be refused at once, and that would be the failure seen.
    store.refuse.set('late-notice', () => new WriterClosed('the writer was killed'));
    const thrown = fault === 'known' ? new EngineFault('correction refused') : new WriterKilled('the store went away mid-correction');
    const served: string[][] = [];
    const lives: RecoveryOptions<Labelled>[] = [];
    const run = openBook(async () => {
      const log: string[] = [];
      served.push(log);
      const l = life(store, log);
      const n = lives.push(l);
      return {
        ...l,
        correct: async (c) => {
          l.loop.add({ kind: 'delivery', at: 0, arrival: 9, administrative: true, label: 'late-notice' });
          await Promise.resolve();
          if (n === 1) throw thrown;
          await l.correct!(c);
        },
      };
    });
    if (fault === 'known') {
      equal((await run).openings, 2);
    } else {
      await rejects(run, (e: unknown) => e === thrown, 'the correction\'s own WriterKilled, not a later failure');
      equal(lives.length, 1, 'no new phase 1 on the kill path');
    }
    await settle();
    ok(lives[0]!.loop.stopped);
    strictEqual(lives[0]!.loop.stopReason, thrown, 'the loop stopped with the correction\'s own rejection');
    ok(!served[0]!.includes('late-notice'), `the failed life served ${JSON.stringify(served[0])}`);
    if (fault === 'known') {
      await lives[1]!.loop.whenIdle();
      await settle();
      ok(!store.refuse.has('late-notice') && !store.commits.includes('late-notice'), 'the second life took it, and its refusal was the one write refused');
      deepStrictEqual(store.commits.filter((c) => c !== 'opening'), ['release-changed', 'answer-run', 'notice', 'notice', 'correction', 'pass-run', 'glance-waiting', 'said']);
    }
  });
}

test('M1.18b-r1-F1: a stage\'s own write has the writer alone and, failing, stops the loop before letting it go: an administrative record handed over during it is not served by that life', async () => {
  const store = new Store();
  store.commits.push(...before);
  const thrown = new WriterKilled('the store went away mid-end');
  const served: string[] = [];
  const l = life(store, served);
  const stages = l.next!;
  await rejects(recover({
    ...l,
    next: {
      ...stages,
      async finish(token, hold, guard) {
        while (!store.has('answer-run')) await settle();
        hold([]);
        await guard(async () => {
          l.loop.add({ kind: 'delivery', at: 0, arrival: 9, administrative: true, label: 'late-notice' });
          await Promise.resolve();
          throw thrown;
        }).catch(async (e: unknown) => {
          // The stage goes on a moment before giving up: the loop must take nothing meanwhile.
          await settle();
          throw e;
        });
      },
    },
  }), (e: unknown) => e === thrown);
  strictEqual(l.loop.stopReason, thrown);
  ok(!served.includes('late-notice'), JSON.stringify(served));
});
