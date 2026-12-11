// M1.24oh WIP, first binding slice: the independent book, warrant, written-audience,
// ledger-fold and stored-schema checkers at actual durable prefix observations.
// This does NOT yet bind held views, deliveries, opening/restore or full traffic;
// no milestone or manifest coverage follows from this slice alone.
import { deepStrictEqual } from 'node:assert/strict';
import { checkReportOrder } from './m1-report-observer.ts';
import { checkTraffic, type TrafficObligations } from './durability-invariants.ts';
import type { Boundary, Checkpoint, Observed } from '../support/harness.ts';
import { checkBook, InvariantFailure, type BookObligations } from './book-invariants.ts';
import { checkWarrants, checkAudiences, type WarrantObligations, type AudienceObligations } from './warrant-audience-invariants.ts';
import { decodeLedger, foldLedger } from './ledger-invariants.ts';
import { SchemaInvariant, checkSchemaBoundary } from './schema-invariants.ts';
import type { DurableObserver, DurablePointKind, DurablePoint } from '../support/invariant-history.ts';

/** From the independent script/schedule, before running the engine. Never made
 * by filtering the observed book or using the engine's fold. Each named point
 * is required, even when two successive points hold exactly the same prefix. */
export interface DurablePrefixContract {
  readonly kind: DurablePointKind;
  readonly engine: number;
  readonly commit: number;
  readonly book: BookObligations;
  readonly warrants: WarrantObligations;
  readonly audiences: AudienceObligations;
  readonly readable: Readonly<Record<string, readonly number[]>>;
}

export function durablePrefixObserver(expected: readonly DurablePrefixContract[]): DurableObserver {
  if (expected.length < 2 || !['acquire', 'resume'].includes(expected[0]!.kind) || expected.at(-1)!.kind !== 'end' ||
      expected.slice(0, -1).some(x => x.kind === 'end')) {
    throw new InvariantFailure('P9-I1', 'independent prefix census must begin with acquisition and end once');
  }
  const oracle = new SchemaInvariant();
  let i = 0;
  return point => {
    const want = expected[i++];
    if (want === undefined || want.kind !== point.kind || want.engine !== point.engine || want.commit !== point.head.commit ||
        (point.kind === 'end' && i !== expected.length)) {
      throw new InvariantFailure('P9-I1', 'missing, extra or misplaced durable observation at point ' + i);
    }
    checkBook(point.genesis, point.commits, want.book);
    checkWarrants(point.commits, want.warrants);
    checkAudiences(point.commits, want.audiences, []); // written audience only; real deliveries are the next binding slice
    // Explicitly only raw stored data here; held views need actual observations,
    // and must not be passed off as validated by this empty raw-view inventory.
    const id = 'durable:' + i;
    checkSchemaBoundary(oracle, { id, commits: point.commits, views: {} }, { id, commit: want.commit, views: {} });
    foldLedger(decodeLedger(point.commits), {
      validRecord: record => oracle.validate('urn:atra:zero:crash:record', record).valid,
      readable: want.readable,
    });
  };
}

/** The complete observed history of an append-only run, including the
 * physical observations retained when a checkpoint was taken. The newly
 * acquired store must exactly match its checkpoint; neither events nor the
 * copy alone are a substitute for the earlier physical observations.
 * The caller must still provide independent traffic obligations for the
 * whole schedule, and the checkpoint must have passed rehearsal. */
export function completeTrafficPoints(events: readonly Observed[], points: readonly DurablePoint[], from?: Checkpoint): readonly DurablePoint[] {
  if (from === undefined) {
    if (points[0]?.kind === 'resume') throw new InvariantFailure('P8-I1', 'resume lacks its checkpoint prefix');
    return points;
  }
  const prefix = from.durablePoints;
  const before = prefix?.at(-1);
  const resumed = points[0];
  if (prefix === undefined || before === undefined || prefix[0]?.kind !== 'acquire' ||
      prefix.some((p, i) => p.kind === 'end' || p.events > from.events.length ||
        (i > 0 && p.events < prefix[i - 1]!.events)) ||
      resumed?.kind !== 'resume' || resumed.events !== from.events.length ||
      resumed.engine !== from.lives || before.engine !== from.lives) {
    throw new InvariantFailure('P8-I1', 'missing or misplaced physical checkpoint observations');
  }
  try {
    deepStrictEqual(events.slice(0, from.events.length), from.events);
    deepStrictEqual(before.commits, from.store);
    deepStrictEqual(resumed.commits, from.store);
    deepStrictEqual(resumed.head, before.head);
    deepStrictEqual(resumed.genesis, before.genesis);
  } catch {
    throw new InvariantFailure('P8-I1', 'resumed physical prefix or event history differs from checkpoint');
  }
  return [...prefix, ...points];
}

/** Traffic for a single append-only run, including crash/restart or checkpoint
 * resumption. Cross-check every commit event with its actual durable store
 * observation before using the event trace. Restored generations remain a
 * separate obligation: do not collapse two branches at the same commit number. */
export function checkActualTraffic(events: readonly Observed[], points: readonly DurablePoint[], expected: TrafficObligations, from?: Checkpoint): void {
  checkAppendOnlyHistory(events, points, from);
  checkTraffic(events, expected);
}

/** Reconcile actual bytes with the append-only event trace. Used directly
 * when a mechanism has its own independent opening or traffic oracle. */
