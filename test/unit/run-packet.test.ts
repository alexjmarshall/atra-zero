// M1.20d: a run's packet built under the release its opening runs under (Part 8, section 7, as ruling #93 amends it;
// Part 6, section 3; A74). Within one release every run of an occasion gets the same bytes, whatever was played after its
// cutoff; a run under a later release gets that release's packet from the same cutoff; begun work holds the opening on
// its release, and so its runs' packets. The renderer is Part 6's, not M1's: each release here gives its own scripted
// one, and the engine is observed to call the one the opening's record names, over the book through the cutoff only.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { BookEntry } from '../../src/core/audience.ts';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { openEngine, type Life, type RunOccasion, type RunRequest } from '../../src/core/engine-opening.ts';
import { admitGenesis, playSecrets } from '../../src/core/genesis.ts';
import type { Run } from '../../src/core/ledger.ts';
import { buildRelease, type Bundle } from '../../src/core/opening.ts';
import type { Item } from '../../src/core/order.ts';
import type { Begun, BegunReader } from '../../src/core/owed.ts';
import type { WakeUps } from '../../src/core/ports/clock.ts';
import type { BegunStages } from '../../src/core/recovery.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { playGenesis } from '../support/play-genesis.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const release = buildRelease(schemas, { characterOf: () => undefined, readerOf: () => ({ role: 'narrator' }) as const, readOptions: () => ({}) });
const genesis = playGenesis('m1-20d-run-packet');
const R1 = '11'.repeat(32);
const R2 = '22'.repeat(32);
const DAY = { day: '1495-09-16' };
const WRITTEN = '2026-12-08T22:00:00Z';
const KEY = canonicalJson(['finding', 'well']);
const BEGUN = 'begun: the stand-in next';
const FINISHED = 'finished: the stand-in next';

const shown = (text: string): EntryDraft => ({ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text } });
const correction = (c: { readonly release: string }): EntryDraft => ({
  kind: 'correction', writer: 'steward', class: 'patent', audience: { none: true }, fiction: DAY,
  payload: { does: 'release', release: c.release, concerns: [], speaks_of: DAY, text: 'From this day, a well is found by a search of an hour, not a day.' },
});
const textOf = (e: BookEntry): string | undefined => (e.kind === 'shown' && typeof e.payload['text'] === 'string' ? e.payload['text'] : undefined);

/** Each release's scripted renderer, deliberately different, over exactly the entries it is given. */
const RENDERERS: Readonly<Record<string, (book: readonly BookEntry[]) => string>> = {
  [R1]: (book) => canonicalJson({ visible: book.map((e) => e.seq) }),
  [R2]: (book) => canonicalJson({ revision: 2, visible: book.map((e) => [e.seq, textOf(e) ?? e.kind]) }),
};

