// P8-L2's restored world's messages (Part 8, sections 5 and 10; X18), under P8-L2's own oracle, the second part
// of its restores (M1.18of; the first, M1.18od, is restore-vectors.ts). Written from the specification, without
// the engine. The world is the one restore-vectors.ts restores: the session's copy, taken at the session's receipt
// in the copy's generation, restored as a new one. What the copy admitted is the restored store's; what it never
// admitted is not in the restored world (section 10, *Restores, generations and copies*):
//
// - Barbara's glance, asked and still waiting when the steward opened the session, so the copy holds its
//   admission and its open wait: settled once at opening, *waiting*, by its recorded deadline (the old wait's,
//   never a new one), its receipt in the settlement's commit (section 5, *Waits*; ruling #27), naming its
//   admission's generation, the copy's; her status question about it answered with that receipt, by the
//   authenticated owner only (section 5, *Resends*: the generation check's one exception).
// - Lienhart's queued, pending and *taken* messages, none admitted by the copy (the *taken* one's admission came
//   after it): each comes back *returned*, its words kept, never resent once returned and never admitted in the
//   restored world. A pending item's resend in the old generation before his client learns of the restore is
//   lawful and is refused `generation-changed`, as any message of an earlier generation is.
// - Lienhart's table, asked for events with a cursor of the old generation: refused `generation-changed`; it
//   discards its projection and catches up in the restored generation.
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
// a question about one of his returned tokens is any lawful answer but *answered* (the restored store holds no
// receipt for it).
//
// What waits for M2's streams: the table's catch-up from the start of the restored stream (the events it then
// gets, and their positions), and the restored generation's inherited disclosure carried into each reader's
// projection (section 10, cursors and pages; *The restored generation inherits the copy's disclosure*). Here the
// table is held only to its refusal, its discarded projection and a cursor of the restored generation.
import { sessionCopy } from './restore-vectors.ts';
import type { Sender } from './request-trace.ts';

/** The copy's generation: the session's, whose copy is restored (restore-vectors.ts). */
export const copyGeneration = sessionCopy.generation;

/** A record of a durable commit, by kind. */
export type Rec =
  | { readonly r: 'opening'; readonly generation: number }
  | { readonly r: 'admission'; readonly token: string; readonly sender: Sender; readonly generation: number }
  | { readonly r: 'wait'; readonly token: string; readonly deadline: string }
  | { readonly r: 'settled'; readonly token: string; readonly how: 'found' | 'waiting'; readonly deadline?: string }
  | { readonly r: 'receipt'; readonly token: string; readonly answer: string; readonly generation: number; readonly refers?: number }
  /** Anything else committed, by kind and the token it carries, if any. */
  | { readonly r: 'other'; readonly kind: string; readonly token?: string };

export type TransportStatus = 'generation-changed' | 'attempt-closed' | 'token-foreign' | 'token-mismatch' | 'cursor-invalid' | 'engine-fault';

/** A cursor: the generation it was given in and its place there. */
export interface Cursor { readonly generation: number; readonly at: number }

export type Event =
  | { readonly e: 'commit'; readonly generation: number; readonly records: readonly Rec[] }
  /** A request sent by its client, in the generation the client believes current. */
  | { readonly e: 'send'; readonly from: Sender; readonly token: string; readonly generation: number; readonly words: string }
  /** A request for events, with the table's cursor. */
  | { readonly e: 'events'; readonly from: Sender; readonly cursor: Cursor }
  /** A transport status sent; `names` is whatever it carried of the request (a receipt, an entry): nothing, lawfully. */
  | { readonly e: 'status'; readonly to: Sender; readonly token?: string; readonly status: TransportStatus; readonly names?: readonly string[] }
  /** A reply rendered from a receipt, as sent. */
  | { readonly e: 'reply'; readonly to: Sender; readonly token: string; readonly answer: string; readonly generation: number }
  /** A status question and the answer it got, with whatever receipt it carried. */
  | { readonly e: 'question'; readonly from: Sender; readonly token: string; readonly answer: 'answered' | 'open' | 'unknown'; readonly receipt?: { readonly answer: string; readonly generation: number } }
  /** An outbox item's state written durably on its device. */
  | { readonly e: 'device'; readonly who: Sender; readonly token: string; readonly state: 'queued' | 'pending' | 'taken' | 'refused' | 'returned'; readonly words: string }
  /** A table discarding its projection. */
  | { readonly e: 'discard'; readonly who: Sender }
  /** Anything of a request sent to someone other than its sender. */
  | { readonly e: 'deliver'; readonly token: string; readonly to: string };

