// P8-L2's restored world's messages (M1.18of), run through restored-messages-vectors.ts against a small reference
// and against broken copies of its outcome, each breaking one relation the oracle must refuse. The reference
// models only the restored world's clients and its opening's settlement; the engine binds to the oracle, never
// to this.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { throws } from 'node:assert/strict';
import type { Commit } from './opening-damage-vectors.ts';
import { lastSeq, worldLog, type Platform, type RestoreUnderTest } from './restore-vectors.ts';
import { audit, check, copy, copyGeneration, inherited, restoredMessagesChecks, schedules, world, type Event, type Item, type Outcome, type Rec, type RestoredMessagesUnderTest, type Schedule } from './restored-messages-vectors.ts';

const G = copyGeneration + 1;

/** The ledger record the reference writes for a record of its trace. */
const ledgerOf = (r: Rec): { readonly kind: string; readonly [field: string]: unknown } => {
  switch (r.r) {
    case 'opening': return { kind: 'opening', generation: r.generation };
    case 'admission': return { kind: 'admission', token: r.token, generation: r.generation, sender: r.sender === 'lienhart' ? { party: 'relay', player: 'alex', campaign: 'p05' } : { party: r.sender, campaign: 'p05' } };
    case 'wait': return { kind: 'wait opened', token: r.token, deadline: r.deadline };
    case 'settled': return { kind: 'wait settled', token: r.token, settled: r.how };
    case 'receipt': return { kind: 'receipt', token: r.token, answer: r.answer, generation: r.generation, ...(r.batches === undefined ? {} : { batches: [...r.batches] }), ...(r.refers === undefined ? {} : { refers: [r.refers] }) };
    case 'other': return { kind: r.kind, ...(r.token === undefined ? {} : { token: r.token }) };
  }
};

/** The restored store the reference leaves: the copy's image, its generation record (or `installed`), then its trace's commits. */
export const storeOf = (generation: number, trace: readonly Event[], installed?: readonly Commit[]): Commit[] => {
  const at = lastSeq(copy.commits);
  const n = copy.commits.length + 1;
  const out: Commit[] = installed ? [...installed] : [...copy.commits, { commit: n, entries: [], records: [{ kind: 'generation', generation, copy: copy.identity, counter: generation, intent: `intent-${generation}`, position: { commit: n, at, n: 0 } }] }];
  for (const ev of trace) {
    if (ev.e !== 'commit') continue;
    const c = out.length + 1;
    const entries = (ev.entries ?? []).map((e, k) => ({ kind: e.kind, batch: e.batch, seq: e.batch + k, prev: '', ...(e.request === undefined ? {} : { request: e.request }) }));
    out.push({ commit: c, entries, records: ev.records.map((r, k) => ({ ...ledgerOf(r), position: { commit: c, at, n: k } })) });
  }
  return out;
};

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
        // Phase 2: the copy's open wait, due, settled waiting by its recorded deadline, its receipt in the same commit,
        // naming the batch the glance's call heads in the copy (the settlement adds none) and referring to its wait's step.
        trace.push({ e: 'commit', generation: G, records: [
          { r: 'settled', token: glance.token, how: 'waiting', deadline: glance.deadline },
          { r: 'receipt', token: glance.token, answer: 'waiting', generation: copyGeneration, batches: glance.batches, refers: glance.step },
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
        trace.push({ e: 'question', from: 'lienhart', generation: copyGeneration, token: pending.token, answer: 'generation-changed' });
        learn();
        break;
      }
      case 'status':
        ok(settled);
        trace.push(step.from === glance.sender
          // The owner asks in the generation it last knew, the copy's: the one exception to the generation's fence.
          ? { e: 'question', from: step.from, generation: copyGeneration, token: glance.token, answer: 'answered', receipt: { answer: 'waiting', generation: copyGeneration } }
          : knows
            ? { e: 'question', from: step.from, generation: G, token: glance.token, answer: 'unknown' }
            : { e: 'question', from: step.from, generation: copyGeneration, token: glance.token, answer: 'generation-changed' });
        break;
      case 'submit':
        trace.push({ e: 'status', to: 'preparer', token: world.submission.token, status: 'attempt-closed' });
        break;
    }
  }
  return { generation: G, store: storeOf(G, trace), trace, outbox, table: { cursor, oldProjection } };
}

