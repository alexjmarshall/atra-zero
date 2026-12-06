// Part 8 §§5, 6, 33, 36; P8-L3/L4. Independent request-payload conformance
// fixtures: the expected refusal follows the adopted rule, not a validator or engine.
// Fixture: lienhart owns character hans, barbara owns greta; clerk is an NPC;
// Only lienhart and barbara are registered players; absent, missing and unknown-* are not.
// The sender's credential, not the payload, is trusted. Part 8 §38 fixes refusal precedence and path order.
// The adapter uses the same chronological request/outbox trace as M1.10o, observing
// actual commits, deliveries and device writes; never fill in missing observations
// from the schedule. The payload must be retained as canonical JSON, even when invalid.
import { auditOutbox, auditRequests, records, type Event, type Expected, type Refusal, type DeviceItem } from './request-trace.ts';
import { POINTS, type Fault } from './outbox-vectors.ts';

type Operation = 'message' | 'aside' | 'session';
type ObjectPayload = Readonly<Record<string, unknown>>;
type ExpectedFault = Pick<Refusal, 'code' | 'path'>;
interface Invalid {
  readonly name: string;
  readonly operation: Operation;
  readonly payload: ObjectPayload;
  readonly faults: readonly ExpectedFault[];
}
const malformed = 'I say "Good day';
const message = { character: 'hans', text: 'I pay Kirchner.' };
const invalid = (name: string, operation: Operation, payload: ObjectPayload, ...faults: ExpectedFault[]): Invalid => ({ name, operation, payload, faults });
const schema = (path: string): ExpectedFault => ({ code: 'request-invalid', path });
const unregistered = (path: string): ExpectedFault => ({ code: 'unregistered', path });

export const invalidCases: readonly Invalid[] = [
  invalid('message without character', 'message', { text: message.text }, schema('/character')),
  invalid('message without text', 'message', { character: 'hans' }, schema('/text')),
  invalid('message with invalid character handle', 'message', { ...message, character: 'Invalid handle' }, schema('/character')),
  invalid('message with nonstring text', 'message', { ...message, text: 17 }, schema('/text')),
  invalid('message claiming another sender', 'message', { ...message, player: 'barbara' }, schema('/player')),
  invalid('message with an invalid nested tap', 'message', { ...message, declares: { stop: '7', pass: true } }, schema('/declares/stop')),
  invalid('message naming another player character', 'message', { ...message, character: 'greta' }, unregistered('/character')),
  invalid('message naming an NPC', 'message', { ...message, character: 'clerk' }, unregistered('/character')),
  invalid('message naming an absent character', 'message', { ...message, character: 'absent' }, unregistered('/character')),
  invalid('schema refusal precedes registration and quotation checks', 'message', { character: 'greta', text: malformed, player: 'barbara' }, schema('/player')),
  // §38: stop after the first failing check, not after the first fault in it.
  invalid('NPC and malformed quotation: registration alone', 'message', { character: 'clerk', text: malformed }, unregistered('/character')),
  invalid('foreign character and malformed quotation: registration alone', 'message', { character: 'greta', text: malformed }, unregistered('/character')),
  invalid('absent character and malformed quotation: registration alone', 'message', { character: 'absent', text: malformed }, unregistered('/character')),
  invalid('quotation refusal after schema and registration checks', 'message', { character: 'hans', text: malformed }, { code: 'quotation-malformed', path: '/text/6' }),
  invalid('aside without text', 'aside', {}, schema('/text')),
  invalid('aside with nonstring text', 'aside', { text: 17 }, schema('/text')),
  invalid('aside with a character field', 'aside', { text: 'I pay Kirchner.', character: 'hans' }, schema('/character')),
  invalid('session without players', 'session', {}, schema('/players')),
  invalid('session with empty players', 'session', { players: [] }, schema('/players')),
  invalid('session with repeated player', 'session', { players: ['lienhart', 'lienhart'] }, schema('/players')),
  invalid('session with nonhandle player', 'session', { players: ['lienhart', 17] }, schema('/players/1')),
  invalid('session with nonarray players', 'session', { players: 'lienhart' }, schema('/players')),
  invalid('session with sender-supplied number', 'session', { players: ['lienhart'], session: 99 }, schema('/session')),
  invalid('session with unregistered player', 'session', { players: ['absent'] }, unregistered('/players/0')),
  invalid('session with two unregistered players', 'session', { players: ['absent', 'missing'] }, unregistered('/players/0'), unregistered('/players/1')),
  invalid('session with two unregistered players reversed', 'session', { players: ['missing', 'absent'] }, unregistered('/players/0'), unregistered('/players/1')),
  invalid('session faults use numeric array index order', 'session',
    { players: ['lienhart', 'barbara', ...Array.from({ length: 10 }, (_, i) => 'unknown-' + i)] },
    ...Array.from({ length: 10 }, (_, i) => unregistered('/players/' + (i + 2)))),
  invalid('session schema faults alone in numeric order', 'session',
    { players: ['absent', 'missing', 2, 'u3', 'u4', 'u5', 'u6', 'u7', 'u8', 'u9', 10] },
    schema('/players/2'), schema('/players/10')),
  invalid('session schema refusal precedes registration check', 'session', { players: ['absent'], session: 99 }, schema('/session')),
  invalid('message with two independent schema faults', 'message', { ...message, character: 'Invalid handle', text: 17 }, schema('/character'), schema('/text')),
];

