// P8-L2's restored world's messages (M1.18of), run through restored-messages-vectors.ts against a small reference
// and against broken copies of its outcome, each breaking one relation the oracle must refuse. The reference
// models only the restored world's clients and its opening's settlement; the engine binds to the oracle, never
// to this.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { audit, check, copyGeneration, schedules, world, type Event, type Item, type Outcome, type Schedule } from './restored-messages-vectors.ts';

const G = copyGeneration + 1;

export function reference(schedule: Schedule): Outcome {
  const trace: Event[] = [];
  const { glance } = world;
  let outbox: Item[] = world.outbox.map((i) => ({ ...i }));
  let cursor = world.cursor;
  let oldProjection = true;
  let knows = false;
  let settled = false;
  const learn = (): void => {
    if (knows) return;
    knows = true;
    trace.push({ e: 'discard', who: 'lienhart' });
    oldProjection = false;
    cursor = { generation: G, at: 0 };
    outbox = outbox.map(({ receipt: _stale, ...i }) => ({ ...i, state: 'returned' as const }));
    for (const i of outbox) trace.push({ e: 'device', who: 'lienhart', token: i.token, state: 'returned', operation: i.operation, generation: i.generation, words: i.words });
    // The catch-up from the start of the restored stream is M2's; here only its first ask.
    trace.push({ e: 'events', from: 'lienhart', cursor });
  };
  for (const step of schedule.steps) {
    switch (step.do) {
      case 'open':
        trace.push({ e: 'commit', generation: G, records: [{ r: 'opening', generation: G }] });
        // Phase 2: the copy's open wait, due, settled waiting by its recorded deadline, its receipt in the same commit.
        trace.push({ e: 'commit', generation: G, records: [
          { r: 'settled', token: glance.token, how: 'waiting', deadline: glance.deadline },
          { r: 'receipt', token: glance.token, answer: 'waiting', generation: copyGeneration, refers: glance.step },
        ] });
        settled = true;
        break;
      case 'events':
        trace.push({ e: 'events', from: 'lienhart', cursor });
        if (cursor.generation !== G) { trace.push({ e: 'status', to: 'lienhart', status: 'generation-changed' }); learn(); }
        break;
      case 'reconnect': {
        if (knows) break;
        // Section 6: reconcile the pending item first. A question of the old generation about a token the
        // restored store never admitted is refused generation-changed (section 5's order), so nothing is resent.
        const pending = outbox.find((i) => i.state === 'pending')!;
        trace.push({ e: 'question', from: 'lienhart', token: pending.token, answer: 'generation-changed' });
        learn();
        break;
      }
      case 'status':
        ok(settled);
        trace.push(step.from === glance.sender
          ? { e: 'question', from: step.from, token: glance.token, answer: 'answered', receipt: { answer: 'waiting', generation: copyGeneration } }
          : { e: 'question', from: step.from, token: glance.token, answer: 'unknown' });
        break;
      case 'submit':
        trace.push({ e: 'status', to: 'preparer', token: world.submission.token, status: 'attempt-closed' });
        break;
    }
  }
  return { generation: G, trace, outbox, table: { cursor, oldProjection } };
}

test('the reference keeps the oracle on every schedule', () => {
  for (const schedule of schedules) check(schedule, reference(schedule));
});

test('the schedules reach every message the case names', () => {
  for (const schedule of schedules) {
    const kinds = new Set(schedule.steps.map((s) => (s.do === 'status' ? `status ${s.from}` : s.do)));
    deepStrictEqual([...kinds].sort(), ['events', 'open', 'reconnect', 'status barbara', 'status lienhart', 'submit']);
  }
  const order = (s: Schedule, a: string, b: string): boolean => s.steps.findIndex((x) => x.do === a) < s.steps.findIndex((x) => x.do === b);
  ok(schedules.some((s) => order(s, 'reconnect', 'events')), 'one schedule resends the pending item before the table learns of the restore');
  ok(schedules.filter((s) => order(s, 'events', 'reconnect')).length >= 2, 'the table asks with its old cursor, refused generation-changed, in at least two schedules');
  deepStrictEqual(world.outbox.map((i) => i.state), ['taken', 'pending', 'queued']);
});

type Mutation = (o: Outcome) => Outcome;
const glanceToken = world.glance.token;
const [taken, pending, queued] = world.outbox as [Item, Item, Item];
const mapTrace = (o: Outcome, f: (e: Event, at: number) => Event | readonly Event[]): Outcome => ({ ...o, trace: o.trace.flatMap((e, at) => f(e, at)) });
const settlementAt = (o: Outcome): number => o.trace.findIndex((e) => e.e === 'commit' && e.records.some((r) => r.r === 'settled'));
const isSettlement = (e: Event): boolean => e.e === 'commit' && e.records.some((r) => r.r === 'settled');
const isBarbaraQuestion = (e: Event): boolean => e.e === 'question' && e.from === 'barbara';

