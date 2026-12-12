// Classes, audiences, per-field visibility (`x-class`, `x-held`) and narrowing by
// correction: Part 1, sections 4, 5, 6, 7 and 10; Part 5 (Ruling #31); Part 6, sections 2–4.
//
// Audiences are fixed when written, with marks as a set and crowds frozen as their
// community handle (never expanded into members). Narrowing happens only by a
// correction, going forward. A correction's audience carries no marks (Ruling #31).
// Drink's effect on marks waits for the drink record.
import type { EntryClass, EntryKind, Writer } from './book.ts';
import type { Json } from './canonical.ts';
import type { SchemaSet } from './schema.ts';

export type AudienceMark = 'within-call' | 'drunk';

export type PresentPerson = {
  readonly who: string;
  readonly marks?: readonly AudienceMark[];
};

export type PresentCrowd = {
  readonly crowd: string;
};

export type PresentParty = PresentPerson | PresentCrowd;

export type Audience =
  | { readonly present: readonly PresentParty[] }
  | { readonly landing: { readonly to: string } }
  | { readonly none: true };

export type Reader =
  | { readonly role: 'engine' }
  | { readonly role: 'narrator' }
  | { readonly role: 'preparer' }
  | { readonly role: 'player'; readonly player: string; readonly character: string }
  | { readonly role: 'steward'; readonly player?: string; readonly character?: string };

/**
 * Positive reading surface for the preparer on `return`, `world` and empty-citation
 * `correction` entries, where entry kind alone cannot distinguish permitted surfaces
 * (the reckoning, human-layer draws) from operational returns (Part 1, section 6;
 * Part 6, sections 2 and 3).
 */
export type PreparerSurface = 'reckoning' | 'human-layer-draw' | 'operational';

/** A decoded book entry matching `urn:atra:zero:book:entry`. */
export interface BookEntry {
  readonly seq: number;
  readonly prev: string;
  readonly batch: number;
  readonly kind: EntryKind;
  readonly writer: Writer;
  readonly class: EntryClass;
  readonly audience: Audience;
  readonly fiction: Json;
  readonly written: string;
  readonly payload: { readonly [field: string]: Json };
  readonly scene?: number | null;
  readonly key?: string;
  readonly cites?: readonly number[];
  readonly answers?: number;
  readonly request?: string;
}

/** An entry projected for a non-engine reader: engine-only envelope fields removed. */
export interface DeliveredEntry {
  readonly seq: number;
  readonly batch: number;
  readonly kind: EntryKind;
  readonly writer: Writer;
  readonly class: EntryClass;
  readonly audience: Audience;
  readonly fiction: Json;
  readonly payload: { readonly [field: string]: Json };
  readonly scene?: number | null;
  readonly cites?: readonly number[];
  readonly answers?: number;
}

/** A narrowing correction recorded in the book (Part 1, section 10). */
export interface Narrowing {
  /** Sequence number of the correction entry itself. */
  readonly seq: number;
  /** Sequence number of the entry whose audience it narrows. */
  readonly entry: number;
  /** Handles kept in the audience; never widens. */
  readonly to: readonly string[];
}

export type OpenCheck = boolean | ((path: string, fieldClass: EntryClass, held: boolean) => boolean);
export type HeldDeliveryCheck = boolean | ((path: string) => boolean);

export interface FilterOptions {
  /** Enclosing class of the value being filtered (e.g. a record's or entry's class). */
  readonly baseClass: EntryClass;
  /** Player handle that owns `x-class: "close"` fields on this value, if any. */
  readonly closeOwner?: string;
  /** Whether sealed or blind fields have opened to a player or steward. Defaults to false. */
  readonly opened?: OpenCheck;
  /** Whether `x-held` fields are delivered to the narrator by a delivery rule. Defaults to false. */
  readonly deliverHeldToNarrator?: HeldDeliveryCheck;
}

export type EntryReadInput = Pick<BookEntry, 'seq' | 'kind' | 'class' | 'audience' | 'payload' | 'cites'>;

export type CitedEntryContext = Omit<
  ReadOptions,
  'narrowings' | 'asOf' | 'schemas' | 'contentSchema' | 'lookupEntry' | 'entryOpened'
>;

export type CitedEntryRecord =
  | EntryReadInput
  | {
      readonly entry: EntryReadInput;
      readonly options?: CitedEntryContext;
    };

export type EntryLookup =
  | ReadonlyMap<number, CitedEntryRecord>
  | ((seq: number) => CitedEntryRecord | undefined);

export interface ReadOptions {
  /** Narrowing corrections from the book. Only those with `entry.seq < n.seq <= asOf` apply. */
  readonly narrowings?: Iterable<Narrowing>;
  /** Reading position in the book. Defaults to `Infinity` (all provided narrowings after `entry.seq`). */
  readonly asOf?: number;
  /** True when the entry falls inside a confession's span (Part 5, section 10; A28). */
  readonly underConfessionalSeal?: boolean;
  /** Whether a sealed or blind entry (or field) has opened to this player or steward. */
  readonly opened?: OpenCheck;
  /** Optional per-entry opening predicate for entries cited by a correction (Part 1, section 10). */
  readonly entryOpened?: (entrySeq: number, path: string, fieldClass: EntryClass, held: boolean) => boolean;
  /** Whether `x-held` fields are delivered to the narrator by a delivery rule. */
  readonly deliverHeldToNarrator?: HeldDeliveryCheck;
  /**
   * Typed projection context for the preparer on `return`, `world` and zero-citation
   * `correction` entries (Part 1, section 6; Part 6, sections 2–3).
   */
  readonly preparerSurface?: PreparerSurface;
  /**
   * Resolver for entries cited by a correction (Part 1, sections 4 and 10).
   * Required whenever a non-engine reader evaluates a correction that cites entries;
   * missing or unresolved citations fail closed.
   */
  readonly lookupEntry?: EntryLookup;
  /**
   * Governing specification schemas for `x-class` and `x-held` payload filtering.
   * Required for non-engine `deliverEntry`; missing or unresolved schemas fail closed.
   */
  readonly schemas?: SchemaSet;
  /** Optional nested schema override inside `payload`. */
  readonly contentSchema?: {
    readonly property: string;
    readonly schemaId: string;
    readonly baseClass?: EntryClass;
    readonly closeOwner?: string;
  };
}

export interface CorrectionVisibilityOptions {
  /** Narrowing corrections applied to cited entries that carry `seq` (Part 1, section 10). */
  readonly narrowings?: Iterable<Narrowing>;
  /** Reading position in the book. Defaults to `Infinity`. */
  readonly asOf?: number;
}

const MARK_ORDER: readonly AudienceMark[] = ['within-call', 'drunk'];
const OMIT = Symbol('omit');
const UNRESOLVED = Symbol('unresolved');

