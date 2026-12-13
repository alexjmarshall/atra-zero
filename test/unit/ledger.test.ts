import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalJson } from '../../src/core/canonical.ts';
import { frontierKey, LedgerFold, positionKey, type Rule } from '../../src/core/ledger-fold.ts';
import {
  buildRecords,
  RecordRefused,
  requestDigest,
  submissionToken,
  type Notice,
  type OccasionKind,
  type Operation,
  type Payload,
  type Position,
  type RecordDraft,
  type Run,
  type Sender,
} from '../../src/core/ledger.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);

const FIND = '["z1","exam",2201]';
const PASS = '["pass",3700]';
const DEADLINE = '2026-12-04T08:05:00Z';
const GLANCE = 'narr-glance-000001';
const ASK = 'narr-glance-000002';
const GRANT = 'stew-release-000001';
const ACK = 'stew-acknowledge-1';
const SESSION = 'stew-session-00001';
const HEX = 'ab'.repeat(32);

const PARTY: Partial<Record<Operation, Sender['party']>> = { message: 'relay', aside: 'relay', call: 'narrator', post: 'narrator', next: 'narrator', submission: 'preparer', registration: 'author' };

const admission = (token: string, operation: Operation, request: Payload = {}, more: object = {}): RecordDraft => {
  const party = PARTY[operation] ?? 'steward';
  const sender: Sender = { party, campaign: 'p05', ...(party === 'relay' && { player: 'alex' }) };
  return { kind: 'admission', token, sender, generation: 1, operation, digest: requestDigest(operation, request), request, ...more };
};
type Answer = Extract<RecordDraft, { kind: 'receipt' }>;
const receipt = (token: string, as_of: number, answer: Answer['answer'], more: Partial<Answer> = {}): RecordDraft => ({
  kind: 'receipt',
  token,
  generation: 1,
  as_of,
  answer,
  ...more,
});
const refusal = { reply: { refused: [{ code: 'unregistered', path: '/items/0', stands_if: 'A registered thing.' }] } };
const opening = (life: number, more: object = {}): RecordDraft => ({ kind: 'opening', generation: 1, life, release: HEX, ...more });
const waits = (token: string, occasion = FIND): RecordDraft => ({ kind: 'wait opened', token, occasion, step: 1, deadline: DEADLINE });
const settles = (token: string, finding?: number): RecordDraft =>
  finding === undefined ? { kind: 'wait settled', token, settled: 'waiting' } : { kind: 'wait settled', token, settled: 'found', finding };
const run = (key: string, n = 1, life = 1): Run => ({ key, n, generation: 1, life });
const kindOf = (key: string): OccasionKind => (key === FIND ? 'a finding' : 'the pass');
const starts = (r: Run, more: object = {}): RecordDraft => ({ kind: 'run started', run: r, occasion_kind: kindOf(r.key), as_of: 1, deadline: DEADLINE, ...more });
const fails = (r: Run, failure: 'timed out' | 'submissions refused' | 'preparer died' = 'timed out'): RecordDraft => ({ kind: 'run ended', run: r, outcome: 'failed', failure });
const interrupts = (r: Run): RecordDraft => ({ kind: 'run ended', run: r, outcome: 'interrupted' });
const commits = (r: Run, batch: number): RecordDraft => ({ kind: 'run ended', run: r, outcome: 'committed', batch });
const closes = (occasion: string, outcome: 'committed' | 'empty', batch: number, more: object = {}): RecordDraft => ({
  kind: 'occasion closed',
  occasion,
  occasion_kind: kindOf(occasion),
  outcome,
  batch,
  ...more,
});
const raises = (cause: Position, kind: Notice['kind'], more: Partial<Notice> = {}): RecordDraft => ({
  kind: 'notice raised',
  notice: { campaign: 'p05', generation: 1, kind, cause, ...more },
});
const exhausted = (cause: Position, n: number): RecordDraft => raises(cause, 'preparer-exhausted', { concerns: { key: FIND, n } });
const submits = (r: Run, ordinal: number): RecordDraft => admission(submissionToken(r, ordinal), 'submission', { from: { run: { ...r }, ordinal } });
const refuses = (r: Run, ordinal: number, as_of = 1): RecordDraft[] => [submits(r, ordinal), receipt(submissionToken(r, ordinal), as_of, 'refused', refusal)];
const releases = (from: 'start' | number, through: number, more: object = {}): RecordDraft => ({
  kind: 'released',
  reader: { party: 'table', player: 'dorle' },
  stream: 'book',
  generation: 1,
  from: from === 'start' ? from : { at: from, n: 0 },
  through: { at: through, n: 0 },
  withheld: [],
  ...more,
});

/** What a commit writes, once its place is known: `seq` its batch's first entry, `p(n)` its nth record's position. */
type Writes = (seq: number, p: (n: number) => Position) => readonly RecordDraft[];

/** A store's commits, each lawful when taken. */
class Log {
  readonly fold = new LedgerFold(schemas);

  /** The next commit, not yet taken: a batch of `entries`, carrying `token`, with its records. */
  next(writes: Writes, entries = 0, token?: string, shapes: readonly object[] = []): StoredCommit {
    const commit = this.fold.state.commit + 1;
    const first = this.fold.state.seq + 1;
    const at = first + entries - 1;
    const batch = Array.from({ length: entries }, (_, i) => ({ seq: first + i, batch: first, ...(i === 0 && token !== undefined && { request: token }), ...shapes[i] }));
    return {
      commit,
      row: { text: '{}' },
      entries: batch.map((e) => ({ seq: e.seq, text: canonicalJson(e) })),
      records: buildRecords(commit, at, writes(first, (n) => ({ commit, at, n })), schemas),
    };
  }

  take(writes: Writes, entries = 0, token?: string, shapes: readonly object[] = []): this {
    deepStrictEqual(this.fold.take(this.next(writes, entries, token, shapes)), []);
    return this;
  }
}

/** A campaign opened, with a glance written and waiting on its finding. */
const waiting = (): Log => new Log().take(() => [opening(1)]).take(() => [admission(GLANCE, 'call'), waits(GLANCE)], 1, GLANCE);
const running = (key: string): Log => waiting().take(() => [starts(run(key))]);
const failedOnce = (key: string): Log => running(key).take(() => [fails(run(key))]);
const twice = (): Log => failedOnce(FIND).take(() => [starts(run(FIND, 2))]).take((_, p) => [fails(run(FIND, 2)), exhausted(p(1), 2)]);
const grant: Writes = (_, p) => [
  admission(GRANT, 'release', { occasion: FIND }),
  { kind: 'release granted', occasion: FIND, token: GRANT },
  receipt(GRANT, p(0).at, 'operational', { records: [p(1)], reply: { done: 'granted' } }),
];
const granted = (): Log => twice().take(grant);
const grantOf = (log: Log): Position => log.fold.state.occasions.get(FIND)!.grant!.position;
const third = (g: Position, life = 1): RecordDraft => starts(run(FIND, 3, life), { grant: g });
const uses = (g: Position, r = run(FIND, 3)): RecordDraft => ({ kind: 'release used', occasion: FIND, grant: g, run: r });
const using = (): Log => {
  const log = granted();
  const g = grantOf(log);
  return log.take(() => [third(g), uses(g)]);
};
/** An accepted submission that settles the glance and closes the finding. */
const finds =
  (r: Run): Writes =>
  (seq) => [
    submits(r, 1),
    receipt(submissionToken(r, 1), seq, 'wrote', { batches: [seq] }),
    commits(r, seq),
    closes(FIND, 'committed', seq),
    settles(GLANCE, seq),
    receipt(GLANCE, seq, 'found', { batches: [1], refers: [seq] }),
  ];
