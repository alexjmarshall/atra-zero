// A session's checked copy (Part 8, section 10, *Restores, generations and copies*; B21): which sessions owe one, and
// the records that end an attempt to take it. Pure: read from durable commits only.
//
// A copy is taken at each session's opening (B12), once its anchor is durable (A73), of the store as it stood at the
// session's receipt: the commits through the receipt's commit. Its *copy* record is committed once the platform has
// verified it, naming the copy's identity, the session's entry and the receipt's whole position (the fold checks it
// holds a session's receipt). A copy that fails its check raises *copy-failed* instead, in the one commit that ends
// the attempt, concerning the session's entry; the last verified copy stands. A copy interrupted by a fault leaves
// nothing, and is owed again: the next opening takes it at the same position.
//
// Only a session that wrote its entry is copied: one refused in the ledger alone has no batch, no anchor and no copy.
// A session the store inherited from the copy a restore installed is that copy's, not the new generation's (its
// receipt lies before the store's last *generation* record): it owes nothing here.
import type { Notice, Position, RecordDraft } from './ledger.ts';
import type { StoredCommit } from './ports/store.ts';
import { readJson } from './strict-json.ts';

/** A session whose copy is to be taken: its receipt's commit and whole position, and its session entry. */
export interface SessionCopy {
  /** The commit holding the session's receipt: the copy holds the store through it. */
  readonly commit: number;
  /** The session's entry: its batch's first. */
  readonly entry: number;
  /** The receipt's whole position, which the *copy* record names. */
  readonly holds: Position;
}

/** What the platform reports of a copy it took: verified, with its identity, or failed its check. A fault throws. */
export type CopyTaken = { readonly verified: string } | { readonly failed: string };

interface Read {
  readonly kind?: unknown;
  readonly token?: unknown;
  readonly operation?: unknown;
  readonly answer?: unknown;
  readonly generation?: unknown;
  readonly as_of?: unknown;
  readonly batches?: unknown;
  readonly position?: Position;
  readonly holds?: Position;
  readonly notice?: { readonly kind?: unknown; readonly concerns?: { readonly entry?: unknown } };
}

/** What is read of a session's entry. */
interface ReadEntry {
  readonly seq?: unknown;
  readonly kind?: unknown;
  readonly request?: unknown;
  readonly payload?: { readonly what?: unknown };
}

/** What a scan reads of a commit: its number, its entries and its records. */
type Scanned = Pick<StoredCommit, 'commit' | 'entries' | 'records'>;

const same = (a: Position, b: Position): boolean => a.commit === b.commit && a.at === b.at && a.n === b.n;

/**
 * The session a commit opens (B12), if it holds one whole: one entry, a *world* entry whose `what` is `session`; the
 * one admission of its token, a session's; and the one *wrote* receipt of that token, in the admission's generation,
 * its batch that entry. A generation given must be theirs. The commit is read whole, so the order its records stand
 * in changes nothing (section 28), but each of the two must name the place it stands in: this commit, its entry and
 * its own index (section 4). The fold refuses one that doesn't, and the owed anchor is written before the fold
 * (M1.F1.4-r0-F1). A refused session (B20) wrote no entry, and is none.
 *
 * Recovery's one reading of a session's opening: its owed anchor (section 9, step 2) and its owed copy both come from it.
 */
export function sessionOpened(c: Scanned, generation?: number): SessionCopy | undefined {
  if (c.entries.length !== 1) return undefined;
  const entry = (readJson(c.entries[0]!.text) ?? {}) as ReadEntry;
  const { seq, request: token } = entry;
  if (entry.kind !== 'world' || entry.payload?.what !== 'session' || typeof seq !== 'number' || typeof token !== 'string') return undefined;
  const records = c.records.map(({ text }, n) => ({ ...(readJson(text) as Read), n })).filter((r) => r.token === token);
  const admissions = records.filter((r) => r.kind === 'admission');
  const receipts = records.filter((r) => r.kind === 'receipt');
  const [admission] = admissions;
  const [receipt] = receipts;
  if (admissions.length !== 1 || receipts.length !== 1 || admission!.operation !== 'session' || receipt!.answer !== 'wrote') return undefined;
  if (receipt!.generation !== admission!.generation || (generation !== undefined && receipt!.generation !== generation)) return undefined;
  const batches = receipt!.batches;
  if (receipt!.as_of !== seq || !Array.isArray(batches) || batches.length !== 1 || batches[0] !== seq) return undefined;
  const [stands, holds] = [admission!, receipt!].map(({ position, n }) => (position && same(position, { commit: c.commit, at: seq, n }) ? position : undefined));
  if (stands === undefined || holds === undefined) return undefined;
  return { commit: c.commit, entry: seq, holds };
}

/**
 * The sessions whose copy the store owes, in order: each session of the store's own generation (after its last
 * *generation* record) that wrote its entry, with no *copy* record holding its receipt and no *copy-failed* concerning
 * its entry.
 */
export function copiesOwed(commits: readonly StoredCommit[]): SessionCopy[] {
  let since = 0;
  let generation = 1;
  const copied: Position[] = [];
  const failed = new Set<number>();
  for (const c of commits) {
    for (const { text } of c.records) {
      const r = readJson(text) as Read;
      if (r.kind === 'generation') {
        since = c.commit;
        generation = r.generation as number;
      }
      if (r.kind === 'copy' && r.holds !== undefined) copied.push(r.holds);
      if (r.kind === 'notice raised' && r.notice?.kind === 'copy-failed' && typeof r.notice.concerns?.entry === 'number') failed.add(r.notice.concerns.entry);
    }
  }
  return commits
    .filter((c) => c.commit > since)
    .flatMap((c) => sessionOpened(c, generation) ?? [])
    .filter((s) => !copied.some((h) => same(h, s.holds)) && !failed.has(s.entry));
}

/** The *copy* record of a verified copy (B21). */
export function copyRecord(session: SessionCopy, generation: number, identity: string): RecordDraft {
  return { kind: 'copy', generation, copy: identity, session: session.entry, holds: session.holds };
}

/** The *notice raised* of a copy that failed its check: *copy-failed*, its cause its own position (section 9). */
export function copyFailedRecord(session: SessionCopy, campaign: string, generation: number, cause: Position): RecordDraft {
  const notice: Notice = { campaign, generation, kind: 'copy-failed', cause, concerns: { entry: session.entry } };
  return { kind: 'notice raised', notice };
}