/** Adopted `prepared` record dispatch from Part 6, `urn:atra:zero:preparer:item`. */
const PREPARED_RECORD_SCHEMAS: Readonly<Record<string, string>> = Object.freeze({
  person: 'urn:atra:zero:record:person',
  household: 'urn:atra:zero:record:household',
  place: 'urn:atra:zero:record:place',
  community: 'urn:atra:zero:record:community',
  thing: 'urn:atra:zero:record:thing',
  bond: 'urn:atra:zero:record:bond',
  affair: 'urn:atra:zero:record:affair',
  death: 'urn:atra:zero:record:death',
  'dated-entry': 'urn:atra:zero:record:dated-entry',
  unknown: 'urn:atra:zero:record:unknown',
  'strange-matter': 'urn:atra:zero:record:strange-matter',
  presence: 'urn:atra:zero:preparer:unseen-side',
  encounter: 'urn:atra:zero:preparer:encounter',
  'kit-row': 'urn:atra:zero:preparer:kit-row',
  finding: 'urn:atra:zero:preparer:finding',
  candidates: 'urn:atra:zero:preparer:candidates',
  ruling: 'urn:atra:zero:preparer:ruling',
  revision: 'urn:atra:zero:preparer:revision',
});

/** Adopted `world` fields dispatch from Part 4 §11, Part 3 §9, Part 5 and Part 6 §12. */
const WORLD_FIELDS_SCHEMAS: Readonly<Record<string, string>> = Object.freeze({
  // Part 4 §11 (scheduler)
  span: 'urn:atra:zero:scheduler:span',
  due: 'urn:atra:zero:scheduler:due',
  prevented: 'urn:atra:zero:scheduler:prevented',
  lapsed: 'urn:atra:zero:scheduler:lapsed',
  unknown: 'urn:atra:zero:scheduler:unknown',
  landing: 'urn:atra:zero:scheduler:landing',
  night: 'urn:atra:zero:scheduler:night',
  envelope: 'urn:atra:zero:scheduler:envelope',
  weather: 'urn:atra:zero:record:weather',
  turn: 'urn:atra:zero:scheduler:turn',
  row: 'urn:atra:zero:scheduler:row',
  roll: 'urn:atra:zero:scheduler:roll',
  body: 'urn:atra:zero:scheduler:body',
  stroke: 'urn:atra:zero:scheduler:stroke',
  trial: 'urn:atra:zero:scheduler:trial',
  pass: 'urn:atra:zero:scheduler:pass',
  account: 'urn:atra:zero:record:account',
  // Part 6 §12 (preparer)
  set: 'urn:atra:zero:preparer:set',
  answered: 'urn:atra:zero:preparer:answered',
  divergence: 'urn:atra:zero:preparer:divergence',
  // Part 5 (knowledge)
  session: 'urn:atra:zero:knowledge:session',
  memory: 'urn:atra:zero:knowledge:memory',
  // Part 3 §9 (episode)
  'fight-step': 'urn:atra:zero:episode:fight:step',
  'fight-joined': 'urn:atra:zero:episode:fight:joined',
  'fight-seal': 'urn:atra:zero:episode:fight:seal',
  'fight-exchange': 'urn:atra:zero:episode:fight:exchange',
  'fight-act': 'urn:atra:zero:episode:fight:act',
  'fight-nerve': 'urn:atra:zero:episode:fight:nerve',
  'fight-bid': 'urn:atra:zero:episode:fight:bid',
  'peace-cried': 'urn:atra:zero:episode:fight:peace-cried',
  'fight-raised': 'urn:atra:zero:episode:fight:raised',
  'fight-stop': 'urn:atra:zero:episode:fight:stop',
  'fight-to-heart': 'urn:atra:zero:episode:fight:to-heart',
  'fight-ended': 'urn:atra:zero:episode:fight:ended',
  wound: 'urn:atra:zero:episode:wound',
  'wound-course': 'urn:atra:zero:episode:wound-course',
  death: 'urn:atra:zero:record:death',
  written: 'urn:atra:zero:episode:written',
  cue: 'urn:atra:zero:interface:cue',
  'care-plan': 'urn:atra:zero:episode:care-plan',
  'care-done': 'urn:atra:zero:episode:care-done',
  'question-session': 'urn:atra:zero:episode:question-session',
  ratification: 'urn:atra:zero:episode:ratification',
  reservation: 'urn:atra:zero:record:reservation',
  'carried-move': 'urn:atra:zero:episode:carried-move',
  'carried-left': 'urn:atra:zero:episode:carried-left',
  'carried-arrived': 'urn:atra:zero:episode:carried-arrived',
});

/** Adopted `call` verbs from Part 1 §5 and Part 2. */
const CALL_VERBS = new Set<string>(['heart', 'ask', 'choose', 'roll', 'enter', 'next', 'speech', 'post']);

/** Shared return parts across verbs from Part 2 §3. */
const SHARED_RETURN_PART_SCHEMAS: Readonly<Record<string, string>> = Object.freeze({
  need: 'urn:atra:zero:interface:need',
  cue: 'urn:atra:zero:interface:cue',
  'chosen-ladder': 'urn:atra:zero:episode:chosen-ladder',
});

