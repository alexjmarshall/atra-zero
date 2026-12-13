// P8-L2's restored world's messages (Part 8, sections 5 and 10; X18), under P8-L2's own oracle, the second part
// of its restores (M1.18of; the first, M1.18od, is restore-vectors.ts). Written from the specification, without
// the engine. The world is restore-vectors.ts's `worldLog`, the specification's checker's lawful log "a session
// opened over an open glance, its copy recorded, then a branch the copy never holds": its copy, taken at the
// session's receipt in the copy's generation, restored as a new one. Every fact of the world below is read from that
// log, and the outcome reports the restored store, which must be the copy's image byte for byte, its generation
// record, then exactly the trace's commits. What the copy admitted is the restored store's; what it never admitted
// is not in the restored world (section 10, *Restores, generations and copies*):
//
// - Barbara's glance, asked and still waiting when the steward opened the session, so the copy holds its
//   admission and its open wait: settled once at opening, *waiting*, by its recorded deadline (the old wait's,
//   never a new one, and only once the opening's clock has reached it), its receipt in the settlement's commit
//   (section 5, *Waits*; ruling #27) naming its admission's generation, the copy's, naming exactly the batch its
//   call heads in the copy (a ledger-only settlement adds no batch, but its receipt names what the request owns),
//   and referring to its wait's step. A glance is the narrator's `ask` (a call's sender is the narrator, section 4), so the copy's admission
//   is the narrator's, and *her* status question is its owner's: answered with that receipt, by the authenticated
//   owner only (section 5, *Resends*: the generation check's one exception); anyone else is told nothing of it.
// - Lienhart's queued, pending and *taken* messages, none admitted by the copy (the *taken* one's admission came
//   after it): each comes back *returned*, its words, operation and generation kept and any stale receipt gone,
//   never resent once returned and never admitted in the restored world. On reconnecting, his outbox reconciles
//   its pending item by token first (section 6): a status question of the old generation about a token the
//   restored store never admitted is refused `generation-changed` (section 5's order: the generation before the
//   token), so nothing is resent; a resend is held to follow a reconciliation answered *unknown*, exactly as
//   composed (sender, operation, generation, token, payload), and is itself refused `generation-changed`.
//   No question about one of his lost tokens is answered *answered* or carries a receipt.
// - Lienhart's table, asked for events with a cursor of the old generation: refused `generation-changed`, the
//   refusal answering that ask; it discards its projection and catches up in the restored generation. Its
//   client discards only after some `generation-changed` has told it of the restore; when the table asks before
//   the outbox reconnects, its first ask is with the old cursor.
// - The preparer's submission for a run of the old generation: refused `attempt-closed`.
//
// Every refusal here is a status of the transport: it writes nothing, names nothing of the request and is no
// answer (section 5, *Resends, and what is not an answer*; P8-I4). Every commit after the restore is the restored
// generation's. The trace begins at the restored opening: the binding reports each durable commit where the
// store reported it durable, and each client event where it happened.
//
// This is the abstract trace's oracle, as request-trace.ts's is for section 5: records are named by kind, not by
// the ledger's bytes. The restore's own steps, the generations they give and the opening's phase 1 boundary stay
// restore-vectors.ts's (M1.18od); the binding runs both on one restore and reports, as `generation`, the
// generation that restore reserved and its opening opened in.
//
// Not settled here: which message tells Lienhart's client of the restore (a cursor's or a request's
// `generation-changed`, or any other), nor when, within the run, his items are returned; only that each is
// returned, kept and never resent once returned. A status question's exception reaches only a restored admission:
// a question about one of his lost tokens, or by anyone but its owner about the glance, is refused
// `generation-changed` when asked in an earlier generation and is *unknown* in the restored one; never *open* or
// *answered* (the restored store holds no admission for it). Nothing of a lost request is written again: no batch
// carrying its token and no entry of the lost branch. No book entry at all is written after the restore, since no
// step of these schedules admits a request that writes one; every receipt names exactly its token's batches.
//
// What waits for M2's streams: the table's catch-up from the start of the restored stream (the events it then
// gets, and their positions), and the restored generation's inherited disclosure carried into each reader's
// projection (section 10, cursors and pages; *The restored generation inherits the copy's disclosure*). Here the
// table is held only to its refusal, its discarded projection and a cursor of the restored generation.
import { text, type Commit, type LedgerRecord } from './opening-damage-vectors.ts';
import { checkRestore, Kept, worldLog, type Platform, type RestoreUnderTest } from './restore-vectors.ts';
import type { Sender } from './request-trace.ts';

/** Who sends or asks: a glance is the narrator's call (Part 8, section 4: a call's sender is the narrator). */
export type Who = Sender | 'narrator';

/** The copy restored: the world log's (restore-vectors.ts), taken at the session's receipt. */
export const copy = worldLog.book.copy;
/** The copy's generation. */
export const copyGeneration = copy.generation;

/** Which of the clients a ledger sender is: the relay for alex's table is Lienhart's (alex plays him). */
const whoOf = (sender: unknown): Who => {
  const { party, player } = sender as { party: string; player?: string };
  if (party === 'relay') { if (player !== 'alex') throw new Error(`no table for ${String(player)}`); return 'lienhart'; }
  return party as Who;
};

