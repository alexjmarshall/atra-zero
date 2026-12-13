// M1.18, part 1: what an opening finds owed (Part 8, section 9's table) and whether anything is begun (A74).
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { BookEntry } from '../../src/core/audience.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import { buildRecords, requestDigest, type Operation, type Position, type RecordDraft, type Sender } from '../../src/core/ledger.ts';
import { begunAtOpening, isBegun, owedCorrection, owing, type Begun, type BegunReader, type OwedOptions } from '../../src/core/owed.ts';
import { buildRelease, checkStore, openPhase1, StoreDamaged, type Bundle } from '../../src/core/opening.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter } from '../../src/core/writer.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const A = 'aa'.repeat(32);
const B = 'bb'.repeat(32);
const C = 'cc'.repeat(32);
const NEXT = 'narr-next-00000001';
const PARTY: Partial<Record<Operation, Sender['party']>> = { next: 'narrator', call: 'narrator', post: 'narrator' };

const admission = (token: string, operation: Operation): RecordDraft => {
  const sender: Sender = { party: PARTY[operation] ?? 'steward', campaign: 'p05' };
  return { kind: 'admission', token, sender, generation: 1, operation, digest: requestDigest(operation, {}), request: {} };
};
const receipt = (token: string, as_of: number, batches: number[]): RecordDraft => ({ kind: 'receipt', token, generation: 1, as_of, answer: 'wrote', batches });
const opening = (life: number, release = A): RecordDraft => ({ kind: 'opening', generation: 1, life, release });
const head = { kind: 'call', payload: { verb: 'next' } };
const refusedHead = [head, { kind: 'return', payload: { verb: 'next', part: 'refused' } }];
const end = { kind: 'return', payload: { verb: 'next', part: 'block' } };

type Writes = (first: number, position: (n: number) => Position) => RecordDraft[];

/** A store's commits as the fold reads them, each a batch of shaped entries and its records (as ledger.test.ts builds them). */
class Log {
  readonly fold = new LedgerFold(schemas);
  readonly commits: StoredCommit[] = [];
  readonly entries: BookEntry[] = [];

  take(writes: Writes, shapes: readonly object[] = [], token?: string): this {
    const commit = this.fold.state.commit + 1;
    const first = this.fold.state.seq + 1;
    const at = first + shapes.length - 1;
    const batch = shapes.map((s, i) => ({ seq: first + i, batch: first, ...(i === 0 && token !== undefined && { request: token }), ...s }));
    const c: StoredCommit = {
      commit,
      row: { text: '{}' },
      entries: batch.map((e) => ({ seq: e.seq, text: canonicalJson(e) })),
      records: buildRecords(commit, at, writes(first, (n) => ({ commit, at, n })), schemas),
    };
    deepStrictEqual(this.fold.take(c), []);
    this.commits.push(c);
    this.entries.push(...(batch as unknown as BookEntry[]));
    return this;
  }

  owing(options: OwedOptions = { changesViews: () => true }) {
    return owing(this.fold.state, this, options);
  }
}

const opened = (...releases: string[]): Log => releases.reduce((log, r, i) => log.take(() => [opening(i + 1, r)]), new Log());
const headed = (): Log => opened(A).take(() => [admission(NEXT, 'next')], [head], NEXT);

test('a next admitted with its head written and its end not is the next to finish, and begun', () => {
  const log = headed();
  const owed = log.owing();
  deepStrictEqual(owed.next, { token: NEXT, admission: { commit: 2, at: 1, n: 0 } });
  strictEqual(isBegun(owed), true);
});

test('a next ended, or refused at its head, owes nothing; a store with neither has nothing begun', () => {
  const ended = headed().take((seq) => [receipt(NEXT, seq, [1, seq])], [end], NEXT);
  deepStrictEqual(ended.owing(), { begun: [], notices: [] });
  strictEqual(isBegun(ended.owing()), false);
  const refused = opened(A).take((seq) => [admission(NEXT, 'next'), receipt(NEXT, seq + 1, [seq])], refusedHead, NEXT);
  deepStrictEqual(refused.owing(), { begun: [], notices: [] });
  strictEqual(isBegun(new Log().owing()), false);
});

