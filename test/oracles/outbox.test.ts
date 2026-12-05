// The player's outbox oracle (outbox-vectors.ts) against a small reference (outbox-reference.ts) that recovers
// lawfully at every cut, and against broken traces made from the reference's: each keeps the same final store
// or device and breaks one relation (X10, X11, Sol's round 0 controls, and the rest), and the oracle must refuse
// every one.
import { ok } from 'node:assert/strict';
import { test } from 'node:test';
import { audit, check, expectedOf, payloadOf, schedules, type Item, type Outcome, type Schedule } from './outbox-vectors.ts';
import { simulate, type RefItem } from './outbox-reference.ts';
import type { Event, Rec } from './request-trace.ts';

function refItem(item: Item): RefItem {
  const x = expectedOf(item);
  return {
    token: item.token, operation: item.operation, payload: payloadOf(item),
    judge: () => ({ owned: x.owned.map((kind): Rec => ({ r: 'entry', id: `${kind}:${item.token}`, kind, token: item.token })), reply: x.reply }),
    deliverTo: ['narrator', 'barbara'],
  };
}

export function reference(schedule: Schedule): Outcome {
  return simulate('lienhart', schedule.items.map(refItem), schedule.faults);
}

test('the reference meets every P8-L3 schedule', () => {
  for (const schedule of schedules) check(schedule, reference(schedule));
});

type Mutation = (o: Outcome, s: Schedule) => Outcome | undefined;
const idx = (t: readonly Event[], p: (e: Event) => boolean) => t.findIndex(p);
const move = (t: readonly Event[], from: number, to: number): Event[] => {
  const out = [...t];
  const [ev] = out.splice(from, 1);
  out.splice(to, 0, ev!);
  return out;
};
const first = (s: Schedule) => s.items[0]!.token;
const second = (s: Schedule) => s.items[1]!.token;
const commitOf = (t: readonly Event[], token: string) => idx(t, (e) => e.e === 'commit' && e.records.some((r) => r.r === 'receipt' && r.token === token));

