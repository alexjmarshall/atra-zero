// The player's outbox oracle (outbox-vectors.ts) against a small reference of a table, relay and writer, and
// broken copies of it that the oracle must catch (X10, X11 and the rest). The reference is only a model of what
// sections 5 and 6 ask; M1.10 and M1.12 bind the real engine to the same `check()`.
import { ok } from 'node:assert/strict';
import { test } from 'node:test';
import {
  audit, check, schedules, type Commit, type DeviceItem, type Event, type Fault, type Item, type Outcome, type Schedule,
} from './outbox-vectors.ts';

interface Flaws {
  /** X10: a table that drops a pending item when it restarts. */
  readonly dropsPending?: boolean;
  /** X11: a table that resends a pending item with a fresh token. */
  readonly freshToken?: boolean;
  /** Sends every item at once, not waiting for the one before to be final. */
  readonly noOrder?: boolean;
  /** Judges a resent token again, admitting it a second time. */
  readonly rejudges?: boolean;
  /** Admits each of two racing resends, not joining the one worker. */
  readonly twoWorkers?: boolean;
  /** Writes a malformed message's words as a said entry. */
  readonly malformedSpeaks?: boolean;
  /** Passes a refused message on to the other tables. */
  readonly refusedDelivered?: boolean;
  /** Works the operation out from the words: the same words as an earlier message are a message. */
  readonly operationFromWords?: boolean;
  /** Makes an item final with no receipt (a send that got no reply taken as written). */
  readonly finalWithoutReceipt?: boolean;
}

function reference(flaws: Flaws = {}) {
  return async (schedule: Schedule): Promise<Outcome> => {
    const events: Event[] = [];
    const commits: Commit[] = [];
    const outbox: DeviceItem[] = schedule.items.map((item, i) => ({
      seq: i + 1, token: item.token, operation: item.operation, words: item.words, state: 'queued' as DeviceItem['state'],
    }));
    const wordsSeen = new Map<string, string>();
    const faultOf = (i: number): Fault | undefined => schedule.faults.find((f) => f.item === i)?.fault;

    const judge = (item: Item, token: string): Commit => {
      let operation: string = item.operation;
      if (flaws.operationFromWords) operation = wordsSeen.get(item.words) ?? operation;
      wordsSeen.set(item.words, operation);
      if (item.form === 'malformed' && !flaws.malformedSpeaks) {
        return { token, operation, words: item.words, batch: 'none', receipt: 'refused', code: 'quotation-malformed', effects: false };
      }
      if (item.form === 'bad-tap') {
        return { token, operation, words: item.words, batch: 'none', receipt: 'refused', code: 'not-an-answer', effects: false };
      }
      return { token, operation, words: item.words, batch: operation === 'aside' ? 'aside' : 'said', receipt: 'wrote', effects: true };
    };
    const receiptOf = (token: string) => commits.find((c) => c.token === token);
    /** The writer takes one delivery; returns its receipt, or none if the engine died first. */
    const engine = (item: Item, token: string, die?: 'before-durable'): Commit | undefined => {
      const held = receiptOf(token);
      if (held && !flaws.rejudges) return held;
      const commit = judge(item, token);
      if (die === 'before-durable') return undefined;
      commits.push(commit);
      if (commit.receipt === 'wrote' || flaws.refusedDelivered) events.push({ e: 'deliver', token, to: 'barbara' });
      return commit;
    };
    const finish = (i: number, token: string, commit: Commit) => {
      events.push({ e: 'reply', token, answer: commit.receipt, ...(commit.code ? { code: commit.code } : {}) });
      const state = commit.receipt === 'refused' ? 'refused' : 'taken';
      events.push({ e: 'final', token, state });
      outbox[i] = { ...outbox[i]!, state };
    };

    const run = (i: number): void => {
      const item = schedule.items[i]!;
      let token = item.token;
      const fault = faultOf(i);
      const send = () => events.push({ e: 'send', token, operation: item.operation, words: item.words });
      outbox[i] = { ...outbox[i]!, state: 'pending' };
      if (fault === 'table-after-durable') { /* restarted: status unknown, so it sends now */ }
      send();
      let commit: Commit | undefined;
      switch (fault) {
        case 'table-after-send':
          commit = engine(item, token);
          if (flaws.dropsPending) { outbox.splice(i, 1, { ...outbox[i]!, state: 'returned' }); return; }
          break; // restarted: the status question answers with the receipt
        case 'relay-holding':
          if (flaws.freshToken) token = `${token}-fresh`;
          send(); // restarted: status unknown, resent exactly as composed
          commit = engine(item, token);
          break;
        case 'engine-before-durable':
          engine(item, token, 'before-durable');
          if (flaws.finalWithoutReceipt) {
            events.push({ e: 'final', token, state: 'taken' });
            outbox[i] = { ...outbox[i]!, state: 'taken' };
            return;
          }
          send(); // status unknown after the restart: resent
          commit = engine(item, token);
          break;
        case 'engine-before-reply':
        case 'reply-lost':
          commit = engine(item, token);
          send(); // the resend gets the receipt's reply
          commit = engine(item, token);
          break;
        case 'racing-resends':
          send(); send();
          commit = engine(item, token);
          if (flaws.twoWorkers) commits.push({ ...commit! });
          commit = engine(item, token);
          break;
        default:
          commit = engine(item, token);
      }
      finish(i, token, commit!);
    };

    if (flaws.noOrder) {
      // Every item handed over first, and only then the replies.
      const first = schedule.items.map((item) => {
        events.push({ e: 'send', token: item.token, operation: item.operation, words: item.words });
        return engine(item, item.token)!;
      });
      first.forEach((commit, i) => finish(i, schedule.items[i]!.token, commit));
    } else {
      for (let i = 0; i < schedule.items.length; i++) run(i);
    }
    return { events, commits, outbox };
  };
}

test('the reference meets every P8-L3 schedule', async () => {
  for (const schedule of schedules) check(schedule, await reference()(schedule));
});

const broken: readonly [string, Flaws, (s: Schedule) => boolean][] = [
  ['X10: drops a pending item on restart', { dropsPending: true }, (s) => s.faults.some((f) => f.fault === 'table-after-send')],
  ['X11: resends with a fresh token', { freshToken: true }, (s) => s.faults.some((f) => f.fault === 'relay-holding')],
  ['sends the second before the first is final', { noOrder: true }, (s) => s.items.length > 1],
  ['judges a resent token again', { rejudges: true }, (s) => s.faults.some((f) => ['reply-lost', 'engine-before-reply', 'racing-resends'].includes(f.fault))],
  ['two workers for racing resends', { twoWorkers: true }, (s) => s.faults.some((f) => f.fault === 'racing-resends')],
  ['a malformed message written as speech', { malformedSpeaks: true }, (s) => s.items.some((i) => i.form === 'malformed')],
  ['a refused message passed to the other tables', { refusedDelivered: true }, (s) => s.items.some((i) => i.form)],
  ['the operation worked out from the words', { operationFromWords: true }, (s) => s.items.some((i) => i.operation === 'aside')],
  ['made final without its receipt', { finalWithoutReceipt: true }, (s) => s.faults.some((f) => f.fault === 'engine-before-durable')],
];

for (const [name, flaws, applies] of broken) {
  test(`the oracle catches a broken copy: ${name}`, async () => {
    const relevant = schedules.filter(applies);
    ok(relevant.length > 0, 'some schedule exercises the flaw');
    for (const schedule of relevant) {
      const bad = audit(schedule, await reference(flaws)(schedule));
      ok(bad.length > 0, `${schedule.name} passed with ${name}`);
    }
  });
}
