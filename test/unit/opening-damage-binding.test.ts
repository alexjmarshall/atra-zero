// M1.17's phase 1, bound to its oracle partner M1.18o's damage checks (test/oracles/opening-damage-vectors.ts),
// which it must pass unchanged: every lawful store opens with its one opening commit, and every damage fork is
// refused book-damaged, writing nothing, with one out-of-band notice naming the first failing commit's report.
//
// The binding supplies what the engine's platform would: the store port over the oracle's handle, the play
// genesis admission, the bundle (each store's own release, so nothing is begun or changed), and who reads as
// whom. The oracle's stores carry no registry, so who plays whom is read from the players' own said entries;
// that is this binding's stand-in for the registry, not the engine's.
import { deepStrictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import type { Reader as BookReader } from '../../src/core/audience.ts';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { admitGenesis } from '../../src/core/genesis.ts';
import { openPhase1, phaseOneChecks, StoreDamaged, type Bundle } from '../../src/core/opening.ts';
import type { CommitPlan, Head, Store, StoredCommit, TailReport } from '../../src/core/ports/store.ts';
import { commitRow } from '../../src/core/row.ts';
import { BookWriter } from '../../src/core/writer.ts';
import { openingDamageChecks, schemas, type Commit, type Notice, type OpeningUnderTest, type StoreHandle } from '../oracles/opening-damage-vectors.ts';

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

const opening: OpeningUnderTest = (handle) => ({
  async open() {
    const store = new HandleStore(handle);
    const commits = handle.read();
    const roster = new Map<string, string>();
    for (const e of commits.flatMap((c) => c.entries)) {
      const p = e['payload'] as { player?: unknown; character?: unknown } | undefined;
      if (e['kind'] === 'said' && typeof p?.player === 'string' && typeof p.character === 'string') roster.set(p.player, p.character);
    }
    const release = commits.flatMap((c) => c.records).filter((r) => r.kind === 'opening').at(-1)?.['release'];
    const current = typeof release === 'string' ? release : 'ab'.repeat(32);
    const checks = phaseOneChecks(schemas, {
      characterOf: (player) => roster.get(player),
      readerOf: (s): BookReader => {
        if (s.party === 'relay') return { role: 'player', player: s.player!, character: roster.get(s.player!) ?? '' };
        if (s.party === 'narrator') return { role: 'narrator' };
        if (s.party === 'steward') return { role: 'steward' };
        return { role: 'preparer' };
      },
      readOptions: () => ({}),
    });
    const bundle: Bundle = { current, release: (id) => (id === current ? { schemas, checks } : undefined) };
    try {
      const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
      await openPhase1({ store, writer, bundle, begun: () => true, campaign: handle.campaign, written: WRITTEN, admitGenesis: (g) => void admitGenesis(g) });
      return { notices: [] };
    } catch (e) {
      if (!(e instanceof StoreDamaged)) throw e;
      const notice: Notice = { campaign: handle.campaign, generation: handle.generation, kind: 'book-damaged', cause: { report: handle.report(e.commit) }, failed: e.failed };
      return { refused: 'book-damaged', notices: [notice] };
    }
  },
});

test("M1.18o's damage checks pass against M1.17's phase 1", async () => {
  deepStrictEqual(await openingDamageChecks(opening), []);
});
