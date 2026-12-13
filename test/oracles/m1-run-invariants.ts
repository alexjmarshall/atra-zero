// P7-I11, P7-I12, P7-I13 and P8-I6 over a whole harness run, for the shared hook (M1 done line, 1(a); M1.F1.5, S6).
// It only finds each applicable event in what the harness saw and takes it to the check that owns it. An event that
// didn't happen owes nothing; one whose evidence is missing is refused.
import { deepStrictEqual } from 'node:assert/strict';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import type { Observed } from '../support/harness.ts';
import { InvariantFailure } from './book-invariants.ts';
import { checkDependencies, type CommitMoment, type NextObligation } from './dependency-invariants.ts';
import type { LedgerCommit } from './ledger-invariants.ts';
import { checkRefusalEffect, checkRejectedIngress, type RefusalObligation } from './refusal-invariants.ts';

type Fields = Readonly<Record<string, unknown>>;
const records = (c: StoredCommit): Fields[] => c.records.map(r => JSON.parse(r.text) as Fields);

/** What a real engine holds in memory, as its driver reads it, and the same views built from a store's commits alone. */
export interface HeldState {
  /** Refusal history is omitted only when comparing the state an ordinary refusal must leave alone. */
  readonly live: (commits: readonly StoredCommit[], includeRefusalHistory?: boolean) => unknown;
  readonly rebuilt: (commits: readonly StoredCommit[]) => unknown;
  /** The rebuilt views without the refusals each run has had: what a refusal leaves as it was. */
  readonly unmoved: (commits: readonly StoredCommit[]) => unknown;
}

export interface RefusalViews {
  readonly before: unknown;
  readonly after: unknown;
}

export function refusalReceipt(commit: StoredCommit): Fields | undefined {
  return records(commit).find(r => r.kind === 'receipt' && r.answer === 'refused');
}

/** P7-I11: what the living engine holds is what its store rebuilds. */
export function checkHeld(held: HeldState | undefined, commits: readonly StoredCommit[]): void {
  if (held === undefined) throw new InvariantFailure('P7-I11', 'missing held state: an engine opened and its driver shows none');
  try { deepStrictEqual(held.live(commits), held.rebuilt(commits)); }
  catch (error) { throw new InvariantFailure('P7-I11', 'held state is not what the store rebuilds: ' + String(error)); }
}

/** P7-I12: each refusal made durable in this run, against the request that arrived for it. */
export function checkRefusals(
  events: readonly Observed[], acquired: readonly StoredCommit[], held: HeldState | undefined,
  observed: ReadonlyMap<number, RefusalViews>,
): void {
  const id = 'P7-I12';
  let prefix = acquired;
  const arrived = new Map<string, Extract<Extract<Observed, { kind: 'arrival' }>['arrival'], { kind: 'request' }>>();
  for (const e of events) {
    if (e.kind === 'arrival' && e.arrival.kind === 'request' && !arrived.has(e.arrival.token)) arrived.set(e.arrival.token, e.arrival);
    if (e.kind !== 'commit') continue;
    const before = prefix, after = prefix = [...prefix, e.commit];
    if (e.commit.entries.some(x => { const p = JSON.parse(x.text) as { kind: string; payload: Fields }; return p.kind === 'return' && p.payload.part === 'refused'; })) {
      throw new InvariantFailure(id, 'a refusal written in the book, and no script for it');
    }
    const receipt = refusalReceipt(e.commit);
    if (receipt === undefined) continue;
    const token = receipt.token as string, request = arrived.get(token);
    if (request === undefined) throw new InvariantFailure(id, 'missing arrival of the refused request');
    const { sender, generation, operation } = request, payload = JSON.parse(request.payload) as Fields;
    const administrative = fifthRefusal(before, after, payload);
    const reply = events.find(x => x.kind === 'delivery' && x.token === token && typeof x.body === 'object' && x.body.kind === 'reply');
    const relayed = sender.party === 'relay' || sender.party === 'steward';
    const expected: RefusalObligation = { token, generation, sender: sender as unknown as Fields, operation, payload, reply: receipt.reply, administrative };
    const live = observed.get(e.commit.commit);
    // An unreported durable write may have no living observer. Its durable relation can still be checked.
    const beforeState = live === undefined ? held?.unmoved(before) : live.before;
    const afterState = live === undefined ? held?.unmoved(after) : live.after;
    checkRefusalEffect({
      // A run's fifth refusal ends it, which its administrative record states; any other leaves every view as it was.
      before: { commits: before, state: administrative.length > 0 ? undefined : beforeState },
      after: { commits: after, state: administrative.length > 0 ? undefined : afterState },
      // A reply a fault kept from its sender is the receipt's still; one sent is judged as it was sent.
      reply: reply?.kind === 'delivery' && typeof reply.body === 'object' && reply.body.kind === 'reply' ? JSON.parse(reply.body.body)
        : relayed ? { token, generation, answer: 'refused', refused: (receipt.reply as Fields).refused } : receipt.reply,
    }, expected);
  }
}

/** Part 8 §7: the fifth distinct ordinal refused fails its run, in the refusal's own commit. */
function fifthRefusal(before: readonly StoredCommit[], after: readonly StoredCommit[], payload: Fields): readonly Fields[] {
  const from = payload.from as { run: unknown; ordinal: number } | undefined;
  if (from === undefined) return [];
  const run = JSON.stringify(from.run), ordinals = new Set<number>([from.ordinal]);
  const ledger = before.flatMap(records);
  for (const r of ledger) {
    const sent = r.kind === 'admission' ? (r.request as { from?: { run: unknown; ordinal: number } }).from : undefined;
    if (sent !== undefined && JSON.stringify(sent.run) === run && ledger.some(x => x.kind === 'receipt' && x.token === r.token && x.answer === 'refused')) ordinals.add(sent.ordinal);
  }
  if (ordinals.size < 5) return [];
  const commit = after.at(-1)!;
  return [{ kind: 'run ended', run: from.run, outcome: 'failed', failure: 'submissions refused',
    position: { commit: commit.commit, at: after.reduce((n, c) => n + c.entries.length, 0), n: 1 } }];
}

/** P7-I13: a request carrying a conformance input is admitted by no engine here. */
export function checkIngress(events: readonly Observed[], commits: readonly StoredCommit[]): void {
  const forced = (v: unknown): boolean => v !== null && typeof v === 'object' &&
    (Object.hasOwn(v, 'forcing') || Object.values(v).some(forced));
  for (const e of events) {
    if (e.kind !== 'arrival' || e.arrival.kind !== 'request') continue;
    const { token, payload } = e.arrival;
    let sent: unknown;
    try { sent = JSON.parse(payload); } catch { continue; }
    if (!forced(sent)) continue;
    const named = commits.flatMap(records).filter(r => r.token === token);
    // A refusal's admission and receipt are the request's own, and change nothing (P7-I12 above); anything more is play.
    const refused = named.some(r => r.kind === 'receipt' && r.answer === 'refused');
    checkRejectedIngress({ admitted: named.length > 0 && !refused, before: [], after: refused ? named.filter(r => r.kind !== 'admission' && r.kind !== 'receipt') : named });
  }
}

/** P8-I6, membership: no `next` is built before M3, so a run that writes one states its dependencies, or is refused. */
export function checkMembership(commits: readonly LedgerCommit[], moments: readonly CommitMoment[], nexts: readonly NextObligation[], now: number): void {
  const begun = commits.some(c => c.entries.some(e => e.kind === 'call' && (e.payload as Fields).verb === 'next'));
  if (begun || nexts.length > 0) checkDependencies(commits, moments, nexts, now);
}