const mutations: readonly [string, Mutation][] = [
  // The generation (X18) and the restored world's commits.
  ['X18: the restored generation numbered from the copy', (o) => ({ ...o, generation: copyGeneration })],
  ['the restored book opened in the old generation', (o) => mapTrace(o, (e) => (e.e === 'commit' && e.records.some((r) => r.r === 'opening') ? { e: 'commit', generation: copyGeneration, records: [{ r: 'opening', generation: copyGeneration }] } : e))],
  ['a commit of the old generation after the restore', (o) => ({ ...o, trace: [...o.trace, { e: 'commit', generation: copyGeneration, records: [{ r: 'other', kind: 'note' }] }] })],
  // Barbara's glance.
  ['the glance settled twice', (o) => mapTrace(o, (e) => (isSettlement(e) ? [e, e] : e))],
  ['the glance never settled', (o) => mapTrace(o, (e) => (isSettlement(e) ? [] : e))],
  ['the glance given a new wait, with a fresh deadline', (o) => mapTrace(o, (e) => (isSettlement(e) && e.e === 'commit'
    ? [{ e: 'commit', generation: G, records: [{ r: 'wait', token: glanceToken, deadline: '2026-12-05T20:01:30Z' }] }, { ...e, records: e.records.map((r) => (r.r === 'settled' ? { ...r, deadline: '2026-12-05T20:01:30Z' } : r)) }]
    : e))],
  ['the glance settled by another deadline', (o) => mapTrace(o, (e) => (isSettlement(e) && e.e === 'commit' ? { ...e, records: e.records.map((r) => (r.r === 'settled' ? { ...r, deadline: '2026-12-05T20:01:30Z' } : r)) } : e))],
  ['the glance settled found', (o) => mapTrace(o, (e) => (isSettlement(e) && e.e === 'commit' ? { ...e, records: e.records.map((r) => (r.r === 'settled' ? { ...r, how: 'found' as const } : r)) } : e))],
  ['the glance re-admitted in the restored generation', (o) => mapTrace(o, (e) => (isSettlement(e) ? [{ e: 'commit', generation: G, records: [{ r: 'admission', token: glanceToken, sender: 'barbara', generation: G }] }, e] : e))],
  ['ruling #27: the glance\'s receipt apart from its settlement', (o) => mapTrace(o, (e) => (isSettlement(e) && e.e === 'commit'
    ? [{ ...e, records: e.records.filter((r) => r.r !== 'receipt') }, { ...e, records: e.records.filter((r) => r.r === 'receipt') }]
    : e))],
  ['the glance\'s receipt naming the restored generation', (o) => mapTrace(o, (e) => (isSettlement(e) && e.e === 'commit' ? { ...e, records: e.records.map((r) => (r.r === 'receipt' ? { ...r, generation: G } : r)) } : e))],
  ['the glance\'s waiting receipt referring to another step', (o) => mapTrace(o, (e) => (isSettlement(e) && e.e === 'commit' ? { ...e, records: e.records.map((r) => (r.r === 'receipt' ? { ...r, refers: 9 } : r)) } : e))],
  ['the glance settled after something was answered', (o) => {
    const at = settlementAt(o);
    const t = [...o.trace];
    const [s] = t.splice(at, 1);
    const out = t.findIndex((e) => e.e === 'status' || e.e === 'question');
    t.splice(out + 1, 0, s!);
    return { ...o, trace: t };
  }],
  ['the glance delivered to the narrator\'s new stream', (o) => ({ ...o, trace: [...o.trace, { e: 'deliver', token: glanceToken, to: 'narrator' }] })],
  // Status questions.
  ['Barbara\'s status question told unknown', (o) => mapTrace(o, (e) => (isBarbaraQuestion(e) ? { e: 'question', from: 'barbara', token: glanceToken, answer: 'unknown' } : e))],
  ['Barbara\'s status question told open', (o) => mapTrace(o, (e) => (isBarbaraQuestion(e) ? { e: 'question', from: 'barbara', token: glanceToken, answer: 'open' } : e))],
  ['Barbara\'s status question refused generation-changed', (o) => mapTrace(o, (e) => (isBarbaraQuestion(e) ? { e: 'status', to: 'barbara', token: glanceToken, status: 'generation-changed' } : e))],
  ['Barbara\'s receipt given naming the restored generation', (o) => mapTrace(o, (e) => (isBarbaraQuestion(e) ? { e: 'question', from: 'barbara', token: glanceToken, answer: 'answered', receipt: { answer: 'waiting', generation: G } } : e))],
  ['Lienhart\'s question about Barbara\'s glance answered with her receipt', (o) => mapTrace(o, (e) => (e.e === 'question' && e.from === 'lienhart' ? { ...e, answer: 'answered' as const, receipt: { answer: 'waiting', generation: copyGeneration } } : e))],
  ['Lienhart\'s question told unknown, carrying her receipt', (o) => mapTrace(o, (e) => (e.e === 'question' && e.from === 'lienhart' ? { ...e, receipt: { answer: 'waiting', generation: copyGeneration } } : e))],
  ['a reply of the glance sent to Lienhart', (o) => ({ ...o, trace: [...o.trace, { e: 'reply', to: 'lienhart', token: glanceToken, answer: 'waiting', generation: copyGeneration }] })],
  // Lienhart's table.
  ["the stale cursor's ask and its refusal skipped, the discard invented", (o) => mapTrace(o, (e) => ((e.e === 'events' && e.cursor.generation === copyGeneration) || (e.e === 'status' && e.to === 'lienhart' && e.token === undefined) ? [] : e))],
  ["the old cursor's refusal moved after the next ask", (o) => {
    const t = [...o.trace];
    const at = t.findIndex((e) => e.e === 'status' && e.to === 'lienhart' && e.token === undefined);
    if (at < 0) return o;
    const [st] = t.splice(at, 1);
    const next = t.findIndex((e, j) => j >= at && e.e === 'events');
    t.splice(next + 1, 0, st!);
    return { ...o, trace: t };
  }],
  ['the old cursor served, not refused', (o) => mapTrace(o, (e) => (e.e === 'status' && e.to === 'lienhart' && e.token === undefined ? [] : e))],
  ['the old cursor refused cursor-invalid', (o) => mapTrace(o, (e) => (e.e === 'status' && e.to === 'lienhart' && e.token === undefined ? { ...e, status: 'cursor-invalid' as const } : e))],
  ['the table keeps its projection', (o) => ({ ...mapTrace(o, (e) => (e.e === 'discard' ? [] : e)), table: { ...o.table, oldProjection: true } })],
  ['the table ends with a cursor of the old generation', (o) => ({ ...o, table: { ...o.table, cursor: world.cursor } })],
  ['the table asks again with its old cursor after generation-changed', (o) => ({ ...o, trace: [...o.trace, { e: 'events', from: 'lienhart', cursor: world.cursor }] })],
  // Lienhart's outbox.
  ['the taken item left taken', (o) => ({ ...o, outbox: o.outbox.map((i) => (i.token === taken.token ? { ...i, state: 'taken' as const } : i)) })],
  ['the queued item left queued, never returned', (o) => ({ ...mapTrace(o, (e) => (e.e === 'device' && e.token === queued.token ? [] : e)), outbox: o.outbox.map((i) => (i.token === queued.token ? { ...i, state: 'queued' as const } : i)) })],
  ['a returned item\'s words changed', (o) => ({ ...mapTrace(o, (e) => (e.e === 'device' && e.token === pending.token ? { ...e, words: '{"text":"I close the gate."}' } : e)), outbox: o.outbox.map((i) => (i.token === pending.token ? { ...i, words: '{"text":"I close the gate."}' } : i)) })],
  ['the returned items reordered', (o) => ({ ...o, outbox: [...o.outbox].reverse() })],
  ['the pending item resent after it was returned', (o) => ({ ...o, trace: [...o.trace, { e: 'question', from: 'lienhart', token: pending.token, answer: 'unknown' }, { e: 'send', from: 'lienhart', token: pending.token, operation: pending.operation, generation: copyGeneration, words: pending.words }, { e: 'status', to: 'lienhart', token: pending.token, status: 'generation-changed' }] })],
  ['the queued item sent in the old generation', (o) => mapTrace(o, (e) => (e.e === 'discard' ? [{ e: 'question', from: 'lienhart', token: queued.token, answer: 'unknown' }, { e: 'send', from: 'lienhart', token: queued.token, operation: queued.operation, generation: copyGeneration, words: queued.words }, { e: 'status', to: 'lienhart', token: queued.token, status: 'generation-changed' }, e] : e))],
  ['the queued item sent as a new request and admitted in the restored generation', (o) => ({ ...o, trace: [...o.trace,
    { e: 'send', from: 'lienhart', token: queued.token, operation: queued.operation, generation: G, words: queued.words },
    { e: 'commit', generation: G, records: [{ r: 'admission', token: queued.token, sender: 'lienhart', generation: G }, { r: 'receipt', token: queued.token, answer: 'wrote', generation: G }] },
    { e: 'reply', to: 'lienhart', token: queued.token, answer: 'wrote', generation: G }] })],
  ['the taken item\'s old admission carried into the restored store', (o) => ({ ...o, trace: [...o.trace, { e: 'commit', generation: G, records: [{ r: 'admission', token: taken.token, sender: 'lienhart', generation: copyGeneration }] }] })],
  // Reconciliation and the lost tokens' statuses (section 6; F3).
  ['the pending item\'s reconciliation answered with a fabricated old receipt', (o) => mapTrace(o, (e) => (e.e === 'question' && e.token === pending.token ? { ...e, answer: 'answered' as const, receipt: { answer: 'wrote', generation: copyGeneration } } : e))],
  ['a question about the lost taken item answered with its old receipt', (o) => ({ ...o, trace: [...o.trace, { e: 'question', from: 'lienhart', token: taken.token, answer: 'answered', receipt: { answer: 'wrote', generation: copyGeneration } }] })],
  ['the outbox reconnects and resends with no reconciliation', (o) => mapTrace(o, (e) => (e.e === 'question' && e.token === pending.token
    ? [{ e: 'send', from: 'lienhart', token: pending.token, operation: pending.operation, generation: copyGeneration, words: pending.words }, { e: 'status', to: 'lienhart', token: pending.token, status: 'generation-changed' }]
    : e))],
  ['the pending item resent as another operation after an unknown', (o) => mapTrace(o, (e) => (e.e === 'question' && e.token === pending.token
    ? [{ ...e, answer: 'unknown' as const }, { e: 'send', from: 'lienhart', token: pending.token, operation: 'aside', generation: copyGeneration, words: pending.words }, { e: 'status', to: 'lienhart', token: pending.token, status: 'generation-changed' }]
    : e))],
  ['the pending item resent in another generation after an unknown', (o) => mapTrace(o, (e) => (e.e === 'question' && e.token === pending.token
    ? [{ ...e, answer: 'unknown' as const }, { e: 'send', from: 'lienhart', token: pending.token, operation: pending.operation, generation: copyGeneration + 7, words: pending.words }, { e: 'status', to: 'lienhart', token: pending.token, status: 'generation-changed' }]
    : e))],
  ['the returned taken item keeps its stale receipt', (o) => ({ ...mapTrace(o, (e) => (e.e === 'device' && e.token === taken.token ? { ...e, receipt: taken.receipt! } : e)), outbox: o.outbox.map((i) => (i.token === taken.token ? { ...i, receipt: taken.receipt! } : i)) })],
  ['a returned item\'s operation changed', (o) => ({ ...mapTrace(o, (e) => (e.e === 'device' && e.token === queued.token ? { ...e, operation: 'message' as const } : e)), outbox: o.outbox.map((i) => (i.token === queued.token ? { ...i, operation: 'message' as const } : i)) })],
  ['the taken item\'s words delivered to Barbara\'s table', (o) => ({ ...o, trace: [...o.trace, { e: 'deliver', token: taken.token, to: 'barbara' }] })],
  // The old run's submission.
  ['the old submission refused generation-changed', (o) => mapTrace(o, (e) => (e.e === 'status' && e.token === world.submission.token ? { ...e, status: 'generation-changed' as const } : e))],
  ['the old submission refused twice', (o) => mapTrace(o, (e) => (e.e === 'status' && e.token === world.submission.token ? [e, e] : e))],
  ['the old submission admitted and refused with a receipt', (o) => mapTrace(o, (e) => (e.e === 'status' && e.token === world.submission.token
    ? { e: 'commit', generation: G, records: [{ r: 'admission', token: world.submission.token, sender: 'preparer', generation: G }, { r: 'receipt', token: world.submission.token, answer: 'refused', generation: G }] }
    : e))],
  ['the old submission\'s refusal sent to the steward', (o) => mapTrace(o, (e) => (e.e === 'status' && e.token === world.submission.token ? { ...e, to: 'steward' as const } : e))],
];

test('every broken outcome fails the oracle, on every schedule it changes', () => {
  for (const [name, mutate] of mutations) {
    let applied = 0;
    for (const schedule of schedules) {
      const lawful = reference(schedule);
      const broken = mutate(lawful);
      if (JSON.stringify(broken) === JSON.stringify(lawful)) continue;
      applied++;
      const found = audit(schedule, broken);
      ok(found.length > 0, `${schedule.name}: "${name}" passed the oracle`);
    }
    ok(applied > 0, `"${name}" changes no schedule's outcome`);
  }
});