/** Adopted per-verb return parts from Part 2 §3 and Part 3 §9. */
const VERB_RETURN_PART_SCHEMAS: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  heart: Object.freeze({
    result: 'urn:atra:zero:interface:heart:result',
    seen: 'urn:atra:zero:interface:heart:seen',
    // Part 2 §3 (A60): carried in or into a fight may carry Part 3 episode parts
    opened: 'urn:atra:zero:episode:fight:opened',
    'stop-need': 'urn:atra:zero:interface:stop-need',
    joined: 'urn:atra:zero:episode:fight:joined',
    'care-plan': 'urn:atra:zero:episode:care-plan',
    line: 'urn:atra:zero:interface:roll:line',
    'fight closed': 'urn:atra:zero:episode:fight:closed',
    written: 'urn:atra:zero:episode:written',
    picks: 'urn:atra:zero:episode:fight:picks',
  }),
  ask: Object.freeze({
    price: 'urn:atra:zero:interface:ask:price',
    begun: 'urn:atra:zero:interface:ask:begun',
    finding: 'urn:atra:zero:interface:ask:finding',
    court: 'urn:atra:zero:interface:ask:court',
    response: 'urn:atra:zero:interface:ask:response',
    reply: 'urn:atra:zero:interface:ask:reply',
    reach: 'urn:atra:zero:interface:ask:reach',
    weather: 'urn:atra:zero:interface:ask:weather',
    ruling: 'urn:atra:zero:record:ruling',
    devotion: 'urn:atra:zero:interface:ask:devotion',
    confession: 'urn:atra:zero:interface:ask:confession',
    soul: 'urn:atra:zero:episode:confession-soul',
    written: 'urn:atra:zero:episode:written',
    propositions: 'urn:atra:zero:episode:proposition',
    'case-draw': 'urn:atra:zero:episode:case-draw',
    release: 'urn:atra:zero:episode:release',
  }),
  choose: Object.freeze({
    drawn: 'urn:atra:zero:interface:choose:drawn',
    options: 'urn:atra:zero:interface:choose:options',
    prevented: 'urn:atra:zero:interface:choose:prevented',
  }),
  roll: Object.freeze({
    line: 'urn:atra:zero:interface:roll:line',
    outcome: 'urn:atra:zero:interface:roll:outcome',
    follows: 'urn:atra:zero:interface:follows',
    price: 'urn:atra:zero:interface:ask:price',
    opened: 'urn:atra:zero:episode:fight:opened',
    'stop-need': 'urn:atra:zero:interface:stop-need',
    joined: 'urn:atra:zero:episode:fight:joined',
  }),
  enter: Object.freeze({
    written: 'urn:atra:zero:interface:enter:written',
    needs: 'urn:atra:zero:interface:enter:needs',
    drawn: 'urn:atra:zero:interface:enter:drawn',
    opened: 'urn:atra:zero:episode:fight:opened',
    'stop-need': 'urn:atra:zero:interface:stop-need',
    'care-plan': 'urn:atra:zero:episode:care-plan',
    line: 'urn:atra:zero:interface:roll:line',
  }),
  next: Object.freeze({
    block: 'urn:atra:zero:interface:next:block',
    stop: 'urn:atra:zero:interface:next:stop',
    span: 'urn:atra:zero:interface:next:span',
    'search-ends': 'urn:atra:zero:interface:next:search-ends',
    night: 'urn:atra:zero:interface:next:night',
    gift: 'urn:atra:zero:interface:next:gift',
    'a-day-owed': 'urn:atra:zero:interface:next:a-day-owed',
    'a-strange-occasion': 'urn:atra:zero:interface:next:a-strange-occasion',
    'a-stroke': 'urn:atra:zero:interface:next:a-stroke',
    'someone-comes': 'urn:atra:zero:interface:next:someone-comes',
    'the-body': 'urn:atra:zero:interface:next:the-body',
    'the-calendar': 'urn:atra:zero:interface:next:the-calendar',
    'word-lands': 'urn:atra:zero:interface:next:word-lands',
    'fight closed': 'urn:atra:zero:episode:fight:closed',
    written: 'urn:atra:zero:episode:written',
    picks: 'urn:atra:zero:episode:fight:picks',
  }),
  speech: Object.freeze({
    placed: 'urn:atra:zero:interface:speech:placed',
    here: 'urn:atra:zero:interface:speech:here',
    accepts: 'urn:atra:zero:interface:speech:accepts',
    declines: 'urn:atra:zero:interface:speech:declines',
  }),
  post: Object.freeze({}),
});

const REGISTERED_CANDIDATE_SCHEMAS: readonly string[] = Object.freeze([
  'urn:atra:zero:record:person',
  'urn:atra:zero:record:place',
  'urn:atra:zero:record:thing',
]);

function canonicalMarks(marks: readonly AudienceMark[] | undefined): readonly AudienceMark[] | undefined {
  if (marks === undefined || marks.length === 0) return undefined;
  const set = new Set<AudienceMark>(marks);
  const ordered = MARK_ORDER.filter((m) => set.has(m));
  return ordered.length === 0 ? undefined : Object.freeze(ordered);
}

function stripAudienceMarks(audience: Audience): Audience {
  if ('none' in audience) return noAudience();
  if ('landing' in audience) return landingAudience(audience.landing.to);
  const stripped: PresentParty[] = audience.present.map((p) =>
    'who' in p ? Object.freeze({ who: p.who }) : Object.freeze({ crowd: p.crowd }),
  );
  return Object.freeze({ present: Object.freeze(stripped) });
}

function materializeNarrowings(narrowings: Iterable<Narrowing> | undefined): readonly Narrowing[] | undefined {
  if (narrowings === undefined) return undefined;
  return Array.isArray(narrowings) ? narrowings : [...narrowings];
}

/**
 * Builds a frozen `present` audience fixed at write time: marks are deduplicated as a
 * set, and crowds stay frozen as their community handle (never expanded).
 */
export function presentAudience(parties: readonly PresentParty[]): { readonly present: readonly PresentParty[] } {
  const people = new Map<string, Set<AudienceMark>>();
  const crowds = new Set<string>();
  const order: Array<{ readonly kind: 'who' | 'crowd'; readonly handle: string }> = [];

  for (const party of parties) {
    if ('who' in party) {
      let set = people.get(party.who);
      if (set === undefined) {
        set = new Set<AudienceMark>();
        people.set(party.who, set);
        order.push({ kind: 'who', handle: party.who });
      }
      if (party.marks !== undefined) {
        for (const m of party.marks) set.add(m);
      }
    } else {
      if (!crowds.has(party.crowd)) {
        crowds.add(party.crowd);
        order.push({ kind: 'crowd', handle: party.crowd });
      }
    }
  }

  const out: PresentParty[] = [];
  for (const item of order) {
    if (item.kind === 'who') {
      const marks = canonicalMarks([...(people.get(item.handle) ?? [])]);
      out.push(marks === undefined ? Object.freeze({ who: item.handle }) : Object.freeze({ who: item.handle, marks }));
    } else {
      out.push(Object.freeze({ crowd: item.handle }));
    }
  }
  return Object.freeze({ present: Object.freeze(out) });
}

export function landingAudience(to: string): { readonly landing: { readonly to: string } } {
  return Object.freeze({ landing: Object.freeze({ to }) });
}

export function noAudience(): { readonly none: true } {
  return Object.freeze({ none: true });
}

/**
 * True when `character` is directly in `audience`. Crowds are never expanded into
 * their members (Part 1, section 7).
 */
export function isInAudience(audience: Audience, character: string): boolean {
  if ('present' in audience) {
    return audience.present.some((p) => 'who' in p && p.who === character);
  }
  if ('landing' in audience) {
    return audience.landing.to === character;
  }
  return false;
}

/**
 * True when every handle in `to` already appears in `audience`: a narrowing may
 * never widen an audience (Part 1, section 7).
 */
export function isValidNarrowing(audience: Audience, to: readonly string[]): boolean {
  if ('none' in audience) return to.length === 0;
  if ('landing' in audience) return to.every((h) => h === audience.landing.to);
  const handles = new Set<string>();
  for (const party of audience.present) {
    handles.add('who' in party ? party.who : party.crowd);
  }
  return to.every((h) => handles.has(h));
}

/**
 * Narrows `audience` to the handles named in `to`, preserving marks on kept people
 * and never widening.
 */
