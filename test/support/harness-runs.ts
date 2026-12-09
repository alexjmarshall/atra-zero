// Whole runs of the conformance harness (Part 8, sections 12 and 13): a scenario in each of
// its orders, with a fault, and from a checkpoint.
import { deepStrictEqual } from 'node:assert';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import type { Store, StoredCommit } from '../../src/core/ports/store.ts';
import { checkBook, InvariantFailure, type BookObligations } from '../oracles/book-invariants.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import type { DurableObserver, DurablePoint } from './invariant-history.ts';
import { checkActualTraffic, trafficPrefixAudit, type TrafficPrefixContract } from '../oracles/m1-boundary-invariants.ts';
import type { TrafficObligations } from '../oracles/durability-invariants.ts';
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

export type ActualScenario = ScenarioInputs & {
  readonly kind: 'actual';
  readonly durableAudit: NonNullable<ScenarioInputs['durableAudit']>;
  readonly trafficObligations: NonNullable<ScenarioInputs['trafficObligations']>;
  readonly trafficPrefixes: NonNullable<ScenarioInputs['trafficPrefixes']>;
  readonly bindState: (schedule: Schedule, from: Checkpoint | undefined, points: readonly DurablePoint[]) => {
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

/** Plays a scenario, from a checkpoint if given one. */
export async function play(scenario: Scenario, from?: Checkpoint, between?: (harness: Harness) => Promise<void>): Promise<Outcome> {
  const { schedule, parties = {} } = scenario;
  const points: DurablePoint[] = [];
  let engine: Engine;
  let finishState: (() => Promise<void>) | undefined;
  if (scenario.kind === 'actual') {
    if (typeof scenario.bindState !== 'function' || typeof scenario.durableAudit !== 'function' ||
        typeof scenario.trafficObligations !== 'function' || typeof scenario.trafficPrefixes !== 'function') {
      throw new InvariantFailure('P9-I1', 'actual run lacks its physical, traffic or settled-state binding');
    }
    const state = scenario.bindState(schedule, from, points);
    if (typeof state?.engine !== 'function' || typeof state.finish !== 'function') {
      throw new InvariantFailure('P9-I1', 'actual run lacks its engine or settled-state completion check');
    }
    engine = state.engine;
    finishState = state.finish;
  } else {
    engine = scenario.engine;
  }
  const store = scenario.store?.() ?? new MemoryStore('{}');
  for (const commit of from?.store ?? []) await store.commit(structuredClone(commit));
  const observer = scenario.durableAudit?.(schedule, from);
  const traffic = scenario.trafficObligations?.(schedule);
  if (scenario.trafficObligations !== undefined && (observer === undefined || traffic === undefined)) {
    throw new InvariantFailure('P8-I1', 'traffic binding needs independent obligations and a physical audit');
  }
  const prefixes = scenario.trafficPrefixes?.(schedule);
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
  await finishState?.();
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
