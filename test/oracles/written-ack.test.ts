// M1.AMWo: self-tests of the written-acknowledgement oracle. These exercise the oracle on
// hand-written inputs and deliberately broken derivations; they say nothing about an engine.
// M1.12 and M1.13b bind it to their actual receipts, stores and sent bytes.
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { test } from 'node:test';
import { SchemaSet } from '../../src/core/schema.ts';
import { PIN as SENDER_ACK_PIN, pinned as senderAck } from './sender-ack-vectors.ts';
import {
  acknowledge, ADOPTED, adoptedBundle, pinned, shared, auditAnswers, auditBytes, auditDisplay, broken, canonical, cases, expectedDisplay, later, LEDGER_FIELDS,
  type Acknowledgement, type DeviceTrace,
} from './written-ack-vectors.ts';

const schemas = new SchemaSet(adoptedBundle);
const WROTE = 'urn:atra:zero:crash:reply:wrote';

test('the oracle is pinned to the adoption of M1.AMW', () => {
  strictEqual(pinned.source.commit, ADOPTED);
  strictEqual(adoptedBundle.source.commit, ADOPTED);
  deepStrictEqual(Object.keys(pinned.schemas).sort(), ['urn:atra:zero:crash:outbox-item', WROTE]);
  ok(adoptedBundle.schemas[WROTE], 'crash:reply:wrote is in the bundle');
  if (shared.source.commit === ADOPTED) {
    // Once the shared bundle moves, the pinned schemas must be exactly its own.
    for (const [id, schema] of Object.entries(pinned.schemas)) deepStrictEqual(shared.schemas[id], schema, id);
  } else if (shared.source.commit === SENDER_ACK_PIN || shared.source.commit === '22559e4eeadcad3ca38385093352e64e3a9712e3' ||
      shared.source.commit === '6469e18de03183f45d0d61e1d8ca97b1d8b93919' ||
      shared.source.commit === 'be723ba6a41d1ba384fd677bfc1652a210d27024') {
    // M1.AMXs: the shared bundle is at M1.AMX's adoption (a0745d9), which leaves crash:reply:wrote as M1.AMW
    // adopted it and supersedes crash:outbox-item; that one is held to M1.AMXo's pinned overlay instead.
    // Later changes to book:fiction-time, crash:notice and the copy fields in crash:record:store leave these comparisons intact.
    deepStrictEqual(shared.schemas[WROTE], pinned.schemas[WROTE], WROTE);
    deepStrictEqual(shared.schemas['urn:atra:zero:crash:outbox-item'], senderAck.schemas['urn:atra:zero:crash:outbox-item']);
    for (const [id, schema] of Object.entries(senderAck.schemas)) deepStrictEqual(shared.schemas[id], schema, id);
  } else {
    // Until then the shared bundle is the base the pinned schemas were taken against.
    strictEqual(shared.source.commit, pinned.source.base);
    strictEqual(shared.schemas[WROTE], undefined);
    ok(JSON.stringify(shared.schemas['urn:atra:zero:crash:outbox-item']) !== JSON.stringify(pinned.schemas['urn:atra:zero:crash:outbox-item']));
  }
});

test('each derivation equals its handwritten acknowledgement, and is a valid crash:reply:wrote', () => {
  for (const c of cases) {
    deepStrictEqual(acknowledge(c.receipt, c.history, c.reader), c.expected, `${c.id}: ${c.why}`);
    strictEqual(schemas.validate(WROTE, c.expected).valid, true, c.id);
  }
  ok(cases.some((c) => c.expected.batches.length === 0) && cases.some((c) => c.expected.batches.length > 0));
});

