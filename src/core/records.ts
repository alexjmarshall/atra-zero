// Round 1 records as views computed from the book: Part 1, sections 10, 13 and 14;
// Part 6, section 4; The Sheet Zero, section 3 (bond states).
//
// M1 builds the round 1 records that `prepared` entries register (person, household,
// place, community, thing, affair, dated-entry, unknown, bond, death) and the
// `correction` entries that void them going forward. Records written by a verb's
// return (including wrong and birth), and round 2 records, come in M2 and M3.
import { filterBySchema, type BookEntry, type FilterOptions, type Reader } from './audience.ts';
import { canonicalJson, type Json } from './canonical.ts';
import type { StoredEntry } from './ports/store.ts';
import type { SchemaError, SchemaSet } from './schema.ts';
import { readJson } from './strict-json.ts';
import type { ViewCache, ViewResolution, ViewStamp } from './views.ts';

/** Registry kinds whose identity is their `handle` (Part 1, section 14). */
export type RegistryRecordKind = 'person' | 'household' | 'place' | 'community' | 'thing' | 'affair';

/** Sequence-identified round 1 kinds written by `prepared` entries (Part 1, section 14; Part 6, section 4). */
export type SequenceRecordKind = 'dated-entry' | 'unknown' | 'bond' | 'death';

/** Every round 1 record kind built from `prepared` entries in M1. */
export type Round1RecordKind = RegistryRecordKind | SequenceRecordKind;

export const REGISTRY_RECORD_KINDS: readonly RegistryRecordKind[] = Object.freeze([
  'person',
  'household',
  'place',
  'community',
  'thing',
  'affair',
]);

export const SEQUENCE_RECORD_KINDS: readonly SequenceRecordKind[] = Object.freeze([
  'dated-entry',
  'unknown',
  'bond',
  'death',
]);

export const ROUND1_RECORD_KINDS: readonly Round1RecordKind[] = Object.freeze([
  ...REGISTRY_RECORD_KINDS,
  ...SEQUENCE_RECORD_KINDS,
]);

const REGISTRY_KIND_SET = new Set<string>(REGISTRY_RECORD_KINDS);
const SEQUENCE_KIND_SET = new Set<string>(SEQUENCE_RECORD_KINDS);

/**
 * A correction that withdrew a record from the reckoning going forward (Part 1, section 10).
 * `seq` is the correction's own entry: who may see the withdrawal is who may read that
 * correction (Part 1, sections 10 and 17, B10). For a bond, `stateBefore` keeps the state it
 * read as just before the correction, which a reader who can't read the correction still sees;
 * its absence on a voided bond means the bond had no state then, and such a reader sees none.
 */
export interface VoidMarker {
  readonly seq: number;
  readonly why: string;
  readonly stateBefore?: string;
}

/** One record in the computed view, preserving its origin, optional `known_to`, and any void marker. */
export interface RecordEntry {
  readonly kind: Round1RecordKind;
  readonly key: string;
  readonly seq: number;
  readonly record: { readonly [field: string]: Json };
  readonly known_to?: Json;
  readonly voided?: VoidMarker;
}

/** The computed view of all round 1 records in the book (plain Json, rebuildable to identical bytes). */
export interface RecordsView {
  readonly lastSeq: number;
  readonly people: { readonly [handle: string]: RecordEntry };
  readonly households: { readonly [handle: string]: RecordEntry };
  readonly places: { readonly [handle: string]: RecordEntry };
  readonly communities: { readonly [handle: string]: RecordEntry };
  readonly things: { readonly [handle: string]: RecordEntry };
  readonly affairs: { readonly [handle: string]: RecordEntry };
  readonly datedEntries: { readonly [id: string]: RecordEntry };
  readonly unknowns: { readonly [id: string]: RecordEntry };
  readonly bonds: { readonly [id: string]: RecordEntry };
  readonly deaths: { readonly [id: string]: RecordEntry };
}

export interface RecordsViewOptions {
  /** Compute the view as of this entry sequence number (ignoring entries with `seq > asOf`). */
  readonly asOf?: number;
  /** When supplied, validates every round 1 prepared record against its Part 1 schema. */
  readonly schemas?: SchemaSet;
}

