// M1.AMXb: the sender acknowledgement boundary on the mechanisms already built (Part 8,
// sections 5, 6, 41 and 42). The real device outbox sends through the real request desk,
// whose commits go through the real writer and are folded by the real ledger fold; the
// wire bytes, the ledger's receipts and the device's writes observed here are audited by
// the independent oracles: M1.AMWo's `auditAnswers` for a written answer and M1.AMXo's
// `auditKept` and `auditSettlement` for a refused one. Operational answers need the
// steward's release and acknowledgement handlers, which are not built yet (M1.16, M1.20):
// they are bound when those land.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import { Outbox, type JsonObject, type LinkAnswer, type OutboxChange, type OutboxItem, type OutboxLink, type OutboxStorage } from '../../src/core/outbox.ts';
import type { Sender } from '../../src/core/ports/transport.ts';
import { acknowledgement, RequestDesk, type OperationHandler } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { SeededRandomness } from '../../src/core/testing/fake-randomness.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter, type WriteOrder } from '../../src/core/writer.ts';
import { auditKept, auditSettlement, type Delivery, type LedgerReceipt, type Rejected, type SenderAck } from '../oracles/sender-ack-vectors.ts';
import { auditAnswers, type Acknowledgement } from '../oracles/written-ack-vectors.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = canonicalJson({ campaign: 'a test of the sender boundary' });
const WRITTEN = '2026-12-06T18:00:00Z';
const alex = { party: 'relay', campaign: 'p05', player: 'alex' } as const satisfies Sender;
const bea = { party: 'relay', campaign: 'p05', player: 'bea' } as const satisfies Sender;
/** The table's registry (M1.9c): Alex plays Lienhart, Bea plays Barbara; each says his own character's words. */
const PLAYS: Readonly<Record<string, string>> = { alex: 'lienhart', bea: 'barbara' };
const said = (player: string, text: string): EntryDraft => ({
  kind: 'said', writer: 'relay', class: { close: player }, audience: { present: [{ who: PLAYS[player]! }] },
  fiction: { day: '1495-09-16', minute: 600 }, payload: { player, character: PLAYS[player]!, text },
});
const faults = [{ code: 'quotation-malformed', path: '/text', stands_if: 'A closing mark for the quotation opened with “.' }];

/** The message handler: a quotation left open is refused, anything else is said and written. */
const message: OperationHandler = {
  async serve(ctx) {
    const text = String(ctx.request.payload.text);
    if (text.includes('"')) await ctx.write({ settle: { answer: 'refused', reply: { refused: faults } }, written: WRITTEN });
    else await ctx.write({ entries: [said(ctx.request.sender.player!, text)], settle: { answer: 'wrote' }, written: WRITTEN });
  },
  // Every batch here is the sender's own said entry, which he may read.
  render: (receipt) => acknowledgement(receipt, () => true),
};

/** The engine: the real writer and desk over one store, every commit folded as it is made. */
async function engine(store = new MemoryStore(genesis), generation = 1) {
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets(), registry: { characterOf: (p: string) => PLAYS[p] } });
  const fold = new LedgerFold(schemas);
  for (const c of await store.commits(1, (await store.head()).commit)) deepStrictEqual(fold.take(c), []);
  const watched = { write: async (order: WriteOrder) => {
    const w = await writer.write(order);
    const [stored] = await store.commits(w.commit, w.commit);
    deepStrictEqual(fold.take(stored!), [], `commit ${w.commit} is lawful`);
    return w;
  } };
  const desk = new RequestDesk({ writer: watched, generation: () => generation, operations: new Map([['message', message]]) });
  desk.seed(fold.state);
  return { store, fold, desk, generation };
}
type Engine = Awaited<ReturnType<typeof engine>>;
type Answer = Awaited<ReturnType<RequestDesk['request']>>;
/** The oracles' sender: a party that keeps an outbox. */
type OracleSender = Delivery['to'];

/** Each answer the desk gave on the wire, as bytes, with the store's head after it and the commits it wrote. */
async function deliver(e: Engine, to: OracleSender, call: () => Promise<Answer>): Promise<{ answer: Answer; writes: number; delivery?: Delivery }> {
  const before = (await e.store.head()).commit;
  const answer = await call();
  const after = (await e.store.head()).commit;
  // The commits the call made, measured whatever it answered.
  const writes = after - before;
  if (answer.kind !== 'reply') return { answer, writes };
  return { answer, writes, delivery: { to, bytes: answer.body, afterCommit: after, generation: e.generation, writes } };
}

/** A link that gives a device's outbox one answer of the real desk's, whatever it is asked. */
class Replaying implements OutboxLink {
  readonly answer: LinkAnswer;
  constructor(answer: LinkAnswer) { this.answer = answer; }
  async ask(): Promise<LinkAnswer> { return this.answer; }
  async send(): Promise<LinkAnswer> { return this.answer; }
}