const session: Writes = (seq) => [admission(SESSION, 'session'), receipt(SESSION, seq, 'wrote', { batches: [seq] })];
/** A session's opening's one entry: a world entry, its payload counting the session (Part 5's `knowledge:session`). */
const SESSION_ENTRY = [{ kind: 'world', payload: { what: 'session', fields: { session: 1 } } }];
/** The glance's entry is 1, so the session's entry is 2 while its number is 1 (Part 8, section 46). */
const answered = (): Log => waiting().take(session, 1, SESSION, SESSION_ENTRY);

const without =
  (writes: Writes, ...drop: number[]): Writes =>
  (seq, p) =>
    writes(seq, p).filter((_, i) => !drop.includes(i));

test('records: built in order at their positions, canonical, and refused by their schemas', () => {
  const records = buildRecords(7, 40, [opening(3), interrupts(run(PASS, 1, 2))], schemas);
  deepStrictEqual(
    records.map((r) => (JSON.parse(r.text) as { position: Position }).position),
    [
      { commit: 7, at: 40, n: 0 },
      { commit: 7, at: 40, n: 1 },
    ],
  );
  strictEqual(records[0]?.text, canonicalJson(JSON.parse(records[0]?.text ?? '')));
  throws(
    () => buildRecords(7, 40, [opening(3), opening(0)], schemas),
    (e) => e instanceof RecordRefused && e.index === 1 && e.errors.length > 0,
  );
});

test('a request digest and a submission token are derived as section 5 gives them', () => {
  const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
  strictEqual(requestDigest('call', { b: 1, a: 2 }), sha('{"operation":"call","payload":{"a":2,"b":1}}'));
  strictEqual(submissionToken(run(PASS, 2, 5), 3), `sub-${sha('atra-zero:submission\0[1,"[\\"pass\\",3700]",2,5,3]').slice(0, 60)}`);
});

test('a glance waits, its finding is committed, and the waiting request is answered with it', () => {
  const log = running(FIND);
  strictEqual(log.fold.state.requests.get(GLANCE)?.receipt, undefined);
  log.take(finds(run(FIND)), 1, submissionToken(run(FIND), 1));
  const { requests, occasions } = log.fold.state;
  strictEqual(requests.get(GLANCE)?.receipt?.answer, 'found');
  strictEqual(requests.get(GLANCE)?.wait?.settled?.finding, 2);
  deepStrictEqual(requests.get(submissionToken(run(FIND), 1))?.batches, [2]);
  strictEqual(occasions.get(FIND)?.closed?.outcome, 'committed');
  strictEqual(occasions.get(FIND)?.running, undefined);
});

const timedOut: Writes = () => [settles(GLANCE), receipt(GLANCE, 1, 'waiting', { batches: [1], refers: [1] })];

test("a glance settled by its timer is answered waiting in the settlement's commit, never apart from it", () => {
  waiting().take(timedOut);
  const log = waiting();
  deepStrictEqual(log.fold.check(log.next(() => [settles(GLANCE)])).map((f) => f.rule), ['a glance settled without its receipt in its commit']);
  const late = log.next(() => [receipt(GLANCE, 1, 'waiting', { batches: [1], refers: [1] })]);
  ok(log.fold.check(late).some((f) => f.rule === "a glance answered outside its wait's settlement"));
});

test('a failure counts for ever, an interruption never', () => {
  const log = failedOnce(FIND).take(() => [starts(run(FIND, 2))]);
  log.take(() => [opening(2), interrupts(run(FIND, 2))]);
  strictEqual(log.fold.state.occasions.get(FIND)?.failures, 1);
  log.take(() => [starts(run(FIND, 2, 2))]);
  log.take((_, p) => [fails(run(FIND, 2, 2), 'preparer died'), exhausted(p(1), 2)]);
  strictEqual(log.fold.state.occasions.get(FIND)?.failures, 2);
});

test('the pass failed twice closes empty, with its notice, in one commit', () => {
  const log = failedOnce(PASS).take(() => [starts(run(PASS, 2))]);
  log.take((seq, p) => [fails(run(PASS, 2)), closes(PASS, 'empty', seq), raises(p(2), 'committed-empty', { concerns: { entry: seq } })], 1);
  strictEqual(log.fold.state.occasions.get(PASS)?.closed?.outcome, 'empty');
});

test('five distinct refusals fail a run, in the commit of the fifth', () => {
  const r = run(FIND);
  const log = running(FIND);
  for (const n of [1, 2, 3, 4]) log.take(() => refuses(r, n));
  deepStrictEqual([...(log.fold.state.occasions.get(FIND)?.running?.refused ?? [])], [1, 2, 3, 4]);
  const fifth = log.next(() => refuses(r, 5));
  deepStrictEqual(log.fold.check(fifth).map((f) => f.rule), ["a fifth refusal without its run's failure in its commit"]);
  log.take(() => [...refuses(r, 5), fails(r, 'submissions refused')]);
  strictEqual(log.fold.state.occasions.get(FIND)?.failures, 1);
});

test('a release authorises a number, through an interruption, until the number completes', () => {
  const log = using();
  const g = grantOf(log);
  log.take(() => [opening(2), interrupts(run(FIND, 3))]);
  deepStrictEqual(log.fold.state.occasions.get(FIND)?.grant, { position: g, used: true });
  const again = log.next((s, p) => grant(s, p).map((d) => ({ ...d, ...('token' in d && { token: `${GRANT}b` }) }) as RecordDraft));
  deepStrictEqual(log.fold.check(again).map((f) => f.rule), ['a release granted for an occasion not exhausted, or with a number authorised']);
  log.take(() => [third(g, 2)]).take((_, p) => [fails(run(FIND, 3, 2)), exhausted(p(1), 3)]);
  strictEqual(log.fold.state.occasions.get(FIND)?.grant, undefined);
});

