// P8-L2's damage forks, run through opening-damage-vectors.ts against a small reference opening and broken
// copies of it that must each fail there. The reference is an opening's phase 1 and nothing else: no writer and
// no engine. It checks the book's sequence, chain and batches itself, and the one ledger rule M1.18o's own forks
// touch (a receipt names exactly the batches whose first entry carries its token), and the genesis record's
// form and entry 1's link to it (M1.18ob); for M1.4o's logs, rechained onto the stores' genesis record, it takes
// the verdict the specification's checker gave them, which ledger.test.ts already holds them to. It reads and
// writes the store only through the handle the checks give it.
import { deepStrictEqual, notStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  forks, genesis, later, lawful, openingDamageChecks, rechain, schemas, sha, text,
  type Check, type Commit, type Fork, type Notice, type OpeningUnderTest, type StoreHandle,
} from './opening-damage-vectors.ts';

const ledgerLog = JSON.parse(readFileSync(new URL('../vectors/ledger/ledger.json', import.meta.url), 'utf8')) as {
  readonly cases: readonly { readonly commits: readonly Commit[]; readonly refused?: { readonly commit: number } }[];
};
/** The checker's verdicts on M1.4o's logs: the first commit it refuses, by the store's digest. */
const verdicts = new Map(ledgerLog.cases.map((c) => [sha(rechain(c.commits)), c.refused?.commit]));

interface Broken {
  readonly extraNotice?: boolean;
  readonly writesFirst?: boolean;
  readonly cutsBack?: boolean;
  readonly notifiesOnce?: boolean;
  readonly names?: Check;
  readonly bookOnly?: boolean;
  readonly freshReport?: boolean;
  readonly noOpening?: boolean;
  readonly wholeBatches?: boolean;
  readonly stagedTorn?: boolean;
  readonly report?: 'constant' | 'last' | 'first';
  readonly writesAndRefuses?: boolean;
  readonly mutatesRead?: boolean;
  readonly entryInOpening?: boolean;
  readonly recordInOpening?: boolean;
  readonly oldLife?: boolean;
  readonly twoCommits?: boolean;
  readonly noGenesis?: boolean;
  readonly genesisAsChain?: boolean;
  readonly genesisFirst?: boolean;
}

/** A play genesis record's form: its two secrets, 32 bytes each in hex, and nothing else (Part 4, section 7; Part 7, section 5). */
const playForm = (record: string): boolean => {
  let parsed: unknown;
  try { parsed = JSON.parse(record); } catch { return false; }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false;
  const keys = Object.keys(parsed).sort();
  return keys.join() === 'confessional_key,seed' && keys.every((k) => /^[0-9a-f]{64}$/.test(String((parsed as Record<string, unknown>)[k])));
};

/**
 * The first damaged commit and the check that failed there, or undefined for a whole store. Commit by commit:
 * each entry's number, link and batch, each batch whole by its kind once its commit is in, then the receipts;
 * the checker's verdict where it gave one. A call and its return are one batch, except `next`, whose head may
 * stand alone as its accepted head (Part 1, section 3; Part 4, section 4); a `next`'s refused head is answered
 * in its own commit, so a call standing alone in a commit that carries its token's receipt is a torn batch.
 */
