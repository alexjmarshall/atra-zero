// M1.16: M1.AMSo's steward target controls bound to the real engine (Part 8, sections 5, 7, 9 and 40). The steward's
// own outbox submits each first request through the real request desk, whose commits the real writer makes and the
// real ledger fold judges; every observation below is read from the store, the wire and the device after the fact,
// never from a case's expectation. The fixture's own identities are translated at input time only, as the oracle
// allows: its notice A and B the notices this store actually
// raised (a variation of one keeps its offset), and the closed stage's occasion the pass this store closed empty.
//
// Deferred, with the reason: the restored stage (cases 21 to 26, 29, 31 and 32) and `auditRestore`, since a restore
// from a checked copy is M1.19's (Part 8, section 10), not yet built; `auditStewardTargets` needs every case, so the
// rest is audited case by case with `auditStep`, `auditRefusalReplay` and `auditReleaseLifecycle`.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import type { OccasionKind, Position, RecordDraft } from '../../src/core/ledger.ts';
import { Notices } from '../../src/core/notices.ts';
import { Occasions } from '../../src/core/occasions.ts';
import { Outbox, type JsonObject, type LinkAnswer, type OutboxChange, type OutboxItem, type OutboxLink, type OutboxStorage } from '../../src/core/outbox.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk, RequestUnserved } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { stewardOperations } from '../../src/core/steward.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { SeededRandomness } from '../../src/core/testing/fake-randomness.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter, type Written } from '../../src/core/writer.ts';
import { A, B, auditReleaseLifecycle, auditRefusalReplay, auditStep, cases, type Case, type NoticeIdentity, type Observation, type Response, type Snapshot } from '../oracles/steward-target-vectors.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const WRITTEN = '2026-12-06T19:00:00Z';
const RELEASE = 'cd'.repeat(32);
const CAMPAIGN = 'p05';
const FINDING = '["lienhart",["cellar"],"search",9]';
const PASS = canonicalJson(['pass', 'summer']);
const STEWARD: Sender = { party: 'steward', campaign: CAMPAIGN };
// A lawful entry standing for a batch's content (the writer's checks refuse a world entry whose `what` has no row: M1.9c).
const empty: EntryDraft = { kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: { day: '1495-09-16' }, payload: { text: 'The empty commit.' } };
const DEFERRED = new Set(['restored']);

class Device implements OutboxStorage {
  last = 0;
  kept = new Map<number, OutboxItem>();
  async load() { return { last: this.last, items: [...this.kept.values()].map((i) => structuredClone(i)) }; }
  async write(change: OutboxChange): Promise<void> {
    this.last = change.last;
    for (const seq of change.remove) this.kept.delete(seq);
    for (const item of change.put) this.kept.set(item.seq, structuredClone(item));
  }
}

function toLink(answer: Answer): LinkAnswer {
  if (answer.kind === 'reply') return { kind: 'acknowledgement', acknowledgement: JSON.parse(answer.body) as JsonObject };
  if (answer.kind === 'token') return answer;
  return { kind: 'status', status: answer.status };
}

class Engine {
  readonly store = new MemoryStore(canonicalJson({ campaign: 'M1.16: the steward target controls' }));
  readonly clock = new FakeClock(Date.parse(WRITTEN));
  readonly fold = new LedgerFold(schemas);
  occasions = new Occasions();
  notices = new Notices();
  writer!: BookWriter;
  desk!: RequestDesk;
  life = 0;
  /** The last wire answer the device's link carried, with the head after it. */
  carried?: { answer: Answer; after: number };

  async write(order: Parameters<BookWriter['write']>[0]): Promise<Written> {
    const w = await this.writer.write(order);
    const [stored] = await this.store.commits(w.commit, w.commit);
    deepStrictEqual(this.fold.take(stored!), [], `commit ${w.commit} is lawful`);
    this.occasions.observe(w);
    this.notices.observe(w);
    return w;
  }

