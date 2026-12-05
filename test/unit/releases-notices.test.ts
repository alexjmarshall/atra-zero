// M1.16: the steward's releases and notices (Part 8, section 7, *The steward's release* and *Notices*; section 9,
// *The steward's notices*; ruling #22), committed by the engine's own writer under the ledger's schemas and judged
// lawful commit by commit by the ledger's fold.
import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import { requestDigest, type OccasionKind, type Position, type RecordDraft, type Run } from '../../src/core/ledger.ts';
import { NOTICE_RESEND_MS, noticeIdentity, Notices } from '../../src/core/notices.ts';
import { Occasions, type Failure } from '../../src/core/occasions.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter, type Written } from '../../src/core/writer.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = canonicalJson({ campaign: 'M1.16: a made-up campaign' });
const secrets = conformanceSecrets();
const WRITTEN = '2026-12-05T09:00:00Z';
const T0 = Date.parse(WRITTEN);
const RELEASE = 'ab'.repeat(32);
const CAMPAIGN = 'm1-16';
const FINDING = canonicalJson(['finding', 'well']);
const PASS = canonicalJson(['pass', 'summer']);

const empty: EntryDraft = { kind: 'world', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: { day: '1495-09-16' }, payload: { what: 'the empty commit', fields: {} } };

/**
 * A steward's request's admission. How his release names its occasion, and his acknowledgement its notice, on the
 * wire is not this task's: the payload here is the test's own stand-in, kept whole as the admission keeps any.
 */
const steward = (operation: 'release' | 'acknowledgement', token: string, request: { readonly [k: string]: import('../../src/core/canonical.ts').Json }): RecordDraft =>
  ({ kind: 'admission', token, sender: { party: 'steward', campaign: CAMPAIGN }, generation: 1, operation, digest: requestDigest(operation, request), request });

class Engine {
  readonly store = new MemoryStore(genesis);
  readonly clock = new FakeClock(T0);
  readonly fold = new LedgerFold(schemas);
  occasions = new Occasions();
  notices = new Notices();
  writer!: BookWriter;
  life = 0;

  async write(order: Parameters<BookWriter['write']>[0]): Promise<Written> {
    const w = await this.writer.write(order);
    const [stored] = await this.store.commits(w.commit, w.commit);
    deepStrictEqual(this.fold.take(stored!), [], `commit ${w.commit} is lawful`);
    this.occasions.observe(w);
    this.notices.observe(w);
    return w;
  }