test('a notice is acknowledged by a request of its own', () => {
  const log = twice();
  const [key] = [...log.fold.state.notices.keys()];
  const raised = { commit: 6, at: 1, n: 1 };
  strictEqual(key, positionKey(raised));
  log.take((_, p) => acknowledges(raised)(0, p));
  strictEqual(log.fold.state.notices.get(positionKey(raised))?.acknowledged, true);
});

function acknowledges(raised: Position, token = ACK): Writes {
  return (_, p) => [
    admission(token, 'acknowledgement', { notice: { campaign: 'p05', generation: 1, cause: { ...raised } } }),
    { kind: 'notice acknowledged', raised, token },
    receipt(token, p(0).at, 'operational', { records: [p(1)], reply: { done: 'acknowledged' } }),
  ];
}

const restored: Writes = () => [{ kind: 'generation', generation: 2, copy: HEX, counter: 2, intent: 'intent-0002' }];

test("a copy, a restore, and a reader's frontier and withheld events carried across it", () => {
  const log = answered()
    .take(() => [{ kind: 'copy', generation: 1, copy: HEX, session: 2, holds: { commit: 3, at: 2, n: 1 } }])
    .take(() => [releases('start', 2, { withheld: [{ at: 1, n: 0 }] })])
    .take(restored);
  strictEqual(log.fold.state.opened, false);
  log.take(() => [opening(2, { generation: 2 })]);
  log.take(() => [], 1);
  log.take(() => [releases(2, 3, { generation: 2 })]);
  const f = log.fold.state.frontiers.get(frontierKey({ party: 'table', player: 'dorle' }, 'book'));
  deepStrictEqual([f?.through, f?.withheld], [{ at: 3, n: 0 }, [{ at: 1, n: 0 }]]);
});

test('an opening records each dropped tail once, with its notice', () => {
  const tails = [{ report: 'tail-77a1', bytes: 12 }];
  const told: Writes = (_, p) => [opening(2, { tails }), raises(p(1), 'tail-dropped', { report: 'tail-77a1', bytes: 12 })];
  const log = waiting().take(told);
  ok(log.fold.state.tails.has('tail-77a1'));
  const again = log.next((_, p) => [opening(3, { tails }), raises(p(1), 'tail-dropped', { report: 'tail-77a1', bytes: 12 })]);
  deepStrictEqual(log.fold.check(again).map((f) => f.rule), ['a dropped tail recorded twice']);
});

test('the order of the records inside a commit decides nothing', () => {
  const r = run(FIND);
  const token = submissionToken(r, 1);
  // Each rotation, and each reversed.
  for (let i = 0; i < 12; i++) {
    const log = running(FIND);
    log.take(
      (seq, p) => {
        const all = finds(r)(seq, p);
        const turned = [...all.slice(i % 6), ...all.slice(0, i % 6)];
        return i < 6 ? turned : turned.reverse();
      },
      1,
      token,
    );
    strictEqual(log.fold.state.requests.get(GLANCE)?.receipt?.answer, 'found');
    strictEqual(log.fold.state.occasions.get(FIND)?.closed?.outcome, 'committed');
  }
  // A fifth refusal's run may end before or after its receipt.
  const five = running(FIND);
  for (const n of [1, 2, 3, 4]) five.take(() => refuses(r, n));
  five.take(() => [fails(r, 'submissions refused'), ...refuses(r, 5).reverse()]);
  strictEqual(five.fold.state.occasions.get(FIND)?.running, undefined);
  const g = grantOf(granted());
  granted().take(() => [uses(g), third(g)]);
  // A session's opening with its receipt first is the same B12, which a copy may hold.
  const turned = waiting().take((seq, p) => [...session(seq, p)].reverse(), 1, SESSION, SESSION_ENTRY);
  turned.take(() => [{ kind: 'copy', generation: 1, copy: HEX, session: 2, holds: { commit: 3, at: 2, n: 0 } }]);
});

test("M1.F1.3 a desk's four writes, a tap answered by its step, and a steward's refusal are each taken whole", () => {
  for (const [operation, head] of DESK) {
    const log = waiting().take((seq) => [admission(ASK, operation), receipt(ASK, seq, 'wrote', { batches: [seq] })], 1, ASK, [head]);
    strictEqual(log.fold.state.requests.get(ASK)?.receipt?.answer, 'wrote', operation);
    waiting().take(() => refused(ASK, operation));
  }
  // A correction's facts follow it in its batch.
  waiting().take((seq) => [admission(ASK, 'correction'), receipt(ASK, seq + 1, 'wrote', { batches: [seq] })], 2, ASK, [{ kind: 'correction' }, { kind: 'return' }]);
  tapped().take((seq) => [receipt(ASK, seq, 'wrote', { batches: [2, seq] })], 1, ASK, [{ kind: 'return' }]);
  waiting().take(() => refused(GRANT, 'release')).take(() => refused(ACK, 'acknowledgement'));
});

/** A tap's admission and its said entry, still open: its step answers it (B1, B9). */
const tapped = (): Log => waiting().take(() => [admission(ASK, 'message', { text: '', declares: { stop: 1, pass: true } })], 1, ASK, [{ kind: 'said' }]);
const DESK: readonly (readonly [Operation, object])[] = [
  ['message', { kind: 'said' }],
  ['aside', { kind: 'aside' }],
  ['session', SESSION_ENTRY[0]!],
  ['correction', { kind: 'correction' }],
];
const passTwice = (): Log => failedOnce(PASS).take(() => [starts(run(PASS, 2))]);
const refused = (token: string, operation: Operation): RecordDraft[] => [admission(token, operation), receipt(token, 1, 'refused', refusal)];

/**
 * M1.F1.3: what a rule puts in one commit, read both ways. A desk's write is its admission, its own entry and its
 * *wrote* receipt (S2); a refusal is two records; a steward's record is its own request's, of the whole target (G1).
 */
