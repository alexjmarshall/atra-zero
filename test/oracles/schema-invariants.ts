// P9-I1: independent schema dispatch for the actual book, ledger and held views.
// Authority: adopted Parts 1 §5, 2 §3, 3 §9, 4 §11, 5 dispatch, 6 §4/12,
// Part 9 §6 I1 and A69. No engine schema adapter or writer is called.
import { dereference, validate, type Schema } from '@cfworker/json-schema';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import { InvariantFailure } from './book-invariants.ts';
import { sampleExport } from './sample-vectors.ts';

type Fields = Readonly<Record<string, unknown>>;
const prefix = 'urn:atra:zero:';
const ID = 'P9-I1';
function demand(condition: unknown, message: string): asserts condition {
  if (!condition) throw new InvariantFailure(ID, message);
}
function object(value: unknown, label: string): Fields {
  demand(value !== null && typeof value === 'object' && !Array.isArray(value), label + ' is not an object');
  return value as Fields;
}
function parse(text: string, label: string): unknown {
  try { return JSON.parse(text); } catch { throw new InvariantFailure(ID, label + ' is not JSON'); }
}

/** Read the independently exported Python checker's schemas, not the engine's
 * SchemaSet, writer dispatch, cached validator verdict or a clean engine run.
 * The library is shared, but the schema source and routing are independent;
 * the test suite checks its verdicts against every exported Python sample.
 */
