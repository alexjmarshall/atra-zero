// M1.19b: a session's checked copy, joined to the writer, on the node adapter (Part 8, section 10; B21). The engine opens a
// node generation (`openActive`), its copy port bound by `copyPort` to the generation's `takeCheckedCopy`, which takes
// and verifies a copy of the store through the commit holding the session's receipt and catalogues it in the restore
// journal once verified. The engine then commits the session's *copy* record. A copy whose read-back fails its check
// raises *copy-failed*; a fault writes nothing, and the next opening takes the copy again.
//
// M1.19c: restores of that copy, joined to the writer (Part 8, section 10; S7; B22). A restore made while the old
// generation's engine is live records its intent in the journal the generation holds and, in the same synchronous step,
// fences the generation's store: the engine writes nothing more, and its next write is refused. The installation is then
// witnessed, the old generation never opens again, and a request naming it is refused `generation-changed`.
import { deepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { rawRestoreImage } from '../support/restore-history.ts';
import type { Store } from '../../src/core/ports/store.ts';
import { restoreCuts, sessionRestorePlan, checkRestorePoints, checkRestoreReplies, type Cut, type RestoreCut, type RestorePoint, type ReplyPoint } from '../oracles/session-restore-boundaries.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { commitRow } from '../../src/core/row.ts';
import { holdsSessionOpening, openEngine, type EngineOpening, type Life } from '../../src/core/engine-opening.ts';
import { admitGenesis, playSecrets } from '../../src/core/genesis.ts';
import { messageOperations, type MessageBook } from '../../src/core/messages.ts';
import { buildRelease, type Bundle } from '../../src/core/opening.ts';
import type { Item } from '../../src/core/order.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import { EngineFault, type WriterKilled } from '../../src/core/writer.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { copyPort, createCampaign, openActive, openGeneration, type OpenedGeneration, type RestoreCopy, type RestoreStep } from '../../src/adapters/node/generations.ts';
import { BookDamaged } from '../../src/adapters/node/journal.ts';
import { GenerationFenced } from '../../src/adapters/node/store.ts';
import { turns } from '../support/session-anchor-driver.ts';
import { playGenesis } from '../support/play-genesis.ts';
import { checkJournal, decodeLedger } from '../oracles/ledger-invariants.ts';
import { readStatePrefix } from '../oracles/m1-invariant-gate.ts';
import { checkSessionRestore, type SessionRestoreContract, type SessionRestoreObservation } from '../oracles/m1-session-restore.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const RELEASE = 'ab'.repeat(32);
const knowledge = { characterOf: () => undefined, readerOf: () => ({ role: 'steward' }) as const, readOptions: () => ({}) };
const bundle: Bundle = { current: RELEASE, release: ((r) => (id: string) => (id === RELEASE ? r : undefined))(buildRelease(schemas, knowledge)) };
const genesis = playGenesis('m1.19b-session-copy');
const STEWARD: Sender = { party: 'steward', campaign: 'session-copy' };
const TOKEN = 'session-copy-00000001';
const session = { sender: STEWARD, generation: 1, token: TOKEN, operation: 'session', payload: canonicalJson({ players: ['lienhart'] }) };

/** The engine opened on the active generation, its desk serving a session's opening, anchored, its copy port the given one. */
async function engineOn(
  o: OpenedGeneration,
  copy: EngineOpening<Item>['copy'],
  sendNotice?: EngineOpening<Item>['sendNotice'],
  // The anchor port: the generation's `anchorSession` unless another is given, or none (`null`).
  anchor?: EngineOpening<Item>['anchor'] | null,
  // The desk superseded once a restore fences the generation (M1.19c-r0-F3); `false` leaves only the writer's fence,
  // for the tests that show that fence through the engine's own write.
  gated = true,
  observation?: { store: Store; sessions: number; reconciled?: () => void },
): Promise<{ life: Life<Item>; desk: RequestDesk }> {
  const generation = o.generation;
  const clock = new FakeClock(Date.parse('2026-12-08T12:00:00Z'));
  let sessions = observation?.sessions ?? 0;
  const book: MessageBook = {
    playerOf: () => undefined,
    hasCharacter: (p) => p === 'lienhart',
    pendingStop: () => undefined,
    now: () => ({ fiction: { day: '1495-09-16', minute: 600 }, scene: null }),
    sessions: () => sessions,
    entry: () => undefined,
    asAt: () => ({ reader: { role: 'steward' }, options: {} }),
  };
  let life: Life<Item> | undefined;
  const desk = new RequestDesk({
    writer: { request: async (decide, occasion) => {
      const w = await life!.request(decide, occasion);
      if (holdsSessionOpening(w)) sessions++;
      return w;
    } },
    generation: () => generation,
    operations: messageOperations({ schemas, book, written: () => '2026-12-08T12:00:00Z' }),
    ...(gated ? { superseded: () => o.superseded() } : {}),
  });
  const options: EngineOpening<Item> = {
    store: observation?.store ?? o.store, schemas, secrets: playSecrets(genesis), clock, wakeUps: { arm: (at) => clock.arm(at), disarm: () => clock.disarm(), onWake: () => {} },
    bundle, owed: { changesViews: () => false }, campaign: 'session-copy', written: () => '2026-12-08T12:00:00Z',
    admitGenesis: (record) => void admitGenesis(record),
    correction: () => { throw new RangeError('no release correction is owed here'); },
    source: () => 1,
    damaged: { generation, report: (n) => `session-copy-log-1@${n}`, send: (n) => { throw new Error(`a whole store reported damaged: ${JSON.stringify(n)}`); } },
    requests: desk,
    reconcile: () => { o.reconcile(); observation?.reconciled?.(); },
    ...(anchor === null ? {} : { anchor: anchor ?? ((commit: number) => o.anchorSession(commit)) }),
    copy,
    ...(sendNotice === undefined ? {} : { sendNotice }),
  };
  life = await openEngine(options);
  return { life, desk };
}

async function withCampaign(fn: (root: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'atra-session-copy-'));
  try {
    createCampaign(root, genesis);
    await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}


const close = (o: OpenedGeneration): void => o.close();

type Rec = { kind: string; position: { commit: number; at: number; n: number }; token?: string; batches?: number[]; copy?: string; session?: number; holds?: unknown; notice?: { kind: string; concerns?: unknown } };

async function recordsOf(o: OpenedGeneration): Promise<{ commit: number; records: Rec[] }[]> {
  const head = await o.store.head();
  return (await o.store.commits(1, head.commit)).map((c) => ({ commit: c.commit, records: c.records.map((r) => JSON.parse(r.text) as Rec) }));
}
async function receiptOf(o: OpenedGeneration): Promise<{ commit: number; receipt: Rec }> {
  for (const c of await recordsOf(o)) for (const r of c.records) if (r.kind === 'receipt' && r.token === TOKEN) return { commit: c.commit, receipt: r };
  throw new Error('no receipt holds the session');
}
const copiesIn = async (o: OpenedGeneration): Promise<Rec[]> => (await recordsOf(o)).flatMap((c) => c.records.filter((r) => r.kind === 'copy'));
const wrote = (a: Answer): boolean => a.kind === 'reply' && (JSON.parse(a.body) as { answer: string }).answer === 'wrote';
const copyFiles = (root: string): string[] => (existsSync(join(root, 'copies')) ? readdirSync(join(root, 'copies')).filter((f) => /^copy-.*\.jsonl$/.test(f)) : []);

test('M1.19b, node: a session opened through the engine has its checked copy taken through its receipt\'s commit, catalogued, and its copy record committed', async () => {
  await withCampaign(async (root) => {
    const o = await openActive(root, genesis);
    try {
      const { life, desk } = await engineOn(o, copyPort(o));
      ok(wrote(await desk.request(session)));
      await life.loop.whenIdle();
      const { commit, receipt } = await receiptOf(o);
      const copies = await copiesIn(o);
      strictEqual(copies.length, 1, 'one copy record');
      const [copy] = copies;
      deepStrictEqual(copy!.holds, receipt.position, 'it holds the session\'s receipt');
      strictEqual(copy!.session, receipt.batches![0], 'and names the session\'s entry');
      const catalogued = o.journal.lookupCopy(copy!.copy!);
      ok(catalogued !== null, 'the copy it names is catalogued in the journal');
      deepStrictEqual([catalogued.at, catalogued.sourceGeneration], [commit, 1], 'through the session\'s commit, of generation 1');
      ok(existsSync(catalogued.file), 'and kept');
      strictEqual(copy!.position.commit, commit + 1, 'the record is committed after the session\'s');
      life.loop.halt(new Error('the process ends'));
    } finally {
      close(o);
    }
  });
});

test('M1.19b, node: a copy whose read-back fails its check raises copy-failed concerning the session\'s entry, and nothing is catalogued or kept', async () => {
  await withCampaign(async (root) => {
    const o = await openActive(root, genesis);
    try {
      const sent: string[] = [];
      const damage = (): void => { for (const f of copyFiles(root)) appendFileSync(join(root, 'copies', f), 'not a commit\n'); };
      const { life, desk } = await engineOn(o, copyPort(o, { onStep: damage }), (r) => { sent.push(r.notice.kind); });
      ok(wrote(await desk.request(session)));
      await life.loop.whenIdle();
      const { receipt } = await receiptOf(o);
      const failures = (await recordsOf(o)).flatMap((c) => c.records.filter((r) => r.kind === 'notice raised' && r.notice?.kind === 'copy-failed'));
      strictEqual(failures.length, 1, 'copy-failed is raised');
      deepStrictEqual(failures[0]!.notice!.concerns, { entry: receipt.batches![0] }, 'concerning the session\'s entry');
      deepStrictEqual(sent, ['copy-failed'], 'and sent');
      strictEqual((await copiesIn(o)).length, 0, 'no copy record');
      deepStrictEqual(copyFiles(root), [], 'the failed copy is not kept');
      life.loop.halt(new Error('the process ends'));
    } finally {
      close(o);
    }
  });
});

test('M1.19b, node: a fault in the copy writes nothing and stops the life; the next opening takes it again and records it once', async () => {
  await withCampaign(async (root) => {
    const fault = new Error('the process dies while the copy is published');
    let commit: number;
    {
      const o = await openActive(root, genesis);
      try {
        const { life, desk } = await engineOn(o, copyPort(o, { onStep: () => { throw fault; } }));
        ok(wrote(await desk.request(session)), 'the session is answered before its copy');
        await life.loop.whenIdle();
        ok(life.loop.stopped && life.loop.stopReason === fault, 'the fault stops the life');
        commit = (await receiptOf(o)).commit;
        strictEqual((await o.store.head()).commit, commit, 'nothing is written');
      } finally {
        close(o);
      }
    }
    const o = await openActive(root, genesis);
    try {
      const { life } = await engineOn(o, copyPort(o));
      await life.loop.whenIdle();
      const copies = await copiesIn(o);
      strictEqual(copies.length, 1, 'the next opening takes the copy');
      deepStrictEqual(copies[0]!.holds, (await receiptOf(o)).receipt.position);
      strictEqual(o.journal.lookupCopy(copies[0]!.copy!)?.at, commit, 'through the session\'s commit');
      life.loop.halt(new Error('the process ends'));
    } finally {
      close(o);
    }
    const again = await openActive(root, genesis);
    try {
      const { life } = await engineOn(again, copyPort(again));
      await life.loop.whenIdle();
      strictEqual((await copiesIn(again)).length, 1, 'recorded once');
      life.loop.halt(new Error('the process ends'));
    } finally {
      close(again);
    }
  });
});

test('M1.19b, node: a fault after the copy is catalogued, before its copy record is durable, writes nothing; the next opening keeps the catalogued copy and records it once (M1.19b-r0-N1)', async () => {
  await withCampaign(async (root) => {
    const fault = new Error('the process dies once the journal has the copy');
    let identity: string | undefined;
    let commit: number;
    {
      const o = await openActive(root, genesis);
      try {
        const port = copyPort(o);
        const { life, desk } = await engineOn(o, async (s) => {
          const taken = await port(s);
          if ('verified' in taken) identity = taken.verified;
          throw fault;
        });
        ok(wrote(await desk.request(session)));
        await life.loop.whenIdle();
        ok(life.loop.stopped && life.loop.stopReason === fault, 'the fault stops the life');
        commit = (await receiptOf(o)).commit;
        ok(identity !== undefined && o.journal.lookupCopy(identity) !== null, 'the copy was verified and catalogued');
        strictEqual((await o.store.head()).commit, commit, 'but no copy record is written');
        strictEqual((await copiesIn(o)).length, 0);
      } finally {
        close(o);
      }
    }
    const kept = copyFiles(root);
    strictEqual(kept.length, 1, 'one copy is kept');
    const o = await openActive(root, genesis);
    try {
      const { life } = await engineOn(o, copyPort(o));
      await life.loop.whenIdle();
      const copies = await copiesIn(o);
      strictEqual(copies.length, 1, 'the next opening records the copy');
      strictEqual(copies[0]!.copy, identity, 'the one catalogued before the fault');
      deepStrictEqual(copies[0]!.holds, (await receiptOf(o)).receipt.position);
      strictEqual(o.journal.lookupCopy(identity!)?.at, commit, 'catalogued once, through the session\'s commit');
      deepStrictEqual(copyFiles(root), kept, 'the kept copy stands, and no other is published');
      life.loop.halt(new Error('the process ends'));
    } finally {
      close(o);
    }
  });
});

// M1.19b-r1-F1: a copy is only ever of a session anchored (section 10, *The anchor*). A copy port given without an anchor
// port is refused at opening, before anything is written or published; a session whose anchor fails is not copied, and
// the next opening writes the anchor it owes before the copy is taken.
test('M1.19b-r1-F1, node: an engine given a copy port without an anchor port is refused before anything is written, copied or catalogued', async () => {
  await withCampaign(async (root) => {
    const o = await openActive(root, genesis);
    try {
      const before = await o.store.head();
      let asked = 0;
      let refused: unknown;
      try {
        await engineOn(o, async (s) => { asked++; return copyPort(o)(s); }, undefined, null);
      } catch (error) {
        refused = error;
      }
      ok(refused instanceof RangeError && /anchor/.test(refused.message), `the opening is refused: ${String(refused)}`);
      deepStrictEqual(await o.store.head(), before, 'nothing is written');
      strictEqual(asked, 0, 'nothing is copied');
      deepStrictEqual(copyFiles(root), [], 'nor kept');
      strictEqual(o.journal.latestAnchor(1)?.commit ?? 0, 0, 'and no anchor is claimed');
      // The control: the same engine with its anchor port opens, and copies a session only once it is anchored.
      const anchoredAt: (number | undefined)[] = [];
      const { life, desk } = await engineOn(o, async (s) => { anchoredAt.push(o.journal.latestAnchor(1)?.commit); return copyPort(o)(s); });
      ok(wrote(await desk.request(session)));
      await life.loop.whenIdle();
      const { commit } = await receiptOf(o);
      deepStrictEqual(anchoredAt, [commit], 'the copy is taken with the session\'s anchor durable');
      strictEqual((await copiesIn(o)).length, 1);
      life.loop.halt(new Error('the process ends'));
    } finally {
      close(o);
    }
  });
});

test('M1.19b-r1-F1, node: a session whose anchor fails is not copied; the next opening writes the anchor it owes, then takes the copy', async () => {
  await withCampaign(async (root) => {
    const failure = new Error('the journal refused the anchor');
    let commit: number;
    {
      const o = await openActive(root, genesis);
      try {
        let asked = 0;
        const { life, desk } = await engineOn(o, async (s) => { asked++; return copyPort(o)(s); }, undefined, async () => { throw failure; });
        let answered = false;
        void desk.request(session).then(() => { answered = true; }, () => { answered = true; });
        await turns();
        ok(!answered, 'nothing is answered');
        ok(life.loop.stopped && (life.loop.stopReason as WriterKilled).cause === failure, 'the anchor\'s failure kills the life');
        commit = (await receiptOf(o)).commit;
        strictEqual(asked, 0, 'the session is not copied');
        deepStrictEqual(copyFiles(root), [], 'nothing is kept');
        strictEqual((await copiesIn(o)).length, 0, 'no copy record');
        strictEqual(o.journal.latestAnchor(1)?.commit ?? 0, 0, 'no anchor');
      } finally {
        close(o);
      }
    }
    const o = await openActive(root, genesis);
    try {
      const anchoredAt: (number | undefined)[] = [];
      const { life } = await engineOn(o, async (s) => { anchoredAt.push(o.journal.latestAnchor(1)?.commit); return copyPort(o)(s); });
      strictEqual(o.anchor?.commit, commit, 'the next opening writes the anchor it owes');
      await life.loop.whenIdle();
      deepStrictEqual(anchoredAt, [commit], 'then the copy is taken, the anchor durable');
      const copies = await copiesIn(o);
      strictEqual(copies.length, 1, 'and recorded');
      strictEqual(o.journal.lookupCopy(copies[0]!.copy!)?.at, commit, 'through the session\'s commit');
      life.loop.halt(new Error('the process ends'));
    } finally {
      close(o);
    }
  });
});

// M1.F1.4 (M1 round 1, S3 and G2): only a whole session (B12) is owed an anchor and a copy at the next opening. One
// refused in the ledger alone (B20) is owed neither (section 10; P8-L4), and the order of a commit's records changes
// nothing (section 28). Each history is judged by the oracle's own reading of the journal.

const refusable = { ...session, token: 'session-copy-refused1', payload: canonicalJson({ players: ['nobody'] }) };
const emptied = { ...session, token: 'session-copy-refused2', payload: canonicalJson({ players: [] }) };
const refusedReply = (a: Answer): boolean => a.kind === 'reply' && (JSON.parse(a.body) as { answer: string }).answer === 'refused';
const anchorsOf = (root: string): number[] => rawRestoreImage(root).journal.anchors.map((a) => a.commit);
function checkedJournal(root: string): void {
  const { old, journal } = rawRestoreImage(root);
  checkJournal(genesis, decodeLedger(old!.commits), journal);
}

/** One life on the campaign: what it's sent, then its idle, its halt and its close. Its replies, and the anchor its opening left. */
async function lived(root: string, requests: readonly (typeof session)[], anchor?: EngineOpening<Item>['anchor']): Promise<{ answers: Answer[]; anchored: number | undefined }> {
  const o = await openActive(root, genesis);
  try {
    const { life, desk } = await engineOn(o, copyPort(o), undefined, anchor);
    const anchored = o.anchor?.commit;
    const answers: Answer[] = [];
    for (const r of requests) {
      const answer = desk.request(r).then((a) => void answers.push(a));
      // A life killed at its anchor answers nothing (A72).
      if (anchor === undefined) await answer;
      else await turns();
    }
    await life.loop.whenIdle();
    if (!life.loop.stopped) life.loop.halt(new Error('the process ends'));
    return { answers, anchored };
  } finally {
    close(o);
  }
}
/** The commits holding a token's receipt, and what each *copy* record of the store holds. */
function held(root: string, token: string): { receipt: Rec; copies: unknown[] } {
  const records = rawRestoreImage(root).old!.commits.flatMap((c) => c.records.map((r) => JSON.parse(r.text) as Rec));
  return { receipt: records.find((r) => r.kind === 'receipt' && r.token === token)!, copies: records.filter((r) => r.kind === 'copy').map((r) => r.holds) };
}

test('M1.F1.4, node: a campaign\'s first request, a session refused, is owed no anchor and no copy at reopening, and its resend is refused again', async () => {
  for (const request of [refusable, emptied]) {
    await withCampaign(async (root) => {
      const first = await lived(root, [request]);
      ok(refusedReply(first.answers[0]!));
      const again = await lived(root, [request]);
      strictEqual(again.anchored, undefined, 'the opening anchors nothing');
      deepStrictEqual(again.answers, first.answers, 'the resend has the same refusal');
      deepStrictEqual(anchorsOf(root), []);
      deepStrictEqual(held(root, request.token).copies, []);
      checkedJournal(root);
    });
  }
});

test('M1.F1.4, node: a session refused after one opened leaves the anchor where it was, with one copy; both resends keep their answers', async () => {
  await withCampaign(async (root) => {
    const first = await lived(root, [session, emptied]);
    ok(wrote(first.answers[0]!) && refusedReply(first.answers[1]!));
    const { receipt } = held(root, TOKEN);
    const at = receipt.position.commit;
    ok(held(root, emptied.token).receipt.position.commit > at, 'the refusal is the later commit');
    const again = await lived(root, [session, emptied]);
    strictEqual(again.anchored, at, 'the anchor is still the session\'s');
    deepStrictEqual(again.answers, first.answers);
    deepStrictEqual(anchorsOf(root), [at]);
    deepStrictEqual(held(root, TOKEN).copies, [receipt.position]);
    checkedJournal(root);
  });
});

for (const receiptFirst of [false, true]) {
  test(`M1.F1.4, node: a session whose anchor was missed${receiptFirst ? ', its receipt stored before its admission,' : ''} is anchored at the next opening, then copied, and its resend answered`, async () => {
    await withCampaign(async (root) => {
      const missed = await lived(root, [session], async () => { throw new Error('the process dies before the journal is written'); });
      deepStrictEqual(missed.answers, [], 'nothing is answered');
      deepStrictEqual(anchorsOf(root), []);
      if (receiptFirst) putReceiptFirst(root);
      const { receipt, copies } = held(root, TOKEN);
      deepStrictEqual(copies, [], 'no copy yet');
      strictEqual(receipt.position.n, receiptFirst ? 0 : 1);
      const again = await lived(root, [session]);
      strictEqual(again.anchored, receipt.position.commit, 'the opening writes the anchor it owes');
      ok(wrote(again.answers[0]!), JSON.stringify(again.answers));
      deepStrictEqual(anchorsOf(root), [receipt.position.commit]);
      deepStrictEqual(held(root, TOKEN).copies, [receipt.position], 'one copy, holding the receipt where it stands');
      checkedJournal(root);
    });
  });
}

const misplaced: readonly (readonly [string, 'admission' | 'receipt', Partial<Rec['position']>])[] = [
  ['its receipt in another commit', 'receipt', { commit: 1 }],
  ['its receipt after another entry', 'receipt', { at: 0 }],
  ['its receipt at the admission\'s index', 'receipt', { n: 0 }],
  ['its admission at the receipt\'s index', 'admission', { n: 1 }],
];
test('M1.F1.4-r0-F1, node: a missed anchor is not written for a session whose records name other places; the opening is refused and writes nothing', async () => {
  for (const [why, kind, moved] of misplaced) {
    await withCampaign(async (root) => {
      await lived(root, [session], async () => { throw new Error('the process dies before the journal is written'); });
      rewriteLast(root, (records) => records.map((r) => (r.kind === kind ? { ...r, position: { ...r.position, ...moved } } : r)));
      const before = rawRestoreImage(root);
      await rejects(lived(root, [session]), /book-damaged.*"failed":"ledger"/, why);
      deepStrictEqual(rawRestoreImage(root), before, `${why}: neither the journal nor the store changes`);
      deepStrictEqual(anchorsOf(root), [], why);
      deepStrictEqual(copyFiles(root), [], why);
    });
  }
});

// M1.F1.4-r1-F1: an owed witness or anchor is written at the end of step 2, once the store is checked whole (section 9;
// R2). Each session below is whole, so it is owed its anchor, in a store that only the release's checks refuse.
const elsewhere: readonly (readonly [string, RegExp, number, (r: Rec) => object])[] = [
  ['its admission names another digest', /book-damaged.*"failed":"ledger"/, 2, (r) => (r.kind === 'admission' ? { ...r, digest: '0'.repeat(64) } : r)],
  ['an earlier commit is damaged', /book-damaged.*"failed":"ledger"/, 1, (r) => ({ ...r, position: { ...r.position, n: r.position.n + 1 } })],
  ['its opening names a release the bundle lacks', /release-missing/, 1, (r) => (r.kind === 'opening' ? { ...r, release: 'cd'.repeat(32) } : r)],
];
test('M1.F1.4-r1-F1, node: a whole session in a store the release refuses is not anchored: the refused opening leaves the journal and the store as they were, and once mended the opening anchors it', async () => {
  for (const [why, refused, n, change] of elsewhere) {
    await withCampaign(async (root) => {
      await lived(root, [session], async () => { throw new Error('the process dies before the journal is written'); });
      const whole = rawRestoreImage(root);
      rewrite(root, 'g1', n, (records) => records.map(change));
      const before = rawRestoreImage(root);
      for (let opening = 0; opening < 2; opening++) await rejects(lived(root, [session]), refused, why);
      deepStrictEqual(rawRestoreImage(root), before, `${why}: neither the journal nor the store changes`);
      deepStrictEqual(copyFiles(root), [], why);
      rewrite(root, 'g1', n, () => whole.old!.commits[n - 1]!.records.map((r) => JSON.parse(r.text) as Rec));
      deepStrictEqual(rawRestoreImage(root), whole, 'mended');
      const again = await lived(root, [session]);
      strictEqual(again.anchored, 2, why);
      ok(wrote(again.answers[0]!));
      checkedJournal(root);
    });
  }
});

test('M1.F1.4-r1-F1, node: an installed generation the release refuses is not witnessed; mended, the opening witnesses it', async () => {
  await withCampaign(async (root) => {
    const { o, life, copy } = await liveWithCopy(root);
    try {
      const killed = new Error('the process dies before the witness');
      await rejects(o.restore(copy, (step) => { if (step === 'after-rename') throw killed; }), killed);
      life.loop.halt(new Error('the process ends'));
    } finally {
      close(o);
    }
    const n = copy.at + 1;
    const moved = (by: number) => rewrite(root, 'g2', n, (records) => records.map((r) => ({ ...r, position: { ...r.position, n: r.position.n + by } })));
    moved(1);
    const before = rawRestoreImage(root);
    await rejects(lived(root, []), /book-damaged.*"failed":"ledger"/);
    deepStrictEqual(rawRestoreImage(root), before, 'neither the journal nor either store changes');
    deepStrictEqual(before.journal.witnesses.map((w) => w.generation), [1]);
    moved(-1);
    await lived(root, []);
    deepStrictEqual(rawRestoreImage(root).journal.witnesses.map((w) => w.generation), [1, 2]);
  });
});

/** Stores the last commit's two records in the other order, each at its new position. */
function putReceiptFirst(root: string): void {
  rewriteLast(root, (records) => [...records].reverse().map((r, n) => ({ ...r, position: { ...r.position, n } })));
}

/** Stores the last commit's records, an admission and its receipt, as `change` gives them. */
function rewriteLast(root: string, change: (records: readonly Rec[]) => readonly Rec[]): void {
  const last = rawRestoreImage(root).old!.commits.at(-1)!;
  deepStrictEqual(last.records.map((r) => (JSON.parse(r.text) as Rec).kind), ['admission', 'receipt']);
  rewrite(root, 'g1', last.commit, change);
}

/** Stores a commit's records as `change` gives them, its row recomputed. */
function rewrite(root: string, generation: 'g1' | 'g2', n: number, change: (records: readonly Rec[]) => readonly object[]): void {
  const image = rawRestoreImage(root);
  const { entries, records: was } = (generation === 'g1' ? image.old : image.installed)!.commits[n - 1]!;
  const records = change(was.map((r) => JSON.parse(r.text) as Rec)).map((r) => ({ text: canonicalJson(r as never) }));
  strictEqual(records.length, was.length);
  const db = new DatabaseSync(join(root, generation, 'store.sqlite'));
  try {
    records.forEach((r, i) => db.prepare('UPDATE records SET text = ? WHERE commit_n = ? AND i = ?').run(r.text, n, i));
    db.prepare('UPDATE commits SET row = ? WHERE n = ?').run(commitRow(n, entries, records).text, n);
  } finally {
    db.close();
  }
}

// M1.19c: restores of the session's copy, joined to the writer.

/** The session's copy, as the engine took and catalogued it: what a restore is given. */
async function sessionCopyOf(o: OpenedGeneration): Promise<RestoreCopy> {
  const [copy] = await copiesIn(o);
  ok(copy !== undefined, 'the session was copied');
  const entry = o.journal.lookupCopy(copy.copy!);
  ok(entry !== null, 'and its copy catalogued');
  return { identity: copy.copy!, file: entry.file, at: entry.at, sourceGeneration: entry.sourceGeneration };
}

/** A generation opened through the engine with one session written and copied; its life still live. */
async function liveWithCopy(root: string, gated = true): Promise<{ o: OpenedGeneration; life: Life<Item>; desk: RequestDesk; copy: RestoreCopy }> {
  const o = await openActive(root, genesis);
  const { life, desk } = await engineOn(o, copyPort(o), undefined, undefined, gated);
  ok(wrote(await desk.request(session)));
  await life.loop.whenIdle();
  return { o, life, desk, copy: await sessionCopyOf(o) };
}

const second = { ...session, token: 'session-copy-00000002' };
/** A life stopped by a fenced write: the writer's `engine-fault`, caused by the store's refusal. */
const fencedStop = (reason: unknown): boolean => reason instanceof EngineFault && reason.cause instanceof GenerationFenced;

test('M1.19c, node: a restore while the old engine is live fences it: once the intent is recorded it writes nothing more, its next write refused', async () => {
  await withCampaign(async (root) => {
    // The desk ungated, so the request reaches the engine's writer: the store's own fence refuses it.
    const { o, life, desk, copy } = await liveWithCopy(root, false);
    try {
      const before = await o.store.head();
      const seen: { step: RestoreStep; fenced: boolean; counter: number }[] = [];
      const intent = await o.restore(copy, (step) => { seen.push({ step, fenced: o.store.fenced, counter: o.journal.state().counter }); });
      strictEqual(intent.generation, 2, 'the restore reserves generation 2');
      deepStrictEqual(seen[0], { step: 'after-intent', fenced: true, counter: 2 }, 'the store is fenced as soon as the intent is recorded');
      deepStrictEqual(seen.map((s) => s.step), ['after-intent', 'mid-build', 'before-rename', 'after-rename', 'after-witness']);
      strictEqual(o.journal.state().latestWitness?.generation, 2, 'and the installation witnessed');
      // The old engine, still live, is asked to write: its write is refused and its life stops; nothing is written.
      const answer = await desk.request(second);
      ok(!wrote(answer), `no reply that it was written: ${JSON.stringify(answer)}`);
      await life.loop.whenIdle();
      ok(life.loop.stopped && fencedStop(life.loop.stopReason), `the fenced write stops the life: ${String(life.loop.stopReason)}`);
      deepStrictEqual(await o.store.head(), before, 'the old generation\'s store is unchanged');
      await rejects(o.store.commit({ commit: before.commit + 1, row: commitRow(before.commit + 1, [], []), entries: [], records: [] }), GenerationFenced, 'and any direct write is refused');
      await rejects(o.anchorSession(before.commit), GenerationFenced, 'it takes no anchor');
      await rejects(o.takeCheckedCopy(before.commit), GenerationFenced, 'nor a copy');
      await rejects(o.restore(copy), GenerationFenced, 'nor a second restore');
      strictEqual(o.journal.state().counter, 2, 'the refused restore reserved nothing');
    } finally {
      close(o);
    }
    // The old generation never opens once its successor is witnessed; the active one is the restore's.
    await rejects(openGeneration(root, genesis, 1), (e: unknown) => e instanceof BookDamaged && /behind latest witness 2/.test(e.message));
    const o2 = await openActive(root, genesis);
    try {
      strictEqual(o2.generation, 2);
      const { life, desk } = await engineOn(o2, copyPort(o2));
      // A request naming the old generation is refused at the desk, writing nothing.
      const head = await o2.store.head();
      deepStrictEqual(await desk.request(second), { kind: 'status', status: 'generation-changed' });
      deepStrictEqual(await o2.store.head(), head, 'nothing written');
      // The same request in the new generation is taken.
      ok(wrote(await desk.request({ ...second, generation: 2 })), 'the new generation writes');
      await life.loop.whenIdle();
      life.loop.halt(new Error('the process ends'));
    } finally {
      close(o2);
    }
  });
});

test('M1.19c, node: two restores of one copy give two intents, two reservations and two generations; neither earlier one opens', async () => {
  await withCampaign(async (root) => {
    const { o, life, copy } = await liveWithCopy(root);
    let first: number;
    try {
      first = (await o.restore(copy)).generation;
      life.loop.halt(new Error('the process ends'));
    } finally {
      close(o);
    }
    const o2 = await openActive(root, genesis);
    let again: number;
    try {
      strictEqual(o2.generation, first);
      again = (await o2.restore(copy)).generation;
      ok(o2.store.fenced, 'the second restore fences the first restore\'s generation');
    } finally {
      close(o2);
    }
    deepStrictEqual([first, again], [2, 3], 'two different generations, the second greater');
    const o3 = await openActive(root, genesis);
    try {
      strictEqual(o3.generation, 3);
      const intents = [o3.journal.intentFor(2), o3.journal.intentFor(3)];
      deepStrictEqual(intents.map((i) => i?.copy), [copy.identity, copy.identity], 'both intents name the same copy');
      ok(intents[0]!.intent !== intents[1]!.intent, 'as two intents');
    } finally {
      close(o3);
    }
    for (const g of [1, 2]) await rejects(openGeneration(root, genesis, g), BookDamaged, `generation ${g} never opens again`);
  });
});

test('M1.19c, node: a restore killed after its intent leaves the old generation fenced in that process; reopened, it opens in its old generation, the reservation spent', async () => {
  await withCampaign(async (root) => {
    const { o, life, desk, copy } = await liveWithCopy(root, false);
    const kill = new Error('the platform is killed after the intent');
    try {
      await rejects(o.restore(copy, (step) => { if (step === 'after-intent') throw kill; }), kill);
      ok(o.store.fenced, 'the intent is recorded, so the old engine writes nothing more');
      ok(!wrote(await desk.request(second)), 'its next write is refused');
      await life.loop.whenIdle();
      ok(life.loop.stopped && fencedStop(life.loop.stopReason), `the fenced write stops the life: ${String(life.loop.stopReason)}`);
    } finally {
      close(o);
    }
    const o2 = await openActive(root, genesis);
    try {
      strictEqual(o2.generation, 1, 'nothing was installed: the old store opens in its old generation');
      strictEqual(o2.journal.state().counter, 2, 'the reservation spent');
      ok(!o2.store.fenced, 'and it writes again');
      const { life: life2, desk: desk2 } = await engineOn(o2, copyPort(o2));
      ok(wrote(await desk2.request(second)));
      await life2.loop.whenIdle();
      strictEqual((await o2.restore(copy)).generation, 3, 'the next restore reserves a greater generation');
      life2.loop.halt(new Error('the process ends'));
    } finally {
      close(o2);
    }
  });
});

test('M1.19c, node: a restore given a copy that fails its check records no intent and fences nothing', async () => {
  await withCampaign(async (root) => {
    const { o, life, desk, copy } = await liveWithCopy(root);
    try {
      await rejects(o.restore({ ...copy, identity: 'ff'.repeat(32) }), BookDamaged, 'a copy whose identity does not hold is refused');
      await rejects(o.restore({ ...copy, at: copy.at - 1 }), BookDamaged, 'and one shorter than its position');
      strictEqual(o.journal.state().counter, 1, 'no generation reserved');
      ok(!o.store.fenced, 'nothing fenced');
      ok(wrote(await desk.request(second)), 'the engine writes on');
      await life.loop.whenIdle();
      ok(!life.loop.stopped);
      life.loop.halt(new Error('the process ends'));
    } finally {
      close(o);
    }
  });
});

// M1.19c round 1: nothing of the superseded generation completes after its restore's intent.

const GC = { kind: 'status', status: 'generation-changed' } as const;
const statusOf = (token: string, generation = 1) => ({ sender: STEWARD, generation, token });

test('M1.19c-r0-F1, node: a restore recorded while a session\'s anchor is read refuses the anchor at the journal; the session\'s reply is never published', async () => {
  await withCampaign(async (root) => {
    const o = await openActive(root, genesis);
    let interpose: (() => void) | undefined;
    // The engine's anchor port, through the writer's boundary: the anchor's digest is in flight when a restore runs.
    const anchor = (commit: number) => {
      const anchored = o.anchorSession(commit);
      interpose?.();
      return anchored;
    };
    const { life, desk } = await engineOn(o, copyPort(o), undefined, anchor);
    let restoring: Promise<unknown> | undefined;
    try {
      ok(wrote(await desk.request(session)));
      await life.loop.whenIdle();
      const copy = await sessionCopyOf(o);
      const anchoredBefore = o.journal.latestAnchor(1);
      const head = await o.store.head();
      interpose = () => {
        interpose = undefined;
        restoring = o.restore(copy);
      };
      // The second session's commit is durable; its anchor is read when the restore's intent is recorded.
      deepStrictEqual(await desk.request(second), GC, 'no reply of the discarded session is published');
      ok(o.superseded(), 'the restore superseded the generation');
      strictEqual((await restoring)?.constructor, Object, 'and the restore completed');
      await life.loop.whenIdle();
      ok(life.loop.stopped && (life.loop.stopReason as WriterKilled).cause instanceof GenerationFenced, `the refused anchor kills the life: ${String(life.loop.stopReason)}`);
      deepStrictEqual(o.journal.latestAnchor(1), anchoredBefore, 'no anchor of the second session is written after the intent');
      strictEqual((await o.store.head()).commit, head.commit + 1, 'its commit was durable before the restore; nothing after it');
      deepStrictEqual(await desk.status(statusOf(second.token)), GC, 'nor is it answered to a status question');
    } finally {
      await restoring?.catch(() => {});
      close(o);
    }
  });
});

test('M1.19c-r0-F1, node: a restore recorded during a session\'s copy, between its publication and its read-back, leaves nothing kept or catalogued', async () => {
  await withCampaign(async (root) => {
    const o = await openActive(root, genesis);
    let interpose: (() => void) | undefined;
    const { life, desk } = await engineOn(o, copyPort(o, { onStep: (step) => { if (step === 'published') interpose?.(); } }));
    let restoring: Promise<unknown> | undefined;
    try {
      ok(wrote(await desk.request(session)));
      await life.loop.whenIdle();
      const copy = await sessionCopyOf(o);
      const kept = copyFiles(root);
      interpose = () => {
        interpose = undefined;
        restoring = o.restore(copy);
      };
      // The session's copy is taken once its anchor is durable, under the writer; its reply may still be in flight
      // when the restore runs, and is then withheld. Either way, nothing of the copy is kept.
      const answer = await desk.request(second);
      ok(wrote(answer) || (answer.kind === 'status' && answer.status === 'generation-changed'), JSON.stringify(answer));
      await life.loop.whenIdle();
      ok(o.superseded(), 'the restore ran while the second session\'s copy was in flight');
      await restoring;
      ok(life.loop.stopped && life.loop.stopReason instanceof GenerationFenced, `the refused copy stops the life: ${String(life.loop.stopReason)}`);
      deepStrictEqual(copyFiles(root), kept, 'the copy in flight is not kept');
      deepStrictEqual((await copiesIn(o)).map((c) => c.copy), [copy.identity], 'nor recorded');
      ok(o.journal.lookupCopy(copy.identity) !== null, 'the restored copy stays catalogued');
      deepStrictEqual(kept.map((f) => f.slice(5, 21)), [copy.identity.slice(0, 16)], 'and is the only copy kept');
    } finally {
      await restoring?.catch(() => {});
      close(o);
    }
  });
});

test('M1.19c-r0-F2, node: a plan whose getter records a restore\'s intent is refused after it is read; nothing of the old generation is written', async () => {
  await withCampaign(async (root) => {
    const { o, life, copy } = await liveWithCopy(root);
    let restoring: Promise<unknown> | undefined;
    try {
      const before = await o.store.head();
      const n = before.commit + 1;
      const entries = [{ seq: before.seq + 1, text: canonicalJson({ kind: 'note', n }) }];
      const row = commitRow(n, entries, []);
      const plan = {
        commit: n,
        row,
        // The getter runs as the store reads the plan, before its transaction: it starts the live restore.
        get entries() {
          restoring ??= o.restore(copy);
          return entries;
        },
        records: [],
      };
      await rejects(o.store.commit(plan), GenerationFenced, 'refused once the plan is read');
      ok(o.superseded());
      await restoring;
      deepStrictEqual(await o.store.head(), before, 'nothing written after the intent');
      life.loop.halt(new Error('the process ends'));
    } finally {
      await restoring?.catch(() => {});
      close(o);
    }
  });
});

test('M1.19c-r0-F3, node: once a restore supersedes it, the old desk answers no resend or status question; the restored owner\'s status is answered on the restored ledger, and the new generation writes', async () => {
  await withCampaign(async (root) => {
    const { o, life, desk, copy } = await liveWithCopy(root);
    let resent: Answer;
    try {
      // A second session, written and answered in the old generation: the copy restored doesn't hold it.
      resent = await desk.request(second);
      ok(wrote(resent));
      await life.loop.whenIdle();
      deepStrictEqual(await desk.status(statusOf(second.token)), resent, 'before the restore, the status question is answered');
      await o.restore(copy);
      // On the old route: the cached reply, its status and the restored owner's status are the successor's to answer.
      deepStrictEqual(await desk.request(second), GC, 'no cached reply of the discarded session');
      deepStrictEqual(await desk.status(statusOf(second.token)), GC, 'no status of it');
      deepStrictEqual(await desk.status(statusOf(TOKEN)), GC, 'nor of the restored session, on the old desk');
      deepStrictEqual(await desk.request({ ...second, token: 'session-copy-00000003' }), GC, 'and a new request is refused');
      ok(!life.loop.stopped, 'refused at the desk: nothing reached the writer');
      life.loop.halt(new Error('the process ends'));
    } finally {
      close(o);
    }
    const o2 = await openActive(root, genesis);
    try {
      strictEqual(o2.generation, 2);
      const { life: life2, desk: desk2 } = await engineOn(o2, copyPort(o2));
      ok(wrote(await desk2.status(statusOf(TOKEN))), 'the restored owner\'s status question, of its own generation, is answered from the restored ledger');
      deepStrictEqual(await desk2.status(statusOf(second.token)), GC, 'the discarded session is not in it');
      ok(wrote(await desk2.request({ ...second, generation: 2 })), 'the new generation writes');
      await life2.loop.whenIdle();
      life2.loop.halt(new Error('the process ends'));
    } finally {
      close(o2);
    }
  });
});

// Bind the independent restore history to the actual Node generations and
// the real desk. Gen 2 reuses commits 3 and 4, but those commits do different
// work in gen 1. Both histories are observed before either handle is closed.
test('M1 restore audit checks the displaced session, witnessed copy and successor opening', async () => {
  await withCampaign(async root => {
    const { o, life, desk, copy } = await liveWithCopy(root);
    const fresh = { ...second, generation: 2, token: 'session-copy-00000004' };
    const plan: SessionRestoreContract = {
      sourceGeneration: 1, reservedGeneration: 2, copiedReceipt: 2, displacedReceipt: 4,
      copiedToken: TOKEN, displacedToken: second.token, freshReceipt: 5, freshToken: fresh.token,
    };
    const original = await desk.status(statusOf(TOKEN));
    const firstAnchor = o.journal.latestAnchor(1);
    const copyBytes = readFileSync(copy.file, 'utf8');
    let displaced: Awaited<ReturnType<typeof readStatePrefix>>;
    let afterFence: Awaited<ReturnType<typeof readStatePrefix>>;
    let displacedAnchor: ReturnType<typeof o.journal.latestAnchor>;
    try {
      const response = await desk.request(second);
      ok(wrote(response));
      await life.loop.whenIdle();
      deepStrictEqual(await desk.status(statusOf(second.token)), response);
      displaced = await readStatePrefix(o.store);
      displacedAnchor = o.journal.latestAnchor(1);
      await o.restore(copy);
      afterFence = await readStatePrefix(o.store);
      deepStrictEqual(await desk.status(statusOf(second.token)), GC);
    } finally {
      life.loop.halt(new Error('the process ends'));
      close(o);
    }

    const restored = await openActive(root, genesis);
    try {
      strictEqual(restored.generation, 2);
      const installed = await readStatePrefix(restored.store);
      const { life: restoredLife, desk: restoredDesk } = await engineOn(restored, copyPort(restored));
      try {
        deepStrictEqual(await restoredDesk.status(statusOf(TOKEN)), original);
        deepStrictEqual(await restoredDesk.status(statusOf(second.token)), GC);
        const opened = await readStatePrefix(restored.store);
        const restoredAnchor = restored.journal.latestAnchor(2);
        const freshReply = await restoredDesk.request(fresh);
        const freshAnchor = restored.journal.latestAnchor(2);
        await restoredLife.loop.whenIdle();
        ok(wrote(freshReply));
        const observed: SessionRestoreObservation = {
          displaced, afterFence, installed, opened,
          afterFreshReply: await readStatePrefix(restored.store),
          freshAnchor,
          copyIdentity: copy.identity, copyBytes, firstAnchor, displacedAnchor,
          retainedAnchor: restored.journal.latestAnchor(1), restoredAnchor,
          journal: restored.journal.state(),
        };
        checkSessionRestore(observed, plan);
        const controls: ReadonlyArray<readonly [SessionRestoreObservation, RegExp]> = [
          [{ ...observed, afterFence: { ...afterFence, commits: afterFence.commits.slice(0, -1) } }, /P7-I1: .*after fencing/],
          [{ ...observed, installed: { ...installed, commits: displaced.commits.slice(0, 3) } }, /P8-I5: .*exactly its generation record/],
          [{ ...observed, copyBytes: copyBytes.trimEnd() }, /P8-I1: checked copy bytes/],
          [{ ...observed, displacedAnchor: firstAnchor }, /P8-I1: .*later session anchor/],
          [{ ...observed, restoredAnchor: firstAnchor }, /P8-I5: .*inherited session became an anchor/],
          [{ ...observed, freshAnchor: displacedAnchor }, /P8-I1: .*fresh session reply did not have its own generation anchor/],
          [{ ...observed, journal: { ...observed.journal, latestWitness: null } }, /P8-I5: .*witness does not name/],
        ];
        for (const [mutant, diagnostic] of controls) {
          throws(() => checkSessionRestore(mutant, plan), { name: 'InvariantFailure', message: diagnostic });
        }
      } finally {
        restoredLife.loop.halt(new Error('the process ends'));
      }
    } finally {
      close(restored);
    }
  });
});

// The child observes every earlier physical restore step before pausing at the
// selected step. The parent really kills it and reads the disk before reopening.
function killSessionRestore(root:string,copy:RestoreCopy,cut:RestoreCut):Promise<RestorePoint[]> {
  const child=fileURLToPath(new URL('../support/session-restore-cut-child.ts',import.meta.url));
  return new Promise((resolve,reject)=>{
    const proc=spawn(process.execPath,[child,root,genesis,JSON.stringify(copy),cut],{stdio:['ignore','pipe','pipe']});
    let output='',stderr='',killed=false;
    const watchdog=setTimeout(()=>proc.kill('SIGKILL'),20_000);
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data',(chunk:string)=>{
      output+=chunk;
      if(!killed&&output.includes('CUT '+cut+'\n'))killed=proc.kill('SIGKILL');
    });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data',(chunk:string)=>{stderr+=chunk;});
    proc.on('error',error=>{clearTimeout(watchdog);reject(error);});
    proc.on('close',(code,signal)=>{
      clearTimeout(watchdog);
      if(!killed||(code===0&&signal===null)){reject(Error('restore cut not reached: '+cut+' '+stderr));return;}
      try {
        const lines=output.trimEnd().split('\n');
        strictEqual(lines.pop(),'CUT '+cut,'exact killed restore boundary');
        resolve(lines.map(line=>JSON.parse(line) as RestorePoint));
      } catch(error){reject(error);}
    });
  });
}
type RestoreMutant='displaced-write'|'lost-old-anchor'|'ungated-old-desk';
async function actualRestoreBoundaries(cut:Cut,mode:'live'|'process'='live',mutant?:RestoreMutant):Promise<{points:RestorePoint[];replies:ReplyPoint[];plan:ReturnType<typeof sessionRestorePlan>}> {
  const freshToken='session-copy-00000005';
  const tokens=[TOKEN,second.token,freshToken] as const;
  let plan=sessionRestorePlan(cut,genesis,tokens,'scripted-opaque-intent',mode);
  if(mode==='process'&&(cut==='clean'||cut==='refused'))throw Error('process cut must be named');
  if(mutant!==undefined&&(cut!=='clean'||mode!=='live'))throw Error('mutant requires clean live restore');
  const points:RestorePoint[]=[],replies:ReplyPoint[]=[];
  await withCampaign(async root=>{
    const point=(label:string)=>{points.push({label,image:rawRestoreImage(root)});};
    const reply=async(label:string,p:Promise<Answer>)=>{const answer=await p;replies.push({label,answer,image:rawRestoreImage(root),afterPoint:points.length});};
    const observedStore=(o:OpenedGeneration,label:string):Store=>({
      genesis:()=>o.store.genesis(),head:()=>o.store.head(),commits:(a,b)=>o.store.commits(a,b),tails:()=>o.store.tails(),
      async commit(p){const head=await o.store.commit(p);point(label+':write:'+head.commit);return head;},
    });
    let saved:RestoreCopy|undefined;
    const bindIntent=(p:RestorePoint)=>{
      const id=p.image.journal.intents.find(i=>i.generation===2)?.intent;
      ok(id,'the journal reserves a durable intent');
      plan=sessionRestorePlan(cut,genesis,tokens,id,mode);
    };
    const o=await openActive(root,genesis);
    try{
      point('acquire');
      const {life,desk}=await engineOn(o,copyPort(o),undefined,undefined,mutant!=='ungated-old-desk',{store:observedStore(o,'old'),sessions:0});
      try{
        await reply('first',desk.request(session));await life.loop.whenIdle();
        const copy=await sessionCopyOf(o);
        saved=copy;
        await reply('second',desk.request(second));await life.loop.whenIdle();
        await reply('old-status',desk.status(statusOf(second.token)));
        point('pre-restore');
        if(cut==='refused'){
          const badFile=join(root,'refused-copy.jsonl');
          const originalBytes=readFileSync(copy.file,'utf8');
          const badBytes=originalBytes.replace('{"genesis":'+genesis+'}', '{"genesis":'+playGenesis('wrong-restore-genesis')+'}');
          ok(badBytes!==originalBytes,'the independent damaged input differs');
          writeFileSync(badFile,badBytes);
          const badCopies:readonly (readonly [string,RestoreCopy])[]=[
            ['identity',{...copy,identity:'ff'.repeat(32)}],
            ['position',{...copy,at:copy.at-1}],
            ['source',{...copy,sourceGeneration:2}],
            ['genesis',{...copy,file:badFile}],
          ];
          for(const [name,bad] of badCopies){
            let hooks=0;
            await rejects(o.restore(bad,()=>{hooks++;}),BookDamaged);
            strictEqual(hooks,0,'refused before restore intent');
            ok(!o.store.fenced,'a refused restore does not fence the generation');
            point('refused-'+name);
          }
          strictEqual(readFileSync(badFile,'utf8'),badBytes,'refusal leaves the supplied damaged copy unchanged');
          strictEqual(readFileSync(copy.file,'utf8'),originalBytes,'and the checked copy unchanged');
          await reply('fresh',desk.request({...session,token:freshToken}));
          await life.loop.whenIdle();
          await reply('fresh-status',desk.status(statusOf(freshToken)));
          point('end');
          return;
        }
        if(mode==='live'){
          const kill=Error('restore boundary '+cut);
          const restoring=o.restore(copy,step=>{
            point(step);
            // Bind only the opaque identity at the reservation, before installation.
            if(step==='after-intent')bindIntent(points.at(-1)!);
            if(step===cut)throw kill;
          });
          if(cut==='clean')await restoring;else await rejects(restoring,kill);
          ok(o.store.fenced,'intent fences the live store');
          await reply('fenced-status',desk.status(statusOf(second.token)));
          await reply('fenced-resend',desk.request(session));
        }
      } finally {life.loop.halt(Error('old life ends'));}
    } finally {o.close();}
    if(mode==='process'){
      ok(saved&&cut!=='clean');
      for(const p of await killSessionRestore(root,saved,cut)){
        points.push(p);
        if(p.label==='after-intent')bindIntent(p);
      }
    }
    // Deliberately break the actual backing store/journal after the witness,
    // while the successor can still open normally. The invariant gate must
    // retain the predecessor's bytes and *all* its anchors, not just latest.
    if(mutant==='displaced-write'){
      const db=new DatabaseSync(join(root,'g1','store.sqlite'));
      try {strictEqual(Number(db.prepare("UPDATE entries SET text = text || ' ' WHERE seq=2").run().changes),1);}
      finally {db.close();}
    }
    if(mutant==='lost-old-anchor'){
      const db=new DatabaseSync(join(root,'journal.sqlite'));
      try {strictEqual(Number(db.prepare('DELETE FROM anchors WHERE generation=1 AND commit_n=2').run().changes),1);}
      finally {db.close();}
    }
    point('before-reacquire');
    const active=await openActive(root,genesis);
    try{
      strictEqual(active.generation,plan.active);
      deepStrictEqual(rawRestoreImage(root),points.at(-1)!.image,'opening the generation alone writes nothing (M1.F1.4-r1-F1)');
      const {life,desk}=await engineOn(active,copyPort(active),undefined,undefined,true,
        {store:observedStore(active,plan.active===2?'new':'old'),sessions:(await readStatePrefix(active.store)).commits.flatMap(c=>c.entries).filter(e=>JSON.parse(e.text).payload?.what==='session').length,reconciled:()=>point('reacquire')});
      try{
        await reply('copied-status',desk.status(statusOf(TOKEN)));
        await reply('displaced-status',desk.status(statusOf(second.token)));
        await reply('fresh-unknown',desk.status(statusOf(freshToken,plan.active)));
        await reply('fresh',desk.request({...session,token:freshToken,generation:plan.active}));
        await life.loop.whenIdle();
        await reply('fresh-status',desk.status(statusOf(freshToken,plan.active)));
        point('end');
      } finally {life.loop.halt(Error('restored life ends'));}
    } finally {active.close();}
  });
  // No optional gate: the normal actual entry returns only after both checks.
  checkRestorePoints(points,plan);
  checkRestoreReplies(replies,plan);
  return {points,replies,plan};
}
for(const cut of ['clean','refused',...restoreCuts] as const){
  test('actual restore boundary script: '+cut,async()=>{
    await actualRestoreBoundaries(cut);
  });
}
for(const cut of restoreCuts){
  test('actual session restore process kill: '+cut,{timeout:30_000},async()=>{
    await actualRestoreBoundaries(cut,'process');
  });
}
test('actual restore boundary evidence rejects missing and changed branch, anchor, reply and census',async()=>{
  const {points,replies,plan}=await actualRestoreBoundaries('after-rename');
  const change=(label:string,fn:(p:RestorePoint)=>RestorePoint)=>points.map(p=>p.label===label?fn(p):p);
  throws(()=>checkRestorePoints(points.filter(p=>p.label!=='mid-build'),plan),/P8-I5: restore physical\/journal census/);
  throws(()=>checkRestorePoints(change('after-rename',p=>({...p,image:{...p.image,old:p.image.installed!}})),plan),/P7-I1: displaced physical history/);
  throws(()=>checkRestorePoints(change('after-rename',p=>({...p,image:{...p.image,installed:null}})),plan),/P7-I1: installed physical history/);
  throws(()=>checkRestorePoints(change('reacquire',p=>({...p,image:{...p.image,journal:{...p.image.journal,anchors:p.image.journal.anchors.slice(1)}}})),plan),/P8-I5: journal intent, witness or anchor census/);
  throws(()=>checkRestoreReplies(replies.filter(p=>p.label!=='displaced-status'),plan),/P8-I4: restore reply census/);
  const mutate=(label:string,fn:(p:ReplyPoint)=>ReplyPoint)=>replies.map(p=>p.label===label?fn(p):p);
  throws(()=>checkRestoreReplies(mutate('copied-status',p=>({...p,image:{...p.image,journal:{...p.image.journal,anchors:[]}}})),plan),/P8-I1: session reply precedes exact durable anchor/);
  throws(()=>checkRestoreReplies(mutate('displaced-status',p=>({...p,answer:replies.find(r=>r.label==='second')!.answer})),plan),/P8-I4: restore answer differs/);
});

test('actual restore gate rejects a rewritten displaced store, a lost historic anchor and an ungated old desk',async()=>{
  await rejects(actualRestoreBoundaries('clean','live','displaced-write'),/P7-I1: displaced physical history differs at before-reacquire/);
  await rejects(actualRestoreBoundaries('clean','live','lost-old-anchor'),/P8-I5: journal intent, witness or anchor census differs at before-reacquire/);
  await rejects(actualRestoreBoundaries('clean','live','ungated-old-desk'),/P8-I4: restore answer differs at fenced-status/);
});
