// P8-I1, P8-I2, P8-I4; Part 8 §§3–5, 7, 9–10, 15.
// Observations at the store/transport boundary, and independent script obligations.
// No engine fold, receipt renderer, validator or canonicalizer is used here.
import { createHash } from 'node:crypto';
import { deepStrictEqual } from 'node:assert/strict';
import canonicalize from 'canonicalize';
import { InvariantFailure } from './book-invariants.ts';
import { checkNotInBookRemedy } from './refusal-invariants.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import type { Arrival, Answer, Sender, Stream } from '../../src/core/ports/transport.ts';
import type { Fault, Observed } from '../support/harness.ts';

type Fields = Readonly<Record<string, unknown>>;
function demand(condition: unknown, id: string, detail: string): asserts condition {
  if (!condition) throw new InvariantFailure(id, detail);
}
function equal(a: unknown, b: unknown, id: string, detail: string): void {
  try { deepStrictEqual(a, b); } catch { throw new InvariantFailure(id, detail); }
}
const json = (value: unknown): string => canonicalize(value) ?? '';
const hash = (s: string): string => createHash('sha256').update(s).digest('hex');
const identity = (s: Sender): string => json([s.party, s.campaign, s.player ?? null]);
function records(c: StoredCommit): Fields[] { return c.records.map(r => JSON.parse(r.text) as Fields); }
export const transportStatuses = ['token-foreign', 'token-mismatch', 'generation-changed', 'cursor-invalid', 'engine-fault', 'attempt-closed'] as const;
const receiptAnswers = ['wrote', 'operational', 'replayed', 'found', 'waiting', 'refused'];

export interface DurableDependency {
  readonly commit: number;
  // Exact record or entry bytes that constitute the obligation. A commit number
  // alone is not proof: a different commit may occupy that number after a fault.
  readonly text: string;
  readonly kind: 'entry' | 'record';
}
export interface SendObligation {
  readonly to: Sender;
  readonly message: string;
  readonly token?: string;
  readonly body: Answer | Stream | string;
  readonly dependencies: readonly DurableDependency[];
  // Session answers (including replay/status answers) must wait for the journal's anchor.
  readonly anchor?: { readonly generation: number; readonly commit: number };
}
export interface AnchorObservation {
  // Index in the complete observer stream before which the journal reported the anchor durable.
  readonly before: number;
  readonly generation: number;
  readonly commit: number;
}
export interface TrafficObligations {
  // Includes attempts lost by transport; the script enumerates obligations under this fault schedule.
  readonly sends: readonly SendObligation[];
  readonly anchors?: readonly AnchorObservation[];
  // Independent canonical answer for every token admitted and answered in this script.
  // Replays may use only the separately scripted allowed marking, not a changed payload.
  readonly answers: Readonly<Record<string, { readonly first: string; readonly replay?: string; readonly receiptReply?: string; readonly refusalProse?: 'request-invalid' | 'not-in-book' }>>;
}
type IndexedArrival = Extract<Arrival, { kind: 'request' | 'status' }>;

/** Part 8 §19 fixes the remedy's meaning, not its exact prose. Only this
 * explicitly marked field is variable. The durable receipt supplies the
 * actual words once their independent meaning is checked; every other
 * byte of the receipt and all sends still has an exact expectation. */