/** Raised when the book contains an invalid or contradictory round 1 record entry. */
export class RecordViewError extends Error {
  readonly seq: number;
  readonly errors: readonly SchemaError[];
  constructor(seq: number, message: string, errors: readonly SchemaError[] = []) {
    super(`entry ${seq}: ${message}`);
    this.name = 'RecordViewError';
    this.seq = seq;
    this.errors = errors;
  }
}

export type BondState = 'offered' | 'conditional' | 'claimed' | 'voidable' | 'binding' | 'suspended' | 'ended';

export interface BondEvent {
  readonly seq: number;
  readonly what: string;
  readonly by?: number;
  readonly pledge?: string;
}

const BOND_ENDING_EVENTS = new Set<string>(['disowned', 'performed', 'ended-by-death', 'barred']);
const BOND_REPLACEMENT_EVENTS = new Set<string>(['commuted', 'substituted', 'assigned']);

/**
 * Computes a bond's state from its event history (Part 1, section 14; The Sheet Zero, sections 3 and 8).
 *
 * - A breach or denial never ends a bond.
 * - A stay suspends the bond until `stay-lifted`, which restores the pre-stay state.
 * - Commutation, substitution and assignment suspend the old bond under a replacement;
 *   `stay-lifted` never revives a bond suspended under a replacement.
 * - A `released` or `imposed` event carrying `pledge` acts on `security.pledge`, not on ending the bond.
 * - A `conditional` bond stays `conditional` until `condition-met` (or an ending/suspension).
 */
export function computeBondState(
  events: readonly BondEvent[],
  initialState?: BondState,
): BondState | undefined {
  let state: BondState | undefined = initialState === 'conditional' ? 'conditional' : undefined;
  let beforeStay: BondState = state ?? 'binding';
  let suspendedBy: 'stay' | 'replacement' | null = null;

  for (const event of events) {
    switch (event.what) {
      case 'offered':
        state = 'offered';
        suspendedBy = null;
        break;
      case 'claimed':
        state = 'claimed';
        suspendedBy = null;
        break;
      case 'voidable':
        state = 'voidable';
        suspendedBy = null;
        break;
      case 'struck':
        if (state !== 'conditional') {
          state = 'binding';
          suspendedBy = null;
        }
        break;
      case 'imposed':
        if (event.pledge === undefined) {
          if (state !== 'conditional') {
            state = 'binding';
            suspendedBy = null;
          }
        } else if (state === undefined) {
          state = 'binding';
          suspendedBy = null;
        }
        break;
      case 'condition-met':
      case 'owned':
      case 'ratified':
        state = 'binding';
        suspendedBy = null;
        break;
      case 'stayed':
        if (state !== 'suspended') {
          beforeStay = state ?? 'binding';
          state = 'suspended';
          suspendedBy = 'stay';
        }
        break;
      case 'stay-lifted':
        if (state === 'suspended' && suspendedBy === 'stay') {
          state = beforeStay;
          suspendedBy = null;
        }
        break;
      case 'released':
        if (event.pledge === undefined) {
          state = 'ended';
          suspendedBy = null;
        }
        break;
      case 'part-performed':
      case 'new-term':
      case 'denied':
      case 'breached':
        // None of these end or suspend a bond.
        break;
      default:
        if (BOND_REPLACEMENT_EVENTS.has(event.what)) {
          state = 'suspended';
          suspendedBy = 'replacement';
        } else if (BOND_ENDING_EVENTS.has(event.what)) {
          state = 'ended';
          suspendedBy = null;
        }
        break;
    }
  }

  return state ?? initialState;
}

/**
 * Computes `security.pledge` as the last imposed pledge not since released (Part 1, section 14; Part 9, A61).
 * If no pledge events exist, preserves `initialPledge`.
 */
export function computeBondSecurityPledge(
  events: readonly BondEvent[],
  initialPledge?: string,
): string | undefined {
  let sawPledgeEvent = false;
  const active: string[] = [];

  for (const event of events) {
    if (event.pledge === undefined) continue;
    if (event.what === 'imposed') {
      sawPledgeEvent = true;
      active.push(event.pledge);
    } else if (event.what === 'released') {
      sawPledgeEvent = true;
      const idx = active.lastIndexOf(event.pledge);
      if (idx !== -1) active.splice(idx, 1);
    }
  }

  if (!sawPledgeEvent) return initialPledge;
  return active.at(-1);
}

/** Returns the Part 1 schema URN for a round 1 record kind. */
export function recordSchemaId(kind: Round1RecordKind): string {
  return `urn:atra:zero:record:${kind}`;
}