export function narrowAudience(audience: Audience, to: readonly string[]): Audience {
  if ('none' in audience) return noAudience();
  const keep = new Set(to);
  if ('landing' in audience) {
    return keep.has(audience.landing.to) ? landingAudience(audience.landing.to) : noAudience();
  }
  const kept: PresentParty[] = [];
  for (const party of audience.present) {
    if ('who' in party) {
      if (keep.has(party.who)) {
        const marks = canonicalMarks(party.marks);
        kept.push(marks === undefined ? Object.freeze({ who: party.who }) : Object.freeze({ who: party.who, marks }));
      }
    } else if (keep.has(party.crowd)) {
      kept.push(Object.freeze({ crowd: party.crowd }));
    }
  }
  return Object.freeze({ present: Object.freeze(kept) });
}

/** Extracts narrowing instructions from a stream of book entries. */
export function extractNarrowings(
  entries: Iterable<Pick<BookEntry, 'seq' | 'kind' | 'payload'>>,
): readonly Narrowing[] {
  const out: Narrowing[] = [];
  for (const entry of entries) {
    if (entry.kind !== 'correction') continue;
    if (entry.payload.does !== 'narrow') continue;
    const narrows = entry.payload.narrows as { readonly entry?: unknown; readonly to?: unknown } | undefined;
    if (narrows === undefined || typeof narrows !== 'object' || narrows === null) continue;
    if (typeof narrows.entry !== 'number' || !Array.isArray(narrows.to)) continue;
    out.push(Object.freeze({ seq: entry.seq, entry: narrows.entry, to: Object.freeze([...(narrows.to as string[])]) }));
  }
  return Object.freeze(out);
}

/**
 * The effective audience of `entrySeq` at reading position `asOf`: the written
 * audience narrowed by every narrowing correction with `entrySeq < c.seq <= asOf`.
 * Narrowing applies going forward only (Part 1, sections 7 and 10).
 */
export function effectiveAudience(
  entrySeq: number,
  written: Audience,
  narrowings: Iterable<Narrowing>,
  asOf: number,
): Audience {
  const applicable: Narrowing[] = [];
  for (const n of narrowings) {
    if (n.entry === entrySeq && n.seq > entrySeq && n.seq <= asOf) {
      applicable.push(n);
    }
  }
  applicable.sort((a, b) => a.seq - b.seq);
  let current = written;
  for (const n of applicable) {
    current = narrowAudience(current, n.to);
  }
  return current;
}

/**
 * Intersects two audiences to what both share, carrying no marks (Part 1, section 10,
 * Ruling #31). Crowds are shared only where both name the same crowd.
 */
function intersectTwoAudiences(a: Audience, b: Audience): Audience {
  if ('none' in a || 'none' in b) return noAudience();
  if ('landing' in a && 'landing' in b) {
    return a.landing.to === b.landing.to ? landingAudience(a.landing.to) : noAudience();
  }
  if ('landing' in a && 'present' in b) {
    return intersectTwoAudiences(b, a);
  }
  if ('present' in a && 'landing' in b) {
    const match = a.present.find((p) => ('who' in p ? p.who : p.crowd) === b.landing.to);
    if (match === undefined) return noAudience();
    return 'who' in match
      ? Object.freeze({ present: Object.freeze([Object.freeze({ who: match.who })]) })
      : Object.freeze({ present: Object.freeze([Object.freeze({ crowd: match.crowd })]) });
  }
  // Both are `present`.
  const presentA = (a as { readonly present: readonly PresentParty[] }).present;
  const presentB = (b as { readonly present: readonly PresentParty[] }).present;
  const bPeople = new Set<string>();
  const bCrowds = new Set<string>();
  for (const p of presentB) {
    if ('who' in p) bPeople.add(p.who);
    else bCrowds.add(p.crowd);
  }
  const shared: PresentParty[] = [];
  const seenPeople = new Set<string>();
  const seenCrowds = new Set<string>();
  for (const p of presentA) {
    if ('who' in p) {
      if (!bPeople.has(p.who) || seenPeople.has(p.who)) continue;
      seenPeople.add(p.who);
      shared.push(Object.freeze({ who: p.who }));
    } else if (bCrowds.has(p.crowd) && !seenCrowds.has(p.crowd)) {
      seenCrowds.add(p.crowd);
      shared.push(Object.freeze({ crowd: p.crowd }));
    }
  }
  return Object.freeze({ present: Object.freeze(shared) });
}

/**
 * What a set of audiences share, with no marks (Part 1, sections 4 and 10; Ruling #31).
 * Used for a correction's audience: a correction is not a new act of perception.
 */
export function intersectAudiences(audiences: readonly Audience[]): Audience {
  if (audiences.length === 0) return noAudience();
  let acc = stripAudienceMarks(audiences[0]!);
  for (let i = 1; i < audiences.length; i++) {
    acc = intersectTwoAudiences(acc, audiences[i]!);
  }
  return acc;
}

/**
 * The most hidden class among a set of cited entries (Part 1, sections 4 and 10).
 * Lattice: `patent` < `{ close: p }` < `sealed` < `blind`; close entries of two
 * different players promote to `sealed`.
 */
export function mostHiddenClass(classes: readonly EntryClass[]): EntryClass {
  let closeOwner: string | undefined;
  let sealed = false;
  for (const c of classes) {
    if (c === 'blind') return 'blind';
    if (c === 'sealed') {
      sealed = true;
    } else if (typeof c === 'object') {
      if (closeOwner === undefined) closeOwner = c.close;
      else if (closeOwner !== c.close) sealed = true;
    }
  }
  if (sealed) return 'sealed';
  if (closeOwner !== undefined) return Object.freeze({ close: closeOwner });
  return 'patent';
}

/**
 * Required class and audience for a correction citing `cited` (Part 1, sections 4 and 10;
 * Ruling #31): nobody learns of an entry through a correction he couldn't read himself,
 * and a correction's audience carries no marks.
 */
export function correctionVisibility(
  cited: readonly { readonly seq?: number; readonly class: EntryClass; readonly audience: Audience }[],
  options: CorrectionVisibilityOptions = {},
): { readonly class: EntryClass; readonly audience: Audience } {
  const cls = mostHiddenClass(cited.map((c) => c.class));
  if (cls === 'blind') {
    return Object.freeze({ class: cls, audience: noAudience() });
  }
  const narrowings = materializeNarrowings(options.narrowings);
  const asOf = options.asOf ?? Number.POSITIVE_INFINITY;
  const audiences = cited.map((c) =>
    narrowings !== undefined && c.seq !== undefined
      ? effectiveAudience(c.seq, c.audience, narrowings, asOf)
      : c.audience,
  );
  const audience = intersectAudiences(audiences);
  return Object.freeze({ class: cls, audience });
}

