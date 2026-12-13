// R, part 1: the reference for a request's life under faults. Part 8, section 12 (*The schedule*, *R*, *G*),
// section 5 (*Claim, admission, receipt*; *Resends, and what is not an answer*; *A status question*), section 3
// (*The faults G9 covers*; *Written means durable*) and section 9's three phases as far as they touch a request
// (phase 1's administrative opening commit; phase 2 finishing an open request's step). Written from the
// specification, never from the engine or its stored outputs (M1.23o).
//
// A schedule fixes, before the run, every input in order (each send or resend of a request, each status question,
// each change of the world a scripted adjudication reads) and the fault. R plays it and gives the store (commits of
// entries and ledger records), every reply and status, and the transport trace. G1, G2, G4 and G5 are then judged
// over R's own runs (`judge`): a reference that breaks G is wrong, whatever the engine does (section 12, *R*).
//
// Deliberately small. One generation (generation changes, restores and `generation-changed` are M1.18of's and
// part 4's), one engine life per fault, no waits (part 2), no preparer, no steward's notices, no streams. The game's
// own adjudication is the schedule's: a message is well formed or `malformed` as the relay classified it (Part 1,
// section 5); a release is granted or refused as the world the schedule sets says. Shapes are this reference's
// own abstract forms (kinds, tokens, positions); binding them to the engine's canonical bytes, `written` and
// `prev` is the harness's (M1.24oh, M1.25o), which compares by `compare` below.
import { createHash } from 'node:crypto';

export type Operation = 'message' | 'act' | 'release';
export interface Request {
  readonly token: string;
  /** The sender as its credential authenticates it. */
  readonly sender: string;
  readonly operation: Operation;
  readonly payload: string;
  /** A message the relay classified malformed (refused in the ledger alone, B20; ruling #29). */
  readonly malformed?: boolean;
}

export type Input =
  /** The sender sends (or resends) the request. `lose` loses the request on its way in, or its reply on its way back. */
  | { readonly do: 'send'; readonly request: Request; readonly lose?: 'request' | 'reply' }
  | { readonly do: 'ask'; readonly sender: string; readonly token: string }
  /** The scripted world a steward's release reads: whether a release would now be granted. */
  | { readonly do: 'world'; readonly releasable: boolean };

/** A fault at one boundary of the clean run's trace (section 13): the `commit`th store call. */
export type Fault =
  | { readonly commit: number; readonly kind: 'killed'; readonly moment: 'before' | 'in the store' | 'reported'; readonly present?: boolean }
  | { readonly commit: number; readonly kind: 'write failed' };

export interface Schedule { readonly name: string; readonly inputs: readonly Input[] }

export interface Entry { readonly seq: number; readonly kind: string; readonly token?: string }
export type Record =
  | { readonly kind: 'admission'; readonly token: string; readonly sender: string; readonly generation: 1; readonly operation: Operation; readonly digest: string; readonly payload: string }
  | { readonly kind: 'receipt'; readonly token: string; readonly generation: 1; readonly answer: 'wrote' | 'operational' | 'refused'; readonly batches: readonly number[]; readonly reply: string }
  | { readonly kind: 'opening'; readonly life: number };
export interface Commit { readonly n: number; readonly entries: readonly Entry[]; readonly records: readonly Record[] }

/** What the transport carries out of the engine, in order. `delivered` is false for a message the fault lost. */
export interface Sent { readonly to: string; readonly token: string; readonly what: 'reply' | 'status'; readonly content: string; readonly delivered: boolean }

export interface Run {
  readonly store: readonly Commit[];
  readonly trace: readonly Sent[];
  /** The store as the fault left it (a commit in the store present or absent), and at the end of phase 1. */
  readonly atFault?: readonly Commit[];
  readonly afterPhase1?: readonly Commit[];
}

/** A broken reference, standing for section 13's broken engines: X1 replies before durability; X2 keeps no receipt
 * for an answer that writes nothing and answers a resent token from the world as it now stands. */
export type Broken = 'X1' | 'X2';

function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as { [k: string]: unknown };
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}
/** SHA-256 of the canonical object `{operation, payload}` (section 5). */
export function digest(operation: Operation, payload: string): string {
  return createHash('sha256').update(canon({ operation, payload })).digest('hex');
}

class Killed extends Error {}

/** Plays a schedule, with at most one fault, and gives the store, the trace and the store at the fault. */
export function reference(schedule: Schedule, fault?: Fault, broken?: Broken): Run {
  const store: Commit[] = [];
  const trace: Sent[] = [];
  let calls = 0;
  let life = 0;
  let releasable = false;
  let atFault: Commit[] | undefined;
  let afterPhase1: Commit[] | undefined;
  /** Replies the sender has received, by token: the party's own durable knowledge, which drives its retries. */
  const answered = new Set<string>();
  /** The request being served when a store call fails, if any (phase 2's finishing serves none). */
  let inFlight: Request | undefined;
  const sentBy = new Map<string, Request>();

  const records = () => store.flatMap((c) => c.records);
  const admission = (t: string) => records().find((r) => r.kind === 'admission' && r.token === t) as Extract<Record, { kind: 'admission' }> | undefined;
  const receipt = (t: string) => records().find((r) => r.kind === 'receipt' && r.token === t) as Extract<Record, { kind: 'receipt' }> | undefined;
  const lastSeq = () => store.flatMap((c) => c.entries).reduce((m, e) => Math.max(m, e.seq), 0);
  const render = (rc: Extract<Record, { kind: 'receipt' }>) => canon({ answer: rc.answer, batches: rc.batches, reply: rc.reply });

  /** One store call. Nothing about it leaves the engine before it returns (section 3, *Written means durable*). */
  function commit(entries: readonly Omit<Entry, 'seq'>[], recs: readonly Record[], then?: () => void): Commit {
    calls += 1;
    const seq0 = lastSeq();
    const c: Commit = { n: (store.at(-1)?.n ?? 0) + 1, entries: entries.map((e, i) => ({ ...e, seq: seq0 + i + 1 })), records: recs };
    if (broken === 'X1' && then) then(); // X1: the reply leaves before the store reports the commit durable
    if (fault && fault.commit === calls) {
      if (fault.kind === 'write failed') { atFault = store.slice(); throw new WriteFailed(); }
      if (fault.moment === 'reported' || (fault.moment === 'in the store' && fault.present)) store.push(c);
      atFault = store.slice();
      throw new Killed();
    }
    store.push(c);
    if (broken !== 'X1' && then) then();
    return c;
  }

  function send(to: string, token: string, what: Sent['what'], content: string, lost: boolean) {
    trace.push({ to, token, what, content, delivered: !lost });
    if (!lost && what === 'reply') answered.add(token);
  }

  /** Phase 1's administrative opening commit, then phase 2: each open request's step finished (section 9). */
  function open() {
    life += 1;
    commit([], [{ kind: 'opening', life }]);
    afterPhase1 = store.slice();
    for (const r of records()) {
      if (r.kind !== 'admission' || receipt(r.token)) continue;
      // Only an act is ever open here: its admission and first batch were committed, its step's was not.
      const first = store.flatMap((c) => c.entries).find((e) => e.token === r.token && e.kind === 'act')!.seq;
      commit([{ kind: 'step', token: r.token }], [{ kind: 'receipt', token: r.token, generation: 1, answer: 'wrote', batches: [first, lastSeq() + 1], reply: 'stop completed' }]);
    }
  }

  function serve(rq: Request, lose: 'request' | 'reply' | undefined) {
    if (lose === 'request') return;
    inFlight = rq;
    const lost = lose === 'reply';
    const ad = admission(rq.token);
    if (ad) {
      // Checked in order: the token against its admission, then the answer from its receipt (section 5, *Resends*).
      if (ad.sender !== rq.sender) return send(rq.sender, rq.token, 'status', 'token-foreign', lost);
      if (ad.operation !== rq.operation || ad.digest !== digest(rq.operation, rq.payload)) return send(rq.sender, rq.token, 'status', 'token-mismatch', lost);
      const rc = receipt(rq.token)!; // nothing stays open between inputs: opening finished it
      return send(rq.sender, rq.token, 'reply', render(rc), lost);
    }
    const adm: Record = { kind: 'admission', token: rq.token, sender: rq.sender, generation: 1, operation: rq.operation, digest: digest(rq.operation, rq.payload), payload: rq.payload };
    const reply = (rc: Extract<Record, { kind: 'receipt' }>) => () => send(rq.sender, rq.token, 'reply', render(rc), lost);
    if (rq.operation === 'message' && rq.malformed) {
      const rc = { kind: 'receipt', token: rq.token, generation: 1, answer: 'refused', batches: [], reply: 'quotation-malformed' } as const;
      commit([], [adm, rc], reply(rc));
      return;
    }
    if (rq.operation === 'message') {
      const seq = lastSeq() + 1;
      const rc = { kind: 'receipt', token: rq.token, generation: 1, answer: 'wrote', batches: [seq], reply: 'said' } as const;
      commit([{ kind: 'said', token: rq.token }], [adm, rc], reply(rc));
      return;
    }
    if (rq.operation === 'act') {
      // B1 then B9: the admission with the act's batch, then the step's batch with the receipt naming both.
      const first = lastSeq() + 1;
      commit([{ kind: 'act', token: rq.token }], [adm]);
      const rc = { kind: 'receipt', token: rq.token, generation: 1, answer: 'wrote', batches: [first, first + 1], reply: 'stop completed' } as const;
      commit([{ kind: 'step', token: rq.token }], [rc], reply(rc));
      return;
    }
    const rc = releasable
      ? ({ kind: 'receipt', token: rq.token, generation: 1, answer: 'operational', batches: [], reply: 'granted' } as const)
      : ({ kind: 'receipt', token: rq.token, generation: 1, answer: 'refused', batches: [], reply: 'release-pending' } as const);
    if (broken === 'X2' && rc.answer === 'refused') {
      // X2: an answer that writes nothing keeps no receipt (and so no admission either): a resend is taken afresh.
      return send(rq.sender, rq.token, 'reply', render(rc), lost);
    }
    commit([], [adm, rc], reply(rc));
  }

  function deliver(input: Input) {
    if (input.do === 'world') { releasable = input.releasable; return; }
    if (input.do === 'ask') {
      // A status question writes nothing; it can't name another sender (section 5, *A status question*).
      const ad = admission(input.token);
      const rc = ad && ad.sender === input.sender ? receipt(input.token) : undefined;
      const content = !ad || ad.sender !== input.sender ? 'unknown' : rc ? `answered ${render(rc)}` : 'open';
      return send(input.sender, input.token, 'status', content, false);
    }
    // The party's outbox keeps each token's first form: its retries resend exactly that (a foreign or mismatched reuse is not its).
    if (!sentBy.has(input.request.token)) sentBy.set(input.request.token, input.request);
    serve(input.request, input.lose);
  }

  /** On a fault, the engine opens again and each sender whose request had no reply resends it at once, in the
   * order it first sent them, before the schedule's next input (the parties' retry policy, fixed with the schedule). */
  function recover() {
    try {
      open();
    } catch (e) { if (!(e instanceof Killed || e instanceof WriteFailed)) throw e; }
    for (const [t, rq] of sentBy) if (!answered.has(t)) guarded(() => serve(rq, undefined));
  }
  function guarded(f: () => void) {
    inFlight = undefined;
    try { f(); } catch (e) {
      if (e instanceof WriteFailed) {
        // The engine survives a write it knows committed nothing: `engine-fault`, a status, then it opens again.
        const rq = inFlight as Request | undefined; // set by serve, inside f
        if (rq) send(rq.sender, rq.token, 'status', 'engine-fault', false);
        recover();
      } else if (e instanceof Killed) recover();
      else throw e;
    }
  }

  guarded(() => open());
  for (const input of schedule.inputs) guarded(() => deliver(input));
  // The drain: every party retries every token it holds no reply for (G4's precondition).
  for (const [t, rq] of sentBy) if (!answered.has(t)) guarded(() => serve(rq, undefined));
  return { store, trace, ...(atFault ? { atFault } : {}), ...(afterPhase1 && atFault ? { afterPhase1 } : {}) };
}