export const refusalRemedyPlaceholder = '__atra_independent_refusal_prose__';
export function requestInvalidRemedy(value: unknown): string {
  demand(typeof value === 'string', 'P7-I12', 'missing request-invalid remedy');
  const words = value.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  demand(/\b(?:payload|request|message|input)\b/.test(words) &&
    /\b(?:correct(?:ed|ing)?|fix(?:ed|ing)?|repair(?:ed|ing)?|amend(?:ed|ing)?)\b/.test(words) &&
    /\b(?:submit(?:ted|ting)?|send(?:ing)?|resubmit(?:ted|ting)?)\b/.test(words) &&
    /\b(?:new|fresh) (?:outbox )?(?:item|request|token)\b/.test(words) &&
    !/\b(?:without|no|avoid|not) (?:a )?(?:new|fresh|correct|fix|repair|amend)\b/.test(words) &&
    !/\b(?:same|old|original) (?:item|request|token)\b/.test(words),
    'P7-I12', 'request-invalid remedy must repair the payload and submit a fresh item');
  return value;
}
function resolveRefusalProse(events: readonly Observed[], expected: TrafficObligations): TrafficObligations {
  const answers = { ...expected.answers };
  let sends = [...expected.sends];
  for (const [token, want] of Object.entries(expected.answers)) {
    if (want.refusalProse === undefined) continue;
    demand(want.refusalProse === 'request-invalid' || want.refusalProse === 'not-in-book', 'P8-I4', 'unknown independent refusal prose contract');
    const receipts = events.flatMap(e => e.kind === 'commit' ? records(e.commit).filter(r => r.kind === 'receipt' && r.token === token) : []);
    demand(receipts.length === 1 && receipts[0]!.answer === 'refused', 'P8-I4', 'missing unique refusal receipt for prose contract');
    const internal = receipts[0]!.reply as Fields | undefined;
    const refused = internal?.refused;
    demand(Array.isArray(refused) && refused.length === 1 && refused[0]?.code === want.refusalProse,
      'P8-I4', 'wrong refusal receipt for prose contract');
    const remedy = want.refusalProse === 'not-in-book' ? checkNotInBookRemedy(refused[0].stands_if) : requestInvalidRemedy(refused[0].stands_if);
    const marker = json(refusalRemedyPlaceholder);
    const replace = (text: string): string => {
      demand(text.split(marker).length === 2, 'P8-I4', 'missing or repeated refusal prose placeholder');
      return text.replace(marker, () => json(remedy));
    };
    demand(want.receiptReply !== undefined, 'P8-I4', 'missing independent refusal receipt template');
    answers[token] = { first: replace(want.first), receiptReply: replace(want.receiptReply),
      ...(want.replay === undefined ? {} : { replay: replace(want.replay) }) };
    sends = sends.map(send => {
      if (send.token !== token) return send;
      demand(typeof send.body === 'object' && send.body.kind === 'reply', 'P8-I4', 'refusal prose contract on non-reply send');
      return { ...send, body: { kind: 'reply', body: replace(send.body.body) },
        dependencies: send.dependencies.map(dep => dep.text.includes(marker) ? { ...dep, text: replace(dep.text) } : dep) };
    });
  }
  return { ...expected, answers, sends };
}

/** Checks the complete ordered trace, not final-state presence. A physically
 * present, unreported commit becomes visible to a subsequent life through its
 * durable store, never to the killed life. A lost send is still a send. */
export function checkTraffic(events: readonly Observed[], contract: TrafficObligations): void {
  const expected = Object.values(contract.answers).some(a => a.refusalProse !== undefined)
    ? resolveRefusalProse(events, contract) : contract;
  checkTrafficTrace(events, [], expected);
}

/** The invariant's intrinsic token/visibility relations are available for
 * every real harness history, including a pre-seeded or resumed book.
 * Unlike checkTraffic, this does not assert a script's send census or exact
 * expected reply bytes where the caller supplies no such obligation. */
export function checkTrafficRelations(events: readonly Observed[], initial: readonly StoredCommit[]): void {
  checkTrafficTrace(events, initial);
}

