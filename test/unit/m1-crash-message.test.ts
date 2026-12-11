// M1.25o: the existing M1.12 message and ledger-only refusal fixtures,
// exercised through the shared harness, actual opening, writer and desk.
// The table is the existing independent scripted outbox. The small R slice
// constructs the canonical commits and wire answers from its own transitions
// on the same schedule; it does not call engine writers or receipt renderers.
import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { BookEntry, Reader } from '../../src/core/audience.ts';
import { openEngine, type Life } from '../../src/core/engine-opening.ts';
import { admitGenesis, playSecrets } from '../../src/core/genesis.ts';
import { messageOperations, type MessageBook } from '../../src/core/messages.ts';
import { buildRelease, type Bundle } from '../../src/core/opening.ts';
import type { Item } from '../../src/core/order.ts';
import { WriteFailed, type Store, type StoredCommit } from '../../src/core/ports/store.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { EngineFault } from '../../src/core/writer.ts';
import { boundaries, continuation, faultsAt, reached } from '../oracles/m1-crash-matrix.ts';
import { canonical } from '../oracles/written-ack-vectors.ts';
import type { Fault, Ports, Schedule } from '../support/harness.ts';
import { outbox } from '../support/harness-parties.ts';
import { play, type Outcome } from '../support/harness-runs.ts';
import { playGenesis } from '../support/play-genesis.ts';

const GENESIS = playGenesis('M1.25o message');
const SCHEMAS = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const RELEASE = 'ab'.repeat(32);
const SENDER = { party: 'relay', campaign: 'p05', player: 'lienhart' } as const satisfies Sender;
const TOKEN = 'matrix-message-0001';
const FICTION = { day: '1495-09-16', minute: 600 };
const TEXT = 'I pay "Kirchner".';
const characterOf = (p: string) => p === SENDER.player ? 'hans' : undefined;
const reader: Reader = { role: 'player', player: SENDER.player, character: 'hans' };
const release = buildRelease(SCHEMAS, { characterOf, readerOf: () => reader, readOptions: () => ({}) });
const bundle: Bundle = { current: RELEASE, release: id => id === RELEASE ? release : undefined };

const fixture = (refused: boolean) => ({
  token: TOKEN, operation: 'message', payload: { character: refused ? 'greta' : 'hans', text: TEXT },
});

function schedule(refused: boolean, faults: readonly Fault[]): Schedule {
  return {
    start: Date.parse('2026-12-11T00:00:00Z'), until: 1000,
    seed: '1', latency: Array.from({ length: 20 }, () => 1), ties: ['store', 'time', 'input'],
    inputs: [
      { at: 100, kind: 'party', party: 'table', act: { do: 'submit', ...fixture(refused) } },
      ...[200, 300, 400, 500].map(at => ({ at, kind: 'party' as const, party: 'table', act: { do: 'connect' } })),
    ], faults,
  };
}

async function commits(store: Store): Promise<StoredCommit[]> {
  const head = await store.head();
  return head.commit === 0 ? [] : store.commits(1, head.commit);
}

/** Actual mechanisms. Known write failure requires a new opening, not a
 * silent retry on the failed writer (A72). The schedule's platform opens
 * again on the next incoming call; a failed administrative write is retried
 * before listening. A killed port never reports a failed write. */
