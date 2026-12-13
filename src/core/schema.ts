// Validation against the specification's schemas (JSON Schema 2020-12), with a
// validator that compiles nothing at run time: `@cfworker/json-schema`, which
// interprets schemas and agreed with the checker's Python `jsonschema` on all 954
// samples (Part 11, section 7; P7a). The schemas come from schemas/spec.json,
// generated from the specification at a pinned commit (scripts/schemas.ts); the
// caller loads that file, since the core reads no files.
import { dereference, validate, type Schema } from '@cfworker/json-schema';

export interface SchemaBundle {
  readonly source: { readonly repository: string; readonly commit: string };
  readonly schemas: Readonly<Record<string, unknown>>;
}

export interface SchemaError {
  /** JSON pointer into the instance, as `#/a/0`. */
  readonly instanceLocation: string;
  /** Where in the schema the check failed. */
  readonly keywordLocation: string;
  readonly error: string;
}

export type Verdict = { readonly valid: true } | { readonly valid: false; readonly errors: readonly SchemaError[] };

/** Thrown when asked to validate against a schema the set doesn't hold. */
export class UnknownSchema extends Error {
  constructor(id: string) {
    super(`no schema ${id}`);
    this.name = 'UnknownSchema';
  }
}

/** The specification's schemas, ready to validate against by `$id`. */
export class SchemaSet {
  readonly source: SchemaBundle['source'];
  readonly #schemas = new Map<string, Schema>();
  readonly #lookup: Record<string, Schema | boolean> = Object.create(null) as Record<string, Schema | boolean>;

  constructor(bundle: SchemaBundle) {
    this.source = { repository: bundle.source.repository, commit: bundle.source.commit };
    // A private copy: the validator annotates the schemas it dereferences.
    const copy = JSON.parse(JSON.stringify(bundle.schemas)) as Record<string, Schema>;
    for (const [id, schema] of Object.entries(copy)) {
      if (schema.$id !== id) throw new Error(`schema keyed ${id} has $id ${String(schema.$id)}`);
      this.#schemas.set(id, schema);
      dereference(schema, this.#lookup);
    }
    for (const [id, schema] of this.#schemas) {
      for (const ref of refs(schema)) {
        const base = ref.split('#')[0] ?? '';
        if (!this.#schemas.has(base)) throw new Error(`${id}: unresolved $ref ${ref}`);
      }
    }
  }

  /** The `$id`s held, in order. */
  ids(): string[] {
    return [...this.#schemas.keys()];
  }

  has(id: string): boolean {
    return this.#schemas.has(id);
  }

  /** Returns the raw JSON Schema object with this `$id`, if present. */
  schema(id: string): Readonly<Record<string, unknown>> | undefined {
    return this.#schemas.get(id) as Readonly<Record<string, unknown>> | undefined;
  }

  /** Validates an instance against the schema with this `$id`, collecting every error. */
  validate(id: string, instance: unknown): Verdict {
    const schema = this.#schemas.get(id);
    if (schema === undefined) throw new UnknownSchema(id);
    const result = validate(instance, schema, '2020-12', this.#lookup, false);
    if (result.valid) return { valid: true };
    return {
      valid: false,
      errors: result.errors.map((e) => ({ instanceLocation: e.instanceLocation, keywordLocation: e.keywordLocation, error: e.error })),
    };
  }
}

function refs(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) for (const v of node) refs(v, out);
  else if (node !== null && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === '$ref' && typeof v === 'string') {
        if (!v.startsWith('#')) out.push(v);
      } else refs(v, out);
    }
  }
  return out;
}
