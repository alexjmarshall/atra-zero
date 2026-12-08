// The coverage manifest (PLAN.md, *Mechanisms and cases*): whole now, and able to fail.
import { deepStrictEqual, match, strictEqual } from 'node:assert';
import { test } from 'node:test';
import { activeTests, coverageProblems, loadCoverage, type IndexedCheck, type Row, type Run } from '../../scripts/coverage.ts';

test('the manifest has a row for every check in the pinned index, lists every family member, and names only tests that exist', () => {
  const { commit, index, rows, files } = loadCoverage();
  match(commit, /^[0-9a-f]{40}$/);
  strictEqual(index.length, 223);
  const families = index.filter((c) => c.kind === 'family');
  strictEqual(families.length, 21);
  for (const fam of families) {
    strictEqual(Array.isArray(fam.members) && fam.members.length > 0, true, `${fam.id} has pinned required members`);
    const row = rows.find((r) => r.id === fam.id);
    strictEqual(row?.members !== null && row?.members !== undefined, true, `${fam.id} lists its members`);
  }
  strictEqual(index.find((c) => c.id === 'P6-T2')?.members?.length, 36);
  strictEqual(index.find((c) => c.id === 'P7-RF')?.members?.length, 34);
  const p8m = index.find((c) => c.id === 'P8-M')?.members ?? [];
  strictEqual(p8m.includes('B0'), false, 'B0 stays in setup, outside P8-M');
  strictEqual(p8m.includes('B22'), false, 'B22 stays under P8-L2, outside P8-M');
  strictEqual(p8m.includes('B14') || p8m.includes('B15'), false, 'rows section 11 marks outside P05 are not required of the matrix');
  strictEqual(p8m.includes('B1') && p8m.includes('B21') && p8m.includes('X18'), true);
  for (const x of ['X19', 'X20', 'X21', 'X22']) strictEqual(p8m.includes(x), true, `${x}, adopted with section 34, is required of the matrix`);
  strictEqual(p8m.includes('X23'), false);
  strictEqual(index.find((c) => c.id === 'P8-L4')?.members?.includes('notice-acknowledged-twice'), true);
  strictEqual(p8m.includes('m1-scenarios-recovery-boundaries'), true);
  strictEqual(p8m.includes('m1-scenarios-waits-downtimes-and-clock-steps'), true);
  const p8l2 = index.find((c) => c.id === 'P8-L2')?.members ?? [];
  strictEqual(p8l2.includes('damage-receipt-names-batch-without-token'), true);
  strictEqual(p8l2.includes('damage-batch-token-missing-from-receipt'), true);
  strictEqual(p8l2.includes('restore-installation-b22'), true);
  strictEqual(p8l2.includes('release-missing'), true, 'Part 8 §44 is its own complete case');
  strictEqual(p8m.includes('release-missing'), false, 'the missing-release case is outside the base matrix');
  strictEqual(p8l2.includes('damage-waiting-receipt-wrong-step'), true);
  strictEqual(p8l2.includes('damage-glance-receipt-missing-or-late'), false, 'the four glance-receipt stores are separate members');
  strictEqual(index.find((c) => c.id === 'P8-L3')?.members?.includes('malformed-message-refused-and-corrected'), true);
  const part9Count = index
    .filter((c) => c.kind === 'family' && c.id.startsWith('P9-T'))
    .reduce((sum, c) => sum + (c.members?.length ?? 0), 0);
  strictEqual(part9Count, 62);
  const t458 = rows.find((r) => r.id === 'P9-T4')?.members?.['T4/58'];
  strictEqual(t458?.status, 'passed');
  strictEqual(t458?.milestone, 'M1');
  const t669 = rows.find((r) => r.id === 'P9-T6')?.members?.['T6/69'];
  strictEqual(t669?.milestone, 'M3');
  deepStrictEqual(coverageProblems(index, rows, files), []);
});

