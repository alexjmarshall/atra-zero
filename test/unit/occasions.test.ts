// M1.15: the preparer's occasions (src/core/occasions.ts) bound to P8-L6's vectors (test/oracles/occasions-vectors.ts).
//
// Each schedule is played on one occasion through `Occasions`, with a store of durable commits kept here: every
// decision the module returns is committed whole or, at a `die-at-commit`, not at all, and an opening builds the
// occasions again from the commits alone, ending a run of an earlier life *interrupted* as phase 1 does. Due
// deadlines are taken before the step at the same instant (section 8: timers before deliveries; ruling #22).
//
// Deferred to M1.16 (the steward's releases and notices): the cases with a release or an acknowledgement. Their
// notices are written here only as the failure that makes two commits them, so the remaining cases' notices compare.
import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import type { OccasionKind, RecordDraft, Run as LedgerRun } from '../../src/core/ledger.ts';
import { takeNext, type Item } from '../../src/core/order.ts';
import { deliver, Occasions, RESEND_MS, RUN_MS, type Failure, type ReportDelivery, type RunTimer } from '../../src/core/occasions.ts';
import type { DurableCommit } from '../../src/core/waits.ts';
import { cases, type Kind, type Outcome, type Run, type Step } from '../oracles/occasions-vectors.ts';

const KEY = '["occasion","made-up"]';
const KINDS: Readonly<Record<Kind, OccasionKind>> = { finding: 'a finding', answer: 'an answer', pass: 'the pass', ruling: 'a ruling' };
const S = 1000;