function checkTrafficTrace(events: readonly Observed[], initial: readonly StoredCommit[], expected?: TrafficObligations): void {
  const durable = new Map<number, { c: StoredCommit; life: number; reported: boolean }>();
  const admissions = new Map<string, Fields>(), receipts = new Map<string, Fields>();
  const arrivals: { life: number; arrival: IndexedArrival; done: boolean }[] = [];
  let pending: { c: StoredCommit; life: number; reported: boolean } | undefined;
  let sendIndex = 0;
  const writtenAnswers = new Map<string, string>();
  const register = (c: StoredCommit): void => {
  for (const rec of records(c)) {
    const token = rec.token;
    if (rec.kind === 'admission') {
      demand(typeof token === 'string' && !admissions.has(token), 'P8-I4', 'duplicate admission');
      const digest = hash(json({ operation: rec.operation, payload: rec.request }));
      demand(rec.digest === digest, 'P8-I4', 'admission digest mismatch');
      admissions.set(token, rec);
    } else if (rec.kind === 'receipt') {
      demand(typeof token === 'string' && !receipts.has(token), 'P8-I4', 'duplicate receipt');
      const admitted = admissions.get(token);
      demand(admitted !== undefined && admitted.generation === rec.generation, 'P8-I4', 'receipt without its own admission/generation');
      demand(receiptAnswers.includes(String(rec.answer)), 'P8-I4', 'transport status or invalid answer in receipt');
      if (expected !== undefined) demand(Object.hasOwn(expected.answers, token), 'P8-I4', 'missing independent answer obligation');
      if (expected !== undefined && (rec.answer === 'refused' || rec.answer === 'operational')) {
        const wanted = expected.answers[token]!;
        demand(wanted.receiptReply !== undefined, 'P8-I4', 'missing independent receipt body');
        equal(json(rec.reply), wanted.receiptReply, 'P8-I4', 'durable receipt body differs');
        const party = (admitted.sender as Sender).party;
        // Part 8 §5/42: the relay and steward see closed acknowledgements,
        // not the ledger's internal reply; preparer refusals remain raw.
        const internal = rec.reply as Fields;
        const wire = party === 'relay' || party === 'steward'
          ? json({ token, generation: rec.generation, answer: rec.answer,
              ...(rec.answer === 'refused' ? { refused: internal.refused } : { done: internal.done }) })
          : json(rec.reply);
        equal(wanted.first, wire, 'P8-I4', 'wrong wire acknowledgement obligation');
        demand(wanted.replay === undefined || wanted.replay === wire, 'P8-I4', 'changed acknowledgement on replay');
      }
      receipts.set(token, rec);
    }
  }
  };
  for (const c of initial) {
    demand(c.commit === durable.size + 1, 'P8-I1', 'noncontiguous acquired prefix');
    durable.set(c.commit, { c, life: 0, reported: true });
    register(c);
  }
  for (const [index, event] of events.entries()) {
    if (event.kind === 'commit') {
      const c = event.commit;
      demand(!durable.has(c.commit) && c.commit === durable.size + 1, 'P8-I1', 'noncontiguous durable trace');
      pending = { c, life: event.engine, reported: false };
      durable.set(c.commit, pending);
      register(c);
      continue;
    }
    if (event.kind === 'boundary' && event.boundary.class === 'store' && event.boundary.moment === 'reported') {
      demand(pending !== undefined && pending.life === event.engine, 'P8-I1', 'report without matching durable commit');
      pending.reported = true;
      pending = undefined;
      continue;
    }
    if (event.kind === 'arrival' && event.arrival.kind !== 'catch-up') {
      arrivals.push({ life: event.engine, arrival: event.arrival, done: false });
      continue;
    }
    if (event.kind !== 'delivery' && event.kind !== 'lost') continue;
    const obligation = expected?.sends[sendIndex++];
    if (expected !== undefined) {
      demand(obligation !== undefined, 'P8-I1', 'unaccounted send');
      equal({ to: event.to, message: event.message, token: event.token, body: event.body },
        { to: obligation.to, message: obligation.message, token: obligation.token, body: obligation.body }, 'P8-I1', 'send differs from independent script');
    }
    const visible = (n: number): boolean => {
      const got = durable.get(n);
      return got !== undefined && (got.reported || got.life < event.engine);
    };
    const damaged = event.message === 'notice' && event.to.party === 'steward' && typeof event.body === 'string' &&
      (() => { try { return JSON.parse(event.body).kind === 'book-damaged'; } catch { return false; } })();
    const body = event.body;
    const answer = typeof body === 'object' ? body : undefined;
    const isStatus = answer?.kind === 'status' || answer?.kind === 'token';
    if (answer?.kind === 'status') {
      demand(transportStatuses.includes(answer.status), 'P8-I4', 'unknown transport status');
      equal(Object.keys(answer).sort(), ['kind', 'status'], 'P8-I4', 'transport status leaks fields');
    }
    // A push, page, request, notice and actual reply must name durable causes.
    // Transport statuses and an outside-store damage notice are the exceptions.
    // An empty catch-up has no delivered events to account for. Its snapshot
    // and release (if any) are still explicit independent dependencies.
    const emptyPage = event.message === 'page' && answer?.kind === 'reply' && (() => {
      try { const page = JSON.parse(answer.body); return Array.isArray(page.events) && page.events.length === 0; }
      catch { return false; }
    })();
    if (obligation !== undefined && !damaged && !isStatus && !emptyPage) demand(obligation.dependencies.length > 0, 'P8-I1', 'send lacks durable-cause obligation');
    for (const dep of obligation?.dependencies ?? []) {
      const got = durable.get(dep.commit);
      demand(visible(dep.commit), 'P8-I1', 'send before durable report: commit ' + dep.commit);
      demand(got !== undefined && (dep.kind === 'entry' ? got.c.entries : got.c.records).some(x => x.text === dep.text),
        'P8-I1', 'durable commit does not contain exact send dependency');
    }
    if (obligation?.anchor !== undefined) {
      const { commit, generation } = obligation.anchor;
      demand((expected?.anchors ?? []).some(a => a.before <= index && a.generation === generation && a.commit >= commit),
        'P8-I1', 'session answer before anchor');
    }
    if (event.token === undefined) {
      demand(!['reply', 'submission reply', 'status answer'].includes(event.message), 'P8-I4', 'token missing on answer');
      demand(answer?.kind !== 'token', 'P8-I4', 'status question answer lacks token');
      continue;
    }
    const route = (arrival: IndexedArrival): string => arrival.kind === 'status' ? 'status answer' : arrival.sender.party === 'preparer' ? 'submission reply' : 'reply';
    const match = arrivals.find(a => !a.done && a.life === event.engine && a.arrival.token === event.token && identity(a.arrival.sender) === identity(event.to) && route(a.arrival) === event.message);
    demand(match !== undefined, 'P8-I4', 'answer without corresponding arrival on its route');
    match.done = true;
    const token = event.token;
    const admission = admissions.get(token);
    const receipt = receipts.get(token);
    const owns = admission !== undefined && identity(admission.sender as unknown as Sender) === identity(event.to);
    if (answer?.kind === 'reply') {
      demand(owns && receipt !== undefined, 'P8-I4', 'reply not owned by sender or no receipt');
      const receiptPosition = receipt.position as Fields;
      demand(visible(Number(receiptPosition.commit)), 'P8-I1', 'receipt not durable before reply');
      if (match.arrival.kind === 'request') {
        demand(match.arrival.generation === admission.generation &&
          match.arrival.operation === admission.operation &&
          hash(json({ operation: match.arrival.operation, payload: JSON.parse(match.arrival.payload) })) === admission.digest,
          'P8-I4', 'reply to mismatched request');
      }
      if (expected !== undefined) {
        const wanted = expected.answers[token];
        demand(wanted !== undefined && (answer.body === wanted.first || answer.body === wanted.replay), 'P8-I4', 'reply differs from receipt obligation');
      } else if (receipt.answer === 'refused' || receipt.answer === 'operational') {
        const internal = receipt.reply as Fields;
        const party = (admission.sender as Sender).party;
        const wire = party === 'relay' || party === 'steward'
          ? json({ token, generation: receipt.generation, answer: receipt.answer,
              ...(receipt.answer === 'refused' ? { refused: internal.refused } : { done: internal.done }) })
          : json(receipt.reply);
        equal(answer.body, wire, 'P8-I4', 'reply differs from durable receipt');
      } else if (receipt.answer === 'wrote' && ['relay','steward'].includes((admission.sender as Sender).party)) {
        // The complete readability oracle requires the independent reader
        // roster. Even without that input no acknowledgement may name another
        // token's batch, expose extra fields, or change on a repeated answer.
        const ack = JSON.parse(answer.body) as Fields;
        demand(Array.isArray(receipt.batches) && Array.isArray(ack.batches) &&
          ack.batches.every(n => (receipt.batches as unknown[]).includes(n)) &&
          new Set(ack.batches).size === ack.batches.length, 'P8-I4', 'written acknowledgement names an unowned batch');
        equal(answer.body, json({ token, generation: receipt.generation, answer: 'wrote', batches: ack.batches }),
          'P8-I4', 'invalid written acknowledgement');
        const first = writtenAnswers.get(token);
        if (first !== undefined) equal(answer.body, first, 'P8-I4', 'written acknowledgement changes on replay');
        writtenAnswers.set(token, answer.body);
      }
    } else if (answer?.kind === 'status') {
      if (answer.status === 'token-foreign') demand(admission === undefined || !owns, 'P8-I4', 'owner marked foreign');
      if (answer.status === 'attempt-closed') {
        demand(match.arrival.kind === 'request' && match.arrival.sender.party === 'preparer' && receipt === undefined,
          'P8-I4', 'attempt-closed for answered or non-preparer request');
      }
      if (answer.status === 'cursor-invalid') throw new InvariantFailure('P8-I4', 'cursor-invalid for token request');
      if (answer.status === 'token-mismatch' && admission !== undefined) {
        demand(owns && match.arrival.kind === 'request', 'P8-I4', 'wrong sender or status question marked mismatch');
        demand(match.arrival.operation !== admission.operation ||
          hash(json({ operation: match.arrival.operation, payload: JSON.parse(match.arrival.payload) })) !== admission.digest,
          'P8-I4', 'matching payload marked mismatch');
      }
    } else if (answer?.kind === 'token') {
      equal(Object.keys(answer).sort(), ['kind', 'state'], 'P8-I4', 'status answer leaks fields');
      demand(match.arrival.kind === 'status', 'P8-I4', 'status answer to request');
      demand(answer.state === 'unknown' ? !owns : answer.state === 'open' && owns && receipt === undefined, 'P8-I4', 'wrong status answer');
    } else throw new InvariantFailure('P8-I4', 'token answer is not an answer');
  }
  if (expected !== undefined) {
    equal(sendIndex, expected.sends.length, 'P8-I1', 'missing expected send(s)');
    equal([...receipts.keys()].sort(), Object.keys(expected.answers).sort(), 'P8-I4', 'receipt obligation mismatch');
  }
}