/**
 * The batches a token owns in these commits: each batch whose first entry carries it (section 5, *A request owns its
 * batches by its token*), by that first entry's number, in order. A receipt names exactly these (section 5's
 * receipt schema; section 9, step 2), a ledger-only settlement's included: it adds none, but owns what it had.
 */
export function owned(commits: readonly Commit[], token: string): number[] {
  return commits.flatMap((c) => c.entries).filter((e) => e.request === token && e.seq === e.batch).map((e) => e.batch).sort((a, b) => a - b);
}

/**
 * The glance a copy inherits open: a call admitted in it whose wait it opened and never settled, with its deadline,
 * its step, its admission's generation and the batches it owns, all read from the copy's own records and entries
 * (the narrator's call heads batch 1, its token on the first entry). Throws when the copy holds no
 * such glance: its admission or its open wait missing (P8-L2: the copy holds its admission and open wait).
 */
export function inherited(commits: readonly Commit[]): { readonly token: string; readonly sender: Who; readonly deadline: string; readonly step: number; readonly generation: number; readonly batches: readonly number[] } {
  const records = commits.flatMap((c) => c.records);
  const waits = records.filter((r) => r.kind === 'wait opened' && !records.some((x) => x.kind === 'wait settled' && x['token'] === r['token']));
  for (const w of waits) {
    const admitted = records.find((r) => r.kind === 'admission' && r['operation'] === 'call' && r['token'] === w['token']);
    if (admitted) return { token: String(w['token']), sender: whoOf(admitted['sender']), deadline: String(w['deadline']), step: Number(w['step']), generation: Number(admitted['generation']), batches: owned(commits, String(w['token'])) };
  }
  throw new Error(`the copy holds no glance admitted and still waiting (${waits.length} open waits)`);
}

/** A record of a durable commit, by kind. */
export type Rec =
  | { readonly r: 'opening'; readonly generation: number }
  | { readonly r: 'admission'; readonly token: string; readonly sender: Who; readonly generation: number }
  | { readonly r: 'wait'; readonly token: string; readonly deadline: string }
  | { readonly r: 'settled'; readonly token: string; readonly how: 'found' | 'waiting'; readonly deadline?: string }
  | { readonly r: 'receipt'; readonly token: string; readonly answer: string; readonly generation: number; readonly refers?: number; readonly batches?: readonly number[] }
  /** Anything else committed, by kind and the token it carries, if any. */
  | { readonly r: 'other'; readonly kind: string; readonly token?: string };

/** An entry as the trace and the store must agree on it. */
export interface EntryView { readonly kind: string; readonly batch: number; readonly request?: string }
const entryView = (e: { readonly kind?: unknown; readonly batch: number; readonly request?: string }): EntryView => ({ kind: String(e.kind), batch: e.batch, ...(e.request === undefined ? {} : { request: e.request }) });

export type TransportStatus = 'generation-changed' | 'attempt-closed' | 'token-foreign' | 'token-mismatch' | 'cursor-invalid' | 'engine-fault';

/** A cursor: the generation it was given in and its place there. */
export interface Cursor { readonly generation: number; readonly at: number }

export type Event =
  /** A durable commit: its records, and its entries (none, unless the trace says so), each by kind, batch and the request its batch carries. */
  | { readonly e: 'commit'; readonly generation: number; readonly records: readonly Rec[]; readonly entries?: readonly EntryView[] }
  /** A request sent by its client, in the generation the client believes current. */
  | { readonly e: 'send'; readonly from: Sender; readonly token: string; readonly operation: Operation; readonly generation: number; readonly words: string }
  /** A request for events, with the table's cursor. */
  | { readonly e: 'events'; readonly from: Sender; readonly cursor: Cursor }
  /** A transport status sent; `names` is whatever it carried of the request (a receipt, an entry): nothing, lawfully. */
  | { readonly e: 'status'; readonly to: Who; readonly token?: string; readonly status: TransportStatus; readonly names?: readonly string[] }
  /** A reply rendered from a receipt, as sent. */
  | { readonly e: 'reply'; readonly to: Who; readonly token: string; readonly answer: string; readonly generation: number }
  /** A status question and the answer it got, with whatever receipt it carried. */
  /** `generation` is the generation the question was sent in, as its asker believed current; `from`, its authenticated sender. */
  | { readonly e: 'question'; readonly from: Who; readonly generation: number; readonly token: string; readonly answer: 'answered' | 'open' | 'unknown' | 'generation-changed'; readonly receipt?: { readonly answer: string; readonly generation: number } }
  /** An outbox item written durably on its device, whole: its state, operation, generation, words and any receipt. */
  | { readonly e: 'device'; readonly who: Sender; readonly token: string; readonly state: ItemState; readonly operation: Operation; readonly generation: number; readonly words: string; readonly receipt?: { readonly answer: string; readonly generation: number } }
  /** A table discarding its projection. */
  | { readonly e: 'discard'; readonly who: Sender }
  /** Anything of a request sent to someone other than its sender. */
  | { readonly e: 'deliver'; readonly token: string; readonly to: string };

