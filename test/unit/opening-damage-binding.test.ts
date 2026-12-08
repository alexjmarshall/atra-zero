// M1.17's phase 1, bound to its oracle partner M1.18o's damage checks (test/oracles/opening-damage-vectors.ts),
// which it must pass unchanged: every lawful store opens with its one opening commit, and every damage fork is
// refused book-damaged, writing nothing, with one out-of-band notice naming the first failing commit's report.
//
// The binding supplies what the engine's platform would: the store port over the oracle's handle, the play
// genesis admission, the bundle (each store's own release, so nothing is begun or changed), and who reads as
// whom. The oracle's stores carry no registry, so who plays whom is read from the players' own said entries;
// that is this binding's stand-in for the registry, not the engine's.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { test } from 'node:test';
import type { Reader as BookReader } from '../../src/core/audience.ts';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { admitGenesis } from '../../src/core/genesis.ts';
import { buildRelease, openPhase1, StoreDamaged, type Bundle } from '../../src/core/opening.ts';
import type { CommitPlan, Head, Store, StoredCommit, TailReport } from '../../src/core/ports/store.ts';
import { commitRow } from '../../src/core/row.ts';
import { BookWriter } from '../../src/core/writer.ts';
import { openEngine } from '../../src/core/engine-opening.ts';
import type { WakeUps } from '../../src/core/ports/clock.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { forks, lawful, openingDamageChecks, schemas, type Commit, type Notice, type OpeningUnderTest, type Store as OracleStore, type StoreHandle } from '../oracles/opening-damage-vectors.ts';

const WRITTEN = '2026-12-05T09:00:00Z';

/** The store port over the oracle's handle: what it reads, as stored text; what the writer commits, back to the handle. */
class HandleStore implements Store {
  readonly #h: StoreHandle;
  constructor(h: StoreHandle) { this.#h = h; }
  async genesis(): Promise<string> { return this.#h.genesis(); }
  async head(): Promise<Head> {
    const commits = this.#h.read();
    return { commit: commits.length, seq: commits.flatMap((c) => c.entries).length === 0 ? 0 : Math.max(...commits.flatMap((c) => c.entries.map((e) => e.seq))) };
  }
  async commits(from: number, to: number): Promise<StoredCommit[]> {
    return this.#h.read().slice(from - 1, to).map((c) => {
      const entries = c.entries.map((e) => ({ seq: e.seq, text: canonicalJson(e as unknown as Json) }));
      const records = c.records.map((r) => ({ text: canonicalJson(r as unknown as Json) }));
      return { commit: c.commit, row: commitRow(c.commit, entries, records), entries, records };
    });
  }
  async commit(plan: CommitPlan): Promise<Head> {
    await this.#h.commit({ commit: plan.commit, entries: plan.entries.map((e) => JSON.parse(e.text)), records: plan.records.map((r) => JSON.parse(r.text)) } as Commit);
    return this.head();
  }
  async tails(): Promise<TailReport[]> { return []; }
}

/** What the engine's platform supplies for one of the oracle's stores: its port, the release it was opened under, who reads as whom. */
function platform(handle: StoreHandle): { store: HandleStore; bundle: Bundle } {
  const commits = handle.read();
  const roster = new Map<string, string>();
  for (const e of commits.flatMap((c) => c.entries)) {
    const p = e['payload'] as { player?: unknown; character?: unknown } | undefined;
    if (e['kind'] === 'said' && typeof p?.player === 'string' && typeof p.character === 'string') roster.set(p.player, p.character);
  }
  const release = commits.flatMap((c) => c.records).filter((r) => r.kind === 'opening').at(-1)?.['release'];
  const current = typeof release === 'string' ? release : 'ab'.repeat(32);
  const checked = buildRelease(schemas, {
    characterOf: (player) => roster.get(player),
    readerOf: (s): BookReader => {
      if (s.party === 'relay') return { role: 'player', player: s.player!, character: roster.get(s.player!) ?? '' };
      if (s.party === 'narrator') return { role: 'narrator' };
      if (s.party === 'steward') return { role: 'steward' };
      return { role: 'preparer' };
    },
    readOptions: () => ({}),
  });
  return { store: new HandleStore(handle), bundle: { current, release: (id) => (id === current ? checked : undefined) } };
}

/** The refusal as the oracle reads it: book-damaged, with its one out-of-band notice naming the first failing commit's report. */
function refused(handle: StoreHandle, e: StoreDamaged) {
  const notice: Notice = { campaign: handle.campaign, generation: handle.generation, kind: 'book-damaged', cause: { report: handle.report(e.commit) }, failed: e.failed };
  return { refused: 'book-damaged' as const, notices: [notice] };
}

const opening: OpeningUnderTest = (handle) => ({
  async open() {
    const { store, bundle } = platform(handle);
    try {
      const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
      await openPhase1({ store, writer, bundle, begun: () => true, campaign: handle.campaign, written: WRITTEN, admitGenesis: (g) => void admitGenesis(g) });
      return { notices: [] };
    } catch (e) {
      if (!(e instanceof StoreDamaged)) throw e;
      return refused(handle, e);
    }
  },
});