function checkOpen(opened: OpenCheck | undefined, path: string, fieldClass: EntryClass, held: boolean): boolean {
  if (opened === undefined || opened === false) return false;
  if (opened === true) return true;
  return opened(path, fieldClass, held);
}

function checkHeldDelivered(check: HeldDeliveryCheck | undefined, path: string): boolean {
  if (check === undefined || check === false) return false;
  if (check === true) return true;
  return check(path);
}

/**
 * Whether `reader` may receive a field of class `fieldClass` (with `held` flag) at `path`
 * inside an entry or record view the reader is already permitted to receive.
 */
export function canReadField(
  reader: Reader,
  fieldClass: EntryClass,
  held: boolean,
  path: string,
  options: Pick<FilterOptions, 'opened' | 'deliverHeldToNarrator'> = {},
): boolean {
  switch (reader.role) {
    case 'engine':
      return true;
    case 'narrator':
      if (fieldClass === 'blind') return false;
      if (held) return checkHeldDelivered(options.deliverHeldToNarrator, path);
      return true;
    case 'preparer':
      if (fieldClass === 'blind') return false;
      if (typeof fieldClass === 'object') return false;
      // The preparer reads patent and sealed fields, including `x-held` (Part 1, section 6).
      return true;
    case 'player':
    case 'steward': {
      if (fieldClass === 'blind') return checkOpen(options.opened, path, 'blind', held);
      if (fieldClass === 'sealed' || held) return checkOpen(options.opened, path, 'sealed', held);
      if (typeof fieldClass === 'object') return reader.player !== undefined && reader.player === fieldClass.close;
      return true;
    }
  }
}

/**
 * Every entry a correction's readers are judged by (Part 1, section 10; Part 8, section 37): its envelope's `cites`
 * and its payload's `concerns`, its narrowing's `entry` and each of its facts' `cites`. Of any other entry, its `cites`.
 * The writer's check and every reader's take the list from here.
 */
export function citedSequenceNumbers(entry: Pick<EntryReadInput, 'kind' | 'payload' | 'cites'>): readonly number[] {
  const seqs = new Set<number>();
  if (entry.cites !== undefined) {
    for (const n of entry.cites) {
      if (Number.isInteger(n)) seqs.add(n);
    }
  }
  if (entry.kind === 'correction' && Array.isArray(entry.payload.concerns)) {
    for (const n of entry.payload.concerns) {
      if (typeof n === 'number' && Number.isInteger(n)) seqs.add(n);
    }
  }
  // A narrowing names the entry it narrows; its readers must be able to read it (Part 1,
  // section 10), as the writer's check requires (M1.9).
  if (entry.kind === 'correction') {
    const narrows = entry.payload.narrows as { readonly entry?: unknown } | undefined;
    if (narrows !== null && typeof narrows === 'object' && typeof narrows.entry === 'number' && Number.isInteger(narrows.entry)) {
      seqs.add(narrows.entry);
    }
    const writes: unknown = entry.payload.writes;
    for (const fact of Array.isArray(writes) ? writes : []) {
      const cites: unknown = (fact as { readonly cites?: unknown } | null)?.cites;
      for (const n of Array.isArray(cites) ? cites : []) if (typeof n === 'number' && Number.isInteger(n)) seqs.add(n);
    }
  }
  return [...seqs];
}

function resolveCitedRecord(
  lookup: EntryLookup | undefined,
  seq: number,
): { readonly entry: EntryReadInput; readonly options?: CitedEntryContext } | undefined {
  if (lookup === undefined) return undefined;
  const raw = typeof lookup === 'function' ? lookup(seq) : lookup.get(seq);
  if (raw === undefined) return undefined;
  if ('entry' in raw) return raw;
  return { entry: raw };
}

interface InternalReadOptions {
  readonly narrowings: readonly Narrowing[] | undefined;
  readonly asOf: number;
  readonly underConfessionalSeal: boolean | undefined;
  readonly opened: OpenCheck | undefined;
  readonly entryOpened: ((entrySeq: number, path: string, fieldClass: EntryClass, held: boolean) => boolean) | undefined;
  readonly preparerSurface: PreparerSurface | undefined;
  readonly lookupEntry: EntryLookup | undefined;
}

function canReadEveryCitation(
  entry: EntryReadInput,
  reader: Reader,
  options: InternalReadOptions,
  visited: ReadonlySet<number>,
): boolean {
  const citedSeqs = citedSequenceNumbers(entry);
  if (citedSeqs.length === 0) return true;
  if (options.lookupEntry === undefined) return false;

  const nextVisited = new Set(visited);
  nextVisited.add(entry.seq);

  for (const citedSeq of citedSeqs) {
    if (nextVisited.has(citedSeq)) return false;
    const resolved = resolveCitedRecord(options.lookupEntry, citedSeq);
    if (resolved === undefined) return false;
    const citedEntry = resolved.entry;
    if (citedEntry.seq !== citedSeq) return false;
    const citedPerOptions = resolved.options;
    // Never inherit the correction's own `opened` flag as evidence that a cited entry opened.
    const citedOpened: OpenCheck | undefined =
      citedPerOptions?.opened !== undefined
        ? citedPerOptions.opened
        : options.entryOpened !== undefined
          ? (path, cls, held) => options.entryOpened!(citedSeq, path, cls, held)
          : undefined;

    const citedAud =
      options.narrowings === undefined
        ? citedEntry.audience
        : effectiveAudience(citedEntry.seq, citedEntry.audience, options.narrowings, options.asOf);

    const citedReadOptions: InternalReadOptions = {
      narrowings: options.narrowings,
      asOf: options.asOf,
      underConfessionalSeal: citedPerOptions?.underConfessionalSeal,
      opened: citedOpened,
      entryOpened: options.entryOpened,
      preparerSurface: citedPerOptions?.preparerSurface,
      lookupEntry: options.lookupEntry,
    };

    if (!canReadEntryInternal(citedEntry, reader, citedReadOptions, citedAud, nextVisited)) {
      return false;
    }
  }
  return true;
}

/** True when a narrowing took `character` out of an audience that named him when written. */
function narrowedOut(written: Audience, effective: Audience, character: string | undefined): boolean {
  return character !== undefined && isInAudience(written, character) && !isInAudience(effective, character);
}

