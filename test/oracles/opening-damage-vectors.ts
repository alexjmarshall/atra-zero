// P8-L2's damage forks (Part 8, section 16), and the checks an opening of each must pass (section 9, phase 1,
// and *The steward's notices*): refused `book-damaged`, naming the store's report of the first failing record
// and the check that failed there; nothing written at all, not even an opening record, as the store itself
// sees it; and the notice sent from outside the store at each attempt to open. On a whole store, phase 1's one
// commit holds the administrative opening and nothing else. M1.18o, part 1. The stores are built from M1.4o's
// ledger logs (test/vectors/ledger/ledger.json, folded by the specification's checker at the commit it
// names), so each ledger fork is damaged for the rule its log names, at the commit the checker refused, and for
// nothing else. The engine's opening is bound to these checks when M1.17 builds it.
//
// Where a fork fails more than one check at its first failing record (an entry removed breaks the sequence,
// the chain, its batch and the receipt naming that batch, all at one commit), the specification doesn't say
// which the notice names first, so each check that does fail there is accepted, and no other. This settles
// nothing: it only refuses a check that cannot have failed, or a record that is not the first to fail.
//
// Every store holds a real play genesis record (M1.28o's fixtures, test/support/play-genesis.ts) as its line 0
// in the campaign format (Part 11, G4), and M1.4o's logs, which chain entry 1 to a stand-in, are rechained onto
// it, every link that held still holding and every broken link left broken. M1.18ob adds the genesis forks.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import canonicalize from 'canonicalize';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { playGenesis } from '../support/play-genesis.ts';

export interface Entry { readonly seq: number; readonly batch: number; readonly prev: string; readonly request?: string; readonly [field: string]: unknown }
export interface LedgerRecord { readonly kind: string; readonly position: { readonly commit: number; readonly at: number; readonly n: number }; readonly [field: string]: unknown }
export interface Commit { readonly commit: number; readonly entries: readonly Entry[]; readonly records: readonly LedgerRecord[] }
interface LedgerCase { readonly name: string; readonly commits: readonly Commit[]; readonly refused?: { readonly commit: number; readonly rule: string; readonly also: readonly string[] } }

export type Check = 'genesis' | 'schema' | 'chain' | 'gap' | 'batch' | 'ledger' | 'generation' | 'anchor';

/**
 * A store, as the store presents it to an opening: its genesis record (RFC 8785 text, its line 0), its whole
 * commits, in order, its generation (the latest *generation* record's, or 1), and the store's report identity
 * of its genesis record and of each commit, naming the log instance and the offset it was found at (section 9,
 * step 1; S3). These stores present no discarded tail and no restore journal: the journal's checks, the
 * installed prefix and restores are M1.18od's and M1.18oe's.
 */
export interface Store {
  readonly campaign: string;
  readonly generation: number;
  readonly genesis: string;
  readonly genesisReport: string;
  readonly commits: readonly Commit[];
  readonly reports: readonly string[];
}

export interface Notice { readonly campaign: string; readonly generation: number; readonly kind: string; readonly cause: unknown; readonly failed?: string; readonly [field: string]: unknown }

/**
 * The store behind the boundary an opening uses, kept by these checks and not by the opening: `read` gives a
 * fresh copy of every commit at each call, so nothing the opening does to what it read reaches the store, and
 * `commit` is the one way to write, each call seen and kept by the checks whether or not it is later undone.
 */
export interface StoreHandle {
  readonly campaign: string;
  readonly generation: number;
  /** The store's genesis record, its line 0 in the campaign format, as RFC 8785 text. */
  genesis(): string;
  read(): Commit[];
  /** The store's report identity of its commit numbered `commit`; of its genesis record for 0. */
  report(commit: number): string;
  commit(commit: Commit): Promise<void>;
}

/** What one attempt to open did: refused with its code, or opened; and the notices it sent from outside the store. */
export interface Attempt { readonly refused?: string; readonly notices: readonly Notice[] }

/** The engine's opening, bound to these checks: one attempt to open the store at each call, its store kept between attempts. */
export type OpeningUnderTest = (store: StoreHandle) => { open(): Promise<Attempt> };

