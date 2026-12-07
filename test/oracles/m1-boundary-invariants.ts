// M1.24oh WIP, first binding slice: the independent book, warrant, written-audience,
// ledger-fold and stored-schema checkers at actual durable prefix observations.
// This does NOT yet bind held views, deliveries, opening/restore or full traffic;
// no milestone or manifest coverage follows from this slice alone.
import { deepStrictEqual } from 'node:assert/strict';
import { checkTraffic, type TrafficObligations } from './durability-invariants.ts';
import type { Checkpoint, Observed } from '../support/harness.ts';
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
  const commits = events.flatMap((e, i) => e.kind === 'commit' ? [{ e, i }] : []);
  const writes = completeTrafficPoints(events, points, from).filter(p => p.kind === 'durable');
  if (commits.length !== writes.length) throw new InvariantFailure('P8-I1', 'missing actual durable write observation');
  for (const [i, { e, i: at }] of commits.entries()) {
    const p = writes[i]!;
    try {
      deepStrictEqual([p.engine, p.events, p.head.commit, p.commits.at(-1)], [e.engine, at + 1, e.commit.commit, e.commit]);
    } catch { throw new InvariantFailure('P8-I1', 'commit event differs from actual durable bytes or boundary'); }
  }
  checkTraffic(events, expected);
}
