// M1.16: the steward's releases and notices (Part 8, section 7, *The steward's release* and *Notices*; section 9,
// *The steward's notices*; ruling #22), committed by the engine's own writer under the ledger's schemas and judged
// lawful commit by commit by the ledger's fold. Every release and acknowledgement is the steward's request through
// the real request desk (steward.ts's operations), its commit made by the real writer; a restart is a fresh desk
// seeded from the store, as an opening's is (M1.16-r0-F1).
import { deepStrictEqual, equal, ok, rejects } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import type { OccasionKind, Position, RecordDraft, Run } from '../../src/core/ledger.ts';
import { NOTICE_RESEND_MS, noticeIdentity, Notices } from '../../src/core/notices.ts';
import { Occasions, type Failure } from '../../src/core/occasions.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk, RequestUnserved } from '../../src/core/requests.ts';
import { comparePointers, schemaFaults } from '../../src/core/refusal-paths.ts';
import { stewardOperations } from '../../src/core/steward.ts';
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

// A lawful entry standing for a batch's content (the writer's checks refuse a world entry whose `what` has no row: M1.9c).
const empty: EntryDraft = { kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: { day: '1495-09-16' }, payload: { text: 'The empty commit.' } };

const STEWARD: Sender = { party: 'steward', campaign: CAMPAIGN };
const LIENHART: Sender = { party: 'relay', campaign: CAMPAIGN, player: 'lienhart' };
type Raw = Record<string, unknown> & { kind: string; position: Position };
/** What the identity of a notice the steward has been sent is, on the wire. */
const identity = (r: { notice: { campaign: string; generation: number; cause: unknown } }) => ({ campaign: r.notice.campaign, generation: r.notice.generation, cause: r.notice.cause as Position });

class Engine {
  readonly store = new MemoryStore(genesis);
  readonly clock = new FakeClock(T0);
  readonly fold = new LedgerFold(schemas);
  occasions = new Occasions();
  notices = new Notices();
  writer!: BookWriter;
  desk!: RequestDesk;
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
    // A restarted engine's desk: every request the store holds, answered again from its receipt.
    this.desk = new RequestDesk({
      writer: { write: (order) => this.write(order) },
      generation: () => 1,
      operations: stewardOperations({ schemas, occasions: () => this.occasions, notices: () => this.notices, written: () => WRITTEN }),
    });
    this.desk.seed(this.fold.state);
  }

  /** Every record the store holds, parsed, in order. */
  async records(): Promise<Raw[]> {
    return (await this.store.commits(1, this.writer.head.commit)).flatMap((c) => c.records.map((r) => JSON.parse(r.text) as Raw));
  }

  /** A request on the wire, and the records it committed. */
  async ask(operation: string, token: string, payload: unknown, sender: Sender = STEWARD, generation = 1): Promise<{ answer: Answer; wrote: Raw[] }> {
    const before = (await this.records()).length;
    const answer = await this.desk.request({ sender, generation, token, operation, payload: canonicalJson(payload as never) });
    return { answer, wrote: (await this.records()).slice(before) };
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

  /** The steward asks for a release by his token: granted, its record and *operational* receipt in his request's one commit; or refused. */
  async release(key: string, token: string): Promise<'granted' | 'release-pending'> {
    const { answer, wrote } = await this.ask('release', token, { occasion: key });
    ok(answer.kind === 'reply');
    const body = JSON.parse(answer.body) as { answer: string; done?: string; refused?: { code: string; path: string }[] };
    if (body.answer === 'operational') {
      deepStrictEqual(wrote.map((r) => r.kind), ['admission', 'release granted', 'receipt']);
      deepStrictEqual(body, { token, generation: 1, answer: 'operational', done: 'granted' });
      return 'granted';
    }
    deepStrictEqual(wrote.map((r) => r.kind), ['admission', 'receipt'], 'refused in the ledger alone');
    deepStrictEqual(body.refused?.map((r) => [r.code, r.path]), [['release-pending', '/occasion']]);
    return 'release-pending';
  }

  /** The steward acknowledges a notice he was sent, by its whole identity. */
  async acknowledge(named: unknown, token: string): Promise<Answer> {
    return (await this.ask('acknowledgement', token, { notice: named })).answer;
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
  await e.acknowledge(identity(raised!), 'ack-1-steward-token-xxxx');
  deepStrictEqual(e.notices.due(e.clock.now() + 10 * NOTICE_RESEND_MS), [], 'acknowledged, it is sent no more');
  await e.acknowledge(identity(raised!), 'ack-2-steward-token-xxxx');
  deepStrictEqual([...e.fold.state.notices.values()].map((n) => n.acknowledged), [true], 'the fold holds one notice, acknowledged');
  equal((await e.store.commits(1, e.writer.head.commit)).flatMap((c) => c.records).filter((r) => r.text.includes('"notice acknowledged"')).length, 2, 'two records, one per token');
  equal(e.occasions.state(PASS), 'closed', 'the acknowledgement changes no occasion');
  await e.open([[PASS, 'the pass', 0]]);
  deepStrictEqual(e.notices.due(e.clock.now()), [], 'acknowledged before the opening, not sent after it');
  equal(e.notices.get(raised!.position)?.acknowledged, true);
  equal(e.notices.acknowledge({ ...identity(raised!), cause: { commit: 999, at: 0, n: 0 } }, 'ack-3-steward-token-xxxx'), undefined, 'no notice was raised there');
});

