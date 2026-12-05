// The shared trace audit (request-trace.ts) on Sol's round 1 packet (reviews/M1.10o-r1-sol.md, *Reproducible
// packet*), built here exactly as that review describes it: the malformed message, the message behind it and the
// corrected one, each sent, committed, answered and made final. The lawful traces must pass; every mutant, each
// keeping the store's inventory and the device's final items, must be refused.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { auditOutbox, auditRequests, type Answer, type DeviceItem, type Event, type Expected, type Rec } from './request-trace.ts';

const texts = ['I say "Good day', 'I leave the shop.', 'I say "Good day."'];
const tokens = ['tok-unclosed-quote04', 'tok-leave-shop-00002', 'tok-closed-quote0005'];
const REFUSED: Answer = { answer: 'refused', refusals: [{ code: 'quotation-malformed', path: '/text/6', fix: 'close the quotation opened here' }] };
const WROTE: Answer = { answer: 'wrote', body: 'said' };

const expected: Expected[] = tokens.map((token, i) => ({
  token, sender: 'lienhart', operation: 'message', payload: JSON.stringify({ text: texts[i] }),
  reply: i === 0 ? REFUSED : WROTE, owned: i === 0 ? [] : ['said'], atomic: true, deliverable: i > 0,
}));

function baseline(): { trace: Event[]; outbox: DeviceItem[] } {
  const trace: Event[] = [];
  const outbox: DeviceItem[] = [];
  expected.forEach((x, i) => {
    const entry: Rec[] = i > 0 ? [{ r: 'entry', id: `entry${i}`, kind: 'said', token: x.token }] : [];
    trace.push({ e: 'send', from: 'lienhart', token: x.token, operation: x.operation, payload: x.payload });
    trace.push({ e: 'commit', records: [
      { r: 'admission', token: x.token, sender: 'lienhart', operation: x.operation, payload: x.payload },
      ...entry,
      { r: 'receipt', id: `receipt${i}`, token: x.token, reply: x.reply, names: i > 0 ? [`entry${i}`] : [] },
    ] });
    trace.push({ e: 'reply', to: 'lienhart', token: x.token, receiptId: `receipt${i}`, reply: x.reply });
    const state = i === 0 ? 'refused' : 'taken';
    trace.push({ e: 'final', token: x.token, state, receiptId: `receipt${i}`, receipt: x.reply });
    outbox.push({ seq: i + 1, token: x.token, operation: x.operation, payload: x.payload, state, receiptId: `receipt${i}`, receipt: x.reply });
  });
  return { trace, outbox };
}

const audit = (o: { trace: readonly Event[]; outbox: readonly DeviceItem[] }) => [...auditRequests(o.trace, expected), ...auditOutbox(o.trace, expected, o.outbox)];
const commitAt = (t: Event[], i: number) => t[i] as Extract<Event, { e: 'commit' }>;
const withRecords = (t: Event[], i: number, f: (r: readonly Rec[]) => Rec[]) => t.map((e, j) => (j === i ? { ...commitAt(t, i), records: f(commitAt(t, i).records) } : e));

test('the packet\'s lawful traces pass: the baseline, and an own answered status question in place of a reply', () => {
  deepStrictEqual(audit(baseline()), []);
  const b = baseline();
  b.trace[2] = { e: 'question', from: 'lienhart', token: tokens[0]!, answer: 'answered', receiptId: 'receipt0', reply: REFUSED };
  deepStrictEqual(audit(b), []);
  // A lost reply, recovered by an own status question, is lawful too.
  const c = baseline();
  c.trace.splice(2, 1, { e: 'reply', to: 'lienhart', token: tokens[0]!, receiptId: 'receipt0', reply: REFUSED, lost: true },
    { e: 'question', from: 'lienhart', token: tokens[0]!, answer: 'answered', receiptId: 'receipt0', reply: REFUSED });
  deepStrictEqual(audit(c), []);
});

