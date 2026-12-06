import { deepStrictEqual, notStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  Outbox,
  checkOperation,
  type JsonObject,
  type LinkAnswer,
  type OutboxChange,
  type OutboxItem,
  type OutboxLink,
  type OutboxOperation,
  type OutboxStorage,
  type StewardOperation,
} from '../../src/core/outbox.ts';
import type { Sender } from '../../src/core/ports/transport.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { SeededRandomness } from '../../src/core/testing/fake-randomness.ts';

const bundle = JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle;
const schemas = new SchemaSet(bundle);
const outboxSchema = bundle.schemas['urn:atra:zero:crash:outbox-item'] as { readonly properties?: Readonly<Record<string, unknown>> } | undefined;
// M1.29o adds `operation` to the pinned schema; validate under either version.
const schemaHasOperation = Boolean(outboxSchema?.properties && 'operation' in outboxSchema.properties);

const table: Sender = { party: 'relay', campaign: 'p05', player: 'lienhart' };
const steward: Sender = { party: 'steward', campaign: 'p05' };
const pay = { text: 'I pay Kirchner.' };
const leave = { text: 'I leave the shop.' };

/** The device. `failAt` kills the client at that write, before it is saved or after. */
class Device implements OutboxStorage {
  last = 0;
  kept = new Map<number, OutboxItem>();
  writes = 0;
  failAt: { write: number; saved: boolean } | null = null;

  async load() {
    return { last: this.last, items: [...this.kept.values()].map((item) => structuredClone(item)) };
  }

  async write(change: OutboxChange): Promise<void> {
    this.writes++;
    const fails = this.failAt?.write === this.writes;
    if (!fails || this.failAt!.saved) {
      this.last = change.last;
      for (const seq of change.remove) this.kept.delete(seq);
      for (const item of change.put) this.kept.set(item.seq, structuredClone(item));
    }
    if (fails) throw new Error('killed');
    const items = [...this.kept.values()].sort((a, b) => a.seq - b.seq);
    for (const item of items) {
      checkOperation(item.sender, item.operation);
      const candidate = schemaHasOperation ? item : (({ operation: _op, ...rest }) => rest)(item);
      const verdict = schemas.validate('urn:atra:zero:crash:outbox-item', candidate);
      ok(verdict.valid, JSON.stringify(verdict));
    }
    const waiting = items.filter((i) => i.state === 'queued' || i.state === 'pending').map((i) => i.state);
    deepStrictEqual(waiting, waiting.map((_, n) => (n === 0 ? 'pending' : 'queued')), 'the first waiting item is pending, the rest queued');
  }
}

interface SentRecord {
  readonly operation: OutboxOperation;
  readonly payload: JsonObject;
  readonly generation: number;
  readonly token: string;
}

/**
 * The acknowledgement a sender is sent for a receipt (Part 8, section 5; sections 41 and 42),
 * written out here by hand: token, admission generation, answer and, by answer, the
 * permitted batches (all of them, in this made-up engine), the refusals or the result.
 */
function acknowledgementOf(receipt: JsonObject): JsonObject {
  const head = { token: receipt.token!, generation: receipt.generation!, answer: receipt.answer! };
  const reply = receipt.reply as JsonObject | undefined;
  if (receipt.answer === 'refused') return { ...head, refused: reply!.refused! };
  if (receipt.answer === 'operational') return { ...head, done: reply!.done! };
  return { ...head, batches: receipt.batches! };
}

