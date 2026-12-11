// M1.25o — Part 8 §§3, 12–14, narrowed by the 11 December done-line ruling.
// The harness supplies the trace and executes the faults. This module neither
// creates an expected engine outcome nor awards coverage to a planned fault.
import { deepStrictEqual, ok } from 'node:assert/strict';
import type { Boundary, Fault, Observed, Schedule } from '../support/harness.ts';

type BoundaryEvent = Extract<Observed, { kind: 'boundary' }>;
export const boundaries = (events: readonly Observed[]): BoundaryEvent[] =>
  events.filter((e): e is BoundaryEvent => e.kind === 'boundary');

/** Down and step are milliseconds. The power-cut/torn physical adapter tests
 * are separate: a harness kill is not evidence of a physical power failure. */
export function faultsAt(boundary: Boundary, timed: boolean, engineAlive = true): Fault[] {
  const result: Fault[] = [];
  const add = (verdict: Fault['verdict']) => result.push({ boundary, verdict });
  const inStore = boundary.class === 'store' && boundary.moment === 'in the store';
  if (engineAlive) {
    const times = timed ? [[0, 0], [30_000, 0], [120_000, 0],
      [30_000, -60_000], [30_000, 60_000], [120_000, -60_000], [120_000, 60_000]] as const : [[0, 0]] as const;
    for (const [down, step] of times) {
      for (const present of inStore ? [false, true] : [false]) {
        add({ killed: true, present, down, step });
      }
    }
    if (inStore) add('write failed');
  }
  if (boundary.class === 'party') add('party killed');
  if ((boundary.class === 'send' && boundary.moment === 'sent') ||
      (boundary.class === 'party' && ['outbox sent', 'submission sent', 'seed asked'].includes(boundary.moment))) add('lost');
  return result;
}

/** Check both the recorded fault schedule and the actual boundary trace.
 * A planned but unreached or misidentified fault must not count. */
export function reached(events: readonly Observed[], recorded: string, faults: readonly Fault[]): void {
  const trace = boundaries(events);
  deepStrictEqual((JSON.parse(recorded) as Schedule).faults, faults, 'actual fault schedule');
  let last = 0;
  for (const fault of faults) {
    ok(fault.boundary.ordinal > last, 'faults must be distinct and in trace order');
    last = fault.boundary.ordinal;
    const matches = trace.filter(e => e.boundary.ordinal === last);
    deepStrictEqual(matches.map(e => e.boundary), [fault.boundary], 'actual fault boundary');
  }
}

/** The second fault is selected from the first fault's actual continuation,
 * not from the clean execution. During a kill's downtime a party can act,
 * but a second engine kill there would kill no engine. Include the entire
 * continuation rather than guessing where recovery has drained. */
export function continuation(events: readonly Observed[], first: Fault, timed: boolean): Fault[] {
  const trace = boundaries(events);
  const at = trace.find(e => e.boundary.ordinal === first.boundary.ordinal);
  ok(at, 'missing first fault in continuation trace');
  deepStrictEqual(at.boundary, first.boundary);
  return trace.filter(e => e.boundary.ordinal > first.boundary.ordinal)
    .flatMap(e => faultsAt(e.boundary, timed, typeof first.verdict !== 'object' || e.engine > at.engine));
}


/** One simple table, counted from the last actually reached fault in a
 * successful single or double run. No planned/failed run is credited. */
export function coverageTable(kind: string, scenario: string, diagnostic: (line: string) => void) {
  const rows = new Map<string, number>();
  return {
    count(recorded: string) {
      const { faults } = JSON.parse(recorded) as Schedule;
      const f = faults.at(-1);
      ok(f !== undefined && (faults.length === 1 || faults.length === 2));
      const { class: cls, moment, message, party } = f.boundary;
      const identity = [cls, moment, message, party].filter(x => x !== undefined).join(':');
      const fault = typeof f.verdict === 'object'
        ? 'kill ' + (f.verdict.present ? 'present' : 'absent') + ' down=' + f.verdict.down + ' step=' + f.verdict.step
        : f.verdict;
      const key = [kind, identity, fault, scenario, faults.length === 1 ? 'single' : 'second'].join(' | ');
      rows.set(key, (rows.get(key) ?? 0) + 1);
    },
    finish() {
      diagnostic('commit kind | boundary | fault | scenario | position | result');
      for (const [key, n] of [...rows].sort(([a], [b]) => a.localeCompare(b))) diagnostic(key + ' | ' + n + ' passed');
    },
  };
}