const atomic: readonly (readonly [Rule, () => Log, Writes, number?, string?, (readonly object[])?])[] = [
  ...DESK.flatMap(([operation, head]): (readonly [Rule, () => Log, Writes, number?, string?, (readonly object[])?])[] => [
    ["a desk request's batch without its receipt in its commit", waiting, () => [admission(ASK, operation)], 1, ASK, [head]],
    ["a desk request's batch without its receipt in its commit", waiting, (seq) => [admission(ASK, operation), receipt(ASK, seq, 'replayed', { refers: [1] })], 1, ASK, [head]],
    ["a desk request's batch that isn't its own entry", waiting, (seq) => [admission(ASK, operation), receipt(ASK, seq, 'wrote', { batches: [seq] })], 1, ASK, [{ kind: 'shown' }]],
    [operation === 'message' ? 'a message admitted with neither its batch nor its refusal' : 'a desk request admitted with neither its batch nor its refusal', waiting, () => [admission(ASK, operation), receipt(ASK, 1, 'replayed', { refers: [1] })]],
    ['a refusal in a commit holding more than its admission and receipt', waiting, () => [...refused(ASK, operation), releases('start', 1)]],
    ['a refusal in a commit holding more than its admission and receipt', waiting, () => refused(ASK, operation), 1],
  ]),
  ["a desk request's batch that isn't its own entry", waiting, (seq) => [admission(ASK, 'message'), receipt(ASK, seq + 1, 'wrote', { batches: [seq] })], 2, ASK, [{ kind: 'said' }, { kind: 'said' }]],
  // Words and a tap: its step is never run from here, so it is answered here (M1.F1.3-r0-F1).
  ["a desk request's batch without its receipt in its commit", waiting, () => [admission(ASK, 'message', { text: 'I strike.', declares: { stop: 1, pass: true } })], 1, ASK, [{ kind: 'said' }]],
  ["a desk request answered outside its batch's commit", tapped, () => [receipt(ASK, 2, 'wrote', { batches: [2] })]],
  ["a desk request answered outside its batch's commit", tapped, () => [], 1, ASK],
  ...(['release', 'acknowledgement'] as const).flatMap((operation): (readonly [Rule, () => Log, Writes, number?, string?])[] => [
    ["a steward's request without its answer in its commit", waiting, () => [admission(GRANT, operation)]],
    ["a steward's request without its answer in its commit", waiting, () => [admission(GRANT, operation), receipt(GRANT, 1, 'replayed', { refers: [1] })]],
    ["a steward's request without its answer in its commit", waiting, (seq) => [admission(GRANT, operation), receipt(GRANT, seq, 'refused', refusal)], 1, GRANT],
    ['an operational receipt without its one record', waiting, (_, p) => [admission(GRANT, operation), receipt(GRANT, 1, 'operational', { records: [p(0)], reply: { done: operation === 'release' ? 'granted' : 'acknowledged' } })]],
    ['a refusal in a commit holding more than its admission and receipt', waiting, () => [...refused(GRANT, operation), ...refused(ASK, operation)]],
    ['a refusal in a commit holding more than its admission and receipt', waiting, () => [...refused(GRANT, operation), releases('start', 1)]],
  ]),
  ['an operational receipt without its one record', waiting, (_, p) => [admission(ASK, 'call'), receipt(ASK, 1, 'operational', { records: [p(0)], reply: { done: 'acknowledged' } })]],
  ["a steward's record of another target than its request's", twice, (s, p) => [admission(GRANT, 'release', { occasion: PASS }), ...without(grant, 0)(s, p)]],
  ...[{ campaign: 'p06' }, { generation: 2 }, { cause: { commit: 6, at: 1, n: 0 } }, { cause: { commit: 6, at: 0, n: 1 } }].map((other): readonly [Rule, () => Log, Writes] => [
    "a steward's record of another target than its request's",
    twice,
    (s, p) => [admission(ACK, 'acknowledgement', { notice: { campaign: 'p05', generation: 1, cause: { commit: 6, at: 1, n: 1 }, ...other } }), ...without(acknowledges({ commit: 6, at: 1, n: 1 }), 0)(s, p)],
  ]),
  // A *committed-empty* notice concerns the empty close's own batch, whichever of the two rules reads it.
  ['a second failure without its empty commit, close and notice in one commit', passTwice, (seq, p) => [fails(run(PASS, 2)), closes(PASS, 'empty', seq), raises(p(2), 'committed-empty', { concerns: { entry: 1 } })], 1],
  ['a notice raised without its cause', passTwice, (seq, p) => [fails(run(PASS, 2)), closes(PASS, 'empty', seq), raises(p(2), 'committed-empty', { concerns: { entry: seq } }), raises(p(3), 'committed-empty', { concerns: { entry: 1 } })], 1],
];

