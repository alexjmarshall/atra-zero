import { deepStrictEqual, throws } from 'node:assert';
import { test } from 'node:test';
import { SpansUndecided, speechSpans, type OpenCase } from '../../src/core/speech.ts';

test('spans: each style of double quotation mark, in order, as typed', () => {
  deepStrictEqual(speechSpans('"Good day," I say, and then, "Is Barbara in?"'), ['Good day,', 'Is Barbara in?']);
  deepStrictEqual(speechSpans('“Good day.” I wait.'), ['Good day.']);
  deepStrictEqual(speechSpans('„Guten Tag.“ Ich warte.'), ['Guten Tag.']);
  deepStrictEqual(speechSpans('«Bonjour.» »Guten Tag.«'), ['Bonjour.', 'Guten Tag.']);
  deepStrictEqual(speechSpans('„Ja.“ “Yes.” "Aye."«Oui.»'), ['Ja.', 'Yes.', 'Aye.', 'Oui.']);
  deepStrictEqual(speechSpans('"One line\nand another." « Oui. »'), ['One line\nand another.', ' Oui. ']);
});

test('spans: none without double quotation marks', () => {
  deepStrictEqual(speechSpans(''), []);
  deepStrictEqual(speechSpans("I tell her the case is at the founder's."), []);
  deepStrictEqual(speechSpans("'Good day,' I say. ‘And you?’ ‹Oui.› ‚Ja.‘"), []);
});

test('spans: a case section 5 leaves open has no answer', () => {
  const cases: readonly (readonly [string, OpenCase, number])[] = [
    ['I say "Good day, and wait.', 'unclosed', 6],
    ['"Yes." I add, "No', 'unclosed', 14],
    ['"He said “go” and left."', 'nested', 0],
    ['“He said “go” and left.”', 'nested', 0],
    ['„Guten Tag.”', 'nested', 0],
    ['I shrug. "…"', 'wordless', 9],
    ['""', 'wordless', 0],
  ];
  for (const [text, open, at] of cases) {
    throws(
      () => speechSpans(text),
      (e) => e instanceof SpansUndecided && e.open === open && e.at === at,
      text,
    );
  }
});