function canReadEntryInternal(
  entry: EntryReadInput,
  reader: Reader,
  options: InternalReadOptions,
  effectiveAud: Audience,
  visited: ReadonlySet<number>,
): boolean {
  switch (reader.role) {
    case 'engine':
      return true;
    case 'narrator': {
      if (entry.class === 'blind') return false;
      if (entry.kind === 'correction' && !canReadEveryCitation(entry, reader, options, visited)) {
        return false;
      }
      return true;
    }
    case 'preparer': {
      if (entry.class === 'blind' || typeof entry.class === 'object') return false;
      if (options.underConfessionalSeal === true && !(entry.kind === 'shown' && entry.payload.outside === true)) {
        return false;
      }
      switch (entry.kind) {
        case 'shown':
        case 'speech':
          return entry.class === 'patent';
        case 'prepared':
          return entry.class === 'sealed';
        case 'said':
        case 'whispered':
        case 'aside':
        case 'call':
          return false;
        case 'return': {
          const verb = entry.payload.verb;
          const part = entry.payload.part;
          if (verb === 'choose' || verb === 'heart' || verb === 'post' || part === 'refused') {
            return false;
          }
          return options.preparerSurface === 'reckoning' || options.preparerSurface === 'human-layer-draw';
        }
        case 'world':
          return options.preparerSurface === 'reckoning' || options.preparerSurface === 'human-layer-draw';
        case 'correction': {
          const citedSeqs = citedSequenceNumbers(entry);
          if (citedSeqs.length === 0) {
            return options.preparerSurface === 'reckoning';
          }
          return canReadEveryCitation(entry, reader, options, visited);
        }
      }
    }
    case 'player':
    case 'steward': {
      let ownAllowed: boolean;
      if (entry.class === 'patent') {
        ownAllowed = reader.character !== undefined && isInAudience(effectiveAud, reader.character);
      } else if (typeof entry.class === 'object') {
        // A close entry is its player's by class, whatever its audience (an aside has
        // none); but a narrowing that takes his character out of the written audience
        // withholds it from him going forward, and every correction citing it
        // (Part 1, sections 7, 10 and 24; M1.ACNo round 0, F1).
        ownAllowed = reader.player !== undefined && entry.class.close === reader.player
          && !narrowedOut(entry.audience, effectiveAud, reader.character);
      } else {
        // Sealed or blind: only when it opens.
        ownAllowed = checkOpen(options.opened, '', entry.class, false);
      }
      if (!ownAllowed) return false;
      if (entry.kind === 'correction' && !canReadEveryCitation(entry, reader, options, visited)) {
        return false;
      }
      return true;
    }
  }
}

/**
 * Whether `reader` may receive `entry` at all (Part 1, sections 4, 6, 7 and 10).
 * Evaluates class, kind, effective audience (with narrowing going forward),
 * confessional seal, openings, preparer's positive reading boundary, and every
 * cited entry of a correction.
 */
export function canReadEntry(
  entry: EntryReadInput,
  reader: Reader,
  options: ReadOptions = {},
): boolean {
  const narrowings = materializeNarrowings(options.narrowings);
  const asOf = options.asOf ?? Number.POSITIVE_INFINITY;
  const effectiveAud =
    narrowings === undefined ? entry.audience : effectiveAudience(entry.seq, entry.audience, narrowings, asOf);
  const internal: InternalReadOptions = {
    narrowings,
    asOf,
    underConfessionalSeal: options.underConfessionalSeal,
    opened: options.opened,
    entryOpened: options.entryOpened,
    preparerSurface: options.preparerSurface,
    lookupEntry: options.lookupEntry,
  };
  return canReadEntryInternal(entry, reader, internal, effectiveAud, new Set());
}

type SchemaNode = Readonly<Record<string, unknown>>;
type BoundSchemaNode = { readonly node: SchemaNode; readonly root: SchemaNode };

