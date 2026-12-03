// A transport the test or the harness drives (Part 8, section 13: faults come in
// through shims at the transport). It carries what the harness gives it to the
// engine, unchanged and in the order given (S9), and records what the engine pushed
// and sent, in order, for the harness to deliver, delay or lose.
//
// **One item at a time per sender** (Part 8, R8 and section 6; S9): a sender's next
// request reaches the engine only once the one before it is final (answered, or
// failed), so two acts of one player are never reordered or overlapped; two senders'
// requests are independent. The rule is R8's, on submissions: a status question or a
// catch-up isn't held behind an open request (a status question is how a sender
// learns its request is still open, section 5).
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

export class FakeTransport implements Transport {
  readonly pushes: { reader: Sender; stream: Stream }[] = [];
  readonly sent: { to: Sender; body: string }[] = [];
  #handler: TransportHandler | null = null;
  /** Each sender's last request still in the engine, by `senderKey`: the next waits for it. */
  readonly #outbox = new Map<string, Promise<unknown>>();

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
   * engine's answer. A request waits until its sender's earlier requests are final.
   */
  arrive(arrival: Arrival): Promise<Answer> {
    checkSender(arrival.sender);
    const handler = this.#serving();
    if (arrival.kind !== 'request') return handler.arrive(arrival);
    const key = senderKey(arrival.sender);
    const before = this.#outbox.get(key) ?? Promise.resolve();
    const answer = before.then(() => handler.arrive(arrival));
    const settled = answer.then(
      () => undefined,
      () => undefined,
    );
    this.#outbox.set(key, settled);
    void settled.then(() => {
      if (this.#outbox.get(key) === settled) this.#outbox.delete(key);
    });
    return answer;
  }

  /** How many senders have a request in the engine or waiting for one. */
  get waiting(): number {
    return this.#outbox.size;
  }

  /** Tells the engine `sender` connected or reconnected. */
  connect(sender: Sender): void {
    this.#serving().connected(checkSender(sender));
  }

  /** Takes and clears what the engine has sent so far, for the harness to deliver or lose. */
  drain(): { to: Sender; body: string }[] {
    return this.sent.splice(0, this.sent.length);
  }

  #serving(): TransportHandler {
    if (this.#handler === null) throw new Error('no engine is serving the transport');
    return this.#handler;
  }
}
