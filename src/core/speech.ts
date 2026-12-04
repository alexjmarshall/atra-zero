// A message's speech: its words in double quotation marks, in order (Part 1, section 5). The
// split reads punctuation only, never meaning. The relay and the player's table both use it.

/** Each opening mark, and the mark that closes it. */
const CLOSES: ReadonlyMap<string, string> = new Map([
  ['"', '"'],
  ['“', '”'],
  ['„', '“'],
  ['«', '»'],
  ['»', '«'],
]);
const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;

/**
 * `unclosed`: a quotation never ends. `reopened`: a quotation's own opening mark comes again
 * before it ends. `unopened`: a `”` that closes nothing.
 */
export type Malformed = 'unclosed' | 'reopened' | 'unopened';

/** A message whose quotation marks don't pair. It is refused whole, for its player to mend. */
export class MalformedQuotation extends Error {
  readonly malformed: Malformed;
  /** Where the mark at fault stands in the text. */
  readonly at: number;
  constructor(malformed: Malformed, at: number) {
    super(`the quotation mark at ${at} is ${malformed}`);
    this.name = 'MalformedQuotation';
    this.malformed = malformed;
    this.at = at;
  }
}

/** The text of each span, as typed, without its marks. Span 1 is the first. */
export function speechSpans(text: string): readonly string[] {
  const spans: string[] = [];
  for (let at = 0; at < text.length; at++) {
    const opening = text.charAt(at);
    if (opening === '”') throw new MalformedQuotation('unopened', at);
    const closing = CLOSES.get(opening);
    if (closing === undefined) continue;
    const end = text.indexOf(closing, at + 1);
    if (end < 0) throw new MalformedQuotation('unclosed', at);
    const again = text.indexOf(opening, at + 1);
    if (again >= 0 && again < end) throw new MalformedQuotation('reopened', again);
    const words = text.slice(at + 1, end);
    if (LETTER_OR_NUMBER.test(words)) spans.push(words);
    at = end;
  }
  return spans;
}
