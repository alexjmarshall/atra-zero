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
import type { Json } from '../../src/core/canonical.ts';
import type { Sender } from '../../src/core/ports/transport.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { DeviceProjection, type Stream } from '../../src/core/written-display.ts';
import { auditDisplay, type Acknowledgement, type DeviceStep, type Shown as OracleShown } from '../oracles/written-ack-vectors.ts';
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
  Outbox.open({ sender, generation, storage, link, randomness: new SeededRandomness(seed++), schemas });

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
  // What the device's storage itself holds after the answer, and after reopening it: a refused
  // answer writes nothing, and a lawful one is kept in one write, exactly as sent.
  const settle = async (operation: OutboxOperation, sender: Sender, answer: (token: string) => JsonObject): Promise<string[]> => {
    const engine = new Engine();
    const device = new Device();
    const outbox = await open(device, engine, 1, sender);
    const { token } = await outbox.submit(operation, operation === 'release' ? { occasion: 'pass:1450-12' } : pay);
    const sent = answer(token);
    engine.status = { kind: 'acknowledgement', acknowledgement: sent };
    const before = { writes: device.writes, kept: structuredClone(device.kept.get(1)) };
    try { await outbox.send(); } catch { /* refused: the item keeps waiting */ }
    const stored = device.kept.get(1)!;
    if (stored.state === 'pending') {
      strictEqual(device.writes, before.writes, 'a refused answer writes nothing');
      deepStrictEqual(stored, before.kept, 'a refused answer leaves the stored item as it was');
    } else {
      strictEqual(device.writes, before.writes + 1, 'the final state and its acknowledgement in one write');
      deepStrictEqual(stored.receipt, sent, 'the acknowledgement kept exactly as sent');
    }
    deepStrictEqual(states(await open(device, new Engine(), 1, sender)), [stored.state], 'reopened as stored');
    return [stored.state];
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
  // Refused: a refusal whose faults the pinned shape doesn't allow, a ledger position nested in one included.
  const fault = { code: 'request-invalid', path: '/text', stands_if: 'Supply words.' };
  const malformed: Json[] = [[{ ...fault, position: receipt.position }], [{}], [{ code: fault.code, path: fault.path }], [1], [{ ...fault, code: 'BAD CODE' }], [{ ...fault, stands_if: 1 }]];
  for (const faults of malformed) {
    deepStrictEqual(await settle('message', table, (t) => ({ ...refused(t), refused: faults })), ['pending'], `refused ${JSON.stringify(faults)}`);
  }
  deepStrictEqual(await settle('message', table, (t) => ({ ...refused(t), refused: [fault, fault] })), ['refused'], 'faults kept whole and in order');
});

