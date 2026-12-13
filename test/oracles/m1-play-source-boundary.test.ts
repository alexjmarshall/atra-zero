// Part 7 §§5,7, P7-I13; M1.24oc review and M1.24oh/24ou task briefs.
// The raw Node store/inspector are trusted adapter internals, not admitted
// play APIs. This checks the M1 source graph and declared package boundary;
// it deliberately does NOT claim a packaged play release exists or passes.
// When the first play package/entrypoint is assembled, replace the absence
// guard with checks of the actual public exports and artifact contents,
// including all conformance-only forcing code (M3's implementation).
import { ok, strictEqual, throws } from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { test } from 'node:test';
import * as ts from 'typescript';
import { InvariantFailure } from './book-invariants.ts';
import { checkPlaySourceSeparation } from './refusal-invariants.ts';

const store = 'adapters/node/store.ts';
const inspector = 'adapters/node/log-inspector.ts';
const raw = new Set([store, inspector]);
// Independent architectural allowlist: actual Node storage adapter layers
// only. Core sees its Store port; campaign entrypoints admit genesis first.
const allowed: Readonly<Record<string, readonly string[]>> = {
  'adapters/node/generations.ts': [store, inspector],
  'adapters/node/journal.ts': [store, inspector],
  'adapters/node/log-inspector.ts': [store],
};
function target(file: string, specifier: string): string {
  const name = specifier.replaceAll('\\', '/');
  const path = name.startsWith('.') ? posix.normalize(posix.join(posix.dirname(file), name)) :
    name.replace(/^\.?\/?src\//, '');
  return path.replace(/\.(?:js|mjs|mts)$/, '.ts');
}
function demand(condition: unknown, why: string): asserts condition {
  if (!condition) throw new InvariantFailure('P7-I13', why);
}
function checkRawImports(imports: Readonly<Record<string, readonly string[]>>): void {
  for (const [file, specifiers] of Object.entries(imports)) {
    for (const specifier of specifiers) {
      const to = target(file, specifier);
      if (raw.has(to)) demand(allowed[file]?.includes(to), 'raw store dependency outside Node storage adapter: ' + file + ' -> ' + to);
    }
  }
}
/** Direct re-exports, including an imported local binding under another
 * name. This is a static boundary check, not arbitrary dataflow analysis. */
function checkRawReexports(file: string, source: string): void {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const bindings = new Set<string>();
  for (const statement of parsed.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
        !raw.has(target(file, statement.moduleSpecifier.text))) continue;
    const clause = statement.importClause;
    if (clause === undefined || clause.isTypeOnly) continue;
    if (clause.name !== undefined) bindings.add(clause.name.text);
    if (clause.namedBindings !== undefined) {
      if (ts.isNamespaceImport(clause.namedBindings)) bindings.add(clause.namedBindings.name.text);
      else for (const element of clause.namedBindings.elements) if (!element.isTypeOnly) bindings.add(element.name.text);
    }
  }
  for (const statement of parsed.statements) {
    if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
      if (statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier)) {
        demand(!raw.has(target(file, statement.moduleSpecifier.text)), 'raw store re-export: ' + file);
      } else if (statement.exportClause !== undefined && ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) if (!element.isTypeOnly)
          demand(!bindings.has((element.propertyName ?? element.name).text), 'raw store binding re-export: ' + file);
      }
    } else if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression)) {
      demand(!bindings.has(statement.expression.text), 'raw store binding re-export: ' + file);
    }
  }
}
function checkNoDeclaredPackage(manifest: Readonly<Record<string, unknown>>): void {
  demand(manifest.private === true, 'M1 package must remain private until the play artifact boundary is checked');
  for (const field of ['main', 'module', 'exports', 'bin', 'browser', 'files'])
    demand(!Object.hasOwn(manifest, field), 'new package entry surface needs actual artifact exclusion checks: ' + field);
}
const imported = (source: string): string[] => ts.preProcessFile(source, true, true).importedFiles.map(x => x.fileName);

test('P7-I13 M1 raw store and inspector stay under the admitted Node storage adapter', () => {
  const root = new URL('../../src/', import.meta.url);
  const paths = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(p => p.endsWith('.ts')).map(p => p.replaceAll('\\', '/'));
  ok(paths.includes(store) && paths.includes(inspector) && paths.includes('adapters/node/generations.ts'));
  const sources = Object.fromEntries(paths.map(file => [file, readFileSync(new URL(file, root), 'utf8')]));
  const imports = Object.fromEntries(Object.entries(sources).map(([file, source]) => [file, imported(source)]));
  checkPlaySourceSeparation(imports);
  checkRawImports(imports);
  for (const [file, source] of Object.entries(sources)) checkRawReexports(file, source);
  // The genuine permitted adapter edge is present, not a vacuous inventory.
  ok(imports['adapters/node/generations.ts']?.some(s => target('adapters/node/generations.ts', s) === inspector));
  ok(imports[inspector]?.some(s => target(inspector, s) === store));
});
test('P7-I13 raw-store source controls catch direct, aliased, re-exported and dynamic ingress', () => {
  const good = { 'adapters/node/generations.ts': ['./store.ts', './log-inspector.ts'], 'core/writer.ts': ['./ports/store.ts'] };
  checkRawImports(good);
  for (const source of [
    "import { openNodeStore } from '../adapters/node/store.ts';",
    "import { openGeneration as bypass } from '../adapters/node/log-inspector.ts';",
    "export * from '../adapters/node/store.ts';",
    "const bypass = import('../adapters/node/log-inspector.ts');",
  ]) {
    const refs = imported(source);
    strictEqual(refs.length, 1);
    throws(() => checkRawImports({ ...good, 'core/play.ts': refs }), /P7-I13: raw store dependency outside/);
  }
  const file = 'adapters/node/generations.ts';
  for (const source of [
    "export { openNodeStore as bypass } from './store.ts';",
    "export * from './log-inspector.ts';",
    "import { openNodeStore as raw } from './store.ts'; export { raw as bypass };",
    "import * as raw from './log-inspector.ts'; export default raw;",
  ]) throws(() => checkRawReexports(file, source), /P7-I13: raw store (binding )?re-export/);
  checkRawReexports(file, "import { NodeStore } from './store.ts'; export type { NodeStore };");
  checkRawReexports(file, "import { NodeStore } from './store.ts'; export function guarded() { return undefined; }");
});
test('P7-I13 M1 has no declared play package surface; first assembly must verify actual exports and contents', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  checkNoDeclaredPackage(manifest);
  for (const field of ['main', 'module', 'exports', 'bin', 'browser', 'files'])
    throws(() => checkNoDeclaredPackage({ private: true, [field]: './src/adapters/node/store.ts' }), /P7-I13: new package entry surface/);
  throws(() => checkNoDeclaredPackage({ private: false }), /P7-I13: M1 package must remain private/);
});
