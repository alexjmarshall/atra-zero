// M1.15: what the occasions decide, committed by the engine's own writer under the ledger's schemas, and judged
// lawful commit by commit by the ledger's fold (Part 8, sections 4 and 7): runs and their numbers, the first
// cutoff, the failure that makes two with its close, empty commit and notice in one commit, a finding exhausted,
// an interrupted run never counted, and pin 10's confirmed exit from the supervisor.
import { deepStrictEqual, equal } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import { requestDigest, submissionToken, type OccasionKind, type RecordDraft, type Run } from '../../src/core/ledger.ts';
import { deliver, Occasions, RUN_MS, type Failure } from '../../src/core/occasions.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { FakeSupervisor } from '../../src/core/testing/fake-supervisor.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter, type Written } from '../../src/core/writer.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = canonicalJson({ campaign: 'M1.15: a made-up occasion' });
const secrets = conformanceSecrets();
const WRITTEN = '2026-12-05T09:00:00Z';
const T0 = Date.parse(WRITTEN);
const RELEASE = 'ab'.repeat(32);
const CAMPAIGN = 'm1-15';
const KEY = canonicalJson(['pass', 'summer']);

/** The empty commit's entry stands in for Part 4, section 6's, whose contents are not this task's. */
// A lawful entry standing for a batch's content (the writer's checks refuse a world entry whose `what` has no row: M1.9c).
const empty: EntryDraft = { kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: { day: '1495-09-16' }, payload: { text: 'The empty commit.' } };

class Engine {
  readonly store = new MemoryStore(genesis);
  readonly clock = new FakeClock(T0);
  readonly fold = new LedgerFold(schemas);
  occasions = new Occasions();
  writer!: BookWriter;
  life = 0;

  async write(order: Parameters<BookWriter['write']>[0]): Promise<Written> {
    const w = await this.writer.write(order);
    const [stored] = await this.store.commits(w.commit, w.commit);
    deepStrictEqual(this.fold.take(stored!), [], `commit ${w.commit} is lawful`);
    this.occasions.observe(w);
    return w;
  }

  /** An opening: the administrative commit, every run of an earlier life ended *interrupted* in it, as phase 1 does. */
  async open(owed: readonly [string, OccasionKind, number][]): Promise<void> {
    this.life += 1;
    this.writer = await BookWriter.open({ store: this.store, schemas, secrets, clock: this.clock });
    this.occasions = Occasions.from(await this.store.commits(1, (await this.store.head()).commit));
    for (const [key, kind, asOf] of owed) this.occasions.owe(key, kind, asOf);
    const ends: RecordDraft[] = [];
    for (const [key] of owed) { const r = this.occasions.running(key); if (r !== undefined) ends.push({ kind: 'run ended', run: r, outcome: 'interrupted' }); }
    await this.write({ records: [{ kind: 'opening', generation: 1, life: this.life, release: RELEASE }, ...ends], written: WRITTEN });
  }

  async start(key: string): Promise<Run | undefined> {
    const drafts = this.occasions.starting(key, 1, this.life, this.clock.now());
    if (drafts === undefined) return undefined;
    await this.write({ records: drafts, written: WRITTEN });
    return this.occasions.running(key);
  }

  /** A failure's commit: with the failure that makes two, its close, empty commit and notice, all in one. */
  async fail(f: Failure): Promise<Written> {
    const head = this.writer.head;
    if (f.closes === undefined) return this.write({ records: f.records, written: WRITTEN });
    if (f.closes === 'exhausted') {
      const cause = { commit: head.commit + 1, at: head.chain.seq, n: f.records.length };
      return this.write({ records: [...f.records, this.occasions.notice(f, CAMPAIGN, cause)], written: WRITTEN });
    }
    const batch = head.chain.seq + 1;
    const cause = { commit: head.commit + 1, at: batch, n: f.records.length + 1 };
    return this.write({ entries: [empty], records: [...f.records, this.occasions.emptyClose(f, batch), this.occasions.notice(f, CAMPAIGN, cause, batch)], written: WRITTEN });
  }

  async deadline(key: string): Promise<Failure> {
    const due = this.occasions.timers().find((t) => t.occasion === key)!;
    this.clock.set(due.at);
    const f = this.occasions.onDeadline(due, this.clock.now())!;
    await this.fail(f);
    return f;
  }
}

test('M1.15: the pass fails twice: its second failure, close, empty commit and notice in one lawful commit', async () => {
  const e = new Engine();
  await e.open([[KEY, 'the pass', 0]]);
  equal((await e.start(KEY))?.n, 1);
  equal(e.occasions.timers()[0]!.at, T0 + RUN_MS);
  await e.deadline(KEY);
  equal((await e.start(KEY))?.n, 2);
  const f = await e.deadline(KEY);
  equal(f.closes, 'empty');
  equal(e.occasions.state(KEY), 'closed');
  equal(await e.start(KEY), undefined);
  equal(e.fold.state.occasions.get(KEY)?.closed?.outcome, 'empty');
});

test('M1.15: a finding fails twice and is exhausted, with its notice; nothing more starts without a release', async () => {
  const e = new Engine();
  const finding = canonicalJson(['finding', 'well']);
  await e.open([[finding, 'a finding', 0]]);
  await e.start(finding);
  await e.deadline(finding);
  await e.start(finding);
  equal((await e.deadline(finding)).closes, 'exhausted');
  equal(e.occasions.state(finding), 'exhausted');
  equal(await e.start(finding), undefined);
  equal(e.fold.state.occasions.get(finding)?.failures, 2);
});