function resolveRef(ref: string, currentRoot: SchemaNode, schemas: SchemaSet): BoundSchemaNode | undefined {
  const hash = ref.indexOf('#');
  const base = hash < 0 ? ref : ref.slice(0, hash);
  const pointer = hash < 0 ? '' : ref.slice(hash + 1);
  const targetRoot: unknown = base.length === 0 ? currentRoot : schemas.schema(base);
  if (targetRoot === undefined || targetRoot === null || typeof targetRoot !== 'object') return undefined;
  let node: unknown = targetRoot;
  if (pointer.length > 0) {
    const parts = pointer
      .replace(/^\//, '')
      .split('/')
      .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
    for (const part of parts) {
      if (node === null || typeof node !== 'object') return undefined;
      node = (node as Record<string, unknown>)[part];
    }
  }
  return node !== null && typeof node === 'object'
    ? { node: node as SchemaNode, root: targetRoot as SchemaNode }
    : undefined;
}

function parseNodeClass(
  node: SchemaNode,
  inherited: EntryClass,
  closeOwner: string | undefined,
): EntryClass {
  const raw = node['x-class'];
  if (raw === 'patent' || raw === 'sealed' || raw === 'blind') return raw;
  if (raw === 'close') return closeOwner !== undefined ? { close: closeOwner } : 'sealed';
  return inherited;
}

function collectPropertySchemas(
  bound: BoundSchemaNode,
  key: string,
  schemas: SchemaSet,
  visited: Set<SchemaNode>,
): BoundSchemaNode[] | typeof UNRESOLVED {
  if (visited.has(bound.node)) return [];
  visited.add(bound.node);
  const out: BoundSchemaNode[] = [];
  if (typeof bound.node.$ref === 'string') {
    const target = resolveRef(bound.node.$ref, bound.root, schemas);
    if (target === undefined) return UNRESOLVED;
    const sub = collectPropertySchemas(target, key, schemas, visited);
    if (sub === UNRESOLVED) return UNRESOLVED;
    out.push(...sub);
  }
  const props = bound.node.properties;
  if (props !== null && typeof props === 'object' && Object.hasOwn(props, key)) {
    const sub = (props as Record<string, unknown>)[key];
    if (sub !== null && typeof sub === 'object') out.push({ node: sub as SchemaNode, root: bound.root });
  }
  for (const combiner of ['allOf', 'oneOf', 'anyOf'] as const) {
    const branches = bound.node[combiner];
    if (Array.isArray(branches)) {
      for (const branch of branches) {
        if (branch !== null && typeof branch === 'object') {
          const sub = collectPropertySchemas({ node: branch as SchemaNode, root: bound.root }, key, schemas, visited);
          if (sub === UNRESOLVED) return UNRESOLVED;
          out.push(...sub);
        }
      }
    }
  }
  return out;
}

function collectItemSchemas(
  bound: BoundSchemaNode,
  schemas: SchemaSet,
  visited: Set<SchemaNode>,
): BoundSchemaNode[] | typeof UNRESOLVED {
  if (visited.has(bound.node)) return [];
  visited.add(bound.node);
  const out: BoundSchemaNode[] = [];
  if (typeof bound.node.$ref === 'string') {
    const target = resolveRef(bound.node.$ref, bound.root, schemas);
    if (target === undefined) return UNRESOLVED;
    const sub = collectItemSchemas(target, schemas, visited);
    if (sub === UNRESOLVED) return UNRESOLVED;
    out.push(...sub);
  }
  if (bound.node.items !== null && typeof bound.node.items === 'object' && !Array.isArray(bound.node.items)) {
    out.push({ node: bound.node.items as SchemaNode, root: bound.root });
  }
  for (const combiner of ['allOf', 'oneOf', 'anyOf'] as const) {
    const branches = bound.node[combiner];
    if (Array.isArray(branches)) {
      for (const branch of branches) {
        if (branch !== null && typeof branch === 'object') {
          const sub = collectItemSchemas({ node: branch as SchemaNode, root: bound.root }, schemas, visited);
          if (sub === UNRESOLVED) return UNRESOLVED;
          out.push(...sub);
        }
      }
    }
  }
  return out;
}

function nodeAnnotations(
  nodes: readonly BoundSchemaNode[],
  inheritedClass: EntryClass,
  inheritedHeld: boolean,
  closeOwner: string | undefined,
  schemas: SchemaSet,
):
  | { readonly effectiveClass: EntryClass; readonly held: boolean; readonly expanded: readonly BoundSchemaNode[] }
  | typeof UNRESOLVED {
  const expanded: BoundSchemaNode[] = [];
  const seen = new Set<SchemaNode>();
  const queue = [...nodes];
  while (queue.length > 0) {
    const b = queue.shift()!;
    if (seen.has(b.node)) continue;
    seen.add(b.node);
    expanded.push(b);
    if (typeof b.node.$ref === 'string') {
      const target = resolveRef(b.node.$ref, b.root, schemas);
      if (target === undefined) return UNRESOLVED;
      queue.push(target);
    }
  }

  let effectiveClass = inheritedClass;
  let held = inheritedHeld;
  const explicitClasses: EntryClass[] = [];
  for (const b of expanded) {
    if (b.node['x-held'] === true) held = true;
    if (typeof b.node['x-class'] === 'string') {
      explicitClasses.push(parseNodeClass(b.node, inheritedClass, closeOwner));
    }
  }
  if (explicitClasses.length > 0) {
    effectiveClass = mostHiddenClass(explicitClasses);
  }
  return { effectiveClass, held, expanded };
}

function filterNode(
  value: Json,
  nodes: readonly BoundSchemaNode[],
  inheritedClass: EntryClass,
  inheritedHeld: boolean,
  path: string,
  schemas: SchemaSet,
  reader: Reader,
  options: FilterOptions,
): Json | typeof OMIT | typeof UNRESOLVED {
  const ann = nodeAnnotations(nodes, inheritedClass, inheritedHeld, options.closeOwner, schemas);
  if (ann === UNRESOLVED) return UNRESOLVED;
  const { effectiveClass, held, expanded } = ann;

  const readableHere = canReadField(reader, effectiveClass, held, path, options);
  // Once a held ancestor has been explicitly delivered/opened, its children do not
  // re-fail that ancestor's `x-held` flag unless they declare `x-held: true` themselves.
  const childHeld = held && !readableHere;

  if (value === null || typeof value !== 'object') {
    return readableHere ? value : OMIT;
  }

  if (Array.isArray(value)) {
    if (!readableHere) return OMIT;
    const itemNodes: BoundSchemaNode[] = [];
    for (const b of expanded) {
      const sub = collectItemSchemas(b, schemas, new Set());
      if (sub === UNRESOLVED) return UNRESOLVED;
      itemNodes.push(...sub);
    }
    const out: Json[] = [];
    for (let i = 0; i < value.length; i++) {
      const filtered = filterNode(
        value[i]!,
        itemNodes,
        effectiveClass,
        childHeld,
        `${path}/${i}`,
        schemas,
        reader,
        options,
      );
      if (filtered === UNRESOLVED) return UNRESOLVED;
      if (filtered !== OMIT) out.push(filtered);
    }
    return out;
  }

  const out: Record<string, Json> = {};
  let keptAny = false;
  for (const [key, child] of Object.entries(value)) {
    const propNodes: BoundSchemaNode[] = [];
    for (const b of expanded) {
      const sub = collectPropertySchemas(b, key, schemas, new Set());
      if (sub === UNRESOLVED) return UNRESOLVED;
      propNodes.push(...sub);
    }
    const filtered = filterNode(
      child,
      propNodes,
      effectiveClass,
      childHeld,
      `${path}/${key}`,
      schemas,
      reader,
      options,
    );
    if (filtered === UNRESOLVED) return UNRESOLVED;
    if (filtered !== OMIT) {
      out[key] = filtered;
      keptAny = true;
    }
  }
  if (!readableHere && !keptAny) return OMIT;
  return out;
}

/**
 * Filters a JSON value against a specification schema's `x-class` and `x-held`
 * annotations for `reader`. Returns `undefined` if the root value itself is withheld
 * or if `schemaId` (or any `$ref` it requires) cannot be resolved in `schemas`.
 */
export function filterBySchema<T extends Json>(
  value: T,
  schemaId: string,
  schemas: SchemaSet,
  reader: Reader,
  options: FilterOptions,
): Json | undefined {
  if (reader.role === 'engine') return value;
  const root = schemas.schema(schemaId);
  if (root === undefined) return undefined;
  const rootNode = root as SchemaNode;
  const filtered = filterNode(
    value,
    [{ node: rootNode, root: rootNode }],
    options.baseClass,
    false,
    '',
    schemas,
    reader,
    options,
  );
  return filtered === OMIT || filtered === UNRESOLVED ? undefined : filtered;
}

type ContentSchemaResolution =
  | { readonly status: 'none' }
  | { readonly status: 'unresolved' }
  | {
      readonly status: 'schema';
      readonly property: string;
      readonly schemaId: string;
      readonly baseClass?: EntryClass;
      readonly closeOwner?: string;
    };

function isPlainObject(value: unknown): value is Readonly<Record<string, Json>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resolveGoverningContentSchema(
  entry: BookEntry,
  schemas: SchemaSet,
): ContentSchemaResolution {
  switch (entry.kind) {
    case 'said':
    case 'speech':
    case 'shown':
    case 'whispered':
    case 'aside':
    case 'correction':
      return { status: 'none' };

    case 'prepared': {
      const what = entry.payload.what;
      if (typeof what !== 'string' || !Object.hasOwn(PREPARED_RECORD_SCHEMAS, what)) {
        return { status: 'unresolved' };
      }
      const schemaId = PREPARED_RECORD_SCHEMAS[what]!;
      if (schemas.schema(schemaId) === undefined) return { status: 'unresolved' };
      return { status: 'schema', property: 'record', schemaId };
    }

    case 'call': {
      const verb = entry.payload.verb;
      if (typeof verb !== 'string' || !CALL_VERBS.has(verb)) return { status: 'unresolved' };
      const schemaId = `urn:atra:zero:interface:${verb}:call`;
      if (schemas.schema(schemaId) === undefined) return { status: 'unresolved' };
      return { status: 'schema', property: 'fields', schemaId };
    }

    case 'return': {
      const verb = entry.payload.verb;
      const part = entry.payload.part;
      if (typeof verb !== 'string' || typeof part !== 'string' || !Object.hasOwn(VERB_RETURN_PART_SCHEMAS, verb)) {
        return { status: 'unresolved' };
      }
      if (part === 'refused') {
        const fields = entry.payload.fields;
        if (!isPlainObject(fields) || Object.keys(fields).length !== 0) {
          return { status: 'unresolved' };
        }
        return { status: 'none' };
      }
      if (part === 'registered') {
        const fields = entry.payload.fields;
        if (!isPlainObject(fields)) return { status: 'unresolved' };
        const matched = REGISTERED_CANDIDATE_SCHEMAS.filter(
          (id) => schemas.schema(id) !== undefined && schemas.validate(id, fields).valid,
        );
        if (matched.length !== 1) return { status: 'unresolved' };
        return { status: 'schema', property: 'fields', schemaId: matched[0]! };
      }
      const verbMap = VERB_RETURN_PART_SCHEMAS[verb]!;
      const schemaId = Object.hasOwn(verbMap, part)
        ? verbMap[part]!
        : Object.hasOwn(SHARED_RETURN_PART_SCHEMAS, part)
          ? SHARED_RETURN_PART_SCHEMAS[part]!
          : undefined;
      if (schemaId === undefined || schemas.schema(schemaId) === undefined) {
        return { status: 'unresolved' };
      }
      return { status: 'schema', property: 'fields', schemaId };
    }

    case 'world': {
      const what = entry.payload.what;
      if (typeof what !== 'string' || !Object.hasOwn(WORLD_FIELDS_SCHEMAS, what)) {
        return { status: 'unresolved' };
      }
      const schemaId = WORLD_FIELDS_SCHEMAS[what]!;
      if (schemas.schema(schemaId) === undefined) return { status: 'unresolved' };
      return { status: 'schema', property: 'fields', schemaId };
    }
  }
}

function sameEntryClass(a: EntryClass, b: EntryClass): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  return a.close === b.close;
}

