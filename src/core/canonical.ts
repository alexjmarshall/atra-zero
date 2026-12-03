// Canonical JSON: the JSON Canonicalization Scheme, RFC 8785 (the specification's
// README, *Canonical form*; Part 11, section 7). Serialisation is the RFC author's
// reference implementation, `canonicalize`; this module decides only what may be
// canonicalised: JSON values and nothing else.
import canonicalize from 'canonicalize';
import { utf8ToBytes } from '@noble/hashes/utils.js';

/** A JSON value as the engine holds it: what the strict reader yields. */
export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

/** Thrown for a value that has no canonical form. Names where in the value it is. */
export class NotCanonicalisable extends Error {
  readonly path: string;
  constructor(path: string, reason: string) {
    super(`${reason} at ${path}`);
    this.name = 'NotCanonicalisable';
    this.path = path;
  }
}

/**
 * Refuses anything that isn't a JSON value, rather than letting it serialise
 * silently as `JSON.stringify` would (or as the reference implementation does
 * for `undefined`, functions, `toJSON` and boxed primitives):
 * a non-finite number; a string or key that isn't well-formed UTF-16 (a lone
 * surrogate, which RFC 8785's I-JSON input forbids); `undefined`, a function, a
 * symbol or a bigint; an array with holes or extra properties; any object but a
 * plain one (a `Date`, a `Map`, a class instance, a boxed primitive); an object
 * with symbol keys or accessors; and a cycle.
 */
export function assertJson(value: unknown, path = '$'): asserts value is Json {
  check(value, path, new Set());
}

function check(value: unknown, path: string, open: Set<object>): void {
  switch (typeof value) {
    case 'boolean':
      return;
    case 'number':
      if (!Number.isFinite(value)) throw new NotCanonicalisable(path, `non-finite number ${value}`);
      return;
    case 'string':
      if (!value.isWellFormed()) throw new NotCanonicalisable(path, 'lone surrogate in a string');
      return;
    case 'object':
      break;
    default:
      throw new NotCanonicalisable(path, `${typeof value} is not a JSON value`);
  }
  if (value === null) return;
  if (open.has(value)) throw new NotCanonicalisable(path, 'cycle');
  open.add(value);
  if (Array.isArray(value)) {
    const keys = Reflect.ownKeys(value);
    if (keys.length !== value.length + 1) throw new NotCanonicalisable(path, 'array with holes or extra properties');
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) throw new NotCanonicalisable(path, 'array with holes or extra properties');
      check(value[i], `${path}[${i}]`, open);
    }
  } else {
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new NotCanonicalisable(path, 'not a plain object');
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string') throw new NotCanonicalisable(path, 'symbol key');
      const where = `${path}[${JSON.stringify(key)}]`;
      if (!key.isWellFormed()) throw new NotCanonicalisable(where, 'lone surrogate in a key');
      const desc = Object.getOwnPropertyDescriptor(value, key);
      if (desc === undefined || !('value' in desc)) throw new NotCanonicalisable(where, 'accessor property');
      if (!desc.enumerable) throw new NotCanonicalisable(where, 'non-enumerable property');
      check(desc.value, where, open);
    }
  }
  open.delete(value);
}

/** The RFC 8785 form of a JSON value, as text. Throws `NotCanonicalisable`. */
export function canonicalJson(value: unknown): string {
  assertJson(value);
  const text = canonicalize(value);
  if (text === undefined) throw new NotCanonicalisable('$', 'no canonical form');
  return text;
}

/** The RFC 8785 form of a JSON value, as UTF-8 bytes: what is hashed. */
export function canonicalBytes(value: unknown): Uint8Array {
  return utf8ToBytes(canonicalJson(value));
}
