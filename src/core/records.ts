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

/** A correction that withdrew a record from the reckoning going forward (Part 1, section 10). */
export interface VoidMarker {
  readonly seq: number;
  readonly why: string;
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
const BOND_SUSPENDING_EVENTS = new Set<string>(['stayed', 'commuted', 'substituted', 'assigned']);

/**
 * Computes a bond's state from its event history (Part 1, section 14; The Sheet Zero, section 3).
 *
 * - A breach or denial never ends a bond.
 * - Commutation, substitution and assignment suspend the old bond.
 * - A `released` or `imposed` event carrying `pledge` acts on `security.pledge`, not on ending the bond.
 * - A `conditional` bond stays `conditional` until `condition-met` (or an ending/suspension).
 */
export function computeBondState(
  events: readonly BondEvent[],
  initialState?: BondState,
): BondState | undefined {
  let state: BondState | undefined = initialState === 'conditional' ? 'conditional' : undefined;
  let beforeStay: BondState = state ?? 'binding';

  for (const event of events) {
    switch (event.what) {
      case 'offered':
        state = 'offered';
        break;
      case 'claimed':
        state = 'claimed';
        break;
      case 'voidable':
        state = 'voidable';
        break;
      case 'struck':
        if (state !== 'conditional') state = 'binding';
        break;
      case 'imposed':
        if (event.pledge === undefined) {
          if (state !== 'conditional') state = 'binding';
        } else if (state === undefined) {
          state = 'binding';
        }
        break;
      case 'condition-met':
      case 'owned':
      case 'ratified':
        state = 'binding';
        break;
      case 'stay-lifted':
        if (state === 'suspended') state = beforeStay;
        break;
      case 'released':
        if (event.pledge === undefined) state = 'ended';
        break;
      case 'part-performed':
      case 'new-term':
      case 'denied':
      case 'breached':
        // None of these end or suspend a bond.
        break;
      default:
        if (BOND_SUSPENDING_EVENTS.has(event.what)) {
          if (state !== undefined && state !== 'suspended') beforeStay = state;
          state = 'suspended';
        } else if (BOND_ENDING_EVENTS.has(event.what)) {
          state = 'ended';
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
        if (activeDeathByPerson.has(who)) {
          throw new RecordViewError(entry.seq, `second death refused for person "${who}" (Part 1, section 14)`);
        }
        key = String(entry.seq);
        if (index.has(key)) {
          throw new RecordViewError(entry.seq, `duplicate death key "${key}"`);
        }
        activeDeathByPerson.set(who, key);
        projected = cloneJson(rawRecord);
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
        bucket[target] = {
          ...existing,
          voided: { seq: entry.seq, why },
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
 * Projects a round 1 record for a reader according to its Part 1 schema's `x-class`
 * and `x-held` annotations (Part 1, sections 6, 7 and 14; M1.8).
 * Prepared records default to `baseClass: 'sealed'`.
 */
export function recordForReader(
  entry: RecordEntry,
  reader: Reader,
  schemas: SchemaSet,
  options: Partial<FilterOptions> = {},
): Json | undefined {
  return filterBySchema(
    entry.record,
    recordSchemaId(entry.kind),
    schemas,
    reader,
    {
      baseClass: options.baseClass ?? 'sealed',
      ...(options.closeOwner !== undefined ? { closeOwner: options.closeOwner } : {}),
      ...(options.opened !== undefined ? { opened: options.opened } : {}),
      ...(options.deliverHeldToNarrator !== undefined ? { deliverHeldToNarrator: options.deliverHeldToNarrator } : {}),
    },
  );
}