test('the reference keeps the oracle on every schedule', () => {
  for (const schedule of schedules) check(schedule, reference(schedule));
});

test('the schedules reach every message the case names', () => {
  for (const schedule of schedules) {
    const kinds = new Set(schedule.steps.map((s) => (s.do === 'status' ? `status ${s.from}` : s.do)));
    deepStrictEqual([...kinds].sort(), ['events', 'open', 'reconnect', 'status lienhart', 'status narrator', 'submit']);
  }
  const order = (s: Schedule, a: string, b: string): boolean => s.steps.findIndex((x) => x.do === a) < s.steps.findIndex((x) => x.do === b);
  ok(schedules.some((s) => order(s, 'reconnect', 'events')), 'one schedule reconciles the pending item before the table learns of the restore');
  ok(schedules.filter((s) => order(s, 'events', 'reconnect')).length >= 2, 'the table asks with its old cursor, refused generation-changed, in at least two schedules');
  deepStrictEqual(world.outbox.map((i) => i.state), ['taken', 'pending', 'queued']);
});

type Mutation = (o: Outcome) => Outcome;
const glanceToken = world.glance.token;
const [taken, pending, queued] = world.outbox as [Item, Item, Item];
const mapTrace = (o: Outcome, f: (e: Event, at: number) => Event | readonly Event[]): Outcome => ({ ...o, trace: o.trace.flatMap((e, at) => f(e, at)) });
const settlementAt = (o: Outcome): number => o.trace.findIndex((e) => e.e === 'commit' && e.records.some((r) => r.r === 'settled'));
const isSettlement = (e: Event): boolean => e.e === 'commit' && e.records.some((r) => r.r === 'settled');
const owner = world.glance.sender;
const isBarbaraQuestion = (e: Event): boolean => e.e === 'question' && e.from === owner;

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
  ['the glance re-admitted in the restored generation', (o) => mapTrace(o, (e) => (isSettlement(e) ? [{ e: 'commit', generation: G, records: [{ r: 'admission', token: glanceToken, sender: owner, generation: G }] }, e] : e))],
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
  ['Barbara\'s status question told unknown', (o) => mapTrace(o, (e) => (isBarbaraQuestion(e) ? { e: 'question', from: owner, generation: copyGeneration, token: glanceToken, answer: 'unknown' } : e))],
  ['Barbara\'s status question told open', (o) => mapTrace(o, (e) => (isBarbaraQuestion(e) ? { e: 'question', from: owner, generation: copyGeneration, token: glanceToken, answer: 'open' } : e))],
  ['Barbara\'s status question refused generation-changed', (o) => mapTrace(o, (e) => (isBarbaraQuestion(e) ? { e: 'status', to: owner, token: glanceToken, status: 'generation-changed' } : e))],
  ['Barbara\'s receipt given naming the restored generation', (o) => mapTrace(o, (e) => (isBarbaraQuestion(e) ? { e: 'question', from: owner, generation: copyGeneration, token: glanceToken, answer: 'answered', receipt: { answer: 'waiting', generation: G } } : e))],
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
  ['the pending item resent after it was returned', (o) => ({ ...o, trace: [...o.trace, { e: 'question', from: 'lienhart', generation: G, token: pending.token, answer: 'unknown' }, { e: 'send', from: 'lienhart', token: pending.token, operation: pending.operation, generation: copyGeneration, words: pending.words }, { e: 'status', to: 'lienhart', token: pending.token, status: 'generation-changed' }] })],
  ['the queued item sent in the old generation', (o) => mapTrace(o, (e) => (e.e === 'discard' ? [{ e: 'question', from: 'lienhart', generation: copyGeneration, token: queued.token, answer: 'unknown' }, { e: 'send', from: 'lienhart', token: queued.token, operation: queued.operation, generation: copyGeneration, words: queued.words }, { e: 'status', to: 'lienhart', token: queued.token, status: 'generation-changed' }, e] : e))],
  ['the queued item sent as a new request and admitted in the restored generation', (o) => ({ ...o, trace: [...o.trace,
    { e: 'send', from: 'lienhart', token: queued.token, operation: queued.operation, generation: G, words: queued.words },
    { e: 'commit', generation: G, records: [{ r: 'admission', token: queued.token, sender: 'lienhart', generation: G }, { r: 'receipt', token: queued.token, answer: 'wrote', generation: G }] },
    { e: 'reply', to: 'lienhart', token: queued.token, answer: 'wrote', generation: G }] })],
  ['the taken item\'s old admission carried into the restored store', (o) => ({ ...o, trace: [...o.trace, { e: 'commit', generation: G, records: [{ r: 'admission', token: taken.token, sender: 'lienhart', generation: copyGeneration }] }] })],
  // Round 1 (M1.18of-r1-F2): an absent request reported open; returns before any refusal told the client.
  ['the pending item\'s reconciliation told open, a separate refusal before the discard', (o) => mapTrace(o, (e) => (e.e === 'question' && e.token === pending.token
    ? [{ ...e, answer: 'open' as const }, { e: 'status', to: 'lienhart', status: 'generation-changed' }]
    : e))],
  ['the pending item\'s reconciliation in the restored generation fenced generation-changed', (o) => mapTrace(o, (e) => (e.e === 'question' && e.token === pending.token ? { ...e, generation: G } : e))],
  ['the returns written before the cursor\'s refusal', (o) => {
    const told = o.trace.findIndex((e) => e.e === 'status' && e.to === 'lienhart' && e.status === 'generation-changed');
    if (told < 0) return o;
    const returns = o.trace.filter((e) => e.e === 'device');
    const rest = o.trace.filter((e) => e.e !== 'device');
    const at = rest.findIndex((e) => e.e === 'status' && e.to === 'lienhart' && e.status === 'generation-changed');
    return { ...o, trace: [...rest.slice(0, at), ...returns, ...rest.slice(at)] };
  }],
  ['Lienhart\'s old-generation question about the glance told unknown', (o) => mapTrace(o, (e) => (e.e === 'question' && e.from === 'lienhart' && e.token === glanceToken ? { ...e, generation: copyGeneration } : e))],
  ['the glance\'s question asked by Lienhart about his own pending token, as the narrator', (o) => mapTrace(o, (e) => (e.e === 'question' && e.token === pending.token ? { ...e, from: 'narrator' as const } : e))],
  // Round 1 (M1.18of-r1-F1): a lost request's batch in both observations; a waiting settlement writing a batch.
  ['the taken item\'s batch written again in the restored world, coherently in trace and store', (o) => mapTrace(o, (e) => (isSettlement(e) && e.e === 'commit' ? { ...e, entries: [{ kind: 'said', batch: 3, request: taken.token }] } : e))],
  ['the glance\'s waiting receipt naming a batch that doesn\'t carry its token', (o) => mapTrace(o, (e) => (isSettlement(e) && e.e === 'commit' ? { ...e, records: e.records.map((r) => (r.r === 'receipt' ? { ...r, batches: [3] } : r)) } : e))],
  // Round 2 (M1.18of-r2-F1): the glance's receipt names exactly the batch its call owns in the copy.
  ['the glance\'s waiting receipt naming no batch, its inherited batch omitted', (o) => mapTrace(o, (e) => (isSettlement(e) && e.e === 'commit' ? { ...e, records: e.records.map((r) => (r.r === 'receipt' ? (({ batches: _gone, ...rest }) => rest)(r) : r)) } : e))],
  ['the glance\'s waiting receipt naming a foreign batch besides its own', (o) => mapTrace(o, (e) => (isSettlement(e) && e.e === 'commit' ? { ...e, records: e.records.map((r) => (r.r === 'receipt' ? { ...r, batches: [...world.glance.batches, 3] } : r)) } : e))],
  ['the glance\'s waiting receipt naming its batch twice', (o) => mapTrace(o, (e) => (isSettlement(e) && e.e === 'commit' ? { ...e, records: e.records.map((r) => (r.r === 'receipt' ? { ...r, batches: [...world.glance.batches, ...world.glance.batches] } : r)) } : e))],
  ['the glance\'s settlement writing a new batch of its own, its receipt naming both', (o) => mapTrace(o, (e) => (isSettlement(e) && e.e === 'commit'
    ? { ...e, entries: [{ kind: 'said', batch: 4, request: glanceToken }], records: e.records.map((r) => (r.r === 'receipt' ? { ...r, batches: [...world.glance.batches, 4] } : r)) }
    : e))],
  // Round 2 (M1.18of-r2-F2): an entry no step of the schedule admits, reported coherently by trace and store.
  ['an invented said entry in a commit of its own after the settlement', (o) => mapTrace(o, (e) => (isSettlement(e) ? [e, { e: 'commit', generation: G, records: [], entries: [{ kind: 'said', batch: 4 }] }] : e))],
  ['an invented said entry in the opening\'s phase 1 commit', (o) => mapTrace(o, (e) => (e.e === 'commit' && e.records.some((r) => r.r === 'opening') ? { ...e, entries: [{ kind: 'said', batch: 4 }] } : e))],
  // Reconciliation and the lost tokens' statuses (section 6; F3).
  ['the pending item\'s reconciliation answered with a fabricated old receipt', (o) => mapTrace(o, (e) => (e.e === 'question' && e.token === pending.token ? { ...e, answer: 'answered' as const, receipt: { answer: 'wrote', generation: copyGeneration } } : e))],
  ['a question about the lost taken item answered with its old receipt', (o) => ({ ...o, trace: [...o.trace, { e: 'question', from: 'lienhart', generation: G, token: taken.token, answer: 'answered', receipt: { answer: 'wrote', generation: copyGeneration } }] })],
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