export function checkAppendOnlyHistory(events: readonly Observed[], points: readonly DurablePoint[], from?: Checkpoint): void {
  const reports = checkReportOrder(events);
  const commits = events.flatMap((e, i) => e.kind === 'commit' ? [{ e, i }] : []);
  const physical = completeTrafficPoints(events, points, from);
  const writes = physical.filter(p => p.kind === 'durable');
  if (commits.length !== writes.length) throw new InvariantFailure('P8-I1', 'missing actual durable write observation');
  for (const [i, { e, i: at }] of commits.entries()) {
    const p = writes[i]!;
    try {
      deepStrictEqual([p.engine, p.events, p.head.commit, p.commits.at(-1)], [e.engine, at + 1, e.commit.commit, e.commit]);
    } catch { throw new InvariantFailure('P8-I1', 'commit event differs from actual durable bytes or boundary'); }
  }
  for (const report of reports) {
    const write = writes.find(p => p.events === report.writeIndex + 1);
    try { deepStrictEqual(report.head, write?.head); }
    catch { throw new InvariantFailure('P8-I1', 'reported head differs from actual durable head'); }
  }
  checkAppendOnlyPrefixes(events.length, physical);
}

/** Each newly appended commit must match its report. Earlier commits must
 * retain the same bytes at later observations, including reacquisition and
 * end. Start with the actual initial store, which can contain a prefix. */
function checkAppendOnlyPrefixes(eventCount: number, points: readonly DurablePoint[]): void {
  const initial = points[0];
  if (initial?.kind !== 'acquire' || initial.events !== 0) {
    throw new InvariantFailure('P8-I1', 'missing initial physical acquisition');
  }

  const prefix = [...initial.commits];
  let seq = prefix.reduce((count, commit) => count + commit.entries.length, 0);
  let previousEvents = 0;
  for (const point of points) {
    if (!Number.isSafeInteger(point.events) || point.events < previousEvents || point.events > eventCount) {
      throw new InvariantFailure('P8-I1', 'physical observation outside its event history');
    }
    previousEvents = point.events;
    if (point.kind === 'durable') {
      // The durable write/report check above has already required this commit.
      const appended = point.commits.at(-1)!;
      prefix.push(appended);
      seq += appended.entries.length;
    }
    try {
      deepStrictEqual([point.genesis, point.head, point.commits],
        [initial.genesis, { commit: prefix.length, seq }, prefix]);
    } catch {
      throw new InvariantFailure('P8-I1', 'physical prefix changed without an observed append');
    }
  }
}

// M1.24oj slice: independent append-only traffic obligations at every observer
// event, including every fault boundary. Expectations are scripted before a
// run, never computed from its deliveries, receipt census or checkpoint.
export interface TrafficPrefixContract {
  readonly kind: Observed['kind'];
  readonly engine: number;
  readonly boundary?: Boundary;
  /** Cumulative number of attempted sends, including lost ones. */
  readonly sends: number;
  /** Tokens whose receipts must already be physically committed. */
  readonly receipts: readonly string[];
}

/** One instance per execution. A resumed run first replays its detached event
 * prefix through the same independent whole-schedule contracts. Physical
 * observations are reconciled at acquisition, each write, and end, not
 * manufactured from the event trace. This is still append-only: restore,
 * journal observations, and the complete mandatory invariant gate are separate. */
export function trafficPrefixAudit(contracts: readonly TrafficPrefixContract[], full: TrafficObligations) {
  const script = structuredClone(contracts);
  const obligations = structuredClone(full);
  const events: Observed[] = [];
  let wanted: TrafficObligations = { sends: [], answers: {}, ...(obligations.anchors === undefined ? {} : { anchors: obligations.anchors }) };
  return {
    observe(event: Observed): void {
      const want = script[events.length];
      if (want === undefined || want.engine !== event.engine || want.kind !== event.kind)
        throw new InvariantFailure('P8-I1', 'missing, extra or misplaced independent traffic prefix at event ' + (events.length + 1));
      try { deepStrictEqual(event.kind === 'boundary' ? event.boundary : undefined, want.boundary); }
      catch { throw new InvariantFailure('P8-I1', 'traffic prefix boundary differs from independent schedule'); }
      if (!Number.isSafeInteger(want.sends) || want.sends < wanted.sends.length || want.sends > obligations.sends.length ||
          new Set(want.receipts).size !== want.receipts.length ||
          want.receipts.some(t => !Object.hasOwn(obligations.answers, t)) ||
          Object.keys(wanted.answers).some(t => !want.receipts.includes(t))) {
        throw new InvariantFailure('P8-I4', 'invalid independent traffic prefix obligations');
      }
      wanted = {
        ...wanted, sends: obligations.sends.slice(0, want.sends),
        answers: Object.fromEntries(want.receipts.map(t => [t, obligations.answers[t]!])),
      };
      events.push(structuredClone(event));
      checkReportOrder(events);
      checkTraffic(events, wanted);
    },
    physical(points: readonly DurablePoint[], from?: Checkpoint): void {
      checkActualTraffic(events, points, wanted, from);
    },
    finish(): void {
      if (events.length !== script.length)
        throw new InvariantFailure('P8-I1', 'unreached independent traffic prefix obligations');
      checkTraffic(events, obligations);
    },
  };
}