function damage(
  commits: readonly Commit[], bookOnly: boolean,
  options: { wholeBatches?: boolean; stagedTorn?: boolean; record?: string; noGenesis?: boolean; genesisAsChain?: boolean; genesisFirst?: boolean } = {},
): { commit: number; failed: Check } | undefined {
  const refused = verdicts.get(sha(commits));
  const record = options.record ?? genesis;
  const formed = options.noGenesis || playForm(record);
  if (!formed && !options.genesisAsChain) return { commit: 0, failed: 'genesis' };
  // The other reading of a record of the right form that entry 1 doesn't link to: the record fails first.
  const first = commits.flatMap((c) => c.entries)[0];
  if (options.genesisFirst && first && first.prev !== sha(JSON.parse(record))) return { commit: 0, failed: 'genesis' };
  let before: Commit['entries'][number] | undefined;
  const batches = new Map<number, Commit['entries'][number][]>();
  const heads = new Map<number, string | undefined>();
  for (const c of commits) {
    for (const e of c.entries) {
      if (before && e.seq !== before.seq + 1) return { commit: c.commit, failed: 'gap' };
      if (before && e.prev !== sha(before)) return { commit: c.commit, failed: 'chain' };
      if (!before && !options.noGenesis && (!formed || e.prev !== sha(JSON.parse(record)))) return { commit: c.commit, failed: 'chain' };
      if (!batches.has(e.batch) && e.batch !== e.seq) return { commit: c.commit, failed: 'batch' };
      batches.set(e.batch, [...(batches.get(e.batch) ?? []), e]);
      if (e.batch === e.seq) heads.set(e.batch, e.request);
      before = e;
    }
    const answered = new Set(c.records.filter((r) => r.kind === 'receipt').map((r) => r['token']));
    for (const b of new Set(c.entries.map((e) => e.batch))) {
      const kinds = batches.get(b)!.map((e) => e['kind']);
      if (options.wholeBatches || kinds[0] !== 'call' || kinds.includes('return')) continue;
      const head = batches.get(b)![0]!;
      const stagedHead = (head['payload'] as { verb?: string } | undefined)?.verb === 'next' && !answered.has(head.request);
      if (!stagedHead || options.stagedTorn) return { commit: c.commit, failed: 'batch' };
    }
    if (bookOnly) continue;
    for (const r of c.records) {
      if (r.kind !== 'receipt' || r['answer'] !== 'wrote') continue;
      const carrying = new Set([...heads].filter(([, token]) => token === r['token']).map(([b]) => b));
      const named = new Set(r['batches'] as number[]);
      if (carrying.size !== named.size || [...carrying].some((b) => !named.has(b))) return { commit: c.commit, failed: 'ledger' };
    }
    if (refused === c.commit) return { commit: c.commit, failed: 'ledger' };
  }
  return undefined;
}