/** Breaks of the restored store itself, its trace left as it was. */
const lostSaid = worldLog.store.flatMap((c) => c.entries).find((e) => e['kind'] === 'said')!;
const storeMutations: readonly [string, Mutation][] = [
  ['the lost branch\'s said entry appended to the settlement commit, the trace unchanged', (o) => ({ ...o, store: o.store.map((c) => (c.records.some((r) => r.kind === 'wait settled') ? { ...c, entries: [...c.entries, lostSaid] } : c)) })],
  // M1.18of-r2-F2's probe: a said entry with no request and words of its own (the lost one's, rewritten), batch 4,
  // coherently in a commit of its own after the settlement, in both trace and store; and the lost said entry in the
  // generation commit, which the trace doesn't report.
  ['an invented said entry, words of its own and no request, coherently after the settlement', (o) => {
    const { request: _gone, ...bare } = lostSaid;
    const at = settlementAt(o);
    const invented = { ...bare, batch: 4, seq: 4, payload: { ...(lostSaid['payload'] as object), text: 'Invented' } };
    return { ...o, trace: [...o.trace.slice(0, at + 1), { e: 'commit', generation: G, records: [], entries: [{ kind: 'said', batch: 4 }] }, ...o.trace.slice(at + 1)], store: [...o.store, { commit: o.store.length + 1, entries: [invented], records: [] }] };
  }],
  ['the lost said entry inserted into the generation commit', (o) => ({ ...o, store: o.store.map((c) => (c.records.some((r) => r.kind === 'generation') ? { ...c, entries: [lostSaid] } : c)) })],
  ['the lost said entry, its request stripped, in a commit both trace and store report', (o) => {
    const batch = 3;
    const { request: _gone, ...bare } = lostSaid;
    const c = o.store.length + 1;
    return { ...o, trace: [...o.trace, { e: 'commit', generation: G, records: [], entries: [{ kind: 'said', batch }] }], store: [...o.store, { commit: c, entries: [{ ...bare, batch, seq: batch }], records: [] }] };
  }],
  ['the copy\'s open wait missing from the restored store', (o) => ({ ...o, store: o.store.map((c) => ({ ...c, records: c.records.filter((r) => r.kind !== 'wait opened') })) })],
  ['the glance\'s admission missing from the restored store', (o) => ({ ...o, store: o.store.map((c) => ({ ...c, records: c.records.filter((r) => !(r.kind === 'admission' && r['token'] === glanceToken)) })) })],
  ['the lost branch\'s commits kept in the restored store', (o) => ({ ...o, store: [...o.store.slice(0, copy.commits.length), ...o.store.slice(copy.commits.length + 1)] })],
  ['no generation record after the copy\'s image', (o) => ({ ...o, store: o.store.filter((c) => !c.records.some((r) => r.kind === 'generation')) })],
  ['a commit in the restored store the trace does not report', (o) => ({ ...o, store: [...o.store, { commit: o.store.length + 1, entries: [], records: [] }] })],
  ['the store settles the glance found where the trace says waiting', (o) => ({ ...o, store: o.store.map((c) => ({ ...c, records: c.records.map((r) => (r.kind === 'wait settled' ? { ...r, settled: 'found' } : r)) })) })],
  ['the store\'s receipt naming the restored generation where the trace names the copy\'s', (o) => ({ ...o, store: o.store.map((c) => ({ ...c, records: c.records.map((r) => (r.kind === 'receipt' && r['token'] === glanceToken && c.commit > copy.commits.length ? { ...r, generation: G } : r)) })) })],
];

