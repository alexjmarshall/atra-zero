// The campaign format (Part 11, section 12, G4), exactly, and the two digests taken
// over it: a copy's identity (Part 8, section 10) and an anchor's digest (A73).
//
// - UTF-8 with no byte-order mark; every line ends with one line feed, the last
//   line included.
// - Line 0 is the RFC 8785 form of `{"genesis": …}`.
// - Line n is the RFC 8785 form of `{"commit": n, "entries": […], "records": […]}`:
//   the commit's entries in sequence order and its ledger records in position order,
//   `[]` where it has none.
// - The prefix through commit n is lines 0 to n.
//
// **What this module decides, and what it leaves.** Reading is strict: a file is
// accepted only if writing what was read gives back the same bytes, so a copy
// round-trips byte for byte and its identity is the identity of what was read. An
// entry must carry its `seq` (the book's entry schema requires it), gapless from 1
// across the lines, since the line keeps the sequence order and nothing else does.
// Records are kept in the order given: a record's position is the ledger's, checked
// where the ledger is read (Part 8), not here. **G4 carries no commit row** (pin 1's
// row, whose fields are the engine's to say): a store that takes a read prefix
// builds its own rows, and this module builds none.
import { canonicalJson, type Json } from './canonical.ts';
import { sha256Stream, toHex, utf8 } from './hash.ts';
import { readJson } from './strict-json.ts';

// Both platforms the engine runs on (Node, Workers) have the WHATWG decoder; the
// core's type check carries no platform library, so it is declared here.
declare const TextDecoder: new (label: 'utf-8', options: { fatal: true; ignoreBOM: true }) => { decode(bytes: Uint8Array): string };

/** An entry as a store keeps it: its sequence and its RFC 8785 text. */
export interface FormatEntry {
  readonly seq: number;
  readonly text: string;
}

/** A ledger record as a store keeps it: its RFC 8785 text. */
export interface FormatRecord {
  readonly text: string;
}

/** One commit's line: its number, entries and records, without a row (G4 carries none). */
export interface FormatCommit {
  readonly commit: number;
  readonly entries: readonly FormatEntry[];
  readonly records: readonly FormatRecord[];
}

/** A prefix read from the format: the genesis record's RFC 8785 text, and commits 1 to n. */
export interface CampaignPrefix {
  readonly genesis: string;
  readonly commits: readonly FormatCommit[];
}

/** Which check a file failed, in the kinds an opening reports (Part 8, `book-damaged`). */
export type FormatFault = 'genesis' | 'schema' | 'gap';

/** Bytes that are not a prefix in the campaign format. */
export class FormatRefused extends Error {
  readonly failed: FormatFault;
  constructor(failed: FormatFault, message: string) {
    super(message);
    this.name = 'FormatRefused';
    this.failed = failed;
  }
}

/**
 * Writes the prefix in the campaign format: line 0 from `genesis` (a JSON text),
 * then one line for each commit, which must run 1, 2, … with each entry's `seq`
 * matching the `seq` its text carries and continuing the last, gapless from 1.
 */
export function writePrefix(genesis: string, commits: readonly FormatCommit[]): Uint8Array {
  const writer = new PrefixWriter(genesis);
  const lines: string[] = [writer.genesisLine];
  for (const c of commits) lines.push(writer.line(c));
  return utf8(lines.join('\n') + '\n');
}

/**
 * The campaign format written a line at a time, for exports that must not hold a
 * whole prefix (Part 11, section 8, pin 6: "streamed out in chunks"). Its lines,
 * each followed by one line feed, are exactly `writePrefix`'s bytes.
 */
export class PrefixWriter {
  /** Line 0, without its line feed. */
  readonly genesisLine: string;
  #commit = 0;
  #seq = 0;

  constructor(genesis: string) {
    this.genesisLine = canonicalJson({ genesis: readJson(genesis) });
  }

  /** The next commit's line, without its line feed; commits must run 1, 2, … and entries continue the last `seq`. */
  line(c: FormatCommit): string {
    if (c.commit !== this.#commit + 1) throw new RangeError(`commit ${c.commit} where ${this.#commit + 1} was due`);
    let seq = this.#seq;
    const entries = c.entries.map((e) => {
      const value = readJson(e.text);
      seq += 1;
      if (e.seq !== seq || !isObject(value) || value.seq !== seq) {
        throw new RangeError(`entry ${e.seq} of commit ${c.commit} must carry seq ${seq}, in its text and as stored`);
      }
      return value;
    });
    const records = c.records.map((r) => readJson(r.text));
    const line = canonicalJson({ commit: c.commit, entries, records });
    this.#commit = c.commit;
    this.#seq = seq;
    return line;
  }
}

/**
 * Reads a prefix in the campaign format, strictly: valid UTF-8 with no byte-order
 * mark, every line ended by one line feed, every line in RFC 8785 form (so writing
 * it again gives the same bytes), line 0 exactly `{"genesis": …}`, and line n
 * exactly `{"commit": n, "entries": […], "records": […]}` with each entry an
 * object whose `seq` continues the last, gapless from 1. Throws `FormatRefused`.
 */
export function readPrefix(bytes: Uint8Array): CampaignPrefix {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    throw new FormatRefused('genesis', 'the file begins with a byte-order mark');
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new FormatRefused('genesis', 'the file is not valid UTF-8');
  }
  if (!text.endsWith('\n')) throw new FormatRefused('genesis', 'the last line does not end with a line feed');
  const lines = text.slice(0, -1).split('\n');
  const reader = new PrefixReader();
  const commits: FormatCommit[] = [];
  for (const line of lines) {
    const read = reader.line(line);
    if (read !== null) commits.push(read);
  }
  return Object.freeze({ genesis: reader.genesis!, commits: Object.freeze(commits) });
}

