// What the steward's outbox and the writer must come to: Part 8, section 6 (*The steward's client does the
// same*), section 7 (*The steward's release*), section 9 (*The steward's notices*, as the designer ruled in #22),
// and case P8-L4 (section 16), with ruling #26's mixed-operation queues. Written from the specification, without
// the engine; the companion of outbox-vectors.ts, whose cuts (`Fault`) it reuses at every item. M1.10, M1.12 and
// M1.16 bind their client and writer to `StewardOutboxUnderTest`; steward-outbox.test.ts runs a reference and
// broken copies.
import type { Fault } from './outbox-vectors.ts';

export type Operation = 'correction' | 'session' | 'release' | 'acknowledgement';

/** One item the steward submits, queued in his order before any is sent, and what its receipt must say. */
export interface Item {
  readonly token: string;
  readonly operation: Operation;
  /** The payload as composed, canonical: two items may carry the same one and are still two requests. */
  readonly payload: string;
  readonly want: {
    readonly receipt: 'wrote' | 'operational' | 'refused';
    /** For *operational* and *refused*, the reply the receipt holds. */
    readonly reply?: 'granted' | 'acknowledged' | 'release-pending';
    /** The book's entries and ledger records its own commit writes, by kind. */
    readonly records: readonly string[];
  };
}

export interface Schedule {
  readonly name: string;
  readonly rule: string;
  readonly items: readonly Item[];
  readonly faults: readonly { readonly item: number; readonly fault: Fault }[];
  /** The engine killed after the release's grant is durable and before any run uses it (X16). */
  readonly killAfterGrant?: boolean;
}

export type Event =
  | { readonly e: 'send'; readonly token: string; readonly operation: string; readonly payload: string }
  | { readonly e: 'reply'; readonly token: string; readonly answer: 'wrote' | 'operational' | 'refused'; readonly reply?: string }
  | { readonly e: 'final'; readonly token: string; readonly state: 'taken' | 'refused' }
  /** The commit admitting this token reported durable. */
  | { readonly e: 'durable'; readonly token: string }
  /** The outstanding *preparer-exhausted* notice sent to the steward's client. */
  | { readonly e: 'notice' };

/** A durable commit: a request's (with its token and receipt) or the engine's own (no token). */
export interface Commit {
  readonly token?: string;
  readonly operation?: string;
  readonly payload?: string;
  readonly records: readonly string[];
  readonly receipt?: 'wrote' | 'operational' | 'refused';
  readonly reply?: string;
}

export interface Outcome {
  readonly events: readonly Event[];
  readonly commits: readonly Commit[];
  readonly outbox: readonly { readonly seq: number; readonly token: string; readonly operation: string; readonly payload: string; readonly state: string }[];
}

/** Plays a schedule to quiescence: the client sends its queue, the occasion's next run then starts, and the
 * client keeps reconnecting until nothing is pending. */
export type StewardOutboxUnderTest = (schedule: Schedule) => Promise<Outcome>;

const CORRECTION: Item = {
  token: 'stw-correction-bond01', operation: 'correction', payload: '{"enters":"gerbott-bond"}',
  want: { receipt: 'wrote', records: ['correction', 'bond'] },
};
const SESSION: Item = { token: 'stw-session-open-0001', operation: 'session', payload: '{}', want: { receipt: 'wrote', records: ['session'] } };
const RELEASE: Item = {
  token: 'stw-release-search-01', operation: 'release', payload: '{"key":"search-cellar"}',
  want: { receipt: 'operational', reply: 'granted', records: ['release-granted'] },
};
const RELEASE_AGAIN: Item = {
  token: 'stw-release-search-02', operation: 'release', payload: '{"key":"search-cellar"}',
  want: { receipt: 'refused', reply: 'release-pending', records: [] },
};
const ACK: Item = {
  token: 'stw-acknowledge-ntc01', operation: 'acknowledgement', payload: '{"notice":"exhausted-cellar"}',
  want: { receipt: 'operational', reply: 'acknowledged', records: ['notice-acknowledged'] },
};
const SESSION_FRESH: Item = { token: 'stw-session-open-0002', operation: 'session', payload: '{}', want: { receipt: 'wrote', records: ['session'] } };

const QUEUE: readonly Item[] = [CORRECTION, SESSION, RELEASE, RELEASE_AGAIN, ACK, SESSION_FRESH];
const POINTS: readonly Fault[] = [
  'table-after-durable', 'table-after-send', 'relay-holding', 'engine-before-durable', 'engine-before-reply',
  'reply-lost', 'table-before-final', 'racing-resends',
];

export const schedules: readonly Schedule[] = [
  { name: 'the steward\'s mixed queue, no fault', rule: 'P8-L4; ruling #26, a mixed-operation queue', items: QUEUE, faults: [] },
  {
    name: 'the engine killed after the release is granted, before a run uses it',
    rule: 'P8-L4; section 7, the release survives and one run uses it; X16',
    items: QUEUE, faults: [], killAfterGrant: true,
  },
  ...POINTS.flatMap((fault) => QUEUE.map((item, i): Schedule => ({
    name: `the steward's queue, his ${item.operation} (${item.token}) cut at ${fault}`,
    rule: 'P8-L4, at each of P8-L3\'s points; section 6, reconcile by token and resend exactly as composed',
    items: QUEUE,
    faults: [{ item: i, fault }],
    killAfterGrant: fault === 'engine-before-reply' && item === RELEASE,
  }))),
];

const count = (commits: readonly Commit[], kind: string) => commits.reduce((n, c) => n + c.records.filter((r) => r === kind).length, 0);