test('M1.16: an acknowledgement authorises no run of an exhausted finding', async () => {
  const e = new Engine();
  await e.exhaust();
  const [raised] = e.notices.unacknowledged();
  await e.acknowledge(identity(raised!), 'ack-1-steward-token-xxxx');
  equal(e.occasions.state(FINDING), 'exhausted');
  equal(await e.start(FINDING), undefined);
});

// M1.16-r0-F1: the steward's requests through the real desk, their identity checks and replays.

const reply = (a: Answer): string => {
  ok(a.kind === 'reply', `a reply, not ${JSON.stringify(a)}`);
  return a.body;
};
const refusals = (a: Answer): [string, string][] => (JSON.parse(reply(a)) as { refused: { code: string; path: string; stands_if: string }[] }).refused.map((r) => {
  ok(r.stands_if.length > 0);
  return [r.code, r.path];
});

test('M1.16: a release resent after its finding is exhausted again gets its first reply and writes nothing; a fresh token releases again', async () => {
  const e = new Engine();
  await e.exhaust();
  const first = await e.ask('release', 'rel-a-steward-token-xxxx', { occasion: FINDING });
  deepStrictEqual(first.wrote.map((r) => r.kind), ['admission', 'release granted', 'receipt']);
  const receipt = first.wrote[2]!;
  deepStrictEqual(receipt.records, [first.wrote[1]!.position], "the operational receipt names its own record");
  equal(first.wrote[1]!.occasion, FINDING);
  await e.start(FINDING);
  await e.fail(FINDING);
  equal(e.occasions.state(FINDING), 'exhausted', 'exhausted again');
  const resend = await e.ask('release', 'rel-a-steward-token-xxxx', { occasion: FINDING });
  deepStrictEqual(resend.wrote, [], 'the resend writes nothing');
  equal(reply(resend.answer), reply(first.answer), 'the same bytes');
  equal(e.occasions.state(FINDING), 'exhausted', 'and releases nothing');
  await e.open([[FINDING, 'a finding', 0]]);
  const restarted = await e.ask('release', 'rel-a-steward-token-xxxx', { occasion: FINDING });
  deepStrictEqual(restarted.wrote, []);
  equal(reply(restarted.answer), reply(first.answer), 'the same bytes after a restart');
  deepStrictEqual((await e.ask('release', 'rel-a-steward-token-xxxx', { occasion: PASS })).answer, { kind: 'status', status: 'token-mismatch' }, 'the same token, another target');
  equal(await e.release(FINDING, 'rel-b-steward-token-xxxx'), 'granted');
  equal((await e.start(FINDING))?.n, 4);
});

test('M1.16: a refused release is replayed from its receipt; its schema faults are named by path; anyone but the steward is not served', async () => {
  const e = new Engine();
  await e.open([[FINDING, 'a finding', 0]]);
  const refused = await e.ask('release', 'rel-owed-steward-token-xxxx', { occasion: FINDING });
  deepStrictEqual(refusals(refused.answer), [['release-pending', '/occasion']]);
  const again = await e.ask('release', 'rel-owed-steward-token-xxxx', { occasion: FINDING });
  deepStrictEqual(again.wrote, []);
  equal(reply(again.answer), reply(refused.answer));
  const bad = await e.ask('release', 'rel-bad-steward-token-xxxx', { key: FINDING });
  deepStrictEqual(refusals(bad.answer), [['request-invalid', '/key'], ['request-invalid', '/occasion']]);
  deepStrictEqual(bad.wrote.map((r) => r.kind), ['admission', 'receipt']);
  deepStrictEqual(refusals((await e.ask('release', 'rel-short-steward-token-xxxx', { occasion: 'x' })).answer), [['request-invalid', '/occasion']]);
  const head = e.writer.head.commit;
  await rejects(e.ask('release', 'rel-relay-token-xxxx', { occasion: FINDING }, LIENHART), RequestUnserved);
  deepStrictEqual(await e.ask('release', 'rel-owed-steward-token-xxxx', { occasion: FINDING }, LIENHART), { answer: { kind: 'status', status: 'token-foreign' }, wrote: [] });
  deepStrictEqual(await e.ask('release', 'rel-gen-steward-token-xxxx', { occasion: FINDING }, STEWARD, 2), { answer: { kind: 'status', status: 'generation-changed' }, wrote: [] });
  equal(e.writer.head.commit, head, 'none of them wrote');
});