const mutants: readonly [string, (t: Event[], o: DeviceItem[]) => { trace: Event[]; outbox: DeviceItem[] }][] = [
  // Sol's round 1 packet.
  ['the reply moved before the commit (the packet\'s caught control)', (t, o) => { const r = t.splice(2, 1)[0]!; t.splice(1, 0, r); return { trace: t, outbox: o }; }],
  ['F1: the refusal\'s reply sent to Barbara', (t, o) => ({ trace: t.map((e, i) => (i === 2 && e.e === 'reply' ? { ...e, to: 'barbara' } : e)), outbox: o })],
  ['F1: the refusal answered to Barbara\'s status question', (t, o) => { t[2] = { e: 'question', from: 'barbara', token: tokens[0]!, answer: 'answered', receiptId: 'receipt0', reply: REFUSED }; return { trace: t, outbox: o }; }],
  ['F2: the only reply lost', (t, o) => ({ trace: t.map((e, i) => (i === 2 && e.e === 'reply' ? { ...e, lost: true } : e)), outbox: o })],
  ['F2: the reply removed', (t, o) => { t.splice(2, 1); return { trace: t, outbox: o }; }],
  ['F3: a foreign-token said entry in the refusal\'s commit', (t, o) => ({ trace: withRecords(t, 1, (r) => [...r, { r: 'entry', id: 'foreign', kind: 'said', token: 'unexpected-token' }]), outbox: o })],
  ['F3: an unowned said entry in the refusal\'s commit', (t, o) => ({ trace: withRecords(t, 1, (r) => [...r, { r: 'entry', id: 'unowned', kind: 'said' }]), outbox: o })],
  ['F3: the corrected message\'s receipt naming the leave message\'s entry too', (t, o) => ({
    trace: withRecords(t, 9, (r) => r.map((x) => (x.r === 'receipt' ? { ...x, names: [...x.names, 'entry1'] } : x))), outbox: o,
  })],
  ['F2: the second item admitted before it was sent', (t, o) => { const [a, b] = [t[4]!, t[5]!]; t[4] = b; t[5] = a; return { trace: t, outbox: o }; }],
  // Further controls Sol's findings ask for.
  ['F2: equal-valued receipts swapped between the two taken items, device and final', (t, o) => ({
    trace: t.map((e) => (e.e === 'final' && e.token === tokens[1] ? { ...e, receiptId: 'receipt2' } : e.e === 'final' && e.token === tokens[2] ? { ...e, receiptId: 'receipt1' } : e)),
    outbox: o.map((d) => (d.token === tokens[1] ? { ...d, receiptId: 'receipt2' } : d.token === tokens[2] ? { ...d, receiptId: 'receipt1' } : d)),
  })],
  ['F2: the device holding another item\'s equal-valued receipt', (t, o) => ({ trace: t, outbox: o.map((d) => (d.token === tokens[1] ? { ...d, receiptId: 'receipt2' } : d)) })],
  ['F2: a reply carrying another item\'s equal-valued receipt', (t, o) => ({ trace: t.map((e, i) => (i === 6 && e.e === 'reply' ? { ...e, receiptId: 'receipt2' } : e)), outbox: o })],
  ['F1: the refusal\'s reply sent to the preparer, and lost', (t, o) => { t.splice(3, 0, { e: 'reply', to: 'preparer', token: tokens[0]!, receiptId: 'receipt0', reply: REFUSED, lost: true }); return { trace: t, outbox: o }; }],
  ['F1: the refusal delivered to the narrator', (t, o) => { t.splice(3, 0, { e: 'deliver', token: tokens[0]!, to: 'narrator' }); return { trace: t, outbox: o }; }],
  ['F1: Barbara\'s status question told the request is open', (t, o) => { t.splice(1, 0, { e: 'send', from: 'lienhart', token: tokens[0]!, operation: 'message', payload: expected[0]!.payload }); t.splice(3, 0, { e: 'question', from: 'barbara', token: tokens[0]!, answer: 'answered', receiptId: 'receipt0', reply: REFUSED }); return { trace: t, outbox: o }; }],
  ['F1: the steward\'s status question answered for Lienhart\'s token', (t, o) => { t.splice(3, 0, { e: 'question', from: 'steward', token: tokens[1]!, answer: 'open' }); return { trace: t, outbox: o }; }],
  ['F3: a foreign-token said entry in a wrote commit', (t, o) => ({ trace: withRecords(t, 5, (r) => [...r, { r: 'entry', id: 'foreign', kind: 'said', token: 'unexpected-token' }]), outbox: o })],
  ['F3: an unowned said entry in a wrote commit', (t, o) => ({ trace: withRecords(t, 5, (r) => [...r, { r: 'entry', id: 'unowned', kind: 'said' }]), outbox: o })],
  ['F3: a wrote receipt naming a wrong entry in place of its own', (t, o) => ({
    trace: withRecords(t, 9, (r) => r.map((x) => (x.r === 'receipt' ? { ...x, names: ['entry1'] } : x))), outbox: o,
  })],
  ['F3: an orphan ledger record owned by an unexpected token', (t, o) => ({ trace: [...t, { e: 'commit', records: [{ r: 'ledger', id: 'orphan', kind: 'wait', token: 'unexpected-token' }] }], outbox: o })],
];