/** Each rule, and one commit that breaks it: the state before, what the commit writes, its batch and token. */
const unlawful: readonly (readonly [Rule, () => Log, Writes, number?, string?, (readonly object[])?])[] = [
  ['a second admission for one token', waiting, () => [admission(GLANCE, 'call'), settles(GLANCE), receipt(GLANCE, 1, 'waiting', { batches: [1], refers: [1] })]],
  ['an admission of another generation', waiting, () => [admission(ASK, 'call', {}, { generation: 2 }), receipt(ASK, 1, 'replayed', { generation: 2, refers: [1] })]],
  ["an admission whose digest isn't its request's", waiting, () => [admission(ASK, 'call', {}, { digest: HEX }), receipt(ASK, 1, 'replayed', { refers: [1] })]],
  ["an admission without its request's first commit", waiting, () => [admission(ASK, 'call')]],
  ["a request whose from isn't its sender's", waiting, () => [admission(ASK, 'submission', { from: { token: ASK } }), receipt(ASK, 1, 'refused', refusal)]],
  ["a request whose from isn't its sender's", waiting, () => [admission(ASK, 'registration', { from: { run: {} } }), receipt(ASK, 1, 'refused', refusal)]],
  ["a request whose from isn't its sender's", waiting, () => [admission(ASK, 'submission', { from: { ordinal: 1 } }), receipt(ASK, 1, 'refused', refusal)]],
  [
    "a submission whose token isn't its run's and ordinal's",
    () => running(FIND),
    () => [admission(ASK, 'submission', { from: { run: { ...run(FIND) }, ordinal: 1 } }), receipt(ASK, 1, 'refused', refusal)],
  ],
  ['a submission admitted for a run not running', () => failedOnce(FIND), () => refuses(run(FIND), 1)],
  ['a submission admitted without its answer in its commit', () => running(FIND), () => [submits(run(FIND), 1)], 1, submissionToken(run(FIND), 1)],
  ['a batch carrying a token never admitted', waiting, () => [], 1, ASK],
  ['a batch written for an answered request', answered, () => [], 1, SESSION],
  ['a receipt with no admission', waiting, () => [receipt(ASK, 1, 'replayed', { refers: [1] })]],
  ['a second receipt for one token', answered, () => [receipt(SESSION, 2, 'wrote', { batches: [2] })]],
  ['a receipt of another generation than its admission', waiting, () => [admission(ASK, 'call'), receipt(ASK, 1, 'replayed', { generation: 2, refers: [1] })]],
  ['a receipt settled at another entry than its commit', waiting, () => [admission(ASK, 'call'), receipt(ASK, 0, 'replayed', { refers: [1] })]],
  ['a receipt not naming exactly the batches that carry its token', waiting, (seq) => [admission(ASK, 'call'), receipt(ASK, seq, 'wrote', { batches: [1, seq] })], 1, ASK],
  ['a receipt not naming exactly the batches that carry its token', waiting, (seq) => [admission(ASK, 'call'), receipt(ASK, seq, 'replayed', { refers: [1] })], 1, ASK],
  ['a receipt naming an entry not yet written', waiting, () => [admission(ASK, 'call'), receipt(ASK, 1, 'replayed', { refers: [2] })]],
  [
    'a receipt not naming exactly the records its request wrote',
    twice,
    (s, p) => [...without(grant, 2)(s, p), receipt(GRANT, 1, 'operational', { records: [p(0)], reply: { done: 'granted' } })],
  ],
  ["a glance answered outside its wait's settlement", waiting, () => [settles(GLANCE), receipt(GLANCE, 1, 'found', { batches: [1], refers: [1] })]],
  ["a glance answered outside its wait's settlement", waiting, () => [receipt(GLANCE, 1, 'wrote', { batches: [1] })]],

  // Sol's round 0 finding 2: the answer follows the admitted operation and the durable wait.
  [
    "a glance's answer given to another request",
    () => waiting().take(() => [admission(ASK, 'post'), waits(ASK)], 1, ASK),
    () => [settles(ASK), receipt(ASK, 2, 'waiting', { batches: [2], refers: [1] })],
  ],
  ["a glance answered outside its wait's settlement", waiting, () => [settles(GLANCE), receipt(GLANCE, 1, 'wrote', { batches: [1] })]],
  ["a waiting receipt naming another step than its wait's", () => waiting().take(() => [], 1), () => [settles(GLANCE), receipt(GLANCE, 2, 'waiting', { batches: [1], refers: [2] })]],
  ["a found receipt naming other than its finding's entries", () => running(FIND), (seq, p) => [...without(finds(run(FIND)), 5)(seq, p), receipt(GLANCE, seq, 'found', { batches: [1], refers: [1] })], 1, submissionToken(run(FIND), 1)],
  ['a glance settled without its receipt in its commit', waiting, () => [settles(GLANCE)]],

  // Ruling #29 (section 33): a malformed message's admission and refusal are one commit, with no batch.
  ['a message admitted with neither its batch nor its refusal', waiting, () => [admission(ASK, 'message'), receipt(ASK, 1, 'replayed', { refers: [1] })]],
  ['a message refused in a commit holding a batch', waiting, (seq) => [admission(ASK, 'message'), receipt(ASK, seq, 'refused', refusal)], 1, ASK],
  ['a message refused apart from its admission', () => tapped(), () => [receipt(ASK, 2, 'refused', refusal)]],
  ...atomic,

  ['a wait opened with no admission', waiting, () => [waits(ASK)]],
  ['a wait opened twice for one token', waiting, () => [waits(GLANCE)]],
  ['a wait opened for an answered request', answered, () => [waits(SESSION)]],
  ['a wait opened on a closed occasion', () => running(FIND).take(finds(run(FIND)), 1, submissionToken(run(FIND), 1)), () => [admission(ASK, 'call'), waits(ASK)]],
  ["a wait settled that wasn't open", () => waiting().take(timedOut), () => [settles(GLANCE)]],
  ["a wait settled found outside its finding's commit", waiting, () => [settles(GLANCE, 1)]],
  ['a finding leaving a wait on its occasion open', () => running(FIND), without(finds(run(FIND)), 4, 5), 1, submissionToken(run(FIND), 1)],

  ['a run started outside the current generation and life', waiting, () => [starts(run(FIND, 1, 2))]],
  ['a run started outside the current generation and life', () => answered().take(restored), () => [starts(run(FIND))]],
  ['a run started for a closed occasion', () => running(FIND).take(finds(run(FIND)), 1, submissionToken(run(FIND), 1)), () => [starts(run(FIND))]],
  ["a run numbered other than its occasion's failures plus one", waiting, () => [starts(run(FIND, 2))]],
  ['a run started while another of its occasion runs', () => running(FIND), () => [starts(run(FIND))]],
  ['a run started while another of its occasion runs', waiting, () => [starts(run(FIND)), starts(run(FIND))]],
  ["a run of another kind than its occasion's", () => failedOnce(PASS), () => [starts(run(PASS, 2), { occasion_kind: 'a ruling' })]],
  ['a run with a packet cutoff not yet written', waiting, () => [starts(run(FIND), { as_of: 2 })]],
  ['a rerun with another packet cutoff', () => failedOnce(FIND), () => [starts(run(FIND, 2), { as_of: 0 })]],
  ['a run started on no release of its occasion', twice, () => [third({ commit: 1, at: 0, n: 0 })]],
  ["a number's first run not using its release in its commit", granted, (_, p) => [third({ ...p(1), commit: p(0).commit - 1 })]],
  ["a run ended that wasn't running", () => failedOnce(FIND), () => [fails(run(FIND))]],
  ['a run interrupted outside an opening, or in its own life', () => running(FIND), () => [interrupts(run(FIND))]],
  ["a run failed for refusals it didn't have", () => running(FIND), () => [...refuses(run(FIND), 1), fails(run(FIND), 'submissions refused')]],
  [
    "a committed run without its batch, its submission's admission and receipt and its close in one commit",
    () => running(FIND),
    without(finds(run(FIND)), 3, 4, 5),
    1,
    submissionToken(run(FIND), 1),
  ],
  ['a second failure without its empty commit, close and notice in one commit', () => failedOnce(PASS).take(() => [starts(run(PASS, 2))]), () => [fails(run(PASS, 2))]],
  ['a finding exhausted without its notice in the same commit', () => failedOnce(FIND).take(() => [starts(run(FIND, 2))]), () => [fails(run(FIND, 2))]],
  ['an occasion closed twice', () => running(FIND).take(finds(run(FIND)), 1, submissionToken(run(FIND), 1)), () => [closes(FIND, 'committed', 2)]],
  ["a close of another kind than its occasion's", () => running(PASS), (seq) => [closes(PASS, 'empty', seq, { occasion_kind: 'a ruling' })], 1],
  ['a close with no committed run in its commit', () => running(FIND), (seq) => [closes(FIND, 'committed', seq)], 1],
  ['an empty close with no failures to justify it', () => running(PASS), (seq, p) => [fails(run(PASS)), closes(PASS, 'empty', seq), raises(p(2), 'committed-empty', { concerns: { entry: seq } })], 1],

  ['a release granted for an occasion not exhausted, or with a number authorised', () => failedOnce(FIND), grant],
  ['a second release granted while one is unused', granted, (s, p) => grant(s, p).map((d) => ({ ...d, ...('token' in d && { token: ASK }) }) as RecordDraft)],
  ['a release used that was never granted', twice, () => [uses({ commit: 1, at: 0, n: 0 })]],
  ['a release used twice', using, () => [uses({ commit: 7, at: 1, n: 1 })]],
  ["a release used outside its run's start", granted, () => [uses({ commit: 7, at: 1, n: 1 })]],
  ["a steward's record without its request's receipt in its commit", twice, (s, p) => [...without(grant, 2)(s, p), receipt(GRANT, 1, 'refused', refusal)]],
  ['a notice not naming the record that raised it', waiting, () => [raises({ commit: 1, at: 0, n: 0 }, 'copy-failed', { concerns: { entry: 1 } })]],
  ['a notice raised without its cause', waiting, (_, p) => [exhausted(p(0), 2)]],
  // Sol's round 0 finding 3: the pass's second failure is never a finding exhausted.
  [
    'a notice raised without its cause',
    () => failedOnce(PASS).take(() => [starts(run(PASS, 2))]),
    (seq, p) => [
      fails(run(PASS, 2)),
      closes(PASS, 'empty', seq),
      raises(p(2), 'committed-empty', { concerns: { entry: seq } }),
      raises(p(3), 'preparer-exhausted', { concerns: { key: PASS, n: 2 } }),
    ],
    1,
  ],
  ['a notice acknowledged that was never raised', waiting, acknowledges({ commit: 1, at: 0, n: 0 })],

  ["a release of a stream that isn't its reader's", waiting, () => [releases('start', 1, { reader: { party: 'narrator' } })]],
  ['a release of another generation', waiting, () => [releases('start', 1, { generation: 2 })]],
  ["a release not starting at the reader's frontier", () => answered().take(() => [releases('start', 1)]), () => [releases('start', 2)]],
  ['a release not moving the frontier', () => answered().take(() => [releases('start', 2)]), () => [releases(2, 2)]],
  ['a withheld event outside its interval', () => answered().take(() => [releases('start', 1)]), () => [releases(1, 2, { withheld: [{ at: 1, n: 0 }] })]],
  ["a release of an event whose batch isn't durable", waiting, () => [releases('start', 2)]],
  ["a release of an event whose batch isn't durable", () => waiting().take(() => [], 2), () => [releases('start', 3)]],

  ['an opening commit holding more than the opening', waiting, () => [opening(2), settles(GLANCE)]],
  ["an opening in another generation than the store's", waiting, () => [opening(2, { generation: 2 })]],
  ['an opening not beginning a new life', waiting, () => [opening(1)]],
  ["an opening leaving an earlier life's run running", () => running(FIND), () => [opening(2)]],
  ['a dropped tail recorded twice', waiting, () => [opening(2, { tails: [1, 2].map((bytes) => ({ report: 'tail-77a1', bytes })) })]],
  ['an opening recording a dropped tail without its notice', waiting, () => [opening(2, { tails: [{ report: 'tail-77a1', bytes: 12 }] })]],
  ['a generation not alone in its commit', waiting, (s, p) => [...restored(s, p), settles(GLANCE)]],
  ['a generation not greater than the one before', () => waiting().take(restored), restored],
  ['a generation greater than its counter', waiting, () => [{ kind: 'generation', generation: 3, copy: HEX, counter: 2, intent: 'intent-0002' }]],
  ['a copy recorded in another generation', answered, () => [{ kind: 'copy', generation: 2, copy: HEX, session: 2, holds: { commit: 3, at: 2, n: 1 } }]],
  ["a copy holding no session's opening of its generation", answered, () => [{ kind: 'copy', generation: 1, copy: HEX, session: 2, holds: { commit: 2, at: 1, n: 0 } }]],
];

