// Which operations each sender's outbox may hold (Part 8, section 6 and its
// `crash:outbox-item`, as the designer ruled in #26). The table below is written from
// the specification's section 29, not read from the schema or the engine, and both are
// held to it.
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { test } from 'node:test';
import { checkOperation } from '../../src/core/outbox.ts';
import type { Party, Sender } from '../../src/core/ports/transport.ts';
import { SchemaSet } from '../../src/core/schema.ts';
import { senderAckBundle } from './sender-ack-vectors.ts';

// M1.AMXo: held to the outbox item as adopted at a0745d9, whatever the shared pin.
const bundle = senderAckBundle;
const schemas = new SchemaSet(bundle);

const SENDERS: Readonly<Record<Party, Sender>> = {
  relay: { party: 'relay', campaign: 'p05', player: 'lienhart' },
  steward: { party: 'steward', campaign: 'p05' },
  narrator: { party: 'narrator', campaign: 'p05' },
  preparer: { party: 'preparer', campaign: 'p05' },
  author: { party: 'author', campaign: 'p05' },
};

/** Part 8, section 29. The other three parties keep no outbox (section 6). */
const PERMITTED: Readonly<Record<Party, readonly string[]>> = {
  relay: ['message', 'aside'],
  steward: ['correction', 'session', 'close', 'release', 'acknowledgement'],
  narrator: [],
  preparer: [],
  author: [],
};
const PARTIES = Object.keys(PERMITTED) as Party[];

/** Every operation an admission can record, so that no other request slips into an outbox. */
const admitted = (bundle.schemas['urn:atra:zero:crash:record:admission'] as { properties: { operation: { enum: string[] } } }).properties.operation.enum;
const NOT_OPERATIONS: readonly unknown[] = ['', 'Message', 'message ', 'said', 'messages', null, 1, true, ['message'], { message: 1 }];

const receipt = (answer: 'wrote' | 'refused' | 'operational') => ({
  position: { commit: 3, at: 4, n: 1 },
  kind: 'receipt',
  token: 'table-alex-00001042',
  generation: 1,
  as_of: 4,
  answer,
  ...(answer === 'wrote' ? { batches: [4] }
    : answer === 'operational' ? { records: [{ commit: 3, at: 4, n: 2 }], reply: { done: 'granted' } }
    : { reply: { refused: [{ code: 'bad-option', path: '/tap', stands_if: 'It is among his answers.' }] } }),
});

/** Part 8, section 5 (M1.AMW, section 41): a written request's acknowledgement, derived
 * here from the receipt by hand: its token, generation, answer and permitted batches,
 * and no other field of the ledger. */
const acknowledgement = (r: ReturnType<typeof receipt>) => ({ token: r.token, generation: r.generation, answer: 'wrote', batches: 'batches' in r ? r.batches : [] });

/** Section 6: what settles a taken item. Each keeps only its acknowledgement. */
const refused = {token:'table-alex-00001042',generation:1,answer:'refused',refused:[{code:'bad-option',path:'/tap',stands_if:'It is among his answers.'}]};
const operational = (operation: unknown) => ({token:'table-alex-00001042',generation:1,answer:'operational',done:operation==='acknowledgement'?'acknowledged':'granted'});
const WRITTEN = new Set(['message', 'aside', 'correction', 'session', 'close']);
const settles = (operation: unknown): unknown =>
  WRITTEN.has(operation as string) ? acknowledgement(receipt('wrote')) : operational(operation);

/** An item in each state, lawful but for its sender and operation. */
const states = (operation: unknown): readonly Readonly<Record<string, unknown>>[] => [
  { state: 'queued' },
  { state: 'pending' },
  { state: 'taken', receipt: settles(operation) },
  { state: 'refused', receipt: refused },
  { state: 'returned' },
];
const STATES = states('message');

const item = (party: Party, operation: unknown, state: Readonly<Record<string, unknown>>): Record<string, unknown> => ({
  sender: SENDERS[party],
  generation: 1,
  seq: 1,
  token: 'table-alex-00001042',
  operation,
  payload: operation === 'release' ? { occasion: 'pass:1450-12' } : { text: 'Can I see the door?' },
  ...state,
});

const accepts = (candidate: unknown): boolean => schemas.validate('urn:atra:zero:crash:outbox-item', candidate).valid;

test('each sender may hold its own operations and no others, in every state', () => {
  const operations = new Set([...admitted, ...Object.values(PERMITTED).flat()]);
  ok(operations.size > Object.values(PERMITTED).flat().length, 'admissions record operations that no outbox holds');
  let held = 0;
  for (const party of PARTIES) {
    for (const operation of operations) {
      const expected = PERMITTED[party].includes(operation);
      for (const state of states(operation)) {
        strictEqual(accepts(item(party, operation, state)), expected, `${party}, ${operation}, ${String(state.state)}`);
        if (expected) held++;
      }
    }
  }
  strictEqual(held, 7 * STATES.length);
});

test('an item without an operation is refused, whoever sends it and whatever its state', () => {
  for (const party of PARTIES) {
    for (const state of states(PERMITTED[party][0] ?? 'message')) {
      const { operation: _operation, ...without } = item(party, PERMITTED[party][0] ?? 'message', state);
      strictEqual(accepts(without), false, `${party}, ${String(state.state)}`);
    }
  }
});

test('an operation outside the vocabulary is refused', () => {
  for (const party of PARTIES) {
    for (const operation of NOT_OPERATIONS) strictEqual(accepts(item(party, operation, { state: 'pending' })), false, `${party}, ${JSON.stringify(operation)}`);
  }
});

