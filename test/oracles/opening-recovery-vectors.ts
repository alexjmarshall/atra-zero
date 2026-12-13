// M1.18og. Independent opening/recovery mechanism oracle, Part 8 §§5, 8, 9, 12–13,
// P8-L5 (G4, X3), P8-L12 (G3, X6), P8-I2, and ruling #27 (§31).
// Synthetic labels are a lossless projection of relevant durable commits in these
// fixtures, NOT a proposed ledger schema or engine implementation. A future
// binding must read actual book/ledger records, preserving all batches, tokens,
// receipt contents and commit boundaries, and reject unmapped extra records.
// See opening-recovery.test.ts for the actual port-harness driver and mutants.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import type { Boundary, Fault, Observed, Schedule } from '../support/harness.ts';
import { submissionToken } from '../support/harness-parties.ts';

export type Fixture = 'long' | 'idle' | 'pass' | 'answer' | 'horizon' | 'search' | 'ruling' | 'glance-timer' | 'glance-finding';
export const admissions = ['answer', 'horizon', 'search', 'ruling'] as const;
export const isAdmission = (f: Fixture): boolean => admissions.some(a => a === f);
export const isGlance = (f: Fixture): boolean => f === 'glance-timer' || f === 'glance-finding';
export const nextToken = 'next-opening-0001';
export const glanceToken = 'glance-opening-0001';
export const messageToken = 'message-opening-0001';
export const cutoff = (f: Fixture): number => isAdmission(f) ? 2 : 1;
export const dependencyStep = (f: Fixture): string => f === 'search' ? 'search-step' : 'owed-' + f;
export const occasion = (f: Fixture): string => JSON.stringify(['fixture', f]);
export const runId = (f: Fixture, life: number): string => f + '|1|' + life + '|' + cutoff(f);
export const submission = (f: Fixture, life: number): string => submissionToken({key: occasion(f), generation: 1, n: 1, life}, 1);
export type Frame = { readonly entries: readonly string[]; readonly records: readonly string[] };
export const frame = (entries: readonly string[], records: readonly string[] = []): Frame => ({entries, records});
export const decode = (c: StoredCommit): Frame => frame(c.entries.map(e => JSON.parse(e.text) as string), c.records.map(r => JSON.parse(r.text) as string));
export const receipt = (token: string, answer: string, batches: string, refers = ''): string => ['receipt', token, answer, batches, refers].join('|');
export const replyBody = (r: string): string => {
  const [, , answer, batches, refers] = r.split('|');
  return JSON.stringify({answer, batches: batches ? batches.split(',') : [], refers: refers ? refers.split(',') : []});
};
const waiting = frame(['waiting-step'], ['admit|' + glanceToken, 'wait|' + glanceToken + '|waiting-step']);
export function prefix(f: Fixture): Frame[] {
  const rows = [frame([], ['opening|1'])];
  // An unrelated glance must predate the next's head, not be admitted
  // while that next holds the writer. The dependency source batch determines
  // the first packet cutoff, and is itself a stage of the unfinished next.
  if (f === 'long' || isGlance(f)) rows.push(waiting);
  if (f === 'long' || isAdmission(f)) rows.push(frame(['next-head'], ['admit|' + nextToken]));
  if (isAdmission(f)) rows.push(frame([dependencyStep(f)], f === 'search' ? ['wait|' + nextToken + '|search-step'] : []));
  if (f === 'pass') rows.push(frame(['owed-pass']));
  if (f === 'pass' || f === 'horizon' || f === 'glance-finding') rows.push(frame([], ['start|' + runId(f, 1)]));
  return rows;
}
// Expected nonadministrative commits are hand-enumerated, not produced by a
// replay of the reference's transition algorithm. The packet cutoff and run
// number are fixed by the pre-crash fixture.
export function expectedWork(f: Fixture, findingLife = 2): Frame[] {
  if (f === 'idle' || f === 'pass') return [];
  if (f === 'glance-timer') return [frame([], ['settled|' + glanceToken + '|waiting', receipt(glanceToken, 'waiting', 'waiting-step', 'waiting-step')])];
  if (f === 'glance-finding') {
    const sub = submission(f, findingLife);
    return [frame(['finding'], ['admit|' + sub, 'committed|' + runId(f, findingLife), 'close|' + f,
      receipt(sub, 'wrote', 'finding'), 'settled|' + glanceToken + '|found',
      receipt(glanceToken, 'found', 'waiting-step', 'finding')])];
  }
  if (f === 'long') return [
    frame(['next-run']),
    frame(['next-end'], [receipt(nextToken, 'wrote', 'next-head,next-run,next-end')]),
    frame([], ['settled|' + glanceToken + '|waiting', receipt(glanceToken, 'waiting', 'waiting-step', 'waiting-step')]),
  ];
  const sub = submission(f, 2);
  return [
    frame([], ['start|' + runId(f, 2)]),
    frame(['prepared-' + f], ['admit|' + sub, 'committed|' + runId(f, 2), 'close|' + f, receipt(sub, 'wrote', 'prepared-' + f),
      ...(f === 'search' ? ['settled|' + nextToken + '|found'] : [])]),
    frame(['next-end:prepared-' + f], [receipt(nextToken, 'wrote', 'next-head,' + dependencyStep(f) + ',next-end:prepared-' + f)]),
    frame(['said'], ['admit|' + messageToken, receipt(messageToken, 'wrote', 'said')]),
  ];
}
export interface OpeningOutcome {
  readonly events: readonly Observed[];
  readonly store: readonly StoredCommit[];
  readonly recorded: string;
  readonly alive: boolean;
  readonly devices: Readonly<Record<string, unknown>>;
}
export type OpeningUnderTest = (f: Fixture, faults: readonly Fault[]) => Promise<OpeningOutcome>;
export const openingBoundaries = (o: OpeningOutcome, engine: number): Boundary[] => {
  const es = o.events.filter(e => e.engine === engine);
  const end = es.findIndex(e => e.kind === 'boundary' && e.boundary.class === 'opening' && e.boundary.moment === 'open');
  return es.slice(0, end < 0 ? undefined : end + 1).flatMap(e => e.kind === 'boundary' ? [e.boundary] : []);
};
export const kills = (b: Boundary): Fault[] => (b.class === 'store' && b.moment === 'in the store' ? [false, true] : [false])
  .map(present => ({boundary: b, verdict: {killed: true, present, down: 0}}));

