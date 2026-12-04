import { deepStrictEqual, throws } from 'node:assert';
import { test } from 'node:test';
import { MalformedQuotation, speechSpans, type Malformed } from '../../src/core/speech.ts';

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

test('spans: a quotation ends at the first closing mark of its own style, and other marks in it are words', () => {
  deepStrictEqual(speechSpans('"He said “go” and left." I nod.'), ['He said “go” and left.']);
  deepStrictEqual(speechSpans('“He said "go, and left.” «Non, „ja.»'), ['He said "go, and left.', 'Non, „ja.']);
  deepStrictEqual(speechSpans('„He said ” and «go».“'), ['He said ” and «go».']);
  deepStrictEqual(speechSpans('“First.\n\nSecond.”\n\n“Third.”'), ['First.\n\nSecond.', 'Third.']);
});

test('spans: a quotation is speech only if it holds a letter or a number, in any script', () => {
  deepStrictEqual(speechSpans('I shrug. "…" "" « » "Well?"'), ['Well?']);
  deepStrictEqual(speechSpans('"7" "日本" "٣" "𐌰"'), ['7', '日本', '٣', '𐌰']);
});

test('spans: a message whose marks do not pair is refused, at the mark at fault', () => {
  const cases: readonly (readonly [string, Malformed, number])[] = [
    ['I say "Good day, and wait.', 'unclosed', 6],
    ['"Yes." I add, "No', 'unclosed', 14],
    ['„Guten Tag.”', 'unclosed', 0],
    ['Good day,” I say.', 'unopened', 9],
    ['“Yes.”” I say.', 'unopened', 6],
    ['“He said “go” and left.”', 'reopened', 9],
    ['“One.\n\n“Two.”', 'reopened', 7],
    ['„One.\n\n„Two.“', 'reopened', 7],
    ['«One «two».', 'reopened', 5],
    ['»One »two«.', 'reopened', 5],
  ];
  for (const [text, malformed, at] of cases) {
    throws(() => speechSpans(text), (e) => e instanceof MalformedQuotation && e.malformed === malformed && e.at === at, text);
  }
});
