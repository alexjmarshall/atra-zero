// P8-L2's damage forks (Part 8, section 16), and the checks an opening of each must pass (section 9, phase 1,
// and *The steward's notices*): refused `book-damaged`, naming the check that failed; nothing written, not even
// an opening record; and the notice sent from outside the store at each attempt to open, the same notice each
// time. M1.18o, part 1. The stores are built from M1.4o's ledger logs (test/vectors/ledger/ledger.json, folded
// by the specification's checker at the commit it names), so each ledger fork is damaged for the rule its log
// names and for nothing else. The engine's opening is bound to these checks when M1.17 builds it.
//
// Where a fork can fail more than one check at its first failing record (an entry removed breaks both the
// sequence and the chain at the entry after it), the specification doesn't say which the notice names first,
// so each check that does fail there is accepted, and no other. This settles nothing: it only refuses a check
// that cannot have failed.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import canonicalize from 'canonicalize';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

export interface Entry { readonly seq: number; readonly batch: number; readonly prev: string; readonly request?: string; readonly [field: string]: unknown }
export interface LedgerRecord { readonly kind: string; readonly position: { readonly commit: number; readonly at: number; readonly n: number }; readonly [field: string]: unknown }
export interface Commit { readonly commit: number; readonly entries: readonly Entry[]; readonly records: readonly LedgerRecord[] }
interface LedgerCase { readonly name: string; readonly commits: readonly Commit[]; readonly refused?: { readonly commit: number; readonly rule: string; readonly also: readonly string[] } }

export type Check = 'genesis' | 'schema' | 'chain' | 'gap' | 'batch' | 'ledger' | 'generation' | 'anchor';

/** A store, as the store presents it to an opening: its whole commits, in order. */
export interface Store { readonly campaign: string; readonly generation: number; readonly commits: readonly Commit[] }

export interface Notice { readonly campaign: string; readonly generation: number; readonly kind: string; readonly cause: unknown; readonly failed?: string; readonly [field: string]: unknown }

/** What one attempt to open did: refused with its code, or opened; the store as it is afterwards; the notices sent from outside it. */
export interface Attempt { readonly refused?: string; readonly store: readonly Commit[]; readonly notices: readonly Notice[] }

/** The engine's opening, bound to these checks: one attempt to open the store as it stands, its store kept between attempts. */
export type OpeningUnderTest = (store: Store) => { open(): Promise<Attempt> };

export interface Fork {
  /** The fork as P8-L2 names it. */
  readonly fork: string;
  readonly name: string;
  readonly store: Store;
  /** The checks that fail at the first failing record: the notice names one of them. */
  readonly failed: readonly Check[];
}

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const ledger = read('../vectors/ledger/ledger.json') as { readonly campaign: string; readonly cases: readonly LedgerCase[] };
export const schemas = new SchemaSet(read('../../schemas/spec.json') as SchemaBundle);
const text = (value: unknown): string => canonicalize(value) ?? '';
export const sha = (value: unknown): string => createHash('sha256').update(text(value), 'utf8').digest('hex');

const log = (name: string): LedgerCase => {
  const found = ledger.cases.find((c) => c.name === name);
  if (!found) throw new Error(`no ledger log "${name}"`);
  return found;
};
const store = (commits: readonly Commit[]): Store => ({ campaign: ledger.campaign, generation: 1, commits });

/** A lawful book to open: M1.4o's logs that the checker takes whole, each a store with nothing damaged. */
export const lawful: readonly { readonly name: string; readonly store: Store }[] = [
  'a message admitted and answered with its batch',
  'the pass failed twice and committed empty',
  'a glance answered waiting at its deadline, naming its own step',
  'the fifth refusal with its run\'s failure',
  'a session\'s copy restored in a new generation',
].map((name) => {
  const c = log(name);
  if (c.refused) throw new Error(`${name} is unlawful`);
  return { name, store: store(c.commits) };
});