export function checkOpening(f: Fixture, o: OpeningOutcome, faults: readonly Fault[]): void {
  deepStrictEqual((JSON.parse(o.recorded) as Schedule).faults, faults, 'all and only selected faults reached');
  ok(o.alive, 'recovery did not finish');
  const before = prefix(f);
  const frames = o.store.map(decode);
  deepStrictEqual(frames.slice(0, before.length), before, 'pre-fault prefix changed');
  const commits = o.events.flatMap(e => e.kind === 'commit' ? [e.commit] : []);
  deepStrictEqual(commits, o.store.slice(before.length), 'observed durable writes differ from final store');
  let seq = 0;
  o.store.forEach((c, i) => {
    strictEqual(c.commit, i + 1, 'gap in commit order');
    c.entries.forEach(e => strictEqual(e.seq, ++seq, 'gap in entry order'));
  });
  // Fold independent of process memory: every opening interrupts precisely the
  // previous live run, in the same admin commit; interrupted does not count as
  // failure. No unrelated record may be hidden in an admin commit.
  let life = 1;
  let active: string | undefined = f === 'pass' || f === 'horizon' || f === 'glance-finding' ? runId(f, 1) : undefined;
  let findingLife: number | undefined;
  const work: Frame[] = [];
  let opened = 0, started = 0;
  for (const c of frames.slice(before.length)) {
    if (c.records.some(r => r.startsWith('opening|'))) {
      const want = ['opening|' + ++life];
      if (active !== undefined) want.push('interrupted|' + active);
      deepStrictEqual(c, frame([], want), 'phase 1 must be exactly the admin commit');
      active = undefined;
      opened++;
      continue;
    }
    const start = c.records.find(r => r.startsWith('start|'));
    if (start !== undefined) {
      strictEqual(active, undefined, 'overlapping preparer runs');
      strictEqual(start, 'start|' + runId(f, life), 'wrong run number, life or cutoff');
      deepStrictEqual(c, frame([], [start]), 'unexpected work in run start');
      active = start.slice('start|'.length);
      started++;
      if (f === 'glance-finding') strictEqual(findingLife, undefined, 'a closed finding started again');
      if (f === 'pass' || f === 'glance-finding') continue;
    }
    const done = c.records.find(r => r.startsWith('committed|'));
    if (done !== undefined) {
      strictEqual(done, 'committed|' + active, 'commit of wrong or interrupted run');
      if (f === 'glance-finding') {
        strictEqual(findingLife, undefined, 'finding committed twice');
        strictEqual(active, runId(f, life), 'finding without the current live run');
        findingLife = life;
      }
      active = undefined;
    }
    work.push(c);
  }
  if (f === 'glance-finding') {
    ok(findingLife !== undefined, 'finding has no committed run');
    strictEqual(active, undefined, 'finding left a running occasion');
    const token = submission(f, findingLife);
    const accepted = o.events.findIndex(e => e.kind === 'commit' && decode(e.commit).entries.includes('finding'));
    const arrival = o.events.findIndex(e => e.kind === 'arrival' && e.arrival.kind === 'request' &&
      e.arrival.sender.party === 'preparer' && e.arrival.token === token && e.arrival.operation === 'submission');
    ok(accepted >= 0 && arrival >= 0 && arrival < accepted &&
      o.events[arrival].engine === o.events[accepted].engine, 'finding lacks its current preparer submission');
  }
  // Part 8 §§4, 5, 7, 9 and B18 fix atomic membership, not a total order
  // of the finding's records. Preserve multiplicity, entries and commit
  // boundaries; the raw ledger's positions and lawful fold remain the binding's
  // responsibility. All other fixtures retain their exact comparisons.
  const compare = (rows: readonly Frame[]): Frame[] => f === 'glance-finding'
    ? rows.map(c => frame(c.entries, [...c.records].sort()))
    : [...rows];
  deepStrictEqual(compare(work), compare(expectedWork(f, findingLife)), 'fiction/receipts/settlement duplicated, lost, split or reordered');
  ok(opened > 0, 'no durable recovery opening');
  if (f === 'pass') {
    strictEqual(opened, 2, 'two pass openings required');
    strictEqual(started, 2, 'each pass opening restarts the interrupted number');
    strictEqual(active, runId(f, 3), 'pass no longer running under second opening');
  }
  if (f === 'idle') strictEqual(opened, 2, 'two idle openings required');
  if (isAdmission(f)) {
    strictEqual(opened, 1);
    strictEqual(started, 1);
    strictEqual(active, undefined);
  }
  // Observe every engine life separately. The initial long-next process is
  // already open; every later process must acquire/check before its first
  // write and rebuild before any nonadministrative write. A killed opening
  // may stop at any prefix of these milestones, not skip one.
  const engines = [...new Set(o.events.map(e => e.engine))];
  for (const id of engines) {
    if (f === 'long' && id === 1) continue;
    const es = o.events.filter(e => e.engine === id);
    const ms = es.flatMap(e => e.kind === 'boundary' && e.boundary.class === 'opening' && e.boundary.moment !== 'recovery commit' ? [e.boundary.moment] : []);
    deepStrictEqual(ms, ['acquired', 'checked', 'opened', 'rebuilt', 'phase 2 ended', 'open'].slice(0, ms.length), 'opening skipped or repeated a phase');
    let checked = false, rebuilt = false, admin = false;
    for (const e of es) {
      if (e.kind === 'boundary' && e.boundary.class === 'opening') {
        if (e.boundary.moment === 'checked') checked = true;
        if (e.boundary.moment === 'rebuilt') {
          ok(admin, 'rebuilt before administrative commit');
          rebuilt = true;
        }
      }
      if (e.kind === 'commit') {
        ok(checked, 'write before checks completed');
        const c = decode(e.commit);
        if (!admin) {
          ok(c.records[0]?.startsWith('opening|'), 'first write not administrative opening');
          admin = true;
        } else ok(rebuilt && !c.records.some(r => r.startsWith('opening|')), 'work before rebuild or second admin commit');
      }
      if (e.kind === 'boundary' && e.boundary.class === 'opening' && e.boundary.moment === 'open') ok(rebuilt, 'open before rebuild');
    }
    if (id === engines.at(-1)) strictEqual(ms.at(-1), 'open', 'last recovery did not reach phase 3');
  }
  // The running pass is a process, not just a ledger start record. These
  // admission/pass scenarios do not kill between committing a start and
  // invoking the supervisor; every new durable start must launch once.
  if (f === 'pass' || isAdmission(f)) {
    const launches = o.events.flatMap(e => e.kind === 'run' && e.change === 'start' ? [e] : []);
    const starts = o.events.flatMap(e => e.kind === 'commit' ? decode(e.commit).records.filter(r => r.startsWith('start|')).map(r => ({event: e, record: r})) : []);
    strictEqual(launches.length, starts.length, 'durable start without its supervisor launch');
    starts.forEach((s, i) => {
      const launch = launches[i];
      ok(o.events.indexOf(s.event) < o.events.indexOf(launch), 'supervisor launched before durable start');
      const [, , n, l] = s.record.split('|');
      deepStrictEqual(launch.run, {key: occasion(f), n: Number(n), generation: 1, life: Number(l)}, 'supervisor launched the wrong run');
    });
  }
  // Finding recovery also faults starts during the opening sweep: a durable start whose
  // report was lost to a kill must not launch. A live reported start must launch once.
  if (f === 'glance-finding') {
    const killed = new Set(faults.map(x => x.boundary.ordinal));
    const starts = o.events.flatMap((e, i) => e.kind === 'commit'
      ? decode(e.commit).records.filter(r => r.startsWith('start|')).map(r => ({e, i, r})) : []);
    const launches = o.events.flatMap((e, i) => e.kind === 'run' && e.change === 'start' ? [{e, i}] : []);
    const owed = starts.filter(s => {
      const after = o.events.slice(s.i + 1).filter(e => e.engine === s.e.engine);
      const report = after.find(e => e.kind === 'boundary' && e.boundary.class === 'store' && e.boundary.moment === 'reported');
      return report?.kind === 'boundary' && !killed.has(report.boundary.ordinal);
    });
    strictEqual(launches.length, owed.length, 'finding supervisor launch census');
    owed.forEach((s, i) => {
      const launch = launches[i];
      const [, , n, life] = s.r.split('|');
      ok(s.i < launch.i && s.e.engine === launch.e.engine, 'finding supervisor launched before durable start or in wrong engine');
      deepStrictEqual(launch.e.run, {key: occasion(f), generation: 1, n: Number(n), life: Number(life)}, 'finding supervisor launched wrong run');
    });
  }
  // No reply before a durable receipt, and no changed reply on resend.
  const seen = new Map<string, string>();
  for (const c of before) for (const r of c.records) if (r.startsWith('receipt|')) seen.set(r.split('|')[1], r);
  const answered = new Set<string>();
  for (const e of o.events) {
    if (e.kind === 'commit') for (const r of decode(e.commit).records) if (r.startsWith('receipt|')) {
      const token = r.split('|')[1];
      ok(!seen.has(token), 'second receipt for ' + token);
      seen.set(token, r);
    }
    if ((e.kind === 'delivery' || e.kind === 'lost') && typeof e.body === 'object' && e.body.kind === 'reply') {
      const r = seen.get(e.token ?? '');
      ok(r !== undefined, 'reply before receipt');
      strictEqual(e.body.body, replyBody(r), 'reply differs from durable receipt');
      const token = e.token ?? '';
      const party = token === messageToken ? 'relay' : token === nextToken || token === glanceToken ? 'narrator' : 'preparer';
      strictEqual(e.to.party, party, 'reply to wrong authenticated party');
      if (party === 'relay') strictEqual(e.to.player, 'lienhart', 'reply to wrong player');
      if (e.kind === 'delivery' && e.token) answered.add(e.token);
    }
  }
  if (f === 'long' || isAdmission(f)) ok(answered.has(nextToken), 'narrator resend not answered');
  if (isGlance(f) || f === 'long') ok(answered.has(glanceToken), 'settled glance not replayed');
  if (isAdmission(f)) {
    const index = (p: (e: Observed) => boolean): number => {
      const i = o.events.findIndex(p);
      ok(i >= 0, 'missing admission observation');
      return i;
    };
    const rebuilt = index(e => e.kind === 'boundary' && e.boundary.class === 'opening' && e.boundary.moment === 'rebuilt');
    const arrival = (token: string) => index(e => e.kind === 'arrival' && e.arrival.kind === 'request' && e.arrival.token === token);
    const batch = (label: string) => index(e => e.kind === 'commit' && decode(e.commit).entries.includes(label));
    const end = batch('next-end:prepared-' + f);
    ok(rebuilt < arrival(messageToken) && arrival(messageToken) < arrival(submission(f, 2)), 'player not sending during phase 2');
    ok(arrival(submission(f, 2)) < batch('prepared-' + f) && batch('prepared-' + f) < end, 'submission held out of phase 2 (X6)');
    ok(end < batch('said'), 'player admitted before next end');
    const pending = index(e => e.kind === 'boundary' && e.boundary.party === 'table' && e.boundary.moment === 'outbox durable');
    const final = index(e => e.kind === 'boundary' && e.boundary.party === 'table' && e.boundary.moment === 'final durable');
    ok(pending < end && final > batch('said'), 'player not pending until durable answer');
    deepStrictEqual(o.devices.lienhart, [{token: messageToken, operation: 'message', payload: {text: 'I wait.'}, state: 'taken',
      reply: replyBody(receipt(messageToken, 'wrote', 'said'))}]);
  }
}

