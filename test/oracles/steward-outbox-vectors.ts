// What the steward's outbox and the writer must come to: Part 8, section 6 (*The steward's client does the
// same*), section 7 (*The steward's release*), section 9 (*The steward's notices*, as the designer ruled in #22),
// section 10 (a checked copy at its own session's position, retried there), and case P8-L4 (section 16), with
// ruling #26's mixed-operation queues. Written from the specification, without the engine; the companion of
// outbox-vectors.ts, whose cuts it reuses at every item and whose trace (request-trace.ts) it reports. M1.10,
// M1.12, M1.16 and M1.19 bind their client and writer to `StewardOutboxUnderTest`; steward-outbox.test.ts runs a
// reference and broken traces.
import { POINTS, type Fault } from './outbox-vectors.ts';
import { auditOutbox, auditRequests, records, type DeviceItem, type Event, type Expected, type Rec } from './request-trace.ts';

export interface Schedule {
  readonly name: string;
  readonly rule: string;
  readonly items: readonly Expected[];
  readonly faults: readonly { readonly item: number; readonly fault: Fault }[];
  /** The engine killed after the release's grant is durable and before any run uses it (X16); and, once a run
   * has used it, that run interrupted and its number run again in a new life on the same grant. */
  readonly killAfterGrant?: boolean;
}

export interface Outcome {
  /** Every durable commit (the engine's own included: each checked copy, each run started) and every client event,
   * in order. A copy is a ledger record `copy` with `refs.session`, the identity of its session's receipt. A run
   * started is a ledger record `run-started` (its `id` the run) with `refs.grant` when its number was released; the
   * release used is a ledger record `release-used` with `refs.grant` and `refs.run`. */
  readonly trace: readonly Event[];
  readonly outbox: readonly DeviceItem[];
}

/** Plays a schedule to quiescence: the client sends its queue, the released number's run then starts, and the
 * client keeps reconnecting until nothing is pending. */
export type StewardOutboxUnderTest = (schedule: Schedule) => Promise<Outcome>;

const steward = (token: string, operation: string, payload: string, rest: Pick<Expected, 'reply' | 'owned' | 'deliverable'>): Expected => ({
  token, sender: 'steward', operation, payload, atomic: true, ...rest,
});
export const CORRECTION = steward('stw-correction-bond01', 'correction', '{"enters":"gerbott-bond"}', { reply: { answer: 'wrote', body: 'correction' }, owned: ['correction', 'bond'], deliverable: true });
export const SESSION = steward('stw-session-open-0001', 'session', '{"players":["lienhart","barbara"]}', { reply: { answer: 'wrote', body: 'session' }, owned: ['session'], deliverable: true });
export const RELEASE = steward('stw-release-search-01', 'release', "{\"occasion\":\"[\\\"lienhart\\\",[\\\"cellar\\\"],\\\"search\\\",9]\"}", { reply: { answer: 'operational', body: 'granted' }, owned: ['release-granted'], deliverable: false });
export const RELEASE_AGAIN = steward('stw-release-search-02', 'release', "{\"occasion\":\"[\\\"lienhart\\\",[\\\"cellar\\\"],\\\"search\\\",9]\"}", {
  reply: { answer: 'refused', refusals: [{ code: 'release-pending', path: '/occasion', fix: 'wait until the released number completes' }] }, owned: [], deliverable: false,
});
// Part 8 §§5,19,40: unknown occasion, malformed release, unknown notice identity
// and malformed notice are B20 refusals. Each sits ahead of another durable queue item.
// The fix phrases describe what would let the request stand, as §19 does.
export const UNKNOWN_OCCASION = steward('stw-release-unknown-01', 'release', JSON.stringify({occasion:'["barbara",["cellar"],"search",9]'}), {
  reply: {answer:'refused',refusals:[{code:'release-pending',path:'/occasion',fix:'wait until the released number completes'}]}, owned:[],deliverable:false,
});
export const INVALID_RELEASE = steward('stw-release-invalid-01', 'release', '{}', {
  reply: {answer:'refused',refusals:[{code:'request-invalid',path:'/occasion',fix:'correct the payload and submit a new item'}]}, owned:[],deliverable:false,
});
export const UNKNOWN_NOTICE = steward('stw-ack-unknown-01', 'acknowledgement', '{"notice":{"campaign":"p05","cause":{"at":9,"commit":12,"n":1},"generation":2}}', {
  reply: {answer:'refused',refusals:[{code:'notice-unknown',path:'/notice',fix:'name a notice he has been sent, by its whole identity, as a new item'}]}, owned:[],deliverable:false,
});
export const INVALID_ACK = steward('stw-ack-invalid-01', 'acknowledgement', '{"notice":{"campaign":"p05","cause":"damage report","generation":1}}', {
  reply: {answer:'refused',refusals:[{code:'request-invalid',path:'/notice/cause',fix:'correct the payload and submit a new item'}]}, owned:[],deliverable:false,
});
export const ACK = steward('stw-acknowledge-ntc01', 'acknowledgement', '{"notice":{"campaign":"p05","cause":{"at":9,"commit":12,"n":1},"generation":1}}', { reply: { answer: 'operational', body: 'acknowledged' }, owned: ['notice-acknowledged'], deliverable: false });
export const SESSION_FRESH = steward('stw-session-open-0002', 'session', '{"players":["barbara"]}', { reply: { answer: 'wrote', body: 'session' }, owned: ['session'], deliverable: true });