test("a release's correction is owed while the latest opening names a release that changes a view from the one in force before it", () => {
  const changes: OwedOptions = { changesViews: (from, to) => from === A && to === B };
  // A, then B: owed, from A.
  deepStrictEqual(opened(A, B).owing(changes).correction, { release: B, from: A });
  strictEqual(isBegun(opened(A, B).owing(changes)), true);
  // However many openings name B again (an opening that finds it owed names the same release), the comparison is with A.
  deepStrictEqual(opened(A, B, B, B).owing(changes).correction, { release: B, from: A });
  // A release that changes no view owes nothing; nor does a campaign's first release, however often named.
  strictEqual(opened(A, C).owing(changes).correction, undefined);
  strictEqual(opened(A, A).owing(changes).correction, undefined);
  strictEqual(opened(B).owing(changes).correction, undefined);
  // Back to A after B: judged from B, the release in force before it.
  deepStrictEqual(opened(A, B, A).owing({ changesViews: (from, to) => from === B && to === A }).correction, { release: A, from: B });
  // No opening at all: nothing owed.
  strictEqual(new Log().owing(changes).correction, undefined);
});

test("a correction naming the latest opening's release ends what is owed; one naming another release doesn't", () => {
  const log = opened(A, B);
  const correction = (release: string) => ({ seq: 1, kind: 'correction', payload: { does: 'release', release, concerns: [], speaks_of: { day: '1495-09-16' }, text: 'New rules.' } }) as unknown as BookEntry;
  const always = () => true;
  strictEqual(owedCorrection(log.commits, [correction(B)], always), undefined);
  deepStrictEqual(owedCorrection(log.commits, [correction(C)], always), { release: B, from: A });
  // A correction of another sort names no release.
  const clarify = { ...correction(B), payload: { does: 'clarify', concerns: [], speaks_of: { day: '1495-09-16' }, text: 'x' } } as unknown as BookEntry;
  deepStrictEqual(owedCorrection(log.commits, [clarify], always), { release: B, from: A });
});

test("what a release reads as begun (a fight's step, the opening's turn) is taken in the order of its admissions, and is begun", () => {
  const at = (commit: number, n: number): Position => ({ commit, at: 0, n });
  const found: Begun[] = [
    { kind: 'turn', token: 'author-reg-00000001', admission: at(4, 0) },
    { kind: 'step', token: 'narr-call-00000002', admission: at(3, 1) },
    { kind: 'step', token: 'narr-call-00000001', admission: at(3, 0) },
  ];
  const reader: BegunReader = { begun: () => found };
  const owed = opened(A).owing({ changesViews: () => false, reader });
  deepStrictEqual(owed.begun.map((b) => b.token), ['narr-call-00000001', 'narr-call-00000002', 'author-reg-00000001']);
  strictEqual(isBegun(owed), true);
  // With no reader, none is found and none is assumed.
  deepStrictEqual(opened(A).owing({ changesViews: () => false }).begun, []);
});

test('each notice raised and not acknowledged is to send, by its raising record, and is not begun', () => {
  const raised = (p: Position, report: string): RecordDraft => ({ kind: 'notice raised', notice: { campaign: 'p05', generation: 1, kind: 'tail-dropped', cause: p, bytes: 3, report } });
  const log = new Log().take((_, p) => [
    { kind: 'opening', generation: 1, life: 1, release: A, tails: [{ report: 'log-1@00000001', bytes: 3 }, { report: 'log-1@00000002', bytes: 3 }] },
    raised(p(1), 'log-1@00000001'),
    raised(p(2), 'log-1@00000002'),
  ]);
  const owed = log.owing();
  deepStrictEqual(owed.notices, [{ commit: 1, at: 0, n: 1 }, { commit: 1, at: 0, n: 2 }]);
  strictEqual(isBegun(owed), false);
});