test('M1.16: acknowledgements by distinct tokens each commit their own record and receipt; the exact resend after a restart replays; another target with the token is token-mismatch', async () => {
  const e = new Engine();
  await e.exhaust();
  const [raised] = e.notices.unacknowledged();
  const named = identity(raised!);
  const one = await e.ask('acknowledgement', 'ack-1-steward-token-xxxx', { notice: named });
  deepStrictEqual(one.wrote.map((r) => r.kind), ['admission', 'notice acknowledged', 'receipt']);
  deepStrictEqual(one.wrote[1]!.raised, named.cause);
  deepStrictEqual(JSON.parse(reply(one.answer)), { token: 'ack-1-steward-token-xxxx', generation: 1, answer: 'operational', done: 'acknowledged' });
  const two = await e.ask('acknowledgement', 'ack-2-steward-token-xxxx', { notice: named });
  deepStrictEqual(two.wrote.map((r) => r.kind), ['admission', 'notice acknowledged', 'receipt'], 'a second valid token: its own record and receipt');
  await e.open([[FINDING, 'a finding', 0]]);
  const resend = await e.ask('acknowledgement', 'ack-1-steward-token-xxxx', { notice: named });
  deepStrictEqual(resend.wrote, []);
  equal(reply(resend.answer), reply(one.answer), 'the same bytes after a restart');
  deepStrictEqual((await e.ask('acknowledgement', 'ack-1-steward-token-xxxx', { notice: { ...named, cause: { ...named.cause, n: named.cause.n + 1 } } })).answer, { kind: 'status', status: 'token-mismatch' });
  deepStrictEqual(await e.ask('acknowledgement', 'ack-1-steward-token-xxxx', { notice: named }, LIENHART), { answer: { kind: 'status', status: 'token-foreign' }, wrote: [] });
  await rejects(e.ask('acknowledgement', 'ack-relay-token-xxxx', { notice: named }, LIENHART), RequestUnserved);
  deepStrictEqual(await e.ask('acknowledgement', 'ack-gen-steward-token-xxxx', { notice: named }, STEWARD, 2), { answer: { kind: 'status', status: 'generation-changed' }, wrote: [] });
  equal((await e.records()).filter((r) => r.kind === 'notice acknowledged').length, 2);
  deepStrictEqual(e.notices.due(e.clock.now() + 10 * NOTICE_RESEND_MS), []);
  equal(e.occasions.state(FINDING), 'exhausted', 'acknowledged, the finding is still exhausted');
});

test('M1.16: an acknowledgement naming no notice the store holds, by its whole identity, is refused notice-unknown in the ledger alone, and replayed', async () => {
  const e = new Engine();
  await e.exhaust();
  const [raised] = e.notices.unacknowledged();
  const named = identity(raised!);
  const wrong = [
    { ...named, campaign: 'another' },
    { ...named, generation: 2 },
    { ...named, cause: { ...named.cause, commit: 999 } },
    { ...named, cause: { ...named.cause, at: named.cause.at + 1 } },
    { ...named, cause: { ...named.cause, n: named.cause.n + 1 } },
  ];
  for (const [i, notice] of wrong.entries()) {
    const token = `ack-wrong-${i}-steward-token-xxxx`;
    const r = await e.ask('acknowledgement', token, { notice });
    deepStrictEqual(refusals(r.answer), [['notice-unknown', '/notice']], JSON.stringify(notice));
    deepStrictEqual(r.wrote.map((x) => x.kind), ['admission', 'receipt']);
    const again = await e.ask('acknowledgement', token, { notice });
    deepStrictEqual(again.wrote, []);
    equal(reply(again.answer), reply(r.answer));
  }
  const schema = [
    [{ notice: { ...named, cause: 'damage report' } }, [['request-invalid', '/notice/cause']]],
    [{ notice: { campaign: named.campaign, generation: named.generation } }, [['request-invalid', '/notice/cause']]],
    [{ notice: { ...named, cause: { commit: 1, at: 0 } } }, [['request-invalid', '/notice/cause/n']]],
    [{ notice: { ...named, kind: 'preparer-exhausted' } }, [['request-invalid', '/notice/kind']]],
    [{ raised: named.cause }, [['request-invalid', '/notice'], ['request-invalid', '/raised']]],
  ] as const;
  for (const [i, [payload, faults]] of schema.entries()) {
    const r = await e.ask('acknowledgement', `ack-schema-${i}-steward-token-xxxx`, payload);
    deepStrictEqual(refusals(r.answer), faults, JSON.stringify(payload));
    deepStrictEqual(r.wrote.map((x) => x.kind), ['admission', 'receipt']);
  }
  equal(e.notices.unacknowledged().length, 1, 'none of them acknowledged it');
  ok((await e.ask('acknowledgement', 'ack-right-steward-token-xxxx', { notice: named })).wrote.some((r) => r.kind === 'notice acknowledged'));
});

