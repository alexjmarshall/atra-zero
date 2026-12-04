import { deepStrictEqual, notStrictEqual, ok, rejects, strictEqual } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Outbox, type JsonObject, type LinkAnswer, type OutboxChange, type OutboxItem, type OutboxLink, type OutboxStorage } from '../../src/core/outbox.ts';
import type { Sender } from '../../src/core/ports/transport.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { SeededRandomness } from '../../src/core/testing/fake-randomness.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const table: Sender = { party: 'relay', campaign: 'p05', player: 'lienhart' };
const pay = { text: 'I pay Kirchner.' };
const leave = { text: 'I leave the shop.' };

/** The device. `failAt` kills the client at that write, before it is saved or after. */
class Device implements OutboxStorage {
  last = 0;
  kept = new Map<number, OutboxItem>();
  writes = 0;
  failAt: { write: number; saved: boolean } | null = null;

  async load() {
    return { last: this.last, items: [...this.kept.values()] };
  }

  async write(change: OutboxChange): Promise<void> {
    this.writes++;
    const fails = this.failAt?.write === this.writes;
    if (!fails || this.failAt!.saved) {
      this.last = change.last;
      for (const seq of change.remove) this.kept.delete(seq);
      for (const item of change.put) this.kept.set(item.seq, item);
    }
    if (fails) throw new Error('killed');
    const items = [...this.kept.values()].sort((a, b) => a.seq - b.seq);
    for (const item of items) {
      const verdict = schemas.validate('urn:atra:zero:crash:outbox-item', item);
      ok(verdict.valid, JSON.stringify(verdict));
    }
    const waiting = items.filter((i) => i.state === 'queued' || i.state === 'pending').map((i) => i.state);
    deepStrictEqual(waiting, waiting.map((_, n) => (n === 0 ? 'pending' : 'queued')), 'the first waiting item is pending, the rest queued');
  }
}

/** A made-up engine: one receipt for each token, kept. Its answer number `lose` is lost, after it has acted. */
class Engine implements OutboxLink {
  receipts = new Map<string, JsonObject>();
  written: unknown[] = [];
  log: string[] = [];
  open = new Set<string>();
  lose = 0;
  answers = 0;
  status: LinkAnswer | null = null;
  refuse = false;
  generation = 1;

  #reply(answer: LinkAnswer): LinkAnswer {
    this.answers++;
    if (this.answers === this.lose) throw new Error('lost');
    return answer;
  }

  async ask(item: OutboxItem): Promise<LinkAnswer> {
    this.log.push(`ask ${item.seq}`);
    if (this.status !== null) return this.status;
    if (this.open.has(item.token)) return this.#reply({ kind: 'token', state: 'open' });
    const receipt = this.receipts.get(item.token);
    return this.#reply(receipt === undefined ? { kind: 'token', state: 'unknown' } : { kind: 'receipt', receipt });
  }

  async send(item: OutboxItem): Promise<LinkAnswer> {
    this.log.push(`send ${item.seq}`);
    if (item.generation !== this.generation) return this.#reply({ kind: 'status', status: 'generation-changed' });
    strictEqual(this.receipts.has(item.token), false, 'sent again though it was answered');
    this.written.push(item.payload);
    const n = this.written.length;
    const common = { position: { commit: n, at: n, n: 1 }, kind: 'receipt', token: item.token, generation: item.generation, as_of: n };
    const refusals = { refused: [{ code: 'bad-option', path: '/tap', stands_if: 'It is among his answers.' }] };
    this.receipts.set(item.token, this.refuse ? { ...common, answer: 'refused', reply: refusals } : { ...common, answer: 'wrote', batches: [n] });
    return this.#reply({ kind: 'receipt', receipt: this.receipts.get(item.token)! });
  }
}

