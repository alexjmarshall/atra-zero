// A message's speech: each run of words set in double quotation marks, in order (Part 1,
// section 5). The split reads punctuation only, never meaning.

/** Each opening mark, and the mark that closes it. */
const CLOSES: ReadonlyMap<string, string> = new Map([
  ['"', '"'],
  ['“', '”'],
  ['„', '“'],
  ['«', '»'],
  ['»', '«'],
]);
const MARKS = /["“”„«»]/u;
const WORD = /[\p{L}\p{N}]/u;

/** `unclosed`: the message ends first. `nested`: another mark comes first. `wordless`: no words inside. */
export type OpenCase = 'unclosed' | 'nested' | 'wordless';

/** A quotation section 5 doesn't say how to split. The designer rules on each case; until then there is no answer. */
export class SpansUndecided extends Error {
  readonly open: OpenCase;
  /** Where its opening mark stands in the text. */
  readonly at: number;
  constructor(open: OpenCase, at: number) {
    super(`the quotation at ${at} is ${open}, which Part 1, section 5, leaves open`);
    this.name = 'SpansUndecided';
    this.open = open;
    this.at = at;
  }
}

/** The text of each span, as typed, without its marks. Span 1 is the first. */
export function speechSpans(text: string): readonly string[] {
  const spans: string[] = [];
  for (let at = 0; at < text.length; at++) {
    const closing = CLOSES.get(text.charAt(at));
    if (closing === undefined) continue;
    const length = text.slice(at + 1).search(MARKS);
    if (length < 0) throw new SpansUndecided('unclosed', at);
    const end = at + 1 + length;
    if (text.charAt(end) !== closing) throw new SpansUndecided('nested', at);
    const words = text.slice(at + 1, end);
    if (!WORD.test(words)) throw new SpansUndecided('wordless', at);
    spans.push(words);
    at = end;
  }
  return spans;
}
