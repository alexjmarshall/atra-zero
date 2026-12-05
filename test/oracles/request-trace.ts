// One chronological trace of what a store made durable and what clients sent, received and wrote on their
// devices, and the relations Part 8, section 5 (*Claim, admission, receipt*; *Resends*; *A status question*) and
// section 6 (*Outboxes*) set between them. Shared by outbox-vectors.ts, steward-outbox-vectors.ts and
// requests-vectors.ts. Written from the specification, without the engine.
//
// The binding reports every durable commit at the point in the trace where the store reported it durable (or,
// for a commit durable but unreported at a kill, where the next opening found it), and every client event where
// it happened, lost replies included: so "after its receipt was durable" is "later in the trace".
import { isDeepStrictEqual } from 'node:util';

export type Sender = 'lienhart' | 'barbara' | 'steward' | 'preparer';

/** One refusal, in the shape of Part 6's refusals list: its code, the path at fault, what would let it stand. */
export interface Refusal { readonly code: string; readonly path: string; readonly fix: string }

/** A request's answer as its receipt holds it, and as every reply rendered from it carries it. */
export type Answer =
  | { readonly answer: 'wrote' | 'operational' | 'replayed' | 'found' | 'waiting'; readonly body: string }
  | { readonly answer: 'refused'; readonly refusals: readonly Refusal[] };

/** One record of a durable commit. */
export type Rec =
  | { readonly r: 'admission'; readonly token: string; readonly sender: Sender; readonly operation: string; readonly payload: string }
  | { readonly r: 'receipt'; readonly id: string; readonly token: string; readonly reply: Answer; readonly names: readonly string[] }
  /** A book entry, or a ledger record, by its identity; `token` when the request owns it (section 5, *A request owns
   * its batches by its token*); `refs` for the identities it names (a copy's session receipt, a run's grant). */
  | { readonly r: 'entry' | 'ledger'; readonly id: string; readonly kind: string; readonly token?: string; readonly refs?: Readonly<Record<string, string>> };

export type Status = 'token-foreign' | 'token-mismatch' | 'engine-fault';

export type Event =
  | { readonly e: 'commit'; readonly records: readonly Rec[] }
  /** A request handed toward the writer by its sender (a first send or a resend). */
  | { readonly e: 'send'; readonly from: Sender; readonly token: string; readonly operation: string; readonly payload: string }
  /** A reply the engine sent toward a sender, `lost` if it never arrived. */
  | { readonly e: 'reply'; readonly to: Sender; readonly token: string; readonly reply: Answer; readonly lost?: boolean }
  /** A transport status the engine sent: never an answer, naming nothing. */
  | { readonly e: 'status'; readonly to: Sender; readonly token: string; readonly status: Status; readonly body: string; readonly lost?: boolean }
  /** A status question and the answer it got (section 5): *answered* carries the receipt's reply. */
  | { readonly e: 'question'; readonly from: Sender; readonly token: string; readonly answer: 'answered' | 'open' | 'unknown'; readonly reply?: Answer }
  /** An outbox item's final state written durably on the device, with the receipt that settled it, in one write. */
  | { readonly e: 'final'; readonly token: string; readonly state: 'taken' | 'refused'; readonly receipt: Answer }
  /** Anything of a request sent to someone other than its sender: another table, a model, the preparer. */
  | { readonly e: 'deliver'; readonly token: string; readonly to: string }
  /** The steward's outstanding notice sent to his client. */
  | { readonly e: 'notice' };

/** What one request must come to, by its token. */
export interface Expected {
  readonly token: string;
  readonly sender: Sender;
  readonly operation: string;
  readonly payload: string;
  readonly reply: Answer;
  /** The kinds of every entry and ledger record the request owns (carrying its token), as a multiset. */
  readonly owned: readonly string[];
  /** Its admission and receipt in one commit (B1 without a step, B20's refusals and operational answers). */
  readonly atomic?: boolean;
  /** An owned kind that must be in its receipt's commit (a glance's settlement, a `next`'s end). */
  readonly receiptWith?: string;
  /** Who may be sent anything of it besides its sender: none for a refusal. */
  readonly deliverable: boolean;
}

