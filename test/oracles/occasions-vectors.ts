// What a preparer occasion must come to, whatever runs it: Part 8, section 7 (*A run*, *A submission*, *The
// steward's release*, *Notices*), section 9 (*The steward's notices*), section 8's order, case P8-L6 (section 16),
// and the designer's ruling #22 (section 30: a death confirmed as its deadline falls due; a notice acknowledged
// twice). Written from the specification, without the engine. M1.15 and M1.16 bind to `OccasionsUnderTest` by
// playing each schedule on one made-up occasion with a scripted conformance preparer and reporting what the store
// and the ledger hold; occasions.test.ts runs a small reference and broken copies of it.
//
// Times are seconds of the operational clock. A run's deadline is its start plus 300 (Part 6's five minutes).
// Every commit is durable the instant it is made, except the one a `die-at-commit` step names. The engine's life
// is 1 until the first opening and goes up by one at each. A schedule is played to its last step and no further.
//
// Left to others: that every run's packet is the same bytes (here only its `as_of` is compared; the packet is
// Part 6's and M3's), and P8-L6's finding at each of A34's boundaries on Part 7's three-batch and two-batch
// fixtures, which need those fixtures and the reference system (M1.23o). Play written before an occasion's first
// run starts is tested here on an answer, whose run waits behind a delivery that became eligible first (section 8);
// the finding's version, where the `next` that wrote its *waiting* step holds unrelated play behind the finding's
// runs (section 8, *While a `next` is in progress*), needs the writer's whole order and is left to M1.23o's
// reference. Not modelled: the exhausted finding's search staying *waiting* and `next` refused `finding-waiting`
// (M3's `next`); a submission's candidates (only its reply is compared, so the late submission's and its rerun's
// differing candidates are left to M1.23o); the request's resend timing beyond what a schedule's instants show.
import { deepStrictEqual } from 'node:assert/strict';

export type Kind = 'finding' | 'answer' | 'pass' | 'ruling';

export type Step =
  /** The occasion made owed, by a batch whose last entry is `cutoff`. */
  | { readonly at: number; readonly do: 'owed'; readonly kind: Kind; readonly cutoff: number;
      /** Unrelated play delivered while the commit that made the occasion owed was at the store, so eligible
       * before the occasion and written before its first run starts (section 8), to book position `delivered`. */
      readonly delivered?: number }
  /** Unrelated play writes, to book position `to`. */
  | { readonly at: number; readonly do: 'play'; readonly to: number }
  /** The preparer submits for run `run` of life `life`, with its ordinal; the writer's checks accept or refuse it. */
  | { readonly at: number; readonly do: 'submit'; readonly run: number; readonly life: number; readonly ordinal: number; readonly verdict: 'accept' | 'refuse' }
  /** The supervisor confirms the death of the preparer of run `run` of life `life` (a delivery). */
  | { readonly at: number; readonly do: 'died'; readonly run: number; readonly life: number }
  /** The running run's request lost while connected; the transport sends it again (section 7). It confirms
   * nothing and costs time, never an attempt. */
  | { readonly at: number; readonly do: 'lost' }
  /** The preparer's connection lost, or restored. Neither confirms anything. */
  | { readonly at: number; readonly do: 'disconnect' | 'reconnect' }
  /** The steward asks for a release, with his token. */
  | { readonly at: number; readonly do: 'release'; readonly token: string }
  /** The steward acknowledges the first notice raised, with his token (a resend if the token was used before). */
  | { readonly at: number; readonly do: 'ack'; readonly token: string }
  /** The engine killed at the store call of its next commit (or, with `after`, of the commit after that many more):
   * that commit is not made. */
  | { readonly at: number; readonly do: 'die-at-commit'; readonly after?: number }
  | { readonly at: number; readonly do: 'kill' }
  | { readonly at: number; readonly do: 'open' }
  /** Nothing happens; the schedule is played to here. */
  | { readonly at: number; readonly do: 'end' };

