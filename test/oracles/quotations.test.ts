// How a message splits into spans of speech (Part 1, sections 5 and 21; rulings #23, #34 and #38): vectors
// read from the specification by hand, then every short message against the same rules put as one grammar.
import { deepStrictEqual, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MalformedQuotation, speechSpans } from '../../src/core/speech.ts';

const { split, malformed } = JSON.parse(
  readFileSync(new URL('../vectors/speech/quotations.json', import.meta.url), 'utf8'),
) as {
  readonly split: readonly { readonly name: string; readonly text: string; readonly spans: readonly string[] }[];
  readonly malformed: readonly { readonly name: string; readonly text: string }[];
};

// A quotation runs to its style's first closing mark and can't hold its own opening mark; the straight
// style has one mark for both. Outside a quotation no mark may stand alone.
const QUOTATION = /"([^"]*)"|“([^“”]*)”|„([^„“]*)“|«([^«»]*)»|»([^»«]*)«/gu;
const MESSAGE = new RegExp(`^(?:[^"“”„«»]|${QUOTATION.source})*$`, 'u');

/** The spans the rules give, or null for a malformed message. */
function reference(text: string): readonly string[] | null {
  if (!MESSAGE.test(text)) return null;
  return [...text.matchAll(QUOTATION)].map((m) => m[0].slice(1, -1)).filter((words) => /[\p{L}\p{N}]/u.test(words));
}

function engine(text: string): readonly string[] | null {
  try {
    return speechSpans(text);
  } catch (error) {
    if (error instanceof MalformedQuotation) return null;
    throw error;
  }
}

for (const { name, text, spans } of split) {
  test(`a message splits into its spans: ${name}`, () => {
    deepStrictEqual(speechSpans(text), spans);
    deepStrictEqual(reference(text), spans);
  });
}

for (const { name, text } of malformed) {
  test(`a malformed message is refused: ${name}`, () => {
    throws(() => speechSpans(text), MalformedQuotation);
    strictEqual(reference(text), null);
  });
}

test('every message of up to six marks, letters and paragraph breaks splits as the rules say', () => {
  const alphabet = ['"', '“', '”', '„', '«', '»', 'a', '\n\n'];
  let messages = [''];
  for (let length = 0; length <= 6; length++) {
    for (const text of messages) {
      const [got, want] = [engine(text), reference(text)];
      if (JSON.stringify(got) !== JSON.stringify(want)) deepStrictEqual(got, want, JSON.stringify(text));
    }
    if (length < 6) messages = messages.flatMap((text) => alphabet.map((next) => text + next));
  }
});