export interface Indexed { readonly at: number; readonly rec: Rec }

/** Every record of every commit, with the trace position of its commit. */
export function records(trace: readonly Event[]): Indexed[] {
  const out: Indexed[] = [];
  trace.forEach((ev, at) => { if (ev.e === 'commit') for (const rec of ev.records) out.push({ at, rec }); });
  return out;
}

const same = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);

/** The relations between durable requests and what their senders got, for an exact set of expected requests. */
export function auditRequests(trace: readonly Event[], expected: readonly Expected[]): string[] {
  const bad: string[] = [];
  const recs = records(trace);
  const want = new Map(expected.map((x) => [x.token, x]));
  const admissionAt = new Map<string, number>();
  const receiptAt = new Map<string, { at: number; reply: Answer; names: readonly string[]; id: string }>();
  const ids = new Map<string, number>();

  for (const { at, rec } of recs) {
    if (rec.r === 'admission') {
      const x = want.get(rec.token);
      if (!x) { bad.push(`admission of unexpected token ${rec.token}`); continue; }
      if (admissionAt.has(rec.token)) bad.push(`${rec.token} admitted twice`);
      admissionAt.set(rec.token, at);
      if (rec.sender !== x.sender || rec.operation !== x.operation || rec.payload !== x.payload) {
        bad.push(`${rec.token} admitted for ${rec.sender} ${rec.operation} ${rec.payload}, not its sender's request as sent`);
      }
    } else if (rec.r === 'receipt') {
      ids.set(rec.id, at);
      const x = want.get(rec.token);
      if (!x) { bad.push(`receipt for unexpected token ${rec.token}`); continue; }
      if (receiptAt.has(rec.token)) bad.push(`${rec.token} has two receipts`);
      receiptAt.set(rec.token, { at, reply: rec.reply, names: rec.names, id: rec.id });
      if (!same(rec.reply, x.reply)) bad.push(`${rec.token}'s receipt holds ${JSON.stringify(rec.reply)}, not ${JSON.stringify(x.reply)}`);
    } else {
      if (ids.has(rec.id)) bad.push(`${rec.id} written twice`);
      ids.set(rec.id, at);
    }
  }

  for (const x of expected) {
    const ad = admissionAt.get(x.token);
    const rc = receiptAt.get(x.token);
    if (ad === undefined) bad.push(`${x.token} never admitted`);
    if (!rc) { bad.push(`${x.token} has no receipt`); continue; }
    if (ad !== undefined && ad > rc.at) bad.push(`${x.token}'s receipt is durable before its admission`);
    if (x.atomic && ad !== rc.at) bad.push(`${x.token}'s admission and receipt are not one commit`);
    const owned = recs.filter((i) => i.rec.r !== 'admission' && i.rec.r !== 'receipt' && i.rec.token === x.token);
    const kinds = owned.map((i) => (i.rec as { kind: string }).kind).sort();
    if (!same(kinds, [...x.owned].sort())) bad.push(`${x.token} owns [${kinds}], not [${[...x.owned].sort()}]`);
    if (owned.some((i) => ad === undefined || i.at < ad)) bad.push(`${x.token} owns a record durable before its admission`);
    if (x.receiptWith && !owned.some((i) => i.at === rc.at && (i.rec as { kind: string }).kind === x.receiptWith)) {
      bad.push(`${x.token}'s receipt is not in the commit of its ${x.receiptWith}`);
    }
    // It names exactly its own records' first entries and everything it names is durable by then.
    for (const name of rc.names) {
      const at = ids.get(name);
      if (at === undefined || at > rc.at) bad.push(`${x.token}'s receipt names ${name}, not durable by then`);
    }
    for (const i of owned) if (i.rec.r === 'entry' && !rc.names.includes(i.rec.id)) bad.push(`${x.token}'s receipt omits its entry ${i.rec.id}`);
  }

  // Every reply, status answer and final state: its own receipt, already durable when it was sent or written.
  trace.forEach((ev, at) => {
    if (ev.e === 'reply' || (ev.e === 'question' && ev.answer === 'answered') || ev.e === 'final') {
      const rc = receiptAt.get(ev.token);
      const got = ev.e === 'final' ? ev.receipt : ev.reply;
      if (!rc || rc.at > at) bad.push(`${ev.e} for ${ev.token} at ${at} before its receipt was durable`);
      else if (!same(got, rc.reply)) bad.push(`${ev.e} for ${ev.token} at ${at} is not its receipt's reply`);
      if (ev.e === 'final' && rc && ev.state !== (rc.reply.answer === 'refused' ? 'refused' : 'taken')) bad.push(`${ev.token} final ${ev.state} against its receipt`);
    } else if (ev.e === 'question') {
      const ad = admissionAt.get(ev.token);
      const rc = receiptAt.get(ev.token);
      const truth = rc && rc.at < at ? 'answered' : ad !== undefined && ad < at ? 'open' : 'unknown';
      if (ev.answer !== truth) bad.push(`status question for ${ev.token} at ${at} answered ${ev.answer}, the store says ${truth}`);
    } else if (ev.e === 'status') {
      if (ev.body !== '') bad.push(`${ev.status} to ${ev.to} names ${ev.body}`);
    } else if (ev.e === 'deliver') {
      const x = want.get(ev.token);
      const ad = admissionAt.get(ev.token);
      if (!x || !x.deliverable) bad.push(`${ev.token} sent to ${ev.to}, which only its sender may have`);
      else if (ad === undefined || ad > at) bad.push(`${ev.token} sent to ${ev.to} before it was durable`);
    }
  });
  return bad;
}

