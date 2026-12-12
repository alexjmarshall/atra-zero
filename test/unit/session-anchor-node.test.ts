// M1.19: a session's anchor, joined to the writer, on the node adapter (Part 8, section 10, A73). The engine opens a
// node generation (`openActive`), its anchor port bound to the generation's `anchorSession`, which records in the
// restore journal the commit holding the session's receipt and the digest of the store's prefix through it. A session
// opened through the engine is anchored before its reply; an anchor missed because the engine stopped first is written
// by the next opening before anything is published, and the session's resend is then answered from its receipt.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
import { anchorDigest, createCampaign, exportStorePrefix, openActive, type OpenedGeneration } from '../../src/adapters/node/generations.ts';
import { WriterKilled } from '../../src/core/writer.ts';
import { playGenesis } from '../support/play-genesis.ts';
import { turns } from '../support/session-anchor-driver.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const RELEASE = 'ab'.repeat(32);
const knowledge = { characterOf: () => undefined, readerOf: () => ({ role: 'steward' }) as const, readOptions: () => ({}) };
const bundle: Bundle = { current: RELEASE, release: ((r) => (id: string) => (id === RELEASE ? r : undefined))(buildRelease(schemas, knowledge)) };
const genesis = playGenesis('m1.19-session-anchor');
const STEWARD: Sender = { party: 'steward', campaign: 'session-anchor' };
const TOKEN = 'session-node-00000001';
const session = { sender: STEWARD, generation: 1, token: TOKEN, operation: 'session', payload: canonicalJson({ players: ['lienhart'] }) };

/** The engine opened on the active generation, its desk serving a session's opening, its anchor port the given one. */
async function engineOn(o: OpenedGeneration, anchor: (commit: number) => Promise<unknown>): Promise<{ life: Life<Item>; desk: RequestDesk }> {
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
    writer: { request: async (decide, occasion) => {
      const w = await life!.request(decide, occasion);
      if (holdsSessionOpening(w)) sessions++;
      return w;
    } },
    generation: () => 1,
    operations: messageOperations({ schemas, book, written: () => '2026-12-08T12:00:00Z' }),
  });
  const options: EngineOpening<Item> = {
    store: o.store, schemas, secrets: playSecrets(genesis), clock, wakeUps: { arm: (at) => clock.arm(at), disarm: () => clock.disarm(), onWake: () => {} },
    bundle, owed: { changesViews: () => false }, campaign: 'session-anchor', written: () => '2026-12-08T12:00:00Z',
    admitGenesis: (record) => void admitGenesis(record),
    correction: () => { throw new RangeError('no release correction is owed here'); },
    source: () => 1,
    damaged: { generation: 1, report: (n) => `session-anchor-log-1@${n}`, send: (n) => { throw new Error(`a whole store reported damaged: ${JSON.stringify(n)}`); } },
    requests: desk,
    reconcile: () => o.reconcile(),
    anchor,
  };
  life = await openEngine(options);
  return { life, desk };
}

async function withCampaign(fn: (root: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'atra-session-anchor-'));
  try {
    createCampaign(root, genesis);
    await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const close = (o: OpenedGeneration): void => o.close();

test('M1.19, node: a session opened through the engine is anchored in the journal, at the commit holding its receipt, before its reply', async () => {
  await withCampaign(async (root) => {
    const o = await openActive(root, genesis);
    try {
      const before: (number | undefined)[] = [];
      const { life, desk } = await engineOn(o, async (commit) => {
        before.push(o.journal.latestAnchor(1)?.commit);
        return o.anchorSession(commit);
      });
      const answer: Answer = await desk.request(session);
      ok(answer.kind === 'reply' && (JSON.parse(answer.body) as { answer: string }).answer === 'wrote', JSON.stringify(answer));
      const head = await o.store.head();
      const anchor = o.journal.latestAnchor(1);
      strictEqual(anchor?.commit, head.commit, 'the anchor is the session\'s commit');
      const [stored] = await o.store.commits(head.commit, head.commit);
      ok(stored!.records.some((r) => (JSON.parse(r.text) as { kind: string; token?: string }).kind === 'receipt' && (JSON.parse(r.text) as { token?: string }).token === TOKEN), 'which holds the session\'s receipt');
      strictEqual(anchor?.digest, anchorDigest(1, head.commit, await exportStorePrefix(o.store, head.commit)), 'its digest is the prefix through it');
      ok(before[0] === undefined || before[0] < head.commit, 'it was not anchored before the engine asked');
      life.loop.halt(new Error('the process ends'));
    } finally {
      close(o);
    }
  });
});

// Either side of the journal's durability (M1 round 1, S4): the anchor never written, or written and its confirmation
// lost. The engine can't tell which, so either way the life is killed and says nothing, and the next opening reconciles.
for (const written of [false, true]) test(`M1.19, node: an anchor ${written ? 'written, its confirmation lost,' : 'never written'} kills the life in silence; the next opening has it durable before anything is published, and the resend is then answered from the receipt`, async () => {
  await withCampaign(async (root) => {
    let sessionCommit: number;
    {
      const o = await openActive(root, genesis);
      try {
        const failure = new Error('the process loses the journal');
        const { life, desk } = await engineOn(o, async (commit) => { if (written) await o.anchorSession(commit); throw failure; });
        const said: unknown[] = [];
        const listen = (a: Promise<Answer>): void => void a.then((x) => said.push(x), (e: unknown) => said.push(e));
        listen(desk.request(session));
        await turns();
        ok(life.loop.stopped && life.loop.stopReason instanceof WriterKilled && life.loop.stopReason.cause === failure);
        listen(desk.request(session));
        listen(desk.status({ sender: STEWARD, generation: 1, token: TOKEN }));
        await turns();
        deepStrictEqual(said, [], 'no reply, no status, to the session, its resend or a status question');
        sessionCommit = (await o.store.head()).commit;
        strictEqual(o.journal.latestAnchor(1)?.commit ?? 0, written ? sessionCommit : 0, 'the journal, as the cut left it');
      } finally {
        close(o);
      }
    }
    const o = await openActive(root, genesis);
    try {
      strictEqual(o.journal.latestAnchor(1)?.commit ?? 0, written ? sessionCommit : 0, 'the generation opened alone writes nothing: the store is not yet checked whole');
      const asked: number[] = [];
      const { life, desk } = await engineOn(o, async (commit) => { asked.push(commit); return o.anchorSession(commit); });
      strictEqual(o.anchor?.commit, sessionCommit, 'the next opening writes the anchor it owes');
      strictEqual(o.journal.latestAnchor(1)?.commit, sessionCommit);
      const opened = (await o.store.head()).commit;
      strictEqual(opened, sessionCommit + 1, "the next life's opening is the one commit after the session's");
      const answer = await desk.request(session);
      ok(answer.kind === 'reply' && (JSON.parse(answer.body) as { answer: string }).answer === 'wrote', `the resend is answered from its receipt: ${JSON.stringify(answer)}`);
      deepStrictEqual(asked, [], 'the resend writes nothing and anchors nothing');
      strictEqual((await o.store.head()).commit, opened, 'nothing more is written');
      life.loop.halt(new Error('the process ends'));
    } finally {
      close(o);
    }
  });
});
