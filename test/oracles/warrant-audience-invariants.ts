// Independent M1 P7-I3 and P7-I8 checks. Part 1 §§4, 6, 7, 9, 10,
// Part 7 §7, Part 8 §§10, 15. No engine validation or projection helper.
import type { StoredCommit } from '../../src/core/ports/store.ts';
import { InvariantFailure } from './book-invariants.ts';

type Fields = Readonly<Record<string, unknown>>;
type Path = readonly (string | number)[];
type Id = 'P7-I3' | 'P7-I8';
function requireThat(condition: unknown, id: Id, why: string): asserts condition {
  if (!condition) throw new InvariantFailure(id, why);
}
function fields(value: unknown, id: Id, why: string): Fields {
  requireThat(value !== null && typeof value === 'object' && !Array.isArray(value), id, why);
  return value as Fields;
}
function at(value: unknown, path: Path): unknown {
  for (const key of path) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string | number, unknown>)[key];
  }
  return value;
}
function index(commits: readonly StoredCommit[], id: Id): Map<number, Fields> {
  const entries = new Map<number, Fields>();
  for (const commit of commits) for (const stored of commit.entries) {
    let parsed: unknown;
    try { parsed = JSON.parse(stored.text); } catch { throw new InvariantFailure(id, 'unreadable entry'); }
    const entry = fields(parsed, id, 'unreadable envelope');
    requireThat(entry.seq === stored.seq && stored.seq === entries.size + 1, id, 'nonconsecutive or mismatched entry');
    entries.set(stored.seq, entry);
  }
  return entries;
}
function earlier(entries: ReadonlyMap<number, Fields>, seq: unknown, before: number, id: Id): Fields {
  requireThat(typeof seq === 'number' && Number.isSafeInteger(seq) && entries.has(seq), id, 'missing citation ' + String(seq));
  requireThat(seq < before, id, 'citation ' + seq + ' is not earlier than ' + before);
  return entries.get(seq)!;
}
function references(value: unknown, id: Id, why: string): readonly number[] {
  requireThat(Array.isArray(value) && value.every(n => Number.isSafeInteger(n) && n > 0), id, why);
  return value as number[];
}
function signature(e: Fields): string {
  const p = fields(e.payload, 'P7-I3', 'missing payload');
  return e.kind === 'return' ? 'return:' + p.verb + ':' + p.part
    : e.kind === 'world' || e.kind === 'prepared' ? String(e.kind) + ':' + p.what
    : e.kind === 'correction' ? 'correction:' + p.does
    : e.kind === 'call' ? 'call:' + p.verb
    : String(e.kind);
}

/** Script-derived typed actor locator, not an actor copied from the tested output.
 * A referenced actor (e.g. a dated entry) is resolved through the actual stored
 * reference; the expected referenced kind and actor field come from its contract.
 */
export type ActorLocator = { readonly path: Path } | {
  readonly ref: Path; readonly signature: string; readonly path: Path;
};
export interface CausingSource {
  /** Exact return verb/part or world kind that makes this particular act. */
  readonly signature: `return:${string}:${string}` | `world:${string}`;
  readonly actor: ActorLocator;
}
export interface ActWarrant {
  readonly actor: string;
  readonly actorAt: Path;
  readonly citesAt: Path;
  /** 'declared' for a PC's own act; 'npc' for an NPC's; 'caused' for an engine-made act. */
  readonly mode: 'declared' | 'npc' | 'caused';
  /** Independent exact due/engine-making shapes for this act; choices are fixed below. */
  readonly causes?: readonly CausingSource[];
}
export interface WarrantEntry {
  readonly seq: number;
  readonly signature: string;
  /** Explicit empty array for a non-act entry, never an implicit skip. */
  readonly acts: readonly ActWarrant[];
}
export interface WarrantObligations {
  /** Player -> character at this scenario's fixed M1 roster. */
  readonly players: Readonly<Record<string, string>>;
  readonly entries: readonly WarrantEntry[];
}