export function audit(schedule: Schedule, outcome: Outcome): string[] {
  const bad: string[] = [];
  const { items } = schedule;
  const byToken = new Map(items.map((item, i) => [item.token, { item, i }]));

  // The client: every item kept in his order as composed, final as its receipt says.
  if (outcome.outbox.length !== items.length) bad.push(`outbox holds ${outcome.outbox.length} items, not ${items.length}`);
  items.forEach((item, i) => {
    const held = outcome.outbox[i];
    if (!held) return;
    if (held.seq !== i + 1 || held.token !== item.token || held.operation !== item.operation || held.payload !== item.payload) {
      bad.push(`outbox item ${i + 1} is not ${item.token} as composed`);
    }
    const want = item.want.receipt === 'refused' ? 'refused' : 'taken';
    if (held.state !== want) bad.push(`${item.token} ends ${held.state}, not ${want}`);
  });

  const finalAt = new Map<string, number>();
  const firstSendAt = new Map<string, number>();
  const durableAt = new Map<string, number>();
  outcome.events.forEach((ev, at) => {
    if (ev.e === 'send') {
      const known = byToken.get(ev.token);
      if (!known || known.item.operation !== ev.operation || known.item.payload !== ev.payload) bad.push(`sent ${ev.token} is not an item as composed`);
      if (!firstSendAt.has(ev.token)) firstSendAt.set(ev.token, at);
    } else if (ev.e === 'final') {
      if (finalAt.has(ev.token)) bad.push(`${ev.token} made final twice`);
      finalAt.set(ev.token, at);
    } else if (ev.e === 'durable' && !durableAt.has(ev.token)) {
      durableAt.set(ev.token, at);
    }
  });
  for (let i = 1; i < items.length; i++) {
    const prior = finalAt.get(items[i - 1]!.token);
    const sent = firstSendAt.get(items[i]!.token);
    if (sent !== undefined && (prior === undefined || sent < prior)) bad.push(`${items[i]!.token} sent before ${items[i - 1]!.token} was final`);
  }

  // The store: each request written once, in his order, its records and receipt as the rules give.
  const seen = new Map<string, Commit>();
  let last = -1;
  for (const commit of outcome.commits) {
    if (commit.token === undefined) continue;
    const known = byToken.get(commit.token);
    if (!known) { bad.push(`commit for unknown token ${commit.token}`); continue; }
    if (seen.has(commit.token)) bad.push(`${commit.token} written twice`);
    seen.set(commit.token, commit);
    if (known.i < last) bad.push(`${commit.token} written out of his order`);
    last = Math.max(last, known.i);
    const { want } = known.item;
    if (commit.operation !== known.item.operation || commit.payload !== known.item.payload) bad.push(`${commit.token} admitted not as composed`);
    if (commit.receipt !== want.receipt || commit.reply !== want.reply) {
      bad.push(`${commit.token}'s receipt is ${commit.receipt}/${commit.reply}, not ${want.receipt}/${want.reply}`);
    }
    if (JSON.stringify(commit.records) !== JSON.stringify(want.records)) bad.push(`${commit.token} wrote [${commit.records}], not [${want.records}]`);
  }
  for (const item of items) if (!seen.has(item.token)) bad.push(`${item.token} never written`);

  // One checked copy per session, after it; the release used by exactly one run, after its grant.
  const sessions = items.filter((i) => i.operation === 'session').length;
  if (count(outcome.commits, 'session') !== sessions) bad.push(`${count(outcome.commits, 'session')} sessions, not ${sessions}`);
  if (count(outcome.commits, 'copy') !== sessions) bad.push(`${count(outcome.commits, 'copy')} checked copies, not ${sessions}`);
  outcome.commits.forEach((c, at) => {
    if (c.records.includes('session') && !outcome.commits.slice(at + 1).some((d) => d.token === undefined && d.records.includes('copy'))) {
      bad.push(`${c.token}'s session has no checked copy after it`);
    }
  });
  const grants = count(outcome.commits, 'release-granted');
  if (count(outcome.commits, 'release-used') !== grants) bad.push(`${count(outcome.commits, 'release-used')} runs used a release, not ${grants}`);
  const grantAt = outcome.commits.findIndex((c) => c.records.includes('release-granted'));
  const usedAt = outcome.commits.findIndex((c) => c.records.includes('release-used'));
  if (usedAt >= 0 && (grantAt < 0 || usedAt < grantAt)) bad.push('a run used a release before any was granted');

  // Every reply is its receipt's; the notice is sent, and never once its acknowledgement is durable.
  for (const ev of outcome.events) {
    if (ev.e === 'reply') {
      const c = seen.get(ev.token);
      if (!c || c.receipt !== ev.answer || c.reply !== ev.reply) bad.push(`a reply to ${ev.token} is not its receipt's`);
    } else if (ev.e === 'final') {
      const c = seen.get(ev.token);
      if (!c || ev.state !== (c.receipt === 'refused' ? 'refused' : 'taken')) bad.push(`${ev.token} made final ${ev.state} without its receipt`);
    }
  }
  const ack = items.find((i) => i.operation === 'acknowledgement');
  if (ack) {
    const at = durableAt.get(ack.token);
    const notices = outcome.events.map((ev, i) => (ev.e === 'notice' ? i : -1)).filter((i) => i >= 0);
    if (notices.length === 0) bad.push('the notice was never sent');
    if (at === undefined) bad.push(`${ack.token}'s commit never reported durable`);
    else if (notices.some((i) => i > at)) bad.push('the notice was sent again after its acknowledgement was durable');
  }
  return bad;
}

export function check(schedule: Schedule, outcome: Outcome): void {
  const bad = audit(schedule, outcome);
  if (bad.length > 0) throw new Error(`${schedule.name}:\n  ${bad.join('\n  ')}`);
}