export interface OpeningObligation {
  readonly whole: boolean;
  // Phase 1's administrative commit, from the pending tails, prior life, release
  // and interrupted runs; generation installation is already in before.
  readonly administrative?: StoredCommit;
  // Exactly owed stage/dependency writes in order, from independent scenario.
  readonly owed: readonly StoredCommit[];
}
export interface OpeningObservation {
  readonly before: readonly StoredCommit[];
  readonly beforeCheck: readonly StoredCommit[];
  readonly phase1: readonly StoredCommit[];
  readonly phase2: readonly StoredCommit[];
  readonly attemptedBeforeCheck: readonly StoredCommit[];
  readonly damageNotice?: unknown;
}
function checkOpeningBeforeCheck(actual: Pick<OpeningObservation, 'before'|'beforeCheck'|'attemptedBeforeCheck'>): void {
  equal(actual.beforeCheck, actual.before, 'P8-I2', 'phase 1 changed store before check');
  demand(actual.attemptedBeforeCheck.length === 0, 'P8-I2', 'phase 1 attempted a write before check');
}

/** Run on opening boundary markers that the actual driver already emits.
 * No invented phase markers or independently owed work. The backing prefix
 * must also have been reconciled to these durable events by the caller. */
export function checkOpeningRelations(events: readonly Observed[], acquired: readonly StoredCommit[]): void {
  let prefix = [...acquired];
  const opening = new Map<number, { before: readonly StoredCommit[]; checked: boolean }>();
  for (const e of events) {
    if (e.kind === 'boundary' && e.boundary.class === 'opening' && e.boundary.moment === 'acquired') {
      demand(!opening.has(e.engine), 'P8-I2', 'repeated opening acquisition in one engine life');
      opening.set(e.engine, { before: [...prefix], checked: false });
    }
    const phase = opening.get(e.engine);
    if (phase !== undefined && !phase.checked) {
      if (e.kind === 'boundary' && e.boundary.class === 'opening' && e.boundary.moment === 'checked') {
        checkOpeningBeforeCheck({ before: phase.before, beforeCheck: prefix, attemptedBeforeCheck: [] });
        phase.checked = true;
      }
      if ((e.kind === 'boundary' && e.boundary.class === 'store' && e.boundary.moment === 'before call') || e.kind === 'commit')
        throw new InvariantFailure('P8-I2', 'phase 1 attempted a write before check');
    }
    if (e.kind === 'commit') prefix.push(e.commit);
  }
}

