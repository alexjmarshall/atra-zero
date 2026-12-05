// The scripted parties of the conformance harness (Part 7, section 5; Part 8, sections 6, 7
// and 13), written from the specification and not from the engine's own clients. What they
// do is in the schedule: a table's, the steward's and the narrator's acts among its inputs,
// and the preparer's submissions, with their timing, among its scripts.
//
// - **The relay** is the harness's: it carries a table's messages, and has nothing to say.
// - **A request lost, or whose answer is,** is tried again when its sender next connects. A
//   scenario whose queues must drain ends with each sender connecting.
// - **Left to later tasks:** a restore's *returned* items (M0.10c), and what M2 builds: a
//   reader's projection and its cursor, the narrator's seed, and the values a narrator
//   reads from one return to use in its next call.
import { createHash } from 'node:crypto';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import type { Run } from '../../src/core/ports/supervisor.ts';
import type { Answer, Arrival, Sender } from '../../src/core/ports/transport.ts';
import type { Desk, Party } from './harness.ts';

type Request = Extract<Arrival, { readonly kind: 'request' }>;

/** A request as a party composes it. */
export interface Composed {
  readonly token: string;
  readonly operation: string;
  readonly payload: Json;
}

export type SenderAct = { readonly do: 'connect' } | ({ readonly do: 'submit' } & Composed);

export interface Item extends Composed {
  state: 'queued' | 'pending' | 'taken' | 'refused';
  reply?: string;
}

const request = (sender: Sender, generation: number, { token, operation, payload }: Composed): Request => ({
  kind: 'request',
  sender,
  generation,
  token,
  operation,
  payload: canonicalJson(payload),
});

/** The answer a reply gives, by its receipt's name for it. */
const answered = (answer: Answer): string | null => (answer.kind === 'reply' ? (JSON.parse(answer.body) as { answer: string }).answer : null);

/** A player's table, or the steward's client: an outbox that sends one item at a time (Part 8, section 6). */
export function outbox(party: 'table' | 'steward', sender: Sender, generation = 1): Party {
  return {
    party,
    sender,
    start: (desk) => {
      const items = (desk.saved() ?? []) as unknown as Item[];
      const save = (moment: string): Promise<void> => desk.save(items as unknown as Json, moment);
      let connection = 0;
      let sending = false;

      const send = async (): Promise<void> => {
        const mine = connection;
        sending = true;
        for (;;) {
          const item = items.find((i) => i.state === 'pending');
          if (item === undefined) break;
          let answer = await desk.send({ kind: 'status', sender, generation, token: item.token });
          if (mine === connection && answer.kind === 'token' && answer.state === 'unknown') {
            answer = await desk.send(request(sender, generation, item), 'outbox sent');
          }
          if (mine !== connection) return; // the next connection is sending
          if (answer.kind !== 'reply') break;
          item.state = answered(answer) === 'refused' ? 'refused' : 'taken';
          item.reply = answer.body;
          const next = items.find((i) => i.state === 'queued');
          if (next !== undefined) next.state = 'pending';
          await save('final durable');
        }
        sending = false;
      };

      return {
        act: async (act) => {
          const what = act as unknown as SenderAct;
          if (what.do === 'connect') {
            connection++;
            desk.connect();
            return send();
          }
          const { token, operation, payload } = what;
          items.push({ token, operation, payload, state: items.some((i) => i.state === 'pending') ? 'queued' : 'pending' });
          await save('outbox durable');
          if (!sending) await send();
        },
        receive: async () => {
          if (!sending) await send();
        },
      };
    },
  };
}

/** The narrator: each call once the one before is answered. It keeps nothing. */
export function narrator(sender: Sender, generation = 1): Party {
  return {
    party: 'narrator',
    sender,
    start: (desk) => {
      let last: Promise<unknown> = Promise.resolve();
      return {
        act: async (act) => {
          last = last.then(() => desk.send(request(sender, generation, act as unknown as Composed), 'outbox sent'));
          await last;
        },
      };
    },
  };
}

/** One submission of the conformance preparer, found by its occasion, its run's number and its ordinal. */
export interface Scripted {
  readonly key: string;
  readonly n: number;
  readonly ordinal: number;
  /** Milliseconds after the request, or after the answer to the submission before. */
  readonly after: number;
  readonly operation: string;
  readonly payload: Json;
}

/** Part 8, section 5: a submission's token is derived from its identity. */
export function submissionToken({ generation, key, n, life }: Run, ordinal: number): string {
  const digest = createHash('sha256').update('atra-zero:submission\0').update(canonicalJson([generation, key, n, life, ordinal]));
  return `sub-${digest.digest('hex').slice(0, 60)}`;
}

/** The conformance preparer (Part 8, section 7). A request names its run in `run`. */
export function preparer(sender: Sender): Party {
  return {
    party: 'preparer',
    sender,
    start: (desk: Desk) => {
      const run = desk.run!;
      let working = false;
      /** Sends again the submission that has no answer yet. */
      let again: (() => void) | null = null;

      const submit = async (arrival: Request): Promise<Answer> => {
        const answer = await new Promise<Answer>((resolve) => {
          // A transport's status is no answer.
          again = () => void desk.send(arrival, 'submission sent').then((answer) => answer.kind === 'reply' && resolve(answer));
          again();
        });
        again = null;
        return answer;
      };

      return {
        receive: async (_message, body) => {
          if (canonicalJson((JSON.parse(body) as { run: Json }).run) !== canonicalJson(run)) return;
          await desk.reached('request received');
          if (working) return again?.();
          working = true;
          const script = (desk.script ?? []) as unknown as readonly Scripted[];
          for (let ordinal = 1; ; ordinal++) {
            const next = script.find((s) => s.key === run.key && s.n === run.n && s.ordinal === ordinal);
            if (next === undefined) return;
            await desk.wait(next.after);
            const { operation, payload } = next;
            const answer = await submit(request(sender, run.generation, { token: submissionToken(run, ordinal), operation, payload }));
            if (answered(answer) !== 'refused') return;
          }
        },
      };
    },
  };
}