test('M1.15: a run interrupted by a restart is run again under its number with the first cutoff, and never counted', async () => {
  const e = new Engine();
  const answer = canonicalJson(['answer', 'letter']);
  await e.open([[answer, 'an answer', 0]]);
  await e.start(answer);
  await e.open([[answer, 'an answer', 0]]);
  const again = await e.start(answer);
  deepStrictEqual(again, { key: answer, n: 1, generation: 1, life: 2 });
  equal(e.fold.state.occasions.get(answer)?.failures, 0);
  deepStrictEqual(e.occasions.runs(answer).map((r) => [r.run.life, r.ended]), [[1, 'interrupted'], [2, undefined]]);
});

test("M1.15: the supervisor's confirmed exit of the running run fails it; a lost connection and an earlier life's exit don't", async () => {
  const e = new Engine();
  const supervisor = new FakeSupervisor();
  const failures: Failure[] = [];
  let arrivals = 0;
  // Each report is handed over as a delivery at the instant it arrives, and decided as the writer's order takes it.
  supervisor.onReport((report) => { const f = e.occasions.onReport(deliver(report, e.clock.now(), ++arrivals)); if (f !== undefined) failures.push(f); });
  await e.open([[KEY, 'the pass', 0]]);
  const first = (await e.start(KEY))!;
  await e.open([[KEY, 'the pass', 0]]);
  const run = (await e.start(KEY))!;
  supervisor.start(run);
  supervisor.lose(run);
  supervisor.exit(first);
  equal(failures.length, 0);
  supervisor.exit(run);
  equal(failures.length, 1);
  await e.fail(failures[0]!);
  equal(e.fold.state.occasions.get(KEY)?.failures, 1);
  equal((await e.start(KEY))?.n, 2);
});

/** A submission's admission: its run and ordinal in `from` (A41), its contents opaque here (Part 6's are M3's). */
const submission = (run: Run, ordinal: number): RecordDraft => {
  const request = { from: { run: { ...run }, ordinal }, items: [{ opaque: true }] };
  return { kind: 'admission', token: submissionToken(run, ordinal), sender: { party: 'preparer', campaign: CAMPAIGN }, generation: 1, operation: 'submission', digest: requestDigest('submission', request), request };
};

test('M1.15: an accepted submission commits its admission, receipt, batch, the run\'s end and the close, in one lawful commit', async () => {
  const e = new Engine();
  const answer = canonicalJson(['answer', 'letter']);
  await e.open([[answer, 'an answer', 0]]);
  const run = (await e.start(answer))!;
  deepStrictEqual(e.occasions.admit(run, 1), { as: 'live', run });
  const batch = e.writer.head.chain.seq + 1;
  const token = submissionToken(run, 1);
  await e.write({
    entries: [empty], request: token, records: [submission(run, 1), ...e.occasions.onAccepted(run, batch)],
    receipt: { token, generation: 1, answer: 'wrote', earlier: [] }, written: WRITTEN,
  });
  equal(e.occasions.state(answer), 'closed');
  deepStrictEqual(e.occasions.admit(run, 2), { as: 'attempt-closed' });
  equal(e.fold.state.occasions.get(answer)?.closed?.outcome, 'committed');
});

// M1.19c: a preparer's submission for a run of another generation than the running run's, as one from before a restore
// is, is refused `attempt-closed`, admitting and writing nothing (Part 8, section 10, *What the restored store had
// admitted*); the running run's own is live.
test("M1.19c: a submission naming its run in another generation is attempt-closed; the running run's is live", async () => {
  const e = new Engine();
  const answer = canonicalJson(['answer', 'letter']);
  await e.open([[answer, 'an answer', 0]]);
  const run = (await e.start(answer))!;
  const head = e.writer.head;
  deepStrictEqual(e.occasions.admit({ ...run, generation: run.generation + 1 }, 1), { as: 'attempt-closed' });
  deepStrictEqual(e.writer.head, head, 'nothing written');
  deepStrictEqual(e.occasions.admit(run, 1), { as: 'live', run });
});

test('M1.15: five distinct refusals, one ordinal resent: the fifth commits its receipt with the run\'s failure, lawfully', async () => {
  const e = new Engine();
  const answer = canonicalJson(['answer', 'letter']);
  await e.open([[answer, 'an answer', 0]]);
  const run = (await e.start(answer))!;
  const refuse = async (ordinal: number, failure?: Failure): Promise<void> => {
    const token = submissionToken(run, ordinal);
    await e.write({ records: [submission(run, ordinal), ...(failure?.records ?? [])], receipt: { token, generation: 1, answer: 'refused', earlier: [], reply: { refused: [{ code: 'made-up', path: '/items/0', stands_if: 'a scripted refusal' }] } }, written: WRITTEN });
  };
  for (const ordinal of [1, 2, 3, 4]) { equal(e.occasions.onRefused(run, ordinal), undefined); await refuse(ordinal); }
  deepStrictEqual(e.occasions.admit(run, 4), { as: 'resend' });
  equal(e.occasions.onRefused(run, 4), undefined, 'a resent ordinal is no fifth refusal');
  const f = e.occasions.onRefused(run, 5)!;
  equal((f.records[0] as { failure?: string }).failure, 'submissions refused');
  await refuse(5, f);
  equal(e.fold.state.occasions.get(answer)?.failures, 1);
  equal((await e.start(answer))?.n, 2);
});
