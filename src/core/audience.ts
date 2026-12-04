// Classes, audiences, per-field visibility (`x-class`, `x-held`) and narrowing by
// correction: Part 1, sections 4, 6, 7 and 10.
//
// Audiences are fixed when written, with marks as a set and crowds frozen as their
// community handle (never expanded into members). Narrowing happens only by a
// correction, going forward. Drink's effect on marks waits for the drink record.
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

export interface ReadOptions {
  /** Narrowing corrections from the book. Only those with `entry.seq < n.seq <= asOf` apply. */
  readonly narrowings?: Iterable<Narrowing>;
  /** Reading position in the book. Defaults to `Infinity` (all provided narrowings after `entry.seq`). */
  readonly asOf?: number;
  /** True when the entry falls inside a confession's span (Part 5, section 10; A28). */
  readonly underConfessionalSeal?: boolean;
  /** Whether a sealed or blind entry (or field) has opened to this player or steward. */
  readonly opened?: OpenCheck;
  /** Whether `x-held` fields are delivered to the narrator by a delivery rule. */
  readonly deliverHeldToNarrator?: HeldDeliveryCheck;
  /** Schemas for `x-class` and `x-held` payload filtering. */
  readonly schemas?: SchemaSet;
  /** Optional nested schema inside `payload` (for example, a record or fields object). */
  readonly contentSchema?: {
    readonly property: string;
    readonly schemaId: string;
    readonly baseClass?: EntryClass;
    readonly closeOwner?: string;
  };
}

const MARK_ORDER: readonly AudienceMark[] = ['within-call', 'drunk'];
const OMIT = Symbol('omit');

function canonicalMarks(marks: readonly AudienceMark[] | undefined): readonly AudienceMark[] | undefined {
  if (marks === undefined || marks.length === 0) return undefined;
  const set = new Set<AudienceMark>(marks);
  const ordered = MARK_ORDER.filter((m) => set.has(m));
  return ordered.length === 0 ? undefined : Object.freeze(ordered);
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

/** Intersects two audiences to what both share. */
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
    return presentAudience([match]);
  }
  // Both are `present`.
  const presentA = (a as { readonly present: readonly PresentParty[] }).present;
  const presentB = (b as { readonly present: readonly PresentParty[] }).present;
  const bPeople = new Map<string, readonly AudienceMark[] | undefined>();
  const bCrowds = new Set<string>();
  for (const p of presentB) {
    if ('who' in p) bPeople.set(p.who, p.marks);
    else bCrowds.add(p.crowd);
  }
  const shared: PresentParty[] = [];
  for (const p of presentA) {
    if ('who' in p) {
      if (!bPeople.has(p.who)) continue;
      const merged = canonicalMarks([...(p.marks ?? []), ...(bPeople.get(p.who) ?? [])]);
      shared.push(merged === undefined ? Object.freeze({ who: p.who }) : Object.freeze({ who: p.who, marks: merged }));
    } else if (bCrowds.has(p.crowd)) {
      shared.push(Object.freeze({ crowd: p.crowd }));
    }
  }
  return Object.freeze({ present: Object.freeze(shared) });
}

