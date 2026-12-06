// M1.AMWo: independent oracle for a written request's acknowledgement (`crash:reply:wrote`).
// Authority: atra-rpg c01d49c48c8c6338d13281cdf99209fb01a75b15, Part 8 sections 5, 6 and 41
// (M1.AMW, rulings #85 and #86), Part 1 sections 6, 7 and 10. Written from the specification,
// never from engine output: every expected acknowledgement below is derived here by hand from
// a receipt and the store as it stood at the receipt's commit.
//
// What this oracle fixes (section 5):
// - the acknowledgement is the receipt's token, its admission's generation, answer `wrote` and
//   its permitted batches, and nothing else; its bytes are canonical JSON (RFC 8785);
// - a batch is permitted when its first entry is readable to the sender at the receipt's
//   commit: by class and audience together (Part 1, section 6), the audience its written one
//   less every narrowing committed before that commit (Part 1, section 7), and, for a
//   correction, recursively down every entry it cites (Part 1, section 10; ruling #86);
// - the inputs are historical: a narrowing or opening after the commit changes nothing;
// - the same bytes on the first answer, every resend and a status question's `answered`;
// - a session's opening is acknowledged only once its anchor is durable (B12);
// - on the device a taken item naming a batch is pending until that batch's event is applied
//   or an authenticated catch-up completes through a watermark covering it; an unfinished
//   catch-up proves nothing; one naming no batch settles at once (section 6).
//
// What it does not do: bind an engine. M1.12 and M1.13b (and B12/B14's paths) must feed it the
// receipt, the store at that commit and the bytes they actually sent, constructed from their own
// fixture, never copied from the expectations here.

import { readFileSync } from 'node:fs';
import type { SchemaBundle } from '../../src/core/schema.ts';

/** The schemas M1.AMW changed, from the real checker export at c01d49c (written-ack-schemas.json),
 * laid over the shared bundle, whose other schemas are unchanged at c01d49c. The shared
 * schemas/spec.json moves to c01d49c with the engine's outbox; until then the oracle uses this. */
export const ADOPTED = 'c01d49c48c8c6338d13281cdf99209fb01a75b15';
export const pinned = JSON.parse(readFileSync(new URL('./written-ack-schemas.json', import.meta.url), 'utf8')) as
  { source: { repository: string; commit: string; export_sha256: string; base: string; note: string }; schemas: Record<string, unknown> };
export const shared = JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle;
export const adoptedBundle: SchemaBundle = shared.source.commit === ADOPTED ? shared
  : { ...shared, source: { ...shared.source, commit: ADOPTED }, schemas: { ...shared.schemas, ...pinned.schemas } as SchemaBundle['schemas'] };

export type EntryClass = 'patent' | 'close' | 'sealed' | 'blind';

/** A book entry as written: its class, its written audience (characters), its owner for a
 * close entry, and for a correction the entries it cites. */
export interface Entry { readonly seq: number; readonly class: EntryClass; readonly audience: readonly string[]; readonly owner?: string; readonly cites?: readonly number[] }

/** The store as it stood at the receipt's commit: every entry written up to and including it;
 * the narrowings and openings committed before it. */
export interface History {
  readonly entries: readonly Entry[];
  readonly narrowings: readonly { readonly seq: number; readonly removes: readonly string[] }[];
  readonly openings: readonly number[];
}

/** The sender as authenticated, with the characters registered to him as their player at the
 * receipt's commit. The steward reads as a player, and reads nothing patent or close if he
 * plays none. */
export interface Reader { readonly party: 'relay' | 'steward'; readonly plays: readonly string[] }

export interface Receipt {
  readonly position: { readonly commit: number; readonly at: number; readonly n: number };
  readonly kind: 'receipt';
  readonly token: string;
  readonly generation: number;
  readonly as_of: number;
  readonly answer: 'wrote';
  /** The first entry of each batch its token owns, whatever its class (section 9). */
  readonly batches: readonly number[];
}

