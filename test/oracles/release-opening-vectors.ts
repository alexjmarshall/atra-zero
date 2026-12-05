// Which release an opening runs under, and the release's correction it owes: Part 8, section 9 (step 1's release,
// step 3's opening record, phase 3's first commit and the table of what is owed), A74, and Part 11, section 8, pin 3
// ("a `next` of the old release interrupted mid-dependency, opened under a new bundle, finishes on the old release,
// and the new release's correction comes at a later opening with nothing begun"; "a store naming a release the
// bundle lacks refuses to open"). Written from the specification, without the engine (M1.18oc, first part).
//
// A store is summarised by what these rules read: the release each opening record names, in order; the releases the
// book's corrections name; and what else is begun (the table's rows other than a release's correction, which is
// computed here). A bundle is its current release, the releases it carries, and which release changes a view of this
// campaign from which. M1.20 binds to `ReleaseOpeningUnderTest` by building such a store on the conformance fixture,
// opening it under the bundle, and reporting what it wrote.
//
// Left to M1.18og: P8-L5's kills at every boundary of each phase (on F4), P8-L12's arrivals in phase 2, and ruling
// #27's atomic settlement replayed after restart. What waits for M3: the begun `next` itself (`next` is M3's); here it
// is only a row of the table that makes an opening find something begun. A release's correction's content (Part 1,
// section 10) is M1.13's and M1.20's; here only that it is the first commit of phase 3 and which release it names.
//
// One reading, stated so a reviewer can check it. Section 9 defines a correction as owed "while the latest opening
// names a release that changes a view ... from the release the opening before it named", and says "an opening that
// finds one owed writes it as the first commit of phase 3, so a fault between the opening's commit and the correction
// leaves it owed, never lost". After such a fault the next opening finds the correction owed (so something is begun,
// and it names the same release again); it is judged owed on the store as that opening finds it, before its own
// record, which is what "finds" and "never lost" say (Part 11, section 15's A74 note: owed "while no correction
// names the active release"). Judged only after its own record, the repeated release would make it owed no longer.
import { deepStrictEqual } from 'node:assert/strict';

/** Section 9's table of what is owed, without a release's correction (computed from the openings and corrections). */
export type Begun = 'next' | "fight's step" | "opening's turn" | 'finding' | 'answer' | 'pass' | 'ruling' | 'notice';

export interface Store {
  /** The release each *opening* record names, oldest first. */
  readonly openings: readonly string[];
  /** The releases named by the book's release corrections. */
  readonly corrections: readonly string[];
  readonly begun: readonly Begun[];
}

export interface Bundle {
  readonly current: string;
  readonly carries: readonly string[];
  /** `[from, to]`: release `to` changes a view of this campaign from release `from`. */
  readonly changes: readonly (readonly [string, string])[];
}

export type Opened =
  /** Refused before any check, nothing written; the steward told from outside the store. */
  | { readonly refused: 'release-missing'; readonly release: string; readonly store: Store }
  | {
      /** The release step 2's checks ran under. */
      readonly checkedUnder: string;
      /** The release the new opening record names. */
      readonly opening: string;
      /** The release correction written as phase 3's first commit, if one was owed (and the run wasn't killed first). */
      readonly correction: string | null;
      readonly store: Store;
    };

export interface ReleaseOpeningUnderTest {
  /** Open `store` under `bundle`. `killAfterOpening`: the engine is killed once the opening commit is durable,
   * before phase 3. `finish`: everything else begun is finished in phases 2 and 3 (and so not begun after). */
  open(store: Store, bundle: Bundle, opts?: { readonly killAfterOpening?: boolean; readonly finish?: boolean }): Opened;
}

const owedCorrection = (s: Store, b: Bundle): string | null => {
  const latest = s.openings.at(-1);
  const before = s.openings.at(-2);
  if (latest === undefined || before === undefined) return null;
  if (!b.changes.some(([f, t]) => f === before && t === latest)) return null;
  return s.corrections.includes(latest) ? null : latest;
};

/** The reference: section 9 and A74, read directly. */
export const reference: ReleaseOpeningUnderTest = {
  open(store, bundle, opts = {}) {
    const latest = store.openings.at(-1);
    if (latest !== undefined && !bundle.carries.includes(latest)) return { refused: 'release-missing', release: latest, store };
    const checkedUnder = latest ?? bundle.current;
    const anythingBegun = store.begun.length > 0 || owedCorrection(store, bundle) !== null;
    const opening = anythingBegun ? (latest as string) : bundle.current;
    const opened: Store = { ...store, openings: [...store.openings, opening] };
    if (opts.killAfterOpening) return { checkedUnder, opening, correction: null, store: opened };
    // Owed as the opening finds the store (a correction a fault left owed, S203), or made owed by its own record.
    const correction = owedCorrection(store, bundle) ?? owedCorrection(opened, bundle);
    const after: Store = {
      openings: opened.openings,
      corrections: correction ? [...opened.corrections, correction] : opened.corrections,
      begun: opts.finish ? [] : opened.begun,
    };
    return { checkedUnder, opening, correction, store: after };
  },
};

