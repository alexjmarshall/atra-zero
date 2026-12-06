// M1.AMPo: exercise the new oracle using the small M1.10o transport reference,
// and require it to reject independently perturbed traces, not just final state.
import { ok } from 'node:assert/strict';
import { test } from 'node:test';
import { simulate, type RefItem } from './outbox-reference.ts';
import { auditPayload, checkPayload, invalidCases, payloadSchedules, type PayloadEvent, type PayloadOutcome, type PayloadSchedule } from './request-payload-vectors.ts';
import type { Rec, Refusal } from './request-trace.ts';
import { POINTS } from './outbox-vectors.ts';

function reference(schedule: PayloadSchedule): PayloadOutcome {
  const items = schedule.items.map(({ expected: x, session }): RefItem => ({
    token: x.token, operation: x.operation, payload: x.payload,
    judge: () => ({
      owned: x.owned.map((kind): Rec => ({ r: 'entry', id: kind + ':' + x.token, kind, token: x.token })),
      reply: x.reply,
      after: receiptId => session ? [[{ r: 'ledger', id: 'copy:' + receiptId, kind: 'copy', refs: { session: receiptId } }]] : [],
    }),
    deliverTo: x.deliverable ? ['narrator'] : [],
  }));
  // The marker is used only in this synthetic reference. The actual adapter
  // must observe engine death/opening, and the journal's own append operation.
  const run = simulate(schedule.items[0]!.expected.sender, items, schedule.faults, {
    onRestart: trace => trace.push({ e: 'notice' }),
    ...(schedule.resendAfterRestart ? { resendAfterRestart: true } : {}),
  });
  const trace: PayloadEvent[] = [];
  for (const e of run.trace) {
    if (e.e === 'notice') { trace.push({ e: 'restart' }); continue; }
    trace.push(e);
    if (e.e === 'commit') {
      const receipt = e.records.find(r => r.r === 'receipt' && schedule.items.some(i => i.session && i.expected.token === r.token));
      if (receipt?.r === 'receipt') trace.push({ e: 'anchor', sessionReceiptId: receipt.id });
    }
  }
  return { trace, outbox: run.outbox, sessions: schedule.items.flatMap(i => i.session ? [{ entryId: 'session:' + i.expected.token, number: i.session.number, players: i.session.players }] : []) };
}

test('payload refusals settle lawfully through every M1.10o cut', () => {
  for (const s of payloadSchedules) checkPayload(s, reference(s));
});

// Change the reference's judgement everywhere, not just its receipt: a wrong
// refusal that is durably written and replayed consistently must still fail.
function wrongJudgement(s: PayloadSchedule, change: (r: readonly Refusal[]) => readonly Refusal[]): PayloadOutcome {
  return reference({ ...s, items: s.items.map(item => {
    const x = item.expected;
    if (x.token !== s.refused || x.reply.answer !== 'refused') return item;
    return { ...item, expected: { ...x, reply: { answer: 'refused', refusals: change(x.reply.refusals) } } };
  }) });
}

test('M1.AMQo covers every cut and an explicit post-restart replay for every refusal', () => {
  for (const c of invalidCases) {
    const schedules = payloadSchedules.filter(s => s.name.startsWith(c.name + ', '));
    ok(schedules.some(s => s.faults.length === 0), c.name + ': clean');
    for (const point of POINTS) ok(schedules.some(s => s.faults[0]?.fault === point && !s.resendAfterRestart), c.name + ': ' + point);
    ok(schedules.some(s => s.faults[0]?.fault === 'engine-before-reply' && s.resendAfterRestart), c.name + ': exact replay');
  }
});