class WriteFailed extends Error {}

/** The store calls of a schedule's clean run: the boundaries the matrix faults. */
export function storeCalls(schedule: Schedule): number {
  return reference(schedule).store.length;
}

/** Every fault that can fall at each store boundary of the clean run (section 3's table, as far as a store call). */
export function faults(schedule: Schedule): Fault[] {
  const out: Fault[] = [];
  for (let k = 2; k <= storeCalls(schedule); k += 1) {
    out.push({ commit: k, kind: 'killed', moment: 'before' });
    out.push({ commit: k, kind: 'killed', moment: 'in the store', present: true });
    out.push({ commit: k, kind: 'killed', moment: 'in the store', present: false });
    out.push({ commit: k, kind: 'killed', moment: 'reported' });
    out.push({ commit: k, kind: 'write failed' });
  }
  return out;
}

const strip = (s: readonly Commit[]) => s.filter((c) => c.records.some((r) => r.kind !== 'opening') || c.entries.length > 0).map((c) => ({ entries: c.entries.map((e) => ({ kind: e.kind, token: e.token })), records: c.records.filter((r) => r.kind !== 'opening') }));

/** G1, G2, G4 and G5 over a faulted run, against the clean run of the same schedule. Returns each breach. */
export function judge(clean: Run, faulted: Run): string[] {
  const out: string[] = [];
  const recs = faulted.store.flatMap((c) => c.records);
  const rc = (t: string) => recs.find((r) => r.kind === 'receipt' && r.token === t) as Extract<Record, { kind: 'receipt' }> | undefined;
  // G1: at the end of phase 1 the store is exactly the store at the fault plus one opening commit, holding only it.
  if (faulted.atFault && faulted.afterPhase1) {
    const extra = faulted.afterPhase1.slice(faulted.atFault.length);
    if (canon(faulted.afterPhase1.slice(0, faulted.atFault.length)) !== canon(faulted.atFault)) out.push('G1: the durable history was changed');
    if (extra.length !== 1 || extra[0]!.entries.length !== 0 || extra[0]!.records.some((r) => r.kind !== 'opening')) out.push('G1: phase 1 wrote more than one administrative opening commit');
  }
  // G2: no receipt durable before the fault changes; every reply to a token is rendered from its receipt.
  for (const r of (faulted.atFault ?? []).flatMap((c) => c.records)) if (r.kind === 'receipt' && canon(rc(r.token)) !== canon(r)) out.push(`G2: ${r.token}'s receipt changed`);
  const replies = new Map<string, string>();
  for (const s of faulted.trace.filter((x) => x.what === 'reply')) {
    const r = rc(s.token);
    if (!r || canon({ answer: r.answer, batches: r.batches, reply: r.reply }) !== s.content) out.push(`G2: a reply to ${s.token} not rendered from its receipt`);
    if (replies.has(s.token) && replies.get(s.token) !== s.content) out.push(`G2: ${s.token} answered two ways`);
    replies.set(s.token, s.content);
  }
  // G4: at most one admission and one receipt per token; one owner per batch; after the drain every admitted request
  // answered and every sender given a reply it received.
  const count = (kind: string, t: string) => recs.filter((r) => r.kind === kind && 'token' in r && r.token === t).length;
  const tokens = new Set(recs.flatMap((r) => ('token' in r ? [r.token] : [])));
  for (const t of tokens) {
    if (count('admission', t) !== 1) out.push(`G4: ${t} admitted ${count('admission', t)} times`);
    if (count('receipt', t) !== 1) out.push(`G4: ${t} has ${count('receipt', t)} receipts`);
  }
  // Each receipt names exactly the batches whose first entry carries its token (section 5; opening's check).
  const entries = faulted.store.flatMap((c) => c.entries.slice(0, 1));
  for (const r of recs) if (r.kind === 'receipt' && canon(r.batches) !== canon(entries.filter((e) => e.token === r.token).map((e) => e.seq)))
    out.push(`G4: ${r.token}'s receipt doesn't name exactly its batches`);
  for (const t of new Set(clean.trace.filter((s) => s.what === 'reply').map((s) => s.token)))
    if (!faulted.trace.some((s) => s.token === t && s.what === 'reply' && s.delivered)) out.push(`G4: ${t} never answered`);
  // G5: no race is reopened by these schedules (one sender at a time, retries before the next input), so the book and
  // the request records are the clean run's, the opening commits aside.
  if (canon(strip(faulted.store)) !== canon(strip(clean.store))) out.push('G5: the book or the request records differ from the clean run');
  return out;
}