export class SchemaInvariant {
  readonly #schemas: Record<string, Schema>;
  readonly #lookup: Record<string, Schema | boolean> = Object.create(null) as Record<string, Schema | boolean>;
  constructor() {
    this.#schemas = JSON.parse(JSON.stringify(sampleExport.schemas)) as Record<string, Schema>;
    for (const [id, schema] of Object.entries(this.#schemas)) {
      demand(schema.$id === id, 'schema identity differs: ' + id);
      dereference(schema, this.#lookup);
    }
  }
  validate(id: string, value: unknown): { readonly valid: boolean } {
    demand(Object.hasOwn(this.#schemas, id), 'missing schema ' + id);
    return validate(value, this.#schemas[id]!, '2020-12', this.#lookup, false);
  }
  check(name: string, value: unknown, label: string): void {
    demand(this.validate(prefix + name, value).valid, label + ' fails ' + name);
  }
}

// Exact world rows, transcribed from Parts 3 §9, 4 §11, 5 dispatch and 6 §12.
// Repeated aliases in Part 4 point to Part 3, not a fallback schema name.
const world: Readonly<Record<string, string>> = Object.freeze({
  'fight-step': 'episode:fight:step', 'fight-joined': 'episode:fight:joined',
  'fight-seal': 'episode:fight:seal', 'fight-exchange': 'episode:fight:exchange',
  'fight-act': 'episode:fight:act', wound: 'episode:wound', 'wound-course': 'episode:wound-course',
  death: 'record:death', 'fight-nerve': 'episode:fight:nerve', 'fight-bid': 'episode:fight:bid',
  'peace-cried': 'episode:fight:peace-cried', 'fight-raised': 'episode:fight:raised',
  written: 'episode:written', cue: 'interface:cue', 'fight-stop': 'episode:fight:stop',
  'fight-to-heart': 'episode:fight:to-heart', 'fight-ended': 'episode:fight:ended',
  'care-plan': 'episode:care-plan', 'care-done': 'episode:care-done',
  'question-session': 'episode:question-session', ratification: 'episode:ratification',
  reservation: 'record:reservation', 'carried-move': 'episode:carried-move',
  'carried-left': 'episode:carried-left', 'carried-arrived': 'episode:carried-arrived',
  span: 'scheduler:span', due: 'scheduler:due', prevented: 'scheduler:prevented',
  lapsed: 'scheduler:lapsed', unknown: 'scheduler:unknown', landing: 'scheduler:landing',
  night: 'scheduler:night', envelope: 'scheduler:envelope', weather: 'record:weather',
  turn: 'scheduler:turn', row: 'scheduler:row', roll: 'scheduler:roll', body: 'scheduler:body',
  stroke: 'scheduler:stroke', trial: 'scheduler:trial', pass: 'scheduler:pass', account: 'record:account',
  set: 'preparer:set', answered: 'preparer:answered', divergence: 'preparer:divergence',
  session: 'knowledge:session', memory: 'knowledge:memory',
});
const verbs = ['heart', 'ask', 'choose', 'roll', 'enter', 'next', 'speech', 'post'] as const;
const ordinary = new Map<string, readonly string[]>();
function register(verb: string, parts: readonly string[], ns = 'interface:' + verb): void {
  for (const part of parts) ordinary.set(verb + ':' + part, [ns + ':' + part]);
}
register('heart', ['result', 'seen']);
register('ask', ['price', 'begun', 'finding', 'court', 'response', 'reply', 'reach', 'weather', 'devotion', 'confession']);
ordinary.set('ask:ruling', ['record:ruling']);
register('choose', ['drawn', 'options', 'prevented']);
register('roll', ['line', 'outcome']);
ordinary.set('roll:follows', ['interface:follows']);
ordinary.set('roll:price', ['interface:ask:price']);
register('enter', ['written', 'needs', 'drawn']);
register('next', ['block', 'stop', 'span', 'search-ends', 'night', 'gift']);
register('speech', ['placed']);
for (const verb of verbs.filter(v => v !== 'post')) {
  ordinary.set(verb + ':need', ['interface:need']);
  ordinary.set(verb + ':cue', ['interface:cue']);
  ordinary.set(verb + ':registered', ['record:person', 'record:place', 'record:thing']);
  ordinary.set(verb + ':chosen-ladder', ['episode:chosen-ladder']);
}
// Part 3 §9's episode parts, plus heart when carried in or into a fight
// (Part 2 §3, Part 9 A60). Whether the call authorises such a part is a
// behavioural obligation; this is only the schema dispatch.
const episodeReturns = [
  [['roll', 'enter'], 'opened', 'episode:fight:opened'],
  [['roll', 'enter'], 'stop-need', 'interface:stop-need'],
  [['roll'], 'joined', 'episode:fight:joined'],
  [['enter'], 'care-plan', 'episode:care-plan'],
  [['enter'], 'line', 'interface:roll:line'],
  [['ask'], 'soul', 'episode:confession-soul'],
  [['ask', 'next'], 'written', 'episode:written'],
  [['ask'], 'propositions', 'episode:proposition'],
  [['ask'], 'case-draw', 'episode:case-draw'],
  [['ask'], 'release', 'episode:release'],
  [['next'], 'fight closed', 'episode:fight:closed'],
  [['next'], 'picks', 'episode:fight:picks'],
] as const;
for (const [owners, part, schema] of episodeReturns) {
  for (const verb of [...owners, 'heart']) ordinary.set(verb + ':' + part, [schema]);
}

/** Validate the actual stored entry's envelope and the explicit outer payload
 * before accepting a typed nested payload. No unknown-kind fallback.
 */
function entryOuter(oracle: SchemaInvariant, value: unknown, label: string): Fields {
  oracle.check('book:entry', value, label);
  const e = object(value, label);
  demand(typeof e.kind === 'string', label + ' missing kind');
  oracle.check('book:payload:' + e.kind, e.payload, label + ' payload');
  return e;
}
function lawfulRefusalPair(entries: readonly Fields[], index: number, e: Fields, payload: Fields): boolean {
  if (entries.length !== 2 || index !== 0 || e.batch !== e.seq) return false;
  const next = entries[1]!;
  const p = object(next.payload, 'refusal payload');
  const a = object(next.audience, 'refusal audience');
  return next.kind === 'return' && next.writer === 'engine' && next.class === 'sealed' &&
    a.none === true && next.batch === e.batch && next.seq === Number(e.seq) + 1 &&
    next.request === undefined && p.verb === payload.verb && p.part === 'refused';
}
function entryDispatch(oracle: SchemaInvariant, entries: readonly Fields[], index: number): void {
  const e = entries[index]!, p = object(e.payload, 'entry payload');
  const label = 'entry ' + String(e.seq);
  if (e.kind === 'call') {
    // Part 9 I1: a malformed submitted call may be recorded with its lawful
    // refusal, never in a successful or mixed batch. Outer schemas still hold.
    const valid = oracle.validate(prefix + 'interface:' + String(p.verb) + ':call', p.fields).valid;
    demand(valid || lawfulRefusalPair(entries, index, e, p), label + ' malformed call without its lawful refusal');
  } else if (e.kind === 'return') {
    if (p.part === 'refused') {
      oracle.check('book:refusal', p.refused, label + ' refusal');
      // The payload schema already enforces empty fields, no refusal on other parts.
      return;
    }
    const key = String(p.verb) + ':' + String(p.part);
    const schemas = ordinary.get(key);
    demand(schemas !== undefined, label + ' missing return dispatch ' + key);
    demand(schemas.some(id => oracle.validate(prefix + id, p.fields).valid),
      label + ' return fields fail ' + schemas.join(' or '));
  } else if (e.kind === 'world') {
    const what = String(p.what);
    demand(Object.hasOwn(world, what), label + ' missing world dispatch ' + what);
    oracle.check(world[what]!, p.fields, label + ' world fields');
    // Adopted A22: death id is computed for the held view, never written.
    if (what === 'death') demand(!Object.hasOwn(object(p.fields, label), 'id'), label + ' death id supplied by writer');
  } else if (e.kind === 'prepared') {
    // Part 6's explicit discriminated record schema. Do not pass envelope-only
    // warrant/inputs/salt, but preserve the actual presence/absence of known_to.
    const item = { what: p.what, record: p.record,
      ...(Object.hasOwn(p, 'known_to') ? { known_to: p.known_to } : {}) };
    oracle.check('preparer:item', item, label + ' prepared record');
  }
}

/** Stored schema dispatch needs no held-view expectation. Do not pretend an
 * empty view map is evidence of the engine's held state. */
export function checkStoredSchemas(oracle: SchemaInvariant, commits: readonly StoredCommit[], label: string): void {
  for (const [i, c] of commits.entries()) {
    demand(c.commit === i + 1, 'nonconsecutive commit prefix at ' + label);
    const entries = c.entries.map(stored => entryOuter(oracle, parse(stored.text, 'entry ' + stored.seq), 'entry ' + stored.seq));
    for (const [j] of entries.entries()) entryDispatch(oracle, entries, j);
    for (const [j, record] of c.records.entries()) oracle.check('crash:record', parse(record.text, 'ledger record'), 'ledger record ' + c.commit + ':' + j);
  }
}

/** One durable branch prefix; an integration observation contains the actual
 * held record values, not rebuilt or schema-filtered values. */
export interface SchemaBoundary {
  readonly id: string;
  readonly commits: readonly StoredCommit[];
  readonly views: Readonly<Record<string, unknown>>;
}
export interface SchemaBoundaryObligation {
  readonly id: string;
  readonly commit: number;
  /** Independent inventory: stable view key -> full adopted schema ID. */
  readonly views: Readonly<Record<string, string>>;
}
export function checkSchemaBoundary(oracle: SchemaInvariant, actual: SchemaBoundary, expected: SchemaBoundaryObligation): void {
  demand(actual.id === expected.id && actual.commits.length === expected.commit, 'wrong boundary identity or prefix: ' + expected.id);
  checkStoredSchemas(oracle, actual.commits, expected.id);
  const keys = Object.keys(expected.views).sort();
  demand(JSON.stringify(Object.keys(actual.views).sort()) === JSON.stringify(keys), 'missing or extraneous held view at ' + expected.id);
  for (const key of keys) {
    const schema = expected.views[key]!;
    // View type is supplied by the independent script, never by the value.
    demand(schema.startsWith(prefix + 'record:') || schema.startsWith(prefix + 'knowledge:') ||
      schema.startsWith(prefix + 'episode:') || schema.startsWith(prefix + 'scheduler:'),
      'unrecognised held view schema for ' + key);
    const value = actual.views[key];
    demand(oracle.validate(schema, value).valid, 'held view ' + key + ' fails ' + schema);
    if (schema === prefix + 'record:death') {
      demand(Number.isSafeInteger(object(value, key).id), 'held death view missing computed id');
    }
  }
}

/** The independent schedule names each boundary and restart (including repeat
 * observations at the same commit). finalCommit is the observed durable head
 * of this branch, not inferred from the provided observation list. A restored
 * branch gets its own history; also check the branch it replaced.
 */
export function checkSchemaHistory(oracle: SchemaInvariant, finalCommit: number,
  actual: readonly SchemaBoundary[], expected: readonly SchemaBoundaryObligation[]): void {
  demand(Number.isSafeInteger(finalCommit) && finalCommit >= 0, 'invalid branch head');
  demand(actual.length === expected.length, 'missing or extraneous boundary/restart observation');
  const ids = new Set<string>(), seen = new Set<number>();
  let prior = 0;
  for (const [i, obligation] of expected.entries()) {
    demand(!ids.has(obligation.id) && obligation.commit >= prior && obligation.commit <= finalCommit,
      'duplicate or unordered boundary obligation');
    ids.add(obligation.id); seen.add(obligation.commit); prior = obligation.commit;
    checkSchemaBoundary(oracle, actual[i]!, obligation);
  }
  for (let commit = 0; commit <= finalCommit; commit++) {
    demand(seen.has(commit), 'missing boundary at commit ' + commit);
  }
}
