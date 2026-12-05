// P8-L13's writer's order, run against a small reference written from Part 8, sections 8 and 9, and against
// broken copies of it, each of which some case must catch. The engine's writer (M1.14) binds to `check`.
import { rejects, strictEqual, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { cases, check, lawfulHandover, type Step, type WriterOrderUnderTest } from './writer-order-vectors.ts';

interface Faults {
  /** A `next` holds nothing back. */
  readonly noHold?: boolean;
  /** Only a `next`'s first need is let through. */
  readonly firstNeedOnly?: boolean;
  /** Owed occasions ordered by their packets' cutoffs. */
  readonly owedByCutoff?: boolean;
  /** Among items eligible together, timers before owed occasions. */
  readonly timersFirst?: boolean;
  /** Among items eligible together, deliveries before owed occasions and timers. */
  readonly deliveriesFirst?: boolean;
  /** Timers due together ordered by label. */
  readonly timersByLabel?: boolean;
  /** Deliveries arriving together ordered by sender, not hand-over. */
  readonly deliveriesBySender?: boolean;
  /** At opening, what was already eligible is taken before the `next`'s dependencies. */
  readonly heldFirstAtOpening?: boolean;
  /** Owed occasions remembered in memory, so a kill forgets them. */
  readonly owedInMemory?: boolean;
}

interface Item { readonly label: string; readonly rank: number; readonly eligible: number; readonly order: number; readonly cutoff?: number; readonly sender?: string; readonly needs?: readonly string[] }

function reference(f: Faults = {}): WriterOrderUnderTest {
  return async (steps: readonly Step[]): Promise<readonly string[]> => {
    const commits: string[] = [];
    let items: Item[] = [];
    let up = true;
    let opened = -Infinity;
    let handed = 0;
    let positions = 0;
    let next: { readonly label: string; readonly needs: readonly string[] } | undefined;
    const done = new Set<string>();

    const rank = (r: number): number => (f.timersFirst ? [1, 0, 2][r]! : f.deliveriesFirst ? [1, 2, 0][r]! : r);
    const key = (i: Item): number => (i.rank === 0 && f.owedByCutoff ? i.cutoff! : i.order);
    const compare = (a: Item, b: Item): number => {
      if (a.eligible !== b.eligible) return a.eligible - b.eligible;
      if (a.rank !== b.rank) return rank(a.rank) - rank(b.rank);
      if (a.rank === 1 && f.timersByLabel) return a.label < b.label ? -1 : 1;
      if (a.rank === 2 && f.deliveriesBySender && a.sender !== b.sender) return (a.sender ?? '') < (b.sender ?? '') ? -1 : 1;
      return key(a) - key(b);
    };
    const allowed = (i: Item): boolean => {
      if (next === undefined || f.noHold) return true;
      if (f.heldFirstAtOpening && i.eligible <= opened) return true;
      return (f.firstNeedOnly ? next.needs.slice(0, 1) : next.needs).includes(i.label);
    };
    const commit = (label: string): void => {
      commits.push(label);
      done.add(label);
      if (next !== undefined && next.needs.every((n) => done.has(n))) { commits.push(`${next.label}:end`); next = undefined; }
    };
    const drain = (t: number): void => {
      for (;;) {
        const i = items.filter((x) => x.eligible <= t && allowed(x)).sort(compare)[0];
        if (i === undefined) return;
        items = items.filter((x) => x !== i);
        if (i.needs !== undefined) { next = { label: i.label, needs: i.needs }; commits.push(`${i.label}:head`); continue; }
        commit(i.label);
      }
    };
    const act = (s: Step): void => {
      if (s.do === 'kill') { up = false; items = items.filter((i) => i.rank === 1 || (i.rank === 0 && !f.owedInMemory)); return; }
      if (s.do === 'open') {
        up = true; opened = s.at; commits.push('opening');
        items = items.map((i) => (i.rank === 0 ? { ...i, eligible: Math.max(i.eligible, s.at) } : i));
        return;
      }
      if (!up) return;
      if (s.do === 'timer') items.push({ label: s.label, rank: 1, eligible: s.due, order: ++positions });
      else if (s.do === 'owed') items.push({ label: s.label, rank: 0, eligible: s.at, order: s.entry, cutoff: s.cutoff });
      else if (s.do === 'deliver') items.push({ label: s.label, rank: 2, eligible: s.at, order: ++handed, ...(s.sender === undefined ? {} : { sender: s.sender }) });
      else items.push({ label: s.label, rank: 2, eligible: s.at, order: ++handed, needs: s.needs });
    };

    const queue = [...steps];
    let t = -Infinity;
    for (;;) {
      while (queue[0] !== undefined && queue[0].at <= t) act(queue.shift()!);
      if (up) drain(t);
      const later = up ? items.map((i) => i.eligible).filter((e) => e > t) : [];
      const at = Math.min(queue[0]?.at ?? Infinity, ...later);
      if (at === Infinity) break;
      t = at;
    }
    return commits;
  };
}

test('P8-L13: the reference meets every case', async () => {
  strictEqual(cases.length, 10);
  await check(reference());
});

const broken: Readonly<Record<string, Faults>> = {
  'a `next` that holds nothing back (X15)': { noHold: true },
  'a `next` that lets only its first need through': { firstNeedOnly: true },
  'owed occasions by their packets\' cutoffs': { owedByCutoff: true },
  'timers before owed occasions eligible with them': { timersFirst: true },
  'deliveries before owed occasions and timers eligible with them': { deliveriesFirst: true },
  'simultaneous timers by label': { timersByLabel: true },
  'simultaneous deliveries by sender': { deliveriesBySender: true },
  'held work taken before the `next`\'s dependencies at opening': { heldFirstAtOpening: true },
  'owed occasions forgotten by a kill': { owedInMemory: true },
};

for (const [name, faults] of Object.entries(broken)) {
  test(`P8-L13: a broken writer is caught: ${name}`, async () => {
    await rejects(check(reference(faults)));
  });
}

test('P8-L13: every schedule hands a sender\'s next item over only once the one before is final', () => {
  for (const c of cases) lawfulHandover(c);
  const lienhart = cases.find((c) => c.name.startsWith('Lienhart\'s two messages'))!;
  // Sol's M1.15o round 0 control: the second handed over at 3, while the first is held until the `next` ends.
  const premature = { ...lienhart, steps: lienhart.steps.map((s) => (s.do === 'deliver' && s.label === 'lienhart-2' ? { ...s, at: 3 } : s)) };
  throws(() => lawfulHandover(premature), /before lienhart-1 is final/);
});