/** What a set of audiences share (used for a correction's audience, Part 1, section 4). */
export function intersectAudiences(audiences: readonly Audience[]): Audience {
  if (audiences.length === 0) return noAudience();
  let acc = audiences[0]!;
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
 * Required class and audience for a correction citing `cited` (Part 1, sections 4 and 10):
 * nobody learns of an entry through a correction he couldn't read himself.
 */
export function correctionVisibility(
  cited: readonly { readonly class: EntryClass; readonly audience: Audience }[],
): { readonly class: EntryClass; readonly audience: Audience } {
  const cls = mostHiddenClass(cited.map((c) => c.class));
  const audience = cls === 'blind' ? noAudience() : intersectAudiences(cited.map((c) => c.audience));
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
 * Whether `reader` may receive `entry` at all (Part 1, section 6).
 * Evaluates class, kind, effective audience (with narrowing going forward),
 * confessional seal, and openings.
 */
export function canReadEntry(
  entry: Pick<BookEntry, 'seq' | 'kind' | 'class' | 'audience' | 'payload'>,
  reader: Reader,
  options: ReadOptions = {},
): boolean {
  switch (reader.role) {
    case 'engine':
      return true;
    case 'narrator':
      return entry.class !== 'blind';
    case 'preparer': {
      if (entry.class === 'blind' || typeof entry.class === 'object') return false;
      if (entry.kind === 'said' || entry.kind === 'whispered' || entry.kind === 'aside' || entry.kind === 'call') {
        return false;
      }
      if (entry.kind === 'return' && (entry.payload.verb === 'choose' || entry.payload.verb === 'heart')) {
        return false;
      }
      if (options.underConfessionalSeal === true && !(entry.kind === 'shown' && entry.payload.outside === true)) {
        return false;
      }
      return true;
    }
    case 'player':
    case 'steward': {
      if (entry.class === 'patent') {
        if (reader.character === undefined) return false;
        const asOf = options.asOf ?? Number.POSITIVE_INFINITY;
        const audience =
          options.narrowings === undefined
            ? entry.audience
            : effectiveAudience(entry.seq, entry.audience, options.narrowings, asOf);
        return isInAudience(audience, reader.character);
      }
      if (typeof entry.class === 'object') {
        return reader.player !== undefined && entry.class.close === reader.player;
      }
      // Sealed or blind: only when it opens.
      return checkOpen(options.opened, '', entry.class, false);
    }
  }
}

type SchemaNode = Readonly<Record<string, unknown>>;

function resolveRef(ref: string, schemas: SchemaSet): SchemaNode | undefined {
  const hash = ref.indexOf('#');
  const base = hash < 0 ? ref : ref.slice(0, hash);
  const pointer = hash < 0 ? '' : ref.slice(hash + 1);
  let node: unknown = schemas.schema(base);
  if (node === undefined) return undefined;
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
  return node !== null && typeof node === 'object' ? (node as SchemaNode) : undefined;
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

function collectPropertySchemas(node: SchemaNode, key: string, schemas: SchemaSet, visited: Set<SchemaNode>): SchemaNode[] {
  if (visited.has(node)) return [];
  visited.add(node);
  const out: SchemaNode[] = [];
  if (typeof node.$ref === 'string') {
    const target = resolveRef(node.$ref, schemas);
    if (target !== undefined) out.push(...collectPropertySchemas(target, key, schemas, visited));
  }
  const props = node.properties;
  if (props !== null && typeof props === 'object' && Object.hasOwn(props, key)) {
    const sub = (props as Record<string, unknown>)[key];
    if (sub !== null && typeof sub === 'object') out.push(sub as SchemaNode);
  }
  for (const combiner of ['allOf', 'oneOf', 'anyOf'] as const) {
    const branches = node[combiner];
    if (Array.isArray(branches)) {
      for (const branch of branches) {
        if (branch !== null && typeof branch === 'object') {
          out.push(...collectPropertySchemas(branch as SchemaNode, key, schemas, visited));
        }
      }
    }
  }
  return out;
}

function collectItemSchemas(node: SchemaNode, schemas: SchemaSet, visited: Set<SchemaNode>): SchemaNode[] {
  if (visited.has(node)) return [];
  visited.add(node);
  const out: SchemaNode[] = [];
  if (typeof node.$ref === 'string') {
    const target = resolveRef(node.$ref, schemas);
    if (target !== undefined) out.push(...collectItemSchemas(target, schemas, visited));
  }
  if (node.items !== null && typeof node.items === 'object' && !Array.isArray(node.items)) {
    out.push(node.items as SchemaNode);
  }
  for (const combiner of ['allOf', 'oneOf', 'anyOf'] as const) {
    const branches = node[combiner];
    if (Array.isArray(branches)) {
      for (const branch of branches) {
        if (branch !== null && typeof branch === 'object') {
          out.push(...collectItemSchemas(branch as SchemaNode, schemas, visited));
        }
      }
    }
  }
  return out;
}

function nodeAnnotations(
  nodes: readonly SchemaNode[],
  inheritedClass: EntryClass,
  inheritedHeld: boolean,
  closeOwner: string | undefined,
  schemas: SchemaSet,
): { readonly effectiveClass: EntryClass; readonly held: boolean; readonly expanded: readonly SchemaNode[] } {
  const expanded: SchemaNode[] = [];
  const seen = new Set<SchemaNode>();
  const queue = [...nodes];
  while (queue.length > 0) {
    const n = queue.shift()!;
    if (seen.has(n)) continue;
    seen.add(n);
    expanded.push(n);
    if (typeof n.$ref === 'string') {
      const target = resolveRef(n.$ref, schemas);
      if (target !== undefined) queue.push(target);
    }
  }

  let effectiveClass = inheritedClass;
  let held = inheritedHeld;
  const explicitClasses: EntryClass[] = [];
  for (const n of expanded) {
    if (n['x-held'] === true) held = true;
    if (typeof n['x-class'] === 'string') {
      explicitClasses.push(parseNodeClass(n, inheritedClass, closeOwner));
    }
  }
  if (explicitClasses.length > 0) {
    effectiveClass = mostHiddenClass(explicitClasses);
  }
  return { effectiveClass, held, expanded };
}

function filterNode(
  value: Json,
  nodes: readonly SchemaNode[],
  inheritedClass: EntryClass,
  inheritedHeld: boolean,
  path: string,
  schemas: SchemaSet,
  reader: Reader,
  options: FilterOptions,
): Json | typeof OMIT {
  const { effectiveClass, held, expanded } = nodeAnnotations(
    nodes,
    inheritedClass,
    inheritedHeld,
    options.closeOwner,
    schemas,
  );

  const readableHere = canReadField(reader, effectiveClass, held, path, options);
  // Once a held ancestor has been explicitly delivered/opened, its children do not
  // re-fail that ancestor's `x-held` flag unless they declare `x-held: true` themselves.
  const childHeld = held && !readableHere;

  if (value === null || typeof value !== 'object') {
    return readableHere ? value : OMIT;
  }

  if (Array.isArray(value)) {
    if (!readableHere) return OMIT;
    const itemNodes: SchemaNode[] = [];
    for (const n of expanded) {
      itemNodes.push(...collectItemSchemas(n, schemas, new Set()));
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
      if (filtered !== OMIT) out.push(filtered);
    }
    return out;
  }

  const out: Record<string, Json> = {};
  let keptAny = false;
  for (const [key, child] of Object.entries(value)) {
    const propNodes: SchemaNode[] = [];
    for (const n of expanded) {
      propNodes.push(...collectPropertySchemas(n, key, schemas, new Set()));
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
 * annotations for `reader`. Returns `undefined` if the root value itself is withheld.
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
  const nodes = root === undefined ? [] : [root];
  const filtered = filterNode(value, nodes, options.baseClass, false, '', schemas, reader, options);
  return filtered === OMIT ? undefined : filtered;
}

/**
 * Projects a book entry for `reader` (Part 1, sections 4, 6, 7 and 10).
 * Returns `undefined` if `reader` may not receive the entry.
 * For non-engine readers: strips engine-only envelope fields (`prev`, `written`,
 * `key`, `request`), applies narrowing corrections up to `asOf`, and strips any
 * payload fields above the reader's reach (`x-class` and `x-held`).
 */
export function deliverEntry(
  entry: BookEntry,
  reader: Reader,
  options: ReadOptions = {},
): BookEntry | DeliveredEntry | undefined {
  if (!canReadEntry(entry, reader, options)) return undefined;
  const asOf = options.asOf ?? Number.POSITIVE_INFINITY;
  const audience =
    options.narrowings === undefined
      ? entry.audience
      : effectiveAudience(entry.seq, entry.audience, options.narrowings, asOf);

  if (reader.role === 'engine') {
    return { ...entry, audience };
  }

  let payload: { readonly [field: string]: Json } = entry.payload;
  if (options.schemas !== undefined) {
    const payloadSchemaId = `urn:atra:zero:book:payload:${entry.kind}`;
    const closeOwner = typeof entry.class === 'object' ? entry.class.close : undefined;
    const filtered = filterBySchema(payload, payloadSchemaId, options.schemas, reader, {
      baseClass: entry.class,
      ...(closeOwner !== undefined ? { closeOwner } : {}),
      ...(options.opened !== undefined ? { opened: options.opened } : {}),
      ...(options.deliverHeldToNarrator !== undefined
        ? { deliverHeldToNarrator: options.deliverHeldToNarrator }
        : {}),
    });
    if (filtered === undefined || filtered === null || typeof filtered !== 'object' || Array.isArray(filtered)) {
      return undefined;
    }
    payload = filtered as { readonly [field: string]: Json };

    if (options.contentSchema !== undefined && Object.hasOwn(payload, options.contentSchema.property)) {
      const { property, schemaId, baseClass, closeOwner: contentOwner } = options.contentSchema;
      const subValue = payload[property]!;
      const resolvedOwner = contentOwner ?? closeOwner;
      const subFiltered = filterBySchema(subValue, schemaId, options.schemas, reader, {
        baseClass: baseClass ?? entry.class,
        ...(resolvedOwner !== undefined ? { closeOwner: resolvedOwner } : {}),
        ...(options.opened !== undefined ? { opened: options.opened } : {}),
        ...(options.deliverHeldToNarrator !== undefined
          ? { deliverHeldToNarrator: options.deliverHeldToNarrator }
          : {}),
      });
      const copy: Record<string, Json> = { ...payload };
      if (subFiltered === undefined) {
        delete copy[property];
      } else {
        copy[property] = subFiltered;
      }
      payload = copy;
    }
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