test('the bytes are canonical and depend on nothing of the ledger but token, generation and batches', () => {
  for (const c of cases) {
    const moved = { ...c.receipt, position: { commit: c.receipt.position.commit + 40, at: c.receipt.as_of + 90, n: 3 }, as_of: c.receipt.as_of + 90 };
    strictEqual(canonical(acknowledge(moved, c.history, c.reader)), canonical(c.expected), `${c.id}: position and as_of change nothing`);
    const bytes = canonical(c.expected);
    deepStrictEqual(auditBytes(c.id, bytes, c.expected), []);
    strictEqual(bytes, `{"answer":"wrote","batches":${JSON.stringify(c.expected.batches)},"generation":${c.expected.generation},"token":${JSON.stringify(c.expected.token)}}`);
  }
});

test('each deliberately broken derivation is refused by at least one vector', () => {
  for (const [name, derive] of Object.entries(broken)) {
    const caught = cases.filter((c) => canonical(derive(c.receipt, c.history, c.reader, c.id)) !== canonical(c.expected));
    ok(caught.length > 0, `${name} passes every vector`);
  }
  // The later views really do differ: a current-view engine would be caught there.
  for (const id of Object.keys(later)) {
    const c = cases.find((x) => x.id === id)!;
    ok(canonical(broken['the current view']!(c.receipt, c.history, c.reader, id)) !== canonical(c.expected), id);
  }
});

const c0 = cases.find((c) => c.id === 'correction-mixed-batches')!;
const good = canonical(c0.expected);

test('the byte audit refuses disclosure, reordering and every non-canonical form', () => {
  const ack = c0.expected as Acknowledgement & Record<string, unknown>;
  const mutants: Record<string, string> = {
    'ledger position': canonical({ ...ack, position: c0.receipt.position }),
    'as_of': canonical({ ...ack, as_of: c0.receipt.as_of }),
    'kind': canonical({ ...ack, kind: 'receipt' }),
    'every owned batch': canonical({ ...ack, batches: c0.receipt.batches }),
    'a permitted batch missing': canonical({ ...ack, batches: [23] }),
    'reordered batches': canonical({ ...ack, batches: [25, 23] }),
    'wrong generation': canonical({ ...ack, generation: 2 }),
    'wrong token': canonical({ ...ack, token: 'steward-p05-00000099' }),
    'pretty printed': JSON.stringify(ack, null, 1),
    'key order': JSON.stringify({ token: ack.token, generation: ack.generation, answer: ack.answer, batches: ack.batches }),
    'trailing space': good + ' ',
  };
  for (const [name, bytes] of Object.entries(mutants)) ok(auditBytes(name, bytes, c0.expected).length > 0, name);
  for (const f of LEDGER_FIELDS) ok(auditBytes(f, canonical({ ...ack, [f]: 1 }), c0.expected).some((m) => m.includes(f)), f);
  // A schema check alone would not see the extra batch: the oracle must.
  strictEqual(schemas.validate(WROTE, JSON.parse(mutants['every owned batch']!)).valid, true);
});

test('the first answer, every resend and every status answer carry the same bytes', () => {
  deepStrictEqual(auditAnswers('ok', { first: good, resends: [good, good], status: [good] }, c0.expected), []);
  const other = canonical({ ...c0.expected, batches: [23] });
  ok(auditAnswers('resend', { first: good, resends: [other], status: [good] }, c0.expected).some((m) => m.includes('resend 1')));
  ok(auditAnswers('status', { first: good, resends: [good], status: [other] }, c0.expected).some((m) => m.includes('status answer 1')));
  ok(auditAnswers('none', { first: good, resends: [], status: [] }, c0.expected).length === 2);
  const s = cases.find((c) => c.id === 'session-second-generation')!;
  const sb = canonical(s.expected);
  deepStrictEqual(auditAnswers('session', { first: sb, resends: [sb], status: [sb], anchor: { durableAt: 26, answeredAfter: 26 } }, s.expected, true), []);
  ok(auditAnswers('early', { first: sb, resends: [sb], status: [sb], anchor: { durableAt: 27, answeredAfter: 26 } }, s.expected, true).some((m) => m.includes('anchor')));
  ok(auditAnswers('unobserved', { first: sb, resends: [sb], status: [sb] }, s.expected, true).some((m) => m.includes('anchor')));
});

const kept = c0.expected; // names batches 23 and 25