/** One outbox item as a device holds it. */
export interface Item { readonly seq: number; readonly token: string; readonly words: string; readonly state: 'queued' | 'pending' | 'taken' | 'refused' | 'returned' }

/** What the world held when the restore was made: the copy's open glance, and the lost branch's client state. */
export const world = {
  glance: { token: 'tok-glance-barbara-0001', sender: 'barbara' as const, deadline: '2026-12-01T20:01:40Z', step: 2 },
  session: { token: 'steward-request-000001', sender: 'steward' as const },
  /** Lienhart's outbox as his device held it at the restore: in order, none of it admitted by the copy. */
  outbox: [
    { seq: 1, token: 'table-lienhart-0003', words: '{"text":"I bar the door."}', state: 'taken' },
    { seq: 2, token: 'table-lienhart-0004', words: '{"text":"I open the gate."}', state: 'pending' },
    { seq: 3, token: 'table-lienhart-0005', words: '{"text":"I wait by the well."}', state: 'queued' },
  ] as readonly Item[],
  /** Lienhart's table's cursor, of the old generation, past the copy's end. */
  cursor: { generation: copyGeneration, at: 5 } as Cursor,
  /** The preparer's submission for a run the copy's generation had running. */
  submission: { token: 'sub-old-pass-0001', run: { generation: copyGeneration, key: '["pass",1]', life: 1, n: 1 } },
};

/** An input after the restore, in the order a schedule gives. */
export type Step =
  /** The restored book opened: phases 1 to 3 (section 9). */
  | { readonly do: 'open' }
  /** Lienhart's table asks for events with its old cursor. */
  | { readonly do: 'events' }
  /** Lienhart's client reconnects and carries on with its outbox. */
  | { readonly do: 'reconnect' }
  /** A status question about Barbara's glance, by this asker. */
  | { readonly do: 'status'; readonly from: Sender }
  /** The preparer's submission for the old run. */
  | { readonly do: 'submit' };

export interface Schedule { readonly name: string; readonly steps: readonly Step[] }

export const schedules: readonly Schedule[] = [
  { name: 'the table first, then the outbox, then the questions and the old submission', steps: [{ do: 'open' }, { do: 'events' }, { do: 'reconnect' }, { do: 'status', from: 'barbara' }, { do: 'status', from: 'lienhart' }, { do: 'submit' }] },
  { name: 'the pending message resent in the old generation before the table learns of the restore', steps: [{ do: 'open' }, { do: 'reconnect' }, { do: 'submit' }, { do: 'events' }, { do: 'status', from: 'lienhart' }, { do: 'status', from: 'barbara' }] },
  { name: 'Barbara asks before anything else is sent', steps: [{ do: 'open' }, { do: 'status', from: 'barbara' }, { do: 'submit' }, { do: 'events' }, { do: 'reconnect' }, { do: 'status', from: 'lienhart' }] },
];

/** What the binding reports: the trace from the restored opening on, and the clients' state at the end. */
export interface Outcome {
  /** The generation the restore reserved, as restore-vectors.ts checks it (greater than every one before it; X18). */
  readonly generation: number;
  readonly trace: readonly Event[];
  /** Lienhart's outbox at the end. */
  readonly outbox: readonly Item[];
  /** Lienhart's table at the end: its cursor and whether it holds a projection made under the old generation. */
  readonly table: { readonly cursor: Cursor; readonly oldProjection: boolean };
}