function isStoredEntry(entry: StoredEntry | BookEntry): entry is StoredEntry {
  return 'text' in entry && typeof entry.text === 'string' && !('kind' in entry);
}

function decodeEntry(raw: StoredEntry | BookEntry): BookEntry {
  if (!isStoredEntry(raw)) return raw;
  let parsed: Json;
  try {
    parsed = readJson(raw.text);
  } catch {
    throw new RecordViewError(raw.seq, 'stored entry is not valid strict JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new RecordViewError(raw.seq, 'stored entry must be a JSON object');
  }
  const entry = parsed as unknown as BookEntry;
  if (entry.seq !== raw.seq) {
    throw new RecordViewError(raw.seq, `stored entry seq ${raw.seq} does not match envelope seq ${entry.seq}`);
  }
  return entry;
}

function isRecordObject(value: Json | undefined): value is { readonly [field: string]: Json } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneJson<T extends Json>(value: T): T {
  return readJson(canonicalJson(value)) as T;
}

function projectBondRecord(raw: { readonly [field: string]: Json }): { readonly [field: string]: Json } {
  const record: { [field: string]: Json } = cloneJson(raw);
  const events = Array.isArray(record.events) ? (record.events as unknown as readonly BondEvent[]) : [];
  const initialState = typeof record.state === 'string' ? (record.state as BondState) : undefined;
  const computedState = computeBondState(events, initialState);
  if (computedState !== undefined) {
    record.state = computedState;
  }

  const security = isRecordObject(record.security) ? { ...record.security } : undefined;
  const initialPledge = security !== undefined && typeof security.pledge === 'string' ? security.pledge : undefined;
  const computedPledge = computeBondSecurityPledge(events, initialPledge);
  if (computedPledge !== undefined) {
    record.security = { ...(security ?? {}), pledge: computedPledge };
  } else if (security !== undefined && 'pledge' in security) {
    delete security.pledge;
    if (Object.keys(security).length > 0) {
      record.security = security;
    } else {
      delete record.security;
    }
  }

  return record;
}

type KinRelation = 'parent' | 'child' | 'sibling' | 'spouse' | 'in-law' | 'cousin';

const KIN_INVERSE: Record<KinRelation, KinRelation> = {
  parent: 'child',
  child: 'parent',
  sibling: 'sibling',
  spouse: 'spouse',
  'in-law': 'in-law',
  cousin: 'cousin',
};

/**
 * The one contradiction Part 9, A62 names: a man registered as both parent and child of one
 * person. Every other pair of degrees may hold together (a man's sibling may also be his cousin
 * where two sisters married two brothers), so the registry refuses no other combination; longer
 * descent loops are the cycle check's.
 */
function contradicts(existing: KinRelation, added: KinRelation): boolean {
  return (existing === 'parent' && added === 'child') || (existing === 'child' && added === 'parent');
}

function isKinRelation(value: unknown): value is KinRelation {
  return typeof value === 'string' && Object.hasOwn(KIN_INVERSE, value);
}

/**
 * Closes and validates kin relations across the complete people registry (Part 1, section 14; Part 9, A62).
 *
 * - Completes each relation's inverse regardless of registration order.
 * - Refuses missing handles, self-kin, duplicate explicit claims, a person both parent and child
 *   of another, and descent cycles; any other pair of degrees between two people stands.
 * - Validates the closed person records against `record:person` when `schemas` is supplied.
 */
function closeAndValidateKin(
  people: Record<string, RecordEntry>,
  schemas?: SchemaSet,
): void {
  const handles = Object.keys(people).sort();
  if (handles.length === 0) return;

  // Map: personHandle -> Map<otherHandle, Set<KinRelation>>
  const relations = new Map<string, Map<string, Set<KinRelation>>>();
  const touched = new Set<string>();
  for (const handle of handles) {
    relations.set(handle, new Map());
  }

  const addRelation = (from: string, to: string, as: KinRelation, seq: number): void => {
    const byOther = relations.get(from)!;
    let set = byOther.get(to);
    if (set === undefined) {
      set = new Set();
      byOther.set(to, set);
    }
    for (const existing of set) {
      if (contradicts(existing, as)) {
        throw new RecordViewError(
          seq,
          `contradictory kin relation between "${from}" and "${to}": "${existing}" and "${as}" (Part 9, A62)`,
        );
      }
    }
    set.add(as);
    touched.add(from);
  };

  for (const handle of handles) {
    const entry = people[handle]!;
    const rawKin = entry.record.kin;
    if (rawKin === undefined) continue;
    if (!Array.isArray(rawKin)) {
      throw new RecordViewError(entry.seq, `person "${handle}" kin must be an array`);
    }
    const explicit = new Set<string>();
    for (const item of rawKin) {
      if (!isRecordObject(item) || typeof item.who !== 'string' || !isKinRelation(item.as)) {
        throw new RecordViewError(entry.seq, `person "${handle}" has an invalid kin entry`);
      }
      const { who, as } = item;
      if (who === handle) {
        throw new RecordViewError(entry.seq, `person "${handle}" cannot name self as kin "${as}" (Part 9, A62)`);
      }
      if (!Object.hasOwn(people, who)) {
        throw new RecordViewError(entry.seq, `person "${handle}" names unknown kin handle "${who}" (Part 9, A62)`);
      }
      const pairKey = `${who}\0${as}`;
      if (explicit.has(pairKey)) {
        throw new RecordViewError(entry.seq, `person "${handle}" has duplicate kin entry for "${who}" as "${as}" (Part 9, A62)`);
      }
      explicit.add(pairKey);
      addRelation(handle, who, as, entry.seq);
      addRelation(who, handle, KIN_INVERSE[as], entry.seq);
    }
  }

  // Detect any cycle in the closed parent relation (A -> B where B is A's parent).
  const color = new Map<string, 0 | 1 | 2>();
  for (const handle of handles) color.set(handle, 0);

  const visit = (node: string): void => {
    color.set(node, 1);
    const byOther = relations.get(node)!;
    for (const [other, set] of byOther) {
      if (!set.has('parent')) continue;
      const state = color.get(other)!;
      if (state === 1) {
        throw new RecordViewError(
          people[node]!.seq,
          `kin descent cycle involving "${node}" and "${other}" (Part 9, A62)`,
        );
      }
      if (state === 0) visit(other);
    }
    color.set(node, 2);
  };

  for (const handle of handles) {
    if (color.get(handle) === 0) visit(handle);
  }

  // Write the deterministically sorted closed kin lists back onto touched people and validate closed records.
  for (const handle of handles) {
    if (!touched.has(handle)) continue;
    const entry = people[handle]!;
    const byOther = relations.get(handle)!;
    const closedKin: { readonly who: string; readonly as: KinRelation }[] = [];
    for (const other of [...byOther.keys()].sort()) {
      for (const as of [...byOther.get(other)!].sort()) {
        closedKin.push({ who: other, as });
      }
    }
    const updatedRecord: { readonly [field: string]: Json } = {
      ...entry.record,
      kin: closedKin,
    };
    if (schemas !== undefined) {
      const verdict = schemas.validate(recordSchemaId('person'), updatedRecord);
      if (!verdict.valid) {
        throw new RecordViewError(
          entry.seq,
          `closed person "${handle}" failed ${recordSchemaId('person')}: ${verdict.errors.at(-1)?.error ?? 'invalid'}`,
          verdict.errors,
        );
      }
    }
    people[handle] = {
      ...entry,
      record: updatedRecord,
    };
  }
}

interface MutableBuckets {
  people: Record<string, RecordEntry>;
  households: Record<string, RecordEntry>;
  places: Record<string, RecordEntry>;
  communities: Record<string, RecordEntry>;
  things: Record<string, RecordEntry>;
  affairs: Record<string, RecordEntry>;
  datedEntries: Record<string, RecordEntry>;
  unknowns: Record<string, RecordEntry>;
  bonds: Record<string, RecordEntry>;
  deaths: Record<string, RecordEntry>;
}

function bucketFor(buckets: MutableBuckets, kind: Round1RecordKind): Record<string, RecordEntry> {
  switch (kind) {
    case 'person': return buckets.people;
    case 'household': return buckets.households;
    case 'place': return buckets.places;
    case 'community': return buckets.communities;
    case 'thing': return buckets.things;
    case 'affair': return buckets.affairs;
    case 'dated-entry': return buckets.datedEntries;
    case 'unknown': return buckets.unknowns;
    case 'bond': return buckets.bonds;
    case 'death': return buckets.deaths;
  }
}

/**
 * Computes the round 1 records view from the book's entries in sequence order.
 *
 * - Rebuilding from the same entries always produces the exact same canonical JSON bytes.
 * - Corrections with `does: "amend"` and `voids` mark matching records as voided from the
 *   correction's sequence number onward, keeping their record and history intact (Part 1, section 10).
 */
export function buildRecordsView(
  entries: Iterable<StoredEntry | BookEntry>,
  options: RecordsViewOptions = {},
): RecordsView {
  if (options.asOf !== undefined && (!Number.isSafeInteger(options.asOf) || options.asOf < 0)) {
    throw new RangeError(`asOf must be a non-negative safe integer, got ${options.asOf}`);
  }

  const buckets: MutableBuckets = {
    people: {},
    households: {},
    places: {},
    communities: {},
    things: {},
    affairs: {},
    datedEntries: {},
    unknowns: {},
    bonds: {},
    deaths: {},
  };

  // Campaign-wide index from key (handle or string id) -> kind, for O(1) void lookup and collision checks.
  const index = new Map<string, Round1RecordKind>();
  // Active (non-voided) death key per person handle: a person may have only one active death (Part 1, section 14).
  const activeDeathByPerson = new Map<string, string>();

  let lastSeq = 0;

  for (const raw of entries) {
    const entry = decodeEntry(raw);
    if (!Number.isSafeInteger(entry.seq) || entry.seq < 1) {
      throw new RecordViewError(entry.seq, 'entry sequence number must be a positive safe integer');
    }
    if (entry.seq <= lastSeq) {
      throw new RecordViewError(entry.seq, `entries must be in strictly increasing sequence order (after ${lastSeq})`);
    }
    if (options.asOf !== undefined && entry.seq > options.asOf) break;
    lastSeq = entry.seq;

    if (entry.kind === 'prepared') {
      const what = entry.payload.what;
      if (typeof what !== 'string') continue;
      if (!REGISTRY_KIND_SET.has(what) && !SEQUENCE_KIND_SET.has(what)) continue;
      const kind = what as Round1RecordKind;
      const rawRecord = entry.payload.record;
      if (!isRecordObject(rawRecord)) {
        throw new RecordViewError(entry.seq, `prepared ${kind} entry has no object record`);
      }

      if (options.schemas !== undefined) {
        const verdict = options.schemas.validate(recordSchemaId(kind), rawRecord);
        if (!verdict.valid) {
          throw new RecordViewError(
            entry.seq,
            `prepared ${kind} record failed ${recordSchemaId(kind)}: ${verdict.errors.at(-1)?.error ?? 'invalid'}`,
            verdict.errors,
          );
        }
      }

      let key: string;
      let projected: { readonly [field: string]: Json };

      if (REGISTRY_KIND_SET.has(kind)) {
        const handle = rawRecord.handle;
        if (typeof handle !== 'string' || handle.length === 0) {
          throw new RecordViewError(entry.seq, `prepared ${kind} record is missing a string handle`);
        }
        if (index.has(handle)) {
          throw new RecordViewError(entry.seq, `duplicate registration for handle "${handle}"`);
        }
        key = handle;
        projected = cloneJson(rawRecord);
      } else if (kind === 'dated-entry' || kind === 'unknown') {
        if (rawRecord.id !== undefined && rawRecord.id !== entry.seq) {
          throw new RecordViewError(entry.seq, `prepared ${kind} id ${String(rawRecord.id)} does not match entry seq ${entry.seq}`);
        }
        key = String(entry.seq);
        if (index.has(key)) {
          throw new RecordViewError(entry.seq, `duplicate record key "${key}"`);
        }
        projected = { ...cloneJson(rawRecord), id: entry.seq };
      } else if (kind === 'bond') {
        const id = rawRecord.id;
        if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
          throw new RecordViewError(entry.seq, 'prepared bond record is missing a valid integer id');
        }
        if (id !== entry.seq) {
          throw new RecordViewError(entry.seq, `prepared bond id ${id} does not match entry seq ${entry.seq}`);
        }
        key = String(id);
        if (index.has(key)) {
          throw new RecordViewError(entry.seq, `duplicate bond id "${key}"`);
        }
        projected = projectBondRecord(rawRecord);
      } else {
        // kind === 'death'
        const who = rawRecord.who;
        if (typeof who !== 'string' || who.length === 0) {
          throw new RecordViewError(entry.seq, 'prepared death record is missing a person handle "who"');
        }
        // Part 1, section 14 (Death and birth; section 22): a death as stored carries no `id`.
        if (Object.hasOwn(rawRecord, 'id')) {
          throw new RecordViewError(entry.seq, 'prepared death record must not carry an id (Part 1, section 22)');
        }
        if (activeDeathByPerson.has(who)) {
          throw new RecordViewError(entry.seq, `second death refused for person "${who}" (Part 1, section 14)`);
        }
        key = String(entry.seq);
        if (index.has(key)) {
          throw new RecordViewError(entry.seq, `duplicate death key "${key}"`);
        }
        activeDeathByPerson.set(who, key);
        // The view carries `id`, the sequence of the entry that first wrote the death.
        projected = { ...cloneJson(rawRecord), id: entry.seq };
      }

      const item: RecordEntry = {
        kind,
        key,
        seq: entry.seq,
        record: projected,
        ...(entry.payload.known_to !== undefined ? { known_to: cloneJson(entry.payload.known_to) } : {}),
      };
      bucketFor(buckets, kind)[key] = item;
      index.set(key, kind);
    } else if (entry.kind === 'correction') {
      if (entry.payload.does !== 'amend' || !Array.isArray(entry.payload.voids)) continue;
      for (const item of entry.payload.voids) {
        if (!isRecordObject(item)) continue;
        const target = item.record;
        const why = item.why;
        if (typeof target !== 'string' || typeof why !== 'string') continue;
        const kind = index.get(target);
        if (kind === undefined) continue;
        const bucket = bucketFor(buckets, kind);
        const existing = bucket[target];
        if (existing === undefined || existing.voided !== undefined) continue;
        const stateBefore = kind === 'bond' && typeof existing.record.state === 'string' ? existing.record.state : undefined;
        const updatedRecord =
          kind === 'bond'
            ? { ...existing.record, state: 'ended' as Json }
            : existing.record;
        bucket[target] = {
          ...existing,
          record: updatedRecord,
          voided: { seq: entry.seq, why, ...(stateBefore !== undefined ? { stateBefore } : {}) },
        };
        if (kind === 'death') {
          const who = existing.record.who;
          if (typeof who === 'string' && activeDeathByPerson.get(who) === target) {
            activeDeathByPerson.delete(who);
          }
        }
      }
    }
  }

  closeAndValidateKin(buckets.people, options.schemas);

  return {
    lastSeq,
    ...buckets,
  };
}