// Canonical form for the fixture's JSON values only; none uses nonfinite numbers,
// exotic Unicode keys or non-JSON values. Do not depend on engine canonicalization.
function canon(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canon).join(',') + ']';
  if (value !== null && typeof value === 'object') return '{' + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, v]) => JSON.stringify(key) + ':' + canon(v)).join(',') + '}';
  return JSON.stringify(value);
}
export interface PayloadItem {
  readonly expected: Expected;
  readonly faults: readonly ExpectedFault[];
  readonly session?: { readonly number: number; readonly players: readonly string[] };
}
export interface PayloadSchedule {
  readonly name: string;
  readonly items: readonly PayloadItem[];
  readonly faults: readonly { readonly item: number; readonly fault: Fault }[];
  readonly refused: string;
  /** Explicit exact request replay across the engine kill, not the client's
   * automatic reconciliation after an answered status. */
  readonly resendAfterRestart?: boolean;
}
/** An anchor is observed from the real restore journal, not from the schedule or
 * from a copy record. Resolve its actual generation and commit to the receipt
 * identity at that position; an unmatched anchor has no sessionReceiptId. */
export type PayloadEvent = Event | { readonly e: 'anchor'; readonly sessionReceiptId?: string } | { readonly e: 'restart' };
export interface PayloadOutcome {
  readonly trace: readonly PayloadEvent[];
  readonly outbox: readonly DeviceItem[];
  /** Actual durable knowledge:session entry payloads, keyed by observed entry identity.
   * Obtain these from the book, not the request or the reply. */
  readonly sessions: readonly { readonly entryId: string; readonly number: number; readonly players: readonly string[] }[];
}
export type PayloadUnderTest = (schedule: PayloadSchedule) => Promise<PayloadOutcome>;

function refusedItem(c: Invalid, token: string): PayloadItem {
  return { faults: c.faults, expected: { token, sender: c.operation === 'session' ? 'steward' : 'lienhart', operation: c.operation, payload: canon(c.payload), reply: { answer: 'refused', refusals: c.faults.map(f => ({ ...f, fix: 'mend the payload' })) }, owned: [], atomic: true, deliverable: false } };
}
function accepted(token: string, operation: Operation, payload: ObjectPayload, session?: PayloadItem['session']): PayloadItem {
  const body = operation === 'message' ? 'said' : operation;
  return { faults: [], ...(session ? { session } : {}), expected: { token, sender: operation === 'session' ? 'steward' : 'lienhart', operation, payload: canon(payload), reply: { answer: 'wrote', body }, owned: [body], atomic: true, deliverable: true } };
}
const firstPlayers = ['lienhart', 'barbara'];
const nextPlayers = ['barbara'];
const first = accepted('payload-first-session-01', 'session', { players: firstPlayers }, { number: 1, players: firstPlayers });
const second = accepted('payload-next-session-02', 'session', { players: nextPlayers }, { number: 2, players: nextPlayers });
const following = accepted('payload-following-msg-01', 'message', { character: 'hans', text: 'I leave the shop.' });