export function checkOpening(actual: OpeningObservation, expected: OpeningObligation): void {
  const id = 'P8-I2';
  checkOpeningBeforeCheck(actual);
  if (!expected.whole) {
    equal(actual.phase1, actual.before, id, 'damaged book was written');
    equal(actual.phase2, actual.before, id, 'damaged book entered phase 2');
    demand(actual.damageNotice !== undefined && (actual.damageNotice as Fields).kind === 'book-damaged', id, 'missing outside damage notice');
    return;
  }
  demand(expected.administrative !== undefined, id, 'missing administrative obligation');
  const admin = expected.administrative;
  demand(admin.commit === actual.before.length + 1 && admin.entries.length === 0, id, 'bad administrative obligation');
  const rs = records(admin);
  demand(rs.filter(r => r.kind === 'opening').length === 1 && rs.every(r => r.kind === 'opening' ||
    r.kind === 'notice raised' || (r.kind === 'run ended' && r.outcome === 'interrupted')), id, 'not an administrative opening');
  equal(actual.phase1, [...actual.before, admin], id, 'wrong phase 1 administrative commit');
  equal(actual.phase2, [...actual.before, admin, ...expected.owed], id, 'phase 2 writes other than exactly owed work');
  demand(actual.damageNotice === undefined, id, 'whole book reported damaged');
}