export interface Fork {
  /** The fork as P8-L2 names it. */
  readonly fork: string;
  readonly name: string;
  readonly store: Store;
  /** The first failing record: the commit the notice's report must name (0, the genesis record), found independently of any opening. */
  readonly commit: number;
  /** The checks that fail at that record: the notice names one of them. */
  readonly failed: readonly Check[];
  /** Where the specification doesn't say which of two records fails first, the other record and its checks, accepted as well. */
  readonly or?: readonly { readonly commit: number; readonly failed: readonly Check[] }[];
}

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const ledger = read('../vectors/ledger/ledger.json') as { readonly campaign: string; readonly cases: readonly LedgerCase[] };
export const schemas = new SchemaSet(read('../../schemas/spec.json') as SchemaBundle);
export const text = (value: unknown): string => canonicalize(value) ?? '';
export const sha = (value: unknown): string => createHash('sha256').update(text(value), 'utf8').digest('hex');

/** The genesis record every store holds: a play record's two secrets (M1.28o's fixtures), nobody's. */
export const genesis = playGenesis('p05-opening');

/** The stand-in M1.4o's logs chain entry 1 to (make_ledger.py), which is no genesis record a play build admits. */
const standIn = sha({ campaign: ledger.campaign, generation: 1 });

/**
 * A log rechained onto a genesis record: entry 1's link to the stand-in becomes its link to the record, and
 * each later link that held in the log is recomputed over its rechained predecessor; a link that did not hold
 * is left as it was, so it still does not.
 */
export function rechain(commits: readonly Commit[], record: string = genesis): Commit[] {
  let was = standIn;
  let now = sha(JSON.parse(record));
  return commits.map((c) => ({
    ...c,
    entries: c.entries.map((e) => {
      const out: Entry = { ...e, prev: e.prev === was ? now : e.prev };
      was = sha(e);
      now = sha(out);
      return out;
    }),
  }));
}

const log = (name: string): LedgerCase => {
  const found = ledger.cases.find((c) => c.name === name);
  if (!found) throw new Error(`no ledger log "${name}"`);
  return { ...found, commits: rechain(found.commits) };
};

/** The campaign format's line 0 (Part 11, G4). */
const line0 = (record: string): string => text({ genesis: JSON.parse(record) });

/** Each commit's report identity: the log instance and the byte offset at which its line begins, after line 0. */
const reportsOf = (record: string, commits: readonly Commit[]): string[] => {
  let offset = Buffer.byteLength(line0(record), 'utf8') + 1;
  return commits.map((c) => {
    const report = `${ledger.campaign}-log-1@${offset}`;
    offset += Buffer.byteLength(text(c), 'utf8') + 1;
    return report;
  });
};
const store = (commits: readonly Commit[], record: string = genesis): Store => {
  const installed = commits.flatMap((c) => c.records).filter((r) => r.kind === 'generation').at(-1);
  return {
    campaign: ledger.campaign, generation: installed ? Number(installed['generation']) : 1,
    genesis: record, genesisReport: `${ledger.campaign}-log-1@0`, commits, reports: reportsOf(record, commits),
  };
};

/**
 * A lawful book to open: M1.4o's logs that the checker takes whole, and the prefix of the staged `next`'s log
 * through its accepted head and admission (a crash after the head's commit; Part 1, section 3 excepts `next`,
 * and opening recovers an admitted `next` with its head and no end, section 9). Each is first-generation with
 * no run left running, so phase 1's commit holds the *opening* record and nothing else. The restored log ("a
 * session's copy restored in a new generation") needs the restore journal and copy that make its generation
 * lawful, and goes with the restores to M1.18ob.
 */
const staged = "a next's wait settled by its finding, then its end with its receipt";
export const lawful: readonly { readonly name: string; readonly store: Store }[] = [
  ...[
    'a message admitted and answered with its batch',
    'the pass failed twice and committed empty',
    'a glance answered waiting at its deadline, naming its own step',
    'the fifth refusal with its run\'s failure',
    'a next refused, with its admission and receipt',
    staged,
  ].map((name) => {
    const c = log(name);
    if (c.refused) throw new Error(`${name} is unlawful`);
    return { name, store: store(c.commits) };
  }),
  { name: `${staged}, through its accepted head`, store: store(log(staged).commits.slice(0, 2)) },
];

