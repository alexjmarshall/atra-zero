// O4(b/c): backing reads are not the acquiring engine's own read.
import { InvariantFailure } from './book-invariants.ts';
import type { DurablePoint } from '../support/invariant-history.ts';
import type { Observed, PortObservation } from '../support/harness.ts';

export function checkAcquiringReads(points: readonly DurablePoint[], ports: readonly PortObservation[]): void {
  const acquisitions = points.map((point, i) => ({ point, i }))
    .filter(({ point }) => point.kind === 'acquire' || point.kind === 'resume');
  const reads = ports.filter(p => p.kind === 'head-read' && p.acquisition !== null);
  if (reads.length !== acquisitions.length) {
    throw new InvariantFailure('P9-I1', 'missing or extra acquiring-life read');
  }
  for (const [n, { point, i }] of acquisitions.entries()) {
    const read = reads[n]!;
    if (read.kind !== 'head-read' || read.engine !== point.engine || read.acquisition !== point.kind ||
        read.at < point.at || read.events < point.events ||
        (points[i + 1] !== undefined && read.events > points[i + 1]!.events) ||
        (points[i + 1]?.kind === 'durable' && read.events === points[i + 1]!.events)) {
      throw new InvariantFailure('P9-I1', 'acquiring-life read at wrong boundary');
    }
    if (read.head.commit !== point.head.commit || read.head.seq !== point.head.seq) {
      throw new InvariantFailure('P7-I1', 'acquiring-life read differs from backing head');
    }
  }
}

export type Wake = Exclude<PortObservation, { kind: 'head-read' }>;
export interface WakePlan {
  /** Independently scripted operations before the checkpoint; empty from start. */
  readonly prefix: readonly Wake[];
  /** Independently scripted operations in this invocation (including rearming). */
  readonly invocation: readonly Wake[];
}
/** Validate and detach the plan before entering the driver. */
export function takeWakePlan(plan: WakePlan): WakePlan {
  const valid = (w: Wake): boolean => w !== null && typeof w === 'object' &&
    ['arm', 'disarm', 'fire'].includes(w.kind) && Number.isSafeInteger(w.engine) && w.engine > 0 &&
    Number.isFinite(w.at) && Number.isSafeInteger(w.events) && w.events >= 0 &&
    (w.kind === 'disarm' ? !('deadline' in w) : Number.isFinite(w.deadline));
  if (plan === undefined || plan === null || !Array.isArray(plan.prefix) || !Array.isArray(plan.invocation) ||
      !plan.prefix.every(valid) || !plan.invocation.every(valid)) {
    throw new InvariantFailure('P9-I1', 'missing or malformed independent wake plan');
  }
  return structuredClone(plan);
}
/** Compare the full invocation's timer operations with an independently
 * authored plan, including superseded arms and actual deadline boundaries. */
export function checkWakeObservations(ports: readonly PortObservation[], events: readonly Observed[],
  expected: readonly Wake[]): void {
  const wakes = ports.filter(p => p.kind !== 'head-read');
  if (wakes.length !== expected.length) {
    throw new InvariantFailure('P9-I1', 'missing or extra wake observation');
  }
  for (const [i, wake] of wakes.entries()) {
    const want = expected[i]!;
    if (wake.kind !== want.kind || wake.engine !== want.engine || wake.at !== want.at ||
        wake.events !== want.events ||
        ('deadline' in wake ? wake.deadline : null) !== ('deadline' in want ? want.deadline : null)) {
      throw new InvariantFailure('P8-I6', 'wake observation differs from independent deadline plan');
    }
    if (wake.kind === 'fire') {
      const event = events[wake.events];
      if (wake.at < wake.deadline || event?.kind !== 'boundary' || event.engine !== wake.engine ||
          event.at !== wake.at || event.boundary.class !== 'time' || event.boundary.moment !== 'deadline') {
        throw new InvariantFailure('P8-I6', 'wake fire differs from actual deadline boundary');
      }
    }
  }
}
