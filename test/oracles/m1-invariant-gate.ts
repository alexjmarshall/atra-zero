// M1.24or: fixed composition of the already independent state invariants.
// A physical prefix and the live view of that prefix are distinct observations.
// The caller must take the held observation after the report/observation of the
// commit (or after acquisition), not while a durable write is still unreported.
// Part 7 §§6–7, Part 8 §§12–15, Part 9 I1. No engine fold or renderer is used
// by the gate itself. This is not yet the full M1 run/restore gate.
import { deepStrictEqual } from 'node:assert/strict';
import { checkBook, checkBookChain, InvariantFailure } from './book-invariants.ts';
import { checkWarrants, checkAudiences, type AudienceObservation } from './warrant-audience-invariants.ts';
import { decodeLedger, foldLedger } from './ledger-invariants.ts';
import { checkRebuild, type HeldRebuild, type RebuildObligations, type RebuildProbe } from './rebuild-invariants.ts';
import { SchemaInvariant, checkSchemaBoundary, checkStoredSchemas } from './schema-invariants.ts';
import type { Head, Store, StoredCommit } from '../../src/core/ports/store.ts';
import type { DurablePrefixContract } from './m1-boundary-invariants.ts';

export interface M1StateBoundaryIdentity {
  readonly id: string;
  readonly kind: DurablePrefixContract['kind'];
  readonly engine: number;
  readonly commit: number;
}
export interface PhysicalStatePrefix {
  readonly head: Head;
  readonly genesis: string;
  readonly commits: readonly StoredCommit[];
}
// The raw checks are independent of scenario-specific expectations and can
// run on every real backing prefix. Existing state/traffic observers remain
// responsible for their stronger expectations when those inputs are available.
let sharedSchemas: SchemaInvariant | undefined;
export function checkM1PhysicalPrefix(prefix: PhysicalStatePrefix, shim = false): void {
  checkBookChain(prefix.genesis, prefix.commits);
  demand(prefix.commits.length === prefix.head.commit &&
    prefix.commits.reduce((n,c) => n + c.entries.length, 0) === prefix.head.seq,
    'P7-I1', 'physical head differs from book');
  // Harness self-tests use deliberately artificial records, not a campaign's
  // request ledger. Their chain still runs, as do their own scripted oracles.
  if (shim) return;
  const schema = sharedSchemas ??= new SchemaInvariant();
  checkStoredSchemas(schema, prefix.commits, 'shared hook');
  foldLedger(decodeLedger(prefix.commits), {
    validRecord: r => schema.validate('urn:atra:zero:crash:record', r).valid,
  });
}

export interface M1StateObservation {
  readonly id: string;
  readonly kind: M1StateBoundaryIdentity['kind'];
  readonly engine: number;
  readonly physical: PhysicalStatePrefix;
  readonly release: string;
  readonly held: HeldRebuild;
  readonly views: Readonly<Record<string, unknown>>;
  readonly reads: readonly AudienceObservation[];
  readonly probe: RebuildProbe;
}
export interface M1StateContract {
  readonly id: string;
  readonly prefix: DurablePrefixContract;
  readonly release: string;
  readonly rebuild: RebuildObligations;
  readonly viewSchemas: Readonly<Record<string, string>>;
  /** Independently scripted read/release/delivery census, not a filtered engine result. */
  readonly reads: readonly AudienceObservation[];
}
function demand(ok: unknown, id: string, detail: string): asserts ok {
  if (!ok) throw new InvariantFailure(id, detail);
}
function equal(a: unknown, b: unknown, id: string, detail: string): void {
  try { deepStrictEqual(a, b); } catch { throw new InvariantFailure(id, detail); }
}
const present = (x: unknown): boolean => x !== undefined && x !== null;
const array = (x: unknown): boolean => Array.isArray(x);
function members(x: unknown, keys: readonly string[]): boolean {
  return typeof x === 'object' && x !== null && keys.every(k =>
    Object.hasOwn(x, k) && present((x as Record<string, unknown>)[k]));
}

/** Run all eight state IDs against the same physical prefix. Required evidence
 * and independent obligations cannot be omitted in JS or at a cast boundary.
 * This never uses a rebuilt view as the live view or silently supplies {} or []
 * for missing schema, release, receipt, or reader observations. */