test('the fold admits one open next at a time; two would be a broken store, never chosen between', () => {
  const log = headed();
  const state = log.fold.state;
  const second = { ...state.requests.get(NEXT)!, admission: { ...state.requests.get(NEXT)!.admission, token: 'narr-next-00000002' } };
  const doubled = { ...state, requests: new Map([...state.requests, ['narr-next-00000002', second]]) };
  throws(() => owing(doubled, log, { changesViews: () => true }), RangeError);
});

test('through the opening: a release whose correction is owed is named again until it is written (A74; section 35)', async () => {
  const store = new MemoryStore(canonicalJson({ campaign: 'a test of what is owed' }));
  const knowledge = { characterOf: () => undefined, readerOf: () => ({ role: 'narrator' }) as const, readOptions: () => ({}) };
  const release = buildRelease(schemas, knowledge);
  const bundle = (current: string): Bundle => ({ current, release: (id) => ([A, B, C].includes(id) ? release : undefined) });
  const begun = begunAtOpening({ changesViews: (from, to) => from === A && to === B });
  const open = async (current: string) => {
    const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
    return (await openPhase1({ store, writer, bundle: bundle(current), begun, campaign: 'p05', written: '2026-12-07T12:00:00Z' })).release;
  };
  strictEqual(await open(A), A);        // a new campaign: nothing begun, the bundle's release
  strictEqual(await open(B), B);        // nothing begun: B is installed, and now owes its correction from A
  strictEqual(await open(C), B);        // begun: the opening names B again, not C
  strictEqual(await open(C), B);        // and again, however many openings a fault leaves
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  await writer.write({
    entries: [{ kind: 'correction', writer: 'steward', class: 'patent', audience: { none: true }, fiction: { day: '1495-09-16' },
      payload: { does: 'release', release: B, concerns: [], speaks_of: { day: '1495-09-16' }, text: 'New rules.' } }],
    written: '2026-12-07T12:00:00Z',
  });
  strictEqual(await open(C), C);        // written: nothing begun, so the bundle's release is installed
});

// M1.18-r0-F1: a second next's head while one is in progress (Part 8, section 8) is refused by the fold, so a store
// holding two open nexts is book-damaged at phase 1 and never reaches the owed reading; served one after another, both lawful.
const NEXT2 = 'narr-next-00000002';
const DAY = { day: '1495-09-16' };
const NEXT_FIELDS = { to: { place: 'the press' }, company: [], unentered: 'none' };
const narrator: Sender = { party: 'narrator', campaign: 'p05' };
const nextRequest = { verb: 'next', fields: NEXT_FIELDS };
async function writeHead(writer: BookWriter, token: string) {
  await writer.write({
    entries: [{ kind: 'call', writer: 'narrator', class: 'sealed', audience: { none: true }, fiction: DAY, key: ['z1', 'next', 0], payload: nextRequest }],
    request: token, written: '2026-12-07T12:00:00Z',
    records: [{ kind: 'admission', token, sender: narrator, generation: 1, operation: 'next', digest: requestDigest('next', nextRequest), request: nextRequest }],
  });
}
async function writeEnd(writer: BookWriter, token: string, headSeq: number) {
  const block = { day: { feast: 'St Cornelius', kind: 'a working day', hour: 'terce', weather: 'dry' }, place: 'the press' };
  const seq = writer.head.chain.seq + 1;
  await writer.write({
    entries: [{ kind: 'return', writer: 'engine', class: 'sealed', audience: { none: true }, fiction: DAY, answers: headSeq, payload: { verb: 'next', part: 'block', fields: block } }],
    request: token, written: '2026-12-07T12:00:00Z',
    records: [{ kind: 'receipt', token, generation: 1, as_of: seq, answer: 'wrote', batches: [headSeq, seq] }],
  });
}

