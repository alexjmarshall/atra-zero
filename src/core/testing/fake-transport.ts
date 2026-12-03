// A transport the test or the harness drives (Part 8, section 13: faults come in
// through shims at the transport). It carries what the harness gives it to the
// engine, unchanged and in the order given (S9), and records what the engine pushed
// and sent, in order, for the harness to deliver, delay or lose.
import {
  checkSender,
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

  serve(handler: TransportHandler): void {
    this.#handler = handler;
  }

  push(reader: Sender, stream: Stream): void {
    this.pushes.push({ reader: checkSender(reader), stream });
  }

  send(to: Sender, body: string): void {
    this.sent.push({ to: checkSender(to), body });
  }

  /** Carries `arrival` to the engine, as the harness gives it, and returns the engine's answer. */
  arrive(arrival: Arrival): Promise<Answer> {
    checkSender(arrival.sender);
    return this.#serving().arrive(arrival);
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