/**
 * The strict reader a line at a time, for checks that must not hold a whole prefix
 * (pin 6). Each line is given as decoded text without its line feed; the caller
 * checks the bytes (no byte-order mark, valid UTF-8, a line feed after every line,
 * the last included), as `readPrefix` does. A line feed never falls inside a UTF-8
 * sequence, so decoding each line apart is decoding the whole. Line 0 gives `null`
 * and sets `genesis`; every later line gives its commit. Throws `FormatRefused`.
 */
export class PrefixReader {
  /** The genesis record's RFC 8785 text, once line 0 has been read. */
  genesis: string | null = null;
  #n = 0;
  #seq = 0;

  /** The number of commit lines read so far. */
  get commits(): number {
    return this.genesis === null ? 0 : this.#n - 1;
  }

  line(text: string): FormatCommit | null {
    const n = this.#n;
    if (n === 0) {
      const top = parseLine(text, 0, 'genesis');
      if (!isObject(top) || Object.keys(top).length !== 1 || !('genesis' in top)) {
        throw new FormatRefused('genesis', 'line 0 must be {"genesis": …} and nothing else');
      }
      this.genesis = canonicalJson(top.genesis);
      this.#n = 1;
      return null;
    }
    const value = parseLine(text, n, 'schema');
    if (!isObject(value) || Object.keys(value).length !== 3 || !Array.isArray(value.entries) || !Array.isArray(value.records) || !('commit' in value)) {
      throw new FormatRefused('schema', `line ${n} must be {"commit", "entries", "records"} and nothing else`);
    }
    if (value.commit !== n) throw new FormatRefused('gap', `line ${n} holds commit ${JSON.stringify(value.commit)}`);
    let seq = this.#seq;
    const entries = (value.entries as readonly Json[]).map((entry) => {
      if (!isObject(entry) || typeof entry.seq !== 'number') {
        throw new FormatRefused('schema', `an entry of commit ${n} carries no seq`);
      }
      seq += 1;
      if (entry.seq !== seq) throw new FormatRefused('gap', `an entry of commit ${n} has seq ${entry.seq} where ${seq} was due`);
      return Object.freeze({ seq, text: canonicalJson(entry) });
    });
    const records = (value.records as readonly Json[]).map((record) => Object.freeze({ text: canonicalJson(record) }));
    this.#seq = seq;
    this.#n = n + 1;
    return Object.freeze({ commit: n, entries: Object.freeze(entries), records: Object.freeze(records) });
  }
}

function parseLine(line: string, n: number, failed: FormatFault): Json {
  let value: Json;
  try {
    value = readJson(line);
  } catch (error) {
    throw new FormatRefused(failed, `line ${n} is not strict JSON: ${String(error)}`);
  }
  if (canonicalJson(value) !== line) throw new FormatRefused(failed, `line ${n} is not in RFC 8785 form`);
  return value;
}

function isObject(value: Json): value is { readonly [key: string]: Json } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A copy's identity (Part 8, section 10): SHA-256, in hex, of the RFC 8785 form of
 * `["atra-zero:copy", source generation, n]`, a line feed, then the prefix's bytes
 * (lines 0 to n), as `writePrefix` gives them.
 */
export function copyIdentity(sourceGeneration: number, n: number, prefix: Uint8Array): string {
  return framedDigest('atra-zero:copy', sourceGeneration, n, prefix);
}

/**
 * An anchor's digest (A73): SHA-256, in hex, of the RFC 8785 form of
 * `["atra-zero:prefix", generation, n]`, a line feed, then the prefix's bytes.
 */
export function anchorDigest(generation: number, n: number, prefix: Uint8Array): string {
  return framedDigest('atra-zero:prefix', generation, n, prefix);
}

function framedDigest(tag: string, generation: number, n: number, prefix: Uint8Array): string {
  const digest = new FramedDigest(tag, generation, n);
  digest.update(prefix);
  return digest.hex();
}

/**
 * A copy's identity taken over its bytes in portions (pin 6): the same digest as
 * `copyIdentity(sourceGeneration, n, prefix)` when the portions, in order, are the
 * prefix's bytes.
 */
export function copyIdentityDigest(sourceGeneration: number, n: number): FramedDigest {
  return new FramedDigest('atra-zero:copy', sourceGeneration, n);
}

/** A framed digest fed in portions: the frame's line, then whatever `update` is given. */
export class FramedDigest {
  readonly #hash: ReturnType<typeof sha256Stream>;

  constructor(tag: string, generation: number, n: number) {
    if (!Number.isSafeInteger(generation) || generation < 1) throw new RangeError(`generation ${generation} is not a generation`);
    if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`commit ${n} is not a commit`);
    this.#hash = sha256Stream();
    this.#hash.update(utf8(canonicalJson([tag, generation, n]) + '\n'));
  }

  update(bytes: Uint8Array): void {
    this.#hash.update(bytes);
  }

  /** The digest in lowercase hex; the digest takes no more bytes after. */
  hex(): string {
    return toHex(this.#hash.digest());
  }
}
