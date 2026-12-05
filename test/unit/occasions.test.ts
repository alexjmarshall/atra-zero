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
import { Occasions, RESEND_MS, RUN_MS, type Failure } from '../../src/core/occasions.ts';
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
    const draft = occasions.start(KEY, 1, life, at * S);
    if (draft !== undefined) commit([draft]);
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
      if (!failed(occasions.onDeadline(due.occasion, due.at), due.at / S)) return;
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
      case 'died': failed(occasions.onReport({ kind: 'exited', run: runOf(s) }, s.at * S), s.at); break;
      case 'disconnect': failed(occasions.onReport({ kind: 'lost', run: occasions.running(KEY) ?? runOf({ run: 1, life }) }, s.at * S), s.at); break;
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
  const draft = o.start(KEY, 1, 1, 0) as Extract<RecordDraft, { kind: 'run started' }>;
  deepStrictEqual(draft, { kind: 'run started', run: { key: KEY, n: 1, generation: 1, life: 1 }, occasion_kind: 'a finding', as_of: 100, deadline: new Date(RUN_MS).toISOString() });
  deepStrictEqual(o.start(KEY, 1, 1, 0), draft, 'a second start before the record is durable proposes the same run');
});

test('M1.15: a finding with two failures is exhausted, and starts nothing without a release', () => {
  const out = play([{ at: 0, do: 'owed', kind: 'finding', cutoff: 100 }, { at: 700, do: 'end' }]);
  deepStrictEqual(out.runs.map((r) => [r.number, r.ended, r.why]), [[1, 'failed', 'timed out'], [2, 'failed', 'timed out']]);
  equal(out.state, 'exhausted');
  deepStrictEqual(out.notices, [{ kind: 'preparer-exhausted', n: 2 }]);
});

test("M1.15: the running run's request is sent again every thirty seconds, and never after its deadline", () => {
  const o = new Occasions();
  o.owe(KEY, 'an answer', 5);
  const draft = o.start(KEY, 1, 1, 0)!;
  o.observe({ commit: 1, entries: [], records: [{ text: JSON.stringify({ ...draft, position: { commit: 1, at: 5, n: 0 } }) }] });
  equal(o.sendsDue(0).length, 1);
  equal(o.sendsDue(RESEND_MS - 1).length, 0);
  equal(o.sendsDue(RESEND_MS).length, 1);
  equal(o.sendsDue(RUN_MS).length, 0);
});

test('M1.15: a lost connection, an exit of another life and one of another number confirm nothing', () => {
  const o = new Occasions();
  o.owe(KEY, 'the pass', 5);
  const draft = o.start(KEY, 1, 2, 0)!;
  o.observe({ commit: 1, entries: [], records: [{ text: JSON.stringify({ ...draft, position: { commit: 1, at: 5, n: 0 } }) }] });
  const run = { key: KEY, n: 1, generation: 1, life: 2 };
  equal(o.onReport({ kind: 'lost', run }, 10), undefined);
  equal(o.onReport({ kind: 'exited', run: { ...run, life: 1 } }, 10), undefined);
  equal(o.onReport({ kind: 'exited', run: { ...run, n: 2 } }, 10), undefined);
  equal(o.onReport({ kind: 'exited', run }, 10)?.records[0]?.kind, 'run ended');
  equal((o.onReport({ kind: 'exited', run }, RUN_MS)?.records[0] as { failure?: string }).failure, 'timed out', 'at its deadline, the deadline is first (ruling #22)');
});