function sourceActor(source: Fields, locator: ActorLocator, entries: ReadonlyMap<number, Fields>): unknown {
  if (!('ref' in locator)) return at(source, locator.path);
  const ref = earlier(entries, at(source, locator.ref), source.seq as number, 'P7-I3');
  return signature(ref) === locator.signature ? at(ref, locator.path) : undefined;
}

/** Check actual citations and actual typed actor fields against independent act
 * obligations. The script identifies which acts need warrants; prose meaning is
 * not adjudicated. Full case coverage is the integration slice's responsibility.
 */
/** The raw warrant-citation part available without an independent actor contract. */
export function checkWarrantCitations(commits: readonly StoredCommit[]): void {
  const id = 'P7-I3';
  const entries = index(commits, id);
  for (const [seq, e] of entries) {
    for (const n of references(e.cites ?? [], id, 'invalid citations at ' + seq)) earlier(entries, n, seq, id);
  }
}

export function checkWarrants(commits: readonly StoredCommit[], expected: WarrantObligations): void {
  const id = 'P7-I3';
  const entries = index(commits, id);
  const pcs = new Set(Object.values(expected.players));
  const seen = new Set<number>();
  for (const contract of expected.entries) {
    const entry = entries.get(contract.seq);
    requireThat(entry !== undefined && !seen.has(contract.seq), id, 'missing or duplicate act contract ' + contract.seq);
    seen.add(contract.seq);
    requireThat(signature(entry) === contract.signature, id, 'wrong entry shape at ' + contract.seq);
    for (const act of contract.acts) {
      requireThat(at(entry, act.actorAt) === act.actor, id, 'act actor differs at ' + contract.seq);
      requireThat(act.mode === 'caused' || pcs.has(act.actor) === (act.mode === 'declared'), id, 'wrong warrant route for ' + act.actor);
      const cites = references(at(entry, act.citesAt), id, 'missing warrant at ' + contract.seq);
      const sources = cites.map(n => earlier(entries, n, contract.seq, id));
      let warranted = false;
      for (const source of sources) {
        if (act.mode === 'declared') {
          const player = at(source, ['payload', 'player']);
          if (source.kind === 'said' && source.writer === 'relay' && typeof player === 'string'
            && Object.hasOwn(expected.players, player) && expected.players[player] === act.actor
            && at(source, ['payload', 'character']) === act.actor) warranted = true;
        } else {
          if (act.mode === 'npc' && source.writer === 'engine' && signature(source) === 'return:choose:drawn'
            && at(source, ['payload', 'fields', 'person']) === act.actor) warranted = true;
          if (source.writer === 'engine' && (source.kind === 'return' || source.kind === 'world')
            && (act.causes ?? []).some(cause => signature(source) === cause.signature
              && sourceActor(source, cause.actor, entries) === act.actor)) warranted = true;
        }
      }
      requireThat(warranted, id, 'no earlier right-kind warrant by or for ' + act.actor + ' at ' + contract.seq);
    }
  }
  requireThat(seen.size === entries.size, id, 'unclassified entry in warrant obligations');
}

type Party = { readonly who: string; readonly marks?: readonly string[] } | { readonly crowd: string };
export type Audience = { readonly present: readonly Party[] } | { readonly landing: { readonly to: string } } | { readonly none: true };
export interface WrittenAudience {
  readonly seq: number;
  readonly audience: Audience;
}
export interface AudienceObligations {
  readonly players: Readonly<Record<string, string>>;
  /** Independent write-time company/placement for every entry. */
  readonly written: readonly WrittenAudience[];
}
/** M1 direct-entry read observations. The adapter must take reader from the
 * authenticated shim recipient, cut from the observed durable book at release,
 * and projection from the actual send, including lost sends. Never derive
 * these observations from the engine's eligibility decision.
 * M1 has one direct candidate per reader/entry; actual M2 event/stream identities,
 * openings and carriers need their own adapter, not a bypass here.
 */