/** What a scenario says, before the run, of every opening its engines make: the release each must name, and the
 * writes phase 2 owes it. The rest of the administrative commit follows from the acquired ledger. */
export interface OpeningScript {
  readonly release: (before: readonly StoredCommit[]) => string;
  /** Phase 2's own writes, in order. Absent, the scenario leaves no next, fight or turn begun: none is owed. */
  readonly owed?: (before: readonly StoredCommit[], administrative: StoredCommit) => readonly StoredCommit[];
  /** An independent reference plays the engine here: it holds no engine state to show. Any other engine must show its own. */
  readonly reference?: true;
}

/** Part 8 §9, step 4, from the acquired records alone: the next life's opening, and each run left running
 * interrupted. These scenarios install no generation and drop no tail. */
export function administrativeOpening(before: readonly StoredCommit[], release: string): StoredCommit {
  const commit = before.length + 1;
  const at = before.reduce((n, c) => n + c.entries.length, 0);
  let life = 1, generation = 1;
  const running = new Map<string, unknown>();
  for (const r of before.flatMap(records)) {
    if (r.kind === 'generation') generation = r.generation as number;
    if (r.kind === 'opening') life++;
    if (r.kind === 'run started') running.set(json(r.run), r.run);
    if (r.kind === 'run ended') running.delete(json(r.run));
  }
  const texts = [{ kind: 'opening', generation, life, release },
    ...[...running.values()].map(run => ({ kind: 'run ended', run, outcome: 'interrupted' }))]
    .map((r, n) => ({ text: json({ ...r, position: { commit, at, n } }) }));
  return { commit, entries: [], records: texts, row: { text: json({ commit, entries: [], records: texts.map(r => hash(r.text)) }) } };
}

/** P8-I2 at every opening a run makes, a reopening after a known failed write included. An attempt runs from an
 * engine's start, or from the write that failed, to its `phase 2 ended` mark. The marks are the driver's, from the
 * engine's own phase callbacks; the faults that happened, not the store, say which of an attempt's writes are
 * durable. `live` is the engine still alive at the run's end, whose opening must have reached `open`: so a driver's
 * clean run shows every boundary here before any fault on it is enumerated.
 *
 * No applicable event: a run whose engines neither write nor mark an opening owes no script, and a life cut before its administrative
 * commit owes no mark. Missing evidence: an opening with no script; a commit, or the run's end, with the rebuild,
 * phase 2's end or `open` unmarked. */