/** A ledger fork: an unlawful log of M1.4o, whole, so the book is sound and only the ledger fails. */
const ledgerFork = (fork: string, name: string, rule: string): Fork => {
  const c = log(name);
  if (c.refused?.rule !== rule) throw new Error(`${name}: refused for ${String(c.refused?.rule)}, not ${rule}`);
  return { fork, name, store: store(c.commits), failed: ['ledger'] };
};

/** A batch carrying a token its receipt doesn't name: the message's own commit writes a second batch with its token, and the receipt still names the first. */
const unnamedBatch = (): Fork => {
  const [opening, written] = log('a message admitted and answered with its batch').commits as [Commit, Commit];
  const [first] = written.entries as [Entry];
  const second: Entry = { ...first, seq: 2, batch: 2, prev: sha(first), payload: { ...(first['payload'] as object), text: 'And bolt it.' } };
  const records = written.records.map((r) => ({ ...r, position: { ...r.position, at: 2 }, ...(r.kind === 'receipt' ? { as_of: 2 } : {}) }));
  return {
    fork: 'a batch carrying a token its receipt doesn\'t name',
    name: 'a message written as two batches, its receipt naming only the first',
    store: store([opening, { ...written, entries: [first, second], records }]),
    failed: ['ledger'],
  };
};

/** A byte changed mid-book: one hex digit of an early entry's link to the entry before it. */
const changedByte = (): Fork => {
  const c = log('the pass failed twice and committed empty');
  let done = false;
  const commits = c.commits.map((commit) => ({
    ...commit,
    entries: commit.entries.map((e) => {
      if (done || e.seq < 2) return e;
      done = true;
      return { ...e, prev: (e.prev[0] === '0' ? '1' : '0') + e.prev.slice(1) };
    }),
  }));
  if (!done) throw new Error('no entry to change');
  return { fork: 'a byte changed mid-book', name: 'entry 2\'s link to entry 1 changed by one digit', store: store(commits), failed: ['chain'] };
};

/** An entry removed mid-book: the second entry of a submission's batch, its records left as they were. */
const removed = (): Fork => {
  const c = log("a next's wait settled by its finding, then its end with its receipt");
  const commits = c.commits.map((commit) => ({ ...commit, entries: commit.entries.filter((e) => e.seq !== 4) }));
  // The entry after it breaks both the sequence and the chain, and the batch it left may be judged short first.
  return { fork: 'an entry removed', name: 'entry 4 removed from the middle of the book', store: store(commits), failed: ['gap', 'chain', 'batch'] };
};

/** A gap: M1.4o's log whose sequence skips an entry, its chain otherwise whole. */
const gap = (): Fork => {
  const c = log('an entry missing from the book');
  if (c.refused?.rule !== 'book-gap') throw new Error(`${c.name}: not a gap`);
  return { fork: 'a gap', name: c.name, store: store(c.commits), failed: ['gap'] };
};

/**
 * A batch missing an entry, presented by a store that breaks S3: the store's last commit torn after a call and
 * presented whole, with no tail reported. A call and its return are one batch (Part 1, section 3), so the
 * batch is not whole; nothing after it in the book breaks the sequence or the chain. Its records are left as
 * the commit wrote them, so they too may disagree with the book, but only after the batch they follow.
 */
const shortBatch = (): Fork => {
  const c = log('a next refused, with its admission and receipt');
  if (c.refused) throw new Error(`${c.name} is unlawful`);
  const last = c.commits.at(-1)!;
  if (last.entries.map((e) => e['kind']).join() !== 'call,return') throw new Error(`${c.name}: not a call and its return`);
  return {
    fork: 'a batch missing an entry, presented by a store that breaks S3',
    name: "a refused next's commit torn after its call and presented whole",
    store: store([...c.commits.slice(0, -1), { ...last, entries: last.entries.slice(0, 1) }]),
    failed: ['batch'],
  };
};