export type AudienceObservation = {
  readonly kind: 'release'; readonly reader: string; readonly entry: number;
  readonly asOf: number; readonly decision: 'released' | 'withheld';
} | {
  readonly kind: 'delivery'; readonly reader: string; readonly entry: number;
  readonly asOf: number; readonly audience: Audience;
} | {
  // Synthetic M1 direct book event, trigger names the narrowing entry. Full
  // stream/generation/trigger-place identity and interval completeness: M1.ACNo.
  readonly kind: 'erratum-release'; readonly reader: string; readonly entry: number;
  readonly asOf: number; readonly trigger: number; readonly decision: 'released' | 'withheld';
} | {
  readonly kind: 'erratum-delivery'; readonly reader: string; readonly entry: number;
  readonly asOf: number; readonly trigger: number; readonly payload: unknown;
};

const I8 = 'P7-I8';
function audience(value: unknown): Audience {
  const v = fields(value, I8, 'missing audience');
  if (v.none === true) return { none: true };
  if ('landing' in v) {
    const l = fields(v.landing, I8, 'invalid landing');
    requireThat(typeof l.to === 'string', I8, 'invalid landing destination');
    return { landing: { to: l.to } };
  }
  requireThat(Array.isArray(v.present), I8, 'invalid present audience');
  const parties: Party[] = [];
  for (const item of v.present) {
    const p = fields(item, I8, 'invalid party');
    if (typeof p.who === 'string') {
      const marks = p.marks ?? [];
      requireThat(Array.isArray(marks) && marks.every(m => m === 'drunk' || m === 'within-call'), I8, 'invalid audience marks');
      parties.push({ who: p.who, marks: marks as string[] });
    } else {
      requireThat(typeof p.crowd === 'string', I8, 'invalid crowd');
      parties.push({ crowd: p.crowd });
    }
  }
  return { present: parties };
}
function partyKey(p: Party): string { return 'who' in p ? 'person:' + p.who : 'crowd:' + p.crowd; }
function handle(p: Party): string { return 'who' in p ? p.who : p.crowd; }
function encoded(a: Audience): string {
  if ('none' in a || ('present' in a && a.present.length === 0)) return 'empty';
  if ('landing' in a) return 'landing:' + a.landing.to;
  return JSON.stringify(a.present.map(p => [partyKey(p), 'who' in p ? [...new Set(p.marks ?? [])].sort() : []])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
}
function equalAudience(a: Audience, b: Audience): boolean { return encoded(a) === encoded(b); }
function contains(a: Audience, person: string): boolean {
  return 'present' in a ? a.present.some(p => 'who' in p && p.who === person)
    : 'landing' in a && a.landing.to === person;
}
function retain(a: Audience, keep: ReadonlySet<string>): Audience {
  if ('present' in a) return { present: a.present.filter(p => keep.has(handle(p))) };
  return 'landing' in a && !keep.has(a.landing.to) ? { none: true } : a;
}
function handles(a: Audience): readonly string[] {
  return 'present' in a ? a.present.map(handle) : 'landing' in a ? [a.landing.to] : [];
}
function unmarked(a: Audience): Audience {
  return 'present' in a ? { present: a.present.map(p => 'who' in p ? { who: p.who } : p) } : a;
}
function common(a: Audience, b: Audience): Audience {
  if ('none' in a || 'none' in b) return { none: true };
  if ('landing' in a && 'landing' in b) return a.landing.to === b.landing.to ? a : { none: true };
  if ('landing' in a) return common(b, a);
  if ('landing' in b) return unmarked({ present: a.present.filter(p => handle(p) === b.landing.to) });
  const right = new Set(b.present.map(partyKey));
  return unmarked({ present: a.present.filter(p => right.has(partyKey(p))) });
}
interface Narrowing { readonly seq: number; readonly entry: number; readonly keep: ReadonlySet<string> }

/** Fold only actual, earlier narrowing corrections. Check immutable written
 * audiences, the unmarked common audience of cited passages, and first-release
 * versus replay decisions. Opening entitlement and lawful new carriers are
 * distinct routes; this checks direct M1 reads, not their M2 implementation.
 */
export function checkAudiences(commits: readonly StoredCommit[], expected: AudienceObligations,
  observations: readonly AudienceObservation[]): void {
  checkAudienceHistory(commits, expected, observations);
}

/** Intrinsic narrowing and correction relations of a real written book.
 * Does not invent a reader roster or a delivery history. */
export function checkWrittenAudiences(commits: readonly StoredCommit[]): void {
  checkAudienceHistory(commits);
}

function checkAudienceHistory(commits: readonly StoredCommit[], expected?: AudienceObligations,
  observations: readonly AudienceObservation[] = []): void {
  const entries = index(commits, I8);
  const written = new Map<number, Audience>();
  const narrowings: Narrowing[] = [];
  const citations = new Map<number, readonly number[]>();
  const contract = expected === undefined ? undefined : new Map(expected.written.map(e => [e.seq, e.audience]));
  if (expected !== undefined && contract !== undefined)
    requireThat(contract.size === expected.written.length && contract.size === entries.size, I8, 'missing or duplicate written audience obligation');
  function effective(seq: number, cut: number): Audience {
    const original = written.get(seq);
    requireThat(original !== undefined && seq <= cut, I8, 'entry not written at reading position ' + seq);
    let result = original;
    for (const n of narrowings) if (n.entry === seq && n.seq <= cut) result = retain(result, n.keep);
    return result;
  }
  for (const [seq, e] of entries) {
    const a = audience(e.audience);
    if (contract !== undefined) {
      const scripted = contract.get(seq);
      requireThat(scripted !== undefined && equalAudience(a, scripted), I8, 'written audience differs at ' + seq);
    }
    const p = fields(e.payload, I8, 'missing payload');
    if (e.kind === 'correction') {
      const concerns = references(p.concerns, I8, 'missing correction concerns');
      // Part 1 §10 and Part 8 §37: all three payload routes are citations,
      // even if the stored concerns list has wrongly omitted one of them.
      const nested: number[] = [];
      if (p.narrows !== undefined) {
        const narrowing = fields(p.narrows, I8, 'invalid narrowing citation');
        nested.push(...references([narrowing.entry], I8, 'invalid narrowing citation'));
      }
      if (p.writes !== undefined) {
        requireThat(Array.isArray(p.writes), I8, 'invalid correction writes');
        for (const write of p.writes) {
          const fact = fields(write, I8, 'invalid correction write');
          nested.push(...references(fact.cites ?? [], I8, 'invalid fact citations'));
        }
      }
      const cited = [...new Set([...concerns, ...nested, ...references(e.cites ?? [], I8, 'invalid correction citations')])];
      for (const n of cited) earlier(entries, n, seq, I8);
      citations.set(seq, cited);
      requireThat(equalAudience(a, unmarked(a)), I8, 'correction carries perception marks at ' + seq);
      if (cited.length > 0) {
        const intersection = cited.map(n => unmarked(effective(n, seq - 1))).reduce(common);
        requireThat(equalAudience(a, intersection), I8, 'correction audience differs from cited intersection at ' + seq);
      }
      if (p.does === 'narrow') {
        requireThat(e.writer === 'steward', I8, 'narrowing not written by steward');
        const n = fields(p.narrows, I8, 'missing narrowing');
        earlier(entries, n.entry, seq, I8);
        const target = n.entry as number;
        const original = written.get(target)!;
        requireThat(Array.isArray(n.to) && n.to.every(h => typeof h === 'string' && handles(original).includes(h)), I8, 'narrowing names a new audience member at ' + seq);
        narrowings.push({ seq, entry: target, keep: new Set(n.to as string[]) });
      } else {
        requireThat(p.narrows === undefined, I8, 'narrowing on non-narrowing correction');
      }
    } else {
      requireThat(p.narrows === undefined, I8, 'narrowing not by correction');
    }
    written.set(seq, a);
  }
  if (expected === undefined) return;
  // Class decides who may receive ordinary entries; audience and narrowings
  // further constrain their direct reads. Close asides have no fiction audience.
  function directEligible(seq: number, reader: string, character: string, cut: number): boolean {
    const e = entries.get(seq)!;
    const a = effective(seq, cut);
    const original = written.get(seq)!;
    const cls = e.class;
    return cls === 'patent' ? contains(a, character)
      : cls !== null && typeof cls === 'object' && at(cls, ['close']) === reader
        && (handles(original).length === 0 || contains(a, character));
  }
  // Adopted 5 December 2026 (b52209c): current readability of every cited
  // source is required for a correction's FIRST release, recursively, even
  // when that source was already released. The written audience is unchanged.
  function eligible(seq: number, reader: string, character: string, cut: number): boolean {
    return directEligible(seq, reader, character, cut) &&
      (citations.get(seq) ?? []).every(n => eligible(n, reader, character, cut));
  }
  const released = new Map<string, { readonly decision: 'released' | 'withheld'; readonly audience: Audience; readonly asOf: number }>();
  const errata = new Map<string, 'released' | 'withheld'>();
  let cut = 0;
  for (const o of observations) {
    requireThat(Number.isSafeInteger(o.asOf) && o.asOf >= cut && o.asOf <= entries.size, I8, 'invalid reading position');
    cut = o.asOf;
    requireThat(Object.hasOwn(expected.players, o.reader) && entries.has(o.entry) && o.entry <= cut, I8, 'unknown reader or future entry');
    const character = expected.players[o.reader]!;
    const key = JSON.stringify([o.reader, o.entry]);
    const previous = released.get(key);
    if (o.kind === 'erratum-release' || o.kind === 'erratum-delivery') {
      // Errata identify an already disclosed passage directly excluded by
      // this narrowing. A change in a citation's readability is not itself
      // a narrowing of the dependent correction. No fictional content.
      requireThat(entries.get(o.entry)?.kind !== 'aside' &&
        narrowings.some(n => n.seq === o.trigger && n.entry === o.entry) &&
        o.trigger <= cut && directEligible(o.entry, o.reader, character, o.trigger - 1) &&
        !directEligible(o.entry, o.reader, character, o.trigger),
        I8, 'not a direct book erratum candidate');
      const erratumKey = JSON.stringify([o.reader, o.trigger, o.entry]);
      if (o.kind === 'erratum-release') {
        requireThat(!errata.has(erratumKey), I8, 'second first erratum release decision');
        const allowed = previous?.decision === 'released' && previous.asOf < o.trigger;
        requireThat((o.decision === 'released') === allowed, I8, 'unlawful erratum release decision');
        errata.set(erratumKey, o.decision);
      } else {
        requireThat(errata.get(erratumKey) === 'released', I8, 'erratum delivery without lawful first release');
        const payload = fields(o.payload, I8, 'missing erratum payload');
        requireThat(Object.keys(payload).length === 1 && payload.entry === o.entry,
          I8, 'erratum reveals more than the previously released entry');
      }
      continue;
    }
    if (o.kind === 'release') {
      requireThat(previous === undefined, I8, 'second first-release decision for ' + key);
      const allowed = eligible(o.entry, o.reader, character, cut);
      requireThat((o.decision === 'released') === allowed, I8, 'unlawful first-release decision for ' + key);
      released.set(key, { decision: o.decision, audience: effective(o.entry, cut), asOf: cut });
    } else {
      requireThat(previous?.decision === 'released', I8, 'delivery without lawful first release for ' + key);
      requireThat(equalAudience(audience(o.audience), previous.audience), I8, 'released audience changed on delivery for ' + key);
    }
  }
}
