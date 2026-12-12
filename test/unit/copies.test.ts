// M1.19b: which sessions owe a checked copy (Part 8, section 10; B21), read from durable commits alone. A session of the
// store's own generation that wrote its entry owes one until a *copy* record holds its receipt or a *copy-failed*
// concerns its entry. A session the store inherited from a restore's copy (before its last *generation* record) owes
// nothing here, nor does a session refused in the ledger alone.
import { deepStrictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { copiesOwed, sessionOpened } from '../../src/core/copies.ts';
import type { Position } from '../../src/core/ledger.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';

const commit = (n: number, entries: object[], records: object[]): StoredCommit =>
  ({ commit: n, row: { text: '{}' }, entries: entries.map((e) => ({ text: JSON.stringify(e) })), records: records.map((r) => ({ text: JSON.stringify(r) })) }) as unknown as StoredCommit;
const stored = (n: number, ...records: object[]): StoredCommit => commit(n, [], records);

type Parts = { readonly entries: object[]; readonly admission: object; readonly receipt: object };
/** A session's commit in its parts (B12): its entry, its admission and its receipt. */
const parts = (n: number, token: string, entry: number, generation = 1): Parts => ({
  entries: [{ seq: entry, kind: 'world', request: token, payload: { what: 'session' } }],
  admission: { kind: 'admission', token, generation, operation: 'session' },
  receipt: { kind: 'receipt', token, generation, as_of: entry, answer: 'wrote', batches: [entry], position: { commit: n, at: n, n: 1 } },
});
const whole = (n: number, p: Parts): StoredCommit => commit(n, p.entries, [p.admission, p.receipt]);
/** A commit opening a session, its entry `entry`; or, given none, refusing it in the ledger alone (B20). */
const session = (n: number, token: string, entry: number | undefined, generation = 1): StoredCommit => {
  const p = parts(n, token, entry ?? 0, generation);
  return entry !== undefined ? whole(n, p) : stored(n, p.admission, { ...p.receipt, answer: 'refused', batches: undefined });
};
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
  const restored = [session(1, 's-1', 1), stored(2, { kind: 'generation', generation: 2 })];
  deepStrictEqual(copiesOwed(restored), []);
  deepStrictEqual(copiesOwed([...restored, session(3, 's-3', 3, 2)]), [{ commit: 3, entry: 3, holds: holds(3) }]);
});

test('M1.F1.4 (S3, G2): only a whole session of its own generation is one, whatever the order of its records', () => {
  const p = parts(4, 's-4', 7);
  const opened = { commit: 4, entry: 7, holds: holds(4) };
  deepStrictEqual(sessionOpened(whole(4, p), 1), opened);
  deepStrictEqual(sessionOpened(commit(4, p.entries, [{ ...p.receipt, position: { commit: 4, at: 4, n: 0 } }, p.admission]), 1), { ...opened, holds: { commit: 4, at: 4, n: 0 } }, 'its receipt first, at its own position');
  const not: readonly (readonly [string, StoredCommit])[] = [
    ['refused', whole(4, { ...p, receipt: { ...p.receipt, answer: 'refused' } })],
    ['no entry', whole(4, { ...p, entries: [] })],
    ['two entries', whole(4, { ...p, entries: [...p.entries, { seq: 8, kind: 'world', payload: { what: 'session' } }] })],
    ['another world entry', whole(4, { ...p, entries: [{ ...p.entries[0], payload: { what: 'weather' } }] })],
    ['not a world entry', whole(4, { ...p, entries: [{ ...p.entries[0], kind: 'said' }] })],
    ["another request's entry", whole(4, { ...p, entries: [{ ...p.entries[0], request: 's-5' }] })],
    ['another operation', whole(4, { ...p, admission: { ...p.admission, operation: 'correction' } })],
    ['no admission', commit(4, p.entries, [p.receipt])],
    ['no receipt', commit(4, p.entries, [p.admission])],
    ['two receipts', commit(4, p.entries, [p.admission, p.receipt, p.receipt])],
    ['another batch', whole(4, { ...p, receipt: { ...p.receipt, batches: [6] } })],
    ['two batches', whole(4, { ...p, receipt: { ...p.receipt, batches: [7, 8] } })],
    ['another as_of', whole(4, { ...p, receipt: { ...p.receipt, as_of: 6 } })],
    ['generations that differ', whole(4, { ...p, admission: { ...p.admission, generation: 2 } })],
    ['another generation', whole(4, parts(4, 's-4', 7, 2))],
  ];
  for (const [why, c] of not) deepStrictEqual(sessionOpened(c, 1), undefined, why);
});