export function checkOpenings(events: readonly Observed[], acquired: readonly StoredCommit[], faults: readonly Fault[],
    script: OpeningScript | undefined, live?: number, resumed = false): void {
  const id = 'P8-I2';
  const opens = (c: StoredCommit): boolean => records(c).some(r => r.kind === 'opening');
  if (script === undefined) {
    demand(!events.some(e => e.kind === 'commit' ? opens(e.commit) : e.kind === 'boundary' && e.boundary.class === 'opening'),
      id, 'missing independent opening obligation');
    return;
  }
  const verdicts = new Map(faults.map(f => [f.boundary.ordinal, f.verdict]));
  let prefix: readonly StoredCommit[] = acquired;
  interface Attempt { readonly engine: number; readonly before: readonly StoredCommit[]; pending: number; durable: number;
    phase1?: readonly StoredCommit[]; done: boolean; open: boolean }
  let attempt: Attempt | undefined;
  const begin = (engine: number): Attempt => ({ engine, before: prefix, pending: 0, durable: 0, done: false, open: false });
  const judge = (a: Attempt, complete: boolean): void => {
    const administrative = administrativeOpening(a.before, script.release(a.before));
    const owed = script.owed?.(a.before, administrative) ?? [];
    checkOpeningPrefix({ before: a.before, beforeCheck: a.before, attemptedBeforeCheck: [], phase1: a.phase1 ?? prefix, phase2: prefix },
      { whole: true, administrative, owed, administrativePresent: a.durable > 0, owedWritten: Math.max(0, a.durable - 1), phase2Complete: complete });
  };
  const close = (): void => { if (attempt !== undefined && !attempt.done) judge(attempt, false); };
  for (const [i, e] of events.entries()) {
    if (attempt === undefined || attempt.engine !== e.engine) {
      close();
      attempt = begin(e.engine);
      if (resumed && i === 0) attempt.done = attempt.open = true;
    }
    if (e.kind === 'commit') {
      if (attempt.done && opens(e.commit)) {
        // A life reopened in phase 3: this commit is the new attempt's own, its hand-in already seen.
        attempt = { ...begin(e.engine), pending: attempt.pending, durable: attempt.durable };
      }
      demand(attempt.done || attempt.phase1 !== undefined || prefix.length === attempt.before.length, id,
        'a second write before the rebuild, or its mark is missing');
      prefix = [...prefix, e.commit];
    }
    if (e.kind !== 'boundary') continue;
    const { boundary } = e;
    const verdict = verdicts.get(boundary.ordinal);
    if (boundary.class === 'store') {
      if (boundary.moment === 'in the store' && verdict !== 'write failed') attempt.pending++;
      if (boundary.moment === 'reported') { attempt.pending--; attempt.durable++; }
      if (verdict === 'write failed' && !attempt.done) { close(); attempt = begin(e.engine); }
    }
    if (typeof verdict === 'object') {
      if (verdict.present) attempt.durable += attempt.pending;
      attempt.pending = 0;
    }
    // Phase 3's writes are no opening's. One a kill left present may yet prove a reopening's commit, so it stays counted.
    if (attempt.done && typeof verdict !== 'object') attempt.durable = 0;
    if (boundary.class !== 'opening') continue;
    if (boundary.moment === 'rebuilt') {
      demand(!attempt.done && attempt.phase1 === undefined, id, 'a rebuild with no administrative commit of its own');
      attempt.phase1 = prefix;
      judge(attempt, false);
    }
    if (boundary.moment === 'phase 2 ended') {
      demand(attempt.phase1 !== undefined && !attempt.done, id, 'phase 2 ended with no rebuild');
      judge(attempt, true);
      attempt.done = true;
      attempt.durable = 0;
    }
    if (boundary.moment === 'open') {
      demand(attempt.done && !attempt.open, id, 'open before phase 2 ended');
      attempt.open = true;
    }
  }
  close();
  if (live !== undefined) demand(attempt?.engine === live && attempt.done && attempt.open, id, 'the last opening is incomplete, or its marks are missing');
}

export interface OpeningStoreImage {
  readonly genesis: string;
  readonly head: { readonly commit: number; readonly seq: number };
  readonly commits: readonly StoredCommit[];
}

export type OpeningRefusalEvent =
  | { readonly kind: 'outside-notice'; readonly recipient: string; readonly body: unknown; readonly store: OpeningStoreImage }
  | { readonly kind: 'check' | 'write' | 'phase' | 'admission' | 'projection' | 'ledger-notice' };