const reader: BegunReader = {
  begun: (entries) => {
    const begun = entries.findLast((e) => textOf(e) === BEGUN);
    if (begun === undefined || entries.some((e) => e.seq > begun.seq && textOf(e) === FINISHED)) return [];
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
const carrying = (current: string, ...carried: string[]): Bundle => ({ current, release: (id) => (carried.includes(id) ? release : undefined) });

interface Sent { readonly run: Run; readonly request: RunRequest; readonly asked: { readonly release: string; readonly occasion: RunOccasion; readonly through: readonly number[] } }

/** One process: an opening under `bundle`, recording each request sent and what its packet was built from. */
async function life(store: MemoryStore, clock: FakeClock, bundle: Bundle, then?: (l: Life<Item>) => Promise<void>): Promise<{ sent: Sent[]; opening: string }> {
  const sent: Sent[] = [];
  let asked: Sent['asked'] | undefined;
  let current: Life<Item> | undefined;
  const stages: BegunStages = {
    dependencies: () => [],
    finish: async (_b, _h, guard) => { await guard(() => current!.writer.write({ entries: [shown(FINISHED)], written: WRITTEN })); },
  };
  const l = await openEngine<Item>({
    store, schemas, secrets: playSecrets(genesis), clock, wakeUps: new Wake(clock), bundle,
    admitGenesis: (record) => void admitGenesis(record), empty: () => shown('The empty commit.'),
    owed: { changesViews: (from, to) => from === R1 && to === R2, reader },
    campaign: 'packet', written: () => WRITTEN, correction, source: () => 1,
    begun: (base) => { current = base as Life<Item>; return stages; },
    damaged: { generation: 1, report: (n) => `packet@${n}`, send: (n) => { throw new Error(JSON.stringify(n)); } },
    packet: (r, occasion, book) => {
      asked = { release: r, occasion, through: book.map((e) => e.seq) };
      return RENDERERS[r]!(book);
    },
    onRunStarted: (run, request) => sent.push({ run, request, asked: asked! }),
  });
  await l.loop.whenIdle();
  if (then !== undefined) await then(l);
  await l.loop.whenIdle();
  l.loop.halt(new Error('the process ends'));
  await settle();
  return { sent, opening: l.opened.release };
}

/** A store whose life 1, under r1, owes a finding with its first run started (cutoff entry 1), then plays on past it. */
async function seeded(beginWork: boolean): Promise<{ store: MemoryStore; clock: FakeClock; book1: string; book1as2: string }> {
  const store = new MemoryStore(genesis);
  const clock = new FakeClock(Date.parse(WRITTEN));
  await life(store, clock, carrying(R1, R1), async (l) => {
    await l.writer.write({ entries: [shown('The well is sought.'), shown('The search begins.')], written: WRITTEN });
    l.occasions.owe(KEY, 'a finding', 1);
    await l.writer.write({ records: l.occasions.starting(KEY, 1, l.opened.life, clock.now())!, written: WRITTEN });
    await l.writer.write({ entries: [shown('Lienhart rides on.')], written: WRITTEN });
    if (beginWork) await l.writer.write({ entries: [shown(BEGUN)], written: WRITTEN });
  });
  const head = await store.head();
  const book = (await store.commits(1, head.commit)).flatMap((c) => c.entries.map((e) => JSON.parse(e.text) as BookEntry)).filter((e) => e.seq <= 1);
  return { store, clock, book1: RENDERERS[R1]!(book), book1as2: RENDERERS[R2]!(book) };
}

test('M1.20d: a rerun under the same release gets the same packet bytes, built from the book through its cutoff only', async () => {
  const { store, clock, book1 } = await seeded(false);
  const { sent, opening } = await life(store, clock, carrying(R1, R1));
  strictEqual(opening, R1);
  strictEqual(sent.length, 1, 'the interrupted run is started again');
  deepStrictEqual(sent[0]!.run, { key: KEY, n: 1, generation: 1, life: 2 }, 'the same number, in the new life');
  deepStrictEqual(sent[0]!.request, { release: R1, packet: book1 }, 'r1\'s packet, the same bytes as the cutoff gives');
  deepStrictEqual(sent[0]!.asked.through, [1], 'built from entries through the cutoff, not the later play');
  deepStrictEqual(sent[0]!.asked.occasion, { key: KEY, kind: 'a finding', asOf: 1 });
});

test('M1.20d: across a release, the rerun\'s packet is the new release\'s, from the same cutoff', async () => {
  const { store, clock, book1, book1as2 } = await seeded(false);
  ok(book1 !== book1as2, 'the two releases render the same prefix differently');
  const { sent, opening } = await life(store, clock, carrying(R2, R1, R2));
  strictEqual(opening, R2, 'an owed occasion holds back no release (ruling #93)');
  strictEqual(sent.length, 1);
  deepStrictEqual(sent[0]!.request, { release: R2, packet: book1as2 }, 'r2 built it, from the same cutoff');
  deepStrictEqual(sent[0]!.asked.through, [1]);
});

test('M1.20d: begun work holds the opening on its release, and the run started in it gets that release\'s packet', async () => {
  const { store, clock, book1 } = await seeded(true);
  const { sent, opening } = await life(store, clock, carrying(R2, R1, R2));
  strictEqual(opening, R1, 'begun work: the opening names the release it began under');
  ok(sent.length >= 1);
  for (const s of sent) deepStrictEqual(s.request, { release: R1, packet: book1 }, 'r1\'s packet, never the bundle\'s current release\'s');
});