async function actual(ports: Ports): Promise<void> {
  const written = () => new Date(ports.clock.now()).toISOString();
  let life: Life<Item> | undefined;
  let desk: RequestDesk;
  async function open(): Promise<void> {
    for (;;) {
      const held = (await commits(ports.store)).flatMap(c => c.entries.map(e => JSON.parse(e.text) as BookEntry));
      const book: MessageBook = {
        playerOf: c => c === 'hans' ? SENDER.player : undefined,
        hasCharacter: p => characterOf(p) !== undefined,
        pendingStop: () => undefined, now: () => ({ fiction: FICTION, scene: null }),
        sessions: () => 0, entry: seq => held.find(e => e.seq === seq),
        asAt: () => ({ reader, options: {} }),
      };
      desk = new RequestDesk({
        writer: { write: async ({ written: _written, ...order }) => {
          const w = await life!.request(order);
          held.push(...w.entries.map(e => JSON.parse(e.text) as BookEntry));
          return w;
        } },
        generation: () => 1, operations: messageOperations({ schemas: SCHEMAS, book, written }),
      });
      try {
        life = await openEngine<Item>({
          store: ports.store, schemas: SCHEMAS, secrets: playSecrets(GENESIS),
          clock: ports.clock, wakeUps: ports.clock, bundle, registry: { characterOf },
          campaign: SENDER.campaign, written, admitGenesis: record => { admitGenesis(record); },
          owed: { changesViews: () => false }, correction: () => { throw Error('no correction owed'); },
          source: () => { throw Error('no occasion owed'); }, requests: desk,
          damaged: { generation: 1, report: n => 'matrix@' + n, send: n => { throw Error(JSON.stringify(n)); } },
        });
        return;
      } catch (error) {
        if (!(error instanceof EngineFault && error.cause instanceof WriteFailed)) throw error;
      }
    }
  }
  await open();
  ports.transport.serve({
    connected() {},
    async arrive(a): Promise<Answer> {
      if (life!.loop.stopped) await open();
      if (a.kind === 'request') return desk.request(a);
      if (a.kind === 'status') return desk.status(a);
      throw Error('outside M1 message fixture');
    },
  });
}

/** R's bytes, independent of the production writer, ledger and renderers.
 * This is a fixed-adjudication extension of the M1.23o message model:
 * it adds the canonical envelopes and actual admission/receipt positions. */
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
type Fields = Record<string, unknown>;
const refusal = { code: 'unregistered', path: '/character', stands_if: 'a player character registered with the sender named, as a new item' };
const reply = (refused: boolean): Answer => ({
  kind: 'reply',
  body: canonical({ token: TOKEN, generation: 1, ...(refused
    ? { answer: 'refused', refused: [refusal] } : { answer: 'wrote', batches: [1] }) }),
});
function plan(commit: number, priorSeq: number, entries: StoredCommit['entries'], drafts: readonly Fields[]): StoredCommit {
  const records = drafts.map((draft, n) => ({ text: canonical({ ...draft, position: { commit, at: priorSeq + entries.length, n } }) }));
  return { commit, entries, records, row: { text: canonical({
    commit, entries: entries.map(e => [e.seq, hash(e.text)]), records: records.map(r => hash(r.text)),
  }) } };
}

