// R, part 7 (M1.23og): part 4's outboxes on part 2's timed transport, so an item sent while the engine is down is
// held, or lost and reconciled, when it listens again; every single fault with downtimes of 30 and 120 seconds, then
// every boundary of its recovery faulted once, judged by G. Expected values are worked from Part 8, sections 6, 12 and
// 13, by hand.
import { describe, it } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { judgeParties } from './request-parties-reference.ts';
import {
  judgeTimed, recoveryTimedFaults, timedFaults, timedPartiesReference, type TFault, type TInput, type TRun, type TSchedule,
} from './request-timed-parties-reference.ts';

const say = (at: number, sender: string, token: string, payload: string, malformed?: boolean): TInput =>
  ({ at, do: 'submit', item: { sender, token, operation: 'message', payload, ...(malformed ? { malformed } : {}) } });
const release = (at: number, token: string): TInput => ({ at, do: 'submit', item: { sender: 'steward', token, operation: 'release', payload: 'finding 4' } });

// Two players and the steward, items close enough together that a downtime of 30 or 120 seconds spans several, and a
// change of the world inside every downtime that follows the steward's first release.
const inputs: readonly TInput[] = [
  say(10, 'barbara', 'b-1', 'I follow.'),
  release(20, 's-1'),
  say(25, 'lienhart', 'l-1', 'I pay.'),
  { at: 30, do: 'world', releasable: true },
  say(40, 'barbara', 'b-2', '“Halt, he said.', true),
  release(50, 's-2'),
  say(60, 'lienhart', 'l-2', 'I leave.'),
];
const lose: TSchedule = { name: 'lose', inputs, whileDown: 'lose' };
const hold: TSchedule = { name: 'hold', inputs, whileDown: 'hold' };
const schedules = [lose, hold];

const order = (r: TRun) => r.store.flatMap((c) => c.records.flatMap((x) => (x.kind === 'admission' ? [x.token] : [])));
const answers = (r: TRun) => Object.fromEntries(Object.values(r.outboxes).flat().map((i) => [i.token, `${i.state} ${i.receipt?.reply}`]));

// Section 13, *Coverage*: after each single fault, every boundary of its recovery faulted once. The census is derived
// from the single-fault run's own record, by its one order of events, not from the enumerator: each commit made in the
// recovery (four engine kills at each downtime, and a failed write), each message the engine could meet (one sent while
// it was down, and lost, meets none), and each party boundary. A recovery with nothing in it must be a
// party killed at an item's final boundary with nothing left to take up.
const downs = [30, 120];
const key = (f: TFault) => canon(f);
function censusBreaches(s: TSchedule, first: TFault, seconds: readonly TFault[]): string[] {
  const out: string[] = [];
  const run = timedPartiesReference(s, [first]);
  const rec = run.recovery;
  const inWindow = (ev: number) => !!rec && ev > rec.from.ev && ev <= rec.to.ev;
  // A commit the fault caught in the store belongs to the fault, not to its recovery.
  const atFault = run.engineFaults[0]?.atFault.length ?? 0;
  const made = run.commits.filter((c) => inWindow(c.ev) && c.n > atFault).sort((x, y) => x.ev - y.ev);
  const expected: TFault[] = [];
  if (rec && made.length !== rec.to.calls - rec.from.calls) out.push('a store call in the recovery that made no commit');
  // A commit made in the recovery is the store call after the recovery's first, in order (no fault falls inside it).
  made.forEach((_, i) => {
    const k = rec!.from.calls + i + 1;
    for (const down of downs) expected.push(
      { kind: 'killed', commit: k, moment: 'before', down },
      { kind: 'killed', commit: k, moment: 'in the store', present: true, down },
      { kind: 'killed', commit: k, moment: 'in the store', present: false, down },
      { kind: 'killed', commit: k, moment: 'reported', down });
    expected.push({ kind: 'write failed', commit: k });
  });
  const downWindow = (ev: number) => run.downs.some((d) => ev > d.evFrom && (d.evTo === undefined || ev <= d.evTo));
  for (const m of run.trace.filter((x) => inWindow(x.ev) && !(downWindow(x.ev) && !x.delivered))) {
    if (m.delivered) expected.push({ kind: 'lost', message: m.n });
    for (const down of downs) {
      if (m.way === 'in') expected.push({ kind: 'engine killed', message: m.n, moment: 'arrive', down });
      else expected.push({ kind: 'engine killed', message: m.n, moment: 'before send', down }, { kind: 'engine killed', message: m.n, moment: 'sent', down });
    }
  }
  for (const b of run.party.filter((x) => inWindow(x.ev))) expected.push({ kind: 'party killed', boundary: b.n });
  const want = expected.map(key).sort(), got = seconds.map(key).sort();
  for (const k of want) if (!got.includes(k)) out.push(`missing ${k}`);
  for (const k of got) if (!want.includes(k)) out.push(`unexpected ${k}`);
  if (new Set(got).size !== got.length) out.push('a second fault counted twice');
  if (expected.length === 0) {
    // Nothing to recover: only a party killed at its item's final boundary, its sender holding nothing open.
    const b = first.kind === 'party killed' ? run.party[first.boundary - 1] : undefined;
    // Open: its sender's next boundary takes up an item already on the device, not one submitted later.
    const next = b && run.party.find((x) => x.ev > b.ev && x.sender === b.sender);
    const open = !!next && next.moment !== 'durable';
    if (!b || b.moment !== 'final' || open) out.push(`no recovery to fault after ${key(first)}`);
  }
  return out;
}
/** The second fault fell, at the boundary it was aimed at. */
function fellAsAimed(r: TRun, f: TFault): string[] {
  const hit = r.fell.find((x) => x.fault === f);
  if (r.fired !== 2 || !hit) return [`${key(f)} never fell`];
  const at = hit.at;
  const where = f.kind === 'killed' || f.kind === 'write failed' ? at.calls === f.commit
    : f.kind === 'party killed' ? at.party === f.boundary
    : f.kind === 'lost' ? at.messages === f.message
    : f.kind === 'engine killed' ? at.messages === (f.moment === 'before send' ? f.message - 1 : f.message)
    : true;
  return where ? [] : [`${key(f)} fell at ${canon(at)}`];
}
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v !== null && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

