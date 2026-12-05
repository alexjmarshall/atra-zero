// What a player's outbox and the writer must come to, whatever is killed and whatever reply is lost: Part 8,
// section 5 (*Claim, admission, receipt*; *Resends*; *A malformed message is refused in the ledger alone*) and
// section 6 (*Outboxes*), case P8-L3 (section 16), with the designer's rulings #23 and #29 (a malformed message
// refused in the ledger alone, its words kept, the message behind it sent once the refusal is final, the
// corrected one a new request) and #26 (the operation is what he chose when he submitted it, never worked out
// from his words). Written from the specification, without the engine. M1.10 and M1.12 bind their table, relay
// and writer to `OutboxUnderTest` by playing each schedule on a made-up campaign (F1: Lienhart at Kirchner's
// shop) and reporting what happened; outbox.test.ts runs a small reference and broken copies of it.
//
// The expectations are relations over what is reported, not a fixed trace: a fault may cost a status question or
// a resend, and any lawful recovery passes.

/** One item Lienhart submits; every item is submitted, durably, before any is sent (he submits *I leave the shop*
 * while *I pay Kirchner* is in flight). */
export interface Item {
  readonly token: string;
  /** What he chose when he submitted it (ruling #26). */
  readonly operation: 'message' | 'aside';
  readonly words: string;
  /** `malformed`: a quotation never closed (ruling #29). `bad-tap`: a tapped act not among his stop's answers
   * (Part 3, section 4.2). Either is refused, with no batch. */
  readonly form?: 'ok' | 'malformed' | 'bad-tap';
}

/** Where one item's first attempt is cut (P8-L3's points), each at most once. */
export type Fault =
  /** The table killed after the item is durable on the device, before it is sent. */
  | 'table-after-durable'
  /** The table killed after it is sent, before any reply. */
  | 'table-after-send'
  /** The relay killed holding it: the engine never has it. */
  | 'relay-holding'
  /** The engine killed before the item's commit is durable: the commit is absent whole. */
  | 'engine-before-durable'
  /** The engine killed after the commit is durable, before its reply. */
  | 'engine-before-reply'
  /** The reply lost on its way to the table. */
  | 'reply-lost'
  /** The reply reaches the table, which is killed before the item's final state is durable. */
  | 'table-before-final'
  /** Two resends of the item race to the engine. */
  | 'racing-resends';

export interface Schedule {
  readonly name: string;
  /** Where P8-L3 or section 5 or 6 asks for it. */
  readonly rule: string;
  readonly items: readonly Item[];
  readonly faults: readonly { readonly item: number; readonly fault: Fault }[];
}

/** One thing the table or relay did, in the order it happened. */
export type Event =
  /** An item (or its resend) handed to the transport toward the writer, exactly as sent. */
  | { readonly e: 'send'; readonly token: string; readonly operation: string; readonly words: string }
  /** A reply the table received, by token, or a status question's *answered* that carried it. */
  | { readonly e: 'reply'; readonly token: string; readonly answer: 'wrote' | 'refused'; readonly code?: string }
  /** The item's final state written durably on the device, with its receipt. */
  | { readonly e: 'final'; readonly token: string; readonly state: 'taken' | 'refused' }
  /** Anything of the request sent to someone other than its sender (another table, a model). */
  | { readonly e: 'deliver'; readonly token: string; readonly to: string };

/** One durable commit of the writer that admits a request (in M1, its admission with its receipt: B1, B20). */
export interface Commit {
  readonly token: string;
  readonly operation: string;
  readonly words: string;
  /** The batch it wrote: a said entry for a message, an aside's entry for an aside, or none. */
  readonly batch: 'said' | 'aside' | 'none';
  readonly receipt: 'wrote' | 'refused';
  /** A refusal's code, as the receipt holds it. */
  readonly code?: string;
  /** Whether time passed or any declaration or act was written with it. */
  readonly effects: boolean;
}

/** One item as the device holds it at the end. */
export interface DeviceItem {
  readonly seq: number;
  readonly token: string;
  readonly operation: string;
  readonly words: string;
  readonly state: 'queued' | 'pending' | 'taken' | 'refused' | 'returned';
}