const r1r2: Bundle = { current: 'r2', carries: ['r1', 'r2'], changes: [['r1', 'r2']] };
const r2r3: Bundle = { current: 'r3', carries: ['r1', 'r2', 'r3'], changes: [['r1', 'r2'], ['r2', 'r3']] };

export interface Step { readonly bundle: Bundle; readonly kill?: boolean; readonly finish?: boolean; readonly expect: Omit<Extract<Opened, { opening: string }>, 'store'> | { readonly refused: 'release-missing'; readonly release: string } }
export interface Scenario { readonly name: string; readonly store: Store; readonly steps: readonly Step[] }

/** Worked by hand from section 9 and A74. */
export const scenarios: readonly Scenario[] = [
  { name: 'a campaign just created opens under the bundle\'s current release, owing no correction', store: { openings: [], corrections: [], begun: [] },
    steps: [{ bundle: r1r2, expect: { checkedUnder: 'r2', opening: 'r2', correction: null } }] },
  { name: 'pin 3: a `next` begun under r1 finishes on r1 under r2\'s bundle; r2 and its correction come at the next opening with nothing begun',
    store: { openings: ['r1'], corrections: [], begun: ['next'] },
    steps: [
      { bundle: r1r2, finish: true, expect: { checkedUnder: 'r1', opening: 'r1', correction: null } },
      { bundle: r1r2, expect: { checkedUnder: 'r1', opening: 'r2', correction: 'r2' } },
      { bundle: r1r2, expect: { checkedUnder: 'r2', opening: 'r2', correction: null } },
    ] },
  { name: 'a fault between the opening and its correction leaves the correction owed, never lost (S203)',
    store: { openings: ['r1'], corrections: [], begun: [] },
    steps: [
      { bundle: r1r2, kill: true, expect: { checkedUnder: 'r1', opening: 'r2', correction: null } },
      // The owed correction is begun work: the opening names r2 again, even under a bundle whose current is r3.
      { bundle: r2r3, expect: { checkedUnder: 'r2', opening: 'r2', correction: 'r2' } },
      { bundle: r2r3, expect: { checkedUnder: 'r2', opening: 'r3', correction: 'r3' } },
    ] },
  { name: 'a release that changes no view of this campaign owes no correction',
    store: { openings: ['r1'], corrections: [], begun: [] },
    steps: [{ bundle: { current: 'r2', carries: ['r1', 'r2'], changes: [] }, expect: { checkedUnder: 'r1', opening: 'r2', correction: null } }] },
  { name: 'a store naming a release the bundle lacks refuses to open, writing nothing, begun work or not',
    store: { openings: ['r1', 'r2'], corrections: ['r2'], begun: ['pass'] },
    steps: [
      { bundle: { current: 'r3', carries: ['r1', 'r3'], changes: [] }, expect: { refused: 'release-missing', release: 'r2' } },
      { bundle: r2r3, finish: true, expect: { checkedUnder: 'r2', opening: 'r2', correction: null } },
    ] },
  { name: 'a store with nothing begun opened twice under one bundle names its release once changed, then the same',
    store: { openings: ['r2'], corrections: [], begun: [] },
    steps: [
      { bundle: r2r3, expect: { checkedUnder: 'r2', opening: 'r3', correction: 'r3' } },
      { bundle: r2r3, expect: { checkedUnder: 'r3', opening: 'r3', correction: null } },
    ] },
];

/** Plays each scenario on `system`, failing on the first step that differs, and on any write by a refused opening. */
export function check(system: ReleaseOpeningUnderTest): void {
  for (const sc of scenarios) {
    let store = sc.store;
    sc.steps.forEach((st, i) => {
      const got = system.open(store, st.bundle, { ...(st.kill ? { killAfterOpening: true } : {}), ...(st.finish ? { finish: true } : {}) });
      const { store: next, ...rest } = got;
      deepStrictEqual(rest, st.expect, `${sc.name}, opening ${i + 1}`);
      if ('refused' in got) deepStrictEqual(next, store, `${sc.name}, opening ${i + 1}: a refused opening wrote`);
      store = next;
    });
  }
}
