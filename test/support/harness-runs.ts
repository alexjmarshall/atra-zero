// Whole runs of the conformance harness (Part 8, sections 12 and 13): a scenario in each of
// its orders, with a fault, and from a checkpoint.
import { deepStrictEqual } from 'node:assert';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import type { Store, StoredCommit } from '../../src/core/ports/store.ts';
import { checkBook, InvariantFailure, type BookObligations } from '../oracles/book-invariants.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import type { DurableObserver, DurablePoint } from './invariant-history.ts';
import { checkActualTraffic, durablePrefixObserver, trafficPrefixAudit, type DurablePrefixContract, type TrafficPrefixContract } from '../oracles/m1-boundary-invariants.ts';
import type { TrafficObligations } from '../oracles/durability-invariants.ts';
import { m1StateAudit, type M1StateBoundaryIdentity, type M1StateContract, type M1StateObservation } from '../oracles/m1-invariant-gate.ts';
import { checkAcquiringReads, checkWakeObservations, takeWakePlan, type WakePlan } from '../oracles/m1-port-observers.ts';
import { Harness, type Boundary, type Checkpoint, type Fault, type Input, type Observed, type Party, type Ports, type Schedule } from './harness.ts';

interface ScenarioInputs {
  readonly schedule: Schedule;
  readonly parties?: { readonly [name: string]: Party };
  /** A new store at the scenario's beginning. */
  readonly store?: () => Store;
  /** Independent schedule-derived book contract; shim self-tests use no real book. */
  readonly bookObligations?: (schedule: Schedule) => BookObligations;
  /** Per-execution observer of independent physical obligations. */
  readonly durableAudit?: (schedule: Schedule, from?: Checkpoint) => DurableObserver;
  /** Independent full-schedule traffic obligations (including the trusted checkpoint prefix).
   * Partial runs may omit it; traffic always requires the physical audit. */
  readonly trafficObligations?: (schedule: Schedule) => TrafficObligations;
  /** Independently authored append-only event-prefix census for the whole schedule,
   * including any resumed prefix. */
  readonly trafficPrefixes?: (schedule: Schedule) => readonly TrafficPrefixContract[];
}

type Engine = (ports: Ports) => void | Promise<void>;

/** Shim runs and focused checker exercises may use only one observer. A
 * bound mechanism must also check its real settled state on every execution. */
export type PartialScenario = ScenarioInputs & {
  readonly kind?: 'partial';
  readonly engine: Engine;
};

export type StateObservation = (actual: M1StateObservation, expected: M1StateContract) => void;

export type ActualScenario = Omit<ScenarioInputs, 'durableAudit'> & {
  readonly kind: 'actual';
  /** A detached, independently scripted contract for every backing-store
   * observation, including writes which the killed life never hears about. */
  readonly physicalPrefixes: (schedule: Schedule, from?: Checkpoint) => readonly DurablePrefixContract[];
  readonly trafficObligations: NonNullable<ScenarioInputs['trafficObligations']>;
  readonly trafficPrefixes: NonNullable<ScenarioInputs['trafficPrefixes']>;
  /** The fake clock's actual arms/disarms/fires must match the script. */
  readonly wakePlan: (schedule: Schedule, from?: Checkpoint) => WakePlan;
  /** The runner owns the audit, physical pairing and completion check.
   * The binding supplies a precommitted census and actual held observations. */
  readonly bindState: (schedule: Schedule, from: Checkpoint | undefined, observe: StateObservation) => {
    readonly plan: readonly M1StateBoundaryIdentity[];
    readonly engine: Engine;
    readonly finish: () => Promise<void>;
  };
};

export type Scenario = PartialScenario | ActualScenario;

export interface Outcome {
  readonly events: readonly Observed[];
  readonly recorded: string;
  readonly store: readonly StoredCommit[];
  readonly devices: { readonly [name: string]: Json };
  readonly alive: boolean;
}

export const trace = ({ events }: Outcome): Boundary[] => events.flatMap((e) => (e.kind === 'boundary' ? [e.boundary] : []));