// M1.AN12b: which session a copy names (Part 8, section 46). The session's entry is 2 and its number 1.
const copyOf = (session: number, holds: Position, generation = 1): RecordDraft => ({ kind: 'copy', generation, copy: HEX, session, holds });
const SESSION_RECEIPT: Position = { commit: 3, at: 2, n: 1 };

test('M1.AN12b a copy names its session entry, not the session number, and holds that whole B12 receipt', () => {
  const log = answered();
  strictEqual(log.fold.state.requests.get(SESSION)?.receipt?.position.commit, 3);
  deepStrictEqual(log.fold.check(log.next(() => [copyOf(2, SESSION_RECEIPT)])), []);
  const cases: readonly (readonly [Rule, RecordDraft])[] = [
    ["a copy naming another session than its receipt's batch", copyOf(1, SESSION_RECEIPT)],
    ["a copy naming another session than its receipt's batch", copyOf(3, SESSION_RECEIPT)],
    ["a copy holding no session's opening of its generation", copyOf(2, { commit: 3, at: 2, n: 0 })],
    ["a copy holding no session's opening of its generation", copyOf(2, { commit: 3, at: 2, n: 2 })],
    ["a copy recorded in or before its session's opening's commit", copyOf(2, { commit: 9, at: 2, n: 1 })],
    ["a copy recorded in or before its session's opening's commit", copyOf(2, { commit: 4, at: 2, n: 1 })],
  ];
  for (const [rule, copy] of cases) {
    const was = structuredClone(log.fold.state);
    const faults = log.fold.take(log.next(() => [copy]));
    deepStrictEqual(faults.map((f) => f.rule), [rule], JSON.stringify(copy));
    deepStrictEqual(structuredClone(log.fold.state), was);
  }
  log.take(() => [copyOf(2, SESSION_RECEIPT)]);
});

test("M1.AN12b a copy is never of its own commit's session, of a refused or split opening, or of a batch that isn't one session entry", () => {
  const refuse = (log: Log, writes: Writes, rule: Rule): void => {
    const faults = log.fold.take(log.next(writes));
    deepStrictEqual(faults.map((f) => f.rule), [rule]);
  };
  // In the opening's own commit.
  const own = waiting();
  deepStrictEqual(
    own.fold.take(own.next((seq, p) => [...session(seq, p), copyOf(seq, p(1))], 1, SESSION, SESSION_ENTRY)).map((f) => f.rule),
    ["a copy recorded in or before its session's opening's commit"],
  );
  // A refused opening writes no session entry and owes no copy.
  const refused = waiting().take(() => [admission(SESSION, 'session'), receipt(SESSION, 1, 'refused', refusal)]);
  refuse(refused, () => [copyOf(2, { commit: 3, at: 1, n: 1 })], "a copy holding no session's opening of its generation");
  // The receipt apart from its admission and entry, a said entry, or a second entry: each is refused as the opening
  // itself is committed, so no copy of one is ever reached (M1.F1.3).
  const opens = (writes: Writes, shapes: readonly object[], rule: Rule): void => {
    const log = waiting();
    deepStrictEqual(log.fold.take(log.next(writes, shapes.length, SESSION, shapes)).map((f) => f.rule), [rule]);
  };
  opens(() => [admission(SESSION, 'session')], SESSION_ENTRY, "a desk request's batch without its receipt in its commit");
  opens(session, [{ kind: 'said' }], "a desk request's batch that isn't its own entry");
  opens((seq) => [admission(SESSION, 'session'), receipt(SESSION, seq + 1, 'wrote', { batches: [seq] })], [...SESSION_ENTRY, { kind: 'world', payload: { what: 'span' } }], "a desk request's batch that isn't its own entry");
  // The generation before a restore: the session is the installed copy's, not the new generation's.
  const restoredLog = answered().take(restored).take(() => [opening(2, { generation: 2 })]);
  refuse(restoredLog, () => [copyOf(2, SESSION_RECEIPT, 2)], "a copy holding no session's opening of its generation");
});