test('M1.18-r0-F1: a second next\'s head while one is in progress is book-damaged (ledger) at the opening, naming its commit; nothing is written', async () => {
  const store = new MemoryStore(canonicalJson({ campaign: 'two nexts' }));
  const knowledge = { characterOf: () => undefined, readerOf: () => ({ role: 'narrator' }) as const, readOptions: () => ({}) };
  const bundle: Bundle = { current: A, release: (id) => (id === A ? buildRelease(schemas, knowledge) : undefined) };
  const begun = begunAtOpening({ changesViews: () => false });
  const open = async () => openPhase1({ store, writer: await BookWriter.open({ store, schemas, secrets: conformanceSecrets() }), bundle, begun, campaign: 'p05', written: '2026-12-07T12:00:00Z' });
  await open();                                                   // commit 1
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  await writeHead(writer, NEXT);                                  // commit 2: NEXT's head, its end not written
  strictEqual((await open()).release, A);                         // commit 3: one open next is lawful, and begun
  const w2 = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  await writeHead(w2, NEXT2);                                     // commit 4: a second head while NEXT is in progress
  const head = await store.head();
  const error = await open().then(() => undefined, (e: unknown) => e);
  ok(error instanceof StoreDamaged, String(error));
  strictEqual(error.failed, 'ledger');
  strictEqual(error.commit, 4);
  ok(error.faults.some((f) => f.rule === 'a next head while another next is in progress' && f.what === NEXT2), JSON.stringify(error.faults));
  deepStrictEqual(await store.head(), head);
});

test('M1.18-r0-F1 control: a next ended, then another next\'s head, is lawful, and only the second is open', async () => {
  const store = new MemoryStore(canonicalJson({ campaign: 'nexts in turn' }));
  const knowledge = { characterOf: () => undefined, readerOf: () => ({ role: 'narrator' }) as const, readOptions: () => ({}) };
  const bundle: Bundle = { current: A, release: (id) => (id === A ? buildRelease(schemas, knowledge) : undefined) };
  const begun = begunAtOpening({ changesViews: () => false });
  const writerOf = () => BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  await openPhase1({ store, writer: await writerOf(), bundle, begun, campaign: 'p05', written: '2026-12-07T12:00:00Z' });
  const writer = await writerOf();
  await writeHead(writer, NEXT);
  await writeEnd(writer, NEXT, 1);
  await writeHead(writer, NEXT2);
  const checked = await checkStore(store, bundle);
  deepStrictEqual(owing(checked.fold.state, checked, { changesViews: () => false }).next?.token, NEXT2);
  strictEqual((await openPhase1({ store, writer: await writerOf(), bundle, begun, campaign: 'p05', written: '2026-12-07T12:00:00Z' })).life, 2);
});

test('M1.18-r0-F2: an acknowledged notice is not to send, though acknowledged twice; the other stays; neither is begun', () => {
  const raised = (p: Position, report: string): RecordDraft => ({ kind: 'notice raised', notice: { campaign: 'p05', generation: 1, kind: 'tail-dropped', cause: p, bytes: 3, report } });
  const first = { commit: 1, at: 0, n: 1 };
  const second = { commit: 1, at: 0, n: 2 };
  const acknowledges = (token: string): Writes => (_, p) => {
    const request = { notice: { campaign: 'p05', generation: 1, cause: first } };
    return [
      { kind: 'admission', token, sender: { party: 'steward', campaign: 'p05' }, generation: 1, operation: 'acknowledgement', digest: requestDigest('acknowledgement', request), request },
      { kind: 'notice acknowledged', raised: first, token },
      { kind: 'receipt', token, generation: 1, as_of: p(0).at, answer: 'operational', records: [p(1)], reply: { done: 'acknowledged' } },
    ];
  };
  const log = new Log().take((_, p) => [
    { kind: 'opening', generation: 1, life: 1, release: A, tails: [{ report: 'log-1@00000001', bytes: 3 }, { report: 'log-1@00000002', bytes: 3 }] },
    raised(p(1), 'log-1@00000001'),
    raised(p(2), 'log-1@00000002'),
  ]);
  deepStrictEqual(log.owing().notices, [first, second]);
  log.take(acknowledges('stew-acknowledge-1'));
  deepStrictEqual(log.owing().notices, [second]);
  strictEqual(isBegun(log.owing()), false);
  // A second acknowledgement of the same notice, by its own request, doesn't bring it back (ruling #22).
  log.take(acknowledges('stew-acknowledge-2'));
  deepStrictEqual(log.owing().notices, [second]);
  strictEqual(isBegun(log.owing()), false);
});