export interface Outcome {
  readonly events: readonly Event[];
  /** Every commit durable in the store at the end, in order. */
  readonly commits: readonly Commit[];
  readonly outbox: readonly DeviceItem[];
}

/** Plays a schedule on a fresh campaign, to quiescence, and reports what happened. */
export type OutboxUnderTest = (schedule: Schedule) => Promise<Outcome>;

const PAY: Item = { token: 'tok-pay-kirchner-0001', operation: 'message', words: 'I pay Kirchner.' };
const LEAVE: Item = { token: 'tok-leave-shop-00002', operation: 'message', words: 'I leave the shop.' };
const AGAIN: Item = { token: 'tok-pay-again-000003', operation: 'message', words: 'I pay Kirchner.' };
const OPEN: Item = { token: 'tok-unclosed-quote04', operation: 'message', words: 'I say "Good day', form: 'malformed' };
const FIXED: Item = { token: 'tok-closed-quote0005', operation: 'message', words: 'I say "Good day."' };
const TAP: Item = { token: 'tok-stray-tap-000006', operation: 'message', words: 'I strike the clerk.', form: 'bad-tap' };
const ASIDE: Item = { token: 'tok-pay-aside-000007', operation: 'aside', words: 'I pay Kirchner.' };

const POINTS: readonly Fault[] = [
  'table-after-durable', 'table-after-send', 'relay-holding', 'engine-before-durable', 'engine-before-reply',
  'reply-lost', 'table-before-final', 'racing-resends',
];

export const schedules: readonly Schedule[] = [
  { name: 'two messages, no fault', rule: 'P8-L3; section 6, one item at a time in his order', items: [PAY, LEAVE], faults: [] },
  ...POINTS.flatMap((fault) => [0, 1].map((item): Schedule => ({
    name: `two messages, ${item === 0 ? 'the first' : 'the second'} cut at ${fault}`,
    rule: 'P8-L3; section 6, reconcile by token, resend exactly as composed; section 5, one worker per claim',
    items: [PAY, LEAVE],
    faults: [{ item, fault }],
  }))),
  {
    name: 'the same words submitted again as a new item: a second message',
    rule: 'P8-L3; section 6, never matched by words',
    items: [PAY, AGAIN],
    faults: [{ item: 0, fault: 'reply-lost' }],
  },
  {
    name: 'identical words as a message and as an aside: each keeps the operation he chose',
    rule: 'Ruling #26; section 6, the operation saved in the same write, never worked out from his words',
    items: [PAY, ASIDE],
    faults: [{ item: 1, fault: 'table-before-final' }],
  },
  {
    name: 'a tapped act not among his answers, its reply lost: the resend gets the same refusal',
    rule: 'P8-L3; section 5, *refused*, the receipt holds its whole refusal, never judged again',
    items: [TAP, LEAVE],
    faults: [{ item: 0, fault: 'reply-lost' }],
  },
  ...(['engine-before-durable', 'engine-before-reply', 'reply-lost', 'racing-resends'] as const).map((fault): Schedule => ({
    name: `an unclosed quotation with a message behind it, cut at ${fault}, then corrected`,
    rule: 'P8-L3; rulings #23 and #29: refused in the ledger alone, the next sent once the refusal is final, the corrected one new',
    items: [OPEN, LEAVE, FIXED],
    faults: [{ item: 0, fault }],
  })),
];

