// The transport port: how requests reach the engine and answers leave it (Part 8,
// sections 5, 6 and 10; S9).
//
// The transport carries each request with its token, its authenticated sender and
// its generation unchanged (S9). **The sender is the credential's,** never the
// payload's (`crash:sender`); the transport authenticates, the engine trusts only
// what it was given here. It sends one item at a time per sender, in the sender's
// order; it delivers what it carries after any retry, and never chooses an order it
// wasn't given: the engine's writer orders what arrives (section 8, by its own queue,
// never the platform's). It serves catch-ups by stream, cursor and continuation.
//
// What the transport carries is opaque here: payloads, replies and pages are RFC 8785
// text, read by the engine with the strict reader and checked against the
// specification's schemas. This port fixes only the envelope S9 names.

/** A party, as its credential names it (`crash:sender`'s `party`). */
export type Party = 'relay' | 'narrator' | 'steward' | 'author' | 'preparer';

/** Who sent a request, from its authenticated credential (`crash:sender`): for the relay, also whose table it came from. */
export interface Sender {
  readonly party: Party;
  readonly campaign: string;
  /** The relay's player; present for the relay and only for it. */
  readonly player?: string;
}

/** A reader's stream (Part 8, section 10). */
export type Stream = 'book' | 'asides' | 'hand-offs' | 'steward';

/**
 * Statuses of the transport, never answers (Part 8, section 5): none writes a
 * receipt, none is a request's answer, and a request that has an answer keeps it.
 */
export type TransportStatus =
  | 'token-foreign'
  | 'token-mismatch'
  | 'generation-changed'
  | 'cursor-invalid'
  | 'engine-fault'
  | 'attempt-closed';

/** What arrives, as the transport carries it. */
export type Arrival =
  /** A request: its operation and canonical payload, with the token and generation it was sent with. */
  | {
      readonly kind: 'request';
      readonly sender: Sender;
      readonly generation: number;
      readonly token: string;
      readonly operation: string;
      readonly payload: string;
    }
  /** A status question about one of the sender's own tokens (section 5): it writes nothing and is no request. */
  | { readonly kind: 'status'; readonly sender: Sender; readonly generation: number; readonly token: string }
  /** A catch-up (`crash:catch-up`, as canonical text): one stream's events after a cursor, or the next page by continuation. */
  | { readonly kind: 'catch-up'; readonly sender: Sender; readonly body: string };

/** The engine's answer to an arrival, which the transport returns to its sender. */
export type Answer =
  /** A request's reply, rendered from its receipt; or a page of a catch-up (`crash:page`). Canonical text. */
  | { readonly kind: 'reply'; readonly body: string }
  /** A transport status: no answer, and no receipt. */
  | { readonly kind: 'status'; readonly status: TransportStatus }
  /** A status question's answer when the request is open or unknown (answered requests get their reply). */
  | { readonly kind: 'token'; readonly state: 'open' | 'unknown' };

/** The engine's side of the transport: it is given arrivals and connections, and answers each arrival once. */
export interface TransportHandler {
  /** An arrival, answered when the engine has its answer; an open request's resend waits for its worker. */
  arrive(arrival: Arrival): Promise<Answer>;

  /** A party connected or reconnected; notices it is owed are resent (Part 8, section 9). */
  connected(sender: Sender): void;
}

export interface Transport {
  /** Names the one handler arrivals and connections go to, replacing any earlier one. */
  serve(handler: TransportHandler): void;

  /**
   * Tells a reader there is more on a stream, and nothing else: **a push only says
   * that there is more** (section 10). The reader asks with a catch-up.
   */
  push(reader: Sender, stream: Stream): void;

  /**
   * Sends a message the engine starts, not an answer: a running run's request to
   * the preparer, sent again every thirty seconds until a submission is accepted or
   * the run ends (section 7), or a notice. Delivery is not promised; a message lost
   * while connected costs time, and the engine's own deadlines decide.
   */
  send(to: Sender, body: string): void;
}

/** Refuses a sender that isn't one (`crash:sender`, closed): an unknown party, a bad campaign, a player that isn't a handle (`book:handle`), a player present on anyone but the relay or missing from it, or any other field. */
export function checkSender(sender: Sender): Sender {
  const parties: readonly string[] = ['relay', 'narrator', 'steward', 'author', 'preparer'];
  if (sender === null || typeof sender !== 'object' || Array.isArray(sender)) throw new RangeError('a sender is an object');
  for (const key of Object.keys(sender)) {
    if (key !== 'party' && key !== 'campaign' && key !== 'player') throw new RangeError(`a sender has no ${key}`);
  }
  if (!parties.includes(sender.party)) throw new RangeError(`not a party: ${String(sender.party)}`);
  if (typeof sender.campaign !== 'string' || !/^[a-z0-9-]{1,64}$/.test(sender.campaign)) {
    throw new RangeError(`not a campaign: ${String(sender.campaign)}`);
  }
  const hasPlayer = 'player' in sender;
  if (sender.party === 'relay' && !hasPlayer) throw new RangeError("the relay's sender names its player");
  if (sender.party !== 'relay' && hasPlayer) throw new RangeError(`a ${sender.party} names no player`);
  if (hasPlayer && (typeof sender.player !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(sender.player))) {
    throw new RangeError(`not a handle: ${String(sender.player)}`);
  }
  return sender;
}

/** A key naming one sender's credential, for keeping each sender's items in order. */
export function senderKey(sender: Sender): string {
  return JSON.stringify([sender.party, sender.campaign, sender.player ?? null]);
}

/** Whether two senders are the same credential's: party, campaign and, for the relay, player. */
export function sameSender(a: Sender, b: Sender): boolean {
  return a.party === b.party && a.campaign === b.campaign && a.player === b.player;
}
