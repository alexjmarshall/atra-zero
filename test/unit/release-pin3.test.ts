// M1.20c: Part 11's pin 3, as M1 can show it, on each adapter the build has (the memory store and the Node store).
// Part 8, section 9 (A74, B15, ruling #93): every bundle carries the releases its stores can name, chosen by the latest
// opening's record. Work begun under an old release, opened under a new bundle, finishes under the old release; the new
// release's correction comes at a later opening with nothing begun, as phase 3's first commit, changing nothing
// delivered earlier; a store naming a release the bundle lacks refuses to open, writing nothing.
//
// A `next` is M3's (this build's fold can't yet admit one), so it stands in as a begun step: the release's own reader
// (`BegunReader`) finds a marker entry written when the step begins and not yet followed by its finish, and the
// opening's phase 2 (`BegunStages.finish`) writes the finish (the brief's *Second scope split*, as M1.20 does).
// The stand-in's stages are each release's own, given by the platform's dispatcher for the release the engine names
// (`EngineOpening.begun`'s second argument): r1's finish and r2's write different entries and each is traced, so which
// release's code finished the begun work is observed, not inferred from the opening's record (M1.20c-r0-F1). A control
// dispatches the bundle's current release's stages instead, the opening's record still r1, and is refused.
//
// "Delivered" is what the book holds: M2's streams aren't built, so what was delivered before the correction is the
// durable store before it, every commit's row, entries and records, compared byte for byte.
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCampaign, openActive } from '../../src/adapters/node/generations.ts';
import type { BookEntry } from '../../src/core/audience.ts';
import type { EntryDraft } from '../../src/core/book.ts';
import { openEngine, type Life, type ReleaseMissingNotice } from '../../src/core/engine-opening.ts';
import { admitGenesis, playSecrets } from '../../src/core/genesis.ts';
import { buildRelease, ReleaseMissing, type Bundle } from '../../src/core/opening.ts';
import type { Item } from '../../src/core/order.ts';
import type { Begun, BegunReader } from '../../src/core/owed.ts';
import type { WakeUps } from '../../src/core/ports/clock.ts';
import type { Head, Store, StoredCommit } from '../../src/core/ports/store.ts';
import type { BegunStages } from '../../src/core/recovery.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { playGenesis } from '../support/play-genesis.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const release = buildRelease(schemas, { characterOf: () => undefined, readerOf: () => ({ role: 'narrator' }) as const, readOptions: () => ({}) });
const genesis = playGenesis('m1-20c-pin-3');
const R1 = '11'.repeat(32);
const R2 = '22'.repeat(32);
const R3 = '33'.repeat(32);
const DAY = { day: '1495-09-16' };
const WRITTEN = '2026-12-08T21:00:00Z';
const CAMPAIGN = 'pin-3';
const BEGUN = 'begun: the stand-in next';
/** The finish each release's stages write: the release's own entry. */
const finishedBy = (release: string): string => `finished: the stand-in next, under ${release.slice(0, 2)}`;
const isFinish = (text: string | undefined): boolean => text !== undefined && text.startsWith('finished: the stand-in next');

const shown = (text: string): EntryDraft => ({ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text } });
/** The release's correction entry (Part 1, section 10). */
const correction = (c: { readonly release: string }): EntryDraft => ({
  kind: 'correction', writer: 'steward', class: 'patent', audience: { none: true }, fiction: DAY,
  payload: { does: 'release', release: c.release, concerns: [], speaks_of: DAY, text: 'From this day, a ford in spate is crossed at half pace, not a third.' },
});
const textOf = (e: BookEntry): string | undefined => (e.kind === 'shown' && typeof e.payload['text'] === 'string' ? e.payload['text'] : undefined);

/** The release's reader of its book's begun work, standing in for M3's: the marker begun and not yet finished. */
const reader: BegunReader = {
  begun: (entries) => {
    const begun = entries.findLast((e) => textOf(e) === BEGUN);
    if (begun === undefined || entries.some((e) => e.seq > begun.seq && isFinish(textOf(e)))) return [];
    return [{ kind: 'step', token: 'stand-in-next', admission: { commit: begun.batch, at: begun.seq, n: 0 } } satisfies Begun];
  },
};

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

/** One process's hold of the campaign's store, on an adapter. */
interface Held { readonly store: Store; close(): void }
interface Adapter { readonly name: string; open(): Promise<Held>; dispose(): void }

function memory(): Adapter {
  const store = new MemoryStore(genesis);
  return { name: 'the memory store', open: async () => ({ store, close: () => undefined }), dispose: () => undefined };
}