/**
 * Resolves the round 1 records view through `cache`, using the cached bytes only if
 * generation, lastSeq and release all match (Part 1, section 13; Part 8, section 9, step 4).
 */
export function cachedRecordsView(
  cache: ViewCache<RecordsView>,
  stamp: ViewStamp,
  entries: Iterable<StoredEntry | BookEntry>,
  options: RecordsViewOptions = {},
): ViewResolution<RecordsView> {
  if (options.asOf !== undefined) {
    if (!Number.isSafeInteger(options.asOf) || options.asOf < 0) {
      throw new RangeError(`asOf must be a non-negative safe integer, got ${options.asOf}`);
    }
    if (options.asOf !== stamp.lastSeq) {
      throw new RangeError(
        `records view asOf ${options.asOf} does not match view stamp lastSeq ${stamp.lastSeq}`,
      );
    }
  }
  const effectiveAsOf = options.asOf ?? stamp.lastSeq;
  return cache.resolve(stamp, () => {
    const view = buildRecordsView(entries, { ...options, asOf: effectiveAsOf });
    if (view.lastSeq !== stamp.lastSeq) {
      throw new RangeError(
        `view stamp lastSeq ${stamp.lastSeq} does not match rebuilt book head ${view.lastSeq}`,
      );
    }
    return view;
  });
}