export interface Run {
  readonly number: number;
  readonly life: number;
  readonly as_of: number;
  /** The release's token, for a run of an authorised number. */
  readonly release?: string;
  readonly ended: 'running' | 'committed' | 'failed' | 'interrupted';
  readonly why?: 'timed out' | 'submissions refused' | 'preparer died';
}

export interface Outcome {
  readonly runs: readonly Run[];
  readonly state: 'owed' | 'running' | 'exhausted' | 'closed prepared' | 'closed empty';
  /** Notices raised, in order: their kinds, and for preparer-exhausted the failures that exhausted it. */
  readonly notices: readonly { readonly kind: 'preparer-exhausted' | 'committed-empty'; readonly n?: number }[];
  /** Each token's reply: a submission's (`r<run>.l<life>.s<ordinal>`), a release's or an acknowledgement's. */
  readonly replies: Readonly<Record<string, 'accepted' | 'refused' | 'attempt-closed' | 'release granted' | 'release-pending' | 'acknowledged' | 'none'>>;
  /** How many *notice acknowledged* records the ledger holds. */
  readonly acknowledgements: number;
}

export interface Case { readonly name: string; readonly rule: string; readonly steps: readonly Step[]; readonly expect: Outcome }

export type OccasionsUnderTest = (steps: readonly Step[]) => Promise<Outcome>;

const run = (number: number, life: number, ended: Run['ended'], why?: Run['why'], as_of = 100, release?: string): Run =>
  ({ number, life, as_of, ...(release === undefined ? {} : { release }), ended, ...(why === undefined ? {} : { why }) });
const pass = { at: 0, do: 'owed', kind: 'pass', cutoff: 100 } as const;
const answer = { at: 0, do: 'owed', kind: 'answer', cutoff: 100 } as const;
const finding = { at: 0, do: 'owed', kind: 'finding', cutoff: 100 } as const;
const none = { notices: [], replies: {}, acknowledgements: 0 } as const;
const refuse = (at: number, ordinal: number, runNo = 1, life = 1): Step => ({ at, do: 'submit', run: runNo, life, ordinal, verdict: 'refuse' });
const accept = (at: number, runNo: number, life: number, ordinal = 1): Step => ({ at, do: 'submit', run: runNo, life, ordinal, verdict: 'accept' });

