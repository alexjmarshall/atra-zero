// The writer's order (Part 8, section 8): which item the writer takes next, and what it
// may take while a `next` is in progress. Pure: the caller gives the items and the clock.
//
// The writer asks only when it is free, so a commit once begun is never overtaken.

/** Where a ledger record stands. */
interface Position {
  readonly commit: number;
  readonly n: number;
}

interface Work {
  /** The operational instant it became, or becomes, eligible. */
  readonly at: number;
  /** The preparer's occasion it serves: a run to start, a run's deadline, a submission, a preparer's death. */
  readonly occasion?: string;
  /** The token of the request whose wait it settles: a wait's deadline. */
  readonly wait?: string;
  /** One of section 8's administrative records, which no `next` holds. */
  readonly administrative?: boolean;
}

/** A deadline, eligible while the clock is at or past it. */
export interface Timer extends Work {
  readonly kind: 'timer';
  readonly position: Position;
}

/** An occasion whose run may start, eligible from the commit that made it owed, whatever the clock does after. */
export interface Owed extends Work {
  readonly kind: 'owed';
  /** The book entry that made it owed (section 9's table), never its packet's cutoff. */
  readonly entry: number;
}

/** What has arrived, a preparer's confirmed death included, numbered in the order it was handed over. */
export interface Delivery extends Work {
  readonly kind: 'delivery';
  readonly arrival: number;
}

export type Item = Timer | Owed | Delivery;

/** What a `next` waits for (section 8's table). */
export interface Dependency {
  readonly occasion: string;
  /** For a search's end: the token of the `next`, whose wait this is. */
  readonly wait?: string;
  /** Its occasion has closed or, for a search's end, its wait is settled. */
  readonly ended: boolean;
  /** What it has made the `next` wait for in turn, as the pass does by logging a divergence. */
  readonly brings?: readonly Dependency[];
}

/** The occasions and waits the writer may serve while a `next` is in progress. */
export interface Hold {
  readonly occasions: ReadonlySet<string>;
  readonly waits: ReadonlySet<string>;
}

/** The hold of a `next` that waits for these. Both sets are empty once it can go on. */
export function holdFor(dependencies: readonly Dependency[]): Hold {
  const occasions = new Set<string>();
  const waits = new Set<string>();
  const add = (d: Dependency): void => {
    if (!d.ended) {
      occasions.add(d.occasion);
      if (d.wait !== undefined) waits.add(d.wait);
    }
    d.brings?.forEach(add);
  };
  dependencies.forEach(add);
  return { occasions, waits };
}

/** The item the writer takes next, if any may be taken. `hold` is given from a `next`'s head to its end. */
export function takeNext<T extends Item>(items: readonly T[], now: number, hold?: Hold): T | undefined {
  let first: T | undefined;
  for (const item of items) {
    if (item.kind === 'timer' && item.at > now) continue;
    if (hold !== undefined && !allowed(item, hold)) continue;
    if (first === undefined || compare(item, first) < 0) first = item;
  }
  return first;
}

function allowed(item: Item, hold: Hold): boolean {
  if (item.administrative === true) return true;
  return (item.occasion !== undefined && hold.occasions.has(item.occasion)) || (item.wait !== undefined && hold.waits.has(item.wait));
}

const RANK = { owed: 0, timer: 1, delivery: 2 } as const;

/**
 * The first to become eligible; at one instant, owed occasions by the entries that made
 * them owed, then timers by position, then deliveries as they arrived.
 */
function compare(a: Item, b: Item): number {
  if (a.at !== b.at) return a.at - b.at;
  if (a.kind === 'owed' && b.kind === 'owed') return a.entry - b.entry;
  if (a.kind === 'timer' && b.kind === 'timer') return a.position.commit - b.position.commit || a.position.n - b.position.n;
  if (a.kind === 'delivery' && b.kind === 'delivery') return a.arrival - b.arrival;
  return RANK[a.kind] - RANK[b.kind];
}
