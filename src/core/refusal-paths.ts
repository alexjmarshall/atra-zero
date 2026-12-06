// What a request's payload is refused for, path by path (Part 8, section 5 and section 38): the
// JSON Pointers a schema refuses, once each, and section 38's order of pointers. Shared by the
// operations whose payload is checked in the ledger alone (a correction's, and a message's, an
// aside's and a session's opening).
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

const escapeToken = (name: string): string => name.replaceAll('~', '~0').replaceAll('/', '~1');
const tokens = (pointer: string): readonly string[] => (pointer === '' ? [] : pointer.slice(1).split('/'));

/**
 * Section 38's order of JSON Pointers: token by token from the left, an array index by its number
 * and a member name by its UTF-16 code units, and a pointer before any that extends it.
 */
export function comparePointers(a: string, b: string): number {
  const [x, y] = [tokens(a), tokens(b)];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const [p, q] = [x[i]!, y[i]!];
    if (p === q) continue;
    if (/^(0|[1-9][0-9]*)$/.test(p) && /^(0|[1-9][0-9]*)$/.test(q)) return Number(p) - Number(q);
    return p < q ? -1 : 1;
  }
  return x.length - y.length;
}

const unescapeToken = (t: string): string => t.replaceAll('~1', '/').replaceAll('~0', '~');

/** The value at a JSON Pointer, or undefined. */
function at(value: unknown, pointer: string): unknown {
  let v = value;
  for (const t of tokens(pointer)) {
    if (v === null || typeof v !== 'object') return undefined;
    v = (v as Record<string, unknown>)[unescapeToken(t)];
  }
  return v;
}

/**
 * The fields a failed `not` forbids that the instance holds: its subschema, found by the error's
 * keyword location in the schema, must be a `required` or an `anyOf` of them. Anything else is
 * unreadable, and throws rather than refusing without a path.
 */
function forbidden(schemas: SchemaSet, id: string, keywordLocation: string, instance: string, payload: Json): readonly string[] {
  const not = at(schemas.schema(id), keywordLocation.replace(/^#/, '')) as { required?: unknown; anyOf?: unknown } | undefined;
  const alternatives = not === undefined ? undefined : Array.isArray(not.anyOf) ? not.anyOf : not.required !== undefined ? [not] : undefined;
  const readable = alternatives?.every((a: { required?: unknown }) => Array.isArray(a?.required) && a.required.every((n) => typeof n === 'string'));
  if (alternatives === undefined || !readable) throw new RangeError(`unreadable "not" at ${keywordLocation}`);
  const names = alternatives.flatMap((a: { required?: unknown }) => a.required as string[]);
  const held = at(payload, instance);
  if (held === null || typeof held !== 'object') throw new RangeError(`"not" at ${keywordLocation} on a non-object`);
  const found = names.filter((n) => Object.hasOwn(held, n));
  if (found.length === 0) throw new RangeError(`"not" at ${keywordLocation} names no field the instance holds`);
  return found;
}

/** Each path a schema refuses in `payload`, once, in section 38's order: what is missing or wrong. */
export function schemaFaults(schemas: SchemaSet, id: string, payload: Json): readonly string[] {
  const verdict = schemas.validate(id, payload);
  if (verdict.valid) return [];
  const paths = new Set<string>();
  for (const e of verdict.errors) {
    const at = e.instanceLocation.replace(/^#/, '');
    const keyword = e.keywordLocation.split('/').at(-1) ?? '';
    const named = /property "((?:[^"\\]|\\.)*)"/i.exec(e.error)?.[1];
    if (keyword === 'required' || keyword === 'additionalProperties') {
      // A missing member's path is the member's; an extra member's is its own.
      if (named === undefined) throw new RangeError(`unreadable schema error: ${e.error}`);
      paths.add(`${at}/${escapeToken(named)}`);
    } else if (ASSERTIONS.has(keyword)) {
      paths.add(at);
    } else if (keyword === 'not') {
      // A field the instance mustn't carry (one another kind carries, a field of the narrator's turn in a
      // fact): each field the `not` names by `required` that the instance holds is at fault.
      for (const name of forbidden(schemas, id, e.keywordLocation, at, payload)) paths.add(`${at}/${escapeToken(name)}`);
    }
  }
  return [...paths].sort(comparePointers);
}
