// M1.19b: a session's checked copy, joined to the writer, on the node adapter (Part 8, section 10; B21). The engine opens a
// node generation (`openActive`), its copy port bound by `copyPort` to the generation's `takeCheckedCopy`, which takes
// and verifies a copy of the store through the commit holding the session's receipt and catalogues it in the restore
// journal once verified. The engine then commits the session's *copy* record. A copy whose read-back fails its check
// raises *copy-failed*; a fault writes nothing, and the next opening takes the copy again.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { canonicalJson } from '../../src/core/canonical.ts';
import { holdsSessionOpening, openEngine, type EngineOpening, type Life } from '../../src/core/engine-opening.ts';
import { admitGenesis, playSecrets } from '../../src/core/genesis.ts';
import { messageOperations, type MessageBook } from '../../src/core/messages.ts';
import { buildRelease, type Bundle } from '../../src/core/opening.ts';
import type { Item } from '../../src/core/order.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { copyPort, createCampaign, openActive, type OpenedGeneration } from '../../src/adapters/node/generations.ts';
import { playGenesis } from '../support/play-genesis.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const RELEASE = 'ab'.repeat(32);
const knowledge = { characterOf: () => undefined, readerOf: () => ({ role: 'steward' }) as const, readOptions: () => ({}) };
const bundle: Bundle = { current: RELEASE, release: ((r) => (id: string) => (id === RELEASE ? r : undefined))(buildRelease(schemas, knowledge)) };
const genesis = playGenesis('m1.19b-session-copy');
const STEWARD: Sender = { party: 'steward', campaign: 'session-copy' };
const TOKEN = 'session-copy-00000001';
const session = { sender: STEWARD, generation: 1, token: TOKEN, operation: 'session', payload: canonicalJson({ players: ['lienhart'] }) };

/** The engine opened on the active generation, its desk serving a session's opening, anchored, its copy port the given one. */
async function engineOn(o: OpenedGeneration, copy: EngineOpening<Item>['copy'], sendNotice?: EngineOpening<Item>['sendNotice']): Promise<{ life: Life<Item>; desk: RequestDesk }> {
  const clock = new FakeClock(Date.parse('2026-12-08T12:00:00Z'));
  let sessions = 0;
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
    writer: { write: async ({ written: _written, ...order }) => {
      const w = await life!.request(order);
      if (holdsSessionOpening(w)) sessions++;
      return w;
    } },
    generation: () => 1,
    operations: messageOperations({ schemas, book, written: () => '2026-12-08T12:00:00Z' }),
  });
  const options: EngineOpening<Item> = {
    store: o.store, schemas, secrets: playSecrets(genesis), clock, wakeUps: { arm: (at) => clock.arm(at), disarm: () => clock.disarm(), onWake: () => {} },
    bundle, owed: { changesViews: () => false }, campaign: 'session-copy', written: () => '2026-12-08T12:00:00Z',
    admitGenesis: (record) => void admitGenesis(record),
    correction: () => { throw new RangeError('no release correction is owed here'); },
    source: () => 1,
    damaged: { generation: 1, report: (n) => `session-copy-log-1@${n}`, send: (n) => { throw new Error(`a whole store reported damaged: ${JSON.stringify(n)}`); } },
    requests: desk,
    anchor: (commit) => o.anchorSession(commit),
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
