// M1.19b: which sessions owe a checked copy (Part 8, section 10; B21), read from durable commits alone. A session of the
// store's own generation that wrote its entry owes one until a *copy* record holds its receipt or a *copy-failed*
// concerns its entry. A session the store inherited from a restore's copy (before its last *generation* record) owes
// nothing here, nor does a session refused in the ledger alone.
import { deepStrictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { copiesOwed, sessionOpened } from '../../src/core/copies.ts';
import type { Position } from '../../src/core/ledger.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';

const stored = (commit: number, ...records: object[]): StoredCommit =>
  ({ commit, row: { text: '{}' }, entries: [], records: records.map((r) => ({ text: JSON.stringify(r) })) }) as unknown as StoredCommit;

/** A commit opening a session: its admission and its receipt, its batch's first entry `entry`. */
const session = (commit: number, token: string, entry: number | undefined): StoredCommit =>
  stored(
    commit,
    { kind: 'admission', token, operation: 'session' },
    { kind: 'receipt', token, batches: entry === undefined ? [] : [entry], position: { commit, at: commit, n: 1 } },
  );
const holds = (commit: number): Position => ({ commit, at: commit, n: 1 });

test('M1.19b: a session that wrote its entry owes its copy, through the commit holding its receipt', () => {
  deepStrictEqual(copiesOwed([session(1, 's-1', 1)]), [{ commit: 1, entry: 1, holds: holds(1) }]);
  deepStrictEqual(sessionOpened(session(4, 's-4', 7)), { commit: 4, entry: 7, holds: holds(4) });
});

test('M1.19b: a session refused in the ledger alone, or a receipt that is not a session\'s, owes nothing', () => {
  deepStrictEqual(copiesOwed([session(1, 's-1', undefined)]), []);
  const message = stored(2, { kind: 'admission', token: 'm-2', operation: 'message' }, { kind: 'receipt', token: 'm-2', batches: [2], position: holds(2) });
  deepStrictEqual(copiesOwed([message]), []);
  deepStrictEqual(sessionOpened(message), undefined);
});

test('M1.19b: a copy record holding the receipt, or a copy-failed concerning the entry, ends what is owed', () => {
  const both = [session(1, 's-1', 1), session(2, 's-2', 2)];
  deepStrictEqual(copiesOwed([...both, stored(3, { kind: 'copy', generation: 1, copy: 'c0'.repeat(32), session: 1, holds: holds(1) })]), [{ commit: 2, entry: 2, holds: holds(2) }]);
  deepStrictEqual(copiesOwed([...both, stored(3, { kind: 'notice raised', notice: { kind: 'copy-failed', concerns: { entry: 2 } } })]), [{ commit: 1, entry: 1, holds: holds(1) }]);
  deepStrictEqual(copiesOwed([...both, stored(3, { kind: 'copy', generation: 1, copy: 'c0'.repeat(32), session: 1, holds: { commit: 1, at: 1, n: 2 } })]).length, 2, 'only the whole position holds it');
});

test('M1.19b: a session the store inherited from a restore\'s copy owes nothing to the new generation; one after its generation record does', () => {
  const restored = [session(1, 's-1', 1), stored(2, { kind: 'generation' })];
  deepStrictEqual(copiesOwed(restored), []);
  deepStrictEqual(copiesOwed([...restored, session(3, 's-3', 3)]), [{ commit: 3, entry: 3, holds: holds(3) }]);
});