/** What the real device does with a rejection delivered to it: whether its pending item, or its storage, changed. */
async function deviceGiven(answer: Answer): Promise<boolean> {
  const device = new Device();
  const outbox = await Outbox.open({ sender: alex, generation: 1, storage: device, link: new Replaying(toLink(answer)), randomness: new SeededRandomness(9n), schemas });
  await outbox.submit('message', { text: 'I wait for an answer.' });
  const before = { writes: device.writes.length, kept: JSON.stringify([...device.kept.values()]) };
  // Another item's acknowledgement is refused by the outbox (it throws, writing nothing).
  await outbox.send().catch(() => undefined);
  return device.writes.length !== before.writes || JSON.stringify([...device.kept.values()]) !== before.kept || outbox.items[0]!.state !== 'pending';
}

function toLink(answer: Answer): LinkAnswer {
  if (answer.kind === 'reply') return { kind: 'acknowledgement', acknowledgement: JSON.parse(answer.body) as JsonObject };
  if (answer.kind === 'token') return answer;
  return { kind: 'status', status: answer.status };
}

/** The link a device's outbox speaks over: the real desk, and every reply it gave, as sent. */
class DeskLink implements OutboxLink {
  readonly sent: Delivery[] = [];
  readonly e: Engine;
  readonly sender: OracleSender;
  constructor(e: Engine, sender: OracleSender) {
    this.e = e;
    this.sender = sender;
  }
  async ask(item: OutboxItem): Promise<LinkAnswer> {
    return this.#carry(() => this.e.desk.status({ sender: this.sender, generation: item.generation, token: item.token }));
  }
  async send(item: OutboxItem): Promise<LinkAnswer> {
    return this.#carry(() => this.e.desk.request({ sender: this.sender, generation: item.generation, token: item.token, operation: item.operation, payload: canonicalJson(item.payload) }));
  }
  async #carry(call: () => Promise<Answer>): Promise<LinkAnswer> {
    const { answer, delivery } = await deliver(this.e, this.sender, call);
    if (delivery !== undefined) this.sent.push(delivery);
    return toLink(answer);
  }
}

/** The device's storage: what it holds, and every write it was given. */
class Device implements OutboxStorage {
  last = 0;
  kept = new Map<number, OutboxItem>();
  writes: OutboxChange[] = [];
  async load() { return { last: this.last, items: [...this.kept.values()].map((i) => structuredClone(i)) }; }
  async write(change: OutboxChange): Promise<void> {
    this.writes.push(structuredClone(change));
    this.last = change.last;
    for (const seq of change.remove) this.kept.delete(seq);
    for (const item of change.put) this.kept.set(item.seq, structuredClone(item));
  }
}

/** One item sent from a real outbox through the real desk, then every control asked of the same desk and a restored one. */
async function observe(text: string) {
  const e = await engine();
  const device = new Device();
  const link = new DeskLink(e, alex);
  const outbox = await Outbox.open({ sender: alex, generation: 1, storage: device, link, randomness: new SeededRandomness(7n), schemas });
  const submitted = await outbox.submit('message', { text });
  const writesBefore = device.writes.length;
  strictEqual(await outbox.send(), 'idle');
  const settling = device.writes.slice(writesBefore).flatMap((w) => w.put.filter((i) => i.seq === submitted.seq));
  const item = device.kept.get(submitted.seq)!;
  const request = { sender: alex, generation: 1, token: item.token, operation: 'message', payload: canonicalJson({ text }) };
  // Another sender's request moves the store on before the resend and the status question.
  await e.desk.request({ sender: bea, generation: 1, token: 'beabeabeabeabeab', operation: 'message', payload: canonicalJson({ text: 'I wait.' }) });
  const resend = (await deliver(e, alex, () => e.desk.request(request))).delivery!;
  const status = (await deliver(e, alex, () => e.desk.status({ sender: alex, generation: 1, token: item.token }))).delivery!;
  // A restore whose copy holds the receipt: the engine opens again on it in generation 2.
  const restored = await engine(e.store, 2);
  const restoredStatus = (await deliver(restored, alex, () => restored.desk.status({ sender: alex, generation: 1, token: item.token }))).delivery!;
  // Each rejection: the commits the desk actually made answering it, any bytes it sent, and
  // what a real device's outbox does when that answer is delivered to its pending item.
  const rejection = async (kind: Rejected['kind'], call: () => Promise<Answer>): Promise<Rejected> => {
    const { answer, writes, delivery } = await deliver(e, alex, call);
    if (answer.kind === 'status') strictEqual(answer.status, kind);
    else if (answer.kind === 'token') strictEqual(answer.state, kind);
    return { kind, ...(delivery === undefined ? {} : { bytes: delivery.bytes }), writes, itemChanged: await deviceGiven(answer) };
  };
  const rejected = [
    await rejection('generation-changed', () => e.desk.request({ ...request, generation: 2 })),
    await rejection('token-foreign', () => e.desk.request({ ...request, sender: bea })),
    await rejection('token-mismatch', () => e.desk.request({ ...request, payload: canonicalJson({ text: 'Other words.' }) })),
    await rejection('unknown', () => e.desk.status({ sender: bea, generation: 1, token: item.token })),
  ];
  const receipt = e.fold.state.requests.get(item.token)!.receipt! as unknown as LedgerReceipt & { batches?: number[] };
  return { e, device, link, outbox, item, settling, receipt, first: link.sent[0]!, resend, status, restoredStatus, rejected, rejection, request };
}