/** The held-state obligation belongs to the runner, not to a fixture's
 * finish callback. An unreported durable write in a dead life is still
 * checked physically; its held views can be observed only after acquisition.
 * Match by physical observation position, not merely by commit number. */
function actualState(scenario: ActualScenario, from: Checkpoint | undefined, points: readonly DurablePoint[]) {
  let audit: ReturnType<typeof m1StateAudit> | undefined;
  let failure: { error: unknown } | undefined;
  const matched = new Set<number>();
  const observe: StateObservation = (actual, expected) => {
    if (failure !== undefined) throw failure.error;
    try {
      const index = points.length - 1;
      const p = points[index];
      if (audit === undefined || p === undefined || actual.kind !== p.kind || actual.engine !== p.engine ||
          expected.prefix.commit !== p.head.commit) {
        throw new InvariantFailure('P9-I1', 'settled observation has no matching physical boundary');
      }
      try {
        deepStrictEqual(actual.physical, { head: p.head, genesis: p.genesis, commits: p.commits });
      } catch {
        throw new InvariantFailure('P7-I1', 'settled prefix differs from the harness backing store');
      }
      audit.observe(actual, expected);
      matched.add(index);
    } catch (error) {
      failure = { error };
      throw error;
    }
  };
  const state = scenario.bindState(scenario.schedule, from, observe);
  if (typeof state?.engine !== 'function' || typeof state.finish !== 'function' || !Array.isArray(state.plan)) {
    throw new InvariantFailure('P9-I1', 'actual run lacks its engine, independent state census or completion check');
  }
  audit = m1StateAudit(state.plan);
  const completedAudit = audit;
  return {
    engine: state.engine,
    async finish(harness: Harness) {
      if (failure !== undefined) throw failure.error;
      await state.finish();
      if (failure !== undefined) throw (failure as { error: unknown }).error;
      completedAudit.finish();
      // A fixture cannot evade the gate by omitting a settled boundary from
      // both its plan and observations. A successful live report settles a
      // batch. Present kills with no report, or kills at report, do not.
      for (const [index, p] of points.entries()) {
        let applicable = p.kind !== 'end' || harness.alive;
        if (p.kind === 'durable') {
          const report = harness.events[p.events];
          applicable = report?.kind === 'boundary' && report.engine === p.engine &&
            report.boundary.class === 'store' && report.boundary.moment === 'reported' &&
            !scenario.schedule.faults.some(f => f.boundary.ordinal === report.boundary.ordinal &&
              typeof f.verdict === 'object');
        }
        if (applicable && !matched.has(index)) {
          throw new InvariantFailure('P9-I1', 'missing settled observation at physical ' + p.kind + ' point ' + (index + 1));
        }
      }
    },
  };
}

/** Actual runs cannot supply a no-op physical audit. Construct the
 * observer from its independent contract before running the engine. */
function actualPhysicalAudit(scenario: ActualScenario, from?: Checkpoint): DurableObserver {
  const plan = scenario.physicalPrefixes(scenario.schedule, from);
  if (!Array.isArray(plan) || !plan.every(p => p !== null && typeof p === 'object' &&
      ['acquire', 'resume', 'durable', 'end'].includes(p.kind) &&
      Number.isSafeInteger(p.engine) && p.engine > 0 && Number.isSafeInteger(p.commit) && p.commit >= 0 &&
      ['book', 'warrants', 'audiences', 'readable'].every(key =>
        Object.hasOwn(p, key) && (p as unknown as Record<string, unknown>)[key] != null))) {
    throw new InvariantFailure('P9-I1', 'actual run lacks independent physical prefix contracts');
  }
  const observer = durablePrefixObserver(structuredClone(plan));
  return async point => {
    try { await observer(point); }
    catch (error) {
      if (error instanceof InvariantFailure) throw error;
      throw new InvariantFailure('P9-I1', 'invalid physical prefix evidence: ' + String(error));
    }
  };
}

