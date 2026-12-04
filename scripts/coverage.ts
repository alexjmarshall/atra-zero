// The coverage manifest (PLAN.md, *Mechanisms and cases*): one row for every check in
// Part 7's typed index, saying which tests cover its mechanism, what its whole case still
// needs, the milestone that runs it, and whether it has passed.
//
// - `coverage/index.json` is the index at one pinned commit of the specification.
// - `coverage/manifest.json` is kept by hand, as tests are written and cases run.
// - `npm run check` refuses a manifest that misses a check or names a test that isn't there.
// - Closing a milestone also refuses anything due by then and not done.
//
// Usage: node scripts/coverage.ts pin <path to an atra-rpg clone> <commit>
//        node scripts/coverage.ts close <milestone>
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const MILESTONES = ['M0', 'M1', 'M2', 'M3', 'M4', 'M5'] as const;
export type Milestone = (typeof MILESTONES)[number];

/** A test, by its file and the exact title it gives. */
export interface TestName {
  readonly file: string;
  readonly test: string;
}

/** A whole case, invariant, audit or family member. Passing needs the tests that ran it. */
export interface Run {
  /** The earliest milestone at which everything it needs exists. */
  readonly milestone: Milestone;
  /** What it waits for. Empty once it has passed, and only then. */
  readonly needs: readonly string[];
  readonly status: 'waiting' | 'passed';
  readonly tests: readonly TestName[];
}

export interface Row {
  readonly id: string;
  /** Tests of the rules behind it, on a small made-up campaign. They never count as passing it. */
  readonly mechanism: { readonly due: Milestone; readonly tests: readonly TestName[] } | null;
  /** The whole check. A family has none of its own: it passes when every member has. */
  readonly run?: Run;
  /** A family's members, or null until they are listed. */
  readonly members?: Readonly<Record<string, Run>> | null;
}

export interface IndexedCheck {
  readonly id: string;
  readonly title: string;
  readonly kind: 'case' | 'family' | 'invariant' | 'audit';
  readonly fixture: string;
  /** Required members derived from the specification's tables (refusal sweeps, Part 9 proofs). */
  readonly members?: readonly string[];
}

export interface Files {
  /** The file's text, or null if there is none. */
  read(file: string): string | null;
}

/** A file `npm test` runs, as `package.json` names them. */
const TEST_FILE = /^test\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.test\.ts$/;

/**
 * The titles of the tests a file registers to run. A `skip` or `todo` test isn't one, nor
 * is anything inside it. A `skip` decided as the file runs (by the platform, say) is left
 * to the run. A title must be written out whole.
 */
export function activeTests(source: string): Set<string> {
  const titles = new Set<string>();
  const inactive = (options: ts.Expression | undefined): boolean =>
    options !== undefined &&
    ts.isObjectLiteralExpression(options) &&
    options.properties.some((p) => {
      const name = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : '';
      if (name !== 'skip' && name !== 'todo') return false;
      const value = ts.isPropertyAssignment(p) ? p.initializer : undefined;
      if (value?.kind === ts.SyntaxKind.FalseKeyword) return false;
      return name === 'todo' || value?.kind === ts.SyntaxKind.TrueKeyword || (value !== undefined && ts.isStringLiteralLike(value));
    });
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const { expression: callee } = node;
      const parts = callee.getText(file).split('.');
      const registers = parts.some((p) => ['test', 'it', 'describe', 'suite'].includes(p));
      if (registers && (['skip', 'todo'].includes(parts.at(-1)!) || inactive(node.arguments[1]))) return;
      const [title] = node.arguments;
      if (['test', 'it', 'only'].includes(parts.at(-1)!) && registers && title && ts.isStringLiteralLike(title)) titles.add(title.text);
    }
    ts.forEachChild(node, visit);
  };
  const file = ts.createSourceFile('a.test.ts', source, ts.ScriptTarget.Latest, true);
  visit(file);
  return titles;
}