function node(): Adapter {
  const root = mkdtempSync(join(tmpdir(), 'atra-m1-20c-'));
  createCampaign(root, genesis);
  return {
    name: 'the Node store',
    open: async () => {
      const o = await openActive(root, genesis);
      return { store: o.store, close: () => o.close() };
    },
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}

/** The whole durable store: its head and every commit's row, entries and records. */
async function whole(store: Store): Promise<{ head: Head; commits: readonly StoredCommit[] }> {
  const head = await store.head();
  return { head, commits: head.commit === 0 ? [] : await store.commits(1, head.commit) };
}

const records = (c: StoredCommit): { kind: string; release?: string }[] => c.records.map((r) => JSON.parse(r.text) as { kind: string; release?: string });
const entries = (c: StoredCommit): BookEntry[] => c.entries.map((e) => JSON.parse(e.text) as BookEntry);
const isCorrection = (e: BookEntry): boolean => e.kind === 'correction' && e.payload['does'] === 'release';

/** Which release's stages finished begun work, in order, across a life: the dispatcher's trace. */
type Finished = string[];

/**
 * The platform's dispatcher: each release's own stages, the finish writing that release's entry and tracing it. It
 * gives the stages of the release the engine names; the control's broken one gives the bundle's current release's.
 */
function dispatch(current: () => Life<Item>, finished: Finished, bundle: Bundle, broken: boolean): (base: unknown, release: string) => BegunStages {
  return (_base, named) => {
    const release = broken ? bundle.current : named;
    return {
      dependencies: () => [],
      finish: async (_begun, _hold, guard) => {
        finished.push(release);
        await guard(() => current().writer.write({ entries: [shown(finishedBy(release))], written: WRITTEN }));
      },
    };
  };
}

/** One process: an opening by the engine of the held store under `bundle`; `then` runs in its life before it ends. */
async function life(
  adapter: Adapter, clock: FakeClock, bundle: Bundle, then?: (life: Life<Item>) => Promise<void>, broken = false,
): Promise<{ error?: unknown; written: readonly StoredCommit[]; finished: Finished; notices: readonly ReleaseMissingNotice[] }> {
  const held = await adapter.open();
  const finished: Finished = [];
  try {
    const before = await held.store.head();
    const notices: ReleaseMissingNotice[] = [];
    let current: Life<Item> | undefined;
    const stagesOf = dispatch(() => current!, finished, bundle, broken);
    let opened: Life<Item>;
    try {
      opened = await openEngine<Item>({
        store: held.store, schemas, secrets: playSecrets(genesis), clock, wakeUps: new Wake(clock), bundle,
        admitGenesis: (record) => void admitGenesis(record),
        empty: () => shown('The empty commit.'),
        owed: { changesViews: (from, to) => from === R1 && to === R2, reader },
        campaign: CAMPAIGN, written: () => WRITTEN, correction, source: () => 1,
        begun: (base, release) => {
          current = base as Life<Item>;
          return stagesOf(base, release);
        },
        damaged: {
          generation: 1, report: (n) => `pin-3@${n}`,
          send: (n) => {
            if (n.kind !== 'release-missing') throw new Error(`a whole store reported damaged: ${JSON.stringify(n)}`);
            notices.push(n);
          },
        },
      });
    } catch (error) {
      await settle();
      return { error, written: [], finished, notices };
    }
    await opened.loop.whenIdle();
    if (then !== undefined) await then(opened);
    await opened.loop.whenIdle();
    opened.loop.halt(new Error('the process ends'));
    await settle();
    const head = await held.store.head();
    return { written: head.commit > before.commit ? await held.store.commits(before.commit + 1, head.commit) : [], finished, notices };
  } finally {
    held.close();
  }
}

const carrying = (current: string, ...carried: string[]): Bundle => ({ current, release: (id) => (carried.includes(id) ? release : undefined) });

/**
 * Life 2 of pin 3, as observed: the opening names r1, the release the work began under; r1's own stages finished the
 * begun work, writing r1's finish and no other release's; no correction is written while anything is begun.
 */
function finishedUnderItsRelease(second: { readonly written: readonly StoredCommit[]; readonly finished: Finished }): void {
  deepStrictEqual(records(second.written[0]!).filter((r) => r.kind === 'opening').map((r) => r.release), [R1], 'begun work: the opening names the release it began under');
  deepStrictEqual(second.finished, [R1], 'r1\'s own stages, and no other release\'s, finished the begun work');
  const finishes = second.written.flatMap((c) => entries(c).map(textOf).filter(isFinish));
  deepStrictEqual(finishes, [finishedBy(R1)], 'the finish written is r1\'s');
  ok(!second.written.some((c) => entries(c).some(isCorrection)), 'no correction while anything is begun');
}

const ADAPTERS: readonly [string, () => Adapter][] = [['the memory store', memory], ['the Node store', node]];

for (const [name, make] of ADAPTERS) {
  test(`pin 3, control on ${name}: a dispatcher finishing begun work with the current release's stages, the opening still r1, is refused`, { timeout: 30_000 }, async () => {
    const adapter = make();
    const clock = new FakeClock(Date.parse(WRITTEN));
    try {
      await life(adapter, clock, carrying(R1, R1), async (l) => {
        await l.writer.write({ entries: [shown(BEGUN)], written: WRITTEN });
      });
      const second = await life(adapter, clock, carrying(R2, R1, R2), undefined, true);
      strictEqual(second.error, undefined, String(second.error));
      deepStrictEqual(records(second.written[0]!).filter((r) => r.kind === 'opening').map((r) => r.release), [R1], 'the opening\'s record still names r1');
      throws(() => finishedUnderItsRelease(second), /r1's own stages/, 'r2\'s stages finishing r1\'s work are refused');
    } finally {
      adapter.dispose();
    }
  });
}

for (const [name, make] of ADAPTERS) {
  test(`pin 3 on ${name}: begun work finishes under its release; the new release's correction later, changing nothing delivered earlier; a missing release refused`, { timeout: 30_000 }, async () => {
    const adapter = make();
    const clock = new FakeClock(Date.parse(WRITTEN));
    try {
      // Life 1, under r1: play delivered, then work begun and not finished when the process ends.
      const first = await life(adapter, clock, carrying(R1, R1), async (l) => {
        await l.writer.write({ entries: [shown('Lienhart reaches the ford.'), shown('The ford is in spate.')], written: WRITTEN });
        await l.writer.write({ entries: [shown(BEGUN)], written: WRITTEN });
      });
      strictEqual(first.error, undefined, String(first.error));
      deepStrictEqual(records(first.written[0]!).filter((r) => r.kind === 'opening').map((r) => r.release), [R1], 'life 1 runs under r1');
      const afterFirst = await snapshot(adapter);

      // Life 2, a new bundle (current r2, carrying r1): something is begun, so the opening names r1, phase 2 finishes
      // the work under it, and no correction is written.
      const newBundle = carrying(R2, R1, R2);
      const second = await life(adapter, clock, newBundle);
      strictEqual(second.error, undefined, String(second.error));
      finishedUnderItsRelease(second);
      const afterSecond = await snapshot(adapter);
      deepStrictEqual(afterSecond.commits.slice(0, afterFirst.commits.length), afterFirst.commits, 'life 2 changed nothing life 1 made durable');

      // Life 3, the same bundle: nothing begun, so the opening names r2 and the correction is phase 3's first commit,
      // a commit of its own; nothing delivered before it changes.
      const third = await life(adapter, clock, newBundle);
      strictEqual(third.error, undefined, String(third.error));
      const [opening, corrected, ...rest] = third.written;
      deepStrictEqual(records(opening!).filter((r) => r.kind === 'opening').map((r) => r.release), [R2], 'nothing begun: the opening names the bundle\'s current release');
      deepStrictEqual(entries(opening!), [], 'the opening\'s commit holds no book entry');
      deepStrictEqual(entries(corrected!).map((e) => [e.kind, e.payload['release']]), [['correction', R2]], 'the correction, alone, is the commit after the opening\'s');
      deepStrictEqual(records(corrected!), [], 'the correction\'s commit holds no record');
      ok(!rest.some((c) => entries(c).some(isCorrection)), 'one correction');
      const afterThird = await snapshot(adapter);
      deepStrictEqual(afterThird.commits.slice(0, afterSecond.commits.length), afterSecond.commits, 'the correction changed nothing delivered earlier, byte for byte');

      // Life 4, the same bundle again: the correction is written, so nothing is owed, and the release stays r2.
      const fourth = await life(adapter, clock, newBundle);
      strictEqual(fourth.error, undefined, String(fourth.error));
      deepStrictEqual(records(fourth.written[0]!).filter((r) => r.kind === 'opening').map((r) => r.release), [R2], 'the release stays r2');
      deepStrictEqual([third.finished, fourth.finished], [[], []], 'nothing begun after life 2: no release\'s stages ran');
      ok(!fourth.written.some((c) => entries(c).some(isCorrection)), 'the correction is not written twice');
      const afterFourth = await snapshot(adapter);

      // A bundle that doesn't carry r2 (the store's latest opening's release) refuses, writing nothing.
      const refused = await life(adapter, clock, carrying(R3, R1, R3));
      ok(refused.error instanceof ReleaseMissing, `release-missing: ${String(refused.error)}`);
      strictEqual(refused.error.release, R2, 'it names the release the store\'s latest opening names');
      // The steward told once, from outside the store (M1.20b): life 4's opening, the latest, names r2.
      const latest = afterFourth.commits.findLast((c) => c.records.some((r) => (JSON.parse(r.text) as { kind: string }).kind === 'opening'))!;
      deepStrictEqual(refused.notices, [{ campaign: CAMPAIGN, generation: 1, kind: 'release-missing', cause: { report: `pin-3@${latest.commit}` }, release: R2 }], 'the steward told of the missing release, once');
      deepStrictEqual([second, third, fourth].map((l) => l.notices.length), [0, 0, 0], 'no notice from outside the store when no release is missing');
      deepStrictEqual(await snapshot(adapter), afterFourth, 'the refused opening wrote nothing');
    } finally {
      adapter.dispose();
    }
  });
}

/** The whole durable store, read by a process that opens the store and writes nothing. */
async function snapshot(adapter: Adapter): Promise<{ head: Head; commits: readonly StoredCommit[] }> {
  const held = await adapter.open();
  try {
    return await whole(held.store);
  } finally {
    held.close();
  }
}