function play(steps: readonly Step[]): Outcome {
  const commits: DurableCommit[] = [];
  let occasions = new Occasions();
  let owed: { kind: OccasionKind; cutoff: number } | undefined;
  let life = 1;
  let up = true;
  let dieAt: number | undefined;
  let entries = 0;
  const replies: Record<string, Outcome['replies'][string]> = {};

  const commit = (drafts: readonly (RecordDraft | Record<string, unknown>)[]): boolean => {
    if (dieAt === 0) { dieAt = undefined; up = false; return false; }
    if (dieAt !== undefined) dieAt -= 1;
    const n = commits.length + 1;
    const c: DurableCommit = { commit: n, entries: [], records: drafts.map((d, i) => ({ text: JSON.stringify({ ...d, position: { commit: n, at: entries, n: i } }) })) };
    commits.push(c);
    occasions.observe(c);
    return true;
  };
  const failureRecords = (f: Failure): (RecordDraft | Record<string, unknown>)[] => {
    if (f.closes === undefined) return [...f.records];
    if (f.closes === 'exhausted') return [...f.records, { kind: 'notice raised', notice: { kind: 'preparer-exhausted', concerns: { key: KEY, n: f.run.n } } }];
    entries += 1;
    return [...f.records, occasions.emptyClose(f, entries), { kind: 'notice raised', notice: { kind: 'committed-empty' } }];
  };
  const start = (at: number): void => {
    const drafts = occasions.starting(KEY, 1, life, at * S);
    if (drafts !== undefined) commit(drafts);
  };
  const failed = (f: Failure | undefined, at: number, extra: readonly Record<string, unknown>[] = []): boolean => {
    if (f === undefined) return false;
    if (commit([...extra, ...failureRecords(f)])) start(at);
    return true;
  };
  const timers = (t: number): void => {
    for (;;) {
      if (!up) return;
      const due = occasions.timers().filter((x) => x.at <= t * S).sort((a, b) => a.at - b.at)[0];
      if (due === undefined) return;
      if (!failed(occasions.onDeadline(due, due.at), due.at / S)) return;
    }
  };
  const runOf = (s: { run: number; life: number }): LedgerRun => ({ key: KEY, n: s.run, generation: 1, life: s.life });

  for (const s of steps) {
    timers(s.at);
    if (s.do === 'open') {
      up = true; life += 1;
      occasions = Occasions.from(commits);
      if (owed !== undefined) occasions.owe(KEY, owed.kind, owed.cutoff);
      const running = occasions.running(KEY);
      if (running !== undefined) commit([{ kind: 'run ended', run: running, outcome: 'interrupted' }]);
      start(s.at);
      continue;
    }
    if (!up) continue;
    switch (s.do) {
      case 'owed': owed = { kind: KINDS[s.kind], cutoff: s.cutoff }; occasions.owe(KEY, owed.kind, owed.cutoff); start(s.at); break;
      case 'die-at-commit': dieAt = s.after ?? 0; break;
      case 'kill': up = false; break;
      case 'lost': ok(occasions.sendsDue(s.at * S + RESEND_MS).length <= 1); break;
      case 'died': failed(occasions.onReport(deliver({ kind: 'exited', run: runOf(s) }, s.at * S, 1)), s.at); break;
      case 'disconnect': failed(occasions.onReport(deliver({ kind: 'lost', run: occasions.running(KEY) ?? runOf({ run: 1, life }) }, s.at * S, 1)), s.at); break;
      case 'submit': {
        const token = `r${s.run}.l${s.life}.s${s.ordinal}`;
        if (replies[token] !== undefined) break;
        const run = runOf(s);
        const admission = { kind: 'admission', token, operation: 'submission', request: { from: { run, ordinal: s.ordinal } } };
        const taken = occasions.admit(run, s.ordinal);
        if (taken.as === 'resend') break;
        if (taken.as === 'attempt-closed') { replies[token] = 'attempt-closed'; break; } // Admits and writes nothing.
        if (s.verdict === 'accept') {
          entries += 1;
          if (commit([admission, { kind: 'receipt', token, answer: 'wrote' }, ...occasions.onAccepted(run, entries)])) replies[token] = 'accepted';
          break;
        }
        const receipt = [admission, { kind: 'receipt', token, answer: 'refused' }];
        const f = occasions.onRefused(run, s.ordinal);
        if (f === undefined) { if (commit(receipt)) replies[token] = 'refused'; }
        else if (commit([...receipt, ...failureRecords(f)])) { replies[token] = 'refused'; start(s.at); }
        break;
      }
      default:
    }
  }
  for (const s of steps) if (s.do === 'submit') replies[`r${s.run}.l${s.life}.s${s.ordinal}`] ??= 'none';

  const records = commits.flatMap((c) => c.records.map((r) => JSON.parse(r.text) as Record<string, any>));
  const runs: Run[] = [];
  for (const r of records) {
    if (r.kind === 'run started') runs.push({ number: r.run.n, life: r.run.life, as_of: r.as_of, ended: 'running' });
    if (r.kind === 'run ended') {
      const i = runs.findIndex((x) => x.number === r.run.n && x.life === r.run.life && x.ended === 'running');
      runs[i] = { ...runs[i]!, ended: r.outcome, ...(r.failure === undefined ? {} : { why: r.failure }) };
    }
  }
  const closed = records.find((r) => r.kind === 'occasion closed');
  const state = occasions.state(KEY);
  return {
    runs,
    state: closed !== undefined ? (closed.outcome === 'committed' ? 'closed prepared' : 'closed empty') : state === 'exhausted' ? 'exhausted' : state === 'running' ? 'running' : 'owed',
    notices: records.filter((r) => r.kind === 'notice raised').map((r) => r.notice.kind === 'preparer-exhausted' ? { kind: r.notice.kind, n: r.notice.concerns.n } : { kind: r.notice.kind }),
    replies,
    acknowledgements: 0,
  };
}

const steward = (c: (typeof cases)[number]): boolean => c.steps.some((s) => s.do === 'release' || s.do === 'ack');

test('M1.15: the cases P8-L6 binds, played through the occasions', () => {
  const mine = cases.filter((c) => !steward(c));
  equal(mine.length, 17);
  for (const c of mine) deepStrictEqual(play(c.steps), c.expect, c.name);
});

test('M1.15: a run is numbered its failures plus one, with the first cutoff and a five-minute deadline', () => {
  const o = new Occasions();
  o.owe(KEY, 'a finding', 100);
  const [draft] = o.starting(KEY, 1, 1, 0)! as [Extract<RecordDraft, { kind: 'run started' }>];
  deepStrictEqual(draft, { kind: 'run started', run: { key: KEY, n: 1, generation: 1, life: 1 }, occasion_kind: 'a finding', as_of: 100, deadline: new Date(RUN_MS).toISOString() });
  deepStrictEqual(o.starting(KEY, 1, 1, 0), [draft], 'a second start before the record is durable proposes the same run');
});

