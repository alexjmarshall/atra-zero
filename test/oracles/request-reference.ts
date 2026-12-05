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