/** A made-up engine: one receipt for each token, kept, and answered with its acknowledgement. Its answer number `lose` is lost, after it has acted. */
class Engine implements OutboxLink {
  receipts = new Map<string, JsonObject>();
  written: SentRecord[] = [];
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
    return this.#reply(receipt === undefined ? { kind: 'token', state: 'unknown' } : { kind: 'acknowledgement', acknowledgement: acknowledgementOf(receipt) });
  }

  async send(item: OutboxItem): Promise<LinkAnswer> {
    this.log.push(`send ${item.seq}`);
    if (item.generation !== this.generation) return this.#reply({ kind: 'status', status: 'generation-changed' });
    strictEqual(this.receipts.has(item.token), false, 'sent again though it was answered');
    this.written.push({ operation: item.operation, payload: item.payload, generation: item.generation, token: item.token });
    const n = this.written.length;
    const common = { position: { commit: n, at: n, n: 1 }, kind: 'receipt', token: item.token, generation: item.generation, as_of: n };
    const refusals = { refused: [{ code: 'bad-option', path: '/tap', stands_if: 'It is among his answers.' }] };
    const operational = item.operation === 'release' ? 'granted' : item.operation === 'acknowledgement' ? 'acknowledged' : null;
    this.receipts.set(
      item.token,
      this.refuse
        ? { ...common, answer: 'refused', reply: refusals }
        : operational !== null
          ? { ...common, answer: 'operational', records: [{ commit: n, at: n, n: 0 }], reply: { done: operational } }
          : { ...common, answer: 'wrote', batches: [n] },
    );
    return this.#reply({ kind: 'acknowledgement', acknowledgement: acknowledgementOf(this.receipts.get(item.token)!) });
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
  const submitted = outbox.submit('message', composed);
  composed.text = 'changed later';
  const first = await submitted;
  const second = await outbox.submit('aside', leave);
  deepStrictEqual([first.state, second.state], ['pending', 'queued']);
  deepStrictEqual([first.operation, second.operation], ['message', 'aside']);
  strictEqual(device.kept.size, 2);
  notStrictEqual(first.token, second.token);
  strictEqual(/^[0-9a-f]{32}$/.test(first.token), true);
  strictEqual(await outbox.send(), 'idle');
  deepStrictEqual(engine.log, ['ask 1', 'send 1', 'ask 2', 'send 2']);
  deepStrictEqual(engine.written.map((w) => [w.operation, w.payload]), [
    ['message', pay],
    ['aside', leave],
  ]);
  deepStrictEqual(states(outbox), ['taken', 'taken']);
});