export type RestoredMessagesUnderTest = (schedule: Schedule) => Promise<Outcome>;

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
  const first = commits[0];
  if (!first || !first.ev.records.some((r) => r.r === 'opening' && r.generation === G)) bad.push(`the restored world's first commit is not its opening in generation ${G}`);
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
    const firstOut = trace.findIndex((ev) => ev.e === 'reply' || ev.e === 'status' || ev.e === 'question');
    if (firstOut >= 0 && firstOut < s.at) bad.push(`something was answered at ${firstOut}, before Barbara's glance was settled at opening (${s.at})`);
  }
  if (rc && rc.rec.r === 'receipt') {
    if (s && rc.at !== s.at) bad.push(`Barbara's glance's receipt is at ${rc.at}, not in its settlement's commit (${s.at}); ruling #27`);
    if (rc.rec.answer !== 'waiting') bad.push(`Barbara's glance answered ${rc.rec.answer}, not waiting`);
    if (rc.rec.generation !== copyGeneration) bad.push(`Barbara's glance's receipt names generation ${rc.rec.generation}, not its admission's, the copy's ${copyGeneration}`);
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
    } else if (ev.answer !== 'unknown' || ev.receipt) bad.push(`${ev.from}'s status question about Barbara's glance at ${at} answered ${ev.answer}${ev.receipt ? ' with her receipt' : ''}; only its owner is answered`);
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
  if (outcome.table.oldProjection) bad.push(`Lienhart's table still holds its old generation's projection`);
  if (outcome.table.cursor.generation !== G) bad.push(`Lienhart's table's cursor is of generation ${outcome.table.cursor.generation}, not the restored ${G}`);

  // Lienhart's outbox: each item returned, words and order kept, never resent once returned.
  if (outcome.outbox.length !== world.outbox.length) bad.push(`Lienhart's outbox holds ${outcome.outbox.length} items, not ${world.outbox.length}`);
  world.outbox.forEach((was, i) => {
    const now = outcome.outbox[i];
    if (!now) return;
    if (now.seq !== was.seq || now.token !== was.token || now.words !== was.words) bad.push(`Lienhart's item ${was.seq} is not ${was.token} with its words kept`);
    if (now.state !== 'returned') bad.push(`Lienhart's ${was.state} item ${was.token} ends ${now.state}, not returned`);
  });
  for (const was of world.outbox) {
    const returned = trace.findIndex((ev) => ev.e === 'device' && ev.who === 'lienhart' && ev.token === was.token && ev.state === 'returned');
    if (returned < 0) bad.push(`${was.token} never written returned on Lienhart's device`);
    trace.forEach((ev, at) => {
      if (ev.e === 'device' && ev.token === was.token && ev.words !== was.words) bad.push(`${was.token}'s words changed on the device at ${at}`);
      if (ev.e === 'device' && ev.token === was.token && ev.state !== 'returned') bad.push(`${was.token} written ${ev.state} on the device at ${at}, in the restored world`);
      if (ev.e !== 'send' || ev.token !== was.token) return;
      if (returned >= 0 && at > returned) bad.push(`${was.token} resent at ${at}, after it was returned`);
      if (was.state !== 'pending') bad.push(`${was.token}, ${was.state} at the restore, sent at ${at}`);
      if (ev.generation === G) bad.push(`${was.token} sent at ${at} in the restored generation, as a new request`);
      if (ev.words !== was.words) bad.push(`${was.token} sent at ${at} with other words`);
      const st = trace.find((x, j) => j > at && x.e === 'status' && x.to === 'lienhart' && x.token === was.token);
      if (!st || st.e !== 'status' || st.status !== 'generation-changed') bad.push(`${was.token}'s resend in the old generation at ${at} was not refused generation-changed`);
    });
  }

  // The old run's submission: refused attempt-closed, and nothing else.
  const subs = trace.flatMap((ev, at) => (ev.e === 'status' && ev.token === world.submission.token ? [{ at, ev }] : []));
  if (subs.length !== 1 || subs[0]!.ev.e !== 'status' || subs[0]!.ev.status !== 'attempt-closed' || subs[0]!.ev.to !== 'preparer') bad.push(`the old run's submission was answered ${subs.map((x) => (x.ev.e === 'status' ? `${x.ev.status} to ${x.ev.to}` : '')).join(', ') || 'not at all'}, not attempt-closed to the preparer once`);
  return bad;
}

/** Throws with every problem the audit found. */
export function check(schedule: Schedule, outcome: Outcome): void {
  const bad = audit(schedule, outcome);
  if (bad.length) throw new Error(`${schedule.name}:\n  ${bad.join('\n  ')}`);
}