export const cases: readonly Case[] = [
  {
    name: 'the pass: run 1 fails, killed before run 2 ends, run 2 fails again: empty, two failures, run 3 never starts',
    rule: 'P8-L6; section 7, interrupted never counts; the failure that makes two closes it, with its notice',
    steps: [pass, { at: 400, do: 'kill' }, { at: 500, do: 'open' }, { at: 900, do: 'end' }],
    expect: { ...none, runs: [run(1, 1, 'failed', 'timed out'), run(2, 1, 'interrupted'), run(2, 2, 'failed', 'timed out')], state: 'closed empty', notices: [{ kind: 'committed-empty' }] },
  },
  {
    name: 'the pass: run 1 fails, killed before run 2 ends, run 2 run again succeeds: committed',
    rule: 'P8-L6; section 7, a second run of the same number only after an interruption',
    steps: [pass, { at: 400, do: 'kill' }, { at: 500, do: 'open' }, accept(600, 2, 2)],
    expect: { ...none, runs: [run(1, 1, 'failed', 'timed out'), run(2, 1, 'interrupted'), run(2, 2, 'committed')], state: 'closed prepared', replies: { 'r2.l2.s1': 'accepted' } },
  },
  {
    name: 'the pass, its preparer\'s death confirmed in run 1: one failure, and run 2 decides as its script does',
    rule: 'P8-L6; section 7, *failed, preparer died*',
    steps: [pass, { at: 50, do: 'died', run: 1, life: 1 }, accept(60, 2, 1)],
    expect: { ...none, runs: [run(1, 1, 'failed', 'preparer died'), run(2, 1, 'committed')], state: 'closed prepared', replies: { 'r2.l1.s1': 'accepted' } },
  },
  {
    name: 'an answer to `starts` killed in its first run, twice: its interrupted runs are never counted',
    rule: 'P8-L6; section 7, interrupted, counted as a failure never; X5',
    steps: [answer, { at: 10, do: 'kill' }, { at: 20, do: 'open' }, { at: 30, do: 'kill' }, { at: 40, do: 'open' }, accept(50, 1, 3)],
    expect: { ...none, runs: [run(1, 1, 'interrupted'), run(1, 2, 'interrupted'), run(1, 3, 'committed')], state: 'closed prepared', replies: { 'r1.l3.s1': 'accepted' } },
  },
  {
    name: 'a finding exhausted, reopened, released, run 3 interrupted and run again on its grant, failed, released afresh',
    rule: 'P8-L6; section 7, *The steward\'s release*; *Notices*; every run carries the first run\'s cutoff',
    steps: [
      finding, { at: 100, do: 'play', to: 140 }, { at: 400, do: 'play', to: 180 },
      { at: 700, do: 'kill' }, { at: 800, do: 'open' }, { at: 900, do: 'release', token: 'rel-a' },
      { at: 950, do: 'release', token: 'rel-b' }, { at: 1000, do: 'kill' }, { at: 1100, do: 'open' },
      { at: 1150, do: 'release', token: 'rel-c' }, { at: 1500, do: 'release', token: 'rel-d' },
    ],
    expect: {
      runs: [
        run(1, 1, 'failed', 'timed out'), run(2, 1, 'failed', 'timed out'), run(3, 2, 'interrupted', undefined, 100, 'rel-a'),
        run(3, 3, 'failed', 'timed out', 100, 'rel-a'), run(4, 3, 'running', undefined, 100, 'rel-d'),
      ],
      state: 'running',
      notices: [{ kind: 'preparer-exhausted', n: 2 }, { kind: 'preparer-exhausted', n: 3 }],
      replies: { 'rel-a': 'release granted', 'rel-b': 'release-pending', 'rel-c': 'release-pending', 'rel-d': 'release granted' },
      acknowledgements: 0,
    },
  },
  {
    name: 'a release asked of a finding not exhausted is refused',
    rule: 'section 7, otherwise it is refused `release-pending`',
    steps: [finding, { at: 10, do: 'release', token: 'rel-a' }],
    expect: { ...none, runs: [run(1, 1, 'running')], state: 'running', replies: { 'rel-a': 'release-pending' } },
  },
  {
    name: 'releases resent exactly, granted and refused, while authorised, after the number fails and after a restart: each gets its stored reply and authorises nothing',
    rule: 'section 5, an exact resend gets its stored reply; section 7, a fresh release for the next number',
    steps: [
      finding, { at: 650, do: 'release', token: 'rel-a' }, { at: 700, do: 'release', token: 'rel-b' }, { at: 750, do: 'release', token: 'rel-a' },
      { at: 1000, do: 'release', token: 'rel-a' }, { at: 1010, do: 'release', token: 'rel-b' }, { at: 1020, do: 'kill' }, { at: 1030, do: 'open' },
      { at: 1040, do: 'release', token: 'rel-a' }, { at: 1050, do: 'release', token: 'rel-b' }, { at: 1100, do: 'release', token: 'rel-c' },
    ],
    expect: {
      runs: [run(1, 1, 'failed', 'timed out'), run(2, 1, 'failed', 'timed out'), run(3, 1, 'failed', 'timed out', 100, 'rel-a'), run(4, 2, 'running', undefined, 100, 'rel-c')],
      state: 'running',
      notices: [{ kind: 'preparer-exhausted', n: 2 }, { kind: 'preparer-exhausted', n: 3 }],
      replies: { 'rel-a': 'release granted', 'rel-b': 'release-pending', 'rel-c': 'release granted' },
      acknowledgements: 0,
    },
  },
  {
    name: 'five submissions refused, one resent; the engine killed at the store call of the fifth\'s commit',
    rule: 'P8-L6; section 7, refusals counted by distinct ordinal; the fifth and the failure both absent; X17',
    steps: [answer, refuse(10, 1), refuse(15, 1), refuse(20, 2), refuse(30, 3), refuse(40, 4), { at: 49, do: 'die-at-commit' }, refuse(50, 5), { at: 60, do: 'open' }],
    expect: {
      ...none, runs: [run(1, 1, 'interrupted'), run(1, 2, 'running')], state: 'running',
      replies: { 'r1.l1.s1': 'refused', 'r1.l1.s2': 'refused', 'r1.l1.s3': 'refused', 'r1.l1.s4': 'refused', 'r1.l1.s5': 'none' },
    },
  },
  {
    name: 'five submissions refused, the fifth\'s commit made: the refusal and the run\'s failure both present',
    rule: 'P8-L6; section 7, *failed, submissions refused*; X17',
    steps: [answer, refuse(10, 1), refuse(20, 2), refuse(30, 3), refuse(40, 4), refuse(50, 5)],
    expect: {
      ...none, runs: [run(1, 1, 'failed', 'submissions refused'), run(2, 1, 'running')], state: 'running',
      replies: { 'r1.l1.s1': 'refused', 'r1.l1.s2': 'refused', 'r1.l1.s3': 'refused', 'r1.l1.s4': 'refused', 'r1.l1.s5': 'refused' },
    },
  },
  {
    name: "five submissions refused, killed at the store call after the fifth's: the refusal and the failure both present",
    rule: "P8-L6; section 7, the fifth refusal's admission and receipt and the run's end in one commit; X17",
    steps: [answer, refuse(10, 1), refuse(20, 2), refuse(30, 3), refuse(40, 4), { at: 49, do: 'die-at-commit', after: 1 }, refuse(50, 5), { at: 60, do: 'open' }],
    expect: {
      ...none, runs: [run(1, 1, 'failed', 'submissions refused'), run(2, 2, 'running')], state: 'running',
      replies: { 'r1.l1.s1': 'refused', 'r1.l1.s2': 'refused', 'r1.l1.s3': 'refused', 'r1.l1.s4': 'refused', 'r1.l1.s5': 'refused' },
    },
  },
  {
    name: 'a late submission from an interrupted run is closed; the rerun\'s is committed, and its resend gets its reply',
    rule: 'P8-L6; section 7; X12',
    steps: [answer, { at: 10, do: 'kill' }, { at: 20, do: 'open' }, accept(30, 1, 1), accept(40, 1, 2), accept(50, 1, 2)],
    expect: { ...none, runs: [run(1, 1, 'interrupted'), run(1, 2, 'committed')], state: 'closed prepared', replies: { 'r1.l1.s1': 'attempt-closed', 'r1.l2.s1': 'accepted' } },
  },
  {
    name: 'the preparer\'s exit, the engine killed after committing the failure: failed once',
    rule: 'P8-L6; section 7, a failure counts once committed',
    steps: [answer, { at: 50, do: 'died', run: 1, life: 1 }, { at: 51, do: 'kill' }, { at: 60, do: 'open' }],
    expect: { ...none, runs: [run(1, 1, 'failed', 'preparer died'), run(2, 1, 'interrupted'), run(2, 2, 'running')], state: 'running' },
  },
  {
    name: 'the preparer\'s exit, the engine stopped before committing it: interrupted',
    rule: 'P8-L6; section 7, a confirmed death held only in memory leaves the run running; X4',
    steps: [answer, { at: 49, do: 'die-at-commit' }, { at: 50, do: 'died', run: 1, life: 1 }, { at: 60, do: 'open' }],
    expect: { ...none, runs: [run(1, 1, 'interrupted'), run(1, 2, 'running')], state: 'running' },
  },
  {
    name: 'the connection lost and restored within the deadline: the run goes on',
    rule: 'P8-L6; section 7, lost connectivity confirms nothing',
    steps: [answer, { at: 10, do: 'disconnect' }, { at: 20, do: 'reconnect' }, accept(30, 1, 1)],
    expect: { ...none, runs: [run(1, 1, 'committed')], state: 'closed prepared', replies: { 'r1.l1.s1': 'accepted' } },
  },
  {
    name: 'the request lost and sent again thirty seconds later: the run goes on and commits',
    rule: 'P8-L6; section 7, a request lost while connected costs time, never an attempt',
    steps: [answer, { at: 10, do: 'lost' }, accept(45, 1, 1)],
    expect: { ...none, runs: [run(1, 1, 'committed')], state: 'closed prepared', replies: { 'r1.l1.s1': 'accepted' } },
  },
  {
    name: "an answer owed with play written before its first run starts, and run again after a kill: both runs carry the batch's cutoff",
    rule: 'P8-L6; section 7, the first run fixes the cutoff at the last entry of the batch that made the occasion owed; section 8',
    steps: [{ ...answer, delivered: 120 }, { at: 10, do: 'kill' }, { at: 20, do: 'open' }, accept(30, 1, 2)],
    expect: { ...none, runs: [run(1, 1, 'interrupted'), run(1, 2, 'committed')], state: 'closed prepared', replies: { 'r1.l2.s1': 'accepted' } },
  },
  {
    name: 'the connection lost to the deadline: failed, timed out',
    rule: 'P8-L6; section 7, the run\'s deadline decides',
    steps: [answer, { at: 10, do: 'disconnect' }, { at: 310, do: 'reconnect' }],
    expect: { ...none, runs: [run(1, 1, 'failed', 'timed out'), run(2, 1, 'running')], state: 'running' },
  },
  {
    name: 'killed at the store call that commits the second failure with the empty pass: both absent',
    rule: 'P8-L6; section 7, never one without the others',
    steps: [pass, { at: 599, do: 'die-at-commit' }, { at: 700, do: 'open' }],
    expect: { ...none, runs: [run(1, 1, 'failed', 'timed out'), run(2, 1, 'interrupted'), run(2, 2, 'running')], state: 'running' },
  },
  {
    name: 'a death confirmed as its run\'s deadline falls due: the deadline first, timed out, and the next run untouched',
    rule: 'ruling #22 (section 30); section 8, a confirmation after its run has ended writes nothing',
    steps: [answer, { at: 300, do: 'died', run: 1, life: 1 }],
    expect: { ...none, runs: [run(1, 1, 'failed', 'timed out'), run(2, 1, 'running')], state: 'running' },
  },
  {
    name: 'a late confirmation, after its run was interrupted and run again, writes nothing',
    rule: 'ruling #22 (section 30), the same after a restart',
    steps: [answer, { at: 10, do: 'kill' }, { at: 20, do: 'open' }, { at: 30, do: 'died', run: 1, life: 1 }],
    expect: { ...none, runs: [run(1, 1, 'interrupted'), run(1, 2, 'running')], state: 'running' },
  },
  {
    name: 'a notice acknowledged twice, each with its own token, with resends before and after a restart',
    rule: 'ruling #22 (section 30); section 9, *The steward\'s notices*',
    steps: [
      pass, { at: 700, do: 'ack', token: 'ack-1' }, { at: 710, do: 'ack', token: 'ack-2' }, { at: 720, do: 'ack', token: 'ack-1' },
      { at: 730, do: 'kill' }, { at: 740, do: 'open' }, { at: 750, do: 'ack', token: 'ack-2' }, { at: 760, do: 'ack', token: 'ack-3' },
    ],
    expect: {
      runs: [run(1, 1, 'failed', 'timed out'), run(2, 1, 'failed', 'timed out')], state: 'closed empty', notices: [{ kind: 'committed-empty' }],
      replies: { 'ack-1': 'acknowledged', 'ack-2': 'acknowledged', 'ack-3': 'acknowledged' }, acknowledgements: 3,
    },
  },
];

export async function check(under: OccasionsUnderTest): Promise<void> {
  for (const c of cases) deepStrictEqual(await under(c.steps), c.expect, c.name);
}
