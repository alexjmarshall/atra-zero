// P8-L2's damage forks, run through opening-damage-vectors.ts against a small reference opening and broken
// copies of it that must each fail there. The reference is an opening's phase 1 and nothing else: no writer and
// no engine. It checks the book's sequence and chain itself, and the one ledger rule M1.18o's own fork adds
// (a receipt names exactly the batches carrying its token); for M1.4o's logs it takes the verdict the
// specification's checker gave them, which ledger.test.ts already holds them to.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  forks, later, lawful, openingDamageChecks, schemas, sha,
  type Check, type Commit, type Notice, type OpeningUnderTest,
} from './opening-damage-vectors.ts';

const ledgerLog = JSON.parse(readFileSync(new URL('../vectors/ledger/ledger.json', import.meta.url), 'utf8')) as {
  readonly cases: readonly { readonly commits: readonly Commit[]; readonly refused?: { readonly commit: number } }[];
};
/** The checker's verdicts on M1.4o's logs: the first commit it refuses, by the store's digest. */
const verdicts = new Map(ledgerLog.cases.map((c) => [sha(c.commits), c.refused?.commit]));

interface Broken {
  readonly writesFirst?: boolean;
  readonly cutsBack?: boolean;
  readonly notifiesOnce?: boolean;
  readonly names?: Check;
  readonly bookOnly?: boolean;
  readonly freshReport?: boolean;
  readonly noOpening?: boolean;
  readonly wholeBatches?: boolean;
}

/** The first damaged commit and the check that failed there, or undefined for a whole store. */
function damage(commits: readonly Commit[], bookOnly: boolean, wholeBatches = false): { commit: number; failed: Check } | undefined {
  const entries = commits.flatMap((c) => c.entries.map((e) => ({ e, commit: c.commit })));
  for (const [i, { e, commit }] of entries.entries()) {
    if (i === 0) continue;
    const before = entries[i - 1]!.e;
    if (e.seq !== before.seq + 1) return { commit, failed: 'gap' };
    if (e.prev !== sha(before)) return { commit, failed: 'chain' };
  }
  // A call and its return are one batch (Part 1, section 3): a batch headed by a call holds a return.
  const batches = new Map<number, { commit: number; kinds: unknown[] }>();
  for (const { e, commit } of entries) {
    const b = batches.get(e.batch) ?? { commit, kinds: [] };
    b.kinds.push(e['kind']);
    batches.set(e.batch, b);
  }
  for (const { commit, kinds } of batches.values()) if (!wholeBatches && kinds[0] === 'call' && !kinds.includes('return')) return { commit, failed: 'batch' };
  if (bookOnly) return undefined;
  for (const c of commits) {
    for (const r of c.records) {
      if (r.kind !== 'receipt' || r['answer'] !== 'wrote') continue;
      const carrying = new Set(entries.filter(({ e }) => e.request === r['token']).map(({ e }) => e.batch));
      const named = new Set(r['batches'] as number[]);
      if (carrying.size !== named.size || [...carrying].some((b) => !named.has(b))) return { commit: c.commit, failed: 'ledger' };
    }
  }
  const refused = verdicts.get(sha(commits));
  return refused === undefined ? undefined : { commit: refused, failed: 'ledger' };
}

const reference = (broken: Broken = {}): OpeningUnderTest => (s) => {
  let commits: Commit[] = [...s.commits];
  let attempts = 0;
  const openingCommit = (): Commit => ({
    commit: commits.length + 1,
    entries: [],
    records: [{ kind: 'opening', position: { commit: commits.length + 1, at: commits.flatMap((c) => c.entries).length, n: 0 } }],
  });
  return {
    async open() {
      attempts += 1;
      if (broken.writesFirst) commits.push(openingCommit());
      const found = damage(broken.writesFirst ? commits.slice(0, -1) : commits, broken.bookOnly ?? false, broken.wholeBatches);
      if (found && broken.cutsBack) {
        commits = commits.filter((c) => c.commit < found.commit);
        commits.push(openingCommit());
        return { store: commits, notices: [] };
      }
      if (found) {
        const notice: Notice = {
          campaign: s.campaign, generation: s.generation, kind: 'book-damaged',
          cause: { report: `store-report-commit-${found.commit}${broken.freshReport ? `-${attempts}` : ''}` },
          failed: broken.names ?? found.failed,
        };
        return { refused: 'book-damaged', store: [...commits], notices: broken.notifiesOnce && attempts > 1 ? [] : [notice] };
      }
      if (!broken.noOpening) commits.push(openingCommit());
      return { store: [...commits], notices: [] };
    },
  };
};