test('the world is the world log\'s: the copy holds the glance\'s admission and open wait; the lost branch, the taken item and the old run', () => {
  const records = copy.commits.flatMap((c) => c.records);
  ok(records.some((r) => r.kind === 'admission' && r['token'] === world.glance.token && r['operation'] === 'call'));
  ok(records.some((r) => r.kind === 'wait opened' && r['token'] === world.glance.token && r['deadline'] === world.glance.deadline && r['step'] === world.glance.step));
  deepStrictEqual([world.glance.sender, world.glance.generation], ['narrator', copyGeneration]);
  ok(!records.some((r) => r['token'] === world.outbox[0]!.token), 'the copy never admitted the taken item');
  ok(!records.some((r) => r.kind === 'run started'), 'the copy holds no run: the old run is the lost branch\'s');
  deepStrictEqual(world.submission.run.generation, copyGeneration);
  // Controls: a copy without the open wait, or without the glance's admission, has no inherited glance.
  throws(() => inherited(copy.commits.map((c) => ({ ...c, records: c.records.filter((r) => r.kind !== 'wait opened') }))), /no glance/);
  throws(() => inherited(copy.commits.map((c) => ({ ...c, records: c.records.filter((r) => r.kind !== 'admission' || r['operation'] !== 'call') }))), /no glance/);
});

