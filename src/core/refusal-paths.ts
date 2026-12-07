// What a request's payload is refused for, path by path: Part 8, section 5's check 1, as
// *Which paths a schema fault names* gives its paths (section 43, adopted at atra-rpg 8379b3d), in
// section 38's order. Shared by the operations whose payload is checked in the ledger alone (a
// correction's, and a message's, an aside's and a session's opening).
//
// Whether a payload is refused is the validator's (`SchemaSet.validate`); which paths it names is
// read here by walking the schema over the payload, keyword by keyword, never from the validator's
// errors or prose (M1.13b-r0-F1, F2). The rules, as section 5 gives them:
// - a member missing, at its own path; a member the schema forbids (one it doesn't list, a branch's
//   `false`, one a `not` names, one whose name it refuses), at its own path; any other fault of a
//   value, at the value's path;
// - a value that isn't an object where one is asked for, once, at its own path, its members' rules unread;
// - alternatives of presence (an `anyOf` or `oneOf` each of whose alternatives only requires members)
//   that an object meets none of: each member any alternative requires that it lacks;
// - a conditional whose `if` tests the value of members its schema requires, without requiring them
//   itself, applies, `then` or `else`, only when they are present; any other is read as written;
// - alternatives of value that a value meets none of (or more than one of a `oneOf`'s): once, at the
//   value's own path.
// It reads the keywords the request schemas use; one it doesn't know is refused loudly at construction
// of the paths, not silently passed.
import type { Json } from './canonical.ts';
import type { SchemaSet } from './schema.ts';

/** One refusal, in the shape of Part 6's refusals list. */
export interface Refusal {
  readonly code: string;
  readonly path: string;
  readonly stands_if: string;
}

/** A path's tokens: an array's index as a number, an object's member as its name. */
type Token = string | number;
type Path = readonly Token[];

/** Keywords that only annotate, and keywords a walk reads where it reads their parent. */
const IGNORED: ReadonlySet<string> = new Set([
  '$schema', '$id', '$defs', '$comment', 'title', 'description', 'default', 'examples', 'then', 'else',
]);

/** The keywords this walk reads. A schema using any other is refused (it would be read wrongly otherwise). */
const READ: ReadonlySet<string> = new Set([
  '$ref', 'type', 'enum', 'const', 'pattern', 'minLength', 'maxLength', 'minimum', 'maximum', 'exclusiveMinimum',
  'exclusiveMaximum', 'multipleOf', 'minItems', 'maxItems', 'uniqueItems', 'items', 'properties', 'additionalProperties',
  'required', 'propertyNames', 'dependentRequired', 'minProperties', 'maxProperties', 'allOf', 'anyOf', 'oneOf', 'not', 'if',
]);

const isObject = (v: unknown): v is Readonly<Record<string, unknown>> => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o: Readonly<Record<string, unknown>>, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** JSON's equality, as `const`, `enum` and `uniqueItems` compare. */
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => equal(x, b[i]));
  if (isObject(a) && isObject(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => has(b, k) && equal(a[k], b[k]));
  }
  return false;
}

function typeOk(type: string, v: unknown): boolean {
  switch (type) {
    case 'object': return isObject(v);
    case 'array': return Array.isArray(v);
    case 'string': return typeof v === 'string';
    case 'boolean': return typeof v === 'boolean';
    case 'null': return v === null;
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'integer': return typeof v === 'number' && Number.isInteger(v);
    default: throw new RangeError(`schema type ${type}`);
  }
}

/** A string's length in code points, as JSON Schema counts it. */
const codePoints = (s: string): number => [...s].length;

/** Alternatives of presence: each alternative only requires members. */
function presence(alternatives: readonly unknown[]): alternatives is readonly { readonly required: readonly string[] }[] {
  return alternatives.every((a) => isObject(a) && Object.keys(a).length === 1 && Array.isArray(a.required));
}

class Walk {
  readonly #schemas: SchemaSet;
  constructor(schemas: SchemaSet) {
    this.#schemas = schemas;
  }

  /** The schema a `$ref` names, read from `base` where it names no document. */
  resolve(ref: string, base: string): { readonly node: unknown; readonly base: string } {
    const [doc = '', fragment = ''] = ref.split('#');
    const id = doc === '' ? base : doc;
    let node: unknown = this.#schemas.schema(id);
    if (node === undefined) throw new RangeError(`$ref ${ref}: no schema ${id}`);
    const pointer = decodeURIComponent(fragment);
    for (const t of pointer === '' ? [] : pointer.slice(1).split('/')) {
      const name = t.replaceAll('~1', '/').replaceAll('~0', '~');
      node = Array.isArray(node) ? node[Number(name)] : isObject(node) ? node[name] : undefined;
      if (node === undefined) throw new RangeError(`$ref ${ref}: nothing at ${pointer}`);
    }
    return { node, base: id };
  }