/** A ledger fork: an unlawful log of M1.4o, whole, so the book is sound and only the ledger fails, at the commit the checker refused. */
const ledgerFork = (fork: string, name: string, rule: string): Fork => {
  const c = log(name);
  if (c.refused?.rule !== rule) throw new Error(`${name}: refused for ${String(c.refused?.rule)}, not ${rule}`);
  return { fork, name, store: store(c.commits), commit: c.refused.commit, failed: ['ledger'] };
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
    commit: 2,
    failed: ['ledger'],
  };
};

/** A byte changed mid-book: one hex digit of entry 2's link to entry 1, in the commit that holds entry 2. */
const changedByte = (): Fork => {
  const c = log('the pass failed twice and committed empty');
  let at = 0;
  const commits = c.commits.map((commit) => ({
    ...commit,
    entries: commit.entries.map((e) => {
      if (at || e.seq < 2) return e;
      at = commit.commit;
      return { ...e, prev: (e.prev[0] === '0' ? '1' : '0') + e.prev.slice(1) };
    }),
  }));
  if (!at) throw new Error('no entry to change');
  return { fork: 'a byte changed mid-book', name: 'entry 2\'s link to entry 1 changed by one digit', store: store(commits), commit: at, failed: ['chain'] };
};

/**
 * An entry removed mid-book: entry 3, the submission's own entry and the first of its batch, from the staged
 * `next`'s log, its commit's records left as they were. Every check that fails, fails at that commit (5) and
 * none before it: entry 4 skips a number (gap) and links to an entry the book no longer holds (chain); its
 * batch has lost its first entry (batch); the submission's receipt names a batch no entry now heads (ledger).
 * The records' positions still end at entry 4, the commit's last.
 */
const removed = (): Fork => {
  const c = log(staged);
  const holder = c.commits.find((commit) => commit.entries.some((e) => e.seq === 3))!;
  if (holder.entries.at(-1)!.seq === 3) throw new Error('entry 3 ends its commit');
  const commits = c.commits.map((commit) => ({ ...commit, entries: commit.entries.filter((e) => e.seq !== 3) }));
  return { fork: 'an entry removed', name: 'entry 3 removed from the middle of the book', store: store(commits), commit: holder.commit, failed: ['gap', 'chain', 'batch', 'ledger'] };
};

/** A gap: M1.4o's log whose sequence skips an entry, its chain otherwise whole, at the commit the checker refused. */
const gap = (): Fork => {
  const c = log('an entry missing from the book');
  if (c.refused?.rule !== 'book-gap') throw new Error(`${c.name}: not a gap`);
  return { fork: 'a gap', name: c.name, store: store(c.commits), commit: c.refused.commit, failed: ['gap'] };
};

/**
 * A batch missing an entry, presented by a store that breaks S3: a refused `next`'s commit torn after its call
 * and presented whole, with no tail reported. A refused head is its call and its refusal in one batch, answered
 * in its own commit (Part 4, section 4; section 9's fold): this commit carries the `next`'s receipt, so its
 * call is no accepted head waiting for later stages, and the batch is not whole. Nothing after it breaks the
 * sequence or the chain; it is the store's last commit.
 */
const shortBatch = (): Fork => {
  const c = log('a next refused, with its admission and receipt');
  if (c.refused) throw new Error(`${c.name} is unlawful`);
  const last = c.commits.at(-1)!;
  if (last.entries.map((e) => e['kind']).join() !== 'call,return') throw new Error(`${c.name}: not a call and its return`);
  if (!last.records.some((r) => r.kind === 'receipt')) throw new Error(`${c.name}: no receipt with its head`);
  return {
    fork: 'a batch missing an entry, presented by a store that breaks S3',
    name: "a refused next's commit torn after its call and presented whole",
    store: store([...c.commits.slice(0, -1), { ...last, entries: last.entries.slice(0, 1) }]),
    commit: last.commit,
    failed: ['batch'],
  };
};