export function checkM1StatePrefix(actual: M1StateObservation, expected: M1StateContract, schema = new SchemaInvariant()): void {
  try { checkState(actual, expected, schema); }
  catch (error) {
    if (error instanceof InvariantFailure) throw error;
    throw new InvariantFailure('P9-I1', 'invalid combined state evidence: ' + String(error));
  }
}
function checkState(actual: M1StateObservation, expected: M1StateContract, schema: SchemaInvariant): void {
  demand(members(actual, ['id','kind','engine','physical','release','held','views','reads','probe']) &&
    members(expected, ['id','prefix','release','rebuild','viewSchemas','reads']),
    'P9-I1', 'missing combined state observation or obligation');
  const p = actual.physical, w = expected.prefix;
  demand(members(p, ['head','genesis','commits']) &&
    members(w, ['kind','engine','commit','book','warrants','audiences','readable']),
    'P9-I1', 'missing physical prefix or independent contract');
  demand(members(p.head, ['commit','seq']) && array(p.commits) &&
    p.commits.length === p.head.commit &&
    p.commits.reduce((n,c) => n + c.entries.length, 0) === p.head.seq,
    'P7-I1', 'inconsistent physical prefix');
  demand(actual.id === expected.id && actual.kind === w.kind && actual.engine === w.engine &&
    p.head.commit === w.commit, 'P9-I1', 'wrong combined state boundary identity');
  demand(members(actual.held, ['world','operational','released','replies','modelDeliveries']) &&
    members(expected.rebuild, ['world','operational','released','replies','modelDeliveries','ledgerCanaries']) &&
    ['world','operational','released','reply'].every(k =>
      typeof (actual.probe as unknown as Record<string, unknown>)[k] === 'function'),
    'P7-I11', 'missing held state or independent rebuild evidence');
  demand(Array.isArray(actual.reads) && Array.isArray(expected.reads),
    'P7-I8', 'missing actual read census or independent obligation');
  demand(typeof actual.release === 'string' && actual.release.length > 0 &&
    actual.release === expected.release, 'P7-I11', 'wrong or missing rules release');
  checkBook(p.genesis, p.commits, w.book);
  checkWarrants(p.commits, w.warrants);
  equal(actual.reads, expected.reads, 'P7-I8', 'read census differs from independent contract');
  checkAudiences(p.commits, w.audiences, actual.reads);
  checkSchemaBoundary(schema, { id: actual.id, commits: p.commits, views: actual.views },
    { id: expected.id, commit: w.commit, views: expected.viewSchemas });
  const ledger = decodeLedger(p.commits);
  foldLedger(ledger, { validRecord: r => schema.validate('urn:atra:zero:crash:record', r).valid,
    readable: w.readable });
  checkRebuild({ genesis: p.genesis, release: actual.release,
    entries: p.commits.flatMap(c => c.entries),
    ledger: p.commits.flatMap(c => c.records.map(r => JSON.parse(r.text))) },
    actual.held, actual.probe, expected.rebuild);
}

/** A mandatory census for the settled-state part of one execution. The
 * independent plan is authored before the run. Each observation is checked
 * immediately; omitted trailing observations fail at finish. Acquisition,
 * repeated views of one commit, and reacquisition have distinct labels.
 * Physical unreported writes are checked separately by the durable observer. */
export async function readStatePrefix(store: Store): Promise<PhysicalStatePrefix> {
  const head = structuredClone(await store.head());
  const genesis = await store.genesis();
  const commits = structuredClone(head.commit === 0 ? [] : await store.commits(1, head.commit));
  equal(await store.head(), head, 'P7-I1', 'store moved during held-state observation');
  demand(commits.length === head.commit &&
    commits.reduce((n,c) => n + c.entries.length, 0) === head.seq,
    'P7-I1', 'inconsistent physical prefix');
  return structuredClone({ head, genesis, commits });
}

/** The whole identity census is fixed before execution; the observation-time
 * contract can independently hash the observed canonical bytes and validate
 * free prose without predicting an unspecified exact string. It must still
 * match the precommitted point, and may not omit any of its obligations. */
export function m1StateAudit(expected: readonly M1StateBoundaryIdentity[]) {
  demand(Array.isArray(expected) && expected.length > 0 && expected.every(p =>
    p !== null && typeof p === 'object' && typeof p.id === 'string' && p.id.length > 0 &&
    ['acquire', 'resume', 'durable', 'end'].includes(p.kind) &&
    Number.isSafeInteger(p.engine) && p.engine > 0 && Number.isSafeInteger(p.commit) && p.commit >= 0),
    'P9-I1', 'empty or malformed independent state census');
  const plan = structuredClone(expected);
  demand(new Set(plan.map(p => p.id)).size === plan.length, 'P9-I1', 'duplicate independent state census');
  const schema = new SchemaInvariant();
  let at = 0;
  let failure: InvariantFailure | undefined;
  const checked = (fn: () => void): void => {
    if (failure !== undefined) throw failure;
    try { fn(); }
    catch (error) {
      failure = error instanceof InvariantFailure ? error :
        new InvariantFailure('P9-I1', 'invalid combined state audit: ' + String(error));
      throw failure;
    }
  };
  return {
    observe(actual: M1StateObservation, contract: M1StateContract): void {
      checked(() => {
        const w = plan[at];
        demand(w !== undefined, 'P9-I1', 'unlisted combined state observation');
        demand(members(contract, ['id','prefix']) && members(contract.prefix, ['kind','engine','commit']) &&
          contract.id === w.id && contract.prefix.kind === w.kind &&
          contract.prefix.engine === w.engine && contract.prefix.commit === w.commit,
          'P9-I1', 'combined state contract differs from precommitted census');
        checkM1StatePrefix(actual, contract, schema);
        at++;
      });
    },
    finish(): void {
      checked(() => demand(at === plan.length, 'P9-I1', 'unreached combined state obligations'));
    },
  };
}
