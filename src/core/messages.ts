// A player's message, his aside and a session's opening: commits B1 and B12 (Part 8, section
// 11), as operations of the request desk (requests.ts), with their refusals in the ledger alone
// (Part 8, section 5, *What a message, an aside and a session's opening carry*, and sections 33,
// 36 and 38; Part 1, sections 3 and 5; Part 5's A24, `knowledge:session`).
//
// Each request's payload is checked in section 5's order, and the reply names every fault the
// first failing check finds, then stops: 1. its schema (`request-invalid`, one for each path at
// fault, as section 5's *Which paths a schema fault names* gives them: refusal-paths.ts); 2. who it names (`unregistered`, at `/character` or at each `/players/<n>`); 3. for a
// message, its quotations (`quotation-malformed`, at the mark at fault). The failing check's
// refusals are listed by path (section 38). A refusal is its admission and its *refused* receipt
// in one commit with no batch (B20), and only its sender is answered. Otherwise the message
// writes its said entry, the aside its aside entry and the session's opening its session entry,
// each a batch of one entry carrying the request's token, with the receipt (*wrote*).
//
// Its sender is answered with his acknowledgement, never the receipt (section 5, *A written request is
// answered with its acknowledgement*; rulings #85 and #86): for *wrote*, the receipt's token, generation,
// answer and the batches whose first entry he may read under Part 1, section 6, judged at the receipt's
// commit; for *refused*, its refusals. A message and an aside are the relay's, a session's opening the
// steward's (section 4); anyone else's fresh request is refused to its caller (`RequestUnserved`).
//
// Left to others, and not settled here: a tap that runs a fight's step, and the stop it answers
// (M3; a tap alone is refused `not-his-stop` while he has no pending stop, and otherwise not
// served yet); the hand-off that carries a tap with words as `tapped` (M2); the journal's anchor,
// the session's checked copy and the reply that waits for them (B12's, M1.19); and the moment and
// scene a new entry is written at, which the engine's book supplies (`MessageBook.now`).
import type { Json } from './canonical.ts';
import type { EntryDraft } from './book.ts';
import type { Receipt } from './ledger.ts';
import type { SchemaSet } from './schema.ts';
import { canReadEntry, type EntryReadInput, type ReadOptions, type Reader } from './audience.ts';
import { schemaFaults, type Refusal } from './refusal-paths.ts';
import { MalformedQuotation, speechSpans } from './speech.ts';
import { acknowledgement, WorkerBroken, type Admitted, type OperationHandler, type RequestContext } from './requests.ts';

/** What these operations read of the book and the registry, as the engine holds it now. */
export interface MessageBook {
  /** The player a player character is registered with; undefined if the handle is no player character. */
  playerOf(character: string): string | undefined;
  /** Whether a player has a player character registered with him. */
  hasCharacter(player: string): boolean;
  /** The stop a character's tap would answer: his pending stop in a fight, if any. */
  pendingStop(character: string): number | undefined;
  /** The fiction time and scene a new entry of play is written at. */
  now(): { readonly fiction: Json; readonly scene: number | null };
  /** How many session entries the book holds. */
  sessions(): number;
  /** The entry with this number, as written, or undefined if the book doesn't hold it. */
  entry(seq: number): EntryReadInput | undefined;
  /**
   * The book as it stood at the commit that wrote `receipt`, as section 5 judges the batches its
   * acknowledgement may name: its sender as a reader then (a relay's player and the character registered
   * with him; the steward, and the player and character registered to him if he played one), and what
   * Part 1 reads by then (narrowings, openings, each cited entry as written). Never the current view.
   */
  asAt(receipt: Receipt): { readonly reader: Reader; readonly options: Omit<ReadOptions, 'asOf'> };
}

export interface MessageOptions {
  readonly schemas: SchemaSet;
  readonly book: MessageBook;
  /** Real time, UTC, in RFC 3339, for a batch's `written`. */
  readonly written: () => string;
}

const PAYLOADS = {
  message: 'urn:atra:zero:crash:request:message',
  aside: 'urn:atra:zero:crash:request:aside',
  session: 'urn:atra:zero:crash:request:session',
} as const;
type PayloadOperation = keyof typeof PAYLOADS;

const STANDS = {
  'request-invalid': 'the payload corrected and submitted as a new item',
  unregistered: 'a player character registered with the sender named, as a new item',
  'quotation-malformed': 'the message corrected and submitted as a new item',
  'not-his-stop': 'a tap that answers his pending stop',
} as const;
const refusal = (code: keyof typeof STANDS, path: string): Refusal => ({ code, path, stands_if: STANDS[code] });

/**
 * The refusals a payload earns, by section 5's checks in order, the first failing check's alone;
 * none if it stands. `player` is the sender's authenticated player, for a message.
 */
