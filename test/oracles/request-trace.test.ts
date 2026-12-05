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
