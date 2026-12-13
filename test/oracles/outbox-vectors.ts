// What a player's outbox and the writer must come to, whatever is killed and whatever reply is lost: Part 8,
// section 5 (*Claim, admission, receipt*; *Resends*; *A malformed message is refused in the ledger alone*) and
// section 6 (*Outboxes*), case P8-L3 (section 16), with the designer's rulings #23 and #29 (a malformed message
// refused in the ledger alone, its words kept, the message behind it sent once the refusal is durable and final,
// the corrected one a new request) and #26 (the operation is what he chose when he submitted it, never worked out
// from his words). Written from the specification, without the engine. M1.10 and M1.12 bind their table, relay
// and writer to `OutboxUnderTest` by playing each schedule on a made-up campaign (F1: Lienhart at Kirchner's
// shop) and reporting one chronological trace (request-trace.ts); outbox.test.ts runs a reference and broken
// traces.
//
// The expectations are relations over the trace, not a fixed trace: a fault may cost a status question or a
// resend, and any lawful recovery passes.
import { auditOutbox, auditRequests, type Answer, type DeviceItem, type Event, type Expected } from './request-trace.ts';

/** One item Lienhart submits; every item is submitted, durably, before any is sent (he submits *I leave the shop*
 * while *I pay Kirchner* is in flight). */
export interface Item {
  readonly token: string;
  /** What he chose when he submitted it (ruling #26). */
  readonly operation: 'message' | 'aside';
  readonly words: string;
  /** A tap alone at Lienhart's pending stop 7; its schema is valid but the
   * fixture's permitted answers exclude Strike. */
  readonly declares?: { readonly do: 'Strike'; readonly stop: number; readonly target: string };
  /** `malformed`: a quotation never closed (ruling #29). `bad-tap`: a tapped act not among his stop's answers
   * (Part 3, section 4.2). Either is refused, with no batch. */
  readonly form?: 'ok' | 'malformed' | 'bad-tap';
}

/** Where one item's first attempt is cut (P8-L3's points), each at most once. */
export type Fault =
  | 'table-after-durable' | 'table-after-send' | 'relay-holding' | 'engine-before-durable'
  | 'engine-before-reply' | 'reply-lost' | 'table-before-final' | 'racing-resends';

export const POINTS: readonly Fault[] = [
  'table-after-durable', 'table-after-send', 'relay-holding', 'engine-before-durable', 'engine-before-reply',
  'reply-lost', 'table-before-final', 'racing-resends',
];

export interface Schedule {
  readonly name: string;
  readonly rule: string;
  readonly items: readonly Item[];
  readonly faults: readonly { readonly item: number; readonly fault: Fault }[];
}

export interface Outcome {
  /** Every durable commit and every client event, in the order they happened (request-trace.ts). */
  readonly trace: readonly Event[];
  readonly outbox: readonly DeviceItem[];
}

export type OutboxUnderTest = (schedule: Schedule) => Promise<Outcome>;

/** The payload as composed: his words and the operation's own fields, canonical. */
// Section 36: F1 registers Hans to Lienhart. The payload names his character,
// never his authenticated player. Property order below is canonical.
export const payloadOf = (item: Item): string => item.operation === 'aside'
  ? JSON.stringify({ text: item.words })
  : JSON.stringify({ character: 'hans', ...(item.declares ? { declares: item.declares } : {}), text: item.words });

/** The receipt an item must get. A malformed message's refusal names the mark at fault (Part 1, section 5). */
export function answerOf(item: Item): Answer {
  if (item.form === 'malformed') {
    return { answer: 'refused', refusals: [{ code: 'quotation-malformed', path: `/text/${item.words.indexOf('"')}`, fix: 'close the quotation opened here' }] };
  }
  if (item.form === 'bad-tap') return { answer: 'refused', refusals: [{ code: 'not-an-answer', path: '/declares/do', fix: 'choose among his stop\'s answers' }] };
  return { answer: 'wrote', body: item.operation === 'aside' ? 'aside' : 'said' };
}

export function expectedOf(item: Item): Expected {
  const refused = item.form === 'malformed' || item.form === 'bad-tap';
  return {
    token: item.token, sender: 'lienhart', operation: item.operation, payload: payloadOf(item), reply: answerOf(item),
    owned: refused ? [] : [item.operation === 'aside' ? 'aside' : 'said'], atomic: true, deliverable: !refused,
  };
}

const PAY: Item = { token: 'tok-pay-kirchner-0001', operation: 'message', words: 'I pay Kirchner.' };
const LEAVE: Item = { token: 'tok-leave-shop-00002', operation: 'message', words: 'I leave the shop.' };
const AGAIN: Item = { token: 'tok-pay-again-000003', operation: 'message', words: 'I pay Kirchner.' };
const OPEN: Item = { token: 'tok-unclosed-quote04', operation: 'message', words: 'I say "Good day', form: 'malformed' };
const FIXED: Item = { token: 'tok-closed-quote0005', operation: 'message', words: 'I say "Good day."' };
const TAP: Item = { token: 'tok-stray-tap-000006', operation: 'message', words: '', declares: { do: 'Strike', stop: 7, target: 'clerk' }, form: 'bad-tap' };
const ASIDE: Item = { token: 'tok-pay-aside-000007', operation: 'aside', words: 'I pay Kirchner.' };

export const schedules: readonly Schedule[] = [
  { name: 'two messages, no fault', rule: 'P8-L3; section 6, one item at a time in his order', items: [PAY, LEAVE], faults: [] },
  ...POINTS.flatMap((fault) => [0, 1].map((item): Schedule => ({
    name: `two messages, ${item === 0 ? 'the first' : 'the second'} cut at ${fault}`,
    rule: 'P8-L3; section 6, reconcile by token, resend exactly as composed; section 5, one worker per claim',
    items: [PAY, LEAVE],
    faults: [{ item, fault }],
  }))),
  { name: 'the same words submitted again as a new item: a second message', rule: 'P8-L3; section 6, never matched by words', items: [PAY, AGAIN], faults: [{ item: 0, fault: 'reply-lost' }] },
  {
    name: 'identical words as a message and as an aside: each keeps the operation he chose',
    rule: 'Ruling #26; section 6, the operation saved in the same write, never worked out from his words',
    items: [PAY, ASIDE], faults: [{ item: 1, fault: 'table-before-final' }],
  },
  {
    name: 'a tapped act not among his answers, its reply lost: the resend gets the same refusal',
    rule: 'P8-L3; section 5, *refused*, the receipt holds its whole refusal, never judged again',
    items: [TAP, LEAVE], faults: [{ item: 0, fault: 'reply-lost' }],
  },
  ...POINTS.map((fault): Schedule => ({
    name: `an unclosed quotation with a message behind it, cut at ${fault}, then corrected`,
    rule: 'P8-L3; rulings #23 and #29: refused in the ledger alone, the next sent once the refusal is final, the corrected one new',
    items: [OPEN, LEAVE, FIXED], faults: [{ item: 0, fault }],
  })),
];

/** Every way an outcome breaks the relations; empty when it meets them. */
export function audit(schedule: Schedule, outcome: Outcome): string[] {
  const expected = schedule.items.map(expectedOf);
  return [...auditRequests(outcome.trace, expected), ...auditOutbox(outcome.trace, expected, outcome.outbox)];
}

export function check(schedule: Schedule, outcome: Outcome): void {
  const bad = audit(schedule, outcome);
  if (bad.length > 0) throw new Error(`${schedule.name}:\n  ${bad.join('\n  ')}`);
}