test('every operation an outbox holds is one an admission can record', () => {
  deepStrictEqual(Object.values(PERMITTED).flat().filter((o) => !admitted.includes(o)), []);
});

test("the engine's own check permits exactly the same operations", () => {
  for (const party of PARTIES) {
    for (const operation of [...admitted, ...NOT_OPERATIONS, undefined]) {
      let permitted = true;
      try {
        strictEqual(checkOperation(SENDERS[party], operation), operation);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        permitted = false;
      }
      strictEqual(permitted, typeof operation === 'string' && PERMITTED[party].includes(operation), `${party}, ${JSON.stringify(operation)}`);
    }
  }
});

// M1.AMWo: what a taken item keeps (Part 8, sections 5 and 6, at c01d49c; ruling #85).
const OWN: Readonly<Record<string, Party>> = { message: 'relay', aside: 'relay', correction: 'steward', session: 'steward', close: 'steward', release: 'steward', acknowledgement: 'steward' };
const taken = (operation: string, kept: unknown): Record<string, unknown> => item(OWN[operation]!, operation, { state: 'taken', receipt: kept });

test('a taken written request keeps its acknowledgement and never the ledger receipt', () => {
  for (const operation of WRITTEN) {
    strictEqual(accepts(taken(operation, acknowledgement(receipt('wrote')))), true, `${operation} acknowledgement`);
    strictEqual(accepts(taken(operation, { ...acknowledgement(receipt('wrote')), batches: [] })), true, `${operation} naming no batch`);
    strictEqual(accepts(taken(operation, receipt('wrote'))), false, `${operation} keeping the ledger receipt`);
    strictEqual(accepts(taken(operation, receipt('operational'))), false, `${operation} keeping an operational receipt`);
  }
});

test('an acknowledgement carrying any field of the ledger, or missing its own, is refused', () => {
  const r = receipt('wrote');
  const ack = acknowledgement(r);
  const leaks: readonly Record<string, unknown>[] = [
    { position: r.position }, { as_of: r.as_of }, { kind: 'receipt' }, { refers: { commit: 3, at: 4, n: 0 } },
    { records: [r.position] }, { reply: { done: 'wrote' } }, { seq: 1 }, { sender: SENDERS.relay },
  ];
  for (const operation of WRITTEN) {
    for (const leak of leaks) strictEqual(accepts(taken(operation, { ...ack, ...leak })), false, `${operation} with ${Object.keys(leak)[0]}`);
    for (const field of ['token', 'generation', 'answer', 'batches'] as const) {
      const { [field]: _gone, ...without } = ack;
      strictEqual(accepts(taken(operation, without)), false, `${operation} without ${field}`);
    }
    for (const answer of ['refused', 'operational', 'Wrote', ''])
      strictEqual(accepts(taken(operation, { ...ack, answer })), false, `${operation} answered ${answer}`);
    strictEqual(accepts(taken(operation, { ...ack, batches: [4, 4] })), false, `${operation} repeating a batch`);
    strictEqual(accepts(taken(operation, { ...ack, batches: [0] })), false, `${operation} batch 0`);
    strictEqual(accepts(taken(operation, { ...ack, generation: 0 })), false, `${operation} generation 0`);
  }
});

test('a release or a notice acknowledgement keeps only its operational acknowledgement, a refusal only its refused acknowledgement', () => {
  for (const operation of ['release', 'acknowledgement']) {
    strictEqual(accepts(taken(operation, operational(operation))), true, operation);
    strictEqual(accepts(taken(operation, operational(operation==='release'?'acknowledgement':'release'))), false, 'wrong done for '+operation);
    strictEqual(accepts(taken(operation, receipt('operational'))), false, 'ledger receipt');
    strictEqual(accepts(taken(operation, acknowledgement(receipt('wrote')))), false, 'written acknowledgement');
    strictEqual(accepts(taken(operation, refused)), false, 'taken on refusal');
  }
  for (const operation of Object.keys(OWN)) {
    const candidate = item(OWN[operation]!, operation, { state: 'refused', receipt: refused });
    strictEqual(accepts(candidate), true, operation);
    strictEqual(accepts({...candidate,receipt:receipt('refused')}),false,'ledger receipt');
    strictEqual(accepts({...candidate,receipt:acknowledgement(receipt('wrote'))}),false,'written acknowledgement');
    strictEqual(accepts({...candidate,receipt:operational(operation)}),false,'operational acknowledgement');
  }
});

test('a taken tap alone, settled by its step (M3), keeps no ledger receipt and is not held to the acknowledgement', () => {
  const tap = (kept: unknown) => ({ ...item('relay', 'message', { state: 'taken', receipt: kept }), payload: { text: '', declares: { tap: 'leave' } } });
  strictEqual(accepts(tap(receipt('wrote'))), false, 'the ledger receipt');
  strictEqual(accepts(tap(refused)),false,'taken tap on refusal');
  strictEqual(accepts(tap(operational('release'))),false,'taken tap on operational acknowledgement');
  for (const f of ['kind', 'position', 'as_of'] as const) strictEqual(accepts(tap({ [f]: receipt('wrote')[f] })), false, f);
  strictEqual(accepts(tap(acknowledgement(receipt('wrote')))), true, 'an acknowledgement');
  // Words with a tap run no step: the acknowledgement is owed.
  const worded = { ...item('relay', 'message', { state: 'taken', receipt: receipt('wrote') }), payload: { text: 'I leave.', declares: { tap: 'leave' } } };
  strictEqual(accepts(worded), false, 'words and a tap keeping the ledger receipt');
  strictEqual(accepts({ ...worded, receipt: acknowledgement(receipt('wrote')) }), true, 'words and a tap keeping the acknowledgement');
});