for (const [name, mutate] of mutants) {
  test(`the audit refuses the packet's mutant: ${name}`, () => {
    const b = baseline();
    const broken = mutate(b.trace, b.outbox);
    ok(audit(broken).length > 0, name);
  });
}

// claude-a's round 2 finding: the token is on a batch's first entry alone (Part 8, section 5; Part 1, section 2), so
// a request's own multi-entry batch is lawful, its later entries carrying their batch's first entry, not a token.
const memoryOf = (batch: string): Rec => ({ r: 'entry', id: 'entry1-memory', kind: 'memory', batch });

test("a request's own batch of several entries passes: its later entries belong to its first entry's token", () => {
  const b = baseline();
  const trace = withRecords(b.trace, 5, (r) => [...r.slice(0, 2), memoryOf('entry1'), ...r.slice(2)]);
  // The memory is the request's own, though only the batch's first entry carries the token and the receipt names it.
  const withMemory = expected.map((x, i) => (i === 1 ? { ...x, owned: ['said', 'memory'] } : x));
  deepStrictEqual([...auditRequests(trace, withMemory), ...auditOutbox(trace, withMemory, b.outbox)], []);
  ok(auditRequests(trace, expected).some((p) => p.includes('owns [memory,said]')));
});

const batchMutants: readonly [string, (t: Event[]) => Event[]][] = [
  ['a later entry naming a first entry its commit lacks', (t) => withRecords(t, 5, (r) => [...r, memoryOf('entry9')])],
  ['a foreign-token batch, first entry and later one, beside the request\'s', (t) => withRecords(t, 5, (r) => [...r, { r: 'entry', id: 'foreign', kind: 'said', token: 'unexpected-token' }, { r: 'entry', id: 'foreign-memory', kind: 'memory', batch: 'foreign' }])],
  ['an unowned batch, first entry and later one, beside the request\'s', (t) => withRecords(t, 5, (r) => [...r, { r: 'entry', id: 'unowned', kind: 'said' }, { r: 'entry', id: 'unowned-memory', kind: 'memory', batch: 'unowned' }])],
  ['a later entry of the request\'s batch in its refusal\'s commit', (t) => withRecords(t, 1, (r) => [...r, memoryOf('entry1')])],
];

for (const [name, mutate] of batchMutants) {
  test(`the audit refuses a batch mutant: ${name}`, () => {
    const b = baseline();
    ok(audit({ trace: mutate(b.trace), outbox: b.outbox }).length > 0, name);
  });
}