const mutations: readonly [string, Mutation][] = [
  // Sol's round 0 controls (F2), each on the final store and device unchanged.
  ['no client events at all', (o) => ({ ...o, trace: o.trace.filter((e) => e.e === 'commit') })],
  ['the first item made final before its commit is durable', (o, s) => {
    const f = idx(o.trace, (e) => e.e === 'final' && e.token === first(s));
    return { ...o, trace: move(o.trace, f, commitOf(o.trace, first(s))) };
  }],
  ['a reply sent before its receipt is durable', (o, s) => {
    const r = idx(o.trace, (e) => e.e === 'reply' && e.token === first(s));
    return r < 0 ? undefined : { ...o, trace: move(o.trace, r, commitOf(o.trace, first(s))) };
  }],
  ['the second item sent before the first is final', (o, s) => {
    const send = idx(o.trace, (e) => e.e === 'send' && e.token === second(s));
    return { ...o, trace: move(o.trace, send, idx(o.trace, (e) => e.e === 'final' && e.token === first(s))) };
  }],
  ['the device\'s receipts swapped between two items', (o, s) => {
    const a = o.outbox[0]!, b = o.outbox[1]!;
    if (JSON.stringify(a.receipt) === JSON.stringify(b.receipt)) return undefined;
    void s;
    return { ...o, outbox: [{ ...a, receipt: b.receipt }, { ...b, receipt: a.receipt }, ...o.outbox.slice(2)] };
  }],
  ['the final written with another item\'s receipt', (o, s) => {
    const other = o.outbox[1]!.receipt;
    return { ...o, trace: o.trace.map((e) => (e.e === 'final' && e.token === first(s) ? { ...e, receipt: other! } : e)) };
  }],
  // The store.
  ['no commits at all', (o) => ({ ...o, trace: o.trace.filter((e) => e.e !== 'commit') })],
  ['the first item written twice (judged again on its resend)', (o, s) => {
    const c = commitOf(o.trace, first(s));
    return { ...o, trace: [...o.trace.slice(0, c + 1), o.trace[c]!, ...o.trace.slice(c + 1)] };
  }],
  ['its admission and receipt split over two commits', (o, s) => {
    const c = commitOf(o.trace, first(s));
    const ev = o.trace[c] as Extract<Event, { e: 'commit' }>;
    const ad = ev.records.filter((r) => r.r === 'admission');
    const rest = ev.records.filter((r) => r.r !== 'admission');
    return { ...o, trace: [...o.trace.slice(0, c), { e: 'commit', records: ad }, { e: 'commit', records: rest }, ...o.trace.slice(c + 1)] };
  }],
  ['the operation worked out from the words', (o) => ({
    ...o,
    trace: o.trace.map((e) => (e.e === 'commit' ? { ...e, records: e.records.map((r) => (r.r === 'admission' && r.operation === 'aside' ? { ...r, operation: 'message' } : r)) } : e)),
  })],
  ['a refused message written as speech', (o, s) => {
    const bad = s.items.find((i) => i.form);
    if (!bad) return undefined;
    return { ...o, trace: o.trace.map((e) => (e.e === 'commit' && e.records.some((r) => r.r === 'admission' && r.token === bad.token)
      ? { ...e, records: [...e.records, { r: 'entry', id: `said:${bad.token}`, kind: 'said', token: bad.token } as Rec] } : e)) };
  }],
  ['a refused message sent to the narrator', (o, s) => {
    const bad = s.items.find((i) => i.form);
    return bad ? { ...o, trace: [...o.trace, { e: 'deliver', token: bad.token, to: 'narrator' }] } : undefined;
  }],
  ['a refusal\'s reply losing its path', (o, s) => {
    const bad = s.items.find((i) => i.form);
    if (!bad) return undefined;
    return { ...o, trace: o.trace.map((e) => (e.e === 'reply' && e.token === bad.token && e.reply.answer === 'refused'
      ? { ...e, reply: { answer: 'refused', refusals: e.reply.refusals.map((r) => ({ ...r, path: '' })) } } : e)) };
  }],
  ['every reply to a refused message sent to Barbara instead (Sol round 1, F1)', (o, s) => {
    const bad = s.items.find((i) => i.form);
    return bad ? { ...o, trace: o.trace.map((e) => (e.e === 'reply' && e.token === bad.token ? { ...e, to: 'barbara' } : e)) } : undefined;
  }],
  ['every reply to the first item lost, with no status question (Sol round 1, F2)', (o, s) => ({
    ...o, trace: o.trace.filter((e) => !(e.e === 'question' && e.token === first(s))).map((e) => (e.e === 'reply' && e.token === first(s) ? { ...e, lost: true } : e)),
  })],
  // The client.
  ['X10: a pending item dropped on restart', (o) => ({ ...o, outbox: o.outbox.slice(1).map((d, i) => ({ ...d, seq: i + 1 })) })],
  ['X11: a resend with a fresh token', (o, s) => {
    const sends = o.trace.map((e, i) => (e.e === 'send' && e.token === first(s) ? i : -1)).filter((i) => i >= 0);
    if (sends.length < 2) return undefined;
    const last = sends[sends.length - 1]!;
    return { ...o, trace: o.trace.map((e, i) => (i === last && e.e === 'send' ? { ...e, token: `${e.token}-fresh` } : e)) };
  }],
  ['a status question answered unknown though the store holds its admission', (o) => {
    const q = idx(o.trace, (e) => e.e === 'question' && e.answer !== 'unknown');
    return q < 0 ? undefined : { ...o, trace: o.trace.map((e, i) => (i === q && e.e === 'question' ? { e: 'question', from: e.from, token: e.token, answer: 'unknown' } : e)) };
  }],
  ['sent again after it was final', (o, s) => {
    const send = o.trace.find((e) => e.e === 'send' && e.token === first(s))!;
    const f = idx(o.trace, (e) => e.e === 'final' && e.token === first(s));
    return { ...o, trace: [...o.trace.slice(0, f + 1), send, ...o.trace.slice(f + 1)] };
  }],
];

for (const [name, mutate] of mutations) {
  test(`the oracle refuses a broken trace: ${name}`, () => {
    let tried = 0;
    for (const schedule of schedules) {
      const lawful = reference(schedule);
      const broken = mutate(lawful, schedule);
      if (!broken || JSON.stringify(broken) === JSON.stringify(lawful)) continue;
      tried++;
      ok(audit(schedule, broken).length > 0, `${schedule.name} passed with ${name}`);
    }
    ok(tried > 0, 'some schedule exercises it');
  });
}