// A distinct, deliberately early resend schedule must exercise the open
// request, not merely receive a receipt. Exactly one whole reply to each
// arrival, ordered after its arrival and the single durable receipt.
export function checkJoinedResend(o: OpeningOutcome): void {
  const arrivals = o.events.flatMap((e, i) => e.kind === 'arrival' &&
    e.arrival.kind === 'request' && e.arrival.token === nextToken ? [i] : []);
  const receipts = o.events.flatMap((e, i) => e.kind === 'commit' &&
    decode(e.commit).records.some(r => r.startsWith('receipt|' + nextToken + '|')) ? [i] : []);
  const replies = o.events.flatMap((e, i) => e.kind === 'delivery' && e.token === nextToken &&
    typeof e.body === 'object' && e.body.kind === 'reply' ? [i] : []);
  strictEqual(arrivals.length, 2, 'need an open resend and an answered resend');
  strictEqual(receipts.length, 1, 'need one durable next receipt');
  strictEqual(replies.length, 2, 'joined and replay resends each need one answer');
  const [join, replay] = arrivals;
  const [durable] = receipts;
  const [joinedReply, replayReply] = replies;
  ok(join < durable && durable < joinedReply && joinedReply < replay && replay < replayReply,
    'must join while open, answer after durability, then replay');
  strictEqual(o.events[join].engine, o.events[joinedReply].engine, 'join not answered in its recovering life');
}