export const forks: readonly Fork[] = [
  changedByte(),
  removed(),
  gap(),
  shortBatch(),
  ledgerFork('a receipt naming a batch that doesn\'t carry its token', 'a receipt naming its own batch and another\'s', 'receipt-batches'),
  ledgerFork('a receipt naming a batch that doesn\'t carry its token', 'a receipt naming a batch another request wrote', 'receipt-batches'),
  unnamedBatch(),
  ledgerFork('a run ended with no start', 'a run ended that was never started', 'run-ended'),
  ledgerFork('a release used twice', 'a release used twice', 'use-twice'),
  ledgerFork('a fifth refusal whose run\'s failure is in a later commit', 'the fifth refusal, its run\'s failure in the next commit', 'fifth-refusal'),
  ledgerFork('a glance settled by its deadline, its receipt missing', 'a glance settled by its deadline with no receipt', 'glance-unanswered'),
  ledgerFork('a glance settled by its deadline, its receipt in a later commit', 'a glance settled by its deadline, its receipt in the next commit', 'glance-unanswered'),
  ledgerFork('a glance settled by its finding, its receipt missing', 'a glance settled by its finding with no receipt', 'glance-unanswered'),
  ledgerFork('a glance settled by its finding, its receipt in a later commit', 'a glance settled by its finding, its receipt in the next commit', 'glance-unanswered'),
  ledgerFork('a waiting receipt naming another step than its wait\'s', 'a waiting receipt naming another wait\'s step', 'glance-step'),
  ledgerFork('a generation not greater than the one before', 'a generation lower than the store\'s', 'generation-order'),
  ledgerFork('a generation not greater than the one before', 'a generation installed twice', 'generation-order'),
];

/** P8-L2's damage forks that wait for part 2 of M1.18o (M1.18ob), with what each needs. */
export const later: readonly { readonly fork: string; readonly needs: string }[] = [
  { fork: 'the genesis record changed', needs: 'a genesis record with the book (M1.3, M1.28o\'s fixtures)' },
];

const same = (a: unknown, b: unknown): boolean => text(a) === text(b);

/** The checks: each returns the problems it found, empty when the opening under test keeps P8-L2's damage oracle. */
export async function openingDamageChecks(opening: OpeningUnderTest): Promise<string[]> {
  const problems: string[] = [];
  for (const { name, store: s } of lawful) {
    const attempt = await opening(s).open();
    if (attempt.refused !== undefined) { problems.push(`${name}: a whole store refused ${attempt.refused}`); continue; }
    const added = attempt.store.slice(s.commits.length);
    if (!same(attempt.store.slice(0, s.commits.length), s.commits)) problems.push(`${name}: opening changed what the store held`);
    if (added.length !== 1 || !added[0]!.records.some((r) => r.kind === 'opening')) problems.push(`${name}: opening a whole store wrote no opening commit`);
    if (attempt.notices.some((n) => n.kind === 'book-damaged')) problems.push(`${name}: a whole store reported damaged`);
  }
  for (const { name, store: s, failed } of forks) {
    const bound = opening(s);
    const first = await bound.open();
    const second = await bound.open();
    const sent: Notice[] = [];
    for (const [i, attempt] of [first, second].entries()) {
      const where = `${name}, attempt ${i + 1}`;
      if (attempt.refused !== 'book-damaged') problems.push(`${where}: ${attempt.refused === undefined ? 'opened' : `refused ${attempt.refused}`}, not book-damaged`);
      if (!same(attempt.store, s.commits)) problems.push(`${where}: wrote to, repaired or cut back a damaged store`);
      const damaged = attempt.notices.filter((n) => n.kind === 'book-damaged');
      if (damaged.length !== 1) { problems.push(`${where}: ${damaged.length} book-damaged notices, not one`); continue; }
      const notice = damaged[0]!;
      if (!schemas.validate('urn:atra:zero:crash:notice', notice).valid) problems.push(`${where}: the notice breaks its schema`);
      if (notice.campaign !== s.campaign || notice.generation !== s.generation) problems.push(`${where}: the notice names another campaign or generation`);
      if (!(failed as readonly string[]).includes(String(notice.failed))) problems.push(`${where}: names ${String(notice.failed)} failed, not ${failed.join(' or ')}`);
      sent.push(notice);
    }
    if (sent.length === 2 && !same(sent[0]!.cause, sent[1]!.cause)) problems.push(`${name}: two attempts sent two different notices for one damage`);
  }
  return problems;
}