export const payloadSchedules: readonly PayloadSchedule[] = invalidCases.flatMap((c, i) => {
  const bad = refusedItem(c, 'payload-refused-' + String(i + 1).padStart(3, '0'));
  const items = c.operation === 'session' ? [first, bad, second] : [bad, following];
  const index = c.operation === 'session' ? 1 : 0;
  return [{ name: c.name + ', clean', items, faults: [], refused: bad.expected.token },
    ...POINTS.map(fault => ({ name: c.name + ', ' + fault, items, faults: [{ item: index, fault }], refused: bad.expected.token })),
    { name: c.name + ', engine killed before reply, exact resend', items,
      faults: [{ item: index, fault: 'engine-before-reply' as const }], refused: bad.expected.token, resendAfterRestart: true }];
});

// §38: the sequence is prescribed, and each path occurs exactly once. Sorting the
// observed pairs would incorrectly accept a reordered receipt and its exact replay.
const pairs = (faults: readonly ExpectedFault[]): string[] => faults.map(f => JSON.stringify([f.code, f.path]));
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Check independent code/path expectations; the exact stands_if wording is not
 * specified. After validating its shape, use the durable receipt's own wording
 * in M1.10o's exact replay/identity/atomicity/queue/disclosure relations. This
 * does not let the actual receipt choose its refusal code or path. */