/** Plays a scenario, from a checkpoint if given one. */
export async function play(scenario: Scenario, from?: Checkpoint, between?: (harness: Harness) => Promise<void>): Promise<Outcome> {
  const { schedule, parties = {} } = scenario;
  const points: DurablePoint[] = [];
  let engine: Engine;
  let finishState: ((harness: Harness) => Promise<void>) | undefined;
  let wakePlan: WakePlan | undefined;
  if (scenario.kind === 'actual') {
    if (typeof scenario.bindState !== 'function' || typeof scenario.physicalPrefixes !== 'function' ||
        typeof scenario.trafficObligations !== 'function' || typeof scenario.trafficPrefixes !== 'function' ||
        typeof scenario.wakePlan !== 'function') {
      throw new InvariantFailure('P9-I1', 'actual run lacks its physical, traffic or settled-state binding');
    }
    wakePlan = takeWakePlan(scenario.wakePlan(schedule, from));
    if (from === undefined) {
      checkWakeObservations([], [], wakePlan.prefix);
    } else {
      if (!Array.isArray(from.portObservations) || !Array.isArray(from.durablePoints)) {
        throw new InvariantFailure('P9-I1', 'audited resume lacks port checkpoint evidence');
      }
      // Prefix observations must survive resumption, not be filled from a
      // new writer's read or new timer arm after the cut.
      checkAcquiringReads(from.durablePoints, from.portObservations);
      checkWakeObservations(from.portObservations, from.events, wakePlan.prefix);
    }
    const state = actualState(scenario, from, points);
    engine = state.engine;
    finishState = state.finish;
  } else {
    if ('bindState' in scenario || 'physicalPrefixes' in scenario || typeof scenario.engine !== 'function') {
      throw new InvariantFailure('P9-I1', 'actual state binding cannot be run as a partial scenario');
    }
    engine = scenario.engine;
  }
  const store = scenario.store?.() ?? new MemoryStore('{}');
  for (const commit of from?.store ?? []) await store.commit(structuredClone(commit));
  const observer = scenario.kind === 'actual' ? actualPhysicalAudit(scenario, from) : scenario.durableAudit?.(schedule, from);
  const traffic = scenario.trafficObligations?.(schedule);
  if (scenario.kind === 'actual' && (typeof observer !== 'function' || traffic === undefined || traffic === null)) {
    throw new InvariantFailure('P9-I1', 'actual run lacks its physical observer or independent traffic obligations');
  }
  if (scenario.trafficObligations !== undefined && (observer === undefined || traffic === undefined)) {
    throw new InvariantFailure('P8-I1', 'traffic binding needs independent obligations and a physical audit');
  }
  const prefixes = scenario.trafficPrefixes?.(schedule);
  if (scenario.kind === 'actual' && !Array.isArray(prefixes)) {
    throw new InvariantFailure('P9-I1', 'actual run lacks independent traffic prefixes');
  }
  if (scenario.trafficPrefixes !== undefined && (prefixes === undefined || traffic === undefined || observer === undefined)) {
    throw new InvariantFailure('P8-I1', 'traffic prefixes need independent obligations and a physical audit');
  }
  const eventTraffic = prefixes === undefined || traffic === undefined ? undefined : trafficPrefixAudit(prefixes, traffic);
  const durableAudit: DurableObserver | undefined = observer === undefined ? undefined : async point => {
    if (traffic !== undefined) points.push(structuredClone(point));
    eventTraffic?.physical(points, from);
    await observer(point);
  };
  const harness = new Harness({ schedule, store, engine, parties, ...(from === undefined ? {} : { from }),
    ...(durableAudit === undefined ? {} : { durableAudit }),
    ...(eventTraffic === undefined ? {} : { eventAudit: eventTraffic.observe }) });
  await harness.run(between === undefined ? undefined : () => between(harness));
  eventTraffic?.finish();
  await finishState?.(harness);
  if (scenario.kind === 'actual') {
    checkAcquiringReads(points, harness.portObservations);
    checkWakeObservations(harness.portObservations, harness.events, wakePlan!.invocation);
  }
  const { commit } = await store.head();
  const committed = commit === 0 ? [] : await store.commits(1, commit);
  if (scenario.bookObligations !== undefined) {
    checkBook(await store.genesis(), committed, scenario.bookObligations(schedule));
  }
  if (traffic !== undefined) checkActualTraffic(harness.events, points, traffic, from);
  return {
    events: harness.events,
    recorded: harness.recorded,
    store: committed,
    devices: harness.devices,
    alive: harness.alive,
  };
}

