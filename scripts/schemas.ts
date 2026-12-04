// Generates schemas/spec.json from the specification: every fenced `json` block in
// atra-rpg's zero/spec/*.md at one pinned commit, keyed by its `$id` (the
// specification's README, *Schemas*). Reads the files from git at that commit, never
// from the working tree, and records the commit in the output.
//
// Usage: node scripts/schemas.ts <path to an atra-rpg clone> <commit>
// The commit is required: regenerating is a deliberate move to a new pin.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface SpecFile {
  path: string;
  text: string;
}

export interface SchemaBundle {
  source: { repository: string; commit: string; files: { path: string; schemas: number }[] };
  schemas: Record<string, Record<string, unknown>>;
}

const BLOCK = /```json\n([\s\S]*?)```/g; // the checker's own pattern (design/zero-spec/check_spec.py)
const URN = /^urn:atra:zero:[a-z0-9-]+:[a-z0-9:_-]+$/;

/** Every $ref in a schema, outside its own fragments. */
export function externalRefs(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) for (const v of node) externalRefs(v, out);
  else if (node !== null && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === '$ref' && typeof v === 'string') {
        if (!v.startsWith('#')) out.push(v);
      } else externalRefs(v, out);
    }
  }
  return out;
}

/**
 * The schemas in the given files, in file order. Refuses, listing every problem:
 * a block that doesn't parse or isn't an object, one without a URN `$id`, a
 * duplicate `$id`, and a `$ref` to a schema the files don't define.
 */
export function extractSchemas(files: SpecFile[], commit: string, repository = 'alexjmarshall/atra-rpg'): SchemaBundle {
  const schemas: Record<string, Record<string, unknown>> = {};
  const problems: string[] = [];
  const counts: { path: string; schemas: number }[] = [];
  for (const { path, text } of files) {
    let n = 0;
    for (const [i, match] of [...text.matchAll(BLOCK)].entries()) {
      let s: unknown;
      try {
        s = JSON.parse(match[1] ?? '');
      } catch (e) {
        problems.push(`${path} block ${i}: does not parse: ${(e as Error).message}`);
        continue;
      }
      if (s === null || typeof s !== 'object' || Array.isArray(s)) {
        problems.push(`${path} block ${i}: not a schema object`);
        continue;
      }
      const id = (s as Record<string, unknown>).$id;
      if (typeof id !== 'string' || !URN.test(id)) {
        problems.push(`${path} block ${i}: no URN $id`);
        continue;
      }
      if (id in schemas) problems.push(`${path} block ${i}: duplicate $id ${id}`);
      schemas[id] = s as Record<string, unknown>;
      n++;
    }
    counts.push({ path, schemas: n });
  }
  for (const [id, s] of Object.entries(schemas)) {
    for (const ref of externalRefs(s)) {
      if (!((ref.split('#')[0] ?? '') in schemas)) problems.push(`${id}: unresolved $ref ${ref}`);
    }
  }
  if (problems.length) throw new Error(`the specification's schemas are not usable:\n${problems.join('\n')}`);
  const sorted: Record<string, Record<string, unknown>> = {};
  for (const id of Object.keys(schemas).sort()) sorted[id] = schemas[id] as Record<string, unknown>;
  return { source: { repository, commit, files: counts }, schemas: sorted };
}

function main(repo: string, commit: string): void {
  const git = (...a: string[]): string => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const full = git('rev-parse', '--verify', `${commit}^{commit}`).trim();
  const paths = git('ls-tree', '--name-only', full, 'zero/spec/')
    .split('\n')
    .filter((p) => p.endsWith('.md'))
    .sort();
  const files = paths.map((path) => ({ path, text: git('show', `${full}:${path}`) }));
  const bundle = extractSchemas(files, full);
  const out = fileURLToPath(new URL('../schemas/spec.json', import.meta.url));
  writeFileSync(out, `${JSON.stringify(bundle, null, 2)}\n`);
  console.log(`${Object.keys(bundle.schemas).length} schemas from ${paths.length} files at ${full}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [repo, commit] = process.argv.slice(2);
  if (!repo || !commit) {
    console.error('usage: node scripts/schemas.ts <path to an atra-rpg clone> <commit>');
    process.exit(2);
  }
  main(repo, commit);
}