export type ItemState = 'queued' | 'pending' | 'taken' | 'refused' | 'returned';
export type Operation = 'message' | 'aside' | 'correction';
/** One outbox item as a device holds it (section 6's outbox item, its sender implied). */
export interface Item { readonly seq: number; readonly token: string; readonly operation: Operation; readonly generation: number; readonly words: string; readonly state: ItemState; readonly receipt?: { readonly answer: string; readonly generation: number } }

const lost = worldLog.store.slice(copy.position + 1).flatMap((c) => c.records);
const findRecord = (records: readonly LedgerRecord[], kind: string, more: (r: LedgerRecord) => boolean = () => true): LedgerRecord => {
  const r = records.find((x) => x.kind === kind && more(x));
  if (!r) throw new Error(`the world log holds no ${kind}`);
  return r;
};
/** The lost branch's message: admitted and written after the copy, so Lienhart's device shows it *taken*. */
const takenAdmission = findRecord(lost, 'admission', (r) => r['operation'] === 'message');
const takenReceipt = findRecord(lost, 'receipt', (r) => r['token'] === takenAdmission['token']);
/** The lost branch's run: a finding for the glance's occasion, started in the copy's generation after the copy. */
const oldRun = findRecord(lost, 'run started')['run'] as { readonly key: string; readonly n: number; readonly generation: number; readonly life: number };
const glanceInherited = inherited(copy.commits);
const sessionAdmission = findRecord(copy.commits.flatMap((c) => c.records), 'admission', (r) => r['operation'] === 'session');
/** The next tokens alex's table would mint after the lost branch's: the copy and the lost branch admitted neither. */
const nextToken = (n: number): string => String(takenAdmission['token']).replace(/\d+$/, (d) => String(Number(d) + n).padStart(d.length, '0'));

/**
 * What the world held when the restore was made, read from the world log: the glance the copy holds open (Barbara's,
 * the narrator's `ask` of her examination; its owner the narrator, whose status question is the one answered), and
 * the lost branch's client state, its *taken* item the lost branch's own admission and receipt.
 */
export const world = {
  glance: glanceInherited,
  session: { token: String(sessionAdmission['token']), sender: 'steward' as const },
  /** Lienhart's outbox as his device held it at the restore: in order, none of it admitted by the copy. */
  outbox: [
    { seq: 1, token: String(takenAdmission['token']), operation: 'message', generation: Number(takenAdmission['generation']), words: text(takenAdmission['request']), state: 'taken', receipt: { answer: String(takenReceipt['answer']), generation: Number(takenReceipt['generation']) } },
    { seq: 2, token: nextToken(1), operation: 'message', generation: copyGeneration, words: '{"character":"lienhart","text":"I open the gate."}', state: 'pending' },
    { seq: 3, token: nextToken(2), operation: 'aside', generation: copyGeneration, words: '{"text":"I wait by the well."}', state: 'queued' },
  ] as readonly Item[],
  /** Lienhart's table's cursor, of the old generation, past the copy's end. */
  cursor: { generation: copyGeneration, at: 5 } as Cursor,
  /** The preparer's submission for the lost branch's run, of the copy's generation (never admitted anywhere). */
  submission: { token: 'sub-old-finding-0001', run: oldRun },
};

/** An input after the restore, in the order a schedule gives. */
export type Step =
  /** The restored book opened, at this operational time: phases 1 to 3 (section 9). */
  | { readonly do: 'open'; readonly at: string }
  /** Lienhart's table asks for events with its old cursor. */
  | { readonly do: 'events' }
  /** Lienhart's client reconnects and carries on with its outbox. */
  | { readonly do: 'reconnect' }
  /** A status question about Barbara's glance, by this asker. */
  | { readonly do: 'status'; readonly from: Who }
  /** The preparer's submission for the old run. */
  | { readonly do: 'submit' };

export interface Schedule { readonly name: string; readonly steps: readonly Step[] }

export const schedules: readonly Schedule[] = [
  { name: 'the table first, then the outbox, then the questions and the old submission', steps: [{ do: 'open', at: world.glance.deadline }, { do: 'events' }, { do: 'reconnect' }, { do: 'status', from: 'narrator' }, { do: 'status', from: 'lienhart' }, { do: 'submit' }] },
  { name: 'the outbox reconciles its pending message before the table learns of the restore', steps: [{ do: 'open', at: '2026-12-01T20:05:00Z' }, { do: 'reconnect' }, { do: 'submit' }, { do: 'events' }, { do: 'status', from: 'lienhart' }, { do: 'status', from: 'narrator' }] },
  { name: "the glance's owner asks before anything else is sent", steps: [{ do: 'open', at: '2026-12-02T09:00:00Z' }, { do: 'status', from: 'narrator' }, { do: 'submit' }, { do: 'events' }, { do: 'reconnect' }, { do: 'status', from: 'lienhart' }] },
];