test('the device clears an item only on its events or a completed catch-up', () => {
  const traces: readonly (Omit<DeviceTrace, 'shown' | 'initially'> & { readonly owed: readonly ('pending' | 'cleared')[] })[] = [
    { kept, steps: [{ kind: 'event', batch: 23 }, { kind: 'event', batch: 25 }], owed: ['pending', 'cleared'] },
    { kept, steps: [{ kind: 'event', batch: 23 }, { kind: 'page', catchUp: 1, watermark: 30, last: true }], owed: ['pending', 'cleared'] },
    { kept, steps: [{ kind: 'page', catchUp: 1, watermark: 24, last: true }, { kind: 'page', catchUp: 2, watermark: 25, last: true }], owed: ['pending', 'cleared'] },
    // An unfinished catch-up proves nothing: killed after its first page, then caught up again.
    { kept, steps: [{ kind: 'page', catchUp: 1, watermark: 30, last: false }, { kind: 'killed' }, { kind: 'page', catchUp: 2, watermark: 30, last: false }, { kind: 'page', catchUp: 2, watermark: 30, last: true }], owed: ['pending', 'pending', 'pending', 'cleared'] },
    // A lost page breaks its catch-up even if its last page arrives.
    { kept, steps: [{ kind: 'page', catchUp: 1, watermark: 30, last: false }, { kind: 'lost', catchUp: 1 }, { kind: 'page', catchUp: 1, watermark: 30, last: true }], owed: ['pending', 'pending', 'pending'] },
    // Withheld at first release: no event ever comes; a completed catch-up clears it alike.
    { kept: { ...kept, batches: [23] }, steps: [{ kind: 'page', catchUp: 1, watermark: 23, last: true }], owed: ['cleared'] },
  ];
  for (const [i, t] of traces.entries()) {
    const want = expectedDisplay(t);
    strictEqual(want.initially, 'pending', `trace ${i}`);
    deepStrictEqual(want.shown, t.owed, `trace ${i}`);
    deepStrictEqual(auditDisplay(`trace ${i}`, { ...t, initially: 'pending', shown: t.owed }), []);
  }
  // An acknowledgement naming no batch is settled at once.
  deepStrictEqual(expectedDisplay({ kept: { ...kept, batches: [] }, steps: [] }), { initially: 'cleared', shown: [] });
  ok(auditDisplay('held', { kept: { ...kept, batches: [] }, steps: [], initially: 'pending', shown: [] }).length > 0);
});

test('the display audit refuses an item cleared early or kept pending too long', () => {
  const unfinished: DeviceTrace = { kept, initially: 'pending', steps: [{ kind: 'page', catchUp: 1, watermark: 30, last: false }, { kind: 'killed' }], shown: ['cleared', 'cleared'] };
  ok(auditDisplay('unfinished', unfinished).length > 0);
  const partial: DeviceTrace = { kept, initially: 'pending', steps: [{ kind: 'event', batch: 23 }], shown: ['cleared'] };
  ok(auditDisplay('partial', partial).length > 0);
  const short: DeviceTrace = { kept, initially: 'pending', steps: [{ kind: 'page', catchUp: 1, watermark: 24, last: true }], shown: ['cleared'] };
  ok(auditDisplay('watermark short of 25', short).length > 0);
  const stuck: DeviceTrace = { kept, initially: 'pending', steps: [{ kind: 'page', catchUp: 1, watermark: 25, last: true }], shown: ['pending'] };
  ok(auditDisplay('stuck', stuck).length > 0);
  ok(auditDisplay('missing', { ...stuck, shown: [] }).length > 0);
});

