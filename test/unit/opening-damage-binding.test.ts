// M1.17's phase 1, bound to its oracle partner M1.18o's damage checks (test/oracles/opening-damage-vectors.ts),
// which it must pass unchanged: every lawful store opens with its one opening commit, and every damage fork is
// refused book-damaged, writing nothing, with one out-of-band notice naming the first failing commit's report.
//
// The binding supplies what the engine's platform would: the store port over the oracle's handle, the play
// genesis admission, the bundle (each store's own release, so nothing is begun or changed), and who reads as
// whom. The oracle's stores carry no registry, so who plays whom is read from the players' own said entries;
// that is this binding's stand-in for the registry, not the engine's.
import { deepStrictEqual, ok, throws } from 'node:assert/strict';
import { test } from 'node:test';
import type { Reader as BookReader } from '../../src/core/audience.ts';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { admitGenesis } from '../../src/core/genesis.ts';
import { buildRelease, openPhase1, StoreDamaged, type Bundle } from '../../src/core/opening.ts';
import type { CommitPlan, Head, Store, StoredCommit, TailReport } from '../../src/core/ports/store.ts';
import { commitRow } from '../../src/core/row.ts';
import { BookWriter } from '../../src/core/writer.ts';
import { openEngine, type BookDamagedNotice } from '../../src/core/engine-opening.ts';
import type { Raised } from '../../src/core/notices.ts';
import type { WakeUps } from '../../src/core/ports/clock.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { checkRefusedOpening, type OpeningRefusalObservation, type OpeningRefusalObligation } from '../oracles/durability-invariants.ts';
import { observeRefusedOpening } from '../support/refused-opening.ts';
import { forks, lawful, openingDamageChecks, schemas, type Commit, type Fork, type LedgerRecord, type Notice, type OpeningUnderTest, type Store as OracleStore, type StoreHandle } from '../oracles/opening-damage-vectors.ts';

const WRITTEN = '2026-12-05T09:00:00Z';

/** The store port over the oracle's handle: what it reads, as stored text; what the writer commits, back to the handle. */
class HandleStore implements Store {
  readonly #h: StoreHandle;
  readonly #attempt: () => void;
  constructor(h: StoreHandle, attempt: () => void) { this.#h = h; this.#attempt = attempt; }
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
    this.#attempt();
    await this.#h.commit({ commit: plan.commit, entries: plan.entries.map((e) => JSON.parse(e.text)), records: plan.records.map((r) => JSON.parse(r.text)) } as Commit);
    return this.head();
  }
  async tails(): Promise<TailReport[]> { return []; }
}