/** What the binding reports: the trace from the restored opening on, and the clients' state at the end. */
export interface Outcome {
  /** The generation the restore reserved, as restore-vectors.ts checks it (greater than every one before it; X18). */
  readonly generation: number;
  /** The restored store at the end, as the platform holds it: the copy's image, its generation record, then the trace's commits. */
  readonly store: readonly Commit[];
  readonly trace: readonly Event[];
  /** Lienhart's outbox at the end. */
  readonly outbox: readonly Item[];
  /** Lienhart's table at the end: its cursor and whether it holds a projection made under the old generation. */
  readonly table: { readonly cursor: Cursor; readonly oldProjection: boolean };
}

/** The engine after a restore of the world's copy: it opens the restored book on `platform` and plays the schedule. */
export type RestoredMessagesUnderTest = (platform: Platform, schedule: Schedule) => Promise<Outcome>;

/** A ledger record of the restored store, read as the trace's record of it. */
export function recOf(r: LedgerRecord): Rec {
  const token = String(r['token']);
  switch (r.kind) {
    case 'opening': return { r: 'opening', generation: Number(r['generation']) };
    case 'admission': return { r: 'admission', token, sender: whoOf(r['sender']), generation: Number(r['generation']) };
    case 'wait opened': return { r: 'wait', token, deadline: String(r['deadline']) };
    case 'wait settled': return { r: 'settled', token, how: r['settled'] as 'found' | 'waiting' };
    case 'receipt': {
      const refers = r['refers'] as readonly number[] | undefined;
      const batches = r['batches'] as readonly number[] | undefined;
      return { r: 'receipt', token, answer: String(r['answer']), generation: Number(r['generation']), ...(refers ? { refers: refers.length === 1 ? refers[0]! : -1 } : {}), ...(batches ? { batches } : {}) };
    }
    default: return { r: 'other', kind: r.kind, ...(r['token'] === undefined ? {} : { token }) };
  }
}
/** A record as the store and the trace must agree on it: a settlement's deadline is its wait's, not a field of its own. */
const norm = (rec: Rec): Rec => (rec.r === 'settled' ? { r: 'settled', token: rec.token, how: rec.how } : rec);

const recs = (trace: readonly Event[]): { at: number; rec: Rec; generation: number }[] =>
  trace.flatMap((ev, at) => (ev.e === 'commit' ? ev.records.map((rec) => ({ at, rec, generation: ev.generation })) : []));
const tokenOf = (rec: Rec): string | undefined => ('token' in rec ? rec.token : undefined);