function resolveContentSchema(
  entry: BookEntry,
  schemas: SchemaSet,
  override: ReadOptions['contentSchema'],
): ContentSchemaResolution {
  const governing = resolveGoverningContentSchema(entry, schemas);
  if (override === undefined) return governing;
  if (governing.status !== 'schema') return { status: 'unresolved' };
  if (override.property !== governing.property || override.schemaId !== governing.schemaId) {
    return { status: 'unresolved' };
  }
  if (override.baseClass !== undefined) {
    const combined = mostHiddenClass([entry.class, override.baseClass]);
    if (!sameEntryClass(combined, override.baseClass)) {
      return { status: 'unresolved' };
    }
  }
  return {
    status: 'schema',
    property: governing.property,
    schemaId: governing.schemaId,
    ...(override.baseClass !== undefined ? { baseClass: override.baseClass } : {}),
    ...(override.closeOwner !== undefined ? { closeOwner: override.closeOwner } : {}),
  };
}

/**
 * Projects a book entry for `reader` (Part 1, sections 4, 5, 6, 7 and 10).
 * Returns `undefined` if `reader` may not receive the entry or if the governing
 * schemas for a non-engine projection are missing or cannot be resolved.
 * For non-engine readers: strips engine-only envelope fields (`prev`, `written`,
 * `key`, `request`), applies narrowing corrections once up to `asOf`, and strips
 * any payload and nested content fields above the reader's reach (`x-class` and
 * `x-held`).
 */
export function deliverEntry(
  entry: BookEntry,
  reader: Reader,
  options: ReadOptions = {},
): BookEntry | DeliveredEntry | undefined {
  const narrowings = materializeNarrowings(options.narrowings);
  const asOf = options.asOf ?? Number.POSITIVE_INFINITY;
  const audience =
    narrowings === undefined ? entry.audience : effectiveAudience(entry.seq, entry.audience, narrowings, asOf);

  const internal: InternalReadOptions = {
    narrowings,
    asOf,
    underConfessionalSeal: options.underConfessionalSeal,
    opened: options.opened,
    entryOpened: options.entryOpened,
    preparerSurface: options.preparerSurface,
    lookupEntry: options.lookupEntry,
  };
  if (!canReadEntryInternal(entry, reader, internal, audience, new Set())) {
    return undefined;
  }

  if (reader.role === 'engine') {
    return { ...entry, audience };
  }

  if (options.schemas === undefined) {
    return undefined;
  }

  const payloadSchemaId = `urn:atra:zero:book:payload:${entry.kind}`;
  const closeOwner = typeof entry.class === 'object' ? entry.class.close : undefined;
  const filtered = filterBySchema(entry.payload, payloadSchemaId, options.schemas, reader, {
    baseClass: entry.class,
    ...(closeOwner !== undefined ? { closeOwner } : {}),
    ...(options.opened !== undefined ? { opened: options.opened } : {}),
    ...(options.deliverHeldToNarrator !== undefined
      ? { deliverHeldToNarrator: options.deliverHeldToNarrator }
      : {}),
  });
  if (filtered === undefined || !isPlainObject(filtered)) {
    return undefined;
  }
  let payload: { readonly [field: string]: Json } = filtered;

  const contentResolution = resolveContentSchema(entry, options.schemas, options.contentSchema);
  if (contentResolution.status === 'unresolved') {
    return undefined;
  }
  if (contentResolution.status === 'schema') {
    if (!Object.hasOwn(payload, contentResolution.property)) {
      return undefined;
    }
    const subValue = payload[contentResolution.property]!;
    const resolvedOwner = contentResolution.closeOwner ?? closeOwner;
    const subFiltered = filterBySchema(subValue, contentResolution.schemaId, options.schemas, reader, {
      baseClass: contentResolution.baseClass ?? entry.class,
      ...(resolvedOwner !== undefined ? { closeOwner: resolvedOwner } : {}),
      ...(options.opened !== undefined ? { opened: options.opened } : {}),
      ...(options.deliverHeldToNarrator !== undefined
        ? { deliverHeldToNarrator: options.deliverHeldToNarrator }
        : {}),
    });
    if (subFiltered === undefined) {
      return undefined;
    }
    payload = { ...payload, [contentResolution.property]: subFiltered };
  }

  const delivered: Record<string, unknown> = {
    seq: entry.seq,
    batch: entry.batch,
    kind: entry.kind,
    writer: entry.writer,
    class: entry.class,
    audience,
    fiction: entry.fiction,
    payload,
  };
  if (entry.scene !== undefined) delivered.scene = entry.scene;
  if (entry.cites !== undefined) delivered.cites = entry.cites;
  if (entry.answers !== undefined) delivered.answers = entry.answers;
  return delivered as unknown as DeliveredEntry;
}