  /** Whether `v` meets `node`. */
  meets(node: unknown, v: unknown, base: string, required: ReadonlySet<string> = new Set()): boolean {
    return this.faults(node, v, base, [], required).length === 0;
  }

  /**
   * The paths `node` refuses in `v` (at `path`), by section 5's rules. `required` holds the members the
   * schema requires of this same value from an enclosing node (through `allOf`, `anyOf`, `oneOf`, `then`
   * and `else`), which decide whether a conditional keys on a required member.
   */
  faults(node: unknown, v: unknown, base: string, path: Path, required: ReadonlySet<string> = new Set()): Path[] {
    if (node === true) return [];
    if (node === false) return [path];
    if (!isObject(node)) throw new RangeError(`not a schema at ${JSON.stringify(path)}`);
    for (const k of Object.keys(node)) {
      if (!READ.has(k) && !IGNORED.has(k) && !k.startsWith('x-') && !k.startsWith('__')) throw new RangeError(`schema keyword ${k} isn't read`);
    }
    const out: Path[] = [];
    // A value of the wrong type is at fault as a whole, and no other rule of this node is read of it.
    if (node.type !== undefined) {
      const types = Array.isArray(node.type) ? (node.type as string[]) : [node.type as string];
      if (!types.some((t) => typeOk(t, v))) return [path];
    }
    if (node.$ref !== undefined) {
      const r = this.resolve(node.$ref as string, base);
      out.push(...this.faults(r.node, v, r.base, path));
    }
    const own = new Set([...required, ...(Array.isArray(node.required) ? (node.required as string[]) : [])]);
    // Assertions about the value itself: at its own path.
    if (node.enum !== undefined && !(node.enum as unknown[]).some((e) => equal(e, v))) out.push(path);
    if (has(node, 'const') && !equal(node.const, v)) out.push(path);
    if (typeof v === 'string') {
      if (node.pattern !== undefined && !new RegExp(node.pattern as string, 'u').test(v)) out.push(path);
      if (node.minLength !== undefined && codePoints(v) < (node.minLength as number)) out.push(path);
      if (node.maxLength !== undefined && codePoints(v) > (node.maxLength as number)) out.push(path);
    }
    if (typeof v === 'number') {
      if (node.minimum !== undefined && v < (node.minimum as number)) out.push(path);
      if (node.maximum !== undefined && v > (node.maximum as number)) out.push(path);
      if (node.exclusiveMinimum !== undefined && v <= (node.exclusiveMinimum as number)) out.push(path);
      if (node.exclusiveMaximum !== undefined && v >= (node.exclusiveMaximum as number)) out.push(path);
      if (node.multipleOf !== undefined && !Number.isInteger(v / (node.multipleOf as number))) out.push(path);
    }
    if (Array.isArray(v)) {
      if (node.minItems !== undefined && v.length < (node.minItems as number)) out.push(path);
      if (node.maxItems !== undefined && v.length > (node.maxItems as number)) out.push(path);
      if (node.uniqueItems === true && v.some((x, i) => v.findIndex((y) => equal(x, y)) !== i)) out.push(path);
      if (node.items !== undefined) v.forEach((x, i) => out.push(...this.faults(node.items, x, base, [...path, i])));
    }
    if (isObject(v)) {
      const names = Object.keys(v);
      if (node.minProperties !== undefined && names.length < (node.minProperties as number)) out.push(path);
      if (node.maxProperties !== undefined && names.length > (node.maxProperties as number)) out.push(path);
      // A member missing: its own path.
      for (const m of (node.required as string[] | undefined) ?? []) if (!has(v, m)) out.push([...path, m]);
      for (const [k, ms] of Object.entries((node.dependentRequired as Record<string, string[]> | undefined) ?? {})) {
        if (has(v, k)) for (const m of ms) if (!has(v, m)) out.push([...path, m]);
      }
      const props = (node.properties as Record<string, unknown> | undefined) ?? {};
      for (const m of names) {
        if (has(props, m)) out.push(...this.faults(props[m], v[m], base, [...path, m]));
        else if (node.additionalProperties !== undefined) out.push(...this.faults(node.additionalProperties, v[m], base, [...path, m]));
        // A member whose name the schema refuses: the member's path.
        if (node.propertyNames !== undefined && !this.meets(node.propertyNames, m, base)) out.push([...path, m]);
      }
    }
    for (const sub of (node.allOf as unknown[] | undefined) ?? []) out.push(...this.faults(sub, v, base, path, own));
    for (const k of ['anyOf', 'oneOf'] as const) {
      const alternatives = node[k] as unknown[] | undefined;
      if (alternatives === undefined) continue;
      const met = alternatives.filter((a) => this.meets(a, v, base, own)).length;
      if (k === 'anyOf' ? met > 0 : met === 1) continue;
      if (met === 0 && isObject(v) && presence(alternatives)) {
        // Alternatives of presence, none met: each member any alternative requires that the object lacks.
        for (const a of alternatives) for (const m of a.required) if (!has(v, m)) out.push([...path, m]);
      } else {
        out.push(path); // alternatives of value: once, at the value's own path
      }
    }
    if (node.not !== undefined && this.meets(node.not, v, base)) {
      const n = node.not;
      const named = isObject(v) && isObject(n) && Array.isArray(n.anyOf) && presence(n.anyOf as unknown[])
        ? (n.anyOf as { required: string[] }[]).flatMap((a) => a.required).filter((m) => has(v, m))
        : isObject(v) && isObject(n) && Object.keys(n).length === 1 && Array.isArray(n.required) ? (n.required as string[]) : [];
      // Members forbidden by name, each at its own path; any other `not`, the value's.
      if (named.length > 0) for (const m of named) out.push([...path, m]);
      else out.push(path);
    }
    if (node.if !== undefined) {
      const cond = node.if;
      const keyed = isObject(cond) && !has(cond, 'required') && isObject(cond.properties) ? Object.keys(cond.properties) : [];
      const onRequired = keyed.length > 0 && keyed.every((m) => own.has(m));
      // A conditional on required members that doesn't require them applies only when they are present.
      const applies = !(onRequired && isObject(v) && keyed.some((m) => !has(v, m)));
      if (applies) {
        const branch = this.meets(cond, v, base) ? node.then : node.else;
        if (branch !== undefined) out.push(...this.faults(branch, v, base, path, own));
      }
    }
    return out;
  }
}