export interface OpeningRefusalObservation {
  readonly before: OpeningStoreImage;
  readonly events: readonly OpeningRefusalEvent[];
  readonly after: OpeningStoreImage;
  readonly status: unknown;
}

export interface OpeningRefusalObligation {
  readonly status: 'book-damaged' | 'release-missing';
  /** Damage forks can allow more than one independently identified first check. */
  readonly notices: readonly unknown[];
}

/** Part 8 §9/P8-L2 and §44. A refused opening serves no life. A damaged
 * image may already be malformed, so compare its bytes without trying to
 * certify that its book is valid. Only the steward's outside notice is owed.
 */
export function checkRefusedOpening(actual: OpeningRefusalObservation, expected: OpeningRefusalObligation): void {
  demand(actual?.before !== undefined && actual.after !== undefined && Array.isArray(actual.events) &&
    Array.isArray(expected?.notices) && expected.notices.length > 0 &&
    (expected.status === 'book-damaged' || expected.status === 'release-missing'),
  'P8-I2', 'missing refused opening evidence or obligation');
  equal(actual.status, expected.status, 'P8-I2', 'wrong opening refusal');
  const { events } = actual;
  demand(events.every(event => event.kind === 'outside-notice' ||
    (expected.status === 'book-damaged' && event.kind === 'check')),
  'P8-I2', 'refused opening performed an unowed action');
  const notice = events.at(-1);
  demand(notice?.kind === 'outside-notice' && notice.recipient === 'steward' &&
    events.filter(event => event.kind === 'outside-notice').length === 1,
  'P8-I1', 'expected one final outside notice to the steward');
  demand(expected.notices.some(body => {
    try { deepStrictEqual(notice.body, body); return true; }
    catch { return false; }
  }), 'P8-I1', 'outside notice differs from its independent obligation');
  equal(notice.store, actual.before, 'P8-I2', 'refused opening changed the store before its notice');
  equal(actual.after, actual.before, 'P8-I2', 'refused opening changed the store after its notice');
}


/** P8-I2 at a killed opening: the schedule, not the observed store,
 * determines whether the admin write survived and which owed commits
 * became durable. A present but unreported admin write counts physically,
 * but is not evidence that phase 2 began. A complete phase 2 uses the
 * ordinary full opening oracle. */
export interface InterruptedOpeningObligation extends OpeningObligation {
  readonly administrativePresent: boolean;
  readonly owedWritten: number;
  readonly phase2Complete: boolean;
}
export function checkOpeningPrefix(actual: OpeningObservation, expected: InterruptedOpeningObligation): void {
  const id = 'P8-I2';
  demand(expected.whole === true && typeof expected.administrativePresent === 'boolean' &&
    typeof expected.phase2Complete === 'boolean' && Number.isSafeInteger(expected.owedWritten) &&
    expected.owedWritten >= 0 && expected.owedWritten <= expected.owed.length &&
    (expected.administrativePresent || expected.owedWritten === 0) &&
    (!expected.phase2Complete || (expected.administrativePresent && expected.owedWritten === expected.owed.length)),
    id, 'invalid independent interrupted opening obligation');
  demand(expected.administrative !== undefined, id, 'missing administrative obligation');
  if (expected.phase2Complete) return checkOpening(actual, expected);
  checkOpeningBeforeCheck(actual);
  const admin = expected.administrative;
  demand(admin.commit === actual.before.length + 1 && admin.entries.length === 0, id, 'bad administrative obligation');
  const rs = records(admin);
  demand(rs.filter(r => r.kind === 'opening').length === 1 && rs.every(r => r.kind === 'opening' ||
    r.kind === 'notice raised' || (r.kind === 'run ended' && r.outcome === 'interrupted')), id, 'not an administrative opening');
  const phase1 = expected.administrativePresent ? [...actual.before, admin] : [...actual.before];
  equal(actual.phase1, phase1, id, 'wrong interrupted phase 1 administrative prefix');
  equal(actual.phase2, [...phase1, ...expected.owed.slice(0, expected.owedWritten)], id,
    'interrupted phase 2 differs from independently owed prefix');
  demand(actual.damageNotice === undefined, id, 'whole book reported damaged');
}