test('a restore that discards the batch returns the item; one whose copy holds it catches up in the restored generation', () => {
  const discard = expectedDisplay({ kept, steps: [{ kind: 'page', catchUp: 1, watermark: 30, last: false }, { kind: 'restore', holds: false }, { kind: 'page', catchUp: 2, watermark: 30, last: true }] });
  deepStrictEqual(discard.shown, ['pending', 'returned', 'returned']);
  const holds = expectedDisplay({ kept, steps: [{ kind: 'page', catchUp: 1, watermark: 30, last: false }, { kind: 'restore', holds: true }, { kind: 'page', catchUp: 1, watermark: 30, last: true }, { kind: 'page', catchUp: 2, watermark: 30, last: true }] });
  deepStrictEqual(holds.shown, ['pending', 'pending', 'pending', 'cleared'], 'a catch-up begun before the restore proves nothing after it');
  ok(auditDisplay('kept after discard', { kept, initially: 'pending', steps: [{ kind: 'restore', holds: false }], shown: ['pending'] }).length > 0);
  ok(auditDisplay('returned though held', { kept, initially: 'pending', steps: [{ kind: 'restore', holds: true }], shown: ['returned'] }).length > 0);
  // Its bytes are the same after a restore whose copy holds the receipt.
  deepStrictEqual(auditAnswers('restored', { first: good, resends: [good], status: [good], afterRestore: [good] }, c0.expected), []);
  ok(auditAnswers('rederived', { first: good, resends: [good], status: [good], afterRestore: [canonical({ ...c0.expected, batches: [23] })] }, c0.expected).some((m) => m.includes('restore')));
});

test('the acknowledgement reaches its own sender and nobody else', () => {
  deepStrictEqual(auditAnswers('own', { first: good, resends: [good], status: [good], sender: 'steward', reached: ['steward', 'steward'] }, c0.expected), []);
  for (const other of ['relay:veit', 'narrator', 'relay:lienhart'])
    ok(auditAnswers(other, { first: good, resends: [good], status: [good], sender: 'steward', reached: ['steward', other] }, c0.expected).some((m) => m.includes('another party')), other);
});