export function payloadRefusals(operation: PayloadOperation, payload: Json, player: string | undefined, options: Pick<MessageOptions, 'schemas' | 'book'>): readonly Refusal[] {
  const invalid = schemaFaults(options.schemas, PAYLOADS[operation], payload);
  if (invalid.length > 0) return invalid.map((p) => refusal('request-invalid', p));
  const p = payload as { readonly character?: string; readonly text?: string; readonly players?: readonly string[] };
  const { book } = options;
  if (operation === 'message' && (player === undefined || book.playerOf(p.character!) !== player)) return [refusal('unregistered', '/character')];
  if (operation === 'session') {
    const unknown = p.players!.flatMap((who, n) => (book.hasCharacter(who) ? [] : [refusal('unregistered', `/players/${n}`)]));
    if (unknown.length > 0) return unknown;
  }
  if (operation === 'message') {
    try {
      speechSpans(p.text!);
    } catch (e) {
      if (e instanceof MalformedQuotation) return [refusal('quotation-malformed', `/text/${e.at}`)];
      throw e;
    }
  }
  return [];
}

/**
 * A receipt's acknowledgement (section 5): a refusal's refusals; a written request's batches whose first
 * entry its sender may read, judged at the receipt's commit (narrowings committed before each batch,
 * openings by then), so the same bytes on every resend, status question and restart.
 */
function render(book: MessageBook): (receipt: Receipt) => string {
  return (receipt) => {
    if (receipt.answer !== 'wrote') return acknowledgement(receipt);
    const { reader, options } = book.asAt(receipt);
    return acknowledgement(receipt, (batch) => {
      const head = book.entry(batch);
      return head !== undefined && canReadEntry(head, reader, { ...options, asOf: batch - 1 });
    });
  };
}

async function refuse(context: RequestContext, refusals: readonly Refusal[], written: string): Promise<void> {
  await context.write({ settle: { answer: 'refused', reply: { refused: refusals as unknown as Json } }, written });
}

const playerOfSender = (request: Admitted): string | undefined => request.sender.player;

function messageHandler(options: MessageOptions): OperationHandler {
  return {
    parties: ['relay'],
    async serve(context) {
      const { request } = context;
      const player = playerOfSender(request);
      const written = options.written();
      const refusals = payloadRefusals('message', request.payload, player, options);
      if (refusals.length > 0) return refuse(context, refusals, written);
      const p = request.payload as { readonly character: string; readonly text: string; readonly declares?: { readonly stop: number } & Json };
      // A tap and nothing else is his declaration at his pending stop (Part 3, section 4.2); its step is M3's.
      const tapAlone = p.declares !== undefined && p.text === '';
      if (tapAlone) {
        if (options.book.pendingStop(p.character) !== p.declares!.stop) return refuse(context, [refusal('not-his-stop', '/declares/stop')], written);
        throw new WorkerBroken(`a tap at a pending stop runs a fight's step, which is not built (M3): ${request.token}`);
      }
      const { fiction, scene } = options.book.now();
      const entry: EntryDraft = {
        kind: 'said', writer: 'relay', class: { close: player! }, audience: { present: [{ who: p.character }] }, fiction, scene,
        // A message with words writes no declaration: the hand-off carries the tap (Part 8, section 5).
        payload: { player: player!, character: p.character, text: p.text },
      };
      await context.write({ entries: [entry], settle: { answer: 'wrote' }, written });
    },
    render: render(options.book),
  };
}

function asideHandler(options: MessageOptions): OperationHandler {
  return {
    parties: ['relay'],
    async serve(context) {
      const { request } = context;
      const player = playerOfSender(request);
      const written = options.written();
      const refusals = payloadRefusals('aside', request.payload, player, options);
      if (refusals.length > 0) return refuse(context, refusals, written);
      const { fiction, scene } = options.book.now();
      const entry: EntryDraft = {
        kind: 'aside', writer: 'relay', class: { close: player! }, audience: { none: true }, fiction, scene,
        payload: { from: 'player', player: player!, text: (request.payload as { readonly text: string }).text },
      };
      await context.write({ entries: [entry], settle: { answer: 'wrote' }, written });
    },
    render: render(options.book),
  };
}

function sessionHandler(options: MessageOptions): OperationHandler {
  // A session's number is read and its entry written in turn, one opening at a time, so two
  // openings in flight never read the same count.
  let turn: Promise<unknown> = Promise.resolve();
  return {
    parties: ['steward'],
    async serve(context) {
      const run = turn.then(async () => {
        const { request } = context;
        const written = options.written();
        const refusals = payloadRefusals('session', request.payload, undefined, options);
        if (refusals.length > 0) return refuse(context, refusals, written);
        const { fiction, scene } = options.book.now();
        const players = (request.payload as { readonly players: readonly string[] }).players;
        const entry: EntryDraft = {
          kind: 'world', writer: 'engine', class: 'patent', audience: { none: true }, fiction, scene,
          payload: { what: 'session', fields: { session: options.book.sessions() + 1, players: [...players] } },
        };
        await context.write({ entries: [entry], settle: { answer: 'wrote' }, written });
      });
      turn = run.catch(() => undefined);
      await run;
    },
    render: render(options.book),
  };
}

/** The three operations, by name, for the request desk. */
export function messageOperations(options: MessageOptions): ReadonlyMap<string, OperationHandler> {
  return new Map<string, OperationHandler>([
    ['message', messageHandler(options)],
    ['aside', asideHandler(options)],
    ['session', sessionHandler(options)],
  ]);
}