  async open(owed: readonly [string, OccasionKind][]): Promise<void> {
    this.life += 1;
    this.writer = await BookWriter.open({ store: this.store, schemas, secrets: conformanceSecrets(), clock: this.clock });
    const commits = await this.store.commits(1, (await this.store.head()).commit);
    this.occasions = Occasions.from(commits);
    this.notices = Notices.from(commits);
    for (const [key, kind] of owed) this.occasions.owe(key, kind, 0);
    const ends: RecordDraft[] = [];
    for (const [key] of owed) { const r = this.occasions.running(key); if (r !== undefined) ends.push({ kind: 'run ended', run: r, outcome: 'interrupted' }); }
    await this.write({ records: [{ kind: 'opening', generation: 1, life: this.life, release: RELEASE }, ...ends], written: WRITTEN });
    this.desk = new RequestDesk({ writer: { write: (o) => this.write(o) }, generation: () => 1, operations: stewardOperations({ schemas, occasions: () => this.occasions, notices: () => this.notices, written: () => WRITTEN }) });
    this.desk.seed(this.fold.state);
  }

  async start(key: string): Promise<void> {
    await this.write({ records: this.occasions.starting(key, 1, this.life, this.clock.now())!, written: WRITTEN });
  }

  async fail(key: string): Promise<void> {
    const due = this.occasions.timers().find((t) => t.occasion === key)!;
    this.clock.set(due.at);
    const f = this.occasions.onDeadline(due, this.clock.now())!;
    const head = this.writer.head;
    if (f.closes === undefined) await this.write({ records: f.records, written: WRITTEN });
    else if (f.closes === 'exhausted') await this.write({ records: [...f.records, this.occasions.notice(f, CAMPAIGN, { commit: head.commit + 1, at: head.chain.seq, n: f.records.length })], written: WRITTEN });
    else {
      const batch = head.chain.seq + 1;
      await this.write({ entries: [empty], records: [...f.records, this.occasions.emptyClose(f, batch), this.occasions.notice(f, CAMPAIGN, { commit: head.commit + 1, at: batch, n: f.records.length + 1 }, batch)], written: WRITTEN });
    }
  }

  async snapshot(): Promise<Snapshot> {
    const commits = await this.store.commits(1, (await this.store.head()).commit);
    const book = commits.flatMap((c) => c.entries.filter((e) => e.seq > 0).map((e) => JSON.parse(e.text) as unknown));
    return { book, commits: commits.map((c) => ({ number: c.commit, entries: c.entries.map((e) => JSON.parse(e.text) as unknown), records: c.records.map((r) => JSON.parse(r.text) as unknown) })) };
  }

  link(): OutboxLink {
    const carry = async (call: () => Promise<Answer>): Promise<LinkAnswer> => {
      const answer = await call();
      this.carried = { answer, after: (await this.store.head()).commit };
      return toLink(answer);
    };
    return {
      ask: (item) => carry(() => this.desk.status({ sender: item.sender, generation: item.generation, token: item.token })),
      send: (item) => carry(() => this.desk.request({ sender: item.sender, generation: item.generation, token: item.token, operation: item.operation, payload: canonicalJson(item.payload) })),
    };
  }
}

function responseOf(to: Sender, answer: Answer, after: number): Response {
  if (answer.kind === 'reply') return { to, kind: 'reply', body: JSON.parse(answer.body), replyBytes: answer.body, afterCommit: after };
  if (answer.kind === 'status') return { to, kind: 'status', code: answer.status };
  return { to, kind: answer.state === 'unknown' ? 'unknown' : 'answered' };
}