test('M1.16-r0-F2: the one public way to start a run is atomic: a released number\'s first start carries its release used', async () => {
  ok(!('start' in Occasions.prototype), 'no public single-record start');
  const e = new Engine();
  await e.exhaust();
  await e.release(FINDING, 'rel-a-steward-token-xxxx');
  const before = (await e.records()).length;
  await e.start(FINDING);
  deepStrictEqual((await e.records()).slice(before).map((r) => r.kind), ['run started', 'release used'], 'one commit');
});

test('M1.16: schema faults in section 39\'s path order, each named once', () => {
  const paths = ['/b', '/a/0', '/a', '/a/10', '/a/2', '/B', '/a~1b'];
  // Inside an array the tokens are indices, compared as numbers.
  deepStrictEqual([...paths].sort((x, y) => comparePointers(x, y, { a: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] })), ['/B', '/a', '/a/0', '/a/2', '/a/10', '/a~1b', '/b']);
  // Inside an object, or past the payload, they are member names, compared by UTF-16 code units (M1.16-r1-F1).
  deepStrictEqual([...paths].sort((x, y) => comparePointers(x, y, { a: { 0: 1, 2: 1, 10: 1 } })), ['/B', '/a', '/a/0', '/a/10', '/a/2', '/a~1b', '/b']);
  deepStrictEqual([...paths].sort((x, y) => comparePointers(x, y, {})), ['/B', '/a', '/a/0', '/a/10', '/a/2', '/a~1b', '/b']);
  deepStrictEqual(schemaFaults(schemas, 'urn:atra:zero:crash:request:release', { 2: 1, 10: 1 }), ['/10', '/2', '/occasion']);
  deepStrictEqual(schemaFaults(schemas, 'urn:atra:zero:crash:request:acknowledgement', { notice: { 2: 1, 10: 1 } }), ['/notice/10', '/notice/2', '/notice/campaign', '/notice/cause', '/notice/generation']);
  deepStrictEqual(schemaFaults(schemas, 'urn:atra:zero:crash:request:release', { 'a/b~': 1, occasion: 3 }), ['/a~1b~0', '/occasion']);
  deepStrictEqual(schemaFaults(schemas, 'urn:atra:zero:crash:request:release', { occasion: FINDING }), []);
});

test('M1.16-r1-F1: numeric-looking members of a refused release or acknowledgement are member names, in code-unit order, through the real desk', async () => {
  const e = new Engine();
  await e.exhaust();
  const cases = [
    ['release', 'rel-numeric-steward-token-xxxx', { 2: 1, 10: 1 }, [['request-invalid', '/10'], ['request-invalid', '/2'], ['request-invalid', '/occasion']]],
    ['acknowledgement', 'ack-numeric-steward-token-xxxx', { notice: { 2: 1, 10: 1 } }, [['request-invalid', '/notice/10'], ['request-invalid', '/notice/2'], ['request-invalid', '/notice/campaign'], ['request-invalid', '/notice/cause'], ['request-invalid', '/notice/generation']]],
  ] as const;
  for (const [operation, token, payload, faults] of cases) {
    const first = await e.ask(operation, token, payload);
    deepStrictEqual(first.wrote.map((r) => r.kind), ['admission', 'receipt'], 'one B20 commit, in the ledger alone');
    const receipt = first.wrote[1]!;
    deepStrictEqual([receipt.answer, receipt.records, receipt.batches], ['refused', undefined, undefined]);
    deepStrictEqual((receipt.reply as { refused: { code: string; path: string }[] }).refused.map((r) => [r.code, r.path]), faults, 'the receipt keeps the order');
    deepStrictEqual(refusals(first.answer), faults, 'and so does the reply');
    const resend = await e.ask(operation, token, payload);
    deepStrictEqual(resend.wrote, [], 'the resend writes nothing');
    equal(reply(resend.answer), reply(first.answer), 'the same bytes');
    await e.open([[FINDING, 'a finding', 0]]);
    const restarted = await e.ask(operation, token, payload);
    deepStrictEqual(restarted.wrote, []);
    equal(reply(restarted.answer), reply(first.answer), 'the same bytes after a restart');
  }
  equal(e.occasions.state(FINDING), 'exhausted', 'nothing released');
  equal(e.notices.unacknowledged().length, 1, 'nothing acknowledged');
});