export interface Acknowledgement { readonly token: string; readonly generation: number; readonly answer: 'wrote'; readonly batches: readonly number[] }

/** RFC 8785 for the values an acknowledgement holds (strings, safe integers, arrays, objects). */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object')
    return '{' + Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((k) => JSON.stringify(k) + ':' + canonical((value as Record<string, unknown>)[k])).join(',') + '}';
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new RangeError('not an integer');
  return JSON.stringify(value);
}

/** Part 1, sections 6, 7 and 10, at the receipt's commit. */
export function readable(seq: number, history: History, reader: Reader, seen: ReadonlySet<number> = new Set()): boolean {
  if (seen.has(seq)) throw new RangeError(`citation cycle at ${seq}`);
  const entry = history.entries.find((e) => e.seq === seq);
  if (!entry) throw new RangeError(`entry ${seq} not in the store at the commit`);
  const removed = new Set(history.narrowings.filter((x) => x.seq === seq).flatMap((x) => x.removes));
  const audience = entry.audience.filter((c) => !removed.has(c));
  let self: boolean;
  switch (entry.class) {
    case 'patent': self = reader.plays.some((c) => audience.includes(c)); break;
    case 'close': self = entry.owner !== undefined && reader.plays.includes(entry.owner); break;
    case 'sealed': case 'blind': self = history.openings.includes(seq); break;
  }
  if (!self) return false;
  const next = new Set(seen).add(seq);
  return (entry.cites ?? []).every((c) => readable(c, history, reader, next));
}

/** Section 5: derived from the receipt and the store at its commit alone. */
export function acknowledge(receipt: Receipt, history: History, reader: Reader): Acknowledgement {
  return { token: receipt.token, generation: receipt.generation, answer: 'wrote', batches: receipt.batches.filter((b) => readable(b, history, reader)) };
}

const at = (commit: number, at: number, token: string, batches: readonly number[], generation = 1): Receipt =>
  ({ position: { commit, at, n: 1 }, kind: 'receipt', token, generation, as_of: at, answer: 'wrote', batches });

const LIENHART: Reader = { party: 'relay', plays: ['lienhart'] };
const STEWARD_PLAYING: Reader = { party: 'steward', plays: ['lienhart'] };
const STEWARD_ALONE: Reader = { party: 'steward', plays: [] };

/** A small book shared by the cases: entries 1-9 are earlier play. */
const BASE: readonly Entry[] = [
  { seq: 1, class: 'patent', audience: ['lienhart', 'veit'] },
  { seq: 2, class: 'patent', audience: ['veit'] },
  { seq: 3, class: 'patent', audience: ['veit', 'gerbott'] },
  { seq: 4, class: 'close', audience: ['veit'], owner: 'veit' },
  { seq: 5, class: 'blind', audience: ['lienhart'] },
  { seq: 6, class: 'sealed', audience: ['lienhart'] },
  { seq: 7, class: 'close', audience: ['lienhart'], owner: 'lienhart' },
];

export interface Case { readonly id: string; readonly reader: Reader; readonly receipt: Receipt; readonly history: History; readonly expected: Acknowledgement; readonly why: string }

const h = (extra: readonly Entry[], narrowings: History['narrowings'] = [], openings: readonly number[] = []): History => ({ entries: [...BASE, ...extra], narrowings, openings });