  async open(owed: readonly [string, OccasionKind, number][]): Promise<void> {
    this.life += 1;
    this.writer = await BookWriter.open({ store: this.store, schemas, secrets, clock: this.clock });
    const commits = await this.store.commits(1, (await this.store.head()).commit);
    this.occasions = Occasions.from(commits);
    this.notices = Notices.from(commits);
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

  async fail(key: string): Promise<Failure> {
    const due = this.occasions.timers().find((t) => t.occasion === key)!;
    this.clock.set(due.at);
    const f = this.occasions.onDeadline(due, this.clock.now())!;
    const head = this.writer.head;
    if (f.closes === undefined) await this.write({ records: f.records, written: WRITTEN });
    else if (f.closes === 'exhausted') {
      await this.write({ records: [...f.records, this.occasions.notice(f, CAMPAIGN, { commit: head.commit + 1, at: head.chain.seq, n: f.records.length })], written: WRITTEN });
    } else {
      const batch = head.chain.seq + 1;
      const cause = { commit: head.commit + 1, at: batch, n: f.records.length + 1 };
      await this.write({ entries: [empty], records: [...f.records, this.occasions.emptyClose(f, batch), this.occasions.notice(f, CAMPAIGN, cause, batch)], written: WRITTEN });
    }
    return f;
  }

  /** The steward asks for a release: granted, its record and *operational* receipt in his request's commit; or refused. */
  async release(key: string, token: string): Promise<'granted' | 'release-pending'> {
    const v = this.occasions.release(key, token);
    const admission = steward('release', token, { occasion: key });
    if (v.as === 'granted') {
      await this.write({ records: [admission, v.record], receipt: { token, generation: 1, answer: 'operational', earlier: [], ownRecords: true, reply: { done: 'granted' } }, written: WRITTEN });
      return 'granted';
    }
    await this.write({ records: [admission], receipt: { token, generation: 1, answer: 'refused', earlier: [], reply: { refused: [{ code: v.code, path: '', stands_if: 'the finding is exhausted, with no number authorised' }] } }, written: WRITTEN });
    return v.code;
  }

  async acknowledge(raised: Position, token: string): Promise<void> {
    const record = this.notices.acknowledge(raised, token)!;
    await this.write({ records: [steward('acknowledgement', token, { raised: { ...raised } }), record], receipt: { token, generation: 1, answer: 'operational', earlier: [], ownRecords: true, reply: { done: 'acknowledged' } }, written: WRITTEN });
  }

  async exhaust(): Promise<void> {
    await this.open([[FINDING, 'a finding', 0]]);
    await this.start(FINDING);
    await this.fail(FINDING);
    await this.start(FINDING);
    equal((await this.fail(FINDING)).closes, 'exhausted');
  }
}

test('M1.16: a release asked of a finding not exhausted, or of the pass, is refused release-pending, lawfully', async () => {
  const e = new Engine();
  await e.open([[FINDING, 'a finding', 0], [PASS, 'the pass', 0]]);
  equal(await e.release(FINDING, 'rel-owed-steward-token-xxxx'), 'release-pending');
  await e.start(FINDING);
  equal(await e.release(FINDING, 'rel-running-steward-token-xxxx'), 'release-pending');
  await e.fail(FINDING);
  equal(await e.release(FINDING, 'rel-one-failure-steward-token-xxxx'), 'release-pending');
  equal(await e.release(PASS, 'rel-pass-steward-token-xxxx'), 'release-pending');
  equal(await e.release(canonicalJson(['finding', 'unknown']), 'rel-unknown-steward-token-xxxx'), 'release-pending');
});

test('M1.16: an exhausted finding released: one number authorised, its first run uses the grant in its own commit', async () => {
  const e = new Engine();
  await e.exhaust();
  equal(e.occasions.state(FINDING), 'exhausted');
  equal(await e.start(FINDING), undefined, 'nothing starts without a release');
  equal(await e.release(FINDING, 'rel-a-steward-token-xxxx'), 'granted');
  equal(e.occasions.state(FINDING), 'owed');
  equal(await e.release(FINDING, 'rel-b-steward-token-xxxx'), 'release-pending', 'a number authorised refuses a second release');
  const grant = e.occasions.grant(FINDING)!;
  const drafts = e.occasions.starting(FINDING, 1, e.life, e.clock.now())!;
  deepStrictEqual(drafts.map((d) => d.kind), ['run started', 'release used']);
  deepStrictEqual((drafts[0] as { grant?: Position }).grant, grant);
  const run = (await e.start(FINDING))!;
  equal(run.n, 3);
  equal(e.fold.state.occasions.get(FINDING)?.grant?.used, true);
});

test('M1.16: a released number interrupted runs again on the same grant, with no new release and none allowed; failed, it is exhausted again', async () => {
  const e = new Engine();
  await e.exhaust();
  await e.release(FINDING, 'rel-a-steward-token-xxxx');
  const grant = e.occasions.grant(FINDING)!;
  await e.start(FINDING);
  await e.open([[FINDING, 'a finding', 0]]);
  equal(e.occasions.state(FINDING), 'owed');
  equal(await e.release(FINDING, 'rel-b-steward-token-xxxx'), 'release-pending', 'no new release while the number is authorised');
  const drafts = e.occasions.starting(FINDING, 1, e.life, e.clock.now())!;
  deepStrictEqual(drafts.map((d) => d.kind), ['run started'], 'the rerun uses no release again');
  deepStrictEqual((drafts[0] as { grant?: Position }).grant, grant, 'it names the same grant');
  deepStrictEqual(await e.start(FINDING), { key: FINDING, n: 3, generation: 1, life: 2 });
  const f = await e.fail(FINDING);
  equal(f.closes, 'exhausted');
  equal(e.occasions.state(FINDING), 'exhausted');
  equal(e.occasions.grant(FINDING), undefined);
  equal(await e.start(FINDING), undefined, 'the next number needs a fresh release');
  equal(await e.release(FINDING, 'rel-c-steward-token-xxxx'), 'granted');
  equal((await e.start(FINDING))?.n, 4);
});

test('M1.16: a release survives a restart before its use; an exhausted finding stays exhausted across an opening', async () => {
  const e = new Engine();
  await e.exhaust();
  await e.open([[FINDING, 'a finding', 0]]);
  equal(e.occasions.state(FINDING), 'exhausted', 'no opening releases a finding');
  await e.release(FINDING, 'rel-a-steward-token-xxxx');
  await e.open([[FINDING, 'a finding', 0]]);
  equal(e.occasions.state(FINDING), 'owed');
  const drafts = e.occasions.starting(FINDING, 1, e.life, e.clock.now())!;
  deepStrictEqual(drafts.map((d) => d.kind), ['run started', 'release used']);
  equal((await e.start(FINDING))?.n, 3);
});

test('M1.16: notices are sent once durable, every minute while unacknowledged, at reconnection and after an opening; two exhaustions are two notices', async () => {
  const e = new Engine();
  await e.exhaust();
  const [first] = e.notices.due(e.clock.now());
  ok(first !== undefined);
  equal(first.notice.kind, 'preparer-exhausted');
  deepStrictEqual(first.notice.cause, first.position, "its identity is the raising record's position");
  deepStrictEqual(e.notices.due(e.clock.now() + NOTICE_RESEND_MS - 1), [], 'not again before a minute');
  equal(e.notices.due(e.clock.now() + NOTICE_RESEND_MS).length, 1, 'again after a minute');
  e.notices.reconnected();
  equal(e.notices.due(e.clock.now() + NOTICE_RESEND_MS).length, 1, 'again at reconnection');
  await e.open([[FINDING, 'a finding', 0]]);
  equal(e.notices.due(e.clock.now()).length, 1, 'due at once after an opening, never waiting for one');
  await e.release(FINDING, 'rel-a-steward-token-xxxx');
  equal(e.notices.unacknowledged().length, 1, 'a release resolves no notice');
  await e.start(FINDING);
  await e.fail(FINDING);
  const ids = e.notices.unacknowledged().map((r) => noticeIdentity(r.notice));
  equal(new Set(ids).size, 2, 'exhausted after the second and the third failure: two notices');
  deepStrictEqual(e.notices.unacknowledged().map((r) => r.notice.concerns?.n), [2, 3]);
});

test('M1.16: a notice acknowledged twice, each with its own token, gets two records and receipts; it stops the sending and nothing else', async () => {
  const e = new Engine();
  await e.open([[PASS, 'the pass', 0]]);
  await e.start(PASS);
  await e.fail(PASS);
  await e.start(PASS);
  await e.fail(PASS);
  const [raised] = e.notices.unacknowledged();
  equal(raised!.notice.kind, 'committed-empty');
  await e.acknowledge(raised!.position, 'ack-1-steward-token-xxxx');
  deepStrictEqual(e.notices.due(e.clock.now() + 10 * NOTICE_RESEND_MS), [], 'acknowledged, it is sent no more');
  await e.acknowledge(raised!.position, 'ack-2-steward-token-xxxx');
  deepStrictEqual([...e.fold.state.notices.values()].map((n) => n.acknowledged), [true], 'the fold holds one notice, acknowledged');
  equal((await e.store.commits(1, e.writer.head.commit)).flatMap((c) => c.records).filter((r) => r.text.includes('"notice acknowledged"')).length, 2, 'two records, one per token');
  equal(e.occasions.state(PASS), 'closed', 'the acknowledgement changes no occasion');
  await e.open([[PASS, 'the pass', 0]]);
  deepStrictEqual(e.notices.due(e.clock.now()), [], 'acknowledged before the opening, not sent after it');
  equal(e.notices.get(raised!.position)?.acknowledged, true);
  equal(e.notices.acknowledge({ commit: 999, at: 0, n: 0 }, 'ack-3-steward-token-xxxx'), undefined, 'no notice was raised there');
});

test('M1.16: an acknowledgement authorises no run of an exhausted finding', async () => {
  const e = new Engine();
  await e.exhaust();
  const [raised] = e.notices.unacknowledged();
  await e.acknowledge(raised!.position, 'ack-1-steward-token-xxxx');
  equal(e.occasions.state(FINDING), 'exhausted');
  equal(await e.start(FINDING), undefined);
});