/** What is wrong with the manifest; with `closing`, also what is due by that milestone and not done. */
export function coverageProblems(index: readonly IndexedCheck[], rows: readonly Row[], files: Files, closing?: Milestone): string[] {
  const problems: string[] = [];
  const at = (m: Milestone): number => MILESTONES.indexOf(m);
  const due = (m: Milestone): boolean => closing !== undefined && at(m) <= at(closing);
  const checkTests = (where: string, tests: readonly TestName[]): void => {
    for (const { file, test } of tests) {
      const text = TEST_FILE.test(file) ? files.read(file) : null;
      if (text === null) problems.push(`${where}: no test file ${file}`);
      else if (!activeTests(text).has(test)) problems.push(`${where}: ${file} has no test "${test}"`);
    }
  };
  const checkRun = (where: string, run: Run): void => {
    if (at(run.milestone) < 0) problems.push(`${where}: no milestone ${run.milestone}`);
    if (run.status !== 'waiting' && run.status !== 'passed') problems.push(`${where}: no status ${String(run.status)}`);
    checkTests(where, run.tests);
    if (run.status === 'passed' && run.tests.length === 0) problems.push(`${where}: passed, and names no test that ran it`);
    if (run.status === 'passed' && run.needs.length > 0) problems.push(`${where}: passed, and still needs ${run.needs.join(', ')}`);
    if (run.status === 'waiting' && run.needs.length === 0) problems.push(`${where}: waiting, and doesn't say for what`);
    if (run.status !== 'passed' && due(run.milestone)) problems.push(`${where}: due at ${run.milestone} and not passed`);
  };

  const byId = new Map<string, Row>();
  for (const row of rows) {
    if (byId.has(row.id)) problems.push(`${row.id}: two rows`);
    byId.set(row.id, row);
  }
  const indexed = new Set(index.map((c) => c.id));
  for (const id of byId.keys()) if (!indexed.has(id)) problems.push(`${id}: not in the index`);

  for (const check of index) {
    const { id, kind } = check;
    const row = byId.get(id);
    if (!row) {
      problems.push(`${id}: no row`);
      continue;
    }
    if (row.mechanism) {
      if (at(row.mechanism.due) < 0) problems.push(`${id}: no milestone ${row.mechanism.due}`);
      checkTests(`${id}, mechanism`, row.mechanism.tests);
      if (row.mechanism.tests.length === 0 && due(row.mechanism.due)) problems.push(`${id}: no mechanism test, due at ${row.mechanism.due}`);
    } else if (kind !== 'audit') problems.push(`${id}: only an audit has no mechanism tests`);
    if (kind === 'family') {
      if (row.run) problems.push(`${id}: a family passes by its members alone`);
      if (row.members === undefined) problems.push(`${id}: a family lists its members`);
      else if (row.members === null) {
        if (closing !== undefined) problems.push(`${id}: its members aren't listed`);
      } else {
        const members = Object.entries(row.members);
        if (members.length === 0) problems.push(`${id}: a family with no members`);
        for (const required of check.members ?? []) {
          if (!Object.hasOwn(row.members, required)) problems.push(`${id}: missing member ${required}`);
        }
        for (const [name, run] of members) checkRun(`${id}, ${name}`, run);
      }
    } else {
      if (row.members !== undefined) problems.push(`${id}: only a family has members`);
      if (row.run) checkRun(id, row.run);
      else problems.push(`${id}: nothing says when it runs`);
    }
  }
  return problems;
}

const here = (path: string): string => fileURLToPath(new URL(`../${path}`, import.meta.url));

/** The repository's index, manifest and files. */
export function loadCoverage(): { commit: string; index: IndexedCheck[]; rows: Row[]; files: Files } {
  const { commit, checks } = JSON.parse(readFileSync(here('coverage/index.json'), 'utf8')) as { commit: string; checks: IndexedCheck[] };
  const { rows } = JSON.parse(readFileSync(here('coverage/manifest.json'), 'utf8')) as { rows: Row[] };
  const files = { read: (file: string) => (existsSync(here(file)) ? readFileSync(here(file), 'utf8') : null) };
  return { commit, index: checks, rows, files };
}

function pin(repo: string, commit: string): void {
  const git = (...a: string[]): string => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const full = git('rev-parse', '--verify', `${commit}^{commit}`).trim();
  const { checks } = JSON.parse(git('show', `${full}:zero/spec/ledger/index.json`)) as {
    checks: (IndexedCheck & { readonly refusals?: readonly string[] })[];
  };
  const part9 = git('show', `${full}:zero/spec/09 Defects Not to Carry Over.md`);
  const part9Members = new Map<string, string[]>();
  for (const match of part9.matchAll(/^\|\s*(T(\d+)\/\d+)\s*\|/gm)) {
    const family = `P9-T${match[2]}`;
    const list = part9Members.get(family) ?? [];
    list.push(match[1]!);
    part9Members.set(family, list);
  }
  const lines = checks.map(({ id, title, kind, fixture, refusals }) => {
    let members: readonly string[] | undefined;
    if (id === 'P6-T2' || id === 'P7-RF') {
      if (!refusals || refusals.length === 0) throw new Error(`${id}: no refusals in index.json`);
      members = refusals;
    } else if (kind === 'family' && id.startsWith('P9-T')) {
      const list = part9Members.get(id);
      if (!list || list.length === 0) throw new Error(`${id}: no members found in Part 9`);
      members = list;
    }
    const entry: IndexedCheck = members ? { id, title, kind, fixture, members } : { id, title, kind, fixture };
    return `    ${JSON.stringify(entry)}`;
  });
  writeFileSync(here('coverage/index.json'), `{\n  "repository": "alexjmarshall/atra-rpg",\n  "commit": "${full}",\n  "checks": [\n${lines.join(',\n')}\n  ]\n}\n`);
  console.log(`${checks.length} checks at ${full}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, first, second] = process.argv.slice(2);
  if (command === 'pin' && first && second) pin(first, second);
  else if (command === 'close' && MILESTONES.includes(first as Milestone)) {
    const { index, rows, files } = loadCoverage();
    const problems = coverageProblems(index, rows, files, first as Milestone);
    for (const problem of problems) console.log(problem);
    console.log(problems.length === 0 ? `${first}: nothing due is missing` : `${first} can't close: ${problems.length} problems`);
    process.exit(problems.length === 0 ? 0 : 1);
  } else {
    console.error('usage: node scripts/coverage.ts pin <path to an atra-rpg clone> <commit> | close <milestone>');
    process.exit(2);
  }
}
