// The strict JSON reader, for every boundary (Part 11, sections 7 and 8, pin 11).
// `JSON.parse` accepts silently what the engine must refuse: a duplicate key (the
// last wins), an integer past 2^53 - 1 (rounded), and a lone surrogate (kept). This
// reader parses RFC 8259 JSON text itself and refuses, with the offset:
//
// - anything outside RFC 8259's grammar: `NaN` and `Infinity`, comments, trailing
//   commas, single quotes, a byte-order mark, unescaped control characters, leading
//   zeros, and anything after the value but whitespace;
// - a key that repeats in one object, compared after unescaping;
// - a lone surrogate in a string or key, escaped or raw;
// - an integer literal (no fraction, no exponent) whose magnitude passes 2^53 - 1;
// - a number whose value isn't finite (`1e400`).
//
// A number with a fraction or an exponent is a double, kept if finite, as the
// checker's Python reads it (`json.loads`, then `rfc8785`, which refuses only
// integers outside the safe range and non-finite floats). M0.3o's raw-boundary
// vectors, recorded against the checker, test exactly this edge.

/** A JSON value as the reader yields it. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** JSON text the reader refuses, with the offset (in UTF-16 code units) where it went wrong. */
export class StrictJsonError extends SyntaxError {
  readonly offset: number;
  constructor(reason: string, offset: number) {
    super(`${reason} at offset ${offset}`);
    this.name = 'StrictJsonError';
    this.offset = offset;
  }
}

const NUMBER = /-?(?:0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/y;
const SAFE = 2n ** 53n - 1n;

/** Reads JSON text strictly. Throws `StrictJsonError`. */
export function readJson(text: string): Json {
  const reader = new Reader(text);
  try {
    reader.space();
    const value = reader.value();
    reader.space();
    if (reader.at < text.length) reader.fail('text after the value');
    return value;
  } catch (e) {
    // Nesting deeper than the platform's stack is refused, never half-read.
    if (e instanceof RangeError) throw new StrictJsonError('nesting too deep', reader.at);
    throw e;
  }
}

class Reader {
  at = 0;
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }

  fail(reason: string, at = this.at): never {
    throw new StrictJsonError(reason, at);
  }

  space(): void {
    const t = this.text;
    while (this.at < t.length) {
      const c = t.charCodeAt(this.at);
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) this.at++;
      else break;
    }
  }

  value(): Json {
    const c = this.text[this.at];
    switch (c) {
      case '{':
        return this.object();
      case '[':
        return this.array();
      case '"':
        return this.string();
      case 't':
        return this.word('true', true);
      case 'f':
        return this.word('false', false);
      case 'n':
        return this.word('null', null);
      default:
        if (c === '-' || (c !== undefined && c >= '0' && c <= '9')) return this.number();
        return this.fail(c === undefined ? 'end of text where a value was expected' : `unexpected ${JSON.stringify(c)}`);
    }
  }

  word<T extends Json>(word: string, value: T): T {
    if (!this.text.startsWith(word, this.at)) this.fail(`unexpected ${JSON.stringify(this.text[this.at])}`);
    this.at += word.length;
    return value;
  }

  number(): number {
    const start = this.at;
    NUMBER.lastIndex = start;
    const m = NUMBER.exec(this.text);
    if (m === null) return this.fail('malformed number');
    const literal = m[0];
    this.at = start + literal.length;
    const next = this.text[this.at];
    if (next !== undefined && /[0-9.eE+-]/.test(next)) this.fail('malformed number');
    if (m[1] === undefined && m[2] === undefined) {
      const n = BigInt(literal);
      if (n > SAFE || n < -SAFE) this.fail('integer past 2^53 - 1', start);
      return Number(literal);
    }
    const v = Number(literal);
    if (!Number.isFinite(v)) this.fail('number not finite', start);
    return v;
  }

  string(): string {
    const t = this.text;
    const start = this.at;
    this.at++; // the opening quote
    let out = '';
    let run = this.at;
    for (;;) {
      if (this.at >= t.length) this.fail('unterminated string', start);
      const c = t.charCodeAt(this.at);
      if (c === 0x22) {
        out += t.slice(run, this.at);
        this.at++;
        break;
      }
      if (c < 0x20) this.fail('unescaped control character in a string');
      if (c === 0x5c) {
        out += t.slice(run, this.at);
        out += this.escape();
        run = this.at;
        continue;
      }
      this.at++;
    }
    if (!out.isWellFormed()) this.fail('lone surrogate in a string', start);
    return out;
  }

  escape(): string {
    const t = this.text;
    const e = t[this.at + 1];
    this.at += 2;
    switch (e) {
      case '"':
        return '"';
      case '\\':
        return '\\';
      case '/':
        return '/';
      case 'b':
        return '\b';
      case 'f':
        return '\f';
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case 'u': {
        const hex = t.slice(this.at, this.at + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail('malformed \\u escape', this.at - 2);
        this.at += 4;
        return String.fromCharCode(Number.parseInt(hex, 16));
      }
      default:
        return this.fail('unknown escape', this.at - 2);
    }
  }

  array(): Json[] {
    this.at++;
    const out: Json[] = [];
    this.space();
    if (this.text[this.at] === ']') {
      this.at++;
      return out;
    }
    for (;;) {
      this.space();
      out.push(this.value());
      this.space();
      const c = this.text[this.at];
      this.at++;
      if (c === ']') return out;
      if (c !== ',') this.fail("expected ',' or ']'", this.at - 1);
    }
  }

  object(): { [key: string]: Json } {
    this.at++;
    const out: { [key: string]: Json } = {};
    const seen = new Set<string>();
    this.space();
    if (this.text[this.at] === '}') {
      this.at++;
      return out;
    }
    for (;;) {
      this.space();
      if (this.text[this.at] !== '"') this.fail('expected a key');
      const keyAt = this.at;
      const key = this.string();
      if (seen.has(key)) this.fail(`duplicate key ${JSON.stringify(key)}`, keyAt);
      seen.add(key);
      this.space();
      if (this.text[this.at] !== ':') this.fail("expected ':'");
      this.at++;
      this.space();
      // Defined, not assigned, so a key "__proto__" is an ordinary property.
      Object.defineProperty(out, key, { value: this.value(), enumerable: true, writable: true, configurable: true });
      this.space();
      const c = this.text[this.at];
      this.at++;
      if (c === '}') return out;
      if (c !== ',') this.fail("expected ',' or '}'", this.at - 1);
    }
  }
}