// M1.AMWoa: independently stated expectations for the current-generation boundary.
test('restored projection and catch-up identity: handwritten display controls', () => {
  type Control = {
    readonly id: string; readonly batches: readonly number[];
    readonly stream?: DeviceTrace['stream']; readonly readGeneration?: number;
    readonly steps: DeviceTrace['steps']; readonly owed: DeviceTrace['shown'];
  };
  const controls: readonly Control[] = [
    {
      "id": "applied before a held restore: rebuild",
      "batches": [
        23
      ],
      "steps": [
        {
          "kind": "event",
          "batch": 23
        },
        {
          "kind": "restore",
          "holds": true,
          "generation": 3
        },
        {
          "kind": "event",
          "batch": 23,
          "generation": 1
        },
        {
          "kind": "event",
          "batch": 23,
          "generation": 3
        }
      ],
      "owed": [
        "cleared",
        "pending",
        "pending",
        "cleared"
      ]
    },
    {
      "id": "completed old catch-up is not evidence in the restored generation",
      "batches": [
        23
      ],
      "steps": [
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 25,
          "last": true
        },
        {
          "kind": "restore",
          "holds": true,
          "generation": 4
        },
        {
          "kind": "page",
          "catchUp": 2,
          "watermark": 25,
          "last": true,
          "generation": 1
        },
        {
          "kind": "page",
          "catchUp": 3,
          "watermark": 23,
          "last": true,
          "generation": 4
        }
      ],
      "owed": [
        "cleared",
        "pending",
        "pending",
        "cleared"
      ]
    },
    {
      "id": "two restores: no evidence from either discarded projection",
      "batches": [
        23
      ],
      "steps": [
        {
          "kind": "event",
          "batch": 23
        },
        {
          "kind": "restore",
          "holds": true,
          "generation": 3
        },
        {
          "kind": "event",
          "batch": 23,
          "generation": 3
        },
        {
          "kind": "restore",
          "holds": true,
          "generation": 8
        },
        {
          "kind": "event",
          "batch": 23,
          "generation": 3
        },
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 30,
          "last": true,
          "generation": 1
        },
        {
          "kind": "page",
          "catchUp": 2,
          "watermark": 23,
          "last": true,
          "generation": 8
        }
      ],
      "owed": [
        "cleared",
        "pending",
        "cleared",
        "pending",
        "pending",
        "pending",
        "cleared"
      ]
    },
    {
      "id": "still-kept cleared item discarded by restore",
      "batches": [
        23
      ],
      "steps": [
        {
          "kind": "event",
          "batch": 23
        },
        {
          "kind": "restore",
          "holds": false,
          "generation": 3
        },
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 30,
          "last": true
        }
      ],
      "owed": [
        "cleared",
        "returned",
        "returned"
      ]
    },
    {
      "id": "no permitted batches, held across restore",
      "batches": [],
      "steps": [
        {
          "kind": "restore",
          "holds": true,
          "generation": 4
        }
      ],
      "owed": [
        "cleared"
      ]
    },
    {
      "id": "no permitted batches, admission discarded",
      "batches": [],
      "steps": [
        {
          "kind": "restore",
          "holds": false,
          "generation": 4
        }
      ],
      "owed": [
        "returned"
      ]
    },
    {
      "id": "acknowledgement admitted earlier than current reader generation",
      "batches": [
        23
      ],
      "readGeneration": 7,
      "steps": [
        {
          "kind": "event",
          "batch": 23,
          "generation": 1
        },
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 30,
          "last": true,
          "generation": 1
        },
        {
          "kind": "event",
          "batch": 23,
          "generation": 7
        }
      ],
      "owed": [
        "pending",
        "pending",
        "cleared"
      ]
    },
    {
      "id": "wrong stream does not settle, own stream does",
      "batches": [
        23
      ],
      "stream": "asides",
      "steps": [
        {
          "kind": "event",
          "batch": 23,
          "stream": "book"
        },
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 30,
          "last": true,
          "stream": "steward"
        },
        {
          "kind": "event",
          "batch": 23,
          "stream": "asides"
        }
      ],
      "owed": [
        "pending",
        "pending",
        "cleared"
      ]
    },
    {
      "id": "interleaved independent streams do not complete or abandon each other",
      "batches": [
        23
      ],
      "stream": "steward",
      "steps": [
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 25,
          "last": false,
          "stream": "steward"
        },
        {
          "kind": "page",
          "catchUp": 2,
          "watermark": 30,
          "last": true,
          "stream": "book"
        },
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 25,
          "last": true,
          "stream": "steward"
        }
      ],
      "owed": [
        "pending",
        "pending",
        "cleared"
      ]
    },
    {
      "id": "continuation changes stream, then returns: invalid sequence stays abandoned",
      "batches": [
        23
      ],
      "stream": "book",
      "steps": [
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 25,
          "last": false,
          "stream": "asides"
        },
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 25,
          "last": true,
          "stream": "book"
        },
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 25,
          "last": true,
          "stream": "asides"
        },
        {
          "kind": "page",
          "catchUp": 2,
          "watermark": 25,
          "last": true,
          "stream": "book"
        }
      ],
      "owed": [
        "pending",
        "pending",
        "pending",
        "cleared"
      ]
    },
    {
      "id": "continuation changes generation, then returns: invalid sequence stays abandoned",
      "batches": [
        23
      ],
      "readGeneration": 3,
      "steps": [
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 25,
          "last": false,
          "generation": 3
        },
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 25,
          "last": true,
          "generation": 1
        },
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 25,
          "last": true,
          "generation": 3
        },
        {
          "kind": "page",
          "catchUp": 2,
          "watermark": 25,
          "last": true,
          "generation": 3
        }
      ],
      "owed": [
        "pending",
        "pending",
        "pending",
        "cleared"
      ]
    },
    {
      "id": "continuation cannot change its fixed watermark",
      "batches": [
        23
      ],
      "steps": [
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 22,
          "last": false
        },
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 25,
          "last": true
        },
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 22,
          "last": true
        },
        {
          "kind": "page",
          "catchUp": 2,
          "watermark": 25,
          "last": false
        },
        {
          "kind": "page",
          "catchUp": 2,
          "watermark": 25,
          "last": true
        }
      ],
      "owed": [
        "pending",
        "pending",
        "pending",
        "pending",
        "cleared"
      ]
    },
    {
      "id": "old catch-up started before restore cannot finish after it",
      "batches": [
        23
      ],
      "steps": [
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 25,
          "last": false
        },
        {
          "kind": "restore",
          "holds": true,
          "generation": 3
        },
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 25,
          "last": true,
          "generation": 3
        },
        {
          "kind": "page",
          "catchUp": 2,
          "watermark": 25,
          "last": true,
          "generation": 3
        }
      ],
      "owed": [
        "pending",
        "pending",
        "pending",
        "cleared"
      ]
    },
    {
      "id": "ordinary kill abandons incomplete catch-up but not committed event",
      "batches": [
        23,
        25
      ],
      "steps": [
        {
          "kind": "event",
          "batch": 23
        },
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 30,
          "last": false
        },
        {
          "kind": "killed"
        },
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 30,
          "last": true
        },
        {
          "kind": "event",
          "batch": 25
        }
      ],
      "owed": [
        "pending",
        "pending",
        "pending",
        "pending",
        "cleared"
      ]
    },
    {
      "id": "restore resets even partially reconciled acknowledgement",
      "batches": [
        23,
        25
      ],
      "steps": [
        {
          "kind": "event",
          "batch": 23
        },
        {
          "kind": "restore",
          "holds": true,
          "generation": 3
        },
        {
          "kind": "event",
          "batch": 25,
          "generation": 3
        },
        {
          "kind": "event",
          "batch": 23,
          "generation": 3
        }
      ],
      "owed": [
        "pending",
        "pending",
        "pending",
        "cleared"
      ]
    },
    {
      "id": "a short complete watermark proves only its own range",
      "batches": [
        23,
        25
      ],
      "steps": [
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 23,
          "last": true
        },
        {
          "kind": "page",
          "catchUp": 2,
          "watermark": 24,
          "last": true
        },
        {
          "kind": "page",
          "catchUp": 3,
          "watermark": 25,
          "last": true
        }
      ],
      "owed": [
        "pending",
        "pending",
        "cleared"
      ]
    },
    {
      "id": "applied in applicable generation",
      "batches": [
        23
      ],
      "stream": "steward",
      "readGeneration": 4,
      "steps": [
        {
          "kind": "event",
          "batch": 23,
          "stream": "steward",
          "generation": 4
        }
      ],
      "owed": [
        "cleared"
      ]
    },
    {
      "id": "withheld but applicable catch-up completes",
      "batches": [
        23
      ],
      "stream": "steward",
      "readGeneration": 4,
      "steps": [
        {
          "kind": "page",
          "catchUp": 1,
          "watermark": 23,
          "last": true,
          "stream": "steward",
          "generation": 4
        }
      ],
      "owed": [
        "cleared"
      ]
    }
  ];
  for (const c of controls) {
    const ack = { ...kept, generation: 1, batches: c.batches };
    const initially = c.batches.length === 0 ? 'cleared' : 'pending';
    const trace: DeviceTrace = {
      kept: ack, steps: c.steps, initially, shown: c.owed,
      ...(c.stream === undefined ? {} : { stream: c.stream }),
      ...(c.readGeneration === undefined ? {} : { readGeneration: c.readGeneration }),
    };
    const before = canonical(ack);
    deepStrictEqual(expectedDisplay(trace), { initially, shown: c.owed }, c.id);
    deepStrictEqual(auditDisplay(c.id, trace), [], c.id);
    // Adversarial observed displays: premature clearing (including stale evidence),
    // leaving a completed item pending, or not returning an item lost in a restore.
    for (let i = 0; i < c.owed.length; i++) {
      const wrong = [...c.owed];
      wrong[i] = wrong[i] === 'pending' ? 'cleared' : 'pending';
      ok(auditDisplay(c.id, { ...trace, shown: wrong }).length > 0, c.id + ' mutation ' + i);
    }
    strictEqual(canonical(ack), before, c.id + ': historical acknowledgement unchanged');
  }
});