const reference = (broken: Broken = {}): OpeningUnderTest => (s: StoreHandle) => {
  let attempts = 0;
  const openingCommit = (commits: readonly Commit[]): Commit => {
    const records = commits.flatMap((c) => c.records);
    const openings = records.filter((r) => r.kind === 'opening');
    const seqs = commits.flatMap((c) => c.entries.map((e) => e.seq));
    const at = seqs.length ? Math.max(...seqs) : 0;
    const life = broken.oldLife ? 1 : Math.max(0, ...openings.map((r) => Number(r['life']))) + 1;
    const extra = broken.recordInOpening
      ? [{ kind: 'notice raised', position: { commit: commits.length + 1, at, n: 1 }, notice: { campaign: s.campaign, generation: s.generation, kind: 'committed-empty', cause: { commit: commits.length + 1, at, n: 1 } } }]
      : [];
    return {
      commit: commits.length + 1,
      entries: broken.entryInOpening ? [commits.flatMap((c) => c.entries)[0]!] : [],
      records: [{ kind: 'opening', position: { commit: commits.length + 1, at, n: 0 }, generation: s.generation, life, release: openings.at(-1)?.['release'] }, ...extra],
    };
  };
  return {
    async open() {
      attempts += 1;
      const commits = s.read();
      if (broken.mutatesRead) (commits[0]!.records[0] as { kind: string }).kind = 'copy';
      if (broken.writesFirst) await s.commit(openingCommit(commits));
      const found = damage(commits, broken.bookOnly ?? false, { ...broken, record: s.genesis() });
      if (found && broken.cutsBack) {
        await s.commit(openingCommit(commits.filter((c) => c.commit < found.commit)));
        return { notices: [] };
      }
      if (found) {
        if (broken.writesAndRefuses) await s.commit({ commit: commits.length + 1, entries: [], records: [] });
        const at = broken.report === 'last' ? commits.length : broken.report === 'first' ? 1 : found.commit;
        const report = broken.report === 'constant' ? 'unrelated-record-999' : s.report(at);
        const notice: Notice = {
          campaign: s.campaign, generation: s.generation, kind: 'book-damaged',
          cause: { report: broken.freshReport ? `${report}-${attempts}` : report },
          failed: broken.names ?? found.failed,
        };
        // Sol's round 1 probe: a schema-valid ordinary notice naming a ledger position that raised none.
        const invented = { campaign: s.campaign, generation: s.generation, kind: 'copy-failed', cause: { commit: 1, at: 0, n: 0 }, concerns: { entry: 0 } } as Notice;
        return { refused: 'book-damaged', notices: broken.notifiesOnce && attempts > 1 ? [] : broken.extraNotice ? [notice, invented] : [notice] };
      }
      if (broken.mutatesRead) await s.commit(commits[0]!);
      if (!broken.noOpening && !broken.writesFirst) await s.commit(openingCommit(commits));
      if (broken.twoCommits) await s.commit(openingCommit([...commits, openingCommit(commits)]));
      return { notices: [] };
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
  for (const f of forks) ok(f.failed.length > 0 && f.commit >= 0 && f.commit <= f.store.commits.length, f.name);
  deepStrictEqual(later, []);
});

test('each store\'s reports are distinct, one for each commit, and its generation is the one it installed last', () => {
  for (const { name, store: s } of [...lawful, ...forks]) {
    strictEqual(s.reports.length, s.commits.length, name);
    strictEqual(new Set(s.reports).size, s.reports.length, name);
    for (const r of s.reports) ok(r.length >= 8, `${name}: ${r}`);
    ok(s.genesisReport.length >= 8 && !s.reports.includes(s.genesisReport), `${name}: its genesis record's report is its own`);
  }
  for (const f of forks.filter((x) => x.fork.startsWith('a generation'))) strictEqual(f.store.generation, 2, f.name);
  for (const l of lawful) strictEqual(l.store.generation, 1, l.name);
});

test('the reference finds each fork damaged first at the commit the fork names, by a check it names, and each lawful store whole', () => {
  for (const f of forks) {
    const found = damage(f.store.commits, false, { record: f.store.genesis });
    const pair = [{ commit: f.commit, failed: f.failed }, ...(f.or ?? [])].find((a) => a.commit === found?.commit);
    ok(pair, `${f.name}: ${String(found?.commit)}`);
    ok((pair.failed as readonly string[]).includes(found!.failed), `${f.name}: ${found!.failed}`);
  }
  for (const l of lawful) strictEqual(damage(l.store.commits, false, { record: l.store.genesis }), undefined, l.name);
  const own = forks.find((f) => f.name.startsWith('a message written as two batches'))!;
  deepStrictEqual(damage(own.store.commits, false), { commit: 2, failed: 'ledger' });
  strictEqual(verdicts.get(sha(own.store.commits)), undefined, 'the fork is M1.18o\'s own, not one of M1.4o\'s logs');
});

test('every store holds a play genesis record as its line 0, and entry 1 of every lawful book links to it', () => {
  ok(playForm(genesis));
  for (const { name, store: s } of [...lawful, ...forks.filter((f) => f.fork !== 'the genesis record changed')]) {
    strictEqual(s.genesis, genesis, name);
    strictEqual(s.genesisReport, 'p05-log-1@0', name);
    strictEqual(s.reports[0], `p05-log-1@${Buffer.byteLength(text({ genesis: JSON.parse(genesis) }), 'utf8') + 1}`, name);
  }
  for (const { name, store: s } of lawful) {
    const first = s.commits.flatMap((c) => c.entries)[0];
    if (first) strictEqual(first.prev, sha(JSON.parse(s.genesis)), name);
  }
  // Each genesis fork is a lawful book with only its record changed: on the record it was chained to, it is whole.
  const changed = forks.filter((f) => f.fork === 'the genesis record changed');
  deepStrictEqual(changed.map((f) => [f.commit, f.failed, f.or ?? []]), [[0, ['genesis'], [{ commit: 2, failed: ['chain'] }]], [0, ['genesis'], []]]);
  const [seed, key] = changed as [Fork, Fork];
  const book = lawful.find((l) => l.name === 'a message admitted and answered with its batch')!;
  for (const f of changed) deepStrictEqual(f.store.commits, book.store.commits, f.name);
  ok(playForm(seed.store.genesis) && seed.store.genesis !== genesis);
  ok(!playForm(key.store.genesis));
  deepStrictEqual(damage(seed.store.commits, false, { record: seed.store.genesis }), { commit: 2, failed: 'chain' });
  deepStrictEqual(damage(key.store.commits, false, { record: key.store.genesis, genesisAsChain: true }), { commit: 2, failed: 'chain' });
});

test('a lawful staged next\'s head stands alone; the same head torn from a refusal answered in its commit does not', () => {
  const staged = lawful.filter((l) => l.name.startsWith("a next's wait settled by its finding"));
  strictEqual(staged.length, 2);
  for (const l of staged) {
    const head = l.store.commits[1]!;
    deepStrictEqual(head.entries.map((e) => e['kind']), ['call']);
    strictEqual(head.records.some((r) => r.kind === 'receipt'), false);
    strictEqual(damage(l.store.commits, true), undefined, l.name);
    // The old reference, which took every lone call for a torn batch, refuses it at its head.
    deepStrictEqual(damage(l.store.commits, true, { stagedTorn: true }), { commit: 2, failed: 'batch' }, l.name);
  }
  const torn = forks.find((f) => f.fork.startsWith('a batch missing an entry'))!;
  deepStrictEqual(damage(torn.store.commits, true), { commit: torn.commit, failed: 'batch' });
  // The torn fork damages nothing before its last commit, and the removed entry's fork nothing before commit 5.
  strictEqual(damage(torn.store.commits.slice(0, -1), false), undefined);
  const removed = forks.find((f) => f.fork === 'an entry removed')!;
  strictEqual(removed.commit, 5);
  strictEqual(damage(removed.store.commits.slice(0, removed.commit - 1), false), undefined);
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

test('no lawful book has a run left running, so phase 1 owes no run ended interrupted', () => {
  for (const { name, store: s } of lawful) {
    const records = s.commits.flatMap((c) => c.records);
    const key = (r: (typeof records)[number]): string => text(r['run']);
    const ended = new Set(records.filter((r) => r.kind === 'run ended').map(key));
    deepStrictEqual(records.filter((r) => r.kind === 'run started' && !ended.has(key(r))), [], name);
  }
});

test('the store handle gives fresh copies: what an opening does to what it read never reaches the store', async () => {
  let handle: StoreHandle | undefined;
  await openingDamageChecks((s) => { handle ??= s; return reference()(s); });
  const first = handle!.read();
  (first[0]!.records[0] as { kind: string }).kind = 'copy';
  notStrictEqual(handle!.read()[0]!.records[0]!.kind, 'copy');
});

test('the reference opening keeps P8-L2\'s damage oracle', async () => {
  deepStrictEqual(await openingDamageChecks(reference()), []);
});

test('an opening that names the changed genesis record itself, not entry 1\'s link, keeps the oracle too', async () => {
  deepStrictEqual(await openingDamageChecks(reference({ genesisFirst: true })), []);
});

const brokenCopies: readonly [string, Broken, RegExp][] = [
  ['writes its opening record before checking', { writesFirst: true }, /attempted 1 writes to a damaged store/],
  ['cuts the store back to its last whole commit and opens', { cutsBack: true }, /opened, not book-damaged/],
  ['sends the notice at the first attempt only', { notifiesOnce: true }, /attempt 2: 0 book-damaged notices/],
  ['names the wrong check', { names: 'schema' }, /names schema failed/],
  ['checks the book and not the ledger', { bookOnly: true }, /opened, not book-damaged/],
  ['sends a new notice at each attempt', { freshReport: true }, /not the store's report/],
  ['takes every batch for whole', { wholeBatches: true }, /torn after its call.*opened, not book-damaged/],
  ['takes a lawful staged next\'s head for a torn batch', { stagedTorn: true }, /through its accepted head: a whole store refused book-damaged/],
  ['opens a whole store without its opening record', { noOpening: true }, /made 0 writes/],
  ['names the same unrelated report every time', { report: 'constant' }, /names \{"report":"unrelated-record-999"\}/],
  ['names the store\'s last commit, not the first failing one', { report: 'last' }, /entry 3 removed.*not the store's report/],
  ['names the store\'s first commit', { report: 'first' }, /not the store's report/],
  ['writes to a damaged store, then refuses it', { writesAndRefuses: true }, /attempted 1 writes to a damaged store/],
  ['changes what it read, and writes it back', { mutatesRead: true }, /made 2 writes/],
  ['writes an entry in the opening commit', { entryInOpening: true }, /writes 1 entries, and phase 1 writes none/],
  ['raises a notice in the opening commit', { recordInOpening: true }, /holds 2 records, not the opening record alone/],
  ['opens in a life already used', { oldLife: true }, /is not a new one/],
  ['writes a second commit as it opens', { twoCommits: true }, /made 2 writes/],
  ['sends an invented ordinary notice beside its damage notice', { extraNotice: true }, /attempt 1: 1 notices besides book-damaged \(copy-failed\)/],
  ['names the genesis check at entry 1\'s commit', { names: 'genesis' }, /seed changed by one digit, attempt 1: names genesis failed, not chain/],
  ['ignores the genesis record and its link', { noGenesis: true }, /seed changed by one digit, attempt 1: opened, not book-damaged/],
  ['names a record without both secrets at the link of entry 1', { genesisAsChain: true }, /confessional key removed, attempt 1: the notice names .*p05-log-1@[1-9].*not the store's report p05-log-1@0 of its genesis record/],
];

for (const [what, broken, expected] of brokenCopies) {
  test(`a copy that ${what} fails`, async () => {
    const problems = await openingDamageChecks(reference(broken));
    ok(problems.some((p) => expected.test(p)), problems.join('\n') || 'no problems');
  });
}
