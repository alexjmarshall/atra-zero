import { deepStrictEqual, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BatchRefused, buildBatch, ChainReader, emptyBook, type ChainHead, type ChainReport, type EntryDraft } from '../../src/core/book.ts';
import type { StoredEntry } from '../../src/core/ports/store.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { speechSpans } from '../../src/core/speech.ts';

interface BookVectors {
  readonly book: {
    readonly genesis: string;
    readonly origin: ChainHead;
    readonly written: string;
    readonly secrets: { readonly seed: string; readonly confessionalKey: string };
    readonly entries: readonly StoredEntry[];
    readonly batches: readonly {
      readonly request: string | null;
      readonly drafts: readonly EntryDraft[];
      readonly head: ChainHead;
    }[];
    readonly invalidBatches: readonly {
      readonly name: string;
      readonly request?: string;
      readonly drafts: readonly EntryDraft[];
      readonly index: number;
    }[];
    readonly damagedChains: readonly {
      readonly name: string;
      readonly at: number;
      readonly replacement: StoredEntry | null;
      readonly expected: Extract<ChainReport, { match: false }>;
    }[];
  };
  readonly speech: readonly { readonly text: string; readonly spans: readonly string[] }[];
  readonly audience: {
    readonly shapes: readonly { readonly audience: unknown; readonly valid: boolean }[];
    readonly reads: readonly { readonly name: string; readonly entry: unknown }[];
    readonly fields: readonly { readonly schema: string; readonly input: unknown }[];
    readonly writes: readonly {
      readonly name: string;
      readonly company: unknown;
      readonly expected: unknown;
      readonly previous?: unknown;
    }[];
    readonly narrowing: { readonly entry: unknown; readonly correction: unknown; readonly invalidWidening: unknown };
  };
}

const { book, speech, audience } = JSON.parse(
  readFileSync(new URL('../vectors/book/vectors.json', import.meta.url), 'utf8'),
) as BookVectors;
const schemas = new SchemaSet(JSON.parse(
  readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8'),
) as SchemaBundle);
const context = {
  schemas,
  written: book.written,
  secrets: {
    seed: Buffer.from(book.secrets.seed, 'hex'),
    confessionalKey: Buffer.from(book.secrets.confessionalKey, 'hex'),
  },
};

test('Part 1 book batches match the Python canonical bytes and chained digests', () => {
  let head = emptyBook(book.genesis);
  deepStrictEqual(head, book.origin);
  for (const { drafts, request, head: expectedHead } of book.batches) {
    const expected = book.entries.slice(head.seq, expectedHead.seq);
    const batchContext = { ...context, request: request ?? undefined };
    const built = buildBatch(head, drafts, batchContext);
    deepStrictEqual(built, { entries: expected, head: expectedHead });
    // Same prefix, request and clock: blind salts and all stored bytes repeat.
    deepStrictEqual(buildBatch(head, drafts, batchContext), built);
    head = built.head;
  }
  strictEqual(head.seq, book.entries.length);
});

for (const { name, request, drafts, index } of book.invalidBatches) {
  test(`Part 1 refuses a whole batch: ${name}`, () => {
    const head = emptyBook(book.genesis);
    throws(() => buildBatch(head, drafts, { ...context, request }),
      (error: unknown) => error instanceof BatchRefused && error.index === index);
    deepStrictEqual(head, book.origin);
  });
}

test('Part 1 opens the Python book as a whole and one complete batch at a time', () => {
  const reader = new ChainReader(book.genesis, schemas);
  deepStrictEqual(reader.read([]), { match: true, head: book.origin });
  let from = 0;
  for (const { head } of book.batches) {
    deepStrictEqual(reader.read(book.entries.slice(from, head.seq)), { match: true, head });
    from = head.seq;
  }
  deepStrictEqual(new ChainReader(book.genesis, schemas).read(book.entries), reader.read([]));
});

for (const { name, at, replacement, expected } of book.damagedChains) {
  test(`Part 1 reports the first chain fault: ${name}`, () => {
    const entries = [...book.entries];
    entries.splice(at - 1, 1, ...(replacement === null ? [] : [replacement]));
    const reader = new ChainReader(book.genesis, schemas);
    const report = reader.read(entries);
    deepStrictEqual(report, expected);
    deepStrictEqual(reader.read(book.entries), expected);
  });
}

test('Part 1 splits only double-quoted speech, leaving contents in order and verbatim', () => {
  for (const { text, spans } of speech) deepStrictEqual(speechSpans(text), spans, text);
});

test('Part 1 audience schemas agree with the checked projection fixtures', () => {
  for (const shape of audience.shapes) {
    strictEqual(schemas.validate('urn:atra:zero:book:audience', shape.audience).valid, shape.valid,
      JSON.stringify(shape.audience));
  }
  for (const { name, entry } of audience.reads) {
    strictEqual(schemas.validate('urn:atra:zero:book:entry', entry).valid, true, name);
  }
  for (const { schema, input } of audience.fields) {
    strictEqual(schemas.validate(schema, input).valid, true, schema);
  }
  for (const { name, company, expected, previous } of audience.writes) {
    for (const shape of previous === undefined ? [company, expected] : [company, expected, previous]) {
      strictEqual(schemas.validate('urn:atra:zero:book:audience', shape).valid, true, name);
    }
  }
  const { entry, correction, invalidWidening } = audience.narrowing;
  // The widening is schema-valid. The audience writer has to refuse it.
  for (const fixture of [entry, correction, invalidWidening]) {
    strictEqual(schemas.validate('urn:atra:zero:book:entry', fixture).valid, true);
  }
});
