// The steward's correction: commit B13 (Part 8, section 11), as an operation of the request desk
// (requests.ts), with its refusals in the ledger alone (Part 8, section 5, *What a correction request
// carries, and the entry it writes*, and sections 37 and 39; Part 1, sections 7 and 10).
//
// A request is checked in section 5's order, and the reply names every fault the first failing check
// finds, then stops, listed by path (section 38's order): 1. its schema (`request-invalid`, a path for
// each field missing, wrong or not its kind's); 2. what it cites (`not-concerned`, a narrowing's
// `entry` or an entry a fact cites that `concerns` doesn't list); 3. what it names (`not-in-book`, an
// entry in `concerns` or a record in `voids` the book doesn't hold); 4. a narrowing never widens
// (`widens`, a handle in `narrows.to` that isn't in the entry's audience less every narrowing committed
// before it); 5. its facts, each checked as `enter` checks it, in order, the first refused ending the
// check. `enter` is not built in M1, so a correction's first fact refuses it `not-built` at
// `/writes/0`. A refusal is its admission and its *refused* receipt in one commit with no batch (B20).
//
// Otherwise it writes one correction entry at the head of its batch, carrying the request's token, its
// payload the request's (the salt the writer adds when it is blind), with its admission and receipt:
// `writer` steward; `kind` correction; `class` and `audience` from every entry it cites, each by its
// class and its written audience less every narrowing committed before it (Part 1, section 10); no
// envelope `cites`, since its `concerns` are the entries it cites; `fiction` its `speaks_of`; `scene`
// the open scene or null; and when blind, the key Part 4, section 7 gives a correction (ruling #25).
//
// Left to others: who may read a correction is the reader's (audience.ts, bound to M1.ACNo's release
// vectors in test/unit/correction-readers.test.ts); its release and the erratum's delivery are M2's
// streams; and a fact's `enter` is M2's.
import type { Json } from './canonical.ts';
import type { EntryDraft } from './book.ts';
import type { DrawKey } from './draw.ts';
import type { Receipt } from './ledger.ts';
import type { SchemaSet } from './schema.ts';
import { canReadEntry, correctionVisibility, effectiveAudience, type Audience, type EntryReadInput, type Narrowing, type ReadOptions, type Reader } from './audience.ts';
import { comparePointers, schemaFaults, type Refusal } from './refusal-paths.ts';
import { acknowledgement, type OperationHandler, type RequestContext } from './requests.ts';

/** What the operation reads of the book, as the engine holds it now. */
export interface CorrectionBook {
  /** The entry with this number, as written, or undefined if the book doesn't hold it. */
  entry(seq: number): EntryReadInput | undefined;
  /** Whether the book holds a record with this identifier. */
  hasRecord(id: string): boolean;
  /** Every narrowing committed so far (`extractNarrowings` over the book). */
  narrowings(): Iterable<Narrowing>;
  /** The open scene, or null outside any (Part 1, section 3). */
  scene(): number | null;
  /**
   * The book as it stood at the commit that wrote `receipt`, as Part 8, section 5 judges the batches its
   * acknowledgement may name: the steward as a reader then (the player and character registered to him,
   * if he played one), and what Part 1 reads by then: the narrowings (each applied only if committed
   * before the batch), each entry's openings by that commit, and each cited entry as written. Never the
   * current view: the acknowledgement's bytes are fixed once its receipt is durable.
   */
  asAt(receipt: Receipt): { readonly steward: Extract<Reader, { role: 'steward' }>; readonly options: Omit<ReadOptions, 'asOf'> };
}

export interface CorrectionOptions {
  readonly schemas: SchemaSet;
  readonly book: CorrectionBook;
  /** Real time, UTC, in RFC 3339, for a batch's `written`. */
  readonly written: () => string;
}

const SCHEMA = 'urn:atra:zero:crash:request:correction';

const STANDS = {
  'request-invalid': 'the correction mended and submitted as a new item',
  'not-concerned': 'every entry it cites listed in its concerns, as a new item',
  'not-in-book': 'the entries and records it names in the book, as a new item',
  widens: 'a narrowing to handles of the entry\'s present audience, as a new item',
  'not-built': 'the fact\'s shape built (M2), as a new item',
} as const;
const refusal = (code: keyof typeof STANDS, path: string): Refusal => ({ code, path, stands_if: STANDS[code] });
const byPath = (rs: readonly Refusal[], payload: Json): readonly Refusal[] => [...rs].sort((a, b) => comparePointers(a.path, b.path, payload));

interface Correction {
  readonly does: 'clarify' | 'amend' | 'fault' | 'narrow';
  readonly concerns: readonly number[];
  readonly speaks_of: Json;
  readonly text: string;
  readonly narrows?: { readonly entry: number; readonly to: readonly string[] };
  readonly writes?: readonly { readonly cites?: readonly number[] }[];
  readonly voids?: readonly { readonly record: string; readonly why: string }[];
}

/** The handles an audience admits: each person and crowd present, or a landing's destination; none for *none*. */
function handles(a: Audience): ReadonlySet<string> {
  if ('present' in a) return new Set(a.present.map((p) => ('who' in p ? p.who : p.crowd)));
  if ('landing' in a) return new Set([a.landing.to]);
  return new Set();
}

