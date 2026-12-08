// M1.20: M1.18oc's release-opening oracle, as M1.20o revised it for ruling #93 (`test/oracles/release-opening-vectors.ts`),
// bound to `openEngine` on real stores (Part 8, section 9 and its sections 35 and 45; A74; B15; Part 11, pin 3).
//
// Each scenario's store is built as a real store by the engine itself: one opening per release its summary names, under a
// bundle whose current release is that one, writing the corrections it names. Each step is then an opening by
// `openEngine` under the step's bundle. `killAfterOpening` is a kill once the opening commit is durable (the store dies
// with it written, A72). `finish` lets phases 2 and 3 finish what is begun; without it, a begun step is not finished in
// that run, so the engine stops in phase 2. What the oracle's `check` is told is read from the engine and the durable
// store, never from the reference: the release step 2 checked under is the first the opening asked the bundle for; the
// opening's release and the correction are read back from the store; and so is the summary of what is begun.
//
// The oracle's `open` is synchronous, so each scenario is driven through the engine first, and `check` is answered from
// those results, in order, each step's given store compared with the store the engine actually had.
//
// Each row of section 9's table is a real fact of the store the engine reads:
// - a fight's step and the opening's turn: M3 reads them from the book by verbs this build doesn't have, so the release's
//   own reader (`BegunReader`) and stages (`BegunStages`) stand in, over a marker entry the step writes when begun and
//   another when finished. A `next` is M3's too (`next` is a request this build's fold can't yet admit), so it stands in
//   as such a begun step (the brief's *Second scope split*).
// - an owed occasion (a finding, an answer, the pass, a ruling): owed with its first run started, in the ledger; finished
//   by an accepted submission, committed with its receipt and the occasion's close.
// - a notice to send: a torn tail the store reports, which the opening records, raising *tail-dropped* (A71), not
//   acknowledged.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { BookEntry } from '../../src/core/audience.ts';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { openEngine, type EngineOpening, type Life } from '../../src/core/engine-opening.ts';
import { requestDigest, submissionToken, type OccasionKind, type RecordDraft } from '../../src/core/ledger.ts';
import { buildRelease, ReleaseMissing, type Bundle } from '../../src/core/opening.ts';
import { Occasions } from '../../src/core/occasions.ts';
import type { Item } from '../../src/core/order.ts';
import type { Begun as EngineBegun, BegunReader } from '../../src/core/owed.ts';
import type { WakeUps } from '../../src/core/ports/clock.ts';
import type { CommitPlan, Head, TailReport } from '../../src/core/ports/store.ts';
import type { BegunStages } from '../../src/core/recovery.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import {
  check,
  scenarios,
  type Begun,
  type Bundle as OracleBundle,
  type Opened,
  type ReleaseOpeningUnderTest,
  type Store as Summary,
} from '../oracles/release-opening-vectors.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const knowledge = { characterOf: () => undefined, readerOf: () => ({ role: 'narrator' }) as const, readOptions: () => ({}) };
const release = buildRelease(schemas, knowledge);
const DAY = { day: '1495-09-16' };
const WRITTEN = '2026-12-08T18:00:00Z';
const CAMPAIGN = 'p05';

/** The oracle's release names, as the 64-hex identities the engine's opening records carry. */
const IDS: Readonly<Record<string, string>> = { r1: '11'.repeat(32), r2: '22'.repeat(32), r3: '33'.repeat(32) };
const idOf = (name: string): string => {
  const id = IDS[name];
  if (id === undefined) throw new RangeError(`no release ${name}`);
  return id;
};
const nameOf = (id: string): string => {
  const name = Object.keys(IDS).find((k) => IDS[k] === id);
  if (name === undefined) throw new RangeError(`no release named by ${id}`);
  return name;
};

/** The release's correction entry (Part 1, section 10): the steward's patent correction naming the release. */
const correction = (c: { readonly release: string }): EntryDraft => ({
  kind: 'correction', writer: 'steward', class: 'patent', audience: { none: true }, fiction: DAY,
  payload: { does: 'release', release: c.release, concerns: [], speaks_of: DAY, text: 'New rules.' },
});
const shown = (text: string): EntryDraft => ({ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text } });