const states = (outbox: Outbox): string[] => outbox.items.map((i) => i.state);
let seed = 1n;
const open = (storage: OutboxStorage, link: OutboxLink, generation = 1, sender = table): Promise<Outbox> =>
  Outbox.open({ sender, generation, storage, link, randomness: new SeededRandomness(seed++) });

test('items are saved, then sent one at a time in order, each asked about first', async () => {
  const device = new Device();
  const engine = new Engine();
  const outbox = await open(device, engine);
  const composed = { text: 'I pay Kirchner.' };
  const submitted = outbox.submit(composed);
  composed.text = 'changed later';
  const first = await submitted;
  const second = await outbox.submit(leave);
  deepStrictEqual([first.state, second.state], ['pending', 'queued']);
  strictEqual(device.kept.size, 2);
  notStrictEqual(first.token, second.token);
  strictEqual(/^[0-9a-f]{32}$/.test(first.token), true);
  strictEqual(await outbox.send(), 'idle');
  deepStrictEqual(engine.log, ['ask 1', 'send 1', 'ask 2', 'send 2']);
  deepStrictEqual(engine.written, [pay, leave]);
  deepStrictEqual(states(outbox), ['taken', 'taken']);
});

test('a client killed at any write, and any one answer lost: each item is written once, in order', async () => {
  for (const saved of [false, true]) {
    for (let write = 1; write <= 5; write++) {
      for (let lose = 0; lose <= 4; lose++) {
        const device = new Device();
        const engine = new Engine();
        device.failAt = { write, saved };
        const shown: unknown[] = [];
        try {
          const outbox = await open(device, engine);
          for (const words of [pay, leave]) {
            await outbox.submit(words);
            shown.push(words);
          }
          engine.lose = lose;
          await outbox.send();
        } catch (error) {
          strictEqual((error as Error).message, 'killed');
        }
        engine.lose = 0;
        device.failAt = null;
        const again = await open(device, engine);
        strictEqual(await again.connected(1), 'idle');
        strictEqual(new Set(states(again)).size <= 1, true);
        const name = JSON.stringify({ saved, write, lose });
        ok(engine.written.length >= shown.length, name);
        deepStrictEqual(engine.written, [pay, leave].slice(0, engine.written.length), name);
      }
    }
  }
});

test('an open item, a lost answer and a status settle nothing, and hold what is behind them', async () => {
  const engine = new Engine();
  const outbox = await open(new Device(), engine);
  const { token } = await outbox.submit(pay);
  await outbox.submit(leave);
  engine.open.add(token);
  strictEqual(await outbox.send(), 'open');
  engine.open.clear();
  engine.lose = engine.answers + 1;
  strictEqual(await outbox.send(), 'lost');
  for (const status of ['engine-fault', 'token-foreign', 'token-mismatch', 'generation-changed'] as const) {
    engine.status = { kind: 'status', status };
    strictEqual(await outbox.send(), status);
  }
  deepStrictEqual(states(outbox), ['pending', 'queued']);
  deepStrictEqual(engine.written, []);
  engine.status = null;
  strictEqual(await outbox.send(), 'idle');
  deepStrictEqual(engine.written, [pay, leave]);
});

test('a receipt for another item settles nothing', async () => {
  const engine = new Engine();
  const outbox = await open(new Device(), engine);
  const { token } = await outbox.submit(pay);
  engine.status = { kind: 'receipt', receipt: { kind: 'receipt', token: 'another-token-0001', generation: 1, answer: 'wrote' } };
  await rejects(outbox.send(), /not its receipt/);
  engine.status = { kind: 'receipt', receipt: { kind: 'receipt', token, generation: 1, answer: 'waiting' } };
  await rejects(outbox.send(), /waiting/);
  deepStrictEqual(states(outbox), ['pending']);
});

