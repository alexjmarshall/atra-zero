// M1.24oh WIP, first binding slice: the independent book, warrant, written-audience,
// ledger-fold and stored-schema checkers at actual durable prefix observations.
// This does NOT yet bind held views, deliveries, opening/restore or full traffic;
// no milestone or manifest coverage follows from this slice alone.
import { checkBook, InvariantFailure, type BookObligations } from './book-invariants.ts';
import { checkWarrants, checkAudiences, type WarrantObligations, type AudienceObligations } from './warrant-audience-invariants.ts';
import { decodeLedger, foldLedger } from './ledger-invariants.ts';
import { SchemaInvariant, checkSchemaBoundary } from './schema-invariants.ts';
import type { DurableObserver, DurablePointKind } from '../support/invariant-history.ts';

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