/** The table's rows in its order, as the summary lists them. */
const ROWS: readonly Begun[] = ['next', "fight's step", "opening's turn", 'finding', 'answer', 'pass', 'ruling', 'notice'];
/** The rows that stand in as a begun step or turn (M3's), and the occasion rows with their keys and kinds. */
const STEPS: readonly Begun[] = ['next', "fight's step", "opening's turn"];
const OCCASIONS: Readonly<Partial<Record<Begun, { readonly key: string; readonly kind: OccasionKind }>>> = {
  finding: { key: canonicalJson(['finding', 'well']), kind: 'a finding' },
  answer: { key: canonicalJson(['answer', 'letter']), kind: 'an answer' },
  pass: { key: canonicalJson(['pass', 'summer']), kind: 'the pass' },
  ruling: { key: canonicalJson(['ruling', 'toll']), kind: 'a ruling' },
};
/** The entry that made every occasion owed, and its packet's cutoff (the triggers are M3's): the builder's first two. */
const SOURCE = 2;
const CUTOFF = 1;
const begunMark = (row: Begun): string => `begun: ${row}`;
const finishedMark = (row: Begun): string => `finished: ${row}`;
const textOf = (e: BookEntry): string | undefined => (e.kind === 'shown' && typeof e.payload['text'] === 'string' ? e.payload['text'] : undefined);

/** The stand-in rows open in the book: begun and not yet finished. */
function openSteps(entries: readonly BookEntry[]): { row: Begun; entry: BookEntry }[] {
  const out: { row: Begun; entry: BookEntry }[] = [];
  for (const row of STEPS) {
    const begun = entries.findLast((e) => textOf(e) === begunMark(row));
    if (begun !== undefined && !entries.some((e) => e.seq > begun.seq && textOf(e) === finishedMark(row))) out.push({ row, entry: begun });
  }
  return out;
}

/** The release's reader of its book's steps and turns, standing in for M3's verbs. */
const reader: BegunReader = {
  begun: (entries) =>
    openSteps(entries).map(({ row, entry }): EngineBegun => ({
      kind: row === "opening's turn" ? 'turn' : 'step',
      token: `begun-${row.replace(/[^a-z]/g, '')}`,
      admission: { commit: entry.batch, at: entry.seq, n: 0 },
    })),
};

