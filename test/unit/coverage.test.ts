// The coverage manifest (PLAN.md, *Mechanisms and cases*): whole now, and able to fail.
import { deepStrictEqual, match, strictEqual } from 'node:assert';
import { test } from 'node:test';
import { coverageProblems, loadCoverage, type IndexedCheck, type Row, type Run } from '../../scripts/coverage.ts';

test('the manifest has a row for every check in the pinned index, and names only tests that exist', () => {
  const { commit, index, rows, files } = loadCoverage();
  match(commit, /^[0-9a-f]{40}$/);
  strictEqual(index.length, 223);
  deepStrictEqual(coverageProblems(index, rows, files), []);
});

const files = { read: (file: string) => (file === 'a.test.ts' ? "test('it holds', () => {});" : null) };
const it = { file: 'a.test.ts', test: 'it holds' };
const check = (id: string, kind: IndexedCheck['kind']): IndexedCheck => ({ id, kind, title: id, fixture: 'F0' });
const index = [check('C', 'case'), check('F', 'family'), check('A', 'audit')];
const waiting: Run = { milestone: 'M2', needs: ['a tool'], status: 'waiting', tests: [] };
const passed: Run = { milestone: 'M1', needs: [], status: 'passed', tests: [it] };
const mechanism = { due: 'M1', tests: [it] } as const;
const C: Row = { id: 'C', mechanism, run: passed };
const F: Row = { id: 'F', mechanism, members: { one: passed, two: waiting } };
const A: Row = { id: 'A', mechanism: null, run: { ...waiting, milestone: 'M5' } };

test('a milestone closes when all that is due by then has passed, and not before', () => {
  deepStrictEqual(coverageProblems(index, [C, F, A], files, 'M1'), []);
  deepStrictEqual(coverageProblems(index, [C, F, A], files, 'M2'), ['F, two: due at M2 and not passed']);
  deepStrictEqual(coverageProblems(index, [C, F, A], files, 'M5'), ['F, two: due at M2 and not passed', 'A: due at M5 and not passed']);
  const unlisted: Row = { ...F, members: null };
  deepStrictEqual(coverageProblems(index, [C, unlisted, A], files), []);
  deepStrictEqual(coverageProblems(index, [C, unlisted, A], files, 'M1'), ["F: its members aren't listed"]);
});

test('a mechanism test never passes its case', () => {
  const row: Row = { ...C, run: { ...waiting, milestone: 'M1' } };
  deepStrictEqual(coverageProblems(index, [row, F, A], files, 'M1'), ['C: due at M1 and not passed']);
  deepStrictEqual(coverageProblems(index, [{ ...C, mechanism: { due: 'M1', tests: [] } }, F, A], files, 'M1'), ['C: no mechanism test, due at M1']);
});

test('each fault in a manifest is reported', () => {
  const faults: [string, readonly Row[], string][] = [
    ['a check left out', [F, A], 'C: no row'],
    ['a row twice', [C, C, F, A], 'C: two rows'],
    ['a row for no check', [C, F, A, { ...C, id: 'X' }], 'X: not in the index'],
    ['a case with no run', [{ id: 'C', mechanism }, F, A], 'C: nothing says when it runs'],
    ['a case with members', [{ ...C, members: { one: passed } }, F, A], 'C: only a family has members'],
    ['a case with no mechanism', [{ ...C, mechanism: null }, F, A], 'C: only an audit has no mechanism tests'],
    ['a family without its list', [C, { id: 'F', mechanism }, A], 'F: a family lists its members'],
    ['a family of none', [C, { ...F, members: {} }, A], 'F: a family with no members'],
    ['a family passing as a whole', [C, { ...F, run: passed }, A], 'F: a family passes by its members alone'],
    ['a pass with no test', [{ ...C, run: { ...passed, tests: [] } }, F, A], 'C: passed, and names no test that ran it'],
    ['a pass still waiting', [{ ...C, run: { ...passed, needs: ['a tool'] } }, F, A], 'C: passed, and still needs a tool'],
    ['a file that is gone', [{ ...C, run: { ...passed, tests: [{ file: 'b.test.ts', test: 'it holds' }] } }, F, A], 'C: no file b.test.ts'],
    ['a test that is gone', [C, { ...F, mechanism: { due: 'M1', tests: [{ ...it, test: 'it held' }] } }, A], 'F, mechanism: a.test.ts has no test "it held"'],
    ['a status of no kind', [{ ...C, run: { ...passed, status: 'done' as 'passed' } }, F, A], 'C: no status done'],
    ['a milestone of no kind', [{ ...C, run: { ...passed, milestone: 'M9' as 'M1' } }, F, A], 'C: no milestone M9'],
  ];
  for (const [name, rows, problem] of faults) deepStrictEqual(coverageProblems(index, rows, files), [problem], name);
});