/** Every way an outcome breaks the relations; empty when it meets them. */
export function audit(schedule: Schedule, outcome: Outcome): string[] {
  const bad: string[] = [];
  const { items } = schedule;
  const byToken = new Map(items.map((item, i) => [item.token, { item, i }]));
  const refusedForm = (item: Item): boolean => item.form === 'malformed' || item.form === 'bad-tap';

  // The device: every item kept, in his order, as composed, final.
  if (outcome.outbox.length !== items.length) bad.push(`outbox holds ${outcome.outbox.length} items, not ${items.length}`);
  items.forEach((item, i) => {
    const held = outcome.outbox[i];
    if (!held) return;
    if (held.seq !== i + 1 || held.token !== item.token || held.operation !== item.operation || held.words !== item.words) {
      bad.push(`outbox item ${i + 1} is not ${item.token} as composed`);
    }
    const want = refusedForm(item) ? 'refused' : 'taken';
    if (held.state !== want) bad.push(`${item.token} ends ${held.state}, not ${want}`);
  });

  // Every send is an item exactly as composed: never a fresh token, never matched by words.
  const finalAt = new Map<string, number>();
  const firstSendAt = new Map<string, number>();
  outcome.events.forEach((ev, at) => {
    if (ev.e === 'send') {
      const known = byToken.get(ev.token);
      if (!known || known.item.operation !== ev.operation || known.item.words !== ev.words) {
        bad.push(`sent ${ev.token} (${ev.operation}) is not an item as composed`);
      }
      if (!firstSendAt.has(ev.token)) firstSendAt.set(ev.token, at);
    } else if (ev.e === 'final') {
      if (finalAt.has(ev.token)) bad.push(`${ev.token} made final twice`);
      finalAt.set(ev.token, at);
    }
  });
  // The next item only once the one before it is final.
  for (let i = 1; i < items.length; i++) {
    const prior = finalAt.get(items[i - 1]!.token);
    const sent = firstSendAt.get(items[i]!.token);
    if (sent !== undefined && (prior === undefined || sent < prior)) {
      bad.push(`${items[i]!.token} sent before ${items[i - 1]!.token} was final`);
    }
  }

  // The store: each item admitted once, in his order, with the operation he chose.
  const seen = new Set<string>();
  let last = -1;
  for (const commit of outcome.commits) {
    const known = byToken.get(commit.token);
    if (!known) { bad.push(`commit for unknown token ${commit.token}`); continue; }
    if (seen.has(commit.token)) bad.push(`${commit.token} written twice`);
    seen.add(commit.token);
    if (known.i < last) bad.push(`${commit.token} written out of his order`);
    last = Math.max(last, known.i);
    const { item } = known;
    if (commit.operation !== item.operation || commit.words !== item.words) bad.push(`${commit.token} admitted not as composed`);
    if (refusedForm(item)) {
      if (commit.batch !== 'none' || commit.receipt !== 'refused' || commit.effects) {
        bad.push(`${commit.token} must be refused in the ledger alone, with no batch and no effect`);
      }
      if (item.form === 'malformed' && commit.code !== 'quotation-malformed') bad.push(`${commit.token} refused ${commit.code}, not quotation-malformed`);
    } else {
      const batch = item.operation === 'aside' ? 'aside' : 'said';
      if (commit.batch !== batch || commit.receipt !== 'wrote') bad.push(`${commit.token} wrote ${commit.batch}/${commit.receipt}, not ${batch}/wrote`);
    }
  }
  for (const item of items) if (!seen.has(item.token)) bad.push(`${item.token} never written`);

  // Every reply is its receipt's; nothing of a refused message goes to anyone else.
  const commitOf = new Map(outcome.commits.map((c) => [c.token, c]));
  for (const ev of outcome.events) {
    if (ev.e === 'reply') {
      const c = commitOf.get(ev.token);
      if (!c || c.receipt !== ev.answer || c.code !== ev.code) bad.push(`a reply to ${ev.token} is not its receipt's`);
    } else if (ev.e === 'deliver') {
      const known = byToken.get(ev.token);
      if (known && refusedForm(known.item)) bad.push(`refused ${ev.token} sent to ${ev.to}`);
    } else if (ev.e === 'final') {
      const c = commitOf.get(ev.token);
      const want = c?.receipt === 'refused' ? 'refused' : 'taken';
      if (!c || ev.state !== want) bad.push(`${ev.token} made final ${ev.state} without its receipt`);
    }
  }
  return bad;
}

/** Throws, naming every broken relation, unless the outcome meets them. */
export function check(schedule: Schedule, outcome: Outcome): void {
  const bad = audit(schedule, outcome);
  if (bad.length > 0) throw new Error(`${schedule.name}:\n  ${bad.join('\n  ')}`);
}
