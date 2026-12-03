// A transport the test or the harness drives (Part 8, section 13: faults come in
// through shims at the transport). It carries what the harness gives it to the
// engine, unchanged and in the order given (S9), and records what the engine pushed
// and sent, in order, for the harness to deliver, delay or lose.
//
// **One item at a time per sender** (Part 8, R8 and section 6; S9). An item is a
// token: each sender's distinct tokens form a line in the order they first arrive.
// The head of the line is pending, and every arrival of its token reaches the engine
// at once, a resend included (section 5: an exact resend of an open request joins its
// worker). A later token waits, with every arrival of it, until the head is **final**:
// until the engine answers the head's token with a reply, which is rendered from a
// receipt (section 5), either to a request or to a status question about it. A
// transport status (`engine-fault`, `generation-changed` and the rest), a failed call,
// a status question answered *open* or *unknown*: none is a receipt, so the head stays
// pending and the line waits, as the outbox does, which never drops a pending item on
// its own (section 6). Two senders' lines are independent. The rule is R8's, on
// submissions: a status question or a catch-up isn't held behind an open request (a
// status question is how a sender learns its request is still open, section 5), and a
// token already final is not held either: its resend gets its receipt's reply.
import {
  checkSender,
  senderKey,
  type Answer,
  type Arrival,
  type Sender,
  type Stream,
  type Transport,
  type TransportHandler,
} from '../ports/transport.ts';

/** One sender's items not yet final, in order: the head is pending, the rest queued. */
interface Line {
  readonly tokens: string[];
  /** Releases each queued token's waiting arrivals once it becomes the head. */
  readonly gates: Map<string, { readonly opened: Promise<void>; readonly open: () => void }>;
}

export class FakeTransport implements Transport {
  readonly pushes: { reader: Sender; stream: Stream }[] = [];
  readonly sent: { to: Sender; body: string }[] = [];
  #handler: TransportHandler | null = null;
  /** Each sender's line of items not yet final, by `senderKey`. */
  readonly #lines = new Map<string, Line>();
  /** Each sender's tokens already final, by `senderKey`. */
  readonly #final = new Map<string, Set<string>>();

  serve(handler: TransportHandler): void {
    this.#handler = handler;
  }

  push(reader: Sender, stream: Stream): void {
    this.pushes.push({ reader: checkSender(reader), stream });
  }

  send(to: Sender, body: string): void {
    this.sent.push({ to: checkSender(to), body });
  }

  /**
   * Carries `arrival` to the engine, as the harness gives it, and returns the
   * engine's answer. A request waits until its sender's earlier items are final; a
   * resend of the pending item does not wait.
   */
  async arrive(arrival: Arrival): Promise<Answer> {
    checkSender(arrival.sender);
    const handler = this.#serving();
    if (arrival.kind === 'catch-up') return handler.arrive(arrival);
    const key = senderKey(arrival.sender);
    if (arrival.kind === 'request' && !this.#final.get(key)?.has(arrival.token)) {
      await this.#turn(key, arrival.token);
    }
    const answer = await handler.arrive(arrival);
    if (answer.kind === 'reply') this.#settle(key, arrival.token);
    return answer;
  }

  /** How many senders have an item pending or queued. */
  get waiting(): number {
    return this.#lines.size;
  }

  /** The tokens `sender` has not yet had final, in order: the first pending, the rest queued. */
  line(sender: Sender): readonly string[] {
    return [...(this.#lines.get(senderKey(checkSender(sender)))?.tokens ?? [])];
  }

  /** Tells the engine `sender` connected or reconnected. */
  connect(sender: Sender): void {
    this.#serving().connected(checkSender(sender));
  }

  /** Takes and clears what the engine has sent so far, for the harness to deliver or lose. */
  drain(): { to: Sender; body: string }[] {
    return this.sent.splice(0, this.sent.length);
  }

  /** Waits until `token` is the head of its sender's line, joining the line if it is new. */
  async #turn(key: string, token: string): Promise<void> {
    let line = this.#lines.get(key);
    if (line === undefined) {
      line = { tokens: [], gates: new Map() };
      this.#lines.set(key, line);
    }
    if (!line.tokens.includes(token)) {
      line.tokens.push(token);
      if (line.tokens.length > 1) {
        let open = (): void => {};
        const opened = new Promise<void>((resolve) => {
          open = resolve;
        });
        line.gates.set(token, { opened, open });
      }
    }
    if (line.tokens[0] !== token) await line.gates.get(token)?.opened;
  }

  /** Makes `token` final if it heads its sender's line, and lets the next item go. */
  #settle(key: string, token: string): void {
    const line = this.#lines.get(key);
    if (line === undefined || line.tokens[0] !== token) return;
    line.tokens.shift();
    let final = this.#final.get(key);
    if (final === undefined) {
      final = new Set();
      this.#final.set(key, final);
    }
    final.add(token);
    const next = line.tokens[0];
    if (next === undefined) {
      this.#lines.delete(key);
      return;
    }
    const gate = line.gates.get(next);
    line.gates.delete(next);
    gate?.open();
  }

  #serving(): TransportHandler {
    if (this.#handler === null) throw new Error('no engine is serving the transport');
    return this.#handler;
  }
}
