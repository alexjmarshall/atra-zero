// Which operations each sender's outbox may hold (Part 8, section 6 and its
// `crash:outbox-item`, as the designer ruled in #26). The table below is written from
// the specification's section 29, not read from the schema or the engine, and both are
// held to it.
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkOperation } from '../../src/core/outbox.ts';
import type { Party, Sender } from '../../src/core/ports/transport.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

const bundle = JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle;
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

const receipt = (answer: 'wrote' | 'refused') => ({
  position: { commit: 3, at: 4, n: 1 },
  kind: 'receipt',
  token: 'table-alex-00001042',
  generation: 1,
  as_of: 4,
  answer,
  ...(answer === 'wrote' ? { batches: [4] } : { reply: { refused: [{ code: 'bad-option', path: '/tap', stands_if: 'It is among his answers.' }] } }),
});

/** An item in each state, lawful but for its sender and operation. */
const STATES: readonly Readonly<Record<string, unknown>>[] = [
  { state: 'queued' },
  { state: 'pending' },
  { state: 'taken', receipt: receipt('wrote') },
  { state: 'refused', receipt: receipt('refused') },
  { state: 'returned' },
];

const item = (party: Party, operation: unknown, state: Readonly<Record<string, unknown>>): Record<string, unknown> => ({
  sender: SENDERS[party],
  generation: 1,
  seq: 1,
  token: 'table-alex-00001042',
  operation,
  payload: { text: 'Can I see the door?' },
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
      for (const state of STATES) {
        strictEqual(accepts(item(party, operation, state)), expected, `${party}, ${operation}, ${String(state.state)}`);
        if (expected) held++;
      }
    }
  }
  strictEqual(held, 7 * STATES.length);
});

test('an item without an operation is refused, whoever sends it and whatever its state', () => {
  for (const party of PARTIES) {
    for (const state of STATES) {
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