/** The schedule in each order its barriers can release what they hold. */
export function orders(schedule: Schedule): Schedule[] {
  let all: Input[][] = [[]];
  for (const input of schedule.inputs) {
    const each = input.kind === 'barrier' ? permutations(input.order).map((order) => ({ ...input, order })) : [input];
    all = all.flatMap((before) => each.map((next) => [...before, next]));
  }
  return all.map((inputs) => ({ ...schedule, inputs }));
}

function permutations<T>(of: readonly T[]): T[][] {
  if (of.length < 2) return [[...of]];
  return of.flatMap((first, i) => permutations(of.filter((_, j) => j !== i)).map((rest) => [first, ...rest]));
}

/**
 * The clean run, and its checkpoints. One is trusted only if the run resumed from it with no
 * fault equals the uninterrupted one exactly; if any doesn't, the scenario has none, and its
 * faults are run from the start.
 */
export async function rehearse(scenario: Scenario): Promise<{ readonly clean: Outcome; readonly checkpoints: readonly Checkpoint[] }> {
  if (scenario.schedule.faults.length > 0) throw new RangeError('a clean run has no faults');
  const clean = await play(scenario);
  const checkpoints: Checkpoint[] = [];
  await play(scenario, undefined, async (harness) => {
    const checkpoint = await harness.checkpoint();
    if (checkpoint !== null) checkpoints.push(checkpoint);
  });
  for (const checkpoint of checkpoints) if (!(await resumes(scenario, checkpoint, clean))) return { clean, checkpoints: [] };
  return { clean, checkpoints };
}

/** Whether the run resumed from a checkpoint, with no fault, equals the uninterrupted run. */
export async function resumes(scenario: Scenario, checkpoint: Checkpoint, clean: Outcome): Promise<boolean> {
  let resumed: Outcome;
  try {
    resumed = await play(scenario, checkpoint);
  } catch (error) {
    // A broken invariant is a failed run, not a checkpoint optimisation miss.
    if (error instanceof InvariantFailure) throw error;
    return false;
  }
  try {
    deepStrictEqual(resumed, clean);
    return true;
  } catch {
    return false;
  }
}

/** Runs a scenario with one fault, from the last trusted checkpoint before it, or from the start. */
export async function faulted(scenario: Scenario, fault: Fault, checkpoints: readonly Checkpoint[] = []): Promise<Outcome> {
  const from = checkpoints.filter((c) => c.boundaries < fault.boundary.ordinal).at(-1);
  const outcome = await play({ ...scenario, schedule: { ...scenario.schedule, faults: [fault] } }, from);
  const { faults } = JSON.parse(outcome.recorded) as Schedule;
  if (canonicalJson(faults as unknown as Json) !== canonicalJson([fault] as unknown as Json)) throw new Error(`no boundary ${fault.boundary.ordinal} to fault`);
  return outcome;
}

/** A faulted run as the specification's `crash:fault` names it. */
export interface FaultRecord {
  readonly id: string;
  readonly case: string;
  readonly trace: string;
  readonly boundary: Boundary;
  readonly fault: 'killed' | 'power cut' | 'torn' | 'write failed' | 'lost' | 'party killed';
  readonly process: string;
  readonly direction?: 'to engine' | 'from engine';
  readonly present?: boolean;
  /** In seconds. */
  readonly down?: number;
  readonly step?: number;
}

/** What the harness does for a record. Cutting a write at a byte needs a store with bytes to cut. */
export function faultOf({ boundary, fault, present = false, down = 0, step = 0 }: FaultRecord): Fault {
  if (fault === 'torn') throw new RangeError("a torn write is the store's own test");
  if (fault !== 'killed' && fault !== 'power cut') return { boundary, verdict: fault };
  return { boundary, verdict: { killed: true, present, down: down * 1000, step: step * 1000 } };
}