describe('R, part 7: outboxes on the timed transport (M1.23og)', () => {
  it('a clean run takes every item at its instant, in the order made durable', () => {
    for (const s of schedules) {
      const clean = timedPartiesReference(s);
      deepStrictEqual(order(clean), ['b-1', 's-1', 'l-1', 'b-2', 's-2', 'l-2'], s.name);
      deepStrictEqual(answers(clean), {
        'b-1': 'taken said', 's-1': 'refused release-pending', 'l-1': 'taken said',
        'b-2': 'refused quotation-malformed', 's-2': 'taken granted', 'l-2': 'taken said',
      }, s.name);
      deepStrictEqual(judgeTimed(clean, clean, s), [], s.name);
      strictEqual(clean.downs.length, 0);
    }
  });

  it('killed at 15 for 30 seconds: what is submitted while down is held, or sent and lost, then reconciled in the order made durable', () => {
    const f: TFault = { kind: 'killed at', at: 15, down: 30 };
    for (const s of schedules) {
      const r = timedPartiesReference(s, [f]);
      deepStrictEqual(r.downs.map((d) => [d.from, d.to]), [[15, 45]], s.name);
      // s-1, l-1 and b-2 (at 20, 25 and 40) wait on their devices; at 45 they reach the engine in that order.
      deepStrictEqual(r.heldItems.map((i) => `${i.sender} ${i.seq}`), ['steward 1', 'lienhart 1', 'barbara 2'], s.name);
      deepStrictEqual(order(r), ['b-1', 's-1', 'l-1', 'b-2', 's-2', 'l-2'], s.name);
      // s-1 reaches the engine at 45, after the world changed at 30: it is granted (the race the fault reopened).
      strictEqual(answers(r)['s-1'], 'taken granted', s.name);
      const sentWhileDown = r.trace.filter((m) => r.downs.some((d) => m.ev > d.evFrom && m.ev <= d.evTo!));
      if (s.whileDown === 'hold') strictEqual(sentWhileDown.length, 0);
      else ok(sentWhileDown.length > 0 && sentWhileDown.every((m) => !m.delivered && m.what === 'question'), 'lose: status questions sent and lost');
      deepStrictEqual(judgeTimed(timedPartiesReference(s), r, s), [], s.name);
    }
  });

  it('every single fault, with downtimes of 30 and 120 seconds, is judged lawful (G)', () => {
    for (const s of schedules) {
      const clean = timedPartiesReference(s);
      const fs = timedFaults(s);
      ok(fs.length > 150, `${s.name}: ${fs.length} faults`);
      let held = 0;
      for (const f of fs) {
        const r = timedPartiesReference(s, [f]);
        strictEqual(r.fired, 1, `${s.name} ${JSON.stringify(f)} fell`);
        deepStrictEqual(judgeTimed(clean, r, s), [], `${s.name} ${JSON.stringify(f)}`);
        if (r.heldItems.length > 0) held += 1;
      }
      ok(held > 50, `${s.name}: items held across a downtime in ${held} runs`);
    }
  });

  it('every boundary of each single fault\'s recovery, after downtimes of 30 and 120 seconds, faulted once where it was aimed and judged lawful (G1\'s second fault; M1.23og-r0-F2)', () => {
    for (const s of schedules) {
      const clean = timedPartiesReference(s);
      const firsts = timedFaults(s);
      deepStrictEqual([...new Set(firsts.flatMap((f) => ('down' in f && f.down !== undefined ? [f.down] : [])))].sort((a, b) => a - b), [30, 120], `${s.name}: both downtimes`);
      let pairs = 0;
      for (const first of firsts) {
        const seconds = recoveryTimedFaults(s, first);
        deepStrictEqual(censusBreaches(s, first, seconds), [], `${s.name} ${JSON.stringify(first)}: census`);
        for (const second of seconds) {
          const r = timedPartiesReference(s, [first, second]);
          deepStrictEqual(fellAsAimed(r, second), [], `${s.name} ${JSON.stringify(first)} then ${JSON.stringify(second)}: fell`);
          deepStrictEqual(judgeTimed(clean, r, s), [], `${s.name} ${JSON.stringify(first)} then ${JSON.stringify(second)}`);
          pairs += 1;
        }
      }
      ok(pairs > 10000, `${s.name}: ${pairs} second faults`);
    }
  });

  it('the census has teeth: a required second fault left out, one counted twice, or one aimed where nothing falls', () => {
    const first: TFault = { kind: 'killed at', at: 15, down: 120 };
    const seconds = recoveryTimedFaults(lose, first);
    deepStrictEqual(censusBreaches(lose, first, seconds), []);
    ok(censusBreaches(lose, first, seconds.slice(1)).length > 0, 'one left out');
    ok(censusBreaches(lose, first, [...seconds, seconds[0]!]).length > 0, 'one counted twice');
    // A party killed at its last item's final boundary has nothing to take up: no recovery, and none required.
    const last = timedPartiesReference(lose).party.at(-1)!;
    deepStrictEqual(censusBreaches(lose, { kind: 'party killed', boundary: last.n }, []), []);
    ok(censusBreaches(lose, first, []).length > 0, 'an empty census where a recovery exists');
    const beyond: TFault = { kind: 'killed', commit: 999, moment: 'before', down: 30 };
    ok(fellAsAimed(timedPartiesReference(lose, [first, beyond]), beyond).length > 0, 'a second fault that never fell');
  });

  it('a second engine kill while the first recovery is taken up keeps the engine down again, and the items wait again', () => {
    const first: TFault = { kind: 'killed at', at: 15, down: 30 };
    const r1 = timedPartiesReference(lose, [first]);
    // The reopening's opening is the first store call of the recovery; the next serves s-1.
    const second: TFault = { kind: 'killed', commit: r1.recovery!.from.calls + 2, moment: 'before', down: 120 };
    const r = timedPartiesReference(lose, [first, second]);
    deepStrictEqual(r.downs.map((d) => [d.from, d.to]), [[15, 45], [45, 165]]);
    deepStrictEqual(order(r), ['b-1', 's-1', 'l-1', 'b-2', 's-2', 'l-2']);
    deepStrictEqual(judgeTimed(timedPartiesReference(lose), r, lose), []);
  });

  it('has teeth: broken parties, and a run that commits or delivers while the engine is down', () => {
    for (const broken of ['new-token', 'drop-pending'] as const) {
      const clean = timedPartiesReference(lose);
      const caught = timedFaults(lose, [30]).some((f) => judgeTimed(clean, timedPartiesReference(lose, [f], broken), lose).length > 0);
      ok(caught, `${broken} caught`);
    }
    // A party reorders only items open together: two held across a downtime of 120 seconds, and a party killed in the
    // recovery that takes them up.
    {
      const clean = timedPartiesReference(lose);
      const caught = timedFaults(lose, [120]).filter((f) => 'down' in f).some((first) =>
        recoveryTimedFaults(lose, first, [120]).some((second) => judgeTimed(clean, timedPartiesReference(lose, [first, second], 'reorder'), lose).length > 0));
      ok(caught, 'reorder caught');
    }
    const clean = timedPartiesReference(lose);
    const r = timedPartiesReference(lose, [{ kind: 'killed at', at: 15, down: 30 }]);
    const d = r.downs[0]!;
    const inside = d.evFrom + 1;
    const delivered = { ...r, trace: r.trace.map((m) => (m.ev > d.evFrom && m.ev <= d.evTo! ? { ...m, delivered: true } : m)) };
    ok(judgeTimed(clean, delivered, lose).some((x) => x.includes('delivered while the engine was down')));
    const committed = { ...r, commits: [...r.commits, { n: 99, ev: inside, reported: true, at: 20 }] };
    ok(judgeTimed(clean, committed, lose).some((x) => x.includes('made while the engine was down')));
    ok(judgeTimed(clean, r, hold).some((x) => x.includes('while the engine was down, holding')));
    // A held release judged against the clean run's world, not the world at its admission, is a breach.
    const stale = { ...r, store: r.store.map((c) => ({ ...c, records: c.records.map((x) => (x.kind === 'receipt' && x.token === 's-1' ? { ...x, answer: 'refused' as const, reply: 'release-pending' } : x)) })) };
    ok(judgeTimed(clean, stale, lose).some((x) => x.startsWith('G5:')));
    // The race reopens s-1's outcome and nothing else (M1.23og-r0-F1): its admission's digest corrupted, a said entry
    // added to its commit, another release's outcome turned, an outcome no release has, or another item's receipt
    // changed are each a breach of G5, though the world changed while the engine was down.
    type Commit = TRun['store'][number];
    const edit = (f: (c: Commit) => Commit): TRun => ({ ...r, store: r.store.map(f) });
    const ofToken = (c: Commit, token: string) => c.records.some((x) => 'token' in x && x.token === token);
    const breaches = (h: TRun, label: string) => ok(judgeTimed(clean, h, lose).some((x) => x.startsWith('G5:')), `${label}: ${JSON.stringify(judgeTimed(clean, h, lose))}`);
    deepStrictEqual(judgeTimed(clean, r, lose), [], 'the raced run itself');
    breaches(edit((c) => ({ ...c, records: c.records.map((x) => (x.kind === 'admission' && x.token === 's-1' ? { ...x, digest: '0'.repeat(64) } : x)) })), 'a corrupt digest');
    breaches(edit((c) => (ofToken(c, 's-1') ? { ...c, entries: [...c.entries, { seq: 99, kind: 'said' as const, token: 'orphan' }] } : c)), 'an entry injected into the raced commit');
    breaches(edit((c) => ({ ...c, records: c.records.map((x) => (x.kind === 'receipt' && x.token === 's-2' ? { ...x, answer: 'refused' as const, reply: 'release-pending' } : x)) })), 'an unraced release turned');
    breaches(edit((c) => ({ ...c, records: c.records.map((x) => (x.kind === 'receipt' && x.token === 's-1' ? { ...x, reply: 'granted at last' } : x)) })), 'an outcome no release has');
    breaches(edit((c) => ({ ...c, records: c.records.map((x) => (x.kind === 'receipt' && x.token === 'l-1' ? { ...x, reply: 'paid' } : x)) })), "another item's receipt");
    // The world is the schedule's, fixed before the run; a fault reopens a release's race, never the world deciding it
    // (M1.23og-r1-F1). A run given another world, judged against the schedule, is a breach however coherent its receipts.
    const worldBreach = (h: TRun, label: string, c: TRun = clean) => ok(judgeTimed(c, h, lose).some((x) => x.startsWith('G5: the world')), `${label}: ${JSON.stringify(judgeTimed(c, h, lose))}`);
    const flipped: TSchedule = { ...lose, inputs: inputs.map((x) => (x.do === 'world' ? { ...x, releasable: false } : x)) };
    const wrong = timedPartiesReference(flipped, [{ kind: 'killed at', at: 15, down: 30 }]);
    // The full reference's own run under the same fault, with the world false: s-1 coherently refused, and judged by
    // that same false world it would pass but for the schedule.
    strictEqual(answers(wrong)['s-1'], 'refused release-pending');
    deepStrictEqual(judgeTimed(timedPartiesReference(flipped), wrong, flipped), [], 'lawful against its own schedule');
    worldBreach(wrong, 'a self-consistent refusal under a world the schedule did not set');
    // With no fault at all, a world changed and the refusal otherwise identical.
    worldBreach(timedPartiesReference(flipped), 'no fault, another world');
    worldBreach(timedPartiesReference(flipped), 'the clean run given another world', timedPartiesReference(flipped));
    const worldsOf = (ws: TRun['worlds']): TRun => ({ ...r, worlds: ws });
    const w = r.worlds[0]!;
    worldBreach(worldsOf([]), 'a world change missing');
    worldBreach(worldsOf([w, { ...w, ev: w.ev + 1, releasable: false }]), 'an extra world change');
    worldBreach(worldsOf([{ ...w, at: 50 }]), 'a world change at another instant');
    worldBreach(worldsOf([{ ...w, ev: r.commits.at(-1)!.ev + 1 }]), 'a world change out of place among the commits');
    // A world placed inside the downtime, so a race, though it fell after the engine listened again: rejected.
    const late = r.commits.find((c) => c.at > 30)!;
    worldBreach(worldsOf([{ ...w, ev: late.ev + 1 }]), 'a world change after a later commit');
    // Part 4's judge alone, blind to time, would call the raced release a breach of G5: the fault reopened its race.
    ok(judgeParties({ ...clean, fell: [], commits: clean.commits }, { ...r, fell: [], commits: r.commits }).some((x) => x.startsWith('G5:')));
  });
});
