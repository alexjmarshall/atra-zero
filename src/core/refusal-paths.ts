// What a request's payload is refused for, path by path (Part 8, section 5 and section 38): the
// JSON Pointers a schema refuses, once each, and section 38's order of pointers. Shared by the
// operations whose payload is checked in the ledger alone (a correction's, and a message's, an
// aside's and a session's opening).
//
// Every member name is taken from the payload and the schema themselves, never from the
// validator's prose: an instance location is decoded as the URI fragment it is (the validator
// percent-encodes each escaped token), a missing member is read from the schema's own `required`
// and the object it applies to, and a forbidden one from the `not` the schema holds at the error's
// location, following each `$ref` on the way. A value of the wrong type where an object was
// wanted is at fault itself, whatever else its schema's keywords say of it (M1.13b-r0-F1, F2).
import type { Json } from './canonical.ts';
import type { SchemaSet } from './schema.ts';

/** One refusal, in the shape of Part 6's refusals list. */
export interface Refusal {
  readonly code: string;
  readonly path: string;
  readonly stands_if: string;
}

/** The keywords whose failure is an assertion about a value, not a failure passed up from inside it. */
const ASSERTIONS: ReadonlySet<string> = new Set([
  'type', 'enum', 'const', 'pattern', 'minLength', 'maxLength', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum',
  'multipleOf', 'minItems', 'maxItems', 'uniqueItems', 'minProperties', 'maxProperties', 'format', 'contains', 'dependentRequired',
]);

/** The validator's fixed text for a value a `false` schema refuses (an extra member, say). */
const FALSE_SCHEMA = 'False boolean schema.';

const escapeToken = (name: string): string => name.replaceAll('~', '~0').replaceAll('/', '~1');
const unescapeToken = (t: string): string => t.replaceAll('~1', '/').replaceAll('~0', '~');

/** A JSON Pointer's member names and indices, decoded. */
export const pointerTokens = (pointer: string): readonly string[] =>
  (pointer === '' ? [] : pointer.slice(1).split('/').map(unescapeToken));

/** The JSON Pointer of these decoded tokens. */
export const pointerOf = (names: readonly string[]): string => names.map((n) => `/${escapeToken(n)}`).join('');

/** A validator location (`#/a%22b/0`) as the decoded tokens it names. */
function locationTokens(location: string): readonly string[] {
  const fragment = location.replace(/^#/, '');
  return fragment === '' ? [] : fragment.slice(1).split('/').map((t) => unescapeToken(decodeURIComponent(t)));
}

/** The value at these decoded tokens, or undefined. */
function valueAt(value: unknown, names: readonly string[]): unknown {
  let v = value;
  for (const n of names) {
    if (v === null || typeof v !== 'object' || !Object.hasOwn(v, n)) return undefined;
    v = (v as Record<string, unknown>)[n];
  }
  return v;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Section 38's order of JSON Pointers into `payload`: token by token from the left, an array's
 * index by its number and an object's member name by its UTF-16 code units, and a pointer before
 * any that extends it. Whether a token is an index is read from the payload, not the token.
 */
export function comparePointers(a: string, b: string, payload: unknown): number {
  const [x, y] = [pointerTokens(a), pointerTokens(b)];
  let container = payload;
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const [p, q] = [x[i]!, y[i]!];
    if (p !== q) {
      if (Array.isArray(container)) return Number(p) - Number(q);
      return p < q ? -1 : 1;
    }
    container = valueAt(container, [p]);
  }
  return x.length - y.length;
}

/** The schema node a validator's keyword location names, following each `$ref` it passes through. */
function schemaAt(schemas: SchemaSet, id: string, keywordLocation: string): unknown {
  let base = id;
  let node: unknown = schemas.schema(id);
  for (const t of locationTokens(keywordLocation)) {
    if (t === '$ref' && isObject(node) && typeof node.$ref === 'string') {
      const [target, fragment = ''] = node.$ref.split('#');
      if (target !== '') base = target!;
      node = valueAt(schemas.schema(base), locationTokens(`#${fragment}`));
    } else {
      node = node !== null && typeof node === 'object' ? (node as Record<string, unknown>)[t] : undefined;
    }
  }
  return node;
}

/** The member names a `required` list or an `anyOf` of them names; undefined if it is anything else. */
function requiredNames(node: unknown): readonly string[] | undefined {
  if (!isObject(node)) return undefined;
  const alternatives = Array.isArray(node.anyOf) ? node.anyOf : node.required !== undefined ? [node] : undefined;
  if (alternatives === undefined) return undefined;
  const names: string[] = [];
  for (const a of alternatives) {
    if (!isObject(a) || !Array.isArray(a.required) || !a.required.every((n) => typeof n === 'string')) return undefined;
    names.push(...(a.required as string[]));
  }
  return names;
}

/**
 * Each path a schema refuses in `payload`, once, in section 38's order: what is missing or wrong.
 * Never empty for a payload the schema refuses.
 */
export function schemaFaults(schemas: SchemaSet, id: string, payload: Json): readonly string[] {
  const verdict = schemas.validate(id, payload);
  if (verdict.valid) return [];
  const paths = new Set<string>();
  for (const e of verdict.errors) {
    const instance = locationTokens(e.instanceLocation);
    const at = pointerOf(instance);
    const held = valueAt(payload, instance);
    if (e.error === FALSE_SCHEMA) {
      // An extra member, or any value a `false` schema refuses: the value's own path.
      paths.add(at);
      continue;
    }
    const keyword = locationTokens(e.keywordLocation).at(-1) ?? '';
    if (keyword === 'required') {
      // A missing member's path is the member's, read from the schema and the object it applies to.
      const names = schemaAt(schemas, id, e.keywordLocation);
      if (!isObject(held) || !Array.isArray(names)) { paths.add(at); continue; }
      for (const n of names) if (typeof n === 'string' && !Object.hasOwn(held, n)) paths.add(pointerOf([...instance, n]));
    } else if (keyword === 'not') {
      // A field the instance mustn't carry (one another kind carries, a field of the narrator's turn in a
      // fact): each the `not` names that the instance holds. On a value that isn't an object, the value
      // itself is at fault (its type is wrong too, and says so at the same path).
      const names = requiredNames(schemaAt(schemas, id, e.keywordLocation));
      const found = isObject(held) && names !== undefined ? names.filter((n) => Object.hasOwn(held, n)) : [];
      if (found.length === 0) paths.add(at);
      for (const n of found) paths.add(pointerOf([...instance, n]));
    } else if (ASSERTIONS.has(keyword)) {
      paths.add(at);
    }
  }
  // A refused payload always names a fault: where nothing above found one, the deepest value refused.
  if (paths.size === 0) {
    const deepest = verdict.errors.map((e) => locationTokens(e.instanceLocation)).sort((p, q) => q.length - p.length)[0] ?? [];
    paths.add(pointerOf(deepest));
  }
  return [...paths].sort((a, b) => comparePointers(a, b, payload));
}