test('a stored acknowledgement is held to the same rule when the outbox is opened again', async () => {
  const device = new Device();
  const engine = new Engine();
  const outbox = await open(device, engine);
  await outbox.submit('message', pay);
  await outbox.send();
  const item = device.kept.get(1)!;
  for (const receipt of [
    { ...item.receipt!, position: { commit: 1, at: 1, n: 1 } },
    { ...item.receipt!, token: 'another-token-0001' },
    { token: item.token, generation: 1, answer: 'refused', refused: [{ code: 'request-invalid', path: '/text', stands_if: 'Supply words.', position: { commit: 1, at: 1, n: 1 } }] },
    { token: item.token, generation: 1, answer: 'operational', done: 'granted' },
  ] as JsonObject[]) {
    device.kept.set(1, { ...item, receipt });
    await rejects(open(device, engine), /acknowledgement|not its|answered/);
  }
  const { receipt: _r, ...bare } = item;
  device.kept.set(1, bare);
  await rejects(open(device, engine), /without its acknowledgement/);
  device.kept.set(1, { ...item, state: 'pending' });
  await rejects(open(device, engine), /with an acknowledgement/);
  device.kept.set(1, item);
  deepStrictEqual(states(await open(device, engine)), ['taken']);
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
  const projection = new DeviceProjection();
  await rejects(outbox.dismiss(2), /still shown pending/);
  await rejects(outbox.dismiss(2, projection), /still shown pending/);
  projection.event('asides', 1, (outbox.items[0]!.receipt!.batches as number[])[0]!);
  await outbox.dismiss(2, projection);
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


// Part 8, section 6 (ruling #86): what a taken written item is shown as. The outbox and the
// device's projection are driven through each trace; what they show is audited by M1.AMWo's
// independent `auditDisplay`.
async function displayTrace(batches: number[], steps: readonly DeviceStep[], operation: OutboxOperation = 'message') {
  const engine = new Engine();
  const device = new Device();
  const outbox = await open(device, engine);
  const projection = new DeviceProjection();
  const stream: Stream = operation === 'aside' ? 'asides' : 'book';
  const { token } = await outbox.submit(operation, pay);
  engine.status = { kind: 'acknowledgement', acknowledgement: { token, generation: 1, answer: 'wrote', batches } };
  await outbox.send();
  engine.status = null;
  engine.receipts.set(token, { kind: 'receipt', token, generation: 1, answer: 'wrote', batches, position: { commit: 1, at: 1, n: 1 }, as_of: 1 });
  const kept = outbox.items[0]!.receipt as unknown as Acknowledgement;
  const view = (): OracleShown => {
    const s = outbox.shown(1, projection);
    ok(s === 'pending' || s === 'cleared' || s === 'returned', s);
    return s;
  };
  const initially = view() as 'pending' | 'cleared';
  const shown: OracleShown[] = [];
  let generation = 1;
  for (const step of steps) {
    // A step names its stream and generation where the trace sets them; else the item's stream, now.
    if (step.kind === 'event') projection.event(step.stream ?? stream, step.generation ?? generation, step.batch);
    else if (step.kind === 'page') projection.page({ catchUp: `c${step.catchUp}`, stream: step.stream ?? stream, generation: step.generation ?? generation, watermark: step.watermark, last: step.last });
    else if (step.kind === 'lost') projection.lost(`c${step.catchUp}`);
    else if (step.kind === 'killed') projection.interrupted();
    else {
      if (!step.holds) engine.receipts.delete(token);
      generation = step.generation ?? generation + 1;
      projection.restored(generation);
      engine.generation = generation;
      await outbox.connected(generation);
    }
    shown.push(view());
  }
  // Every step leaves the stored item's acknowledgement as it was first kept.
  if (outbox.items[0]!.state === 'taken') deepStrictEqual(outbox.items[0]!.receipt, kept);
  return { kept, steps, shown, initially, stream };
}

const displays: [string, number[], DeviceStep[]][] = [
  ['no batch: final at once', [], []],
  ['the event applied', [5], [{ kind: 'event', batch: 5 }]],
  ['two batches, one applied', [5, 9], [{ kind: 'event', batch: 5 }]],
  ['two batches, both applied', [5, 9], [{ kind: 'event', batch: 9 }, { kind: 'event', batch: 5 }]],
  ['withheld, then a completed catch-up past it', [5], [{ kind: 'page', catchUp: 1, watermark: 4, last: false }, { kind: 'page', catchUp: 1, watermark: 6, last: true }]],
  ['a catch-up exactly through the batch', [5], [{ kind: 'page', catchUp: 1, watermark: 5, last: true }]],
  ['a short watermark', [5], [{ kind: 'page', catchUp: 1, watermark: 4, last: true }]],
  ['a catch-up never finished', [5], [{ kind: 'page', catchUp: 1, watermark: 9, last: false }]],
  ['a page lost, then the rest', [5], [{ kind: 'page', catchUp: 1, watermark: 9, last: false }, { kind: 'lost', catchUp: 1 }, { kind: 'page', catchUp: 1, watermark: 9, last: true }]],
  ['killed mid catch-up, then a later one completes', [5], [{ kind: 'page', catchUp: 1, watermark: 9, last: false }, { kind: 'killed' }, { kind: 'page', catchUp: 1, watermark: 9, last: true }, { kind: 'page', catchUp: 2, watermark: 9, last: true }]],
  ['a second catch-up abandons the first', [5], [{ kind: 'page', catchUp: 1, watermark: 9, last: false }, { kind: 'page', catchUp: 2, watermark: 9, last: false }, { kind: 'page', catchUp: 1, watermark: 9, last: true }]],
  ['a restore that discards the batch returns it', [5], [{ kind: 'restore', holds: false }, { kind: 'event', batch: 5 }]],
  ['a restore that holds it: caught up in the restored generation', [5], [{ kind: 'restore', holds: true }, { kind: 'page', catchUp: 1, watermark: 9, last: true }]],
  ['cleared, then a restore that holds it: pending again until caught up there', [5], [{ kind: 'event', batch: 5 }, { kind: 'restore', holds: true }, { kind: 'event', batch: 5 }]],
  ['cleared, then a restore that discards it: returned', [5], [{ kind: 'event', batch: 5 }, { kind: 'restore', holds: false }]],
  ['an old event or catch-up after a held restore clears nothing', [5], [{ kind: 'restore', holds: true }, { kind: 'event', batch: 5, generation: 1 }, { kind: 'page', catchUp: 1, watermark: 9, last: true, generation: 1 }, { kind: 'page', catchUp: 2, watermark: 9, last: true }]],
  ['two held restores, the second skipping a generation; only the last counts', [5], [{ kind: 'event', batch: 5 }, { kind: 'restore', holds: true }, { kind: 'event', batch: 5 }, { kind: 'restore', holds: true, generation: 4 }, { kind: 'event', batch: 5, generation: 2 }, { kind: 'page', catchUp: 1, watermark: 5, last: true, generation: 3 }, { kind: 'page', catchUp: 2, watermark: 5, last: true }]],
  ['events and catch-ups on another stream clear nothing', [5], [{ kind: 'event', batch: 5, stream: 'steward' }, { kind: 'page', catchUp: 1, watermark: 9, last: true, stream: 'steward' }, { kind: 'event', batch: 5 }]],
  ['a catch-up whose watermark changes proves nothing', [5], [{ kind: 'page', catchUp: 1, watermark: 4, last: false }, { kind: 'page', catchUp: 1, watermark: 9, last: true }, { kind: 'page', catchUp: 2, watermark: 9, last: true }]],
  ['a catch-up whose stream changes proves nothing', [5], [{ kind: 'page', catchUp: 1, watermark: 9, last: false, stream: 'steward' }, { kind: 'page', catchUp: 1, watermark: 9, last: true }]],
  ['a catch-up whose generation changes proves nothing', [5], [{ kind: 'page', catchUp: 1, watermark: 9, last: false }, { kind: 'page', catchUp: 1, watermark: 9, last: true, generation: 2 }]],
  ['catch-ups on two streams run side by side', [5], [{ kind: 'page', catchUp: 1, watermark: 9, last: false, stream: 'steward' }, { kind: 'page', catchUp: 2, watermark: 9, last: false }, { kind: 'page', catchUp: 1, watermark: 9, last: true, stream: 'steward' }, { kind: 'page', catchUp: 2, watermark: 9, last: true }]],
  ['a kill keeps what was committed', [5, 9], [{ kind: 'event', batch: 5 }, { kind: 'killed' }, { kind: 'event', batch: 9 }]],
  // M1.AMXb-r2-F2's counterexample: a stale page neither counts nor cancels the current catch-up.
  ['an old-generation page does not cancel a current catch-up', [5], [{ kind: 'restore', holds: true, generation: 2 }, { kind: 'page', catchUp: 1, watermark: 9, last: false, generation: 2 }, { kind: 'page', catchUp: 2, watermark: 9, last: true, generation: 1 }, { kind: 'page', catchUp: 1, watermark: 9, last: true, generation: 2 }]],
  ['an old-generation event or page in the middle of a current catch-up', [5], [{ kind: 'restore', holds: true }, { kind: 'page', catchUp: 1, watermark: 9, last: false }, { kind: 'event', batch: 5, generation: 1 }, { kind: 'page', catchUp: 2, watermark: 9, last: false, generation: 1 }, { kind: 'page', catchUp: 1, watermark: 9, last: true }]],
  ['a current catch-up on the same stream still supersedes', [5], [{ kind: 'restore', holds: true }, { kind: 'page', catchUp: 1, watermark: 9, last: false }, { kind: 'page', catchUp: 2, watermark: 4, last: false }, { kind: 'page', catchUp: 1, watermark: 9, last: true }, { kind: 'page', catchUp: 2, watermark: 4, last: true }, { kind: 'page', catchUp: 3, watermark: 5, last: true }]],
];

test('a taken written item is shown pending until its batch is held, as section 6 requires (M1.AMWo auditDisplay)', async () => {
  for (const [id, batches, steps] of displays) {
    for (const operation of ['message', 'aside'] as const) {
      deepStrictEqual(auditDisplay(`${id} (${operation})`, await displayTrace(batches, steps, operation)), []);
    }
  }
});

test('evidence clears only on its own stream and generation; an applied and a withheld batch clear alike', async () => {
  const engine = new Engine();
  const outbox = await open(new Device(), engine);
  const { token } = await outbox.submit('message', pay);
  engine.status = { kind: 'acknowledgement', acknowledgement: { token, generation: 1, answer: 'wrote', batches: [5] } };
  await outbox.send();
  const wrong = new DeviceProjection();
  wrong.event('asides', 1, 5);
  wrong.event('steward', 1, 5);
  wrong.event('book', 2, 5);
  wrong.page({ catchUp: 'a', stream: 'asides', generation: 1, watermark: 9, last: true });
  wrong.page({ catchUp: 'b', stream: 'book', generation: 2, watermark: 9, last: true });
  strictEqual(outbox.shown(1, wrong), 'pending', 'another stream or generation clears nothing');
  const applied = new DeviceProjection();
  applied.event('book', 1, 5);
  const withheld = new DeviceProjection();
  withheld.page({ catchUp: 'c', stream: 'book', generation: 1, watermark: 5, last: true });
  strictEqual(outbox.shown(1, applied), 'cleared');
  strictEqual(outbox.shown(1, withheld), 'cleared');
  deepStrictEqual(outbox.items[0]!.receipt, { token, generation: 1, answer: 'wrote', batches: [5] }, 'clearing changes nothing kept');
  // A steward's written item is shown on the steward's stream; operational and refused are final at once.
  const stewardEngine = new Engine();
  const steward_ = await open(new Device(), stewardEngine, 1, steward);
  await steward_.submit('correction', pay);
  await steward_.submit('release', { occasion: 'pass:1450-12' });
  stewardEngine.refuse = false;
  await steward_.send();
  const empty = new DeviceProjection();
  deepStrictEqual([steward_.shown(1, empty), steward_.shown(2, empty)], ['pending', 'cleared']);
  const held = new DeviceProjection();
  held.event('steward', 1, (steward_.items[0]!.receipt!.batches as number[])[0]!);
  strictEqual(steward_.shown(1, held), 'cleared');
  const refusing = new Engine();
  refusing.refuse = true;
  const refusedBox = await open(new Device(), refusing);
  await refusedBox.submit('message', pay);
  await refusedBox.send();
  strictEqual(refusedBox.shown(1, empty), 'refused');
  // A taken item still shown pending does not hold back the next.
  const next = await outbox.submit('message', leave);
  engine.status = null;
  await outbox.send();
  deepStrictEqual([outbox.shown(1, empty), outbox.items[1]!.state, next.seq], ['pending', 'taken', 2]);
});

test('after a held restore, nothing from the old projection counts; a discarding one returns even a cleared item', async () => {
  const engine = new Engine();
  const outbox = await open(new Device(), engine);
  await outbox.submit('message', pay);
  await outbox.send();
  const batch = (outbox.items[0]!.receipt!.batches as number[])[0]!;
  const kept = outbox.items[0]!.receipt;
  const projection = new DeviceProjection();
  projection.event('book', 1, batch);
  projection.page({ catchUp: 'old', stream: 'book', generation: 1, watermark: batch + 5, last: true });
  strictEqual(outbox.shown(1, projection), 'cleared');
  // Restored to generation 2: before and after the restored store is known to hold it.
  engine.generation = 2;
  projection.restored(2);
  engine.status = { kind: 'status', status: 'engine-fault' };
  strictEqual(await outbox.connected(2), 'engine-fault');
  strictEqual(outbox.shown(1, projection), 'pending', 'the old projection is discarded');
  engine.status = null;
  strictEqual(await outbox.connected(2), 'idle');
  strictEqual(outbox.shown(1, projection), 'pending', 'held, but not yet caught up in generation 2');
  await rejects(outbox.dismiss(1, projection), /still shown pending/);
  projection.page({ catchUp: 'new', stream: 'book', generation: 2, watermark: batch, last: true });
  strictEqual(outbox.shown(1, projection), 'cleared', 'caught up in the restored generation');
  deepStrictEqual(outbox.items[0]!.receipt, kept, 'the acknowledgement is kept as it was');
  // A second restore whose copy no longer holds it returns the item, cleared or not.
  engine.receipts.clear();
  engine.generation = 3;
  projection.restored(3);
  strictEqual(await outbox.connected(3), 'idle');
  deepStrictEqual([outbox.items[0]!.state, outbox.shown(1, projection)], ['returned', 'returned']);
});


// M1.AMXb-r2-F1: after a restore, a kept item's batches may name positions the restored
// generation reuses for other writes. Until reconciliation shows the restored store holds
// the item, nothing in that generation clears it or lets it go.
for (const holds of [true, false]) {
  test(`an earlier generation's item waits for reconciliation before fresh evidence counts (restored store ${holds ? 'holds' : 'discards'} it)`, async () => {
    const engine = new Engine();
    const device = new Device();
    const outbox = await open(device, engine);
    await outbox.submit('message', pay);
    await outbox.send();
    // The second item names no batch: final at once on display, but still the restore's to settle.
    const { token: bare } = await outbox.submit('message', leave);
    const none = { kind: 'receipt', token: bare, generation: 1, answer: 'wrote', batches: [], position: { commit: 9, at: 9, n: 1 }, as_of: 9 };
    engine.receipts.set(bare, none);
    strictEqual(await outbox.send(), 'idle');
    deepStrictEqual(outbox.items[1]!.receipt, { token: bare, generation: 1, answer: 'wrote', batches: [] });
    const { token: written } = outbox.items[0]!;
    const kept = outbox.items[0]!.receipt;
    const batch = (kept!.batches as number[])[0]!;
    const projection = new DeviceProjection();
    projection.event('book', 1, batch);
    strictEqual(outbox.shown(1, projection), 'cleared');
    // Restore to generation 2; the status question fails, so whether the copy admitted it is unknown.
    engine.generation = 2;
    projection.restored(2);
    engine.status = { kind: 'status', status: 'engine-fault' };
    strictEqual(await outbox.connected(2), 'engine-fault');
    // Lawful generation-2 evidence covering the same position: an event and a completed catch-up.
    projection.event('book', 2, batch);
    projection.page({ catchUp: 'fresh', stream: 'book', generation: 2, watermark: batch + 4, last: true });
    strictEqual(outbox.shown(1, projection), 'pending', 'not cleared before reconciliation');
    await rejects(outbox.dismiss(1, projection), /isn't yet known held/);
    await rejects(outbox.dismiss(2, projection), /isn't yet known held/, 'final at once, but not yet the restore\'s to release');
    strictEqual(outbox.items.length, 2, 'nothing let go');
    // Reconciliation now answers.
    engine.status = null;
    if (!holds) { engine.receipts.delete(written); engine.receipts.delete(bare); }
    strictEqual(await outbox.connected(2), 'idle');
    if (holds) {
      deepStrictEqual([outbox.shown(1, projection), outbox.shown(2, projection)], ['cleared', 'cleared']);
      deepStrictEqual(outbox.items[0]!.receipt, kept, 'the acknowledgement is kept as it was');
      await outbox.dismiss(1, projection);
      await outbox.dismiss(2, projection);
      deepStrictEqual(outbox.items, []);
    } else {
      deepStrictEqual(outbox.items.map((i) => [i.state, outbox.shown(i.seq, projection)]), [['returned', 'returned'], ['returned', 'returned']]);
      deepStrictEqual([outbox.draft(1), outbox.draft(2)], [{ operation: 'message', payload: pay }, { operation: 'message', payload: leave }], 'words and operation kept');
      deepStrictEqual(states(await open(device, engine, 2)), ['returned', 'returned']);
    }
  });
}

test('a device projection records only the generation it reads, and a restore discards it', () => {
  const projection = new DeviceProjection(2);
  projection.event('book', 1, 5);
  projection.event('book', 3, 5);
  projection.page({ catchUp: 'old', stream: 'book', generation: 1, watermark: 9, last: true });
  deepStrictEqual([projection.applied('book', 1, 5), projection.applied('book', 3, 5), projection.caughtUp('book', 1)], [false, false, undefined]);
  projection.event('book', 2, 5);
  projection.page({ catchUp: 'now', stream: 'book', generation: 2, watermark: 9, last: true });
  deepStrictEqual([projection.applied('book', 2, 5), projection.caughtUp('book', 2)], [true, 9]);
  throws(() => projection.restored(2), /restore to generation 2/);
  projection.restored(3);
  deepStrictEqual([projection.generation, projection.applied('book', 2, 5), projection.caughtUp('book', 2)], [3, false, undefined]);
});
