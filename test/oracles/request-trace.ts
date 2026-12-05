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
   * its batches by its token*); `refs` for the identities it names (a copy's session receipt, a run's grant).
   * `batch`, on an entry, is the identity of its batch's first entry, as the envelope's `batch` gives it (Part 1,
   * section 2); absent on a batch's first entry. The token is on the first entry alone (Part 8, section 5), so a
   * batch's later entries belong to the request whose token its first entry carries. */
  | { readonly r: 'entry' | 'ledger'; readonly id: string; readonly kind: string; readonly token?: string; readonly batch?: string; readonly refs?: Readonly<Record<string, string>> };

export type Status = 'token-foreign' | 'token-mismatch' | 'engine-fault';

export type Event =
  | { readonly e: 'commit'; readonly records: readonly Rec[] }
  /** A request handed toward the writer by its sender (a first send or a resend). */
  | { readonly e: 'send'; readonly from: Sender; readonly token: string; readonly operation: string; readonly payload: string }
  /** A reply the engine sent toward a recipient, as authenticated by the connection it went on, rendered from the
   * receipt `receiptId`; `lost` if it never arrived. */
  | { readonly e: 'reply'; readonly to: Sender; readonly token: string; readonly receiptId: string; readonly reply: Answer; readonly lost?: boolean }
  /** A transport status the engine sent: never an answer, naming nothing. */
  | { readonly e: 'status'; readonly to: Sender; readonly token: string; readonly status: Status; readonly body: string; readonly lost?: boolean }
  /** A status question by its authenticated asker and the answer it got (section 5): *answered* carries the
   * receipt's identity and reply; *open* and *unknown* carry neither. A binding reports whatever the engine actually
   * sent with the answer, so a receipt identity or reply sent with *open* or *unknown* is in the trace, and the audit
   * refuses it (Sol's round 5 finding: the label alone must not hide a disclosed receipt). */
  | { readonly e: 'question'; readonly from: Sender; readonly token: string; readonly answer: 'answered'; readonly receiptId: string; readonly reply: Answer }
  | { readonly e: 'question'; readonly from: Sender; readonly token: string; readonly answer: 'open' | 'unknown'; readonly receiptId?: string; readonly reply?: Answer }
  /** An outbox item's final state written durably on the device, with the receipt that settled it (its identity and
   * reply, as received), in one write. */
  | { readonly e: 'final'; readonly token: string; readonly state: 'taken' | 'refused'; readonly receiptId: string; readonly receipt: Answer }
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
  /** The kinds of every entry and ledger record the request owns, as a multiset: those carrying its token, and the
   * later entries of the batches whose first entries carry it. */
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

  // Every request-owned record belongs to an expected request; nobody's unexpected request wrote anything.
  for (const { rec } of recs) {
    if ((rec.r === 'entry' || rec.r === 'ledger') && rec.token !== undefined && !want.has(rec.token)) bad.push(`${rec.id} owned by unexpected token ${rec.token}`);
    // The token is on a batch's first entry alone (Part 8, section 5; Part 1's envelope): a later entry carrying one,
    // even its own batch's token, is refused, so inherited ownership is never confused with a token of its own
    // (Sol's round 4 finding).
    if (rec.r === 'entry' && rec.batch !== undefined && rec.token !== undefined) bad.push(`${rec.id}, a later entry of batch ${rec.batch}, carries token ${rec.token}; only a batch's first entry does`);
  }

  const headToken = new Map<string, string | undefined>();
  for (const { rec } of recs) if (rec.r === 'entry' && rec.batch === undefined) headToken.set(rec.id, rec.token);
  for (const x of expected) {
    const ad = admissionAt.get(x.token);
    const rc = receiptAt.get(x.token);
    if (ad === undefined) bad.push(`${x.token} never admitted`);
    if (!rc) { bad.push(`${x.token} has no receipt`); continue; }
    if (ad !== undefined && ad > rc.at) bad.push(`${x.token}'s receipt is durable before its admission`);
    if (x.atomic && ad !== rc.at) bad.push(`${x.token}'s admission and receipt are not one commit`);
    // What it owns: every record carrying its token, and every later entry of a batch whose first entry carries it
    // (Part 8, section 5; a correction's returns are in its own batch, Part 1, section 10).
    const owned = recs.filter((i) => i.rec.r !== 'admission' && i.rec.r !== 'receipt'
      && (i.rec.token === x.token || (i.rec.r === 'entry' && i.rec.batch !== undefined && headToken.get(i.rec.batch) === x.token)));
    const isHead = (i: { rec: Rec }) => i.rec.r === 'entry' && i.rec.batch === undefined;
    const kinds = owned.map((i) => (i.rec as { kind: string }).kind).sort();
    if (!same(kinds, [...x.owned].sort())) bad.push(`${x.token} owns [${kinds}], not [${[...x.owned].sort()}]`);
    if (owned.some((i) => ad === undefined || i.at < ad)) bad.push(`${x.token} owns a record durable before its admission`);
    if (x.receiptWith && !owned.some((i) => i.at === rc.at && (i.rec as { kind: string }).kind === x.receiptWith)) {
      bad.push(`${x.token}'s receipt is not in the commit of its ${x.receiptWith}`);
    }
    // Its own commits hold no batch it doesn't own: a refusal's none at all (section 5; section 33). Its own
    // commits are its admission's, its receipt's and every commit holding a batch it owns: a commit keeps one
    // batch (section 18's S2: "its number, its batch and its records"), so a batch it owns leaves no room in
    // that commit for another request's or nobody's, nor for a second batch of its own (Sol's round 3 finding:
    // collapsing two stages into one commit removes a durable boundary the crash matrix compares). Ownership is the
    // batch's: its first entry's token.
    const mine = new Set<number>([ad, rc.at].filter((at): at is number => at !== undefined));
    for (const i of owned) if (i.rec.r === 'entry') mine.add(i.at);
    for (const at of mine) {
      const ev = trace[at] as Extract<Event, { e: 'commit' }>;
      const heads = new Map<string, string | undefined>();
      for (const r of ev.records) if (r.r === 'entry' && r.batch === undefined) heads.set(r.id, r.token);
      if (heads.size > 1) bad.push(`${x.token}'s commit holds ${heads.size} batches (${[...heads.keys()]}), not one`);
      for (const r of ev.records) {
        if (r.r !== 'entry') continue;
        if (r.batch !== undefined && !heads.has(r.batch)) bad.push(`${x.token}'s commit holds ${r.id} of a batch whose first entry ${r.batch} isn't in it`);
        else if (heads.get(r.batch ?? r.id) !== x.token) bad.push(`${x.token}'s commit holds an entry it doesn't own (${r.id})`);
        if (x.reply.answer === 'refused') bad.push(`${x.token}'s refusal commit holds a batch (${r.id})`);
      }
    }
    // It names exactly its own batches; an answer that refers to a step already taken (*replayed*, *found*,
    // *waiting*) may also name entries written before, never later ones.
    // (*operational* names the ledger records it wrote, section 5's table.)
    const ownEntries = owned.filter(isHead).map((i) => (i.rec as { id: string }).id).sort();
    const exact = x.reply.answer === 'operational' ? owned.filter((i) => i.rec.r !== 'entry' || isHead(i)).map((i) => (i.rec as { id: string }).id).sort() : ownEntries;
    if (x.reply.answer === 'wrote' || x.reply.answer === 'operational' || x.reply.answer === 'refused') {
      if (!same([...rc.names].sort(), exact)) bad.push(`${x.token}'s receipt names [${[...rc.names].sort()}], not its own [${exact}]`);
    } else {
      for (const id of ownEntries) if (!rc.names.includes(id)) bad.push(`${x.token}'s receipt omits its entry ${id}`);
    }
    for (const name of rc.names) {
      const at = ids.get(name);
      if (at === undefined || at > rc.at) bad.push(`${x.token}'s receipt names ${name}, not durable by then`);
    }
    // Admitted only as its own sender sent it, after a send (section 5: the sender as authenticated).
    const sent = trace.findIndex((e) => e.e === 'send' && e.token === x.token && e.from === x.sender && e.operation === x.operation && e.payload === x.payload);
    if (ad !== undefined && (sent < 0 || sent > ad)) bad.push(`${x.token} admitted before its sender sent it`);
  }

  // Every reply (lost or not), answered status question and final state: its own receipt, by identity and value,
  // already durable, and only ever to its own authenticated sender.
  const arrived = new Map<string, string>();
  trace.forEach((ev, at) => {
    if (ev.e === 'reply' || (ev.e === 'question' && ev.answer === 'answered') || ev.e === 'final') {
      const x = want.get(ev.token);
      const rc = receiptAt.get(ev.token);
      const got = ev.e === 'final' ? ev.receipt : ev.reply;
      const id = ev.receiptId;
      const who = ev.e === 'reply' ? ev.to : ev.e === 'question' ? ev.from : x?.sender;
      if (!x || who !== x.sender) bad.push(`${ev.e} for ${ev.token} to ${who}, not its sender`);
      if (!rc || rc.at > at) bad.push(`${ev.e} for ${ev.token} at ${at} before its receipt was durable`);
      else if (id !== rc.id || !same(got, rc.reply)) bad.push(`${ev.e} for ${ev.token} at ${at} is not its own receipt ${rc.id}`);
      if (ev.e === 'final') {
        if (rc && ev.state !== (rc.reply.answer === 'refused' ? 'refused' : 'taken')) bad.push(`${ev.token} final ${ev.state} against its receipt`);
        if (arrived.get(ev.token) !== id) bad.push(`${ev.token} made final with no receipt ${id} received`);
      } else if (!(ev.e === 'reply' && ev.lost) && x && who === x.sender && id !== undefined) {
        arrived.set(ev.token, id);
      }
    } else if (ev.e === 'question') {
      const x = want.get(ev.token);
      const ad = admissionAt.get(ev.token);
      const rc = receiptAt.get(ev.token);
      const own = x !== undefined && ev.from === x.sender;
      const truth = !own ? 'unknown' : rc && rc.at < at ? 'answered' : ad !== undefined && ad < at ? 'open' : 'unknown';
      if (ev.answer !== truth) bad.push(`status question by ${ev.from} for ${ev.token} at ${at} answered ${ev.answer}, not ${truth}`);
      // Only *answered* carries a receipt: an identity or reply sent with *open* or *unknown* discloses it, whatever
      // the label says, and to an asker who isn't the sender discloses the request's existence besides.
      if (ev.receiptId !== undefined || ev.reply !== undefined) {
        bad.push(`status question by ${ev.from} for ${ev.token} at ${at} answered ${ev.answer} carrying ${ev.receiptId !== undefined ? `receipt ${ev.receiptId}` : ''}${ev.receiptId !== undefined && ev.reply !== undefined ? ' and ' : ''}${ev.reply !== undefined ? `reply ${JSON.stringify(ev.reply)}` : ''}`);
      }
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
  readonly receiptId?: string;
  readonly receipt?: Answer;
}

/** Section 6's relations for one sender's outbox: its items in order, sent exactly as composed, one at a time,
 * each made final on the device with its own durable receipt before the next is sent. */
export function auditOutbox(trace: readonly Event[], expected: readonly Expected[], outbox: readonly DeviceItem[]): string[] {
  const bad: string[] = [];
  if (outbox.length !== expected.length) bad.push(`outbox holds ${outbox.length} items, not ${expected.length}`);
  const finalId = new Map<string, string>();
  for (const ev of trace) if (ev.e === 'final') finalId.set(ev.token, ev.receiptId);
  expected.forEach((x, i) => {
    const held = outbox[i];
    if (!held) return;
    if (held.seq !== i + 1 || held.token !== x.token || held.operation !== x.operation || held.payload !== x.payload) bad.push(`outbox item ${i + 1} is not ${x.token} as composed`);
    const state = x.reply.answer === 'refused' ? 'refused' : 'taken';
    if (held.state !== state || !same(held.receipt, x.reply) || held.receiptId !== `${finalId.get(x.token)}`) bad.push(`${x.token} ends ${held.state} without its own receipt`);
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