test('each rule refuses a commit that breaks it, and the commit changes nothing', () => {
  for (const [rule, before, writes, entries, token, shapes] of unlawful) {
    const log = before();
    const was = structuredClone(log.fold.state);
    const faults = log.fold.take(log.next(writes, entries, token, shapes));
    ok(
      faults.some((f) => f.rule === rule),
      `${rule}: got ${JSON.stringify(faults)}`,
    );
    deepStrictEqual(structuredClone(log.fold.state), was, rule);
  }
});

test('a malformed commit is refused before anything in it is read as a record', () => {
  const log = waiting();
  const good = log.next(() => [settles(GLANCE), receipt(GLANCE, 3, 'waiting', { batches: [1], refers: [1] })], 2);
  const [first, second] = good.entries as [{ seq: number; text: string }, { seq: number; text: string }];
  const record = JSON.parse(good.records[0]?.text ?? '') as Record<string, unknown>;
  const cases: readonly (readonly [Rule, Partial<StoredCommit>])[] = [
    ['commit numbers not consecutive', { commit: 2 }],
    ['commit numbers not consecutive', { commit: 4 }],
    ['a commit with nothing in it', { entries: [], records: [] }],
    ['an entry that is not canonical JSON', { entries: [first, { ...second, text: ` ${second.text}` }] }],
    ['an entry that is not canonical JSON', { entries: [first, { ...second, text: 'null' }] }],
    ['a gap in the book', { entries: [second, first] }],
    ['a gap in the book', { entries: [first, { seq: 3, text: canonicalJson({ seq: 4, batch: 2 }) }] }],
    ['a commit holding other than one batch', { entries: [first, { seq: 3, text: canonicalJson({ seq: 3, batch: 3 }) }] }],
    ['a record that is not canonical JSON', { records: [{ text: '{"kind":"opening","kind":"opening"}' }] }],
    ["a record breaking its kind's schema", { records: [{ text: canonicalJson({ ...record, more: 1 }) }] }],
    ["a record breaking its kind's schema", { records: [{ text: '[]' }] }],
    ["a record out of its commit's place", { records: [{ text: canonicalJson({ ...record, position: { commit: 3, at: 1, n: 0 } }) }] }],
  ];
  deepStrictEqual(log.fold.check(good), []);
  for (const [rule, change] of cases) {
    const faults = log.fold.take({ ...good, ...change });
    ok(
      faults.some((f) => f.rule === rule),
      `${rule}: got ${JSON.stringify(faults)}`,
    );
  }
  deepStrictEqual(log.fold.take(good), []);
});

test("a fresh submission from the old generation's run is refused after a restore (Sol's round 0 finding 1)", () => {
  const old = run(FIND);
  const log = running(FIND)
    .take(session, 1, SESSION, SESSION_ENTRY)
    .take(() => [{ kind: 'copy', generation: 1, copy: HEX, session: 2, holds: { commit: 4, at: 2, n: 1 } }])
    .take(restored);
  // The copy still holds the old run running until the opening interrupts it.
  ok(log.fold.state.occasions.get(FIND)?.running !== undefined);
  const token = submissionToken(old, 1);
  const stale = log.next(() => [
    admission(token, 'submission', { from: { run: { ...old }, ordinal: 1 } }, { generation: 2 }),
    receipt(token, 2, 'refused', { ...refusal, generation: 2 }),
  ]);
  ok(log.fold.check(stale).some((f) => f.rule === 'a submission admitted for a run of an earlier generation'));
});

test("a release commit's record order changes nothing in its frontier (Sol's round 0 finding 4)", () => {
  const first = releases('start', 1, { through: { at: 1, n: 1 }, withheld: [{ at: 1, n: 0 }] });
  const second = releases(1, 2, { from: { at: 1, n: 1 }, through: { at: 2, n: 1 }, withheld: [{ at: 2, n: 0 }] });
  const key = frontierKey({ party: 'table', player: 'dorle' }, 'book');
  const states = [
    [first, second],
    [second, first],
  ].map((drafts) => answered().take(() => drafts).fold.state.frontiers.get(key));
  deepStrictEqual(states[0], states[1]);
  deepStrictEqual(states[0]?.withheld, [
    { at: 1, n: 0 },
    { at: 2, n: 0 },
  ]);
});

test("the builder refuses what its fold won't read: the first unsafe integer (Sol's round 0 finding 5)", () => {
  throws(
    () => buildRecords(7, 40, [opening(Number.MAX_SAFE_INTEGER + 1)], schemas),
    (e) => e instanceof RecordRefused && e.index === 0,
  );
  const fold = new LedgerFold(schemas);
  const safe = buildRecords(1, 0, [opening(Number.MAX_SAFE_INTEGER)], schemas);
  deepStrictEqual(fold.take({ commit: 1, row: { text: '{}' }, entries: [], records: safe }), []);
});

// A `next`'s stages, named by its entries (Part 4, section 4; rulings #42 and #45).
const NEXT = 'narr-next-00000001';
const head = { kind: 'call', payload: { verb: 'next' } };
const refusedHead = [head, { kind: 'return', payload: { verb: 'next', part: 'refused' } }];
const end = { kind: 'return', payload: { verb: 'next', part: 'block' } };
const headed = (): Log => new Log().take(() => [opening(1)]).take(() => [admission(NEXT, 'next')], 1, NEXT, [head]);

test("a next's head, end and receipt: one head with its admission, the end later with the receipt", () => {
  const log = headed();
  strictEqual(log.fold.state.requests.get(NEXT)?.receipt, undefined);
  log.take((seq) => [receipt(NEXT, seq, 'wrote', { batches: [1, seq] })], 1, NEXT, [end]);
  strictEqual(log.fold.state.requests.get(NEXT)?.receipt?.answer, 'wrote');
  new Log().take(() => [opening(1)]).take((seq) => [admission(NEXT, 'next'), receipt(NEXT, seq + 1, 'wrote', { batches: [seq] })], 2, NEXT, refusedHead);
});