/** The refusals a correction earns, by section 5's checks in order, the first failing check's alone; none if it stands. */
export function correctionRefusals(payload: Json, options: Pick<CorrectionOptions, 'schemas' | 'book'>): readonly Refusal[] {
  const invalid = schemaFaults(options.schemas, SCHEMA, payload);
  if (invalid.length > 0) return invalid.map((p) => refusal('request-invalid', p));
  const c = payload as unknown as Correction;
  const { book } = options;
  const listed = new Set(c.concerns);

  const unlisted: Refusal[] = [];
  if (c.narrows !== undefined && !listed.has(c.narrows.entry)) unlisted.push(refusal('not-concerned', '/narrows/entry'));
  (c.writes ?? []).forEach((w, n) => (w.cites ?? []).forEach((e, m) => {
    if (!listed.has(e)) unlisted.push(refusal('not-concerned', `/writes/${n}/cites/${m}`));
  }));
  if (unlisted.length > 0) return byPath(unlisted, payload);

  const absent: Refusal[] = [];
  c.concerns.forEach((e, n) => { if (book.entry(e) === undefined) absent.push(refusal('not-in-book', `/concerns/${n}`)); });
  (c.voids ?? []).forEach((v, n) => { if (!book.hasRecord(v.record)) absent.push(refusal('not-in-book', `/voids/${n}/record`)); });
  if (absent.length > 0) return byPath(absent, payload);

  if (c.narrows !== undefined) {
    const target = book.entry(c.narrows.entry)!;
    const now = handles(effectiveAudience(target.seq, target.audience, book.narrowings(), Number.POSITIVE_INFINITY));
    const widened = c.narrows.to.flatMap((h, n) => (now.has(h) ? [] : [refusal('widens', `/narrows/to/${n}`)]));
    if (widened.length > 0) return byPath(widened, payload);
  }

  // `enter` is not built in M1: the first fact refuses the whole correction, and no later one is judged.
  if ((c.writes ?? []).length > 0) return [refusal('not-built', '/writes/0')];
  return [];
}

/** The entry B13 writes from a correction that stands (Part 8, section 5). */
export function correctionEntry(payload: Json, token: string, generation: number, book: CorrectionBook): EntryDraft {
  const c = payload as unknown as Correction;
  const cited = [...new Set(c.concerns)].map((e) => book.entry(e)!);
  const { class: cls, audience } = correctionVisibility(cited, { narrowings: book.narrowings() });
  const key: DrawKey = ['z1', 'correction', generation, token];
  return {
    kind: 'correction', writer: 'steward', class: cls, audience: audience as unknown as Json,
    fiction: c.speaks_of, scene: book.scene(),
    payload: payload as { readonly [field: string]: Json },
    ...(cls === 'blind' ? { key } : {}),
  };
}

/**
 * Whether the steward may read the first entry of each of a receipt's batches (Part 8, section 5;
 * Part 1, sections 6, 7 and 10; ruling #86): by its class and its written audience less every narrowing
 * committed before it, a patent entry only if a character he plays is in it, and for a correction every
 * entry it cites, and so on down, each judged the same way, from the book as it stood at the receipt's
 * commit. A blind correction (one citing a still-blind entry) is so named by no batch.
 */
export function permittedBatches(book: CorrectionBook, receipt: Receipt): (batch: number) => boolean {
  const { steward, options } = book.asAt(receipt);
  return (batch) => {
    const head = book.entry(batch);
    // Narrowings committed before the batch's commit: the batch's own entries are no narrowing of it.
    return head !== undefined && canReadEntry(head, steward, { ...options, asOf: batch - 1 });
  };
}

/** The correction operation, for the request desk. Corrections are checked and written one at a time, so each
 * reads the book (its entries, records and narrowings) as every earlier correction left it. */
export function correctionOperation(options: CorrectionOptions): OperationHandler {
  let turn: Promise<unknown> = Promise.resolve();
  return {
    // A correction is the steward's alone (Part 8, section 4's admission; section 5): anyone else's fresh
    // request is refused to its caller before any check reads the book or a token is claimed (M1.13b-r1-F1).
    parties: ['steward'],
    async serve(context: RequestContext) {
      const run = turn.then(async () => {
        const { request } = context;
        const written = options.written();
        const refusals = correctionRefusals(request.payload, options);
        if (refusals.length > 0) {
          await context.write({ settle: { answer: 'refused', reply: { refused: refusals as unknown as Json } }, written });
          return;
        }
        const entry = correctionEntry(request.payload, request.token, request.generation, options.book);
        await context.write({ entries: [entry], settle: { answer: 'wrote' }, written });
      });
      turn = run.catch(() => undefined);
      await run;
    },
    // The steward's answer is the acknowledgement, derived from the receipt and the book at its commit,
    // never the receipt (Part 8, section 5): the same bytes first, on a resend and a status question.
    render: (receipt) => acknowledgement(receipt, receipt.answer === 'wrote' ? permittedBatches(options.book, receipt) : undefined),
  };
}