/** Each expected value is written by hand from the specification, not computed. */
export const cases: readonly Case[] = [
  { id: 'message-patent', reader: LIENHART, receipt: at(10, 7, 'table-alex-00000010', [10]),
    history: h([{ seq: 10, class: 'patent', audience: ['lienhart', 'veit'] }]),
    expected: { token: 'table-alex-00000010', generation: 1, answer: 'wrote', batches: [10] },
    why: 'a said entry whose audience holds his character' },
  { id: 'aside-own-close', reader: LIENHART, receipt: at(11, 8, 'table-alex-00000011', [11]),
    history: h([{ seq: 11, class: 'close', audience: ['lienhart'], owner: 'lienhart' }]),
    expected: { token: 'table-alex-00000011', generation: 1, answer: 'wrote', batches: [11] },
    why: 'his own close entry (an aside)' },
  { id: 'correction-shared-only-veit', reader: STEWARD_PLAYING, receipt: at(12, 8, 'steward-p05-00000012', [12]),
    history: h([{ seq: 12, class: 'patent', audience: ['veit'], cites: [2, 3] }]),
    expected: { token: 'steward-p05-00000012', generation: 1, answer: 'wrote', batches: [] },
    why: 'a patent correction of entries whose audiences share only Veit, the steward playing Lienhart' },
  { id: 'correction-steward-plays-none', reader: STEWARD_ALONE, receipt: at(13, 8, 'steward-p05-00000013', [13]),
    history: h([{ seq: 13, class: 'patent', audience: ['lienhart', 'veit'], cites: [1] }]),
    expected: { token: 'steward-p05-00000013', generation: 1, answer: 'wrote', batches: [] },
    why: 'the steward plays no character, so reads nothing patent' },
  { id: 'correction-steward-playing-readable', reader: STEWARD_PLAYING, receipt: at(14, 8, 'steward-p05-00000014', [14]),
    history: h([{ seq: 14, class: 'patent', audience: ['lienhart', 'veit'], cites: [1] }]),
    expected: { token: 'steward-p05-00000014', generation: 1, answer: 'wrote', batches: [14] },
    why: 'the same correction, the steward playing Lienhart, who is in every audience' },
  { id: 'correction-other-close', reader: STEWARD_PLAYING, receipt: at(15, 8, 'steward-p05-00000015', [15]),
    history: h([{ seq: 15, class: 'close', audience: ['veit'], owner: 'veit', cites: [4] }]),
    expected: { token: 'steward-p05-00000015', generation: 1, answer: 'wrote', batches: [] },
    why: "another player's close entry" },
  { id: 'correction-own-close', reader: STEWARD_PLAYING, receipt: at(16, 8, 'steward-p05-00000016', [16]),
    history: h([{ seq: 16, class: 'close', audience: ['lienhart'], owner: 'lienhart', cites: [7] }]),
    expected: { token: 'steward-p05-00000016', generation: 1, answer: 'wrote', batches: [16] },
    why: 'his own close entry, the steward playing Lienhart' },
  { id: 'correction-earlier-narrowing', reader: STEWARD_PLAYING, receipt: at(17, 9, 'steward-p05-00000017', [17]),
    history: h([{ seq: 17, class: 'patent', audience: ['lienhart', 'veit'], cites: [1] }], [{ seq: 1, removes: ['lienhart'] }]),
    expected: { token: 'steward-p05-00000017', generation: 1, answer: 'wrote', batches: [] },
    why: 'a narrowing committed before the receipt took Lienhart out of the cited entry' },
  { id: 'correction-recursive', reader: STEWARD_PLAYING, receipt: at(20, 12, 'steward-p05-00000020', [20]),
    history: h([
      { seq: 18, class: 'patent', audience: ['lienhart', 'veit'], cites: [1] },
      { seq: 20, class: 'patent', audience: ['lienhart', 'veit'], cites: [18] },
    ], [{ seq: 1, removes: ['lienhart'] }]),
    expected: { token: 'steward-p05-00000020', generation: 1, answer: 'wrote', batches: [] },
    why: 'ruling #86: #4 (20) clarifies #2 (18), which cites #1, narrowed to Veit by #3; the head alone would be readable' },
  { id: 'correction-cites-blind', reader: STEWARD_PLAYING, receipt: at(21, 9, 'steward-p05-00000021', [21]),
    history: h([{ seq: 21, class: 'blind', audience: ['lienhart'], cites: [5] }]),
    expected: { token: 'steward-p05-00000021', generation: 1, answer: 'wrote', batches: [] },
    why: 'a correction citing a still-blind entry is blind at its head' },
  { id: 'correction-cites-opened-sealed', reader: STEWARD_PLAYING, receipt: at(22, 9, 'steward-p05-00000022', [22]),
    history: h([{ seq: 22, class: 'patent', audience: ['lienhart'], cites: [6] }], [], [6]),
    expected: { token: 'steward-p05-00000022', generation: 1, answer: 'wrote', batches: [22] },
    why: 'a sealed entry opened before the commit is readable' },
  { id: 'correction-mixed-batches', reader: STEWARD_PLAYING, receipt: at(25, 9, 'steward-p05-00000025', [23, 24, 25]),
    history: h([
      { seq: 23, class: 'patent', audience: ['lienhart'], cites: [1] },
      { seq: 24, class: 'patent', audience: ['veit'], cites: [2] },
      { seq: 25, class: 'close', audience: ['lienhart'], owner: 'lienhart', cites: [7] },
    ]),
    expected: { token: 'steward-p05-00000025', generation: 1, answer: 'wrote', batches: [23, 25] },
    why: "the permitted batches keep the receipt's order and drop the one he may not read" },
  { id: 'session-second-generation', reader: STEWARD_PLAYING, receipt: at(26, 9, 'steward-p05-00000026', [26], 2),
    history: h([{ seq: 26, class: 'patent', audience: ['lienhart', 'veit'] }]),
    expected: { token: 'steward-p05-00000026', generation: 2, answer: 'wrote', batches: [26] },
    why: "the acknowledgement carries the admission's generation" },
];