/** One outbox item as the device holds it at the end. */
export interface DeviceItem {
  readonly seq: number;
  readonly token: string;
  readonly operation: string;
  readonly payload: string;
  readonly state: 'queued' | 'pending' | 'taken' | 'refused' | 'returned';
  readonly receipt?: Answer;
}

/** Section 6's relations for one sender's outbox: its items in order, sent exactly as composed, one at a time,
 * each made final on the device with its own durable receipt before the next is sent. */
export function auditOutbox(trace: readonly Event[], expected: readonly Expected[], outbox: readonly DeviceItem[]): string[] {
  const bad: string[] = [];
  if (outbox.length !== expected.length) bad.push(`outbox holds ${outbox.length} items, not ${expected.length}`);
  expected.forEach((x, i) => {
    const held = outbox[i];
    if (!held) return;
    if (held.seq !== i + 1 || held.token !== x.token || held.operation !== x.operation || held.payload !== x.payload) bad.push(`outbox item ${i + 1} is not ${x.token} as composed`);
    const state = x.reply.answer === 'refused' ? 'refused' : 'taken';
    if (held.state !== state || !same(held.receipt, x.reply)) bad.push(`${x.token} ends ${held.state} without its receipt`);
  });
  const want = new Map(expected.map((x, i) => [x.token, { x, i }]));
  const firstSend = new Map<string, number>();
  const final = new Map<string, number>();
  trace.forEach((ev, at) => {
    if (ev.e === 'send') {
      const k = want.get(ev.token);
      if (!k || k.x.operation !== ev.operation || k.x.payload !== ev.payload || k.x.sender !== ev.from) bad.push(`sent ${ev.token} (${ev.operation}) is not an item as composed`);
      if (k && final.has(ev.token)) bad.push(`${ev.token} sent again after it was final`);
      if (!firstSend.has(ev.token)) firstSend.set(ev.token, at);
    } else if (ev.e === 'final') {
      if (final.has(ev.token)) bad.push(`${ev.token} made final twice`);
      final.set(ev.token, at);
    }
  });
  expected.forEach((x, i) => {
    if (!firstSend.has(x.token)) bad.push(`${x.token} never sent`);
    if (!final.has(x.token)) bad.push(`${x.token} never made final on the device`);
    if (i === 0) return;
    const prior = final.get(expected[i - 1]!.token);
    const sent = firstSend.get(x.token);
    if (sent !== undefined && (prior === undefined || sent < prior)) bad.push(`${x.token} sent before ${expected[i - 1]!.token} was final`);
  });
  return bad;
}