// claude-a's round 2 note N1: a commit keeps one batch (Part 8, section 18, S2), so a `next`'s stage commit, neither
// its admission's nor its receipt's, holds no batch of anyone else's either.
test("a next's stage commit holds no other batch beside the stage", () => {
  const tok = 'tok-next-request-001';
  const wrote: Answer = { answer: 'wrote', body: 'next:run,turn,end' };
  const x: Expected = { token: tok, sender: 'steward', operation: 'next', payload: '{}', reply: wrote, owned: ['run', 'turn', 'end'], receiptWith: 'end', deliverable: true };
  const t = (mid: Rec[]): Event[] => [
    { e: 'send', from: 'steward', token: tok, operation: 'next', payload: '{}' },
    { e: 'commit', records: [{ r: 'admission', token: tok, sender: 'steward', operation: 'next', payload: '{}' }, { r: 'entry', id: 'b1', kind: 'run', token: tok }] },
    { e: 'commit', records: [{ r: 'entry', id: 'b2', kind: 'turn', token: tok }, ...mid] },
    { e: 'commit', records: [{ r: 'entry', id: 'b3', kind: 'end', token: tok }, { r: 'receipt', id: 'rc', token: tok, reply: wrote, names: ['b1', 'b2', 'b3'] }] },
    { e: 'reply', to: 'steward', token: tok, receiptId: 'rc', reply: wrote },
    { e: 'final', token: tok, state: 'taken', receiptId: 'rc', receipt: wrote },
  ];
  deepStrictEqual(auditRequests(t([]), [x]), []);
  deepStrictEqual(auditRequests(t([{ r: 'entry', id: 'b2-more', kind: 'turn-line', batch: 'b2' }]), [{ ...x, owned: [...x.owned, 'turn-line'] }]), []);
  ok(auditRequests(t([{ r: 'entry', id: 'zz', kind: 'said' }]), [x]).some((p) => p.includes("doesn't own (zz)")));

  // Sol's round 4 finding: the same lawful batch, its later entry also carrying the request's own token, is refused,
  // and nothing else about it is: inventory, receipt, deliveries and grouping are unchanged.
  deepStrictEqual(auditRequests(t([{ r: 'entry', id: 'b2-more', kind: 'turn-line', batch: 'b2', token: tok }]), [{ ...x, owned: [...x.owned, 'turn-line'] }]),
    [`b2-more, a later entry of batch b2, carries token ${tok}; only a batch's first entry does`]);
  // A foreign token on a later entry is refused for both faults.
  const foreign = auditRequests(t([{ r: 'entry', id: 'b2-more', kind: 'turn-line', batch: 'b2', token: 'unexpected-token' }]), [{ ...x, owned: [...x.owned, 'turn-line'] }]);
  ok(foreign.some((p) => p.includes('carries token unexpected-token')) && foreign.some((p) => p.includes('owned by unexpected token')), foreign.join('; '));
});

// Sol's round 3 finding: a commit keeps one batch (Part 8, section 18, S2) even when every batch in it is the
// request's own. Collapse the next's turn stage into its run stage's commit: the inventory, the receipt's names and
// the receipt's commit are unchanged, so only the commit's grouping can refuse it.
test("a next's two stages collapsed into one commit are refused, though both batches are its own", () => {
  const tok = 'tok-next-request-001';
  const wrote: Answer = { answer: 'wrote', body: 'next:run,turn,end' };
  const x: Expected = { token: tok, sender: 'steward', operation: 'next', payload: '{}', reply: wrote, owned: ['run', 'turn', 'end'], receiptWith: 'end', deliverable: true };
  const t = (collapse: boolean): Event[] => [
    { e: 'send', from: 'steward', token: tok, operation: 'next', payload: '{}' },
    { e: 'commit', records: [{ r: 'admission', token: tok, sender: 'steward', operation: 'next', payload: '{}' }, { r: 'entry', id: 'b1', kind: 'run', token: tok }, ...(collapse ? [{ r: 'entry', id: 'b2', kind: 'turn', token: tok } as Rec] : [])] },
    ...(collapse ? [] : [{ e: 'commit', records: [{ r: 'entry', id: 'b2', kind: 'turn', token: tok }] } as Event]),
    { e: 'commit', records: [{ r: 'entry', id: 'b3', kind: 'end', token: tok }, { r: 'receipt', id: 'rc', token: tok, reply: wrote, names: ['b1', 'b2', 'b3'] }] },
    { e: 'reply', to: 'steward', token: tok, receiptId: 'rc', reply: wrote },
    { e: 'final', token: tok, state: 'taken', receiptId: 'rc', receipt: wrote },
  ];
  deepStrictEqual(auditRequests(t(false), [x]), []);
  deepStrictEqual(auditRequests(t(true), [x]), [`${tok}'s commit holds 2 batches (b1,b2), not one`]);
});

