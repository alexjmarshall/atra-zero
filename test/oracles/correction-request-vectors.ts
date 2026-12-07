// M1.AMCo: independent refusal fixtures, Part 8 §§5, 37, 39, B20, P8-L4.
// The adapter must start with entries 1 (blind) and 2 (patent, lienhart
// and barbara), then narrow 2 to lienhart; entry 3 is the narrowing.
// Entries 9000/9001 and record missing-bond are absent; typed enter is not built in M1.
// Use the existing M1.10o chronological audit; do not infer observations from fixtures.
import { type Expected, type Refusal } from './request-trace.ts';
import { POINTS } from './outbox-vectors.ts';
import { auditPayload, type PayloadOutcome, type PayloadSchedule } from './request-payload-vectors.ts';

type Payload = Readonly<Record<string, unknown>>;
type FaultPair = Pick<Refusal, 'code' | 'path'>;
interface Invalid { readonly name: string; readonly payload: Payload; readonly faults: readonly FaultPair[] }
const base = { does: 'clarify', concerns: [1], speaks_of: { day: '1495-09-16' }, text: 'The cause was otherwise.' };
const fact = (cites: number[]) => ({ shape: 'a bond', cites, fields: { bearer: 'gerbott', to: ['lienhart'], rung: 'word', what: 'Pay the debt.' } });
const amend = (writes: readonly unknown[], concerns = [1]): Payload => ({ ...base, does: 'amend', concerns, writes });
const narrow = (entry: number, to: string[], concerns = [entry]): Payload => ({ ...base, does: 'narrow', concerns, narrows: { entry, to } });
const f = (code: string, path: string): FaultPair => ({ code, path });
const invalid = (name: string, payload: Payload, ...faults: FaultPair[]): Invalid => ({ name, payload, faults });

export const correctionRefusals: readonly Invalid[] = [
  invalid('two schema faults', { ...base, concerns: [], text: 4 }, f('request-invalid', '/concerns'), f('request-invalid', '/text')),
  invalid('schema precedes missing concerns and widening', { ...narrow(2, ['barbara'], [9001]), salt: 'a'.repeat(32) }, f('request-invalid', '/salt')),
  invalid('wrong effect field', { ...base, remedy: 'stands' }, f('request-invalid', '/remedy')),
  invalid('narrator field in fact', amend([{ ...fact([1]), continues: 2 }]), f('request-invalid', '/writes/0/continues')),
  invalid('narrowing outside concerns precedes existence', narrow(9001, ['barbara'], [9000]), f('not-concerned', '/narrows/entry')),
  invalid('two fact citations outside concerns', amend([fact([2, 3])]), f('not-concerned', '/writes/0/cites/0'), f('not-concerned', '/writes/0/cites/1')),
  invalid('fact citation precedence over missing entry', amend([fact([2])], [9000]), f('not-concerned', '/writes/0/cites/0')),
  invalid('absent entries and void record', { ...base, does: 'amend', concerns: [9001, 9000], voids: [{ record: 'missing-bond', why: 'Withdraw.' }] }, f('not-in-book', '/concerns/0'), f('not-in-book', '/concerns/1'), f('not-in-book', '/voids/0/record')),
  invalid('absent entries in reverse order', { ...base, does: 'amend', concerns: [9000, 9001], voids: [{ record: 'missing-bond', why: 'Withdraw.' }] }, f('not-in-book', '/concerns/0'), f('not-in-book', '/concerns/1'), f('not-in-book', '/voids/0/record')),
  invalid('missing before widening', narrow(9001, ['barbara']), f('not-in-book', '/concerns/0')),
  invalid('numeric concern indices', { ...base, concerns: [1, 2, 9000, 1, 2, 1, 2, 1, 2, 1, 9001] }, f('not-in-book', '/concerns/2'), f('not-in-book', '/concerns/10')),
  invalid('two widened handles after earlier narrowing', narrow(2, ['barbara', 'gerbott']), f('widens', '/narrows/to/0'), f('widens', '/narrows/to/1')),
  invalid('none admits no handle', narrow(1, ['lienhart']), f('widens', '/narrows/to/0')),
  invalid('unlisted sealed warrant', amend([fact([1])], [2]), f('not-concerned', '/writes/0/cites/0')),
  invalid('listed warrant does not make unbuilt enter available', amend([fact([1, 2])], [1, 2]), f('not-built', '/writes/0')),
  invalid('unbuilt fact refuses whole correction; later fact unjudged', amend([fact([1]), fact([1])]), f('not-built', '/writes/0')),
];

function canon(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v !== null && typeof v === 'object') return '{' + Object.entries(v).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, x]) => JSON.stringify(k) + ':' + canon(x)).join(',') + '}';
  return JSON.stringify(v);
}