// First fault is in the original run batch. Enumerate opening boundaries from
// its recovery trace; for every first opening kill enumerate the *new* trace
// of recovery from that kill. Never assume the clean ordinals survive a kill.
export async function sweepOpening(under: OpeningUnderTest): Promise<{singles: number; doubles: number}> {
  let singles = 0, doubles = 0;
  const original = await under('long', []);
  const run = original.events.findIndex(e => e.kind === 'commit' && decode(e.commit).entries.includes('next-run'));
  ok(run >= 0, 'original run batch not observed');
  const initialBoundary = original.events.slice(0, run).findLast(e => e.kind === 'boundary' && e.boundary.class === 'store' && e.boundary.moment === 'in the store');
  ok(initialBoundary?.kind === 'boundary', 'no observed run-batch store boundary');
  for (const initial of kills(initialBoundary.boundary)) {
    const baseline = await under('long', [initial]);
    checkOpening('long', baseline, [initial]);
    const first = openingBoundaries(baseline, 2);
    for (const moment of ['acquired', 'checked', 'opened', 'rebuilt', 'recovery commit', 'phase 2 ended', 'open']) ok(first.some(b => b.class === 'opening' && b.moment === moment), 'missing opening boundary ' + moment);
    ok(first.some(b => b.class === 'store' && b.moment === 'in the store'), 'missing store boundary');
    for (const a of first.flatMap(kills)) {
      const once = await under('long', [initial, a]);
      checkOpening('long', once, [initial, a]);
      singles++;
      const second = openingBoundaries(once, 3);
      ok(second.length > 0, 'no second recovery trace');
      for (const b of second.flatMap(kills)) {
        const twice = await under('long', [initial, a, b]);
        checkOpening('long', twice, [initial, a, b]);
        doubles++;
      }
    }
  }
  return {singles, doubles};
}