test('M1.15: a finding with two failures is exhausted, and starts nothing without a release', () => {
  const out = play([{ at: 0, do: 'owed', kind: 'finding', cutoff: 100 }, { at: 700, do: 'end' }]);
  deepStrictEqual(out.runs.map((r) => [r.number, r.ended, r.why]), [[1, 'failed', 'timed out'], [2, 'failed', 'timed out']]);
  equal(out.state, 'exhausted');
  deepStrictEqual(out.notices, [{ kind: 'preparer-exhausted', n: 2 }]);
});

/** An occasion with run 1 of `life` durably started at operational time 0 (its deadline RUN_MS). */
function started(kind: OccasionKind, life = 1): { o: Occasions; commitEnd: (f: { records: readonly RecordDraft[] }) => void } {
  const o = new Occasions();
  o.owe(KEY, kind, 5);
  let n = 1;
  const record = (drafts: readonly RecordDraft[]): void => {
    n += 1;
    o.observe({ commit: n, entries: [], records: drafts.map((d, i) => ({ text: JSON.stringify({ ...d, position: { commit: n, at: 5, n: i } }) })) });
  };
  record(o.starting(KEY, 1, life, 0)!);
  return { o, commitEnd: (f) => record(f.records) };
}

test("r0-F2: the running run's request is sent every thirty seconds until its end is durable, past a deadline not yet committed", () => {
  const { o, commitEnd } = started('an answer');
  deepStrictEqual([0, RESEND_MS - 1, RESEND_MS].map((t) => o.sendsDue(t).length), [1, 0, 1]);
  // Sol's control: sent at 270 s; at 299.999 s nothing; at 300 s the deadline is due but uncommitted (the writer
  // busy, or the timer held behind a `next`), and the run is still running, so it is sent again.
  const { o: p } = started('an answer');
  deepStrictEqual([270_000, 299_999, RUN_MS, RUN_MS + RESEND_MS - 1, RUN_MS + RESEND_MS].map((t) => p.sendsDue(t).length), [1, 0, 1, 0, 1]);
  // The deadline's failure committed: nothing more is sent for that run.
  commitEnd(o.onDeadline(o.timers()[0]!, RUN_MS)!);
  deepStrictEqual(o.sendsDue(RUN_MS + 10 * RESEND_MS), []);
});

test('r1-F2: a resend is due thirty seconds after the last actual sending; an early call or a clock stepped back changes nothing', () => {
  // Sol's control: sent at 270 s, so due again at 300 s; the clock stepped back to 200 s and polled on the way.
  const { o } = started('an answer');
  deepStrictEqual([270_000, 200_000, 229_999, 230_000, 299_999, 300_000].map((t) => o.sendsDue(t).length), [1, 0, 0, 0, 0, 1]);
  // The same schedule without the polls during the step: the same sendings.
  const { o: p } = started('an answer');
  deepStrictEqual([270_000, 299_999, 300_000].map((t) => p.sendsDue(t).length), [1, 0, 1]);
});

test("r0-F2: an accepted submission's durable end stops the sending", () => {
  const { o, commitEnd } = started('an answer');
  const run = o.running(KEY)!;
  equal(o.sendsDue(0).length, 1);
  commitEnd({ records: o.onAccepted(run, 1) });
  deepStrictEqual(o.sendsDue(RESEND_MS), []);
});

/**
 * A death delivered at `arrived`, and run 1's deadline at RUN_MS, taken in the writer's order (order.ts's
 * `takeNext`) at each instant of `free` that the writer is free (the operational clock then; it may step back).
 * Each item is decided as taken; a failure is committed and the next run started at that instant, its timer
 * joining the order, as the engine does. Returns each item taken with its effect, and the run running at the end.
 */
function deathAndDeadline(arrived: number, free: readonly number[], report?: LedgerRun): { taken: string[]; running?: LedgerRun } {
  const { o, commitEnd } = started('the pass', 2);
  const run = o.running(KEY)!;
  const items: Item[] = [...o.timers(), deliver({ kind: 'exited', run: report ?? run }, arrived, 1)];
  const taken: string[] = [];
  let commit = 10;
  for (const now of free) {
    for (let item = takeNext(items, now); item !== undefined; item = takeNext(items, now)) {
      items.splice(items.indexOf(item), 1);
      const f = item.kind === 'timer' ? o.onDeadline(item as RunTimer, now) : o.onReport(item as ReportDelivery);
      const what = item.kind === 'timer' ? `timer run ${(item as RunTimer).run.n}` : 'delivery';
      taken.push(`${what}: ${f === undefined ? 'nothing' : (f.records[0] as { failure: string }).failure}`);
      if (f === undefined) continue;
      commitEnd(f);
      const next = o.starting(KEY, 1, 2, now);
      if (next !== undefined) {
        commit += 1;
        o.observe({ commit, entries: [], records: next.map((d, i) => ({ text: JSON.stringify({ ...d, position: { commit, at: 5, n: i } }) })) });
        items.push(...o.timers());
      }
    }
  }
  const running = o.running(KEY);
  return { taken, ...(running === undefined ? {} : { running }) };
}