/** Looks up any round 1 record by its handle (registry) or string id (sequence-identified). */
export function lookupRecord(view: RecordsView, key: string): RecordEntry | undefined {
  for (const bucket of [
    view.people,
    view.households,
    view.places,
    view.communities,
    view.things,
    view.affairs,
    view.datedEntries,
    view.unknowns,
    view.bonds,
    view.deaths,
  ]) {
    if (Object.hasOwn(bucket, key)) return bucket[key];
  }
  return undefined;
}

/** True while a record has not been voided by a correction. */
export function isRecordActive(entry: RecordEntry): boolean {
  return entry.voided === undefined;
}

/** Returns all non-voided records in a bucket, ordered deterministically by key. */
export function activeRecords(bucket: { readonly [key: string]: RecordEntry }): RecordEntry[] {
  return Object.keys(bucket)
    .sort()
    .map((key) => bucket[key]!)
    .filter(isRecordActive);
}

/**
 * The fields of a dated entry the generic record projection may give the narrator on its day:
 * who acts, when, and what he means to do (`prose`, sent on its day). Its options, their weights,
 * its branches and preconditions are the preparation the scheduler draws on; an option not drawn
 * and a weight never reach the narrator (Part 1, section 6), and the due stage and the drawn
 * outcome are built by the scheduler's `next` (Part 6, section 4; Parts 2 and 4), not here.
 */
