// The commit's own row (Part 11, section 8, pin 1; the store port's `StoredRow`).
//
// Part 11 names the row without listing its fields, and the campaign format (G4)
// carries no row, so a row must be something the engine can build again from the
// commit's entries and records alone: a copy or a restore read from G4 bytes gets
// the very row the writer wrote. It holds the commit's number, each entry's
// sequence with the digest of its text, and the digest of each record's text, in
// order. It is never delivered, and nothing of the world reads it.
import { canonicalJson } from './canonical.ts';
import { sha256, toHex, utf8 } from './hash.ts';
import type { StoredCommit, StoredEntry, StoredRecord, StoredRow } from './ports/store.ts';

function digestOf(text: string): string {
  return toHex(sha256(utf8(text)));
}

/** The row of commit `commit`, built from its entries and records, each already in canonical text. */
export function commitRow(commit: number, entries: readonly StoredEntry[], records: readonly StoredRecord[]): StoredRow {
  return Object.freeze({
    text: canonicalJson({
      commit,
      entries: entries.map((e) => [e.seq, digestOf(e.text)]),
      records: records.map((r) => digestOf(r.text)),
    }),
  });
}

/** Whether a stored commit's row is the one its entries and records rebuild. */
export function rowMatches(stored: StoredCommit): boolean {
  return commitRow(stored.commit, stored.entries, stored.records).text === stored.row.text;
}