const runTwo = { key: KEY, n: 2, generation: 1, life: 2 };

test('r0-F1: a death that became eligible before the deadline is the death, however late the writer takes it', () => {
  deepStrictEqual(deathAndDeadline(299_000, [302_000]), { taken: ['delivery: preparer died', 'timer run 1: nothing'], running: runTwo });
  deepStrictEqual(deathAndDeadline(299_000, [299_500]).taken, ['delivery: preparer died']);
});

test('r0-F1: a death at the deadline or after it comes after the timer, which times the run out; the death writes nothing', () => {
  deepStrictEqual(deathAndDeadline(RUN_MS, [302_000]), { taken: ['timer run 1: timed out', 'delivery: nothing'], running: runTwo });
  deepStrictEqual(deathAndDeadline(301_000, [302_000]), { taken: ['timer run 1: timed out', 'delivery: nothing'], running: runTwo });
});

test('r1-F1: the clock stepped back before the writer is free: the timer is not due, the death is selected and is the death', () => {
  // Sol's control: deadline 300 s; the death arrives at 301 s (and at 300 s) while the writer is busy; the clock
  // steps back to 299 s before it is free. Then, back past the deadline, run 1's stale timer touches nothing:
  // one failure, and run 2, started at 299 s, runs on.
  for (const arrived of [301_000, RUN_MS]) {
    deepStrictEqual(deathAndDeadline(arrived, [299_000, 302_000]), { taken: ['delivery: preparer died', 'timer run 1: nothing'], running: runTwo });
  }
});

test('r1-F1: a timer taken when not due, after a step back, times nothing out', () => {
  const { o } = started('the pass', 2);
  equal(o.onDeadline(o.timers()[0]!, RUN_MS - 1), undefined);
  equal(o.running(KEY)?.n, 1);
});

test("r0-F1: an exit of an earlier life, or of another number, confirms nothing in the writer's order", () => {
  deepStrictEqual(deathAndDeadline(299_000, [302_000], { key: KEY, n: 1, generation: 1, life: 1 }).taken, ['delivery: nothing', 'timer run 1: timed out']);
  deepStrictEqual(deathAndDeadline(299_000, [302_000], runTwo).taken, ['delivery: nothing', 'timer run 1: timed out']);
});

test('a lost connection confirms nothing; a confirmed exit of the running run is its death', () => {
  const { o } = started('the pass', 2);
  const run = o.running(KEY)!;
  equal(o.onReport(deliver({ kind: 'lost', run }, 10, 1)), undefined);
  equal((o.onReport(deliver({ kind: 'exited', run }, 10, 1))?.records[0] as { failure?: string }).failure, 'preparer died');
});

test('M1.F1.3 (G5): a refusal whose receipt stands before its admission counts as one refused', () => {
  const r = { key: KEY, n: 1, generation: 1, life: 1 };
  const started = { kind: 'run started', run: r, occasion_kind: 'an answer', as_of: 0, deadline: new Date(90 * S).toISOString() };
  const refusal = (n: number) => [
    { kind: 'receipt', token: `t${n}`, answer: 'refused' },
    { kind: 'admission', token: `t${n}`, operation: 'submission', request: { from: { run: r, ordinal: n } } },
  ];
  const log = [[started], ...[1, 2, 3, 4].map(refusal)].map((records, i): DurableCommit => ({
    commit: i + 1, entries: [], records: records.map((d, n) => ({ text: JSON.stringify({ ...d, position: { commit: i + 1, at: 0, n } }) })),
  }));
  const fifth = Occasions.from(log).onRefused(r, 5);
  equal((fifth?.records[0] as { failure?: string } | undefined)?.failure, 'submissions refused');
});