// Sol's round 5 finding: a status question answered *unknown* (or *open*) carries no receipt. The packet keeps every
// send, commit, reply and final, and the device's items; only the inserted question differs.
test('a status question answered unknown or open that carries a receipt or reply is refused; without them it passes', () => {
  const foreignUnknown = (extra: { receiptId?: string; reply?: Answer }, at = 3): { trace: Event[]; outbox: DeviceItem[] } => {
    const b = baseline();
    b.trace.splice(at, 0, { e: 'question', from: 'barbara', token: tokens[0]!, answer: 'unknown', ...extra });
    return b;
  };
  // Lawful: Barbara asks about a token not hers and is told unknown, with nothing else; so before its admission.
  deepStrictEqual(audit(foreignUnknown({})), []);
  deepStrictEqual(audit(foreignUnknown({}, 0)), []);
  // Sol's exact control: unknown, carrying the refusal's receipt and reply, after Lienhart's own reply.
  deepStrictEqual(auditRequests(foreignUnknown({ receiptId: 'receipt0', reply: REFUSED }).trace, expected),
    [`status question by barbara for ${tokens[0]} at 3 answered unknown carrying receipt receipt0 and reply ${JSON.stringify(REFUSED)}`]);
  // The receipt's identity alone, and the reply alone, are refused too.
  deepStrictEqual(auditRequests(foreignUnknown({ receiptId: 'receipt0' }).trace, expected),
    [`status question by barbara for ${tokens[0]} at 3 answered unknown carrying receipt receipt0`]);
  ok(auditRequests(foreignUnknown({ reply: REFUSED }).trace, expected).some((p) => p.includes('answered unknown carrying reply')));
  // Before the admission, with the receipt it will later have.
  ok(auditRequests(foreignUnknown({ receiptId: 'receipt0', reply: REFUSED }, 0).trace, expected).some((p) => p.includes('at 0 answered unknown carrying receipt receipt0')));
  // His own question while the request is open: lawful bare, refused carrying the receipt to come.
  const ownOpen = (extra: { receiptId?: string; reply?: Answer }): Event[] => {
    const b = baseline();
    // Split the atomic commit's receipt into a later commit is not this packet's shape, so ask before the receipt
    // of a non-atomic request: use the corrected message, its admission alone first.
    const x = { ...expected[2]!, atomic: false };
    const t = b.trace.slice(0, 8);
    t.push({ e: 'send', from: 'lienhart', token: x.token, operation: x.operation, payload: x.payload });
    t.push({ e: 'commit', records: [{ r: 'admission', token: x.token, sender: 'lienhart', operation: x.operation, payload: x.payload }] });
    t.push({ e: 'question', from: 'lienhart', token: x.token, answer: 'open', ...extra });
    return t;
  };
  const openBad = (extra: { receiptId?: string; reply?: Answer }) => auditRequests(ownOpen(extra), [expected[0]!, expected[1]!, { ...expected[2]!, atomic: false }]);
  ok(!openBad({}).some((p) => p.includes('status question')), openBad({}).join('; '));
  ok(openBad({ receiptId: 'receipt2', reply: WROTE }).some((p) => p.includes('answered open carrying receipt receipt2')));
});