const DATED_ENTRY_DELIVERED_FIELDS: ReadonlySet<string> = new Set(['id', 'kind', 'affair', 'when', 'who', 'prose']);
const DATED_ENTRY_DELIVERED_HELD: ReadonlySet<string> = new Set(['/prose']);

export interface RecordReadOptions extends Partial<FilterOptions> {
  /**
   * Whether the reader may read the correction entry at `seq` (Part 1, section 10), as
   * `canReadEntry` judges it against the book. A voided record's withdrawal reaches a
   * non-engine reader only through a correction he can read; without this predicate it
   * reaches none (Part 1, section 17, B10).
   */
  readonly canReadCorrection?: (seq: number) => boolean;
}

function heldDelivered(check: FilterOptions['deliverHeldToNarrator'], path: string): boolean {
  if (check === undefined || check === false) return false;
  if (check === true) return true;
  return check(path);
}

/**
 * The record as this reader sees it with respect to voiding: the effective record for the
 * engine and for a reader who can read the voiding correction; otherwise the record as it read
 * before the correction, since a correction tells nobody of anything he couldn't read himself.
 */
function recordAsVoidedFor(
  entry: RecordEntry,
  reader: Reader,
  canReadCorrection: ((seq: number) => boolean) | undefined,
): { readonly [field: string]: Json } {
  const voided = entry.voided;
  if (voided === undefined || reader.role === 'engine') return entry.record;
  if (canReadCorrection !== undefined && canReadCorrection(voided.seq)) return entry.record;
  if (entry.kind === 'bond') {
    // The correction set `state` to ended; restore what it read before, including no state at all.
    const { state: _ended, ...rest } = entry.record;
    return voided.stateBefore !== undefined ? { ...rest, state: voided.stateBefore } : rest;
  }
  return entry.record;
}