/** R's comparison (section 12, *R*): the store, and the transport trace as messages with their content. */
export function compare(expected: Run, actual: Run): string[] {
  const out: string[] = [];
  if (canon(actual.store) !== canon(expected.store)) out.push('store');
  if (canon(actual.trace) !== canon(expected.trace)) out.push('trace');
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// R, part 2 (M1.23ob): waits, glances and the writer's order. Part 8, section 5 (*Waits*; *A status question*),
// section 8 (*What becomes eligible, and when*; *Which is taken next*; *While a `next` is in progress*), section 9's
// phase 2, step 5 (the open `next` first), case P8-L7, and the designer's rulings #22 (section 30: ties) and #27
// (section 31: a glance's settlement is its receipt, in one commit; a *waiting* receipt refers to its own wait's step).
// Part 6, section 7: a glance's `ask` waits up to ninety seconds for its one finding; the first `ask` writes the
// *waiting* step (B10), a fresh `ask` of an occasion still waiting opens its own wait with its admission alone, and
// once the finding has committed a fresh `ask` gets the occasion's latest step, *replayed*.
//
// Time. The schedule is played on the harness's instants, whole seconds from 0. The operational clock reads the
// instant plus every clock step scheduled so far (a step is the platform's: it applies while the engine is down too).
// A wait's deadline is the operational time its opening commit is handed to the store, plus ninety. A timer becomes
// eligible at the first instant the clock reaches its deadline, and stops being eligible if the clock is stepped back
// below it before it is committed. A delivery is eligible at the instant it arrives while the engine listens; one
// scheduled while the engine is down arrives, in scheduled order, when it listens again. The writer, when free, takes
// the eligible item that became eligible first; at one instant timers before deliveries, timers by their wait's
// position, deliveries in the order handed over (section 8; owed occasions, which go first, are part 3's runs). A
// commit handed to the store keeps the writer busy for its `latency` (the schedule's) and is never overtaken: what it
// settles is settled when it is begun. A request whose token is already claimed (admitted, or delivered and queued),
// and a status question, are answered at once by reading, never by the writer (section 5: checked against the claim
// at once; an exact match waits for its answer).
//
// Readings, each from the text cited: a status question about an open request is held and answered *answered* once
// its receipt commits ("the question waits for the answer"); it is lost, unanswered, with the engine's memory if the
// engine dies first. A preparer's finding is a submission the writer accepts (Part 6, section 13), here the schedule's
// input; its run, packet and attempts are part 3's (M1.23oc). A `next` here is one whose run ends at a search's end
// (Part 2, section 6, A34): its head (B5, with its admission), its run's batch ending at the *waiting* step with the
// wait it opens, then, in a commit after the one that settles that wait, its end (B8) referring to the finding or to
// the *waiting* step, with its receipt. While it is in progress the writer takes only the finding's submission for its
// occasion and its wait's timer (and the administrative opening); everything else stays eligible but held.
// After a fault each party resends, at the instant the engine listens and before the inputs held for it, every request
// it holds no reply for, in the order it first sent them; at the schedule's `until` every party does so once more (the
// drain). Up to two faults per run, the second normally in the first's recovery (R, part 5: M1.23oe); the restored
// world is M1.18of's.
//
// A second fault (M1.23oe). Each fault is counted in the run it falls in: the `commit`th store call of the faulted run,
// the engine killed at an instant while it listens, before anything happens at it, or killed just after any observed
// boundary (a kill while it is already down is no fault, and never falls). The run records every boundary it observes,
// in its real order (`WBoundary`): each arrival, each message handed to the transport, each slow store call begun, each
// store call reported (the reopening's opening included) and each deadline reached, so a fault can fall between two
// replies sent at one instant, or after a status question arrives (M1.23oe-r0-F1). A kill planned at a slow call's
// report falls when the call completes.
// The recovery from the first fault runs from the moment it falls until what it interrupted has been taken up again:
// the engine listens, its phase 1 and phase 2 are done, every request resent or held for it is taken, nothing is in the
// store or in progress, and every wait open at the fault is settled (the race the fault reopened is resolved). A clock
// step while the engine is down is the schedule's input like any other (`steppedWhileDown`).
export type WaitOp = 'ask' | 'next' | 'message' | 'submission';
export type TimedInput =
  /** The narrator's `ask` of an examination's occasion: a glance (Part 6, section 7). */
  | { readonly at: number; readonly do: 'ask'; readonly token: string; readonly sender: string; readonly occasion: string; readonly lose?: 'reply' }
  /** A `next` whose run ends at the occasion's search's end. */
  | { readonly at: number; readonly do: 'next'; readonly token: string; readonly sender: string; readonly occasion: string; readonly lose?: 'reply' }
  /** The preparer's submission bearing the occasion's finding, accepted by the writer's checks. */
  | { readonly at: number; readonly do: 'find'; readonly token: string; readonly occasion: string; readonly latency?: number }
  /** Unrelated play: a player's said message, answered by its own receipt (B1). */
  | { readonly at: number; readonly do: 'say'; readonly token: string; readonly sender: string; readonly latency?: number }
  | { readonly at: number; readonly do: 'status'; readonly sender: string; readonly token: string }
  /** The operational clock stepped by `by` seconds (negative: back). */
  | { readonly at: number; readonly do: 'clock'; readonly by: number };
export interface TimedSchedule { readonly name: string; readonly inputs: readonly TimedInput[]; readonly until: number }

/** A fault at the `commit`th store call, or the engine killed at an instant (a time boundary). `down` defaults to 30. */
export type TimedFault =
  | { readonly commit: number; readonly kind: 'killed'; readonly moment: 'before' | 'in the store' | 'reported'; readonly present?: boolean; readonly down?: number }
  | { readonly commit: number; readonly kind: 'write failed' }
  /** Killed at an instant, before anything happens at it; `present` says whether a store call then outstanding is
   * durable (unreported) or absent. */
  | { readonly at: number; readonly kind: 'killed at'; readonly down?: number; readonly present?: boolean }
  /** Killed just after the `boundary`th observed boundary of the faulted run (`WBoundary`), before the next: between
   * two sends at one instant, after an arrival, after a deadline is reached, after a slow call is begun (M1.23oe-r0-F1). */
  | { readonly boundary: number; readonly kind: 'killed after'; readonly down?: number; readonly present?: boolean };

/** One observed boundary of a timed run, in its real order (section 13, *Coverage*): a request or status question
 * arriving while the engine listens, a message handed to the transport, a slow store call begun, a store call reported
 * (an opening's included), a timer reaching its deadline. `pending` says whether a store call is outstanding after it. */
export interface WBoundary { readonly i: number; readonly t: number; readonly what: 'arrival' | 'send' | 'begun' | 'stored' | 'deadline'; readonly token?: string; readonly pending: boolean }

export interface WEntry { readonly seq: number; readonly kind: 'waiting' | 'found' | 'said' | 'head' | 'end'; readonly token: string; readonly occasion?: string; readonly refers?: number }
export type WRecord =
  | { readonly kind: 'admission'; readonly token: string; readonly sender: string; readonly operation: WaitOp; readonly digest: string; readonly payload: string }
  | { readonly kind: 'wait'; readonly token: string; readonly occasion: string; readonly deadline: number; readonly step: number }
  | { readonly kind: 'settled'; readonly token: string; readonly how: 'found' | 'waiting' }
  | { readonly kind: 'receipt'; readonly token: string; readonly answer: 'wrote' | 'found' | 'waiting' | 'replayed'; readonly batches: readonly number[]; readonly refers: readonly number[]; readonly reply: string }
  | { readonly kind: 'opening'; readonly life: number };
/** A commit, with `at`, the instant its store call completed (was durable and reported, or durable at the fault). */
export interface WCommit { readonly n: number; readonly at: number; readonly entries: readonly WEntry[]; readonly records: readonly WRecord[] }
export interface WSent { readonly at: number; readonly to: string; readonly token: string; readonly what: 'reply' | 'status'; readonly content: string; readonly delivered: boolean }
export interface WRun {
  readonly store: readonly WCommit[];
  readonly trace: readonly WSent[];
  /** The first fault's store, and the store at the end of the phase 1 that followed it, if one ended. */
  readonly atFault?: readonly WCommit[];
  readonly afterPhase1?: readonly WCommit[];
  /** The instants the engine stopped listening at the first fault and listened again. */
  readonly down?: readonly [number, number];
  /** Every fault that fell, in order: the store at it, at the end of the phase 1 that followed it (if one ended), and
   * the instants the engine stopped listening and listened again. */
  readonly faults?: readonly { readonly atFault: readonly WCommit[]; readonly afterPhase1?: readonly WCommit[]; readonly down: readonly [number, number]; readonly at?: WAt }[];
  /** The first fault's recovery: store calls and instant where it began (the fault's own) and where it ended. */
  readonly recovery?: { readonly from: WAt; readonly to: WAt };
  /** Every boundary observed, in order. */
  readonly boundaries?: readonly WBoundary[];
}
/** A point in a timed run: the store calls made so far, the instant and the boundaries observed so far. */
export interface WAt { readonly calls: number; readonly t: number; readonly b?: number }
/** Broken references, for the judge's and the comparison's teeth: `begun-order` orders a delivery by when it is
 * begun, not when it became eligible; `no-hold` lets unrelated play in while a `next` is in progress; `receipt-apart`
 * commits a glance's receipt after its settlement (damage under ruling #27). */
export type WBroken = 'begun-order' | 'no-hold' | 'receipt-apart';

type Adm = Extract<WRecord, { kind: 'admission' }>;
type Rc = Extract<WRecord, { kind: 'receipt' }>;
type Wt = Extract<WRecord, { kind: 'wait' }>;
type St = Extract<WRecord, { kind: 'settled' }>;
type Req = Exclude<TimedInput, { do: 'status' } | { do: 'clock' }>;
interface Item { readonly kind: 'timer' | 'delivery'; readonly eligibleAt: number; readonly order: number; readonly req?: Req; readonly wait?: string }

const opOf = (r: Req): WaitOp => (r.do === 'ask' ? 'ask' : r.do === 'next' ? 'next' : r.do === 'say' ? 'message' : 'submission');
const senderOf = (r: Req): string => (r.do === 'find' ? 'preparer' : r.sender);
const payloadOf = (r: Req): string => (r.do === 'say' ? r.token : r.occasion);
const digestOf = (r: Req): string => createHash('sha256').update(canon({ operation: opOf(r), payload: payloadOf(r) })).digest('hex');
export const renderW = (rc: Rc): string => canon({ answer: rc.answer, batches: rc.batches, refers: rc.refers, reply: rc.reply });

/** Plays a timed schedule with up to two faults, and gives the store, the trace and the store at each fault. */
export function waitsReference(schedule: TimedSchedule, fault?: TimedFault | readonly TimedFault[], broken?: WBroken): WRun {
  const store: WCommit[] = [];
  const trace: WSent[] = [];
  let calls = 0, life = 0, offset = 0, order = 0, busyUntil = 0;
  const planned: readonly TimedFault[] = fault === undefined ? [] : Array.isArray(fault) ? fault : [fault as TimedFault];
  const done = new Set<TimedFault>();
  let falling: TimedFault | undefined; // the fault now falling, for its downtime
  let upAt: number | undefined;
  const fell: { atFault: WCommit[]; afterPhase1?: WCommit[]; down: [number, number]; at: WAt }[] = [];
  let recovery: { from: WAt; to?: WAt; open: string[] } | undefined;
  const boundaries: WBoundary[] = [];
  /** The fault falls now, with the store as it leaves it. */
  const fall = (f: TimedFault, t: number) => {
    done.add(f);
    falling = f;
    const at = { calls, t, b: boundaries.length };
    fell.push({ atFault: store.slice(), down: [t, t], at });
    recovery ??= { from: at, open: openWaits().map((w) => w.token) };
  };
  /** A boundary observed at `t`; a fault planned just after it falls there (a store call outstanding is durable but
   * unreported, or absent, as the fault says). */
  const mark = (what: WBoundary['what'], t: number, token?: string) => {
    boundaries.push({ i: boundaries.length + 1, t, what, ...(token === undefined ? {} : { token }), pending: !!pending });
    const f = planned.find((x) => !done.has(x) && 'boundary' in x && x.boundary === boundaries.length) as Extract<TimedFault, { boundary: number }> | undefined;
    if (!f) return;
    if (pending && f.present) store.push({ ...pending.c, at: t });
    fall(f, t);
    throw new Killed();
  };
  let queue: Item[] = [];
  const timers = new Map<string, number>(); // an open wait's token -> the instant its timer became eligible
  let joins = new Map<string, { to: string; lost: boolean }[]>(); // in memory: lost with the engine
  let held: { to: string; token: string }[] = []; // status questions waiting for their request's answer
  let buffered: TimedInput[] = [];
  const answered = new Set<string>();
  const sentBy = new Map<string, Req>();
  let inFlight: Req | undefined;
  let now = 0;
  /** A store call begun and not yet reported (a slow store): it is not in the store, and nothing of it leaves the
   * engine, until it completes; what depends on it waits for its completion (M1.23ob-r0-F1). */
  let pending: { readonly c: WCommit; readonly at: number; readonly after: (at: number) => void; readonly req: Req | undefined; readonly fault?: TimedFault } | undefined;
  /** A kill planned at a slow call's report falls when the call completes, not when it is begun (M1.23oe-r0-F1). */
  let lateReport: TimedFault | undefined;

  const records = () => store.flatMap((c) => c.records);
  const entries = () => store.flatMap((c) => c.entries);
  const admission = (t: string) => records().find((r): r is Adm => r.kind === 'admission' && r.token === t);
  const receipt = (t: string) => records().find((r): r is Rc => r.kind === 'receipt' && r.token === t);
  const waitOf = (t: string) => records().find((r): r is Wt => r.kind === 'wait' && r.token === t);
  const settlement = (t: string) => records().find((r): r is St => r.kind === 'settled' && r.token === t);
  const lastSeq = () => entries().reduce((m, e) => Math.max(m, e.seq), 0);
  const clock = (t: number) => t + offset;
  const findingOf = (occ: string) => entries().find((e) => e.kind === 'found' && e.occasion === occ);
  const stepOf = (occ: string) => entries().find((e) => e.kind === 'waiting' && e.occasion === occ);
  const openWaits = (occ?: string) => records().filter((r): r is Wt => r.kind === 'wait' && !settlement(r.token) && (occ === undefined || r.occasion === occ));
  /** The `next` in progress: admitted with its head, not yet answered. */
  const nextInProgress = () => records().find((r): r is Adm => r.kind === 'admission' && r.operation === 'next' && !receipt(r.token));

  function send(to: string, token: string, what: WSent['what'], content: string, lost: boolean, at: number) {
    trace.push({ at, to, token, what, content, delivered: !lost });
    if (!lost && what === 'reply') answered.add(token);
    mark('send', at, token);
  }
  /** Replies to everyone waiting on a token's receipt, and answers the status questions held for it. */
  function answer(rc: Rc, at: number) {
    for (const j of joins.get(rc.token) ?? []) send(j.to, rc.token, 'reply', renderW(rc), j.lost, at);
    joins.delete(rc.token);
    for (const h of held.filter((x) => x.token === rc.token)) send(h.to, h.token, 'status', `answered ${renderW(rc)}`, false, at);
    held = held.filter((x) => x.token !== rc.token);
  }

  /** One store call. Nothing about it leaves the engine before it returns. */
  function commit(es: readonly Omit<WEntry, 'seq'>[], recs: readonly WRecord[], defer = false): WCommit {
    calls += 1;
    const seq0 = lastSeq();
    const c: WCommit = { n: (store.at(-1)?.n ?? 0) + 1, at: now, entries: es.map((e, i) => ({ ...e, seq: seq0 + i + 1 }) as WEntry), records: recs };
    const f = planned.find((x) => !done.has(x) && 'commit' in x && x.commit === calls) as Extract<TimedFault, { commit: number }> | undefined;
    lateReport = undefined;
    if (f && defer && f.kind === 'killed' && f.moment === 'reported') lateReport = f;
    else if (f) {
      if (f.kind === 'write failed') { fall(f, now); throw new WriteFailed(); }
      if (f.moment === 'reported' || (f.moment === 'in the store' && f.present)) store.push(c);
      fall(f, now);
      throw new Killed();
    }
    if (!defer) {
      store.push(c);
      mark('stored', now);
    }
    return c;
  }
  /** A store call taking `latency` seconds: begun now, durable and reported at `t + latency`, when `after` runs. */
  function commitThen(es: readonly Omit<WEntry, 'seq'>[], recs: readonly WRecord[], latency: number, t: number, after: (at: number) => void) {
    if (latency <= 0) {
      commit(es, recs);
      after(t);
      return;
    }
    const c = commit(es, recs, true);
    pending = { c, at: t + latency, after, req: inFlight, ...(lateReport ? { fault: lateReport } : {}) };
    busyUntil = t + latency;
    mark('begun', t);
  }
  function complete(t: number) {
    const p = pending!;
    pending = undefined;
    now = t;
    store.push({ ...p.c, at: t });
    inFlight = p.req;
    if (p.fault) { fall(p.fault, t); throw new Killed(); }
    mark('stored', t);
    p.after(t);
  }

  function glanceReceipt(w: Wt, how: 'found' | 'waiting', finding: number): Rc {
    const wrote = entries().filter((e) => e.token === w.token).map((e) => e.seq);
    return { kind: 'receipt', token: w.token, answer: how, batches: wrote, refers: [how === 'waiting' ? w.step : finding], reply: how };
  }
  /** Settles the open waits on an occasion (all of them, for a finding; one, for its timer). A glance's settlement is
   * its receipt, in the same commit (ruling #27); a `next`'s is not. */
  function settle(occ: string, how: 'found' | 'waiting', finding: number, only?: string): WRecord[] {
    const out: WRecord[] = [];
    for (const w of openWaits(occ)) {
      if (only !== undefined && w.token !== only) continue;
      out.push({ kind: 'settled', token: w.token, how });
      if (admission(w.token)!.operation === 'ask' && broken !== 'receipt-apart') out.push(glanceReceipt(w, how, finding));
    }
    return out;
  }
  /** `receipt-apart`'s separate commit of each glance receipt its settlement left without one. */
  function brokenReceipts(at: number) {
    if (broken !== 'receipt-apart') return;
    inFlight = undefined;
    for (const r of records()) if (r.kind === 'settled' && admission(r.token)!.operation === 'ask' && !receipt(r.token)) {
      const w = waitOf(r.token)!;
      const rc = glanceReceipt(w, r.how, r.how === 'found' ? findingOf(w.occasion)!.seq : w.step);
      commit([], [rc]);
      answer(rc, at);
    }
  }
  /** The `next` in progress goes on as far as it can: its run to the search's end and its wait, if killed before
   * that (phase 2, step 5); once its wait is settled, its end (B8) with its receipt, in a commit after the settlement. */
  function goOn(at: number) {
    const nx = nextInProgress();
    if (!nx) return;
    inFlight = sentBy.get(nx.token); // a failed write here is the `next`'s own stage: `engine-fault` goes to its sender
    const w = waitOf(nx.token);
    if (!w) {
      commit([{ kind: 'waiting', token: nx.token, occasion: nx.payload }], [{ kind: 'wait', token: nx.token, occasion: nx.payload, deadline: clock(at) + 90, step: lastSeq() + 1 }]);
      return;
    }
    const s = settlement(nx.token);
    if (!s) return;
    const refers = s.how === 'found' ? findingOf(w.occasion)!.seq : w.step;
    const mine = entries().filter((e) => e.token === nx.token).map((e) => e.seq);
    const rc: Rc = { kind: 'receipt', token: nx.token, answer: 'wrote', batches: [...mine, lastSeq() + 1], refers: [refers], reply: `ended ${s.how}` };
    commit([{ kind: 'end', token: nx.token, refers }], [rc]);
    answer(rc, at);
  }

  /** The writer takes one item, at instant `t`. */
  function take(item: Item, t: number) {
    let latency = 0;
    if (item.kind === 'timer') {
      const w = waitOf(item.wait!)!;
      timers.delete(w.token);
      const recs = settle(w.occasion, 'waiting', 0, w.token);
      commit([], recs);
      for (const r of recs) if (r.kind === 'receipt') answer(r, t);
    } else {
      const rq = item.req!;
      inFlight = rq;
      const adm: Adm = { kind: 'admission', token: rq.token, sender: senderOf(rq), operation: opOf(rq), digest: digestOf(rq), payload: payloadOf(rq) };
      if (rq.do === 'say') {
        latency = rq.latency ?? 0;
        const rc: Rc = { kind: 'receipt', token: rq.token, answer: 'wrote', batches: [lastSeq() + 1], refers: [], reply: 'said' };
        commitThen([{ kind: 'said', token: rq.token }], [adm, rc], latency, t, (at) => { answer(rc, at); after(at); });
        busyUntil = t + latency;
        return;
      } else if (rq.do === 'find') {
        latency = rq.latency ?? 0;
        const seq = lastSeq() + 1;
        const rc: Rc = { kind: 'receipt', token: rq.token, answer: 'wrote', batches: [seq], refers: [], reply: 'accepted' };
        const recs = [adm, rc, ...settle(rq.occasion, 'found', seq)];
        commitThen([{ kind: 'found', token: rq.token, occasion: rq.occasion }], recs, latency, t, (at) => {
          for (const r of recs) if (r.kind === 'receipt') answer(r, at);
          after(at);
        });
        busyUntil = t + latency;
        return;
      } else if (rq.do === 'ask') {
        const f = findingOf(rq.occasion), step = stepOf(rq.occasion);
        if (f) {
          const rc: Rc = { kind: 'receipt', token: rq.token, answer: 'replayed', batches: [], refers: [f.seq], reply: 'found' };
          commit([], [adm, rc]);
          answer(rc, t);
        } else if (step) commit([], [adm, { kind: 'wait', token: rq.token, occasion: rq.occasion, deadline: clock(t) + 90, step: step.seq }]);
        else commit([{ kind: 'waiting', token: rq.token, occasion: rq.occasion }], [adm, { kind: 'wait', token: rq.token, occasion: rq.occasion, deadline: clock(t) + 90, step: lastSeq() + 1 }]);
      } else {
        commit([{ kind: 'head', token: rq.token }], [adm]);
      }
    }
    after(t);
    busyUntil = t + latency;
  }
  /** What follows a commit once it is reported: `receipt-apart`'s late receipts, then the `next` in progress. */
  function after(at: number) {
    brokenReceipts(at);
    goOn(at);
  }

  function candidates(): Item[] {
    const nx = broken === 'no-hold' ? undefined : nextInProgress();
    const pos = new Map(records().filter((r): r is Wt => r.kind === 'wait').map((w, i) => [w.token, i] as const));
    const items: Item[] = [...queue, ...[...timers].map(([w, at]) => ({ kind: 'timer' as const, eligibleAt: at, order: pos.get(w)!, wait: w }))];
    // While a `next` is in progress, only what it depends on: its wait's timer and its occasion's finding.
    const allowed = (i: Item) => !nx || (i.kind === 'timer' ? i.wait === nx.token : i.req!.do === 'find' && i.req!.occasion === nx.payload);
    const rank = (i: Item) => (broken === 'begun-order' ? 0 : i.eligibleAt);
    return items.filter(allowed).sort((a, b) => rank(a) - rank(b) || (a.kind === b.kind ? a.order - b.order : a.kind === 'timer' ? -1 : 1));
  }

  /** A request or status question arriving while the engine listens. */
  function arrive(input: TimedInput, t: number) {
    if (input.do === 'clock') return;
    if (input.do !== 'status' && !sentBy.has(input.token)) sentBy.set(input.token, input);
    // The arrival is a boundary of its own: a kill just after it loses what it put in memory (M1.23oe-r0-F1).
    mark('arrival', t, input.token);
    if (input.do === 'status') {
      // A status question writes nothing and can't name another sender (section 5).
      const ad = admission(input.token);
      if (!ad || ad.sender !== input.sender) return send(input.sender, input.token, 'status', 'unknown', false, t);
      const rc = receipt(input.token);
      if (rc) return send(input.sender, input.token, 'status', `answered ${renderW(rc)}`, false, t);
      held.push({ to: input.sender, token: input.token });
      return;
    }
    const sender = senderOf(input);
    const lost = 'lose' in input && input.lose === 'reply';
    const ad = admission(input.token);
    // The claim is the identity first claimed, durable or not yet (queued, or in a store call not yet reported):
    // its sender, operation and digest, never the incoming request's (M1.23ob-r0-F2).
    const queued = queue.find((i) => i.req?.token === input.token)?.req ?? (pending?.req?.token === input.token ? pending.req : undefined);
    const identity = (r: Req) => ({ sender: senderOf(r), operation: opOf(r), digest: digestOf(r) });
    const claimed = ad ?? (queued ? identity(queued) : undefined);
    if (claimed) {
      if (claimed.sender !== sender) return send(sender, input.token, 'status', 'token-foreign', lost, t);
      const mine = identity(input);
      if (claimed.operation !== mine.operation || claimed.digest !== mine.digest) return send(sender, input.token, 'status', 'token-mismatch', lost, t);
      const rc = receipt(input.token);
      if (rc) return send(sender, input.token, 'reply', renderW(rc), lost, t);
      joins.set(input.token, [...(joins.get(input.token) ?? []), { to: sender, lost }]);
      return;
    }
    joins.set(input.token, [{ to: sender, lost }]);
    order += 1;
    queue.push({ kind: 'delivery', eligibleAt: t, order, req: input });
  }

  function goDown(t: number, d: number) {
    upAt = t + d;
    fell.at(-1)!.down = [t, t + d];
    queue = [];
    joins = new Map();
    held = [];
    timers.clear();
    pending = undefined;
    inFlight = undefined;
    busyUntil = 0;
  }
  /** Each party resends every request it holds no reply for, as first composed, in the order first sent. */
  function resendAll(t: number) {
    for (const [tok, rq] of sentBy) if (!answered.has(tok)) arrive({ ...rq, lose: undefined } as TimedInput, t);
  }
  /** Phase 1's administrative opening, phase 2's open `next`, then the parties' resends and the held inputs. */
  function listen(t: number) {
    upAt = undefined;
    life += 1;
    commit([], [{ kind: 'opening', life }]);
    const last = fell.at(-1);
    if (last && !last.afterPhase1) last.afterPhase1 = store.slice();
    // A timer already due becomes eligible at the reopening, as the resent deliveries do (after a failed write too).
    for (const w of openWaits()) if (clock(t) >= w.deadline) { timers.set(w.token, t); mark('deadline', t, w.token); }
    goOn(t);
    resendAll(t);
    // The transport hands each held input over at its own boundary, and holds it no longer once handed over: a kill
    // after one has arrived (and perhaps been answered) leaves only those not yet handed over to be delivered at the
    // next reopening. A status question handed over is gone; a request handed over and unanswered comes again only as
    // its party's resend (M1.23oe-r1-F1).
    while (buffered.length > 0) arrive(buffered.shift()!, t);
  }
  function guard(f: () => void, t: number) {
    inFlight = undefined;
    try { f(); } catch (e) {
      if (e instanceof WriteFailed) {
        // The engine survives a write it knows committed nothing: `engine-fault` to its sender, then it opens again.
        const rq = inFlight as Req | undefined;
        try {
          if (rq) send(senderOf(rq), rq.token, 'status', 'engine-fault', false, t);
        } catch (k) {
          if (!(k instanceof Killed)) throw k;
          goDown(t, (falling as { down?: number }).down ?? 30); // killed just after the `engine-fault` status
          return;
        }
        goDown(t, 0);
        guard(() => listen(t), t);
      } else if (e instanceof Killed) goDown(t, (falling as { down?: number }).down ?? 30);
      else throw e;
    }
  }

  const last = Math.max(schedule.until, ...schedule.inputs.map((i) => i.at));
  guard(() => listen(0), 0);
  for (let t = 0; t <= last + 1000; t += 1) {
    now = t;
    const kill = upAt === undefined ? planned.find((x) => !done.has(x) && 'at' in x && x.at === t) as Extract<TimedFault, { at: number }> | undefined : undefined;
    if (kill) {
      // A store call outstanding at the kill is durable but unreported, or absent: nothing of it was published.
      if (pending && kill.present) store.push({ ...pending.c, at: t });
      fall(kill, t);
      goDown(t, kill.down ?? 30);
    }
    if (upAt !== undefined && t >= upAt) guard(() => listen(t), t);
    if (pending && t >= pending.at && upAt === undefined) guard(() => complete(t), t);
    for (const i of schedule.inputs.filter((x) => x.at === t)) {
      if (i.do === 'clock') offset += i.by;
      else if (upAt !== undefined) buffered.push(i);
      else guard(() => arrive(i, t), t);
    }
    if (t === schedule.until && upAt === undefined) guard(() => resendAll(t), t);
    if (upAt === undefined) guard(() => {
      for (const w of openWaits()) {
        if (clock(t) < w.deadline) timers.delete(w.token);
        else if (!timers.has(w.token)) { timers.set(w.token, t); mark('deadline', t, w.token); }
      }
    }, t);
    while (upAt === undefined && busyUntil <= t) {
      const item = candidates()[0];
      if (!item) break;
      if (item.kind === 'delivery') queue = queue.filter((i) => i !== item);
      else timers.delete(item.wait!);
      guard(() => take(item, t), t);
    }
    // The recovery ends once what the first fault interrupted has been taken up again (see above).
    if (recovery && !recovery.to && upAt === undefined && life > fell.length && queue.length === 0 && !pending && busyUntil <= t && !nextInProgress()
      && recovery.open.every((w) => settlement(w))) recovery.to = { calls, t, b: boundaries.length };
    if (t >= schedule.until && upAt === undefined && queue.length === 0 && openWaits().length === 0 && !nextInProgress() && sentBy.size === [...sentBy.keys()].filter((k) => answered.has(k)).length) break;
  }
  const first = fell[0];
  return {
    store, trace,
    ...(first ? { atFault: first.atFault, ...(first.afterPhase1 ? { afterPhase1: first.afterPhase1 } : {}), down: first.down, faults: fell } : {}),
    ...(recovery ? { recovery: { from: recovery.from, to: recovery.to ?? { calls, t: now, b: boundaries.length } } } : {}),
    boundaries,
  };
}

/** The faults fell, in order: how many. */
export const waitsFired = (r: WRun): number => r.faults?.length ?? 0;

/** Every fault at each store boundary of the clean run, the first opening's included, killed with each downtime. */
export function waitsFaults(schedule: TimedSchedule, downs: readonly number[] = [30, 120]): TimedFault[] {
  const out: TimedFault[] = [];
  const n = waitsReference(schedule).store.length;
  for (let k = 1; k <= n; k += 1) {
    for (const down of downs) {
      out.push({ commit: k, kind: 'killed', moment: 'before', down });
      out.push({ commit: k, kind: 'killed', moment: 'in the store', present: true, down });
      out.push({ commit: k, kind: 'killed', moment: 'in the store', present: false, down });
      out.push({ commit: k, kind: 'killed', moment: 'reported', down });
    }
    out.push({ commit: k, kind: 'write failed' });
  }
  return out;
}

/** The engine killed at each observed boundary of `run` in `[from, to]` (boundary counts) and before anything at each
 * instant in `[t0, t1]` where one falls, each kill with each downtime; where a slow store call is outstanding, its
 * commit present and absent (M1.23oe-r0-F1). Boundaries at an instant are faulted one by one, in their real order. */
function boundaryKills(run: WRun, from: number, to: number, t0: number, t1: number, downs: readonly number[]): TimedFault[] {
  const out: TimedFault[] = [];
  const bs = (run.boundaries ?? []).filter((x) => x.i > from && x.i <= to);
  // Each instant where a boundary falls, and each instant a slow store call spans (its commit then present or absent).
  const all = run.boundaries ?? [];
  const spans = all.flatMap((x, k) => (x.pending && x.i >= from && x.i < to && all[k + 1] ? Array.from({ length: all[k + 1]!.t - x.t }, (_, j) => x.t + j + 1) : []));
  const instants = [...new Set([...bs.map((x) => x.t), ...spans].filter((t) => t >= t0 && t <= t1))].sort((x, y) => x - y);
  for (const at of instants) {
    const outstanding = (run.boundaries ?? []).filter((x) => x.t < at).at(-1)?.pending ?? false;
    for (const down of downs) for (const present of outstanding ? [true, false] : [undefined]) out.push({ at, kind: 'killed at', down, ...(present === undefined ? {} : { present }) });
  }
  for (const x of bs) for (const down of downs) for (const present of x.pending ? [true, false] : [undefined])
    out.push({ boundary: x.i, kind: 'killed after', down, ...(present === undefined ? {} : { present }) });
  return out;
}

/** Every first fault of a timed schedule: every store boundary of the clean run (`waitsFaults`), and the engine killed
 * before anything at each instant where the clean run has a boundary, and just after each of its boundaries. */
export function waitsFirstFaults(schedule: TimedSchedule, downs: readonly number[] = [30, 120]): TimedFault[] {
  const clean = waitsReference(schedule);
  // The first opening (boundary 1, at 0) is faulted as a store call; the instant 0 and its first boundary are not.
  return [...waitsFaults(schedule, downs), ...boundaryKills(clean, 1, Infinity, 1, Infinity, downs)];
}

/** After a single fault, every boundary of the recovery that follows it, faulted once (section 13, *Coverage*), each
 * kill with each downtime: every store call of the recovery, counted in that faulted run (`commit`), every observed
 * boundary of its recovery trace in its real order (`killed after`: arrivals, sends, deadlines, slow calls begun and
 * reported, the reopening's included), and the engine killed before anything at each instant of the recovery where a
 * boundary falls. Never a boundary at or before the first fault, nor while the engine is down (M1.23oe-r0-F1). */
export function recoveryWaitsFaults(schedule: TimedSchedule, first: TimedFault, downs: readonly number[] = [30, 120]): TimedFault[] {
  const run = waitsReference(schedule, first);
  if (!run.recovery || !run.faults) return [];
  const { from, to } = run.recovery;
  const up = run.faults[0]!.down[1];
  const out: TimedFault[] = [];
  for (let k = from.calls + 1; k <= to.calls; k += 1) {
    for (const down of downs) {
      out.push({ commit: k, kind: 'killed', moment: 'before', down });
      out.push({ commit: k, kind: 'killed', moment: 'in the store', present: true, down });
      out.push({ commit: k, kind: 'killed', moment: 'in the store', present: false, down });
      out.push({ commit: k, kind: 'killed', moment: 'reported', down });
    }
    out.push({ commit: k, kind: 'write failed' });
  }
  // A kill before anything at the reopening instant falls while the engine is still down: only later instants.
  out.push(...boundaryKills(run, from.b ?? 0, to.b ?? Infinity, up + 1, to.t, downs));
  return out;
}

/** The schedule with the operational clock stepped by `by` seconds while the engine is down after `run`'s `which`th
 * fault (0: the first, 1: the second) (section 13, *Downtimes and clock steps*): at the instant after the fault falls,
 * or none if it is down for under two seconds. The step changes nothing before it, so the faults fall as in `run`. */
export function steppedWhileDown(schedule: TimedSchedule, run: WRun, by: number, which = 0): TimedSchedule | undefined {
  const [a, b] = run.faults?.[which]?.down ?? [0, 0];
  if (b - a < 2) return undefined;
  const inputs = [...schedule.inputs, { at: a + 1, do: 'clock' as const, by }].sort((x, y) => x.at - y.at);
  return { name: `${schedule.name} stepped ${by > 0 ? '+' : ''}${by} at ${a + 1}`, inputs, until: schedule.until };
}

/** G1, G2, G4 and G5 over a faulted timed run, against the clean run, with the waits' rules (section 5; ruling #27;
 * section 9, step 2's fold, as far as waits) put on its history. Returns each breach. */
export function judgeWaits(clean: WRun, faulted: WRun, schedule: TimedSchedule): string[] {
  const out: string[] = [];
  const recs = faulted.store.flatMap((c) => c.records);
  const where = (pred: (r: WRecord) => boolean) => faulted.store.findIndex((c) => c.records.some(pred));
  const rc = (t: string) => recs.find((r): r is Rc => r.kind === 'receipt' && r.token === t);
  const adm = (t: string) => recs.find((r): r is Adm => r.kind === 'admission' && r.token === t);
  // Every fault that fell, with its store and its down window (M1.23oe: up to two; a run from before carries one).
  const fs = faulted.faults ?? (faulted.atFault ? [{ atFault: faulted.atFault, afterPhase1: faulted.afterPhase1, down: faulted.down ?? [0, -1] as const }] : []);
  const windows = fs.map((f) => f.down);
  // G1, after each fault: the store at the end of its phase 1 is the store at that fault plus one administrative opening
  // commit. A fault that cut a phase 1 short leaves, at the next fault, at most that opening added (present or absent
  // as S4 allows). Every later fault's store, and the final store, keep all that was durable before it.
  // The one opening commit holds exactly one opening record, of a life new to the durable history before it (section 9,
  // step 3): no second record, no old life reused (M1.23oe-r0-F3).
  const lives = (st: readonly WCommit[]) => st.flatMap((c) => c.records.flatMap((r) => (r.kind === 'opening' ? [r.life] : [])));
  const opening = (c: WCommit | undefined, prefix: readonly WCommit[]) => {
    if (!c || c.entries.length !== 0 || c.records.length !== 1) return false;
    const r = c.records[0]!;
    return r.kind === 'opening' && lives(prefix).every((l) => l < r.life);
  };
  let kept: readonly WCommit[] = [];
  fs.forEach((f, i) => {
    if (canon(f.atFault.slice(0, kept.length)) !== canon(kept)) out.push(`G1: fault ${i + 1} found durable history lost or changed`);
    if (f.afterPhase1) {
      const extra = f.afterPhase1.slice(f.atFault.length);
      if (canon(f.afterPhase1.slice(0, f.atFault.length)) !== canon(f.atFault)) out.push(i === 0 ? 'G1: the durable history was changed' : `G1: the durable history was changed after fault ${i + 1}`);
      if (extra.length !== 1 || !opening(extra[0], f.atFault)) out.push(i === 0 ? 'G1: phase 1 wrote more than one administrative opening commit, or not one opening of a new life' : `G1: phase 1 after fault ${i + 1} wrote more than one administrative opening commit, or not one opening of a new life`);
      kept = f.afterPhase1;
      return;
    }
    const next = fs[i + 1];
    if (!next) { out.push(`G1: no opening after fault ${i + 1}`); return; }
    const extra = next.atFault.slice(f.atFault.length);
    if (extra.length > 1 || (extra.length === 1 && !opening(extra[0], f.atFault))) out.push(`G1: fault ${i + 2} cut phase 1 after fault ${i + 1}, which wrote more than its opening, or not one opening of a new life`);
    kept = f.atFault;
  });
  if (canon(faulted.store.slice(0, kept.length)) !== canon(kept)) out.push('G1: the final store lost or changed durable history');
  // G2: receipts and settlements durable at any fault unchanged; every reply rendered from its receipt, one way.
  const atFault = fs.flatMap((f) => f.atFault.flatMap((c) => c.records));
  for (const r of atFault) {
    if (r.kind === 'receipt' && canon(rc(r.token)) !== canon(r)) out.push(`G2: ${r.token}'s receipt changed`);
    if (r.kind === 'settled' && !recs.some((x) => canon(x) === canon(r))) out.push(`G2: ${r.token}'s settlement changed`);
  }
  const replies = new Map<string, string>();
  const commitOf = (t: string) => faulted.store.find((c) => c.records.some((r) => r.kind === 'receipt' && r.token === t));
  const reopenings = new Set(windows.map(([, b]) => b));
  // Eligibility, put on the schedule alone (section 8): the writer takes the eligible item that became eligible first,
  // a timer before a delivery at one instant, and never overtakes a commit already begun (M1.23ob-r1-F2). A timer is
  // eligible at an instant the engine listens, its wait durable before it and the operational clock (every clock step
  // so far) at or past the wait's recorded deadline; it became eligible at the first instant of that unbroken run, and
  // a reopening starts a new run. A finding's submission is eligible from the instant it arrives while the engine
  // listens: at the reopening if it arrives while the engine is down, or was delivered before the fault and isn't
  // durable at it (lost with the engine's memory, and resent).
  const listening = (u: number) => windows.every(([a, b]) => !(u >= a && u < b));
  const timerSince = (w: Wt, openedAt: number, u: number): number | undefined => {
    const eligible = (v: number) => v >= 0 && listening(v) && v > openedAt && v + offsetAt(schedule, v) >= w.deadline;
    if (!eligible(u)) return undefined;
    let v = u;
    while (eligible(v - 1) && !reopenings.has(v)) v -= 1;
    return v;
  };
  const findInput = (t: string) => schedule.inputs.find((i): i is Extract<TimedInput, { do: 'find' }> => i.do === 'find' && i.token === t);
  const findingLatency = (t: string) => findInput(t)?.latency ?? 0;
  const findingEligible = (t: string): number | undefined => {
    const i = findInput(t);
    if (!i) return undefined;
    // Fault by fault: durable at a fault (taken before it, even at its instant), it raced nothing after it; otherwise,
    // arriving before that fault's reopening (lost with the engine's memory and resent, or held while down), it became
    // eligible again when the engine listened.
    let e = i.at;
    for (const f of fs) {
      if (f.atFault.some((c) => c.records.some((r) => r.kind === 'admission' && r.token === t))) return e;
      if (e < f.down[1]) e = f.down[1];
    }
    return e;
  };
  // While a `next` is in progress (its head committed, its receipt not yet), only its own wait's timer is taken: any
  // other wait's timer is held (section 8).
  const heldBy = (t: string, at: number) => faulted.store.some((c, i) => i < at && c.records.some((r) => r.kind === 'admission' && r.operation === 'next' && r.token !== t
    && !faulted.store.slice(0, at + 1).some((x) => x.records.some((y) => y.kind === 'receipt' && y.token === r.token))));
  for (const s of faulted.trace.filter((x) => x.what === 'reply' || x.content.startsWith('answered'))) {
    // Every send, delivered or lost in transit: losing it is the transport's, sending it the engine's (section 13).
    // Only to its own sender, and only once its receipt's commit was reported, never while the engine was down
    // (M1.23ob-r0-F1, F2; M1.23ob-r1-F1).
    if (s.to !== adm(s.token)?.sender) out.push(`G2: ${s.token}'s answer sent to ${s.to}, not its sender`);
    const c = commitOf(s.token);
    if (!c || s.at < c.at) out.push(`G2: ${s.token} answered at ${s.at}, before its receipt's commit was reported`);
    if (windows.some(([a, b]) => s.at > a && s.at < b)) out.push(`G2: ${s.token} answered at ${s.at}, while the engine was down`);
  }
  for (const s of faulted.trace.filter((x) => x.what === 'reply')) {
    const r = rc(s.token);
    if (!r || renderW(r) !== s.content) out.push(`G2: a reply to ${s.token} not rendered from its receipt`);
    if (replies.has(s.token) && replies.get(s.token) !== s.content) out.push(`G2: ${s.token} answered two ways`);
    replies.set(s.token, s.content);
  }
  // A status answer: *answered* carries its own request's receipt and nothing else; every other answer is bare and
  // names nothing of the request (section 5) (M1.23ob-r1-F1).
  const bare = new Set(['unknown', 'token-foreign', 'token-mismatch', 'engine-fault']);
  for (const s of faulted.trace.filter((x) => x.what === 'status')) {
    if (s.content.startsWith('answered')) {
      const r = rc(s.token);
      if (!r || s.content !== `answered ${renderW(r)}`) out.push(`G2: a status answer about ${s.token} not rendered from its own receipt`);
    } else if (!bare.has(s.content)) out.push(`G2: a status answer about ${s.token} to ${s.to} carries more than its status`);
  }
  // G4, and the waits' own rules.
  const tokens = new Set(recs.flatMap((r) => ('token' in r ? [r.token] : [])));
  const count = (kind: string, t: string) => recs.filter((r) => r.kind === kind && 'token' in r && r.token === t).length;
  const firsts = faulted.store.flatMap((c) => c.entries.slice(0, 1));
  const all = faulted.store.flatMap((c) => c.entries);
  for (const t of tokens) {
    if (count('admission', t) !== 1) out.push(`G4: ${t} admitted ${count('admission', t)} times`);
    if (count('receipt', t) !== 1) out.push(`G4: ${t} has ${count('receipt', t)} receipts`);
    if (count('wait', t) > 1 || count('settled', t) > 1) out.push(`G4: ${t}'s wait opened or settled more than once`);
    const r = rc(t);
    if (r && canon(r.batches) !== canon(firsts.filter((e) => e.token === t).map((e) => e.seq))) out.push(`G4: ${t}'s receipt doesn't name exactly its batches`);
    const w = recs.find((x): x is Wt => x.kind === 'wait' && x.token === t);
    if (!w) continue;
    const s = recs.find((x): x is St => x.kind === 'settled' && x.token === t);
    const opened = where((x) => x.kind === 'wait' && x.token === t);
    const settledAt = where((x) => x.kind === 'settled' && x.token === t);
    if (s && settledAt < opened) out.push(`waits: ${t} settled before it opened`);
    const finding = s?.how === 'found' ? faulted.store[settledAt]!.entries.find((e) => e.kind === 'found' && e.occasion === w.occasion) : undefined;
    if (s?.how === 'found' && !finding) out.push(`waits: ${t} settled found outside its finding's commit`);
    if (s?.how === 'waiting') {
      // A timer settles only a wait whose deadline is due by the operational clock when its commit is taken, and only
      // while no finding of its occasion is durable: a finding settles its waits in its own commit (M1.23ob-r0-F3).
      const c = faulted.store[settledAt]!;
      if (c.at + offsetAt(schedule, c.at) < w.deadline) out.push(`waits: ${t} settled waiting at ${c.at}, before its deadline ${w.deadline}`);
      if (faulted.store.slice(0, settledAt).some((x) => x.entries.some((e) => e.kind === 'found' && e.occasion === w.occasion))) out.push(`waits: ${t} settled waiting after its occasion's finding`);
    }
    // What a settlement refers to: the finding that settled it, in its commit, or its own wait's step (M1.23ob-r0-F4).
    const settledTo = s === undefined ? undefined : s.how === 'found' ? finding?.seq : w.step;
    if (adm(t)?.operation === 'ask' && r) {
      if (where((x) => x.kind === 'receipt' && x.token === t) !== settledAt) out.push(`ruling #27: ${t}'s settlement and receipt in different commits`);
      if (r.answer !== s?.how) out.push(`ruling #27: ${t}'s receipt answers otherwise than its settlement`);
      if (r.answer === 'waiting' && canon(r.refers) !== canon([w.step])) out.push(`ruling #27: ${t}'s waiting receipt refers to another step`);
      if (r.answer === 'found' && canon(r.refers) !== canon(settledTo === undefined ? [] : [settledTo])) out.push(`ruling #27: ${t}'s found receipt doesn't refer to exactly the finding that settled it`);
    }
    // The race between this wait's timer and its occasion's finding, put on the schedule (M1.23ob-r1-F2).
    const fc = faulted.store.findIndex((c, i) => i > opened && c.entries.some((e) => e.kind === 'found' && e.occasion === w.occasion));
    const found = fc < 0 ? undefined : faulted.store[fc]!.entries.find((e) => e.kind === 'found' && e.occasion === w.occasion)!;
    const eF = found ? findingEligible(found.token) : undefined;
    const openedAt = faulted.store[opened]!.at;
    if (s?.how === 'waiting' && eF !== undefined && fc > settledAt) {
      const T = faulted.store[settledAt]!.at;
      const eT = timerSince(w, openedAt, T);
      if (eT !== undefined && eF < eT) out.push(`G5: ${t}'s timer, eligible at ${eT}, taken at ${T} before its finding, eligible at ${eF}`);
    }
    if (s?.how === 'found' && eF !== undefined && fc === settledAt && !heldBy(t, fc)) {
      const begun = Math.max(eF, faulted.store[fc]!.at - findingLatency(found!.token));
      const eT = timerSince(w, openedAt, begun);
      if (eT !== undefined && eT <= eF) out.push(`G5: ${t}'s finding, eligible at ${eF}, taken at ${begun} before its timer, eligible at ${eT}`);
    }
    if (adm(t)?.operation === 'next' && r) {
      const at = where((x) => x.kind === 'receipt' && x.token === t);
      const end = faulted.store[at]?.entries.find((e) => e.kind === 'end' && e.token === t);
      if (!(at > settledAt) || !end) out.push(`next: ${t}'s receipt not with its end, after its settlement`);
      else if (settledTo === undefined || end.refers !== settledTo || canon(r.refers) !== canon([settledTo])) out.push(`next: ${t}'s end or receipt doesn't refer to what settled its wait`);
    }
  }
  // Timers among themselves (section 8, ruling #22; G5; P8-L7; M1.23ob-r2-F1): the writer takes the timer that became
  // eligible first, and timers eligible at one instant by their wait's record position, at reopening as anywhere. So a
  // timer taken at T (its commit) passes over no other wait's timer that was already eligible at T and became eligible
  // earlier, or at the same instant with an earlier wait record, unless that other timer was held by a `next` in
  // progress. Eligibility is judged on the schedule alone, as above, never by R's own order.
  const recordPos = (t: string): [number, number] => {
    const i = where((x) => x.kind === 'wait' && x.token === t);
    return [i, faulted.store[i]!.records.findIndex((x) => x.kind === 'wait' && x.token === t)];
  };
  const before = (a: [number, number], b: [number, number]) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  const timed = faulted.store.flatMap((c, i) => c.records.filter((x): x is St => x.kind === 'settled' && x.how === 'waiting').map((x) => ({ t: x.token, i })));
  for (const a of timed) {
    const wa = recs.find((x): x is Wt => x.kind === 'wait' && x.token === a.t)!;
    const T = faulted.store[a.i]!.at;
    const eA = timerSince(wa, faulted.store[recordPos(a.t)[0]]!.at, T);
    if (eA === undefined) continue; // not eligible when taken: refused above by its deadline
    for (const b of timed) {
      if (b.i <= a.i) continue;
      const pb = recordPos(b.t);
      if (pb[0] >= a.i || heldBy(b.t, a.i)) continue;
      const wb = recs.find((x): x is Wt => x.kind === 'wait' && x.token === b.t)!;
      const eB = timerSince(wb, faulted.store[pb[0]]!.at, T);
      if (eB === undefined) continue;
      if (eB < eA || (eB === eA && before(pb, recordPos(a.t)))) {
        out.push(`G5: ${a.t}'s timer, eligible at ${eA}, taken at ${T} before ${b.t}'s, eligible at ${eB}${eB === eA ? ' with an earlier wait record' : ''}`);
      }
    }
  }
  // A finding's commit settles every wait open on its occasion.
  for (const [i, c] of faulted.store.entries()) for (const f of c.entries.filter((e) => e.kind === 'found')) {
    const before = faulted.store.slice(0, i).flatMap((x) => x.records);
    for (const w of before.filter((x): x is Wt => x.kind === 'wait' && x.occasion === f.occasion))
      if (!before.some((x) => x.kind === 'settled' && x.token === w.token) && !c.records.some((x) => x.kind === 'settled' && x.token === w.token && x.how === 'found')) out.push(`waits: ${w.token} left open, or settled otherwise than found, by its finding's commit`);
  }
  for (const t of new Set(clean.trace.filter((s) => s.what === 'reply').map((s) => s.token)))
    if (!faulted.trace.some((s) => s.token === t && s.what === 'reply' && s.delivered)) out.push(`G4: ${t} never answered`);
  // G5: where the fault reopened no race (no wait open across it, no input arriving while the engine was down, and no
  // request received before the fault but not yet durable, lost and resent at reopening: the downtime moved each one's
  // delivery), the book and request records are the clean run's, openings aside. Where it did, outcomes, deadlines and
  // what follows from them may differ (G5, G7); G2 above keeps what was durable.
  // Judged fault by fault: any fault that reopened a race makes the run's a reopened race.
  const cleanAdm = clean.store.flatMap((c) => c.records).filter((r): r is Adm => r.kind === 'admission');
  const open = fs.some(({ atFault: st, down: [from, to] }) => {
    const there = st.flatMap((c) => c.records);
    const lost = schedule.inputs.some((i) => i.do !== 'clock' && i.do !== 'status' && i.at < from
      && cleanAdm.some((a) => a.token === i.token && a.sender === senderOf(i) && a.digest === digestOf(i))
      && !there.some((r) => r.kind === 'admission' && r.token === i.token));
    return there.some((r) => r.kind === 'wait' && !there.some((x) => x.kind === 'settled' && x.token === r.token))
      || schedule.inputs.some((i) => i.do !== 'clock' && i.at >= from && i.at < to) || lost;
  });
  const strip = (s: readonly WCommit[]) => s.filter((c) => c.entries.length > 0 || c.records.some((r) => r.kind !== 'opening')).map((c) => ({ entries: c.entries.map((e) => ({ ...e, seq: 0 })), records: c.records.filter((r) => r.kind !== 'opening') }));
  if (faulted.atFault && !open && canon(strip(faulted.store)) !== canon(strip(clean.store))) out.push('G5: the book or the request records differ from the clean run with no race reopened');
  // Even where a race was reopened, nothing reaches beyond it: these schedules' races decide only a wait's outcome
  // and when things are written, so the same requests are admitted, each as first composed, and the same batches
  // written, whatever their order and whatever a settlement or an end refers to.
  const writes = (r: WRun) => canon(r.store.flatMap((c) => c.entries).map((e) => `${e.kind}:${e.token}:${e.occasion ?? ''}`).sort());
  const admitted = (r: WRun) => canon(r.store.flatMap((c) => c.records).filter((x): x is Adm => x.kind === 'admission').map((x) => canon(x)).sort());
  if (faulted.atFault && open && (writes(faulted) !== writes(clean) || admitted(faulted) !== admitted(clean))) out.push('G5: a batch or an admission beyond the race the fault reopened');
  // G7, field by field (M1.23oe-r0-F4). A reopened race permits a difference only in what that race decides, and only
  // for the requests in it; everything else is compared with the clean run field by field, an entry a record names by
  // what it is (its kind and token), not its position. In these schedules a race decides a wait's outcome (its timer
  // or its occasion's finding first) and whether a glance or a `next` finds its occasion's finding durable, so it can
  // touch only the `ask`s and `next`s of an occasion whose finding or request was moved by a fault (lost with the
  // engine's memory and resent, or held while it was down, or arriving at a reopening behind the resends), that had a
  // request in progress at a fault (phase 2 takes its next stage up after the downtime) or that had a wait open across
  // a fault; and, if such an occasion has a `next`, every `ask` and `next` it may have held.
  const sym = (st: readonly WCommit[]) => {
    const by = new Map(st.flatMap((c) => c.entries).map((e) => [e.seq, `${e.kind}:${e.token}`] as const));
    return (seq: number) => by.get(seq) ?? `missing:${seq}`;
  };
  const sF = sym(faulted.store), sC = sym(clean.store);
  const norm = (r: WRecord, f: (n: number) => string): unknown =>
    r.kind === 'receipt' ? { ...r, batches: r.batches.map(f), refers: r.refers.map(f) } : r.kind === 'wait' ? { ...r, step: f(r.step) } : r;
  const occasionOf = (t: string) => adm(t)?.payload ?? clean.store.flatMap((c) => c.records).find((r): r is Adm => r.kind === 'admission' && r.token === t)?.payload;
  const racing = new Set<string>();
  if (open) {
    const occ = new Set<string>();
    for (const { atFault: st, down: [, to] } of fs) {
      const there = st.flatMap((c) => c.records);
      for (const w of there) if (w.kind === 'wait' && !there.some((x) => x.kind === 'settled' && x.token === w.token)) occ.add(w.occasion);
      // A request in progress at the fault (admitted, unanswered): phase 2 takes its next stage up later.
      for (const a of there) if (a.kind === 'admission' && a.operation !== 'message' && !there.some((x) => x.kind === 'receipt' && x.token === a.token)) occ.add(a.payload);
      for (const i of schedule.inputs) if ((i.do === 'ask' || i.do === 'next' || i.do === 'find') && i.at <= to && !there.some((r) => r.kind === 'admission' && r.token === i.token)) occ.add(i.occasion);
    }
    const waiting = (i: TimedInput) => i.do === 'ask' || i.do === 'next';
    const nextRaces = schedule.inputs.some((i) => i.do === 'next' && occ.has(i.occasion));
    for (const i of schedule.inputs) if (waiting(i) && (nextRaces || occ.has((i as { occasion: string }).occasion))) racing.add((i as { token: string }).token);
  }
  const cleanRecs = clean.store.flatMap((c) => c.records);
  for (const t of new Set([...tokens, ...cleanRecs.flatMap((r) => ('token' in r ? [r.token] : []))])) {
    if (racing.has(t)) continue;
    const mine = (rs: readonly WRecord[], f: (n: number) => string) => canon(rs.filter((r) => 'token' in r && r.token === t && r.kind !== 'admission').map((r) => norm(r, f)));
    if (mine(recs, sF) !== mine(cleanRecs, sC)) out.push(`G7: ${t}'s records differ from the clean run, with no race to permit it`);
    const ents = (st: readonly WCommit[], f: (n: number) => string) => canon(st.flatMap((c) => c.entries).filter((e) => e.token === t).map((e) => ({ kind: e.kind, occasion: e.occasion, refers: e.refers === undefined ? undefined : f(e.refers) })));
    if (ents(faulted.store, sF) !== ents(clean.store, sC)) out.push(`G7: ${t}'s entries differ from the clean run, with no race to permit it`);
  }
  // In a race, each field is still what the race's own outcome makes it: everything a receipt or an entry names exists;
  // a replayed glance names its occasion's finding, durable before its commit, and writes nothing; a finding's and a
  // message's receipts are their own (the races' outcomes for glances and `next`s are checked above).
  for (const [i, c] of faulted.store.entries()) {
    for (const r of c.records) if (r.kind === 'receipt') {
      if ([...r.batches, ...r.refers].some((n) => sF(n).startsWith('missing'))) out.push(`G7: ${r.token}'s receipt names an entry that does not exist`);
      const op = adm(r.token)?.operation;
      if (r.answer === 'replayed') {
        const f = faulted.store.slice(0, i).flatMap((x) => x.entries).find((e) => e.kind === 'found' && e.occasion === occasionOf(r.token));
        if (op !== 'ask' || !f || canon(r.refers) !== canon([f.seq]) || r.batches.length !== 0 || r.reply !== 'found') out.push(`G7: ${r.token}'s replayed receipt doesn't name its occasion's finding, durable before it`);
      }
      if (op === 'message' && (r.answer !== 'wrote' || r.refers.length !== 0 || r.reply !== 'said')) out.push(`G7: ${r.token}'s message receipt is not its own`);
      if (op === 'submission' && (r.answer !== 'wrote' || r.refers.length !== 0 || r.reply !== 'accepted')) out.push(`G7: ${r.token}'s finding's receipt is not its own`);
    }
    for (const e of c.entries) if (e.refers !== undefined && sF(e.refers).startsWith('missing')) out.push(`G7: ${e.token}'s ${e.kind} names an entry that does not exist`);
  }
  // A race decides only which way a wait ends and when things are written, never what follows from that: every field of
  // a glance's or a `next`'s records is derived from the faulted history itself, raced or not (M1.23oe-r1-F2). A wait
  // is on its own request's occasion; its deadline is the operational clock when its commit is handed to the store, plus
  // ninety seconds (section 5); its step is a *waiting* entry of its occasion, durable by its commit, and its own when its
  // commit writes one. A glance writes a *waiting* batch exactly when no step of its occasion is durable before it; a
  // `next`'s wait comes with its own batch at the search's end. A glance's receipt answers as its settlement does and its
  // reply says the same; a replayed glance opens no wait; a `next`'s receipt is *wrote*, its reply the way its wait
  // ended. Entries carry their own request's occasion. None of this is read from R's run.
  for (const [i, c] of faulted.store.entries()) {
    for (const w of c.records) if (w.kind === 'wait') {
      const a = adm(w.token);
      if (!a || w.occasion !== a.payload) out.push(`G7: ${w.token}'s wait is not on its request's occasion`);
      if (w.deadline !== c.at + offsetAt(schedule, c.at) + 90) out.push(`G7: ${w.token}'s deadline ${w.deadline} is not the clock at its commit, ${c.at + offsetAt(schedule, c.at)}, plus 90`);
      const upTo = faulted.store.slice(0, i + 1).flatMap((x) => x.entries);
      const own = c.entries.find((e) => e.kind === 'waiting' && e.token === w.token);
      const earlier = faulted.store.slice(0, i).flatMap((x) => x.entries).some((e) => e.kind === 'waiting' && e.occasion === w.occasion);
      if (!upTo.some((e) => e.kind === 'waiting' && e.occasion === w.occasion && e.seq === w.step) || (own && own.seq !== w.step)) out.push(`G7: ${w.token}'s wait records a step that is not a waiting entry of its occasion, its own where it wrote one`);
      if (a?.operation === 'ask' && !!own === earlier) out.push(`G7: ${w.token}'s glance ${own ? 'wrote a waiting batch with a step already durable' : 'wrote no waiting batch with no step durable'}`);
      if (a?.operation === 'next' && !own) out.push(`G7: ${w.token}'s wait opened without its own batch at the search's end`);
    }
    for (const e of c.entries) if (e.occasion !== undefined && adm(e.token) && e.occasion !== adm(e.token)!.payload) out.push(`G7: ${e.token}'s ${e.kind} is not on its request's occasion`);
    for (const r of c.records) if (r.kind === 'receipt') {
      const op = adm(r.token)?.operation;
      const w = recs.find((x): x is Wt => x.kind === 'wait' && x.token === r.token);
      const s = recs.find((x): x is St => x.kind === 'settled' && x.token === r.token);
      if (op === 'ask' && r.answer === 'replayed' && w) out.push(`G7: ${r.token}'s replayed glance opened a wait`);
      if (op === 'ask' && r.answer !== 'replayed' && (!w || !s || r.answer !== s.how || r.reply !== s.how)) out.push(`G7: ${r.token}'s glance receipt or its reply doesn't say the way its wait was settled`);
      if (op === 'next' && (r.answer !== 'wrote' || !s || r.reply !== `ended ${s.how}`)) out.push(`G7: ${r.token}'s receipt or its reply doesn't say the way its wait ended`);
    }
  }
  // Unrelated play is no part of any race: players' messages are admitted in the clean run's order, whatever the fault
  // (a party resends in the order it first sent, and what arrived while the engine was down follows) (M1.23ob-r0-F3).
  const messages = (r: WRun) => r.store.flatMap((c) => c.records).filter((x): x is Adm => x.kind === 'admission' && x.operation === 'message').map((x) => x.token);
  if (canon(messages(faulted)) !== canon(messages(clean))) out.push('G5: unrelated play admitted in another order than the clean run');
  return out;
}

/** The operational clock's offset at instant `t`: every step at or before it. */
function offsetAt(schedule: TimedSchedule, t: number): number {
  return schedule.inputs.reduce((sum, i) => (i.do === 'clock' && i.at <= t ? sum + i.by : sum), 0);
}

/** R's comparison over timed runs: the store, and the trace as messages with their content, in order. */
export function compareWaits(expected: WRun, actual: WRun): string[] {
  const out: string[] = [];
  const msgs = (r: WRun) => canon(r.trace.map((s) => ({ to: s.to, token: s.token, what: s.what, content: s.content, delivered: s.delivered })));
  if (canon(actual.store) !== canon(expected.store)) out.push('store');
  if (msgs(actual) !== msgs(expected)) out.push('trace');
  return out;
}


// R part 3: preparer occasions, releases, notices and the writer hold.
export * from './request-occasions-reference.ts';