/** A memory store that can die once its next commit is durable, and report a torn tail until an opening records it. */
class Campaign extends MemoryStore {
  #killNext = false;
  #tail: TailReport | null = null;
  killAfterNext(): void {
    this.#killNext = true;
  }
  tear(identity: string): void {
    this.#tail = { identity, bytes: 17 };
  }
  override async commit(plan: CommitPlan): Promise<Head> {
    const head = await super.commit(plan);
    if (this.#tail !== null && plan.records.some((r) => r.text.includes(this.#tail!.identity))) this.#tail = null;
    if (this.#killNext) {
      this.#killNext = false;
      throw new Error('the engine was killed once its opening commit was durable');
    }
    return head;
  }
  override async tails(): Promise<TailReport[]> {
    return this.#tail === null ? [] : [this.#tail];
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

interface Run {
  readonly life?: Life<Item>;
  readonly error?: unknown;
  /** The releases the opening asked the bundle for, in order: the first is the one step 2 checked under. */
  readonly asked: readonly string[];
}

/** One opening by the engine of `store` under the oracle's bundle; `finish` says whether begun steps finish in it. */
async function open(store: Campaign, clock: FakeClock, b: OracleBundle, finish: boolean): Promise<Run> {
  const asked: string[] = [];
  const carried = new Set(b.carries.map(idOf));
  const bundle: Bundle = { current: idOf(b.current), release: (id) => { asked.push(id); return carried.has(id) ? release : undefined; } };
  let life: Life<Item> | undefined;
  const stages: BegunStages = {
    dependencies: () => [],
    finish: async (begun, _hold, guard) => {
      const row = STEPS.find((r) => `begun-${r.replace(/[^a-z]/g, '')}` === begun.token)!;
      // Not finished in this run: the engine stops in phase 2, the step still begun (the oracle's step without `finish`).
      if (!finish) throw new Error(`the ${row} is not finished in this run`);
      await guard(() => life!.writer.write({ entries: [shown(finishedMark(row))], written: WRITTEN }));
    },
  };
  const options: EngineOpening<Item> = {
    store, schemas, secrets: conformanceSecrets(), clock, wakeUps: new Wake(clock), bundle,
    empty: () => shown('The empty commit.'),
    owed: { changesViews: (from, to) => b.changes.some(([f, t]) => idOf(f) === from && idOf(t) === to), reader },
    campaign: CAMPAIGN, written: () => WRITTEN, correction, source: () => SOURCE,
    begun: (base) => {
      life = base as Life<Item>;
      return stages;
    },
    damaged: { generation: 1, report: (n) => `p05-log-1@${n}`, send: (n) => { throw new Error(`a whole store reported damaged: ${JSON.stringify(n)}`); } },
  };
  try {
    life = await openEngine(options);
    return { life, asked };
  } catch (error) {
    return { error, asked };
  }
}

/** What the durable store holds, as the oracle summarises a store. */
async function summarise(store: Campaign): Promise<Summary> {
  const head = await store.head();
  const commits = head.commit === 0 ? [] : await store.commits(1, head.commit);
  const records = commits.flatMap((c) => c.records.map((r) => JSON.parse(r.text) as { kind: string; release?: string; run?: { key: string }; key?: string }));
  const entries = commits.flatMap((c) => c.entries.map((e) => JSON.parse(e.text) as BookEntry));
  const openings = records.filter((r) => r.kind === 'opening').map((r) => nameOf(r.release!));
  const corrections = entries.filter((e) => e.kind === 'correction' && e.payload['does'] === 'release').map((e) => nameOf(String(e.payload['release'])));
  const steps = new Set(openSteps(entries).map((s) => s.row));
  const occasions = Occasions.from(commits);
  const raised = records.filter((r) => r.kind === 'notice raised').length;
  const acknowledged = records.filter((r) => r.kind === 'notice acknowledged').length;
  const begun = ROWS.filter((row) => {
    if (STEPS.includes(row)) return steps.has(row);
    const o = OCCASIONS[row];
    if (o !== undefined) { const s = occasions.state(o.key); return s !== undefined && s !== 'closed'; }
    return raised > acknowledged;
  });
  return { openings, corrections, begun };
}

/** Builds the scenario's store with the engine: its openings and corrections, then what it holds begun. */
async function build(summary: Summary): Promise<{ store: Campaign; clock: FakeClock }> {
  const store = new Campaign(canonicalJson({ campaign: 'a release opening, bound' }));
  const clock = new FakeClock(0);
  const openings = summary.openings;
  if (openings.length === 0) {
    ok(summary.begun.length === 0 && summary.corrections.length === 0, 'a store never opened holds nothing begun');
    return { store, clock };
  }
  for (let i = 0; i < openings.length; i++) {
    const r = openings[i]!;
    const before = openings.slice(0, i).findLast((x) => x !== r);
    const changes: [string, string][] = before !== undefined && summary.corrections.includes(r) && openings[i - 1] !== r ? [[before, r]] : [];
    const last = i === openings.length - 1;
    if (last && summary.begun.includes('notice')) store.tear(`p05-log-1@${(await store.head()).commit}-torn`);
    const run = await open(store, clock, { current: r, carries: Object.keys(IDS), changes }, true);
    ok(run.life !== undefined, `the builder's opening under ${r}: ${String(run.error)}`);
    const life = run.life;
    await life.loop.whenIdle();
    if (last) {
      // What the store holds begun, written in the last opening's life before the process ends.
      await life.writer.write({ entries: [shown('Summer comes.'), shown('The occasions fall due.')], written: WRITTEN });
      for (const row of summary.begun) {
        if (STEPS.includes(row)) await life.writer.write({ entries: [shown(begunMark(row))], written: WRITTEN });
        const o = OCCASIONS[row];
        if (o !== undefined) {
          life.occasions.owe(o.key, o.kind, CUTOFF);
          await life.writer.write({ records: life.occasions.starting(o.key, 1, life.opened.life, clock.now())!, written: WRITTEN });
        }
      }
    }
    life.loop.halt(new Error('the process ends'));
    await settle();
  }
  deepStrictEqual(await summarise(store), summary, 'the builder made the scenario\'s store');
  return { store, clock };
}

/** Finishes, in this life, each owed occasion still open: its running run's submission accepted (the preparer's). */
async function finishOccasions(life: Life<Item>, rows: readonly Begun[]): Promise<void> {
  for (const row of rows) {
    const o = OCCASIONS[row];
    if (o === undefined) continue;
    const run = life.occasions.running(o.key);
    ok(run !== undefined, `the ${row}'s run is started again in phase 3`);
    const token = submissionToken(run, 1);
    const request = { from: { run: { ...run }, ordinal: 1 }, items: [{ opaque: true }] };
    const admission: RecordDraft = { kind: 'admission', token, sender: { party: 'preparer', campaign: CAMPAIGN }, generation: 1, operation: 'submission', digest: requestDigest('submission', request), request };
    const batch = life.writer.head.chain.seq + 1;
    await life.write({
      entries: [shown(`The ${row} is prepared.`)], request: token, records: [admission, ...life.occasions.onAccepted(run, batch)],
      receipt: { token, generation: 1, answer: 'wrote', earlier: [] },
    });
  }
}

interface Played {
  readonly given: Summary;
  readonly bundle: OracleBundle;
  readonly opts: { readonly killAfterOpening?: boolean; readonly finish?: boolean };
  readonly opened: Opened;
}

/** Plays a scenario through the engine, step by step, on one real store. */
async function play(sc: (typeof scenarios)[number]): Promise<Played[]> {
  const { store, clock } = await build(sc.store);
  const out: Played[] = [];
  for (const st of sc.steps) {
    const given = await summarise(store);
    const before = await store.head();
    const opts = { ...(st.kill === true ? { killAfterOpening: true } : {}), ...(st.finish === true ? { finish: true } : {}) };
    if (st.kill === true) store.killAfterNext();
    const run = await open(store, clock, st.bundle, st.finish === true);
    if (run.error instanceof ReleaseMissing) {
      out.push({ given, bundle: st.bundle, opts, opened: { refused: 'release-missing', release: nameOf(run.error.release), store: await summarise(store) } });
      continue;
    }
    if (run.life !== undefined) {
      await run.life.loop.whenIdle();
      if (st.finish === true) await finishOccasions(run.life, given.begun);
      await run.life.loop.whenIdle();
      run.life.loop.halt(new Error('the process ends'));
    }
    await settle();
    const head = await store.head();
    const written = head.commit > before.commit ? await store.commits(before.commit + 1, head.commit) : [];
    const records = written.flatMap((c) => c.records.map((r) => JSON.parse(r.text) as { kind: string; release?: string }));
    const entries = written.flatMap((c) => c.entries.map((e) => JSON.parse(e.text) as BookEntry));
    const opening = records.filter((r) => r.kind === 'opening');
    ok(opening.length === 1, `one opening record written: ${opening.length} (${String(run.error)})`);
    const corrected = entries.filter((e) => e.kind === 'correction' && e.payload['does'] === 'release');
    ok(corrected.length <= 1, 'at most one correction');
    // The release's correction (Part 1, section 10) is the entry the release gives, written as it gives it: the
    // steward's, patent, naming the release it moves to, the fiction day it speaks of and what changed.
    for (const e of corrected) {
      const given = correction({ release: String(e.payload['release']) });
      deepStrictEqual({ kind: e.kind, writer: e.writer, class: e.class, audience: e.audience, fiction: e.fiction, payload: e.payload }, given, 'the correction is the release\'s, as it gave it');
    }
    ok(run.asked.length > 0, 'the opening asked the bundle for a release');
    out.push({
      given,
      bundle: st.bundle,
      opts,
      opened: {
        checkedUnder: nameOf(run.asked[0]!),
        opening: nameOf(opening[0]!.release!),
        correction: corrected.length === 0 ? null : nameOf(String(corrected[0]!.payload['release'])),
        store: await summarise(store),
      },
    });
  }
  return out;
}

test('M1.20: the release-opening oracle (M1.18oc as M1.20o revised it), every scenario, bound to openEngine on real stores', async () => {
  const played: Played[] = [];
  for (const sc of scenarios) played.push(...(await play(sc)));
  let i = 0;
  const system: ReleaseOpeningUnderTest = {
    open(store, bundle, opts) {
      const p = played[i++];
      ok(p !== undefined, 'the oracle asked for more openings than the scenarios hold');
      // The oracle opens the store it expects; the engine opened the store it actually had.
      deepStrictEqual(store, p.given, `opening ${i}: the engine's store before this step is the one the oracle gives`);
      deepStrictEqual([bundle, opts ?? {}], [p.bundle, p.opts], `opening ${i}: the engine was opened under the step's bundle, as the step says`);
      return p.opened;
    },
  };
  check(system);
  ok(i === played.length, 'every opening the engine made was checked');
});