/** A narrowing or opening after the receipt's commit: the store as it stands later. Fed to a
 * derivation that wrongly reads the current view, it changes the answer; `acknowledge` is
 * never given it. */
export const later: Readonly<Record<string, History>> = {
  'message-patent': h([{ seq: 10, class: 'patent', audience: ['lienhart', 'veit'] }], [{ seq: 10, removes: ['lienhart'] }]),
  'correction-cites-blind': h([{ seq: 21, class: 'blind', audience: ['lienhart'], cites: [5] }], [], [5, 21]),
};

export type Derivation = (receipt: Receipt, history: History, reader: Reader, id: string) => Acknowledgement;

/** Deliberately wrong derivations: the vectors must refuse each. */
export const broken: Readonly<Record<string, Derivation>> = {
  'every owned batch': (r) => ({ token: r.token, generation: r.generation, answer: 'wrote', batches: r.batches }),
  'head only, not recursive': (r, hist, reader) => ({ token: r.token, generation: r.generation, answer: 'wrote',
    batches: r.batches.filter((b) => readable(b, { ...hist, entries: hist.entries.map((e) => (e.seq === b ? { ...e, cites: [] } : e)) }, reader)) }),
  'class alone, patent always to the steward': (r, hist, reader) => ({ token: r.token, generation: r.generation, answer: 'wrote',
    batches: r.batches.filter((b) => { const e = hist.entries.find((x) => x.seq === b)!; return e.class === 'patent' || readable(b, hist, reader); }) }),
  'the current view': (r, hist, reader, id) => acknowledge(r, later[id] ?? hist, reader),
  'narrowings ignored': (r, hist, reader) => acknowledge(r, { ...hist, narrowings: [] }, reader),
  'reversed order': (r, hist, reader) => { const a = acknowledge(r, hist, reader); return { ...a, batches: [...a.batches].reverse() }; },
  'store generation, not admission': (r, hist, reader) => ({ ...acknowledge(r, hist, reader), generation: 1 }),
};

/** The ledger's fields that must never be in what is sent or kept. */
export const LEDGER_FIELDS = ['position', 'kind', 'as_of', 'refers', 'records', 'reply', 'sender', 'operation', 'request', 'digest'] as const;