/**
 * Projects a round 1 record for a reader according to its Part 1 schema's `x-class`
 * and `x-held` annotations (Part 1, sections 6, 7 and 14; M1.8).
 * Prepared records default to `baseClass: 'sealed'`.
 */
export function recordForReader(
  entry: RecordEntry,
  reader: Reader,
  schemas: SchemaSet,
  options: RecordReadOptions = {},
): Json | undefined {
  let record = recordAsVoidedFor(entry, reader, options.canReadCorrection);
  let deliverHeld = options.deliverHeldToNarrator;
  // Part 6, section 4 and Part 1, sections 6 and 17 (B7): a dated entry is held until its day;
  // nothing of a future plan reaches the narrator (or a player) through the generic record projection,
  // and on its day the narrator is given only who, when and what he means to do.
  if (entry.kind === 'dated-entry') {
    if (reader.role === 'player') return undefined;
    if (reader.role === 'narrator') {
      if (!heldDelivered(deliverHeld, '')) return undefined;
      const gate = deliverHeld;
      record = Object.fromEntries(
        Object.entries(record).filter(([field]) => DATED_ENTRY_DELIVERED_FIELDS.has(field)),
      );
      deliverHeld = (path: string) => DATED_ENTRY_DELIVERED_HELD.has(path) && heldDelivered(gate, path);
    }
  }
  return filterBySchema(
    record,
    recordSchemaId(entry.kind),
    schemas,
    reader,
    {
      baseClass: options.baseClass ?? 'sealed',
      ...(options.closeOwner !== undefined ? { closeOwner: options.closeOwner } : {}),
      ...(options.opened !== undefined ? { opened: options.opened } : {}),
      ...(deliverHeld !== undefined ? { deliverHeldToNarrator: deliverHeld } : {}),
    },
  );
}