test("a next's stages refused where its contract doesn't put them", () => {
  const cases: readonly (readonly [Rule, () => Log, Writes, number, readonly object[]])[] = [
    ['a next admitted without its head', () => new Log().take(() => [opening(1)]), () => [admission(NEXT, 'next')], 1, [{ kind: 'said' }]],
    ['a second head for one next', headed, () => [], 1, [head]],
    ['a next refused after its head', headed, (seq) => [receipt(NEXT, seq + 1, 'wrote', { batches: [1, seq] })], 2, refusedHead],
    ["a next's last batch without its receipt", headed, () => [], 1, [end]],
    ["a next answered outside its last batch's commit", headed, () => [receipt(NEXT, 1, 'wrote', { batches: [1] })], 0, []],
    ['a next ended without its own accepted head before it', () => new Log().take(() => [opening(1)]), (seq) => [admission(NEXT, 'next'), receipt(NEXT, seq, 'wrote', { batches: [seq] })], 1, [end]],
    ["a next's stage owned by no next", () => new Log().take(() => [opening(1)]), (seq) => [admission(ASK, 'post'), receipt(ASK, seq, 'wrote', { batches: [seq] })], 1, [head]],
  ];
  for (const [rule, before, writes, entries, shapes] of cases) {
    const log = before();
    const faults = log.fold.check(log.next(writes, entries, entries > 0 ? (rule === "a next's stage owned by no next" ? ASK : NEXT) : undefined, shapes));
    ok(
      faults.some((f) => f.rule === rule),
      `${rule}: got ${JSON.stringify(faults)}`,
    );
  }
});

test("a next's stage in a batch carrying no token is owned by no next (Sol's round 1 finding)", () => {
  // A tokenless head, a tokenless refused head, and a tokenless end, each after a lawful opening
  // and, for the end, after the next's own accepted head: none bypasses the ownership check.
  const stray: readonly (readonly [string, () => Log, number, readonly object[]])[] = [
    ['head', () => new Log().take(() => [opening(1)]), 1, [head]],
    ['refused head', () => new Log().take(() => [opening(1)]), 2, refusedHead],
    ['end', () => new Log().take(() => [opening(1)]), 1, [end]],
    ['end after its own accepted head', headed, 1, [end]],
    ['head behind another entry', () => new Log().take(() => [opening(1)]), 2, [{ kind: 'said' }, head]],
  ];
  for (const [name, before, entries, shapes] of stray) {
    const log = before();
    const faults = log.fold.check(log.next(() => [], entries, undefined, shapes));
    ok(
      faults.some((f) => f.rule === "a next's stage owned by no next"),
      `${name}: got ${JSON.stringify(faults)}`,
    );
  }
  // The engine's own tokenless batches that are no next's stage stay lawful, and so does a
  // next's end carrying its token after its accepted head.
  new Log().take(() => [opening(1)]).take(() => [], 1, undefined, [{ kind: 'said' }]);
  new Log().take(() => [opening(1)]).take(() => [], 2, undefined, [{ kind: 'call', payload: { verb: 'ask' } }, { kind: 'return', payload: { verb: 'ask', part: 'block' } }]);
  headed().take((seq) => [receipt(NEXT, seq, 'wrote', { batches: [1, seq] })], 1, NEXT, [end]);
});

test('a notice may be acknowledged more than once, each by its own request (ruling #22)', () => {
  const log = twice().take(acknowledges({ commit: 6, at: 1, n: 1 }));
  log.take(acknowledges({ commit: 6, at: 1, n: 1 }, ASK));
  strictEqual(log.fold.state.notices.get(positionKey({ commit: 6, at: 1, n: 1 }))?.acknowledged, true);
});

test('a malformed message is refused in the ledger alone: its admission and refusal, no batch (ruling #29)', () => {
  const log = waiting().take(() => [admission(ASK, 'message'), receipt(ASK, 1, 'refused', refusal)]);
  strictEqual(log.fold.state.requests.get(ASK)?.receipt?.answer, 'refused');
  deepStrictEqual(log.fold.state.requests.get(ASK)?.batches, []);
});

// M1.AN13b: the order of an opening's records (Part 8, section 47; ruling #97). The second tail's report and the
// pass's key each sort before the record the rule puts first.
const Z = 'tail-zzzz', A = 'tail-aaaa';
const told = (cause: Position, report: string): RecordDraft => raises(cause, 'tail-dropped', { report, bytes: 10 });
const listing = (...reports: string[]): RecordDraft => opening(2, { tails: reports.map((report) => ({ report, bytes: 10 })) });
/** The finding ran first, then the pass, both left running in life 1. */
const bothRunning = (): Log => running(FIND).take(() => [starts(run(PASS))]);

test("M1.AN13b an opening takes its records in order: opening, its tails' notices as listed, runs by first run", () => {
  waiting().take((_, p) => [listing(Z, A), told(p(1), Z), told(p(2), A)]);
  bothRunning().take(() => [opening(2), interrupts(run(FIND)), interrupts(run(PASS))]);
  bothRunning().take((_, p) => [listing(Z), told(p(1), Z), interrupts(run(FIND)), interrupts(run(PASS))]);
  // The finding's run 2, started after the pass's run 1, still ends first: its occasion ran first.
  failedOnce(FIND).take(() => [starts(run(PASS))]).take(() => [starts(run(FIND, 2))]).take(() => [opening(2), interrupts(run(FIND, 2)), interrupts(run(PASS))]);
});

test("M1.AN13b an opening's records out of order, or its notices not exactly its tails', are refused, changing nothing", () => {
  const OUT: Rule = "an opening's records out of order";
  const EXACT: Rule = "an opening's notices not one for each of its tails";
  const cases: readonly (readonly [Rule, () => Log, Writes])[] = [
    [OUT, waiting, (_, p) => [listing(Z, A), told(p(1), A), told(p(2), Z)]],
    [OUT, bothRunning, () => [opening(2), interrupts(run(PASS)), interrupts(run(FIND))]],
    [OUT, bothRunning, (_, p) => [listing(Z), interrupts(run(FIND)), told(p(2), Z), interrupts(run(PASS))]],
    [OUT, () => failedOnce(FIND).take(() => [starts(run(PASS))]).take(() => [starts(run(FIND, 2))]), () => [opening(2), interrupts(run(PASS)), interrupts(run(FIND, 2))]],
    [EXACT, waiting, (_, p) => [listing(Z, A), told(p(1), Z)]],
    [EXACT, waiting, () => [listing(Z, A)]],
    [EXACT, waiting, (_, p) => [listing(Z), told(p(1), Z), told(p(2), A)]],
    [EXACT, waiting, (_, p) => [listing(Z), told(p(1), Z), told(p(2), Z)]],
    [EXACT, waiting, (_, p) => [opening(2), told(p(1), Z)]],
    [EXACT, waiting, (_, p) => [listing(Z), raises(p(1), 'copy-failed', { concerns: { entry: 1 } }), told(p(2), Z)]],
  ];
  for (const [rule, before, writes] of cases) {
    const log = before();
    const was = structuredClone(log.fold.state);
    const faults = log.fold.take(log.next(writes)).map((f) => f.rule);
    ok(faults.includes(rule), `${rule}: got ${JSON.stringify(faults)}`);
    if (rule === OUT) deepStrictEqual(faults, [OUT]);
    deepStrictEqual(structuredClone(log.fold.state), was, rule);
  }
});