/** Audit the bytes a sender was actually sent or kept against the derivation. */
export function auditBytes(id: string, observed: string, expected: Acknowledgement): string[] {
  const bad: string[] = [];
  const want = canonical(expected);
  if (observed !== want) bad.push(`${id}: bytes differ from the derived acknowledgement`);
  let parsed: unknown;
  try { parsed = JSON.parse(observed); } catch { return [...bad, `${id}: not JSON`]; }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return [...bad, `${id}: not an object`];
  for (const f of LEDGER_FIELDS) if (f in parsed) bad.push(`${id}: discloses the ledger's ${f}`);
  const extra = Object.keys(parsed).filter((k) => !['token', 'generation', 'answer', 'batches'].includes(k));
  if (extra.length) bad.push(`${id}: extra fields ${extra.join(',')}`);
  return bad;
}

/** One request's answers as observed: its first answer, every resend's and a status question's
 * `answered`, each the exact bytes sent; and for a session, the commit its anchor was durable at
 * and the commit after which the first answer was sent. */
export interface Answers {
  readonly first: string; readonly resends: readonly string[]; readonly status: readonly string[];
  readonly anchor?: { readonly durableAt: number; readonly answeredAfter: number };
  /** Everyone the acknowledgement's bytes reached, as authenticated; and the request's sender. */
  readonly reached?: readonly string[]; readonly sender?: string;
  /** The bytes answered after a restore whose copy holds the receipt, if one was observed. */
  readonly afterRestore?: readonly string[];
}

export function auditAnswers(id: string, observed: Answers, expected: Acknowledgement, isSession = false): string[] {
  const bad = auditBytes(`${id} first answer`, observed.first, expected);
  observed.resends.forEach((b, i) => { if (b !== observed.first) bad.push(`${id}: resend ${i + 1} differs from the first answer`); });
  observed.status.forEach((b, i) => { if (b !== observed.first) bad.push(`${id}: status answer ${i + 1} differs from the first answer`); });
  if (observed.resends.length === 0) bad.push(`${id}: no resend observed`);
  if (observed.status.length === 0) bad.push(`${id}: no status question observed`);
  (observed.afterRestore ?? []).forEach((b, i) => { if (b !== observed.first) bad.push(`${id}: answer ${i + 1} after the restore differs from the first answer`); });
  if (observed.reached !== undefined && observed.reached.some((r) => r !== observed.sender)) bad.push(`${id}: acknowledgement reached another party`);
  if (isSession && (!observed.anchor || observed.anchor.answeredAfter < observed.anchor.durableAt)) bad.push(`${id}: session acknowledged before its anchor was durable`);
  return bad;
}

// Section 6: the device. M1.AMWoa: display evidence is bound to the applicable stream
// and the device's current read generation, not the acknowledgement's admission generation.
// A trace describes committed events/pages at the device boundary, not transport authentication.
export type DisplayStream = 'book' | 'asides' | 'steward';
type DisplayEvidence = { readonly stream?: DisplayStream; readonly generation?: number };
export type DeviceStep =
  | ({ readonly kind: 'event'; readonly batch: number } & DisplayEvidence)
  | ({ readonly kind: 'page'; readonly catchUp: number; readonly watermark: number; readonly last: boolean } & DisplayEvidence)
  | { readonly kind: 'lost'; readonly catchUp: number }
  | { readonly kind: 'killed' }
  /** A still-kept item: holds means the restored store holds its request's admission and
   * receipt. The previous projection is discarded either way (Part 8 section 10).
   * An omitted generation denotes the next one; explicit numbers may skip reservations. */
  | { readonly kind: 'restore'; readonly holds: boolean; readonly generation?: number };

export type Shown = 'pending' | 'cleared' | 'returned';