/** What the engine's platform supplies for one of the oracle's stores: its port, the release it was opened under, who reads as whom. */
function platform(handle: StoreHandle, attempt: () => void = () => {}): { store: HandleStore; bundle: Bundle } {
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
  return { store: new HandleStore(handle, attempt), bundle: { current, release: (id) => (id === current ? checked : undefined) } };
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

/** No wake-up fires on its own: the oracle's stores owe nothing timed, so nothing is timed. */
class StillWakeUps implements WakeUps {
  readonly #clock: FakeClock;
  constructor(clock: FakeClock) { this.#clock = clock; }
  arm(at: number): Promise<void> { return this.#clock.arm(at); }
  disarm(): Promise<void> { return this.#clock.disarm(); }
  onWake(): void {}
}

/** One attempt at the engine's whole opening, as observed at its boundaries. */
interface Attempt {
  /** Its refusal, if it was refused. */
  readonly refused?: unknown;
  /** Every commit it wrote, in order. */
  readonly writes: readonly Commit[];
  /** Every *book-damaged* notice it sent the steward, out of band. */
  readonly damage: readonly BookDamagedNotice[];
  /** Every ledger-raised notice it sent. */
  readonly ordinary: readonly Raised[];
  /** Why its loop stopped, if it stopped before it was let go. */
  readonly stopped?: unknown;
  readonly refusalEvidence: OpeningRefusalObservation;
}

/**
 * M1.18h: the engine's whole opening (`openEngine`, phases 1 to 3 with its loop), given what the platform gives it: the
 * genesis admission, and the steward's out-of-band boundary for a refused opening, with the generation it trusts and the
 * store's report identities (the handle's, as the store reports them). An occasion the store owes is started in phase 3,
 * taken by the entry that made it owed (its `asOf` here). The loop is let go only once it has gone idle; one that
 * stopped first is reported as stopped.
 */
async function wholeOpening(handle: StoreHandle, writes: readonly Commit[]): Promise<Attempt> {
  const { store, bundle } = platform(handle, () => evidence.mark('write'));
  const evidence = await observeRefusedOpening(store);
  const clock = new FakeClock(Date.parse(WRITTEN));
  const held = writes.length;
  const damage: BookDamagedNotice[] = [];
  const ordinary: Raised[] = [];
  let stopped: unknown;
  let refusal: unknown;
  try {
    const life = await openEngine({
      store, schemas, secrets: conformanceSecrets(), clock, wakeUps: new StillWakeUps(clock), bundle,
      owed: { changesViews: () => false }, campaign: handle.campaign, written: () => WRITTEN,
      admitGenesis: (g) => void admitGenesis(g),
      onPhase: () => evidence.mark('phase'),
      onRunStarted: () => evidence.mark('projection'),
      packet: () => { evidence.mark('projection'); return ''; },
      requests: { seed: () => evidence.mark('admission'), observe: () => evidence.mark('admission') },
      damaged: { generation: handle.generation, report: (n) => handle.report(n), send: (n) => {
        // These stores are all of releases the bundle carries: a release-missing notice here is a fault.
        if (n.kind !== 'book-damaged') throw new Error(`a store of a carried release reported ${n.kind}`);
        damage.push(n);
        evidence.notice('steward', n);
      } },
      sendNotice: (r) => { ordinary.push(r); evidence.mark('ledger-notice'); },
      correction: () => { throw new RangeError('no release correction is owed: each store opens under its own release'); },
      source: (o) => o.asOf,
    });
    await life.loop.whenIdle();
    if (life.loop.stopped) stopped = life.loop.stopReason ?? 'stopped';
    life.loop.halt(new Error('the binding is done with this life'));
  } catch (e) {
    refusal = e;
  }
  const refusalEvidence = await evidence.finish(refusal instanceof StoreDamaged ? refusal.status : undefined);
  return { writes: writes.slice(held), damage, ordinary, refusalEvidence,
    ...(stopped === undefined ? {} : { stopped }), ...(refusal === undefined ? {} : { refused: refusal }) };
}

/** One of the oracle's stores behind a handle that keeps every write, as its checks keep them. `kill` makes the given write (1-based) an unknown outcome. */
function kept(s: OracleStore, kill?: number): { readonly handle: StoreHandle; readonly writes: Commit[] } {
  const commits = s.commits.map((c) => canonicalJson(c as unknown as Json));
  const writes: Commit[] = [];
  return {
    writes,
    handle: {
      campaign: s.campaign, generation: s.generation,
      genesis: () => s.genesis,
      read: () => commits.map((c) => JSON.parse(c) as Commit),
      report: (n) => (n === 0 ? s.genesisReport : s.reports[n - 1]!),
      commit: async (c) => {
        if (writes.length + 1 === kill) throw new Error('the store was killed mid-write');
        writes.push(c);
        commits.push(canonicalJson(c as unknown as Json));
      },
    },
  };
}

/**
 * What the oracle requires of a damaged store's attempt (section 9, step 2, *The steward's notices*, P8-L2), from the
 * fork alone: refused book-damaged; nothing written; exactly one notice, sent to the steward out of band and none
 * through the ledger's, keeping its schema, naming the platform's campaign and generation and the store's report of
 * the first failing record with the check it failed, as the oracle finds them. Each problem is named; none is a pass.
 */
function expectedDamage(f: Fork): OpeningRefusalObligation {
  const s = f.store;
  const reportOf = (n: number): string => (n === 0 ? s.genesisReport : s.reports[n - 1]!);
  return { status: 'book-damaged', notices: [{ commit: f.commit, failed: f.failed }, ...(f.or ?? [])]
    .flatMap(x => x.failed.map(failed => ({ campaign: s.campaign, generation: s.generation,
      kind: 'book-damaged', cause: { report: reportOf(x.commit) }, failed }))) };
}

function damageProblems(f: Fork, a: Attempt): string[] {
  const s = f.store;
  const accepted = expectedDamage(f).notices;
  const problems: string[] = [];
  if (!(a.refused instanceof StoreDamaged)) problems.push(`not refused book-damaged (${String(a.refused)})`);
  if (a.writes.length > 0) problems.push(`${a.writes.length} commits written`);
  if (a.ordinary.length > 0) problems.push(`${a.ordinary.length} ledger-raised notices sent`);
  if (a.damage.length !== 1) problems.push(`${a.damage.length} book-damaged notices sent, not one`);
  for (const n of a.damage) {
    if (!schemas.validate('urn:atra:zero:crash:notice', n).valid) problems.push('a notice breaks its schema');
    if (n.kind !== 'book-damaged') problems.push(`a notice of kind ${String(n.kind)}`);
    if (n.campaign !== s.campaign || n.generation !== s.generation) problems.push(`a notice for ${n.campaign} generation ${n.generation}`);
    if (!accepted.some(x => canonicalJson(x as Json) === canonicalJson(n as unknown as Json))) {
      problems.push(`a notice naming unexpected report ${n.cause.report} and check ${n.failed}`);
    }
  }
  return problems;
}

test("M1.18o's damage checks pass against M1.17's phase 1", async () => {
  deepStrictEqual(await openingDamageChecks(opening), []);
});

// The oracle's own vectors, through the whole opening. M1.18o's checks can't be run on it unchanged: their lawful books
// include an open `next`, which no opening can finish before M3 gives a `next` its stages (`NextStages`). So each half
// is bound to the same vectors here, and what M3 owes is named.
test("M1.18h: every one of M1.18o's damage forks is refused book-damaged by the engine's whole opening, twice, writing nothing, with the one notice it sends the steward naming the oracle's first failing record", async () => {
  for (const f of forks) {
    const { handle, writes } = kept(f.store);
    let previous: OpeningRefusalObservation | undefined;
    for (const attempt of [1, 2]) {
      const seen = await wholeOpening(handle, writes);
      checkRefusedOpening(seen.refusalEvidence, expectedDamage(f));
      if (previous !== undefined) deepStrictEqual(seen.refusalEvidence.before, previous.after, `${f.name}: retry acquired another image`);
      previous = seen.refusalEvidence;
      deepStrictEqual(damageProblems(f, seen), [], `${f.name}, attempt ${attempt}`);
    }
    deepStrictEqual(writes, [], `${f.name}: nothing written across both attempts`);
  }
});

test('a refused damage attempt needs its detached physical end and outside delivery', async () => {
  const fork = forks.find(f => f.failed.includes('chain') && f.commit > 0)!;
  const { handle, writes } = kept(fork.store);
  const { refusalEvidence: actual } = await wholeOpening(handle, writes);
  const expected = expectedDamage(fork);
  checkRefusedOpening(actual, expected);
  const notice = actual.events[0]!;
  ok(notice.kind === 'outside-notice');
  throws(() => checkRefusedOpening({ ...actual, events: [{ kind: 'write' }, notice] }, expected),
    /P8-I2: refused opening performed an unowed action/);
  throws(() => checkRefusedOpening({ ...actual, events: [notice, { kind: 'admission' }] }, expected),
    /P8-I2: refused opening performed an unowed action/);
  throws(() => checkRefusedOpening({ ...actual, events: [{ ...notice, recipient: 'preparer' }] }, expected),
    /P8-I1: expected one final outside notice/);
  throws(() => checkRefusedOpening({ ...actual, events: [notice, notice] }, expected),
    /P8-I1: expected one final outside notice/);
  throws(() => checkRefusedOpening({ ...actual, events: [{ ...notice, store: { ...notice.store, genesis: '{}' } }] }, expected),
    /P8-I2: refused opening changed the store before its notice/);
  throws(() => checkRefusedOpening({ ...actual, after: { ...actual.after, commits: actual.after.commits.slice(1) } }, expected),
    /P8-I2: refused opening changed the store after its notice/);
});

test('the refused opening gate detects a backing store rewrite when the damage is reported', async () => {
  const fork = forks.find(f => f.failed.includes('chain') && f.commit > 0 &&
    f.store.commits.some(c => c.entries.length));
  ok(fork, 'the chain-damage census includes a store with a book entry');
  const entryCommit = fork.store.commits.findIndex(c => c.entries.length);
  const { handle, writes } = kept(fork.store);
  let reportingDamage = false;
  const broken: StoreHandle = {
    ...handle,
    report(commit) {
      reportingDamage = true;
      return handle.report(commit);
    },
    read() {
      return handle.read().map((commit, index) => !reportingDamage || index !== entryCommit ? commit : {
        ...commit, entries: commit.entries.map((entry, n) => n === 0 ? { ...entry, prev: 'fa'.repeat(32) } : entry),
      });
    },
  };
  const observed = await wholeOpening(broken, writes);
  deepStrictEqual(damageProblems(fork, observed), []);
  throws(() => checkRefusedOpening(observed.refusalEvidence, expectedDamage(fork)),
    /P8-I2: refused opening changed the store before its notice/);
});

test('M1.18h: the damage observer refuses a missing, doubled, misnamed or misdirected notice, and an ordinary one alongside', async () => {
  const f = forks.find((x) => x.failed.includes('chain') && x.commit > 0)!;
  const { handle, writes } = kept(f.store);
  const good = await wholeOpening(handle, writes);
  deepStrictEqual(damageProblems(f, good), []);
  const n = good.damage[0]!;
  const other = f.store.reports.find((r) => r !== n.cause.report)!;
  const raised: Raised = { notice: { campaign: n.campaign, generation: n.generation, kind: 'tail-dropped', cause: { commit: 1, at: 0, n: 0 }, bytes: 1, report: other }, position: { commit: 1, at: 0, n: 0 } };
  const controls: [string, Attempt][] = [
    ['no notice sent', { ...good, damage: [] }],
    ['the notice sent twice', { ...good, damage: [n, n] }],
    ['another record\'s report', { ...good, damage: [{ ...n, cause: { report: other } }] }],
    ['another check', { ...good, damage: [{ ...n, failed: n.failed === 'ledger' ? 'genesis' : 'ledger' }] }],
    ['another kind', { ...good, damage: [{ ...n, kind: 'copy-failed' } as unknown as BookDamagedNotice] }],
    ['another campaign', { ...good, damage: [{ ...n, campaign: `${n.campaign}x` }] }],
    ['another generation', { ...good, damage: [{ ...n, generation: n.generation + 1 }] }],
    ['an ordinary notice as well', { ...good, ordinary: [raised] }],
    ['a commit written', { ...good, writes: [f.store.commits[0]!] }],
    ['not refused', { ...good, refused: undefined }],
  ];
  for (const [name, a] of controls) ok(damageProblems(f, a).length > 0, `the observer passes ${name}`);
  // An ordinary notice on the second attempt alone: the first attempt can't stand for the second.
  const second = await wholeOpening(handle, writes);
  ok(damageProblems(f, { ...second, ordinary: [raised] }).length > 0, 'the observer passes an ordinary notice on attempt 2 only');
});

/**
 * What a lawful book's opening must write, from the book alone (section 9, steps 3 to 7; section 7, *Runs*): its
 * opening commit, holding only the *opening* record, in a new life of the store's generation, under the release the
 * latest opening names, at the book's head; then, in phase 3, one *run started* for each occasion its history leaves
 * owed, and nothing else. Which occasions are owed is enumerated by hand from each history below, not read from the
 * engine. Every run started is a commit of no entries, with the first run's cutoff and a deadline five minutes from
 * now (section 7).
 */
const RUN_MINUTES = 5;
const owedRuns: Readonly<Record<string, readonly { readonly key: string; readonly n: number; readonly kind: string; readonly asOf: number }[]>> = {
  // An admission and its receipt: no occasion.
  'a message admitted and answered with its batch': [],
  // The pass's second run failed, and its occasion closed empty in that commit: nothing owed (its committed-empty
  // notice, unacknowledged, is sent again at opening).
  'the pass failed twice and committed empty': [],
  // A glance's wait settled at its deadline: a wait is no run, and its occasion was never started: nothing owed until
  // a trigger makes it so (M3's).
  'a glance answered waiting at its deadline, naming its own step': [],
  // The pass's first run ended failed at commit 8 with its occasion not closed: its second run is owed, at its first
  // run's cutoff (entry 1).
  "the fifth refusal with its run's failure": [{ key: '["pass",1]', n: 2, kind: 'the pass', asOf: 1 }],
  // A next refused: no occasion.
  'a next refused, with its admission and receipt': [],
  // The examination's run committed and its occasion closed at commit 5: nothing owed.
  "a next's wait settled by its finding, then its end with its receipt": [],
};
/** The one lawful book whose opening is M3's: a `next` admitted with its head and no end needs its stages to finish. */
const STAGED = "a next's wait settled by its finding, then its end with its receipt, through its accepted head";

function expectedOpening(s: OracleStore): Commit {
  const records = s.commits.flatMap((c) => c.records);
  const openings = records.filter((r) => r.kind === 'opening');
  const at = s.commits.flatMap((c) => c.entries).at(-1)?.seq ?? 0;
  const commit = s.commits.length + 1;
  return { commit, entries: [], records: [{ kind: 'opening', generation: s.generation, life: openings.length + 1, release: openings.at(-1)!['release'], position: { commit, at, n: 0 } } as LedgerRecord] };
}

function lawfulProblems(name: string, s: OracleStore, a: Attempt): string[] {
  const owed = owedRuns[name];
  if (owed === undefined) return [`${name}: no expectation`];
  const opening = expectedOpening(s);
  const life = (opening.records[0] as unknown as { life: number }).life;
  const at = opening.records[0]!.position.at;
  const deadline = new Date(Date.parse(WRITTEN) + RUN_MINUTES * 60_000).toISOString();
  const expected: Commit[] = [opening, ...owed.map((o, i): Commit => {
    const commit = opening.commit + 1 + i;
    return { commit, entries: [], records: [{ kind: 'run started', run: { generation: s.generation, key: o.key, life, n: o.n }, occasion_kind: o.kind, as_of: o.asOf, deadline, position: { commit, at, n: 0 } } as unknown as LedgerRecord] };
  })];
  const problems: string[] = [];
  if (a.refused !== undefined) problems.push(`refused: ${String(a.refused)}`);
  if (a.stopped !== undefined) problems.push(`its loop stopped: ${String((a.stopped as { stopped?: unknown }).stopped ?? a.stopped)}`);
  if (a.damage.length > 0) problems.push('a book-damaged notice sent');
  // Every notice the book raised and the steward hasn't acknowledged is sent at once at opening (section 9, *The
  // steward's notices*), each once here: no minute passes.
  const records = s.commits.flatMap((c) => c.records);
  const acknowledged = new Set(records.filter((r) => r.kind === 'notice acknowledged').map((r) => canonicalJson(r['raised'] as Json)));
  const resent = records.filter((r) => r.kind === 'notice raised' && !acknowledged.has(canonicalJson(r.position as unknown as Json)))
    .map((r) => canonicalJson({ notice: r['notice'], position: r.position } as unknown as Json));
  const sent = a.ordinary.map((r) => canonicalJson(r as unknown as Json));
  if (canonicalJson(sent) !== canonicalJson(resent)) problems.push(`notices sent ${canonicalJson(sent)}, not ${canonicalJson(resent)}`);
  const seen = a.writes.map((c) => canonicalJson(c as unknown as Json));
  const want = expected.map((c) => canonicalJson(c as unknown as Json));
  if (seen.length !== want.length) problems.push(`${seen.length} commits written, not ${want.length}`);
  for (let i = 0; i < Math.max(seen.length, want.length); i++) if (seen[i] !== want[i]) problems.push(`commit ${i + 1}: ${seen[i] ?? 'missing'} is not ${want[i] ?? 'nothing'}`);
  return problems;
}

test("M1.18h: each of M1.18o's lawful books opens through the engine's whole opening, writing exactly its opening commit and the run starts its history owes, its loop going idle; the open next alone is refused, for M3's stages", async () => {
  const deferred: string[] = [];
  for (const { name, store: s } of lawful) {
    const { handle, writes } = kept(s);
    const a = await wholeOpening(handle, writes);
    if (name === STAGED) {
      ok(a.refused instanceof RangeError && /the open next is owed, and this build has no stages to finish it/.test(a.refused.message), `${name}: refused only for its open next (${String(a.refused)})`);
      deepStrictEqual(a.writes.map((c) => canonicalJson(c as unknown as Json)), [canonicalJson(expectedOpening(s) as unknown as Json)], `${name}: its opening commit alone`);
      deepStrictEqual(a.damage.length, 0, `${name}: no book-damaged notice`);
      ok(lawfulProblems(name, s, a).length > 0, `${name}: not credited as opened`);
      deferred.push(name);
      continue;
    }
    deepStrictEqual(lawfulProblems(name, s, a), [], name);
  }
  // Deferred to M3: the one lawful book that leaves a `next` open, which its stages finish (Part 2, section 6).
  deepStrictEqual(deferred, [STAGED]);
  deepStrictEqual(Object.keys(owedRuns).length + 1, lawful.length, 'every lawful book has its expectation');
});

test('M1.18h: the lawful observer refuses a missing, doubled or wrong run start, a stopped loop, and a phase-3 start that was never written', async () => {
  const name = "the fifth refusal with its run's failure";
  const s = lawful.find((l) => l.name === name)!.store;
  const { handle, writes } = kept(s);
  const good = await wholeOpening(handle, writes);
  deepStrictEqual(lawfulProblems(name, s, good), []);
  const [open, start] = good.writes as [Commit, Commit];
  const run = start.records[0] as unknown as Record<string, unknown> & { run: Record<string, unknown> };
  const as = (r: Record<string, unknown>): Commit => ({ ...start, records: [r as unknown as LedgerRecord] });
  const controls: [string, Attempt][] = [
    ['the start omitted', { ...good, writes: [open] }],
    ['the start doubled', { ...good, writes: [open, start, { ...start, commit: start.commit + 1 }] }],
    ['the wrong run', { ...good, writes: [open, as({ ...run, run: { ...run.run, n: 1 } })] }],
    ['the wrong life', { ...good, writes: [open, as({ ...run, run: { ...run.run, life: 1 } })] }],
    ['the wrong cutoff', { ...good, writes: [open, as({ ...run, as_of: 2 })] }],
    ['the wrong deadline', { ...good, writes: [open, as({ ...run, deadline: '2026-12-05T09:10:00.000Z' })] }],
    ['an entry written with it', { ...good, writes: [open, { ...start, entries: [s.commits[0]!.entries[0] ?? { seq: 1, batch: 1, prev: '' }] }] }],
    ['the loop stopped', { ...good, stopped: { stopped: new Error('a serve failed') } }],
    ['a notice sent that the book never raised', { ...good, ordinary: [{ notice: { campaign: s.campaign, generation: 1, kind: 'committed-empty', cause: { commit: 8, at: 1, n: 0 } }, position: { commit: 8, at: 1, n: 0 } }] }],
  ];
  for (const [label, a] of controls) ok(lawfulProblems(name, s, a).length > 0, `the observer passes ${label}`);
  // The engine itself, its phase-3 start killed in the store: the loop stops before anything is written for the run.
  const killed = kept(s, 2);
  const k = await wholeOpening(killed.handle, killed.writes);
  ok(lawfulProblems(name, s, k).length > 0, 'a killed phase-3 start passes');
  ok(k.stopped !== undefined || k.refused !== undefined, 'a killed phase-3 start leaves the loop running');
});