/**
 * The genesis record changed (M1.18ob), on a lawful book whose entry 1 is chained to the record as it was.
 * A secret's digit changed leaves a record of the right form that entry 1 no longer links to: the
 * specification doesn't say whether the record or entry 1's link fails first, so either is accepted, each
 * with its own check. A secret removed leaves a record no play build admits (Part 4, section 7; Part 7,
 * section 5), failing at line 0 before anything after it.
 */
const genesisChanged = (): Fork[] => {
  const name = 'a message admitted and answered with its batch';
  const c = log(name);
  const holder = c.commits.find((commit) => commit.entries.some((e) => e.seq === 1))!;
  const record = JSON.parse(genesis) as { seed: string; confessional_key: string };
  const changed = text({ ...record, seed: (record.seed[0] === '0' ? '1' : '0') + record.seed.slice(1) });
  const { confessional_key: _gone, ...short } = record;
  return [
    { fork: 'the genesis record changed', name: 'the genesis record\'s seed changed by one digit', store: store(c.commits, changed), commit: 0, failed: ['genesis'], or: [{ commit: holder.commit, failed: ['chain'] }] },
    { fork: 'the genesis record changed', name: 'the genesis record\'s confessional key removed', store: store(c.commits, text(short)), commit: 0, failed: ['genesis'] },
  ];
};