test('a written answer through the real desk: the bytes, every resend, status and restore, and what the device keeps (M1.AMWo auditAnswers)', async () => {
  const o = await observe('I look up.');
  strictEqual(o.link.sent.length, 1, 'one answer on the wire to the outbox');
  // Expected independently of the bytes: the ledger's own receipt, every batch his own.
  const expected: Acknowledgement = { token: o.item.token, generation: 1, answer: 'wrote', batches: o.receipt.batches! };
  deepStrictEqual(auditAnswers('message', {
    first: o.first.bytes, resends: [o.resend.bytes], status: [o.status.bytes], afterRestore: [o.restoredStatus.bytes],
    reached: [...o.link.sent, o.resend, o.status].map((d) => d.to.player!), sender: 'alex',
  }, expected), []);
  strictEqual(o.first.writes, 1, 'admission, entry and receipt in one commit');
  deepStrictEqual([o.resend.writes, o.status.writes, o.restoredStatus.writes], [0, 0, 0]);
  ok(o.resend.afterCommit > o.receipt.position.commit, 'the store moved on before the resend');
  // The device: the final state and the acknowledgement in one write, exactly the bytes sent.
  deepStrictEqual(o.settling, [o.item]);
  strictEqual(o.item.state, 'taken');
  strictEqual(canonicalJson(o.item.receipt!), o.first.bytes);
  for (const r of o.rejected) deepStrictEqual([r.bytes, r.writes, r.itemChanged], [undefined, 0, false], r.kind);
});

test('a refused answer through the real desk is the one the oracle expects, kept whole (M1.AMXo auditKept and auditSettlement)', async () => {
  const o = await observe('I say "hello.');
  const identity = { sender: alex, token: o.item.token, generation: 1, seq: o.item.seq, operation: 'message' as const, payload: o.item.payload };
  // Expected independently: the refusal the handler gave, with the item's own token and generation.
  const expected: SenderAck = { token: o.item.token, generation: 1, answer: 'refused', refused: faults };
  deepStrictEqual(auditKept(identity, o.device.kept.get(o.item.seq), expected), []);
  const bad = auditSettlement(identity, expected, {
    receipt: o.receipt, first: o.first, resends: [o.resend], status: [o.status], restoredStatus: [o.restoredStatus],
    rejected: o.rejected, device: { item: o.device.kept.get(o.item.seq), writes: o.settling, shown: o.item.state as 'refused' },
  });
  // A denied credential is the transport's authentication (M2), which the desk never sees:
  // the one control this binding can't observe. Every other check holds.
  deepStrictEqual(bad, ['missing rejection control denied']);
  strictEqual(o.outbox.items[0]!.state, 'refused');
  // The binding catches a desk that writes while it rejects, or answers a rejection with a
  // reply: mutants of the desk, observed the same way, fail the same audit.
  const observation = (rejected: Rejected[]) => auditSettlement(identity, expected, {
    receipt: o.receipt, first: o.first, resends: [o.resend], status: [o.status], restoredStatus: [o.restoredStatus],
    rejected, device: { item: o.device.kept.get(o.item.seq), writes: o.settling, shown: 'refused' },
  });
  const writesWhileRejecting = await o.rejection('token-foreign', async () => {
    await o.e.desk.request({ sender: bea, generation: 1, token: 'mutantmutantmuta', operation: 'message', payload: canonicalJson({ text: 'I slip in.' }) });
    return { kind: 'status', status: 'token-foreign' };
  });
  strictEqual(writesWhileRejecting.writes, 1, 'the mutant commit is measured');
  ok(observation([...o.rejected.filter((r) => r.kind !== 'token-foreign'), writesWhileRejecting]).includes('disclosing or settling transport rejection token-foreign'));
  const repliesToForeign = await o.rejection('token-foreign', () => o.e.desk.request(o.request));
  deepStrictEqual([repliesToForeign.bytes !== undefined, repliesToForeign.itemChanged], [true, false], 'a reply where a rejection belongs is sent; the device refuses an acknowledgement not its own');
  ok(observation([...o.rejected.filter((r) => r.kind !== 'token-foreign'), repliesToForeign]).includes('disclosing or settling transport rejection token-foreign'));
});