test('the forks are P8-L2\'s damage, each from a store the checker refuses or a book that breaks', () => {
  const named = new Set([...forks.map((f) => f.fork), ...later.map((l) => l.fork)]);
  deepStrictEqual([...named].sort(), [
    'a batch carrying a token its receipt doesn\'t name',
    'a batch missing an entry, presented by a store that breaks S3',
    'a byte changed mid-book',
    'a fifth refusal whose run\'s failure is in a later commit',
    'a gap',
    'a generation not greater than the one before',
    'a glance settled by its deadline, its receipt in a later commit',
    'a glance settled by its deadline, its receipt missing',
    'a glance settled by its finding, its receipt in a later commit',
    'a glance settled by its finding, its receipt missing',
    'a receipt naming a batch that doesn\'t carry its token',
    'a release used twice',
    'a run ended with no start',
    'a waiting receipt naming another step than its wait\'s',
    'an entry removed',
    'the genesis record changed',
  ].sort());
  strictEqual(new Set(forks.map((f) => f.name)).size, forks.length);
  for (const f of forks) ok(f.failed.length > 0, f.name);
});

test('the reference finds each fork damaged where it says, and each lawful store whole', () => {
  for (const f of forks) ok(damage(f.store.commits, false), f.name);
  for (const l of lawful) strictEqual(damage(l.store.commits, false), undefined, l.name);
  const own = forks.find((f) => f.name.startsWith('a message written as two batches'))!;
  deepStrictEqual(damage(own.store.commits, false), { commit: 2, failed: 'ledger' });
  strictEqual(verdicts.get(sha(own.store.commits)), undefined, 'the fork is M1.18o\'s own, not one of M1.4o\'s logs');
});

test('the forks M1.18o builds are valid entries and records, damaged only as they say', () => {
  for (const f of forks.filter((x) => !verdicts.has(sha(x.store.commits)))) {
    for (const c of f.store.commits) {
      for (const e of c.entries) strictEqual(schemas.validate('urn:atra:zero:book:entry', e).valid, true, `${f.name}: entry ${e.seq}`);
      for (const r of c.records) strictEqual(schemas.validate('urn:atra:zero:crash:record', r).valid, true, `${f.name}: ${r.kind}`);
    }
  }
  // The two-batch message is chained and sequenced whole: only its receipt is wrong.
  const own = forks.find((f) => f.name.startsWith('a message written as two batches'))!;
  strictEqual(damage(own.store.commits, true), undefined);
});

test('the reference opening keeps P8-L2\'s damage oracle', async () => {
  deepStrictEqual(await openingDamageChecks(reference()), []);
});

const brokenCopies: readonly [string, Broken, RegExp][] = [
  ['writes its opening record before checking', { writesFirst: true }, /wrote to, repaired or cut back/],
  ['cuts the store back to its last whole commit and opens', { cutsBack: true }, /opened, not book-damaged/],
  ['sends the notice at the first attempt only', { notifiesOnce: true }, /attempt 2: 0 book-damaged notices/],
  ['names the wrong check', { names: 'schema' }, /names schema failed/],
  ['checks the book and not the ledger', { bookOnly: true }, /opened, not book-damaged/],
  ['sends a new notice at each attempt', { freshReport: true }, /two different notices/],
  ['takes every batch for whole', { wholeBatches: true }, /torn after its call.*opened, not book-damaged/],
  ['opens a whole store without its opening record', { noOpening: true }, /wrote no opening commit/],
];

for (const [what, broken, expected] of brokenCopies) {
  test(`a copy that ${what} fails`, async () => {
    const problems = await openingDamageChecks(reference(broken));
    ok(problems.some((p) => expected.test(p)), problems.join('\n') || 'no problems');
  });
}
