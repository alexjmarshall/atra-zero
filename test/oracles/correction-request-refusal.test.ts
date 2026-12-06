// M1.AMCo WIP: demonstrate the refusal oracle on the M1.10o transport reference.
import { ok } from 'node:assert/strict';
import { test } from 'node:test';
import { simulate, type RefItem } from './outbox-reference.ts';
import { auditCorrectionRefusal, correctionRefusalSchedules } from './correction-request-vectors.ts';
import { type PayloadEvent, type PayloadOutcome, type PayloadSchedule } from './request-payload-vectors.ts';
import { type Refusal } from './request-trace.ts';

function reference(s: PayloadSchedule, alter?: (r: readonly Refusal[]) => readonly Refusal[]): PayloadOutcome {
  const items: RefItem[] = s.items.map(({ expected: x }) => ({
    token: x.token, operation: x.operation, payload: x.payload,
    judge: () => ({
      owned: x.owned.map(kind => ({ r: 'entry', id: kind + ':' + x.token, kind, token: x.token })),
      reply: alter && x.reply.answer === 'refused' ? { answer: 'refused', refusals: alter(x.reply.refusals) } : x.reply,
    }),
  }));
  const run = simulate('steward', items, s.faults, {
    onRestart: trace => trace.push({ e: 'notice' }),
    ...(s.resendAfterRestart ? { resendAfterRestart: true } : {}),
  });
  const trace: PayloadEvent[] = run.trace.map(e => e.e === 'notice' ? { e: 'restart' } : e);
  return { trace, outbox: run.outbox, sessions: [] };
}

for (const s of correctionRefusalSchedules) test('correction request refusal: ' + s.name, () => {
  const o = reference(s);
  const bad = auditCorrectionRefusal(s, o);
  ok(!bad.length, bad.join('\n'));
  const receipt = s.items[0]!.expected.reply;
  if (receipt.answer !== 'refused') throw new Error('bad fixture');
  const variants = [
    [...receipt.refusals, receipt.refusals[0]!],
    [{ ...receipt.refusals[0]!, code: 'wrong' }, ...receipt.refusals.slice(1)],
    [{ ...receipt.refusals[0]!, path: '/wrong' }, ...receipt.refusals.slice(1)],
    ...(receipt.refusals.length > 1 ? [[...receipt.refusals].reverse(), receipt.refusals.slice(1)] : []),
  ];
  for (const v of variants) ok(auditCorrectionRefusal(s, reference(s, () => v)).some(e => e.includes('incorrect refusal code/path')), 'wrong durable judgement replayed consistently');
  const leak: PayloadOutcome = { ...o, trace: [...o.trace, { e: 'deliver', token: s.refused, to: 'preparer' }] };
  ok(auditCorrectionRefusal(s, leak).length, 'refusal disclosure');
  const write: PayloadOutcome = { ...o, trace: o.trace.map(e => e.e === 'commit' && e.records.some(r => r.r === 'receipt' && r.token === s.refused) ? { ...e, records: [...e.records, { r: 'entry', id: 'bad', kind: 'correction' }] } : e) };
  ok(auditCorrectionRefusal(s, write).length, 'refusal writes a batch');
});