/** Section 38's order of two paths: token by token, an index by its number, a name by its UTF-16 code units, a prefix first. */
function comparePaths(a: Path, b: Path): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const [p, q] = [a[i]!, b[i]!];
    if (p === q) continue;
    if (typeof p === 'number' && typeof q === 'number') return p - q;
    if (typeof p === 'number') return -1;
    if (typeof q === 'number') return 1;
    return p < q ? -1 : 1; // JavaScript compares strings by UTF-16 code units
  }
  return a.length - b.length;
}

const escapeToken = (t: Token): string => (typeof t === 'number' ? String(t) : t.replaceAll('~', '~0').replaceAll('/', '~1'));
const pointerOf = (path: Path): string => path.map((t) => `/${escapeToken(t)}`).join('');

/** A JSON Pointer's tokens, each an index where `payload` holds an array there, else a member name. */
function pathOf(pointer: string, payload: unknown): Path {
  const out: Token[] = [];
  let at: unknown = payload;
  for (const raw of pointer === '' ? [] : pointer.slice(1).split('/')) {
    const name = raw.replaceAll('~1', '/').replaceAll('~0', '~');
    if (Array.isArray(at) && /^(0|[1-9][0-9]*)$/.test(name)) {
      out.push(Number(name));
      at = at[Number(name)];
    } else {
      out.push(name);
      at = isObject(at) && has(at, name) ? at[name] : undefined;
    }
  }
  return out;
}

/** Section 38's order of two JSON Pointers into `payload` (for the later checks' paths, too). */
export function comparePointers(a: string, b: string, payload: unknown): number {
  return comparePaths(pathOf(a, payload), pathOf(b, payload));
}

/**
 * Each path the schema `id` refuses in `payload`, once, in section 38's order; none if the validator
 * accepts it. Never empty for a payload the validator refuses: were the walk ever to find nothing
 * there, the payload's own path is named, so the request is still refused (and the tests fail).
 */
export function schemaFaults(schemas: SchemaSet, id: string, payload: Json): readonly string[] {
  if (schemas.validate(id, payload).valid) return [];
  const root = schemas.schema(id);
  if (root === undefined) throw new RangeError(`no schema ${id}`);
  const paths = new Walk(schemas).faults(root, payload, id, []);
  const unique = new Map(paths.map((p) => [pointerOf(p), p]));
  if (unique.size === 0) return [''];
  return [...unique.values()].sort(comparePaths).map(pointerOf);
}

/** The walk's own verdict, for tests to hold against the validator's. */
export function walkMeets(schemas: SchemaSet, id: string, payload: Json): boolean {
  const root = schemas.schema(id);
  if (root === undefined) throw new RangeError(`no schema ${id}`);
  return new Walk(schemas).meets(root, payload, id);
}