async function reference(ports: Ports, refused: boolean): Promise<void> {
  let failed = false;
  let settled = false;
  async function open(): Promise<void> {
    const prior = await commits(ports.store);
    const records = prior.flatMap(c => c.records.map(r => JSON.parse(r.text) as Fields));
    const life = records.filter(r => r.kind === 'opening').length + 1;
    const seq = prior.reduce((n, c) => n + c.entries.length, 0);
    settled = records.some(r => r.kind === 'receipt' && r.token === TOKEN);
    for (;;) {
      try {
        await ports.store.commit(plan(prior.length + 1, seq, [], [{ kind: 'opening', generation: 1, life, release: RELEASE }]));
        failed = false;
        return;
      } catch (error) {
        if (!(error instanceof WriteFailed)) throw error;
      }
    }
  }
  await open();
  ports.transport.serve({
    connected() {},
    async arrive(a): Promise<Answer> {
      if (failed) await open();
      if (a.kind === 'catch-up') throw Error('outside M1 message reference');
      deepStrictEqual(a.sender, SENDER);
      equal(a.token, TOKEN);
      equal(a.generation, 1);
      if (a.kind === 'status') return settled ? reply(refused) : { kind: 'token', state: 'unknown' };
      const { operation, payload } = fixture(refused);
      equal(a.operation, operation);
      equal(a.payload, canonical(payload));
      if (settled) return reply(refused);
      const head = await ports.store.head();
      equal(head.seq, 0, 'no previous play');
      const entries = refused ? [] : [{ seq: 1, text: canonical({
        seq: 1, batch: 1, prev: hash(GENESIS), kind: 'said', writer: 'relay',
        class: { close: SENDER.player }, audience: { present: [{ who: 'hans' }] },
        fiction: FICTION, scene: null, written: new Date(ports.clock.now()).toISOString(),
        payload: { player: SENDER.player, character: 'hans', text: TEXT }, request: TOKEN,
      }) }];
      const admission = { kind: 'admission', token: TOKEN, sender: SENDER, generation: 1,
        operation, digest: hash(canonical({ operation, payload })), request: payload };
      const receipt = { kind: 'receipt', token: TOKEN, generation: 1, as_of: entries.length,
        ...(refused ? { answer: 'refused', reply: { refused: [refusal] } } : { answer: 'wrote', batches: [1] }) };
      try {
        await ports.store.commit(plan(head.commit + 1, head.seq, entries, [admission, receipt]));
        settled = true;
        return reply(refused);
      } catch (error) {
        if (!(error instanceof WriteFailed)) throw error;
        failed = true;
        return { kind: 'status', status: 'engine-fault' };
      }
    },
  });
}

async function run(refused: boolean, faults: readonly Fault[]): Promise<Outcome> {
  const config = {
    schedule: schedule(refused, faults), parties: { table: outbox('table', SENDER) },
    store: () => new MemoryStore(GENESIS),
  };
  const expected = await play({ ...config, engine: ports => reference(ports, refused) });
  const got = await play({ ...config, engine: actual });
  // R: bytes, delivery order, actual losses, positions, and devices, including
  // written/prev and every administrative commit. Both executions use the hook.
  reached(expected.events, expected.recorded, faults);
  reached(got.events, got.recorded, faults);
  deepStrictEqual(got, expected);
  // G: the logical item is still the same exactly-once admission/receipt;
  // no transport status was mistaken for a final answer by the table.
  ok(got.alive);
  const records = got.store.flatMap(c => c.records.map(r => JSON.parse(r.text) as Fields));
  equal(records.filter(r => r.kind === 'admission' && r.token === TOKEN).length, 1);
  equal(records.filter(r => r.kind === 'receipt' && r.token === TOKEN).length, 1);
  equal(got.store.flatMap(c => c.entries).length, refused ? 0 : 1);
  const answer = reply(refused);
  ok(answer.kind === 'reply');
  deepStrictEqual(got.devices.table, [{ ...fixture(refused), state: refused ? 'refused' : 'taken', reply: answer.body }]);
  return got;
}

for (const refused of [false, true]) {
  const kind = refused ? 'B20 refusal' : 'B1 message';
  test('M1.25o: ' + kind + ' clean, single and second recovery faults', async t => {
    const clean = await run(refused, []);
    let singles = 0, doubles = 0;
    const coverage = new Map<string, number>();
    const count = (f: Fault) => {
      const key = canonical({ class: f.boundary.class, moment: f.boundary.moment,
        message: f.boundary.message ?? null, party: f.boundary.party ?? null, verdict: f.verdict });
      coverage.set(key, (coverage.get(key) ?? 0) + 1);
    };
    for (const first of boundaries(clean.events).flatMap(e => faultsAt(e.boundary, false))) {
      const once = await run(refused, [first]);
      singles++;
      count(first);
      for (const second of continuation(once.events, first, false)) {
        await run(refused, [first, second]);
        doubles++;
        count(second);
      }
    }
    ok(singles > 0 && doubles > 0);
    for (const [boundary, passed] of coverage) t.diagnostic(kind + ' | ' + boundary + ' | ' + passed + ' passed');
    t.diagnostic(kind + ': ' + singles + ' single, ' + doubles + ' second faults');
  });
}