export const forks: readonly Fork[] = [
  ...genesisChanged(),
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

/** P8-L2's damage forks that wait for later work, with what each needs: none now; the restores are M1.18od's and M1.18oe's. */
export const later: readonly { readonly fork: string; readonly needs: string }[] = [];

const same = (a: unknown, b: unknown): boolean => text(a) === text(b);

/** The store these checks keep for one fork or lawful book, behind the handle an opening is given. */
class Kept {
  #commits: string[];
  readonly writes: string[] = [];
  readonly store: Store;
  constructor(store: Store) { this.store = store; this.#commits = store.commits.map(text); }
  get texts(): readonly string[] { return [...this.#commits]; }
  handle(): StoreHandle {
    const { campaign, generation, reports, genesis: record, genesisReport } = this.store;
    return {
      campaign, generation,
      genesis: () => record,
      read: () => this.#commits.map((c) => JSON.parse(c) as Commit),
      report: (commit) => {
        const r = commit === 0 ? genesisReport : reports[commit - 1];
        if (r === undefined) throw new Error(`the store holds no commit ${commit}`);
        return r;
      },
      commit: async (c) => { const t = text(c); this.writes.push(t); this.#commits.push(t); },
    };
  }
}

/** Phase 1's one commit on a whole first-generation store with no tail and no run left running: the *opening* record alone. */
function openingProblems(s: Store, written: Commit): string[] {
  const problems: string[] = [];
  const before = s.commits.flatMap((c) => c.records);
  const seqs = s.commits.flatMap((c) => c.entries.map((e) => e.seq));
  const n = s.commits.length;
  if (written.commit !== n + 1) problems.push(`the opening commit is numbered ${written.commit}, not ${n + 1}`);
  if (written.entries.length !== 0) problems.push(`the opening commit writes ${written.entries.length} entries, and phase 1 writes none`);
  if (written.records.length !== 1) problems.push(`the opening commit holds ${written.records.length} records, not the opening record alone`);
  const [r] = written.records;
  if (!r || r.kind !== 'opening') return [...problems, 'the opening commit holds no opening record first'];
  if (!schemas.validate('urn:atra:zero:crash:record', r).valid) problems.push('the opening record breaks its schema');
  if (!same(r.position, { commit: n + 1, at: seqs.length ? Math.max(...seqs) : 0, n: 0 })) problems.push(`the opening record's position is ${text(r.position)}`);
  if (r['generation'] !== s.generation) problems.push(`the opening record names generation ${String(r['generation'])}, not the store's ${s.generation}`);
  const lives = before.filter((x) => x.kind === 'opening').map((x) => Number(x['life']));
  if (!(typeof r['life'] === 'number' && lives.every((l) => (r['life'] as number) > l))) problems.push(`the opening record's life ${String(r['life'])} is not a new one`);
  const release = before.filter((x) => x.kind === 'opening').at(-1)?.['release'];
  if (r['release'] !== release) problems.push('the opening record names another release than the store\'s latest opening');
  if ('tails' in r) problems.push('the opening record records tails the store never reported');
  return problems;
}

/** The checks: each returns the problems it found, empty when the opening under test keeps P8-L2's damage oracle. */
export async function openingDamageChecks(opening: OpeningUnderTest): Promise<string[]> {
  const problems: string[] = [];
  for (const { name, store: s } of lawful) {
    const kept = new Kept(s);
    const before = kept.texts;
    const attempt = await opening(kept.handle()).open();
    if (attempt.refused !== undefined) { problems.push(`${name}: a whole store refused ${attempt.refused}`); continue; }
    if (attempt.notices.some((x) => x.kind === 'book-damaged')) problems.push(`${name}: a whole store reported damaged`);
    const after = kept.texts;
    if (!same(after.slice(0, before.length), before)) problems.push(`${name}: opening changed what the store held`);
    if (kept.writes.length !== 1 || after.length !== before.length + 1) { problems.push(`${name}: opening a whole store made ${kept.writes.length} writes, not its one opening commit`); continue; }
    for (const p of openingProblems(s, JSON.parse(kept.writes[0]!) as Commit)) problems.push(`${name}: ${p}`);
  }
  for (const { name, store: s, commit, failed, or = [] } of forks) {
    const kept = new Kept(s);
    const bound = opening(kept.handle());
    const reportOf = (n: number): string => (n === 0 ? s.genesisReport : s.reports[n - 1]!);
    const accepted = [{ commit, failed }, ...or].map((a) => ({ report: reportOf(a.commit), failed: a.failed as readonly string[] }));
    for (const i of [1, 2]) {
      const where = `${name}, attempt ${i}`;
      const before = kept.texts;
      const writes = kept.writes.length;
      const attempt = await bound.open();
      if (attempt.refused !== 'book-damaged') problems.push(`${where}: ${attempt.refused === undefined ? 'opened' : `refused ${attempt.refused}`}, not book-damaged`);
      if (kept.writes.length !== writes) problems.push(`${where}: attempted ${kept.writes.length - writes} writes to a damaged store, and it writes nothing at all`);
      if (!same(kept.texts, before) || !same(kept.texts, s.commits.map(text))) problems.push(`${where}: wrote to, repaired or cut back a damaged store`);
      // Part 8, section 9: book-damaged is the one notice sent out of band, since the store isn't open; any other notice
      // must be raised in a ledger record committed with its cause, and a damaged store is written nothing (P8-L2).
      const damaged = attempt.notices.filter((x) => x.kind === 'book-damaged');
      const others = attempt.notices.filter((x) => x.kind !== 'book-damaged');
      if (others.length) problems.push(`${where}: ${others.length} notices besides book-damaged (${others.map((x) => String(x.kind)).join(', ')}), none raised in a durable record, since nothing is written to a damaged store`);
      if (damaged.length !== 1) { problems.push(`${where}: ${damaged.length} book-damaged notices, not one`); continue; }
      const notice = damaged[0]!;
      if (!schemas.validate('urn:atra:zero:crash:notice', notice).valid) problems.push(`${where}: the notice breaks its schema`);
      if (notice.campaign !== s.campaign || notice.generation !== s.generation) problems.push(`${where}: the notice names another campaign or generation`);
      const pair = accepted.find((a) => same(notice.cause, { report: a.report }));
      if (!pair) problems.push(`${where}: the notice names ${text(notice.cause)}, not the store's report ${accepted.map((a) => a.report).join(' or ')} of ${commit === 0 ? 'its genesis record' : `commit ${commit}`}, the first failing record`);
      else if (!pair.failed.includes(String(notice.failed))) problems.push(`${where}: names ${String(notice.failed)} failed, not ${pair.failed.join(' or ')}`);
    }
  }
  return problems;
}