test('M1.16: M1.AMSo steward target controls through the real desk, writer and steward outbox (restore deferred to M1.19)', async () => {
  const e = new Engine();
  const device = new Device();
  await e.open([[FINDING, 'a finding'], [PASS, 'the pass']]);
  const firsts = new Set<string>();
  const real = new Map<string, NoticeIdentity>();
  const observed = new Map<string, Observation>();
  const history = new Map<string, Response>();
  const bad: string[] = [];
  let stage = 'owed';

  /** Brings the store to a stage, in the oracle's order. */
  const reach = async (next: string): Promise<void> => {
    const order = ['owed', 'running', 'closed', 'exhausted', 'authorised', 'reexhausted', 'copy-setup', 'notices', 'restarted'];
    while (order.indexOf(stage) < order.indexOf(next)) {
      stage = order[order.indexOf(stage) + 1]!;
      if (stage === 'running') await e.start(FINDING);
      if (stage === 'closed') { await e.start(PASS); await e.fail(PASS); await e.start(PASS); await e.fail(PASS); }
      if (stage === 'exhausted') { await e.fail(FINDING); await e.start(FINDING); await e.fail(FINDING); }
      if (stage === 'reexhausted') { await e.start(FINDING); await e.open([[FINDING, 'a finding'], [PASS, 'the pass']]); await e.start(FINDING); await e.fail(FINDING); }
      if (stage === 'restarted') await e.open([[FINDING, 'a finding'], [PASS, 'the pass']]);
      if (stage === 'copy-setup') {
        const raised = e.notices.unacknowledged();
        const finding = raised.find((r) => r.notice.kind === 'preparer-exhausted')!;
        const pass = raised.find((r) => r.notice.kind === 'committed-empty')!;
        real.set('A', { campaign: finding.notice.campaign, generation: finding.notice.generation, cause: finding.position });
        real.set('B', { campaign: pass.notice.campaign, generation: pass.notice.generation, cause: pass.position });
      }
    }
  };
  const translateNotice = (n: Record<string, unknown>): Record<string, unknown> => {
    if (typeof n.cause !== 'object' || n.cause === null) return n;
    const c = n.cause as Position;
    const [base, mine] = c.commit === B.cause.commit ? [B, real.get('B')!] : [A, real.get('A')!];
    const cause = { commit: c.commit === base.cause.commit ? mine.cause.commit : c.commit, at: mine.cause.at + c.at - base.cause.at, n: mine.cause.n + c.n - base.cause.n };
    return { ...n, campaign: n.campaign === base.campaign ? mine.campaign : n.campaign, cause };
  };

  for (const c of cases) {
    if (DEFERRED.has(c.stage)) continue;
    await reach(c.stage === 'exhausted' && c.id === '28' ? stage : c.stage);
    const q = c.request;
    let payload = q.payload as Record<string, unknown>;
    if (c.stage === 'closed' && payload.occasion === FINDING) payload = { ...payload, occasion: PASS };
    if (payload.notice !== undefined && real.size > 0) payload = { ...payload, notice: translateNotice(payload.notice as Record<string, unknown>) };
    const first = (c.expect.kind === 'write' || c.expect.kind === 'refusal') && !firsts.has(q.token);
    const before = await e.snapshot();
    let item: OutboxItem | undefined;
    let response: Response;
    if (first) {
      // The steward's device holds the item, queued under the fixture's token, and its outbox sends it.
      firsts.add(q.token);
      const seq = device.last + 1;
      await device.write({ last: seq, put: [{ sender: STEWARD, generation: q.generation, seq, token: q.token, operation: q.operation as 'release', payload: payload as JsonObject, state: 'queued' }], remove: [] });
      const outbox = await Outbox.open({ sender: STEWARD, generation: 1, storage: device, link: e.link(), randomness: new SeededRandomness(16n), schemas });
      await outbox.send();
      item = device.kept.get(seq);
      response = responseOf(STEWARD, e.carried!.answer, e.carried!.after);
    } else {
      const token = q.token;
      try {
        const answer = await e.desk.request({ sender: q.sender as Sender, generation: q.generation, token, operation: q.operation, payload: canonicalJson(payload as JsonObject) });
        response = responseOf(q.sender as Sender, answer, (await e.store.head()).commit);
      } catch (err) {
        ok(err instanceof RequestUnserved, String(err));
        response = { to: q.sender, kind: 'denied' };
      }
    }
    const o: Observation = { before, after: await e.snapshot(), response, deliveries: [], ...(item === undefined ? {} : { item }) };
    const translated: Case = { ...c, request: { ...q, payload } };
    bad.push(...auditStep(translated, o, history));
    if (c.id.endsWith('-resend')) bad.push(...auditRefusalReplay(observed.get(c.expect.from!)!, o).map((x) => `${c.id}: ${x}`));
    history.set(c.id, o.response);
    observed.set(c.id, o);
  }
  bad.push(...auditReleaseLifecycle(observed.get('06')!, observed.get('08')!));
  deepStrictEqual(bad, []);
  deepStrictEqual([...observed.keys()], cases.filter((c) => !DEFERRED.has(c.stage)).map((c) => c.id), 'every control but the restored stage, observed in order');
});