/** No wake-up fires on its own: the oracle's stores owe nothing, so nothing is timed. */
class StillWakeUps implements WakeUps {
  readonly #clock: FakeClock;
  constructor(clock: FakeClock) { this.#clock = clock; }
  arm(at: number): Promise<void> { return this.#clock.arm(at); }
  disarm(): Promise<void> { return this.#clock.disarm(); }
  onWake(): void {}
}

/**
 * M1.18h: the engine's whole opening (`openEngine`, phases 1 to 3 with its loop), given the platform's genesis
 * admission as phase 1 alone is. An occasion the store owes is started in phase 3, taken by the entry that made it owed
 * (its `asOf` here). Resolves to what it wrote after its opening commit, or to its refusal; the life is then let go.
 */
async function wholeOpening(handle: StoreHandle): Promise<{ readonly refused?: StoreDamaged | RangeError; readonly after: readonly Commit[] }> {
  const { store, bundle } = platform(handle);
  const clock = new FakeClock(Date.parse(WRITTEN));
  const held = handle.read().length;
  try {
    const life = await openEngine({
      store, schemas, secrets: conformanceSecrets(), clock, wakeUps: new StillWakeUps(clock), bundle,
      owed: { changesViews: () => false }, campaign: handle.campaign, written: () => WRITTEN,
      admitGenesis: (g) => void admitGenesis(g),
      correction: () => { throw new RangeError('no release correction is owed: each store opens under its own release'); },
      source: (o) => o.asOf,
    });
    await life.loop.whenIdle();
    life.loop.halt(new Error('the binding is done with this life'));
    return { after: handle.read().slice(held + 1) };
  } catch (e) {
    if (!(e instanceof StoreDamaged) && !(e instanceof RangeError)) throw e;
    return { refused: e, after: handle.read().slice(held) };
  }
}

/** One of the oracle's stores behind a handle that keeps every write, as its checks keep them. */
function kept(s: OracleStore): { readonly handle: StoreHandle; readonly writes: Commit[] } {
  const commits = s.commits.map((c) => canonicalJson(c as unknown as Json));
  const writes: Commit[] = [];
  return {
    writes,
    handle: {
      campaign: s.campaign, generation: s.generation,
      genesis: () => s.genesis,
      read: () => commits.map((c) => JSON.parse(c) as Commit),
      report: (n) => (n === 0 ? s.genesisReport : s.reports[n - 1]!),
      commit: async (c) => { writes.push(c); commits.push(canonicalJson(c as unknown as Json)); },
    },
  };
}

test("M1.18o's damage checks pass against M1.17's phase 1", async () => {
  deepStrictEqual(await openingDamageChecks(opening), []);
});

// The oracle's own vectors, through the whole opening. M1.18o's checks can't be run on it unchanged: their lawful books
// include an open `next`, which no opening can finish before M3 gives a `next` its stages (`NextStages`). So each half
// is bound to the same vectors here, and what M3 owes is named.
test("M1.18h: every one of M1.18o's damage forks is refused book-damaged by the engine's whole opening, twice, writing nothing, with one notice naming the oracle's first failing record", async () => {
  for (const f of forks) {
    const { handle, writes } = kept(f.store);
    const accepted = [{ commit: f.commit, failed: f.failed }, ...(f.or ?? [])].map((a) => ({ commit: a.commit, failed: a.failed as readonly string[] }));
    for (const attempt of [1, 2]) {
      const { refused: r } = await wholeOpening(handle);
      ok(r instanceof StoreDamaged, `${f.name}, attempt ${attempt}: refused book-damaged`);
      deepStrictEqual(writes, [], `${f.name}, attempt ${attempt}: nothing written`);
      const notice = refused(handle, r).notices[0]!;
      ok(schemas.validate('urn:atra:zero:crash:notice', notice).valid, `${f.name}: its notice keeps its schema`);
      ok(accepted.some((a) => a.commit === r.commit && a.failed.includes(String(r.failed))), `${f.name}: names commit ${r.commit} ${String(r.failed)}, as the oracle finds`);
    }
  }
});

test("M1.18h: each of M1.18o's lawful books opens through the engine's whole opening with its opening commit and phase 3's run starts alone, or is refused only for an open next, whose stages are M3's", async () => {
  const deferred: string[] = [];
  for (const { name, store: s } of lawful) {
    const { handle, writes } = kept(s);
    const { refused: r, after } = await wholeOpening(handle);
    if (r !== undefined) {
      ok(r instanceof RangeError && /the open next is owed, and this build has no stages to finish it/.test(r.message), `${name}: refused only for an open next (${String(r)})`);
      deferred.push(name);
      ok(writes.length <= 1 && writes.every((w) => w.records.length === 1 && w.records[0]!.kind === 'opening'), `${name}: at most its opening commit before phase 2`);
      continue;
    }
    ok(writes.length >= 1 && writes[0]!.records.map((x) => x.kind).join() === 'opening' && writes[0]!.entries.length === 0, `${name}: its opening commit first`);
    for (const c of after) deepStrictEqual([c.entries.length, c.records.map((x) => x.kind)], [0, ['run started']], `${name}: then only an owed run's start`);
  }
  // Deferred to M3: the one lawful book that leaves a `next` open, which its stages finish (Part 2, section 6).
  deepStrictEqual(deferred, ["a next's wait settled by its finding, then its end with its receipt, through its accepted head"]);
});