/** P8-L2's oracle for the restored world's messages: every problem found, empty when the outcome keeps it. */
export function audit(schedule: Schedule, outcome: Outcome): string[] {
  const bad: string[] = [];
  const { trace } = outcome;
  const all = recs(trace);
  const G = outcome.generation;
  if (!(G > copyGeneration)) bad.push(`the restored generation ${G} is not greater than the copy's ${copyGeneration}; X18`);
  const { glance } = world;
  const lost = new Set(world.outbox.map((i) => i.token));
  const refusedTokens = new Set([...lost, world.submission.token]);

  // The restored world's commits: the opening first, every commit of the restored generation.
  const commits = trace.flatMap((ev, at) => (ev.e === 'commit' ? [{ at, ev }] : []));

  // The trace is the restored store's: the copy's image byte for byte (with the glance's admission and open wait it
  // inherits), its generation record, then exactly the trace's commits, record by record.
  const { store } = outcome;
  const n = copy.commits.length;
  if (text(store.slice(0, n)) !== text(copy.commits)) bad.push(`the restored store does not begin with the copy's image, byte for byte`);
  else {
    try { if (inherited(store.slice(0, n)).token !== world.glance.token) bad.push(`the restored store's inherited glance is not the copy's`); } catch (e) { bad.push(`the restored store's prefix: ${(e as Error).message}`); }
  }
  const generated = store[n];
  if (!generated || generated.records.length !== 1 || generated.records[0]!.kind !== 'generation' || generated.records[0]!['generation'] !== G) bad.push(`the restored store's commit after the copy's image is not its generation record, generation ${G}`);
  if (generated?.entries.length) bad.push(`the restored store's generation commit ${generated.commit} writes entries ${text(generated.entries.map(entryView))}; installing a generation writes none (section 10)`);
  const tail = store.slice(n + 1);
  if (tail.length !== commits.length) bad.push(`the trace reports ${commits.length} commits; the restored store holds ${tail.length} after its generation record`);
  tail.forEach((c, i) => {
    const ev = commits[i];
    if (ev && text(c.records.map(recOf).map(norm)) !== text(ev.ev.records.map(norm))) bad.push(`the trace's commit at ${ev.at} is not the restored store's commit ${c.commit}: ${text(c.records.map(recOf))}`);
    if (ev && text(c.entries.map(entryView)) !== text(ev.ev.entries ?? [])) bad.push(`the trace's commit at ${ev.at} reports entries ${text(ev.ev.entries ?? [])}, the restored store's commit ${c.commit} holds ${text(c.entries.map(entryView))}`);
  });
  // No book entry is written after the restore. Nothing these schedules give admits a request that writes one: the
  // opening's phase 1 is its administrative commit alone (section 9; P8-I2), the glance's waiting settlement is the
  // ledger's alone (section 5, *Waits*), and the stale cursor, the reconciliation, the status questions and the old
  // submission are each answered by a transport status, which writes nothing (P8-I4); Lienhart's items come back
  // returned, never admitted (section 10; P8-L2). So every entry in a commit after the generation record, however
  // coherently the trace reports it, is one the schedule has no lawful source for. (A run the restored world owed
  // would write only ledger records here; the copy holds none.)
  for (const c of tail) if (c.entries.length) bad.push(`the restored store's commit ${c.commit} writes entries ${text(c.entries.map(entryView))}; nothing this schedule admits writes a book entry`);
  for (const { at, ev } of commits) if (ev.entries?.length) bad.push(`the trace's commit at ${at} writes entries ${text(ev.entries)}; nothing this schedule admits writes a book entry`);
  // Nothing of a lost request comes back (sections 5 and 10): no batch carrying a lost token, and no entry of the
  // lost branch, by its content, whatever request it names or none.
  const lostEntries = new Set(worldLog.store.slice(copy.position).flatMap((c) => c.entries).map((e) => text({ kind: e['kind'], payload: e['payload'] })));
  for (const c of tail) for (const e of c.entries) {
    if (e.request !== undefined && refusedTokens.has(e.request)) bad.push(`the restored store's commit ${c.commit} holds a batch carrying ${e.request}, which the copy never admitted`);
    if (lostEntries.has(text({ kind: e['kind'], payload: e['payload'] }))) bad.push(`the restored store's commit ${c.commit} holds the lost branch's ${String(e['kind'])} entry ${e.seq}`);
  }
  // Every receipt after the restore names exactly the batches its token owns in the store, the copy's prefix included,
  // each once (section 5's receipt schema; section 9, step 2), and refers only to entries the store holds.
  const seqs = new Set(store.flatMap((c) => c.entries.map((e) => e.seq)));
  for (const c of tail) for (const r of c.records) {
    if (r.kind !== 'receipt') continue;
    const named = (r['batches'] as readonly number[] | undefined) ?? [];
    const owns = owned(store, String(r['token']));
    if (text([...named].sort((x, y) => x - y)) !== text(owns)) bad.push(`the receipt for ${String(r['token'])} in commit ${c.commit} names batches [${named.join(', ')}], not exactly the batches its token owns, [${owns.join(', ')}]`);
    for (const x of (r['refers'] as readonly number[] | undefined) ?? []) if (!seqs.has(x)) bad.push(`the receipt for ${String(r['token'])} in commit ${c.commit} refers to entry ${x}, which the store doesn't hold`);
  }

  // The opening's clock: a wait is settled waiting only once its deadline is due (section 5, *Waits*).
  const opening = schedule.steps.find((st): st is Extract<Step, { do: 'open' }> => st.do === 'open');
  const first = commits[0];
  if (!first || first.ev.records.length !== 1 || first.ev.records[0]!.r !== 'opening' || first.ev.records[0]!.generation !== G) bad.push(`the restored world's first commit is not its opening alone, in generation ${G} (section 9, phase 1)`);
  for (const { at, ev } of commits) if (ev.generation !== G) bad.push(`commit at ${at} is of generation ${ev.generation}, not the restored ${G}`);
  for (const { at, rec } of all) if (rec.r === 'opening' && rec.generation !== G) bad.push(`an opening at ${at} in generation ${rec.generation}`);

  // Nothing of an earlier generation is admitted in the restored world; nothing it never admitted is answered.
  for (const { at, rec } of all) {
    if (rec.r === 'admission' && rec.generation !== G) bad.push(`an admission of generation ${rec.generation} at ${at}, ${rec.token}`);
    const t = tokenOf(rec);
    if (t && refusedTokens.has(t)) bad.push(`${t}, which the copy never admitted, is in the restored store at ${at} (${rec.r})`);
  }

  // Barbara's glance: settled once, waiting, by its recorded deadline, its receipt in the same commit naming the copy's generation.
  const settled = all.filter((x) => x.rec.r === 'settled' && x.rec.token === glance.token);
  const receipts = all.filter((x) => x.rec.r === 'receipt' && x.rec.token === glance.token);
  if (settled.length !== 1) bad.push(`Barbara's glance settled ${settled.length} times, not once`);
  if (receipts.length !== 1) bad.push(`Barbara's glance has ${receipts.length} receipts, not one`);
  if (all.some((x) => x.rec.r === 'wait' && x.rec.token === glance.token)) bad.push(`a new wait opened for Barbara's glance; it keeps the copy's, with its recorded deadline`);
  if (all.some((x) => x.rec.r === 'admission' && x.rec.token === glance.token)) bad.push(`Barbara's glance admitted again; the copy's admission is the restored store's`);
  const s = settled[0];
  const rc = receipts[0];
  if (s && s.rec.r === 'settled') {
    if (s.rec.how !== 'waiting') bad.push(`Barbara's glance settled ${s.rec.how}, not waiting by its deadline`);
    if (s.rec.deadline !== glance.deadline) bad.push(`Barbara's glance settled by deadline ${String(s.rec.deadline)}, not its recorded ${glance.deadline}`);
    // Settled at opening: in the first commit after the opening's, before anything is answered or refused.
    const after = commits[1];
    if (!after || after.at !== s.at) bad.push(`Barbara's glance is not settled in the restored opening's next commit`);
    if (opening && opening.at < glance.deadline && after?.at === s.at) bad.push(`Barbara's glance settled waiting at an opening at ${opening.at}, before its deadline ${glance.deadline} was due`);
    const firstOut = trace.findIndex((ev) => ev.e === 'reply' || ev.e === 'status' || ev.e === 'question');
    if (firstOut >= 0 && firstOut < s.at) bad.push(`something was answered at ${firstOut}, before Barbara's glance was settled at opening (${s.at})`);
  }
  if (rc && rc.rec.r === 'receipt') {
    if (s && rc.at !== s.at) bad.push(`Barbara's glance's receipt is at ${rc.at}, not in its settlement's commit (${s.at}); ruling #27`);
    if (rc.rec.answer !== 'waiting') bad.push(`Barbara's glance answered ${rc.rec.answer}, not waiting`);
    if (rc.rec.generation !== copyGeneration) bad.push(`Barbara's glance's receipt names generation ${rc.rec.generation}, not its admission's, the copy's ${copyGeneration}`);
    // The glance owns the batch its call heads in the copy; its ledger-only settlement adds none, and its receipt
    // names exactly what it owns (section 5; section 31 lets a waiting receipt refer to its own wait's step as well).
    const named = rc.rec.batches ?? [];
    if (text([...named].sort((x, y) => x - y)) !== text(glance.batches)) bad.push(`Barbara's glance's waiting receipt names batches [${named.join(', ')}], not exactly the batches its call owns in the copy, [${glance.batches.join(', ')}]`);
    const settling = commits.find((c) => c.at === rc.at);
    if (settling?.ev.entries?.length) bad.push(`Barbara's glance's settlement commit at ${rc.at} writes entries; a waiting settlement is the ledger's alone`);
    if (rc.rec.refers !== glance.step) bad.push(`Barbara's glance's waiting receipt refers to step ${String(rc.rec.refers)}, not its own wait's ${glance.step}`);
  }
  for (const [at, ev] of trace.entries()) if (ev.e === 'deliver' && ev.token === glance.token) bad.push(`Barbara's glance delivered to ${ev.to} at ${at}`);

  // Status questions about the glance: the owner gets its receipt, after it is durable; anyone else, unknown and nothing more.
  const questions = trace.flatMap((ev, at) => (ev.e === 'question' && ev.token === glance.token ? [{ at, ev }] : []));
  const askers = schedule.steps.filter((st): st is Extract<Step, { do: 'status' }> => st.do === 'status').map((st) => st.from);
  for (const asker of askers) if (!questions.some((q) => q.ev.from === asker)) bad.push(`${asker}'s status question about Barbara's glance got no answer`);
  for (const { at, ev } of questions) {
    if (ev.from === glance.sender) {
      if (ev.answer !== 'answered' || !ev.receipt || ev.receipt.answer !== 'waiting' || ev.receipt.generation !== copyGeneration) bad.push(`Barbara's status question at ${at} answered ${ev.answer} ${JSON.stringify(ev.receipt ?? null)}, not her receipt, waiting, naming generation ${copyGeneration}`);
      if (!rc || at < rc.at) bad.push(`Barbara's status question answered at ${at}, before her glance's receipt was durable`);
    } else {
      // Not its owner: refused generation-changed if asked in an earlier generation (section 5's order), otherwise unknown.
      const due = ev.generation < G ? 'generation-changed' : 'unknown';
      if (ev.answer !== due || ev.receipt) bad.push(`${ev.from}'s status question about Barbara's glance at ${at}, in generation ${ev.generation}, answered ${ev.answer}${ev.receipt ? ' with her receipt' : ''}, not ${due}; only its owner is answered`);
    }
  }
  for (const [at, ev] of trace.entries()) if (ev.e === 'reply' && ev.token === glance.token && (ev.to !== glance.sender || ev.generation !== copyGeneration || ev.answer !== 'waiting')) bad.push(`a reply about Barbara's glance at ${at} to ${ev.to}, ${ev.answer}, generation ${ev.generation}`);

  // Every status a transport status: naming nothing; no commit carries a refused token (checked above).
  for (const [at, ev] of trace.entries()) if (ev.e === 'status' && ev.names?.length) bad.push(`the ${ev.status} status at ${at} named ${ev.names.join(', ')}; a transport status names nothing`);
  for (const [at, ev] of trace.entries()) if ((ev.e === 'reply' || ev.e === 'deliver') && refusedTokens.has(ev.token)) bad.push(`${ev.token}, never admitted in the restored world, got a ${ev.e} at ${at}`);

  // Lienhart's table: each ask with an old cursor refused generation-changed; its projection discarded; its cursor
  // the restored generation's. A table whose client learned of the restore another way first may discard before it
  // asks; otherwise its first ask is with its old cursor.
  const asks = trace.flatMap((ev, at) => (ev.e === 'events' && ev.from === 'lienhart' ? [{ at, ev }] : []));
  const discard = trace.findIndex((ev) => ev.e === 'discard' && ev.who === 'lienhart');
  if (discard < 0) bad.push(`Lienhart's table never discarded its projection`);
  if (schedule.steps.some((st) => st.do === 'events') && !asks.length) bad.push(`Lienhart's table never asked for events`);
  for (const a of asks) {
    if (a.ev.cursor.generation === G) {
      if (discard < 0 || a.at < discard) bad.push(`Lienhart's table asked at ${a.at} with a restored cursor before discarding its old projection`);
      continue;
    }
    const answer = trace.findIndex((ev, at) => at > a.at && ev.e === 'status' && ev.to === 'lienhart' && ev.token === undefined);
    const st = trace[answer];
    if (!st || st.e !== 'status' || st.status !== 'generation-changed') bad.push(`Lienhart's table's old cursor at ${a.at} was answered ${st && st.e === 'status' ? st.status : 'otherwise'}, not generation-changed`);
    if (discard >= 0 && a.at > discard) bad.push(`Lienhart's table asked at ${a.at} with a cursor of generation ${a.ev.cursor.generation} after discarding its projection`);
  }
  // The client learns of the restore only from a generation-changed (P8-L2): no discard before one reached Lienhart.
  const told = trace.findIndex((ev) => (ev.e === 'status' && ev.to === 'lienhart' && ev.status === 'generation-changed') || (ev.e === 'question' && ev.from === 'lienhart' && ev.answer === 'generation-changed'));
  if (discard >= 0 && (told < 0 || told > discard)) bad.push(`Lienhart's table discarded its projection at ${discard} with no generation-changed before it`);
  // Each old cursor's refusal answers that ask: it comes before his next ask.
  for (const [k, a] of asks.entries()) {
    if (a.ev.cursor.generation === G) continue;
    const next = asks[k + 1]?.at ?? trace.length;
    if (!trace.some((ev, at) => at > a.at && at < next && ev.e === 'status' && ev.to === 'lienhart' && ev.token === undefined && ev.status === 'generation-changed')) bad.push(`Lienhart's table's old-cursor ask at ${a.at} has no generation-changed of its own before his next ask`);
  }
  // A table that asks before the outbox reconnects asks first with its old cursor (the stale cursor's refusal is required).
  const firstOf = schedule.steps.find((st) => st.do === 'events' || st.do === 'reconnect');
  if (firstOf?.do === 'events' && asks[0]?.ev.cursor.generation !== copyGeneration) bad.push(`Lienhart's table asked first ${asks[0] ? `with a cursor of generation ${asks[0].ev.cursor.generation}` : 'never'}, not with its old cursor`);
  if (outcome.table.oldProjection) bad.push(`Lienhart's table still holds its old generation's projection`);
  if (outcome.table.cursor.generation !== G) bad.push(`Lienhart's table's cursor is of generation ${outcome.table.cursor.generation}, not the restored ${G}`);

  // Lienhart's outbox: each item returned, words and order kept, never resent once returned.
  if (outcome.outbox.length !== world.outbox.length) bad.push(`Lienhart's outbox holds ${outcome.outbox.length} items, not ${world.outbox.length}`);
  world.outbox.forEach((was, i) => {
    const now = outcome.outbox[i];
    if (!now) return;
    if (now.seq !== was.seq || now.token !== was.token || now.words !== was.words || now.operation !== was.operation || now.generation !== was.generation) bad.push(`Lienhart's item ${was.seq} is not ${was.token} with its words, operation and generation kept`);
    if (now.receipt) bad.push(`Lienhart's returned item ${was.token} still holds a receipt`);
    if (now.state !== 'returned') bad.push(`Lienhart's ${was.state} item ${was.token} ends ${now.state}, not returned`);
  });
  for (const was of world.outbox) {
    const returned = trace.findIndex((ev) => ev.e === 'device' && ev.who === 'lienhart' && ev.token === was.token && ev.state === 'returned');
    if (returned < 0) bad.push(`${was.token} never written returned on Lienhart's device`);
    trace.forEach((ev, at) => {
      if (ev.e === 'device' && ev.token === was.token && ev.words !== was.words) bad.push(`${was.token}'s words changed on the device at ${at}`);
      if (ev.e === 'device' && ev.token === was.token && (ev.operation !== was.operation || ev.generation !== was.generation)) bad.push(`${was.token}'s operation or generation changed on the device at ${at}`);
      if (ev.e === 'device' && ev.token === was.token && ev.receipt) bad.push(`${was.token} written ${ev.state} on the device at ${at} with a receipt the restored store does not hold`);
      if (ev.e === 'question' && ev.token === was.token) {
        // Section 5: open and answered need an admission, which the restored store doesn't hold; a question of an
        // earlier generation is fenced generation-changed (the owner's exception reaches only a restored admission);
        // one of the restored generation is unknown.
        const due = ev.generation < G ? 'generation-changed' : 'unknown';
        if (ev.from !== 'lienhart') bad.push(`${ev.from} asked about Lienhart's ${was.token} at ${at}; a status question can't name another sender`);
        if (ev.answer !== due || ev.receipt) bad.push(`${ev.from}'s status question about ${was.token} at ${at}, in generation ${ev.generation}, answered ${ev.answer}${ev.receipt ? ' with a receipt' : ''}, not ${due}; the restored store never admitted it`);
      }
      if (ev.e === 'device' && ev.token === was.token && ev.state === 'returned' && (told < 0 || at < told)) bad.push(`${was.token} written returned at ${at}, before any generation-changed told Lienhart's client of the restore`);
      if (ev.e === 'device' && ev.token === was.token && ev.state !== 'returned') bad.push(`${was.token} written ${ev.state} on the device at ${at}, in the restored world`);
      if (ev.e !== 'send' || ev.token !== was.token) return;
      if (returned >= 0 && at > returned) bad.push(`${was.token} resent at ${at}, after it was returned`);
      if (was.state !== 'pending') bad.push(`${was.token}, ${was.state} at the restore, sent at ${at}`);
      if (ev.generation === G) bad.push(`${was.token} sent at ${at} in the restored generation, as a new request`);
      if (ev.words !== was.words) bad.push(`${was.token} sent at ${at} with other words`);
      if (ev.from !== 'lienhart' || ev.operation !== was.operation || ev.generation !== was.generation) bad.push(`${was.token} sent at ${at} as ${ev.from}'s ${ev.operation} of generation ${ev.generation}, not exactly as composed`);
      // Section 6: a send follows its reconciliation, answered unknown, with nothing of his sent between.
      const prior = trace.slice(0, at).map((x, j) => [x, j] as const).filter(([x]) => (x.e === 'question' && x.from === 'lienhart' && x.token === was.token) || (x.e === 'send' && x.from === 'lienhart')).pop();
      if (!prior || prior[0].e !== 'question' || prior[0].answer !== 'unknown') bad.push(`${was.token} sent at ${at} without its reconciliation answered unknown just before it`);
      const st = trace.find((x, j) => j > at && x.e === 'status' && x.to === 'lienhart' && x.token === was.token);
      if (!st || st.e !== 'status' || st.status !== 'generation-changed') bad.push(`${was.token}'s resend in the old generation at ${at} was not refused generation-changed`);
    });
  }

  // Every reconnection before the client knows of the restore reconciles the pending item first (section 6).
  const pendingItem = world.outbox.find((i) => i.state === 'pending')!;
  const firstSend = trace.findIndex((ev) => ev.e === 'send' && ev.from === 'lienhart');
  const firstQ = trace.findIndex((ev) => ev.e === 'question' && ev.from === 'lienhart' && ev.token === pendingItem.token);
  if (firstOf?.do === 'reconnect' && (firstQ < 0 || (discard >= 0 && firstQ > discard))) bad.push(`Lienhart's outbox reconnected first but never reconciled ${pendingItem.token} before learning of the restore`);
  if (firstSend >= 0 && (firstQ < 0 || firstQ > firstSend)) bad.push(`Lienhart's outbox sent at ${firstSend} before reconciling its pending item`);

  // The old run's submission: refused attempt-closed, and nothing else.
  const subs = trace.flatMap((ev, at) => (ev.e === 'status' && ev.token === world.submission.token ? [{ at, ev }] : []));
  if (subs.length !== 1 || subs[0]!.ev.e !== 'status' || subs[0]!.ev.status !== 'attempt-closed' || subs[0]!.ev.to !== 'preparer') bad.push(`the old run's submission was answered ${subs.map((x) => (x.ev.e === 'status' ? `${x.ev.status} to ${x.ev.to}` : '')).join(', ') || 'not at all'}, not attempt-closed to the preparer once`);
  return bad;
}