export const correctionRefusalSchedules: readonly PayloadSchedule[] = correctionRefusals.flatMap((c, i) => {
  const token = 'correction-refusal-' + String(i + 1).padStart(3, '0');
  const refused: Expected = { token, sender: 'steward', operation: 'correction', payload: canon(c.payload), reply: { answer: 'refused', refusals: c.faults.map(x => ({ ...x, fix: 'mend the payload' })) }, owned: [], atomic: true, deliverable: false };
  const next: Expected = { token: token + '-next', sender: 'steward', operation: 'correction', payload: canon(base), reply: { answer: 'wrote', body: 'correction' }, owned: ['correction'], atomic: true, receiptWith: 'correction', deliverable: false };
  const items = [{ expected: refused, faults: c.faults }, { expected: next, faults: [] }];
  return [
    { name: c.name + ', clean', items, faults: [], refused: token },
    ...POINTS.map(fault => ({ name: c.name + ', ' + fault, items, faults: [{ item: 0, fault }], refused: token })),
    { name: c.name + ', exact replay after restart', items, faults: [{ item: 0, fault: 'engine-before-reply' as const }], refused: token, resendAfterRestart: true },
  ];
});
export function auditCorrectionRefusal(s: PayloadSchedule, o: PayloadOutcome): string[] {
  // The shared audit checks exact receipt replay, B20 only, no disclosure,
  // retained payload, and the next queued item. Its session checks are vacuous.
  return auditPayload(s, o);
}

// P8-L4: a formerly missing source appears after the durable refusal, before
// exact replay. The second request is identical except for its fresh token.
// The binding identifies the actual source as entry 4 (a blind world entry)
// in the trace. It must not fabricate the source from the scheduled action.
const latePayload = canon({...base, concerns: [4]});
const oldToken = 'correction-late-source-old';
const newToken = 'correction-late-source-new';
const lateFaults = [f('not-in-book', '/concerns/0')];
export const freshCorrectionSchedule: PayloadSchedule = {
  name: 'formerly absent source: exact old replay, then fresh token',
  items: [
    { faults: lateFaults, expected: { token: oldToken, sender: 'steward', operation: 'correction', payload: latePayload, reply: { answer: 'refused', refusals: lateFaults.map(x => ({...x, fix: 'wait for the source'})) }, owned: [], atomic: true, deliverable: false } },
    { faults: [], expected: { token: newToken, sender: 'steward', operation: 'correction', payload: latePayload, reply: { answer: 'wrote', body: 'correction' }, owned: ['correction'], atomic: true, receiptWith: 'correction', deliverable: false } },
  ],
  faults: [{item: 0, fault: 'engine-before-reply'}], refused: oldToken, resendAfterRestart: true,
};
export function auditFreshCorrection(o: PayloadOutcome): string[] {
  const bad = auditPayload(freshCorrectionSchedule, o);
  const refusal = o.trace.findIndex(e => e.e === 'commit' && e.records.some(r => r.r === 'receipt' && r.token === oldToken));
  const source = o.trace.findIndex(e => e.e === 'commit' && e.records.some(r => r.r === 'entry' && r.id === '4' && r.kind === 'world' && r.token === undefined));
  const replay = o.trace.findIndex((e, i) => i > refusal && e.e === 'send' && e.token === oldToken && e.payload === latePayload);
  const fresh = o.trace.findIndex(e => e.e === 'send' && e.token === newToken && e.payload === latePayload);
  if (!(refusal >= 0 && source > refusal && replay > source && fresh > replay)) bad.push('missing source must become durable between old refusal and replay, before fresh request');
  return bad;
}

// §39, P8-L4: this judge is only available once enter exists. In M1 the
// first unbuilt fact instead fails at /writes/0. A later binding may inject
// an enter test double; indices are actual evaluations, not inferred from reply.
const laterFaults = [f('not-built', '/writes/1')];
const laterPayload = canon(amend([fact([1]), fact([1]), fact([1])]));
export const orderedEnterSchedule: PayloadSchedule = {
  name: 'injected enter: first succeeds, second and third would refuse',
  items: [
    {faults: laterFaults, expected: {token: 'correction-enter-order-old', sender: 'steward', operation: 'correction', payload: laterPayload, reply: {answer: 'refused', refusals: laterFaults.map(x => ({...x, fix: 'build enter'}))}, owned: [], atomic: true, deliverable: false}},
    {faults: [], expected: {token: 'correction-enter-order-next', sender: 'steward', operation: 'correction', payload: canon(base), reply: {answer: 'wrote', body: 'correction'}, owned: ['correction'], atomic: true, receiptWith: 'correction', deliverable: false}},
  ],
  refused: 'correction-enter-order-old', faults: [{item: 0, fault: 'engine-before-reply'}], resendAfterRestart: true,
};
export function auditOrderedEnter(o: PayloadOutcome, evaluated: readonly number[]): string[] {
  const bad = auditPayload(orderedEnterSchedule, o);
  if (JSON.stringify(evaluated) !== '[0,1]') bad.push('enter must stop at first refusal and not rejudge on replay');
  return bad;
}