test('leaving out a refusal code of P7-RF or P6-T2, a Part 8 fork or matrix obligation, or a Part 9 proof is refused', () => {
  const { index: realIndex, rows: realRows, files: realFiles } = loadCoverage();
  const omitMember = (id: string, member: string): Row[] =>
    realRows.map((r) => {
      if (r.id !== id || !r.members) return r;
      const copy = { ...r.members };
      delete copy[member];
      return { ...r, members: copy };
    });
  deepStrictEqual(coverageProblems(realIndex, omitMember('P7-RF', 'sodden'), realFiles), ['P7-RF: missing member sodden']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P6-T2', 'door-closed'), realFiles), ['P6-T2: missing member door-closed']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L2', 'damage-mid-book-byte'), realFiles), ['P8-L2: missing member damage-mid-book-byte']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L2', 'damage-receipt-names-batch-without-token'), realFiles), ['P8-L2: missing member damage-receipt-names-batch-without-token']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L2', 'damage-batch-token-missing-from-receipt'), realFiles), ['P8-L2: missing member damage-batch-token-missing-from-receipt']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L2', 'restore-installation-b22'), realFiles), ['P8-L2: missing member restore-installation-b22']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L2', 'release-missing'), realFiles), ['P8-L2: missing member release-missing']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L13', 'opening-priority-order'), realFiles), ['P8-L13: missing member opening-priority-order']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L2', 'damage-waiting-receipt-wrong-step'), realFiles), ['P8-L2: missing member damage-waiting-receipt-wrong-step']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L3', 'malformed-message-refused-and-corrected'), realFiles), ['P8-L3: missing member malformed-message-refused-and-corrected']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L2', 'damage-glance-deadline-receipt-missing'), realFiles), ['P8-L2: missing member damage-glance-deadline-receipt-missing']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L2', 'damage-glance-deadline-receipt-later-commit'), realFiles), ['P8-L2: missing member damage-glance-deadline-receipt-later-commit']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L2', 'damage-glance-finding-receipt-missing'), realFiles), ['P8-L2: missing member damage-glance-finding-receipt-missing']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L2', 'damage-glance-finding-receipt-later-commit'), realFiles), ['P8-L2: missing member damage-glance-finding-receipt-later-commit']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L3', 'table-killed-after-reply-before-final'), realFiles), ['P8-L3: missing member table-killed-after-reply-before-final']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L4', 'session-opening-fresh-item'), realFiles), ['P8-L4: missing member session-opening-fresh-item']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L6', 'preparer-exit-mid-run'), realFiles), ['P8-L6: missing member preparer-exit-mid-run']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L6', 'preparer-lost-to-deadline'), realFiles), ['P8-L6: missing member preparer-lost-to-deadline']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L8', 'kill-before-release-record'), realFiles), ['P8-L8: missing member kill-before-release-record']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L8', 'cursor-past-frontier'), realFiles), ['P8-L8: missing member cursor-past-frontier']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L11', 'token-mismatch-other-words'), realFiles), ['P8-L11: missing member token-mismatch-other-words']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L8', 'correction-citing-post-offline-until-narrowed'), realFiles), ['P8-L8: missing member correction-citing-post-offline-until-narrowed']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L8', 'correction-citing-post-released-before-narrowing'), realFiles), ['P8-L8: missing member correction-citing-post-released-before-narrowing']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L8', 'correction-released-before-narrowing-stays'), realFiles), ['P8-L8: missing member correction-released-before-narrowing-stays']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L8', 'correction-citing-withheld-correction'), realFiles), ['P8-L8: missing member correction-citing-withheld-correction']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L8', 'erratum-page-lost-restart'), realFiles), ['P8-L8: missing member erratum-page-lost-restart']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L8', 'citations-readable-one-by-opening'), realFiles), ['P8-L8: missing member citations-readable-one-by-opening']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L8', 'killed-before-post-corrections-and-narrowing-due'), realFiles), ['P8-L8: missing member killed-before-post-corrections-and-narrowing-due']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L8', 'killed-before-post-sealed-opening-and-citing-correction'), realFiles), ['P8-L8: missing member killed-before-post-sealed-opening-and-citing-correction']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-M', 'X19'), realFiles), ['P8-M: missing member X19']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-M', 'X20'), realFiles), ['P8-M: missing member X20']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-M', 'X21'), realFiles), ['P8-M: missing member X21']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-M', 'X22'), realFiles), ['P8-M: missing member X22']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-M', 'm1-scenarios-recovery-boundaries'), realFiles), ['P8-M: missing member m1-scenarios-recovery-boundaries']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-M', 'X1'), realFiles), ['P8-M: missing member X1']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-M', 'B12'), realFiles), ['P8-M: missing member B12']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P8-L4', 'notice-acknowledged-twice'), realFiles), ['P8-L4: missing member notice-acknowledged-twice']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P9-T4', 'T4/58'), realFiles), ['P9-T4: missing member T4/58']);
  deepStrictEqual(coverageProblems(realIndex, omitMember('P9-T11', 'T11/90'), realFiles), ['P9-T11: missing member T11/90']);
});

const files = { read: (file: string) => (['test/a.test.ts', 'package.json', 'test/../a.test.ts', 'test/a.ts'].includes(file) ? "test('it holds', () => {});" : null) };
const it = { file: 'test/a.test.ts', test: 'it holds' };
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
    ["a wait for nothing", [{ ...C, run: { ...waiting, needs: [] } }, F, A], "C: waiting, and doesn't say for what"],
    ...['test/b.test.ts', 'package.json', 'test/../a.test.ts', 'test/a.ts'].map((file): [string, readonly Row[], string] => [
      `no test file: ${file}`, [{ ...C, run: { ...passed, tests: [{ ...it, file }] } }, F, A], `C: no test file ${file}`,
    ]),
    ['a test that is gone', [C, { ...F, mechanism: { due: 'M1', tests: [{ ...it, test: 'it held' }] } }, A], 'F, mechanism: test/a.test.ts has no test "it held"'],
    ['a status of no kind', [{ ...C, run: { ...passed, status: 'done' as 'passed' } }, F, A], 'C: no status done'],
    ['a milestone of no kind', [{ ...C, run: { ...passed, milestone: 'M9' as 'M1' } }, F, A], 'C: no milestone M9'],
  ];
  for (const [name, rows, problem] of faults) deepStrictEqual(coverageProblems(index, rows, files), [problem], name);
});

test('a test counts only if the file registers it to run', () => {
  const source = `
    test('plain', () => {});
    test("a platform's", { skip: !available }, async () => {});
    test('not skipped', { skip: false, timeout: 5 }, () => {});
    test('outer', async (t) => { await t.test('inner', () => {}); });
    for (const x of xs) test.only('each', () => {});
    test.skip('skipped', () => {});
    test.todo('later');
    test('marked todo', { todo: true }, () => {});
    test('todo, and why', { todo: 'M2 builds it' }, () => {});
    test('marked skip', { skip: true }, async (t) => { await t.test('inside a skip', () => {}); });
    describe.skip('a suite', () => { test('inside a skipped suite', () => {}); });
    // test('commented out', () => {});
    const text = "test('quoted', () => {})";
    check('another call', () => {});
  `;
  deepStrictEqual([...activeTests(source)], ['plain', "a platform's", 'not skipped', 'outer', 'inner', 'each']);
});
