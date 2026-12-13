import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  canReadEntry, deliverEntry, extractNarrowings, filterBySchema, isInAudience,
  isValidNarrowing, narrowAudience, presentAudience, type Audience, type BookEntry, type Reader,
} from '../../src/core/audience.ts';
import { BatchRefused, buildBatch, ChainReader, emptyBook, type ChainHead, type ChainReport, type EntryClass, type EntryDraft } from '../../src/core/book.ts';
import type { Json } from '../../src/core/canonical.ts';
import type { StoredEntry } from '../../src/core/ports/store.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { speechSpans } from '../../src/core/speech.ts';

const readers = {
  narrator: { role: 'narrator' },
  preparer: { role: 'preparer' },
  engine: { role: 'engine' },
  alex: { role: 'player', player: 'alex', character: 'lienhart' },
  bea: { role: 'player', player: 'bea', character: 'veit' },
  steward: { role: 'steward', player: 'steward', character: 'dorle' },
} as const satisfies Record<string, Reader>;

type ReaderName = keyof typeof readers;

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
    readonly reads: readonly {
      readonly name: string;
      readonly entry: BookEntry;
      readonly allowed: readonly ReaderName[];
    }[];
    readonly fields: readonly {
      readonly schema: string;
      readonly input: Json;
      readonly class: EntryClass;
      readonly field: readonly string[];
      readonly allowed: readonly ReaderName[];
      readonly denied: readonly ReaderName[];
    }[];
    readonly writes: readonly {
      readonly name: string;
      readonly company: Extract<Audience, { present: unknown }>;
      readonly exclude: readonly string[];
      readonly expected: Audience;
      readonly previous?: Audience;
    }[];
    readonly narrowing: {
      readonly entry: BookEntry;
      readonly correction: BookEntry;
      readonly invalidWidening: BookEntry;
      readonly readers: readonly {
        readonly asOf: number;
        readonly allowedPlayers: readonly ReaderName[];
      }[];
      readonly storedAudience: Audience;
    };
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

for (const { name, entry, allowed } of audience.reads) {
  test(`Part 1 audience oracle: ${name}`, () => {
    for (const [label, reader] of Object.entries(readers)) {
      const expected = allowed.some((who) => who === label);
      strictEqual(canReadEntry(entry, reader), expected, label);
      strictEqual(deliverEntry(entry, reader, { schemas }) !== undefined, expected, label);
    }
  });
}

function fieldAt(value: Json | undefined, path: readonly string[]): Json | undefined {
  for (const component of path) {
    if (value === null || typeof value !== 'object') return undefined;
    value = (value as Readonly<Record<string, Json>>)[component];
  }
  return value;
}

for (const { schema, input, class: baseClass, field, allowed, denied } of audience.fields) {
  test(`Part 1 field oracle: ${schema} / ${field.join('.')}`, () => {
    const expected = fieldAt(input, field);
    for (const label of allowed) {
      const output = filterBySchema(input, schema, schemas, readers[label], { baseClass });
      deepStrictEqual(fieldAt(output, field), expected, label);
    }
    for (const label of denied) {
      const output = filterBySchema(input, schema, schemas, readers[label], { baseClass });
      strictEqual(fieldAt(output, field), undefined, label);
    }
  });
}

for (const { name, company, exclude, expected, previous } of audience.writes) {
  test(`Part 1 written audience oracle: ${name}`, () => {
    const written = presentAudience(company.present);
    const retained = company.present.map((party) => 'who' in party ? party.who : party.crowd)
      .filter((handle) => !exclude.includes(handle));
    const projected = narrowAudience(written, retained);
    deepStrictEqual(projected, expected);
    if (previous !== undefined && 'present' in previous) {
      const previousNames = new Set(previous.present.flatMap((party) => 'who' in party ? [party.who] : []));
      const laterNames = company.present.flatMap((party) =>
        'who' in party && !previousNames.has(party.who) ? [party.who] : []);
      for (const name of laterNames) {
        strictEqual(isInAudience(previous, name), false);
        strictEqual(isInAudience(projected, name), true);
      }
    }
  });
}

test('Part 1 narrowing changes fresh reads from its own position and refuses widening', () => {
  const { entry, correction, invalidWidening, readers: cuts, storedAudience } = audience.narrowing;
  const narrowings = extractNarrowings([correction]);
  for (const { asOf, allowedPlayers } of cuts) {
    for (const label of ['alex', 'bea', 'steward'] as const) {
      const expected = allowedPlayers.includes(label);
      const options = { asOf, narrowings, schemas };
      strictEqual(canReadEntry(entry, readers[label], options), expected, `${label} at ${asOf}`);
      strictEqual(deliverEntry(entry, readers[label], options) !== undefined, expected, `${label} at ${asOf}`);
    }
  }
  const [narrowing] = narrowings;
  const [widening] = extractNarrowings([invalidWidening]);
  ok(narrowing && widening);
  strictEqual(isValidNarrowing(entry.audience, narrowing.to), true);
  strictEqual(isValidNarrowing(entry.audience, widening.to), false);
  deepStrictEqual(entry.audience, storedAudience);
});
