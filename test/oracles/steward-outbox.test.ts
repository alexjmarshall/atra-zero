// The steward's outbox oracle (steward-outbox-vectors.ts) against a small reference of his client and the
// writer, and broken copies of it that the oracle must catch (X16 and the rest). The reference only models what
// sections 6, 7 and 9 ask; the engine binds to the same `check()`.
import { ok } from 'node:assert/strict';
import { test } from 'node:test';
import {
  audit, check, schedules, type Commit, type Event, type Item, type Outcome, type Schedule,
} from './steward-outbox-vectors.ts';

interface Flaws {
  /** X16: keeps the steward's release only in memory. */
  readonly releaseInMemory?: boolean;
  /** Grants a second release while the first is unused. */
  readonly grantsTwice?: boolean;
  /** Takes the checked copy again although the session's copy was recorded. */
  readonly copiesTwice?: boolean;
  /** Lets each run of the released number use the release (a rerun after the kill uses it again). */
  readonly usesTwice?: boolean;
  /** Keeps sending the notice after its acknowledgement is durable. */
  readonly noticeAfterAck?: boolean;
  /** Matches a session's opening by its payload: the fresh item is answered from the first session's receipt. */
  readonly matchesByPayload?: boolean;
  /** Answers an acknowledgement *wrote*, as if it were in the book. */
  readonly ackAsWrote?: boolean;
  /** Resends a pending item with a fresh token (X11, on his client). */
  readonly freshToken?: boolean;
}

function reference(flaws: Flaws = {}) {
  return async (schedule: Schedule): Promise<Outcome> => {
    const events: Event[] = [];
    const commits: Commit[] = [];
    const outbox = schedule.items.map((item, i) => ({ seq: i + 1, token: item.token, operation: item.operation, payload: item.payload, state: 'queued' }));
    let acknowledged = false;
    let granted = false;
    let grantUsed = false;
    const notice = () => { if (!acknowledged || flaws.noticeAfterAck) events.push({ e: 'notice' }); };
    const faultOf = (i: number) => schedule.faults.find((f) => f.item === i)?.fault;

    const judge = (item: Item, token: string): Commit => {
      const base = { token, operation: item.operation, payload: item.payload };
      switch (item.operation) {
        case 'correction': return { ...base, records: ['correction', 'bond'], receipt: 'wrote' };
        case 'session': return { ...base, records: ['session'], receipt: 'wrote' };
        case 'acknowledgement': return { ...base, records: ['notice-acknowledged'], receipt: flaws.ackAsWrote ? 'wrote' : 'operational', reply: 'acknowledged' };
        case 'release':
          if (granted && !grantUsed && !flaws.grantsTwice) return { ...base, records: [], receipt: 'refused', reply: 'release-pending' };
          return { ...base, records: ['release-granted'], receipt: 'operational', reply: 'granted' };
      }
    };
    const receiptOf = (token: string) => commits.find((c) => c.token === token);
    const engine = (item: Item, token: string, die?: boolean): Commit | undefined => {
      const held = receiptOf(token) ?? (flaws.matchesByPayload ? commits.find((c) => c.operation === item.operation && c.payload === item.payload && item.operation === 'session') : undefined);
      if (held) return held;
      const commit = judge(item, token);
      if (die) return undefined;
      commits.push(commit);
      events.push({ e: 'durable', token });
      if (commit.records.includes('release-granted')) granted = true;
      if (commit.records.includes('notice-acknowledged')) acknowledged = true;
      if (commit.records.includes('session')) {
        commits.push({ records: ['copy'] });
        if (flaws.copiesTwice) commits.push({ records: ['copy'] });
      }
      return commit;
    };
    const restartEngine = () => {
      if (flaws.releaseInMemory && granted && !grantUsed) {
        const at = commits.findIndex((c) => c.records.includes('release-granted'));
        if (at >= 0) commits.splice(at, 1);
        granted = false;
      }
    };
    const reconnect = () => notice();

    notice();
    schedule.items.forEach((item, i) => {
      let token = item.token;
      const fault = faultOf(i);
      const send = () => events.push({ e: 'send', token, operation: item.operation, payload: item.payload });
      outbox[i]!.state = 'pending';
      if (fault === 'table-after-durable') reconnect();
      send();
      let commit: Commit | undefined;
      switch (fault) {
        case 'table-after-send': commit = engine(item, token); reconnect(); break;
        case 'relay-holding':
          reconnect();
          if (flaws.freshToken) token = `${token}-fresh`;
          send(); commit = engine(item, token); break;
        case 'engine-before-durable':
          engine(item, token, true); restartEngine(); reconnect(); send(); commit = engine(item, token); break;
        case 'engine-before-reply':
          commit = engine(item, token); restartEngine(); reconnect(); send(); commit = engine(item, token) ?? commit; break;
        case 'reply-lost':
          commit = engine(item, token); reconnect(); send(); commit = engine(item, token); break;
        case 'table-before-final':
          commit = engine(item, token); reconnect(); break;
        case 'racing-resends':
          send(); send(); commit = engine(item, token); commit = engine(item, token); break;
        default: commit = engine(item, token);
      }
      const c = commit!;
      events.push({ e: 'reply', token, answer: c.receipt!, ...(c.reply ? { reply: c.reply } : {}) });
      const state = c.receipt === 'refused' ? 'refused' : 'taken';
      events.push({ e: 'final', token, state });
      outbox[i]!.state = state;
    });
    if (schedule.killAfterGrant) { restartEngine(); reconnect(); }
    // The released number's run, then (with the flaw) its rerun in a new life after another restart.
    if (granted) {
      commits.push({ records: ['run-started', 'release-used'] });
      grantUsed = true;
      if (flaws.usesTwice) commits.push({ records: ['run-started', 'release-used'] });
    }
    reconnect();
    return { events, commits, outbox };
  };
}

test('the reference meets every P8-L4 schedule', async () => {
  for (const schedule of schedules) check(schedule, await reference()(schedule));
});

const all = () => true;
const broken: readonly [string, Flaws, (s: Schedule) => boolean][] = [
  ['X16: the release kept only in memory', { releaseInMemory: true }, (s) => s.killAfterGrant === true],
  ['a second release granted while the first is unused', { grantsTwice: true }, all],
  ['the checked copy taken twice', { copiesTwice: true }, all],
  ['the release used by two runs', { usesTwice: true }, all],
  ['the notice sent after its acknowledgement is durable', { noticeAfterAck: true }, all],
  ['the fresh session matched by payload to the first', { matchesByPayload: true }, all],
  ['the acknowledgement answered wrote', { ackAsWrote: true }, all],
  ['X11 on his client: resent with a fresh token', { freshToken: true }, (s) => s.faults.some((f) => f.fault === 'relay-holding')],
];

for (const [name, flaws, applies] of broken) {
  test(`the oracle catches a broken copy: ${name}`, async () => {
    const relevant = schedules.filter(applies);
    ok(relevant.length > 0, 'some schedule exercises the flaw');
    for (const schedule of relevant) ok(audit(schedule, await reference(flaws)(schedule)).length > 0, `${schedule.name} passed with ${name}`);
  });
}