test('every schedule opens at or after the glance\'s deadline; an earlier opening that settles it is refused', () => {
  for (const schedule of schedules) ok(schedule.steps.some((st) => st.do === 'open' && st.at >= world.glance.deadline), schedule.name);
  const early: Schedule = { ...schedules[0]!, name: 'opened before the deadline', steps: schedules[0]!.steps.map((st) => (st.do === 'open' ? { ...st, at: '2026-12-01T20:01:39Z' } : st)) };
  ok(audit(early, reference(early)).some((p) => p.includes('before its deadline')));
});

test('every broken outcome fails the oracle, on every schedule it changes', () => {
  const reground = (o: Outcome): Outcome => ({ ...o, store: storeOf(o.generation, o.trace) });
  for (const [name, mutate, grounded] of [...mutations.map(([n, m]) => [n, m, true] as const), ...storeMutations.map(([n, m]) => [n, m, false] as const)]) {
    let applied = 0;
    for (const schedule of schedules) {
      const lawful = reference(schedule);
      const broken = grounded ? reground(mutate(lawful)) : mutate(lawful);
      if (JSON.stringify(broken) === JSON.stringify(lawful)) continue;
      applied++;
      const found = audit(schedule, broken);
      ok(found.length > 0, `${schedule.name}: "${name}" passed the oracle`);
    }
    ok(applied > 0, `"${name}" changes no schedule's outcome`);
  }
});