test('a client killed at any write, and any one answer lost: each item is written once, in order, with its operation', async () => {
  const entries: readonly (readonly [OutboxOperation, JsonObject])[] = [
    ['message', pay],
    ['aside', leave],
  ];
  for (const saved of [false, true]) {
    for (let write = 1; write <= 5; write++) {
      for (let lose = 0; lose <= 4; lose++) {
        const device = new Device();
        const engine = new Engine();
        device.failAt = { write, saved };
        const shown: (readonly [OutboxOperation, JsonObject])[] = [];
        try {
          const outbox = await open(device, engine);
          for (const [operation, words] of entries) {
            await outbox.submit(operation, words);
            shown.push([operation, words]);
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
        deepStrictEqual(
          engine.written.map((w) => [w.operation, w.payload]),
          entries.slice(0, engine.written.length),
          name,
        );
      }
    }
  }
});

test('an open item, a lost answer and a status settle nothing, and hold what is behind them', async () => {
  const engine = new Engine();
  const outbox = await open(new Device(), engine);
  const { token } = await outbox.submit('message', pay);
  await outbox.submit('message', leave);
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
  strictEqual(engine.written.length, 0);
  engine.status = null;
  strictEqual(await outbox.send(), 'idle');
  deepStrictEqual(engine.written.map((w) => w.payload), [pay, leave]);
});

test('an acknowledgement for another item settles nothing', async () => {
  const engine = new Engine();
  const outbox = await open(new Device(), engine);
  const { token } = await outbox.submit('message', pay);
  engine.status = { kind: 'acknowledgement', acknowledgement: { token: 'another-token-0001', generation: 1, answer: 'wrote', batches: [] } };
  await rejects(outbox.send(), /not its acknowledgement/);
  engine.status = { kind: 'acknowledgement', acknowledgement: { token, generation: 2, answer: 'wrote', batches: [] } };
  await rejects(outbox.send(), /not its acknowledgement/);
  engine.status = { kind: 'acknowledgement', acknowledgement: { token, generation: 1, answer: 'waiting' } };
  await rejects(outbox.send(), /waiting/);
  deepStrictEqual(states(outbox), ['pending']);
});

test('the device keeps the acknowledgement, never the ledger receipt, closed and of its operation (Part 8, sections 5, 6, 41 and 42)', async () => {
  const receipt = { position: { commit: 3, at: 3, n: 1 }, kind: 'receipt', as_of: 3 };
  const settle = async (operation: OutboxOperation, sender: Sender, answer: (token: string) => JsonObject): Promise<string[]> => {
    const engine = new Engine();
    const outbox = await open(new Device(), engine, 1, sender);
    const { token } = await outbox.submit(operation, operation === 'release' ? { occasion: 'pass:1450-12' } : pay);
    engine.status = { kind: 'acknowledgement', acknowledgement: answer(token) };
    try { await outbox.send(); } catch { /* refused: the item keeps waiting */ }
    return states(outbox);
  };
  const wrote = (token: string): JsonObject => ({ token, generation: 1, answer: 'wrote', batches: [3] });
  const refused = (token: string): JsonObject => ({ token, generation: 1, answer: 'refused', refused: [{ code: 'bad-option', path: '/tap', stands_if: 'It is among his answers.' }] });
  const operational = (done: string) => (token: string): JsonObject => ({ token, generation: 1, answer: 'operational', done });
  // Lawful: each written operation on its acknowledgement, naming batches or none; each operational on its own result; any refused.
  for (const [operation, sender] of [['message', table], ['aside', table], ['correction', steward], ['session', steward], ['close', steward]] as const) {
    deepStrictEqual(await settle(operation, sender, wrote), ['taken'], operation);
    deepStrictEqual(await settle(operation, sender, (t) => ({ ...wrote(t), batches: [] })), ['taken'], `${operation} naming no batch`);
    deepStrictEqual(await settle(operation, sender, refused), ['refused'], `${operation} refused`);
  }
  deepStrictEqual(await settle('release', steward, operational('granted')), ['taken']);
  deepStrictEqual(await settle('acknowledgement', steward, operational('acknowledged')), ['taken']);
  deepStrictEqual(await settle('release', steward, refused), ['refused']);
  // Refused: the ledger receipt, or an acknowledgement carrying any of its fields.
  const leaks: JsonObject[] = [receipt, { position: receipt.position }, { as_of: 3 }, { kind: 'receipt' }, { records: [receipt.position] }, { reply: { done: 'granted' } }, { refers: [1] }];
  for (const leak of leaks) {
    deepStrictEqual(await settle('message', table, (t) => ({ ...wrote(t), ...leak })), ['pending'], `wrote with ${Object.keys(leak).join(',')}`);
    deepStrictEqual(await settle('release', steward, (t) => ({ ...operational('granted')(t), ...leak })), ['pending'], `operational with ${Object.keys(leak).join(',')}`);
    deepStrictEqual(await settle('message', table, (t) => ({ ...refused(t), ...leak })), ['pending'], `refused with ${Object.keys(leak).join(',')}`);
  }
  // Refused: an answer its operation can't have, or another operation's result.
  deepStrictEqual(await settle('message', table, operational('granted')), ['pending'], 'a message on an operational acknowledgement');
  deepStrictEqual(await settle('release', steward, wrote), ['pending'], 'a release on a written acknowledgement');
  deepStrictEqual(await settle('release', steward, operational('acknowledged')), ['pending'], 'a release on an acknowledged result');
  deepStrictEqual(await settle('acknowledgement', steward, operational('granted')), ['pending'], 'an acknowledgement on a granted result');
  // Refused: a malformed acknowledgement.
  deepStrictEqual(await settle('message', table, (t) => ({ ...wrote(t), batches: [3, 3] })), ['pending'], 'a repeated batch');
  deepStrictEqual(await settle('message', table, (t) => ({ ...wrote(t), batches: [0] })), ['pending'], 'batch 0');
  deepStrictEqual(await settle('message', table, (t) => ({ token: t, generation: 1, answer: 'wrote' })), ['pending'], 'no batches');
  deepStrictEqual(await settle('message', table, (t) => ({ ...refused(t), refused: [] })), ['pending'], 'no refusal');
});

test('a refused item keeps its words and operation until dismissed or composed again, allowing deliberate change', async () => {
  const device = new Device();
  const engine = new Engine();
  engine.refuse = true;
  const outbox = await open(device, engine);
  const first = await outbox.submit('message', pay);
  await rejects(outbox.dismiss(1), /isn't final/);
  throws(() => outbox.draft(1), /neither refused nor returned/);
  await outbox.send();
  deepStrictEqual(outbox.items.map((i) => [i.state, i.operation, i.payload]), [['refused', 'message', pay]]);
  const draft = outbox.draft(1);
  deepStrictEqual(draft, { operation: 'message', payload: pay });
  (draft.payload as { text: string }).text = 'edited in composer';
  deepStrictEqual(outbox.items[0]!.payload, pay, 'editing a draft does not mutate the stored item');
  engine.refuse = false;
  const again = await outbox.submit('aside', draft.payload, 1);
  deepStrictEqual([again.seq, again.state, again.operation], [2, 'pending', 'aside']);
  notStrictEqual(again.token, first.token);
  await outbox.send();
  deepStrictEqual(engine.written.at(-1), { operation: 'aside', payload: { text: 'edited in composer' }, generation: 1, token: again.token });
  await rejects(outbox.submit('message', pay, 2), /neither refused nor returned/);
  await outbox.dismiss(2);
  deepStrictEqual(outbox.items, []);
  const reopened = await open(device, engine);
  strictEqual((await reopened.submit('message', leave)).seq, 3, 'no number is used twice');
});

test('after a restore: what the store holds stands, and the rest is returned with its operation preserved', async () => {
  const device = new Device();
  const engine = new Engine();
  const outbox = await open(device, engine);
  const held = await outbox.submit('message', pay);
  const lost = await outbox.submit('aside', leave);
  await outbox.send();
  await outbox.submit('message', { text: 'third' });
  await outbox.submit('aside', { text: 'fourth' });
  // The copy holds the first item only.
  engine.receipts.delete(lost.token);
  engine.generation = 2;
  engine.log = [];
  strictEqual(await outbox.send(), 'generation-changed');
  strictEqual(await outbox.connected(2), 'idle');
  deepStrictEqual(states(outbox), ['taken', 'returned', 'returned', 'returned']);
  deepStrictEqual(outbox.items.map((i) => i.operation), ['message', 'aside', 'message', 'aside']);
  deepStrictEqual(engine.log, ['ask 3', 'send 3', 'ask 1', 'ask 2', 'ask 3', 'ask 4']);
  strictEqual(outbox.items[0]!.token, held.token);
  deepStrictEqual(outbox.draft(2), { operation: 'aside', payload: leave });
  engine.log = [];
  const fresh = await outbox.submit('message', leave, 2);
  strictEqual(fresh.generation, 2);
  strictEqual(fresh.operation, 'message');
  strictEqual(await outbox.send(), 'idle');
  deepStrictEqual(engine.log, ['ask 5', 'send 5'], 'the held item is not asked about again');
  deepStrictEqual(engine.written.at(-1), { operation: 'message', payload: leave, generation: 2, token: fresh.token });
});

test('a restored request still open is waited for, and takes the answer the restored store gives', async () => {
  const engine = new Engine();
  const outbox = await open(new Device(), engine);
  const { token } = await outbox.submit('message', pay);
  await outbox.send();
  engine.open.add(token);
  engine.generation = 2;
  strictEqual(await outbox.connected(2), 'open');
  engine.open.clear();
  engine.receipts.set(token, { ...engine.receipts.get(token)!, batches: [9] });
  strictEqual(await outbox.send(), 'idle');
  deepStrictEqual(outbox.items[0]!.receipt!.batches, [9]);
});

test('reconnecting while a sending hangs on the old connection resends the original operation, payload, generation and token', async () => {
  const engine = new Engine();
  let drop = (): void => undefined;
  let hang = true;
  const link: OutboxLink = {
    ask: (item) => (hang ? new Promise((_, reject) => (drop = () => reject(new Error('lost')))) : engine.ask(item)),
    send: (item) => engine.send(item),
  };
  const outbox = await open(new Device(), link);
  const submitted = await outbox.submit('aside', pay);
  const old = outbox.send();
  await new Promise((resolve) => setImmediate(resolve));
  hang = false;
  const fresh = outbox.connected(1);
  drop();
  strictEqual(await old, 'lost');
  strictEqual(await fresh, 'idle');
  deepStrictEqual(engine.written, [{ operation: 'aside', payload: pay, generation: 1, token: submitted.token }]);
});

test('identical text submitted as message and aside keeps its distinct operation across restarts', async () => {
  const device = new Device();
  const engine = new Engine();
  const first = await open(device, engine);
  const asMessage = await first.submit('message', pay);
  const asAside = await first.submit('aside', pay);
  notStrictEqual(asMessage.token, asAside.token);
  // Reopen before sending to verify persistence of operation.
  const reopened = await open(device, engine);
  strictEqual(await reopened.send(), 'idle');
  deepStrictEqual(engine.written, [
    { operation: 'message', payload: pay, generation: 1, token: asMessage.token },
    { operation: 'aside', payload: pay, generation: 1, token: asAside.token },
  ]);
});

test('steward operations are permitted for steward only, and table operations for relay only', async () => {
  const device = new Device();
  const engine = new Engine();
  const stewardOutbox = await open(device, engine, 1, steward);
  const stewardOps: readonly StewardOperation[] = ['correction', 'session', 'close', 'release', 'acknowledgement'];
  for (const op of stewardOps) {
    await stewardOutbox.submit(op, { note: op });
  }
  await rejects(stewardOutbox.submit('message', pay), /not permitted for a steward/);
  await rejects(stewardOutbox.submit('aside', pay), /not permitted for a steward/);
  strictEqual(await stewardOutbox.send(), 'idle');
  deepStrictEqual(engine.written.map((w) => w.operation), stewardOps);

  const tableOutbox = await open(new Device(), new Engine(), 1, table);
  for (const op of stewardOps) {
    await rejects(tableOutbox.submit(op, pay), /not permitted for a relay/);
  }
  await rejects(tableOutbox.submit('unknown' as OutboxOperation, pay), /not permitted for a relay/);
  await rejects(tableOutbox.submit(undefined as unknown as OutboxOperation, pay), /requires an operation/);

  // Storage holding an item with a wrong-role or missing operation is refused on open.
  const badRole: OutboxStorage = {
    load: async () => ({
      last: 1,
      items: [{ sender: table, generation: 1, seq: 1, token: '0123456789abcdef0123456789abcdef', operation: 'correction', payload: pay, state: 'pending' }],
    }),
    write: async () => undefined,
  };
  await rejects(open(badRole, new Engine(), 1, table), /not permitted for a relay/);
  const missingOp: OutboxStorage = {
    load: async () => ({
      last: 1,
      items: [{ sender: table, generation: 1, seq: 1, token: '0123456789abcdef0123456789abcdef', payload: pay, state: 'pending' } as unknown as OutboxItem],
    }),
    write: async () => undefined,
  };
  await rejects(open(missingOp, new Engine(), 1, table), /requires an operation/);
});

test('mutating exposed items cannot alter the persisted item or either send attempt across a lost delivery and reopen', async () => {
  const device = new Device();
  const engine = new Engine();
  const attempts: SentRecord[] = [];
  let dropFirstSend = true;
  const link: OutboxLink = {
    ask: async (item) => {
      const answer = await engine.ask(item);
      Object.assign(item, { operation: 'aside' });
      return answer;
    },
    send: async (item) => {
      attempts.push(structuredClone({ operation: item.operation, payload: item.payload, generation: item.generation, token: item.token }));
      if (dropFirstSend) {
        dropFirstSend = false;
        Object.assign(item, { operation: 'aside' });
        throw new Error('lost before admission');
      }
      return engine.send(item);
    },
  };
  const outbox = await open(device, link);
  const submitted = await outbox.submit('message', pay);
  const originalToken = submitted.token;

  // Attempt to mutate both the submit() return value and the items getter snapshot.
  Object.assign(submitted, { operation: 'aside', generation: 99, token: '00000000000000000000000000000000' });
  (submitted.payload as { text: string }).text = 'mutated return payload';
  (submitted.sender as { player?: string }).player = 'other';

  const exposed = outbox.items[0]!;
  Object.assign(exposed, { operation: 'aside', generation: 77, token: 'ffffffffffffffffffffffffffffffff' });
  (exposed.payload as { text: string }).text = 'mutated items payload';

  // First send attempt goes missing before admission.
  strictEqual(await outbox.send(), 'lost');
  strictEqual(attempts.length, 1);
  strictEqual(engine.written.length, 0);

  // Reopen from durable storage and resend: both attempts must match the persisted item.
  const reopened = await open(device, link);
  strictEqual(await reopened.send(), 'idle');
  strictEqual(attempts.length, 2);

  const persisted = device.kept.get(1)!;
  const expected: SentRecord = {
    operation: persisted.operation,
    payload: persisted.payload,
    generation: persisted.generation,
    token: persisted.token,
  };
  deepStrictEqual(expected, { operation: 'message', payload: pay, generation: 1, token: originalToken });
  deepStrictEqual(attempts[0], expected, 'first send attempt matches persisted item');
  deepStrictEqual(attempts[1], expected, 'resend after reopen matches persisted item');
  deepStrictEqual(engine.written, [expected]);
});

test('a failed write leaves the outbox to be opened again; only tables and the steward keep one', async () => {
  const device = new Device();
  device.failAt = { write: 1, saved: true };
  const outbox = await open(device, new Engine());
  await rejects(outbox.submit('message', pay), /killed/);
  await rejects(outbox.submit('message', pay), /open the outbox again/);
  strictEqual((await open(device, new Engine())).items.length, 1);
  await rejects(open(device, new Engine(), 1, steward), /another sender/);
  await rejects(open(new Device(), new Engine(), 1, { party: 'narrator', campaign: 'p05' }), /keeps no outbox/);
});