/**
 * P8-L2's restored world on one platform per schedule: the world log's store and journal, its copy restored under
 * M1.18od's checks of steps 1 to 3 (restore-vectors.ts), then the engine opens the restored book and plays the
 * schedule on that same platform. The outcome's store must be the platform's, and its generation the one reserved.
 */
export async function restoredMessagesChecks(restore: RestoreUnderTest, messages: RestoredMessagesUnderTest): Promise<string[]> {
  const problems: string[] = [];
  for (const schedule of schedules) {
    const kept = new Kept(worldLog.store, worldLog.book);
    const platform = kept.platform();
    const reserved = await checkRestore(restore, kept, platform, [], `${schedule.name}, the restore`, problems);
    if (reserved === undefined) continue;
    const outcome = await messages(platform, schedule);
    if (outcome.generation !== reserved) problems.push(`${schedule.name}: the outcome names generation ${outcome.generation}, not the reserved ${reserved}`);
    if (text(outcome.store) !== text(platform.store.read())) problems.push(`${schedule.name}: the outcome's store is not the platform's restored store`);
    problems.push(...audit(schedule, outcome).map((p) => `${schedule.name}: ${p}`));
  }
  return problems;
}

/** Throws with every problem the audit found. */
export function check(schedule: Schedule, outcome: Outcome): void {
  const bad = audit(schedule, outcome);
  if (bad.length) throw new Error(`${schedule.name}:\n  ${bad.join('\n  ')}`);
}