test('a refused item keeps its words until he dismisses it or composes it again', async () => {
  const device = new Device();
  const engine = new Engine();
  engine.refuse = true;
  const outbox = await open(device, engine);
  const first = await outbox.submit(pay);
  await rejects(outbox.dismiss(1), /isn't final/);
  await outbox.send();
  deepStrictEqual(outbox.items.map((i) => [i.state, i.payload]), [['refused', pay]]);
  engine.refuse = false;
  const again = await outbox.submit(pay, 1);
  deepStrictEqual([again.seq, again.state], [2, 'pending']);
  notStrictEqual(again.token, first.token);
  await outbox.send();
  await rejects(outbox.submit(pay, 2), /neither refused nor returned/);
  await outbox.dismiss(2);
  deepStrictEqual(outbox.items, []);
  const reopened = await open(device, engine);
  strictEqual((await reopened.submit(leave)).seq, 3, 'no number is used twice');
});

test('after a restore: what the store holds stands, and the rest is returned and never sent', async () => {
  const device = new Device();
  const engine = new Engine();
  const outbox = await open(device, engine);
  const held = await outbox.submit(pay);
  const lost = await outbox.submit(leave);
  await outbox.send();
  await outbox.submit({ text: 'third' });
  await outbox.submit({ text: 'fourth' });
  // The copy holds the first item only.
  engine.receipts.delete(lost.token);
  engine.generation = 2;
  engine.log = [];
  strictEqual(await outbox.send(), 'generation-changed');
  strictEqual(await outbox.connected(2), 'idle');
  deepStrictEqual(states(outbox), ['taken', 'returned', 'returned', 'returned']);
  deepStrictEqual(engine.log, ['ask 3', 'send 3', 'ask 1', 'ask 2', 'ask 3', 'ask 4']);
  strictEqual(outbox.items[0]!.token, held.token);
  deepStrictEqual(outbox.items[1]!.payload, leave);
  engine.log = [];
  const fresh = await outbox.submit(leave, 2);
  strictEqual(fresh.generation, 2);
  strictEqual(await outbox.send(), 'idle');
  deepStrictEqual(engine.log, ['ask 5', 'send 5'], 'the held item is not asked about again');
});

test('a restored request still open is waited for, and takes the answer the restored store gives', async () => {
  const engine = new Engine();
  const outbox = await open(new Device(), engine);
  const { token } = await outbox.submit(pay);
  await outbox.send();
  engine.open.add(token);
  engine.generation = 2;
  strictEqual(await outbox.connected(2), 'open');
  engine.open.clear();
  engine.receipts.set(token, { ...engine.receipts.get(token)!, batches: [9] });
  strictEqual(await outbox.send(), 'idle');
  deepStrictEqual(outbox.items[0]!.receipt!.batches, [9]);
});

test('reconnecting while a sending hangs on the old connection sends again', async () => {
  const engine = new Engine();
  let drop = (): void => undefined;
  let hang = true;
  const link: OutboxLink = {
    ask: (item) => (hang ? new Promise((_, reject) => (drop = () => reject(new Error('lost')))) : engine.ask(item)),
    send: (item) => engine.send(item),
  };
  const outbox = await open(new Device(), link);
  await outbox.submit(pay);
  const old = outbox.send();
  await new Promise((resolve) => setImmediate(resolve));
  hang = false;
  const fresh = outbox.connected(1);
  drop();
  strictEqual(await old, 'lost');
  strictEqual(await fresh, 'idle');
  deepStrictEqual(engine.written, [pay]);
});

test('a failed write leaves the outbox to be opened again; only tables and the steward keep one', async () => {
  const device = new Device();
  device.failAt = { write: 1, saved: true };
  const outbox = await open(device, new Engine());
  await rejects(outbox.submit(pay), /killed/);
  await rejects(outbox.submit(pay), /open the outbox again/);
  strictEqual((await open(device, new Engine())).items.length, 1);
  await rejects(open(device, new Engine(), 1, { party: 'steward', campaign: 'p05' }), /another sender/);
  await rejects(open(new Device(), new Engine(), 1, { party: 'narrator', campaign: 'p05' }), /keeps no outbox/);
});
