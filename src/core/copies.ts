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
  readonly batches?: unknown;
  readonly position?: Position;
  readonly holds?: Position;
  readonly notice?: { readonly kind?: unknown; readonly concerns?: { readonly entry?: unknown } };
}

/** What a scan reads of a commit: its number and its records. */
type Scanned = Pick<StoredCommit, 'commit' | 'records'>;

const same = (a: Position, b: Position): boolean => a.commit === b.commit && a.at === b.at && a.n === b.n;

/** The sessions these commits open that wrote their entry, in order: a commit's session admissions and receipts. */
function sessionsIn(commits: readonly Scanned[], admitted: Set<string>): SessionCopy[] {
  const out: SessionCopy[] = [];
  for (const c of commits) {
    for (const { text } of c.records) {
      const r = readJson(text) as Read;
      if (r.kind === 'admission' && r.operation === 'session' && typeof r.token === 'string') admitted.add(r.token);
      if (r.kind === 'receipt' && typeof r.token === 'string' && admitted.has(r.token) && r.position !== undefined) {
        const batches = Array.isArray(r.batches) ? (r.batches as unknown[]) : [];
        const entry = batches[0];
        if (typeof entry === 'number') out.push({ commit: c.commit, entry, holds: r.position });
      }
    }
  }
  return out;
}

/**
 * The sessions whose copy the store owes, in order: each session of the store's own generation (after its last
 * *generation* record) that wrote its entry, with no *copy* record holding its receipt and no *copy-failed* concerning
 * its entry.
 */
export function copiesOwed(commits: readonly StoredCommit[]): SessionCopy[] {
  let since = 0;
  const copied: Position[] = [];
  const failed = new Set<number>();
  for (const c of commits) {
    for (const { text } of c.records) {
      const r = readJson(text) as Read;
      if (r.kind === 'generation') since = c.commit;
      if (r.kind === 'copy' && r.holds !== undefined) copied.push(r.holds);
      if (r.kind === 'notice raised' && r.notice?.kind === 'copy-failed' && typeof r.notice.concerns?.entry === 'number') failed.add(r.notice.concerns.entry);
    }
  }
  const admitted = new Set<string>();
  return sessionsIn(commits, admitted).filter((s) => s.commit > since && !copied.some((h) => same(h, s.holds)) && !failed.has(s.entry));
}

/** The session a durable commit opens, if it holds one that wrote its entry (B12): its copy is owed from now. */
export function sessionOpened(written: Scanned): SessionCopy | undefined {
  return sessionsIn([written], new Set<string>())[0];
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