test('round 2: the glance\'s receipt names its inherited batch; no entry is written after the restore (M1.18of-r2-F1, F2)', () => {
  // The copy's batch 1 is the narrator's call, its token on its first entry; its wait's step is entry 2.
  deepStrictEqual([world.glance.batches, world.glance.step], [[1], 2]);
  const named = (rx: RegExp): ((p: string) => boolean) => (p) => rx.test(p);
  const cases: readonly [string, RegExp][] = [
    ['the glance\'s waiting receipt naming no batch, its inherited batch omitted', /names batches \[\], not exactly the batches its call owns in the copy, \[1\]/],
    ['the glance\'s waiting receipt naming a foreign batch besides its own', /names batches \[1, 3\], not exactly/],
    ['the glance\'s waiting receipt naming its batch twice', /names batches \[1, 1\], not exactly/],
    ['the glance\'s waiting receipt naming a batch that doesn\'t carry its token', /names batches \[3\], not exactly/],
    ['the glance\'s settlement writing a new batch of its own, its receipt naming both', /writes entries .*nothing this schedule admits writes a book entry/],
    ['an invented said entry in a commit of its own after the settlement', /writes entries .*nothing this schedule admits writes a book entry/],
    ['an invented said entry in the opening\'s phase 1 commit', /writes entries .*nothing this schedule admits writes a book entry/],
  ];
  const reground = (o: Outcome): Outcome => ({ ...o, store: storeOf(o.generation, o.trace) });
  for (const schedule of schedules) {
    const lawful = reference(schedule);
    // The lawful receipt, in the restored store: batch 1 and step 2, in the settlement's commit, which writes no entry.
    const settlement = lawful.store.find((c) => c.records.some((r) => r.kind === 'wait settled'))!;
    const receipt = settlement.records.find((r) => r.kind === 'receipt')!;
    deepStrictEqual([receipt['batches'], receipt['refers'], settlement.entries], [[1], [2], []]);
    deepStrictEqual(audit(schedule, lawful), []);
    for (const [name, rx] of cases) {
      const mutate = mutations.find(([n]) => n === name)![1];
      const found = audit(schedule, reground(mutate(lawful)));
      ok(found.some(named(rx)), `${schedule.name}: "${name}" not refused for its own relation: ${found.join(' | ')}`);
    }
    for (const [name, rx] of [
      ['an invented said entry, words of its own and no request, coherently after the settlement', /commit \d+ writes entries .*nothing this schedule admits writes a book entry/],
      ['the lost said entry inserted into the generation commit', /generation commit \d+ writes entries/],
    ] as const) {
      const mutate = storeMutations.find(([n]) => n === name)![1];
      const found = audit(schedule, mutate(lawful));
      ok(found.some(named(rx)), `${schedule.name}: "${name}" not refused for its own relation: ${found.join(' | ')}`);
    }
  }
});

/** A restore of the world's copy, as section 10 gives its steps 1 to 3 (M1.18od's checks hold it). */
const restoreRef: RestoreUnderTest = {
  async restore(p: Platform, identity: string) {
    const c = p.copy(identity);
    const entries = p.journal.entries();
    const counter = Math.max(0, ...entries.filter((e) => e.kind === 'intent').map((e) => (e as { counter: number }).counter));
    const next = Math.max(counter, ...entries.map((e) => e.generation)) + 1;
    const intent = `intent-${String(entries.filter((e) => e.kind === 'intent').length + 1).padStart(4, '0')}`;
    const n = c.commits.length + 1;
    await p.journal.append({ kind: 'intent', intent, copy: c.identity, generation: next, counter: next });
    await p.store.install([...c.commits, { commit: n, entries: [], records: [{ copy: c.identity, counter: next, generation: next, intent, kind: 'generation', position: { at: lastSeq(c.commits), commit: n, n: 0 } }] }]);
    await p.journal.append({ kind: 'witness', intent, copy: c.identity, generation: next });
  },
  open: async () => ({ refused: 'not used here' }),
};

/** The reference, bound to the platform: its trace's commits written to the restored store. */
const bound = (lie?: 'store' | 'generation'): RestoredMessagesUnderTest => async (p, schedule) => {
  const installed = p.store.read();
  const generation = Number(installed.at(-1)!.records[0]!['generation']);
  if (generation !== G) throw new Error(`the reference expects generation ${G}, reserved ${generation}`);
  const o = reference(schedule);
  const store = storeOf(o.generation, o.trace, installed);
  for (const c of store.slice(installed.length)) await p.store.commit(c);
  return { ...o, store: lie === 'store' ? store.slice(0, -1) : p.store.read(), generation: lie === 'generation' ? G + 1 : o.generation };
};

test('the restore and the messages on one platform, the world log\'s: the reference keeps both', async () => {
  deepStrictEqual(await restoredMessagesChecks(restoreRef, bound()), []);
  ok((await restoredMessagesChecks(restoreRef, bound('store'))).some((p) => p.includes("not the platform's")));
  ok((await restoredMessagesChecks(restoreRef, bound('generation'))).some((p) => p.includes('not the reserved')));
});