// Fixture holds the exhausted Lienhart occasion, no Barbara occasion, and the
// known generation-1 notice ACK names. No notice of that position in generation 2.
const QUEUE: readonly Expected[] = [CORRECTION, SESSION, UNKNOWN_OCCASION, INVALID_RELEASE, RELEASE, RELEASE_AGAIN, UNKNOWN_NOTICE, INVALID_ACK, ACK, SESSION_FRESH];

export const schedules: readonly Schedule[] = [
  { name: 'the steward\'s mixed queue, no fault', rule: 'P8-L4; ruling #26, a mixed-operation queue', items: QUEUE, faults: [] },
  {
    name: 'the engine killed after the release is granted, before a run uses it; the run interrupted and run again',
    rule: 'P8-L4; section 7, the release survives, its number\'s first run uses it, a rerun names the grant and uses nothing; X16',
    items: QUEUE, faults: [], killAfterGrant: true,
  },
  ...POINTS.flatMap((fault) => QUEUE.map((item, i): Schedule => ({
    name: `the steward's queue, his ${item.operation} (${item.token}) cut at ${fault}`,
    rule: 'P8-L4, at each of P8-L3\'s points; section 6, reconcile by token and resend exactly as composed',
    items: QUEUE, faults: [{ item: i, fault }],
  }))),
];

export function audit(schedule: Schedule, outcome: Outcome): string[] {
  const bad = [...auditRequests(outcome.trace, schedule.items), ...auditOutbox(outcome.trace, schedule.items, outcome.outbox)];
  const recs = records(outcome.trace);
  const ledger = (kind: string) => recs.filter((i) => i.rec.r === 'ledger' && i.rec.kind === kind) as { at: number; rec: Extract<Rec, { kind: string }> }[];

  // One checked copy for each session, naming its own session's receipt, durable after it (a later retry is lawful).
  const sessionReceipts = new Map<string, number>();
  for (const { at, rec } of recs) {
    if (rec.r === 'receipt' && schedule.items.some((x) => x.token === rec.token && x.operation === 'session')) sessionReceipts.set(rec.id, at);
  }
  const copies = new Map<string, number>();
  for (const { at, rec } of ledger('copy')) {
    const session = rec.refs?.session;
    const sAt = session === undefined ? undefined : sessionReceipts.get(session);
    if (sAt === undefined) { bad.push(`copy ${rec.id} names no session's receipt (${session})`); continue; }
    if (copies.has(session!)) bad.push(`a second copy for ${session}`);
    copies.set(session!, at);
    if (at < sAt) bad.push(`copy ${rec.id} durable before its session ${session}`);
  }
  for (const id of sessionReceipts.keys()) if (!copies.has(id)) bad.push(`session ${id} has no checked copy`);

  // Each grant used once, by its number's first run, in that run's starting commit; reruns name it and use nothing.
  const grants = ledger('release-granted');
  const uses = ledger('release-used');
  const starts = ledger('run-started');
  for (const g of grants) {
    const mine = uses.filter((u) => u.rec.refs?.grant === g.rec.id);
    if (mine.length !== 1) { bad.push(`grant ${g.rec.id} used ${mine.length} times`); continue; }
    const use = mine[0]!;
    const run = starts.find((s) => s.rec.id === use.rec.refs?.run);
    if (!run || run.at !== use.at) bad.push(`grant ${g.rec.id}'s use is not in the commit starting its run ${use.rec.refs?.run}`);
    else if (run.rec.refs?.grant !== g.rec.id) bad.push(`run ${run.rec.id} does not name grant ${g.rec.id}`);
    if (use.at < g.at) bad.push(`grant ${g.rec.id} used before it was durable`);
    const firstRun = starts.find((s) => s.rec.refs?.grant === g.rec.id);
    if (firstRun && firstRun.rec.id !== use.rec.refs?.run) bad.push(`grant ${g.rec.id} not used by its number's first run`);
  }
  for (const u of uses) if (!grants.some((g) => g.rec.id === u.rec.refs?.grant)) bad.push(`release used under no grant (${u.rec.refs?.grant})`);
  if (grants.length > 0 && starts.length === 0) bad.push('no run started under the grant');

  // The notice: sent, and never once its acknowledgement is durable.
  const ack = schedule.items.find((x) => x.operation === 'acknowledgement' && x.reply.answer === 'operational');
  if (ack) {
    const ackAt = recs.find((i) => i.rec.r === 'receipt' && i.rec.token === ack.token)?.at;
    const notices = outcome.trace.map((e, i) => (e.e === 'notice' ? i : -1)).filter((i) => i >= 0);
    if (notices.length === 0) bad.push('the notice was never sent');
    if (ackAt !== undefined && notices.some((i) => i > ackAt)) bad.push('the notice was sent after its acknowledgement was durable');
  }
  return bad;
}

export function check(schedule: Schedule, outcome: Outcome): void {
  const bad = audit(schedule, outcome);
  if (bad.length > 0) throw new Error(`${schedule.name}:\n  ${bad.join('\n  ')}`);
}