export function auditPayload(schedule: PayloadSchedule, outcome: PayloadOutcome): string[] {
  const trace = outcome.trace.filter((e): e is Event => e.e !== 'anchor' && e.e !== 'restart');
  const recs = records(trace);
  const bad: string[] = [];
  const expected = schedule.items.map(({ expected: x, faults }) => {
    if (faults.length === 0) return x;
    const receipt = recs.find(i => i.rec.r === 'receipt' && i.rec.token === x.token)?.rec;
    if (receipt?.r !== 'receipt' || receipt.reply.answer !== 'refused') {
      bad.push(x.token + ': no durable refusal'); return x;
    }
    const actual = receipt.reply.refusals;
    if (!same(pairs(actual), pairs(faults)) || actual.some(f => typeof f.fix !== 'string' || f.fix.length === 0)) {
      bad.push(x.token + ': incorrect refusal code/path or missing repair advice');
    }
    return { ...x, reply: receipt.reply };
  });
  bad.push(...auditRequests(trace, expected), ...auditOutbox(trace, expected, outcome.outbox));
  // Each refusal is B20, with precisely admission and receipt. No unowned
  // world entry or unrelated ledger write may be hidden in the same commit.
  const refusal = recs.find(i => i.rec.r === 'receipt' && i.rec.token === schedule.refused);
  if (refusal) {
    const commit = trace[refusal.at];
    if (commit?.e !== 'commit' || commit.records.length !== 2 ||
      !commit.records.some(r => r.r === 'admission' && r.token === schedule.refused)) bad.push('B20 must contain only its admission and refusal');
  }
  // Explicit lost-reply and racing-resend controls must actually exercise
  // repeated sends. Other faults may settle by token status, lawfully.
  const cut = schedule.faults[0]?.fault;
  const sends = trace.filter(e => e.e === 'send' && e.token === schedule.refused);
  if ((cut === 'reply-lost' || cut === 'racing-resends') && sends.length < 2) bad.push('resend not exercised');
  if (cut === 'engine-before-reply') {
    const send = outcome.trace.findIndex(e => e.e === 'send' && e.token === schedule.refused);
    const committed = outcome.trace.findIndex(e => e.e === 'commit' && e.records.some(r => r.r === 'receipt' && r.token === schedule.refused));
    const restart = outcome.trace.findIndex((e, i) => i > send && e.e === 'restart');
    const answer = outcome.trace.findIndex(e => (e.e === 'reply' || (e.e === 'question' && e.answer === 'answered')) && e.token === schedule.refused);
    if (send < 0 || committed <= send || restart <= committed || answer <= restart) bad.push('engine-before-reply cut not exercised');
    if (schedule.resendAfterRestart) {
      const replay = outcome.trace.findIndex((e, i) => i > restart && e.e === 'send' && e.token === schedule.refused);
      const reply = outcome.trace.findIndex((e, i) => i > replay && e.e === 'reply' && !e.lost && e.token === schedule.refused);
      if (replay <= restart || reply <= replay || answer <= replay) bad.push('exact post-restart resend and reply not exercised');
    }
  }
  // Only successful B12 receipts have anchors/copies, and the journal must
  // anchor the successful receipt before any reply or answered status.
  const wantedSessions = schedule.items.filter(i => i.session !== undefined);
  const sessionIds = new Set<string>();
  const receiptIds = new Set<string>();
  for (const item of wantedSessions) {
    const x = item.expected;
    const entry = recs.find(i => i.rec.r === 'entry' && i.rec.token === x.token && i.rec.kind === 'session')?.rec;
    const receipt = recs.find(i => i.rec.r === 'receipt' && i.rec.token === x.token)?.rec;
    if (entry?.r !== 'entry' || receipt?.r !== 'receipt') { bad.push(x.token + ': missing session entry or receipt'); continue; }
    sessionIds.add(entry.id); receiptIds.add(receipt.id);
    const actual = outcome.sessions.filter(s => s.entryId === entry.id);
    if (actual.length !== 1 || actual[0]?.number !== item.session?.number || !same(actual[0]?.players, item.session?.players)) bad.push(x.token + ': incorrect session number or players');
    const commitAt = outcome.trace.findIndex(e => e.e === 'commit' && e.records.some(r => r.r === 'receipt' && r.id === receipt.id));
    const anchors = outcome.trace.map((e, i) => e.e === 'anchor' && e.sessionReceiptId === receipt.id ? i : -1).filter(i => i >= 0);
    const copies = outcome.trace.map((e, i) => e.e === 'commit' ? e.records.filter(r => r.r === 'ledger' && r.kind === 'copy' && r.refs?.session === receipt.id).map(() => i) : []).flat();
    const firstReply = outcome.trace.findIndex(e => (e.e === 'reply' || (e.e === 'question' && e.answer === 'answered')) && e.token === x.token);
    if (anchors.length !== 1 || anchors[0]! <= commitAt || firstReply < 0 || anchors[0]! >= firstReply) bad.push(x.token + ': B12 anchor absent, repeated or too late');
    if (copies.length !== 1 || anchors.length !== 1 || copies[0]! <= anchors[0]!) bad.push(x.token + ': B12 checked copy absent, repeated or before anchor');
    if (anchors.length === 1 && outcome.trace.some((e, i) => i <= anchors[0]! && e.e === 'deliver' && e.token === x.token)) bad.push(x.token + ': B12 opening delivered before anchor');
  }
  for (const entry of outcome.sessions) if (!sessionIds.has(entry.entryId)) bad.push('unexpected session entry ' + entry.entryId);
  for (const e of outcome.trace) if (e.e === 'anchor' && !receiptIds.has(e.sessionReceiptId ?? '')) bad.push('anchor not owed by a B12 receipt');
  for (const i of recs) if (i.rec.r === 'ledger' && i.rec.kind === 'copy' && !receiptIds.has(i.rec.refs?.session ?? '')) bad.push('copy not owed by a B12 receipt');
  return bad;
}

export function checkPayload(schedule: PayloadSchedule, outcome: PayloadOutcome): void {
  const bad = auditPayload(schedule, outcome);
  if (bad.length) throw new Error(schedule.name + ':\n' + bad.join('\n'));
}