export interface DeviceTrace {
  readonly kept: Acknowledgement;
  readonly steps: readonly DeviceStep[];
  readonly shown: readonly Shown[];
  readonly initially: 'pending' | 'cleared';
  /** For legacy single-stream traces, absent fields denote the applicable stream
   * (book by default) and the current read generation at each step. A trace begun after
   * restore may start with a readGeneration other than the immutable admission generation. */
  readonly stream?: DisplayStream;
  readonly readGeneration?: number;
}

/** Independently derive what the device must show (Part 8 sections 6 and 10, ruling #86). */
export function expectedDisplay(trace: Pick<DeviceTrace, 'kept' | 'steps' | 'stream' | 'readGeneration'>): { initially: 'pending' | 'cleared'; shown: Shown[] } {
  const applicable = trace.stream ?? 'book';
  let generation = trace.readGeneration ?? trace.kept.generation;
  let remaining = new Set(trace.kept.batches);
  const initially = remaining.size === 0 ? 'cleared' : 'pending';
  const shown: Shown[] = [];
  // A trace's catch-up number identifies one authenticated sequence, never a reused cursor.
  // Other streams can be active independently. The first page fixes the entire sequence's
  // stream, generation and watermark (Part 8 section 10, Cursors and pages).
  const active = new Map<number, { stream: DisplayStream; generation: number; watermark: number }>();
  const dead = new Set<number>();
  const abandon = (id: number): void => { active.delete(id); dead.add(id); };
  const abandonAll = () => { for (const id of active.keys()) abandon(id); };
  let returned = false;
  for (const s of trace.steps) {
    if (returned) { shown.push('returned'); continue; }
    if (s.kind === 'restore') {
      abandonAll();
      if (!s.holds) { returned = true; shown.push('returned'); continue; }
      generation = s.generation ?? generation + 1;
      // The device discards its old projection, even if the restored store owns the
      // acknowledgement's request. Old release records may or may not be in the copy.
      remaining = new Set(trace.kept.batches);
    } else if (s.kind === 'killed') {
      abandonAll(); // committed evidence in this generation survives an ordinary kill.
    } else if (s.kind === 'lost') {
      abandon(s.catchUp);
    } else if (s.kind === 'event') {
      if ((s.stream ?? applicable) === applicable && (s.generation ?? generation) === generation) remaining.delete(s.batch);
    } else if (!dead.has(s.catchUp)) {
      const stream = s.stream ?? applicable;
      const pageGeneration = s.generation ?? generation;
      const first = active.get(s.catchUp);
      if (pageGeneration !== generation || (first !== undefined &&
          (first.stream !== stream || first.generation !== pageGeneration || first.watermark !== s.watermark))) {
        abandon(s.catchUp);
      } else {
        if (first === undefined) {
          // A new catch-up on the same stream abandons the preceding one.
          for (const [id, earlier] of active) if (earlier.stream === stream) abandon(id);
          active.set(s.catchUp, { stream, generation: pageGeneration, watermark: s.watermark });
        }
        if (s.last) {
          if (stream === applicable) for (const batch of remaining) if (batch <= s.watermark) remaining.delete(batch);
          abandon(s.catchUp);
        }
      }
    }
    shown.push(remaining.size === 0 ? 'cleared' : 'pending');
  }
  return { initially, shown };
}

export function auditDisplay(id: string, trace: DeviceTrace): string[] {
  const want = expectedDisplay(trace);
  const bad: string[] = [];
  if (trace.initially !== want.initially) bad.push(`${id}: shown ${trace.initially} on acknowledgement, owed ${want.initially}`);
  if (trace.shown.length !== trace.steps.length) return [...bad, `${id}: missing observations`];
  trace.shown.forEach((s, i) => { if (s !== want.shown[i]) bad.push(`${id}: after step ${i + 1} (${trace.steps[i]!.kind}) shown ${s}, owed ${want.shown[i]}`); });
  return bad;
}