test('M1.AMQo rejects consistently replayed wrong precedence, path order and duplicates', () => {
  let tried = 0;
  for (const s of payloadSchedules) {
    const refusal = s.items.find(i => i.expected.token === s.refused)!.expected.reply;
    if (refusal.answer !== 'refused') continue;
    const variants: (readonly Refusal[])[] = [];
    if (s.name.includes('and malformed quotation: registration alone')) {
      const quotation: Refusal = { code: 'quotation-malformed', path: '/text/6', fix: 'close the quotation' };
      variants.push([quotation], [...refusal.refusals, quotation]);
    }
    if (s.name.includes('schema refusal precedes registration and quotation')) {
      variants.push([...refusal.refusals, { code: 'unregistered', path: '/character', fix: 'name your character' }]);
    }
    if (refusal.refusals.length > 1) {
      variants.push([...refusal.refusals].reverse(), refusal.refusals.slice(0, 1));
      if (s.name.includes('numeric')) variants.push([...refusal.refusals].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    }
    variants.push([...refusal.refusals, refusal.refusals[0]!]);
    for (const variant of variants) {
      tried++;
      const broken = wrongJudgement(s, () => variant);
      ok(auditPayload(s, broken).some(e => e.includes('incorrect refusal code/path')), s.name + ': ' + JSON.stringify(variant));
    }
  }
  ok(tried > 0);
});

type Mutation = (o: PayloadOutcome, s: PayloadSchedule) => PayloadOutcome | undefined;
const mutations: readonly [string, Mutation][] = [
  ['wrong code', (o, s) => ({ ...o, trace: o.trace.map(e => e.e === 'commit' ? { ...e, records: e.records.map(r => r.r === 'receipt' && r.token === s.refused && r.reply.answer === 'refused' ? { ...r, reply: { answer: 'refused', refusals: r.reply.refusals.map(f => ({ ...f, code: 'wrong' })) } } : r) } : e) })],
  ['wrong pointer', (o, s) => ({ ...o, trace: o.trace.map(e => e.e === 'commit' ? { ...e, records: e.records.map(r => r.r === 'receipt' && r.token === s.refused && r.reply.answer === 'refused' ? { ...r, reply: { answer: 'refused', refusals: r.reply.refusals.map(f => ({ ...f, path: '/wrong' })) } } : r) } : e) })],
  ['refusal disclosed', (o, s) => ({ ...o, trace: [...o.trace, { e: 'deliver', token: s.refused, to: 'preparer' }] })],
  ['foreign reply recipient', (o, s) => ({ ...o, trace: o.trace.map(e => e.e === 'reply' && e.token === s.refused ? { ...e, to: 'barbara' } : e) })],
  ['refusal writes a world entry', (o, s) => ({ ...o, trace: o.trace.map(e => e.e === 'commit' && e.records.some(r => r.r === 'receipt' && r.token === s.refused) ? { ...e, records: [...e.records, { r: 'entry', kind: 'said', id: 'unexpected' }] } : e) })],
  ['refusal changes admitted payload', (o, s) => ({ ...o, trace: o.trace.map(e => e.e === 'commit' ? { ...e, records: e.records.map(r => r.r === 'admission' && r.token === s.refused ? { ...r, payload: '{}' } : r) } : e) })],
  ['next send before refusal final', (o, s) => {
    const next = s.items[s.items.findIndex(i => i.expected.token === s.refused) + 1]!.expected.token;
    const t = [...o.trace]; const at = t.findIndex(e => e.e === 'send' && e.token === next);
    const [event] = t.splice(at, 1); t.splice(t.findIndex(e => e.e === 'final' && e.token === s.refused), 0, event!);
    return { ...o, trace: t };
  }],
  ['restart before refusal durable', (o, s) => {
    if (s.faults[0]?.fault !== 'engine-before-reply') return undefined;
    const t = [...o.trace]; const restart = t.findIndex(e => e.e === 'restart');
    const [marker] = t.splice(restart, 1);
    t.splice(t.findIndex(e => e.e === 'commit' && e.records.some(r => r.r === 'receipt' && r.token === s.refused)), 0, marker!);
    return { ...o, trace: t };
  }],
  ['status substituted for explicit post-restart replay', (o, s) => s.resendAfterRestart ? reference({ ...s, resendAfterRestart: false }) : undefined],
  ['accepted copy before anchor', (o, s) => {
    if (!s.items.some(i => i.session)) return undefined;
    const t = [...o.trace]; const a = t.findIndex(e => e.e === 'anchor');
    const c = t.findIndex(e => e.e === 'commit' && e.records.some(r => r.r === 'ledger' && r.kind === 'copy'));
    const [copy] = t.splice(c, 1); t.splice(a, 0, copy!);
    return { ...o, trace: t };
  }],
  ['accepted session disclosed before anchor', (o, s) => {
    if (!s.items.some(i => i.session)) return undefined;
    const t = [...o.trace]; const a = t.findIndex(e => e.e === 'anchor');
    const d = t.findIndex(e => e.e === 'deliver' && e.token === s.items[0]!.expected.token);
    const [delivery] = t.splice(d, 1); t.splice(a, 0, delivery!);
    return { ...o, trace: t };
  }],
  ['engine death omitted', (o, s) => s.faults[0]?.fault === 'engine-before-reply' ? { ...o, trace: o.trace.filter(e => e.e !== 'restart') } : undefined],
  ['refused session anchored', (o, s) => s.items.some(i => i.session) ? { ...o, trace: [...o.trace, { e: 'anchor', sessionReceiptId: 'receipt:' + s.refused }] } : undefined],
  ['refused session copied', (o, s) => s.items.some(i => i.session) ? { ...o, trace: [...o.trace, { e: 'commit', records: [{ r: 'ledger', kind: 'copy', id: 'bad-copy', refs: { session: 'receipt:' + s.refused } }] }] } : undefined],
  ['accepted session number advanced on refusal', (o) => o.sessions.length ? { ...o, sessions: o.sessions.map(e => e.number === 2 ? { ...e, number: 3 } : e) } : undefined],
  ['accepted session uses connected players instead', (o) => o.sessions.length ? { ...o, sessions: o.sessions.map(e => ({ ...e, players: ['lienhart'] })) } : undefined],
  ['accepted anchor omitted', (o) => o.sessions.length ? { ...o, trace: o.trace.filter(e => e.e !== 'anchor') } : undefined],
  ['accepted copy omitted', (o) => o.sessions.length ? { ...o, trace: o.trace.filter(e => e.e !== 'commit' || !e.records.some(r => r.r === 'ledger' && r.kind === 'copy')) } : undefined],
];
for (const [name, mutate] of mutations) test('payload oracle refuses: ' + name, () => {
  let tried = 0;
  for (const s of payloadSchedules) {
    const lawful = reference(s); const broken = mutate(lawful, s);
    if (!broken || JSON.stringify(broken) === JSON.stringify(lawful)) continue;
    tried++; ok(auditPayload(s, broken).length > 0, s.name + ': ' + name);
  }
  ok(tried > 0);
});
