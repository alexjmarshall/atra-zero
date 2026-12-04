import { deepStrictEqual, rejects, strictEqual, throws } from 'node:assert';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { NodeStore, openNodeStore, StoreDamaged } from '../../src/adapters/node/store.ts';
import { PlanRefused, WriteFailed, type CommitPlan } from '../../src/core/ports/store.ts';

const genesis = '{"genesis":{}}';
const entry = (seq: number) => ({ seq, text: `{"seq":${seq}}` });
const record = (n: number) => ({ text: `{"n":${n}}` });
// A row the test builds as the engine would; its fields are illustrative, not the engine's.
const row = (n: number) => ({ text: `{"commit":${n},"prepared":"by the engine"}` });

function withDir(fn: (dir: string) => Promise<void>): () => Promise<void> {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'atra-store-'));
    try {
      await fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test('the local store: numbering, order, as-of reads, and all of it after reopening', withDir(async (dir) => {
  const file = join(dir, 'store.sqlite');
  const store = openNodeStore(file, genesis);
  strictEqual(await store.genesis(), genesis);
  deepStrictEqual(await store.head(), { commit: 0, seq: 0 });
  deepStrictEqual(await store.commits(1, 0), []);
  deepStrictEqual(await store.commit({ commit: 1, row: row(1), entries: [entry(1), entry(2)], records: [record(0)] }), { commit: 1, seq: 2 });
  deepStrictEqual(await store.commit({ commit: 2, row: row(2), entries: [], records: [record(0), record(1)] }), { commit: 2, seq: 2 });
  deepStrictEqual(await store.commit({ commit: 3, row: row(3), entries: [entry(3)], records: [] }), { commit: 3, seq: 3 });
  const all = await store.commits(1, 3);
  deepStrictEqual(all, [
    { commit: 1, row: row(1), entries: [entry(1), entry(2)], records: [record(0)] },
    { commit: 2, row: row(2), entries: [], records: [record(0), record(1)] },
    { commit: 3, row: row(3), entries: [entry(3)], records: [] },
  ]);
  deepStrictEqual(await store.commits(2, 2), [all[1]]);
  deepStrictEqual(await store.commits(4, 3), []);
  await rejects(store.commits(1, 4), RangeError);
  await rejects(store.commits(0, 1), RangeError);
  strictEqual(Object.isFrozen(all[0]), true);
  strictEqual(Object.isFrozen(all[0]?.entries), true);
  deepStrictEqual(await store.tails(), []);
  store.close();

  const again = openNodeStore(file, genesis);
  deepStrictEqual(await again.head(), { commit: 3, seq: 3 });
  deepStrictEqual(await again.commits(1, 3), all);
  again.close();
}));

test('the local store runs in WAL with synchronous=FULL (pin 2)', withDir(async (dir) => {
  const store = openNodeStore(join(dir, 'store.sqlite'), genesis);
  deepStrictEqual(store.settings(), { journalMode: 'wal', synchronous: 2 });
  store.close();
}));

test('the local store refuses a stale, gapped or empty plan, writing nothing', withDir(async (dir) => {
  const store = openNodeStore(join(dir, 'store.sqlite'), genesis);
  await store.commit({ commit: 1, row: row(1), entries: [entry(1)], records: [] });
  const refused: CommitPlan[] = [
    { commit: 1, row: row(1), entries: [entry(2)], records: [] },
    { commit: 3, row: row(3), entries: [entry(2)], records: [] },
    { commit: 2, row: row(2), entries: [entry(3)], records: [] },
    { commit: 2, row: row(2), entries: [entry(2), entry(4)], records: [] },
    { commit: 2, row: row(2), entries: [], records: [] },
    { commit: 2, row: row(2), entries: [entry(2)], records: [{ text: '' }] },
    { commit: 2, row: { text: '' }, entries: [entry(2)], records: [] },
    { commit: 2, entries: [entry(2)], records: [] } as unknown as CommitPlan,
  ];
  for (const plan of refused) {
    await rejects(store.commit(plan), (e: unknown) => e instanceof PlanRefused && e instanceof WriteFailed);
    deepStrictEqual(await store.head(), { commit: 1, seq: 1 });
  }
  deepStrictEqual((await store.commits(1, 1)).length, 1);
  store.close();
}));

test('a plan with a hole or a non-object in its lists is refused, and nothing is written (M0 round 1, S6)', withDir(async (dir) => {
  const file = join(dir, 'store.sqlite');
  const store = openNodeStore(file, genesis);
  await store.commit({ commit: 1, row: row(1), entries: [entry(1)], records: [record(0)] });
  const before = await store.commits(1, 1);
  // A records array of length one whose only slot is empty: it once committed an empty batch.
  const holeyRecords: unknown[] = [];
  holeyRecords.length = 1;
  const holeyEntries: unknown[] = [entry(2)];
  holeyEntries.length = 2;
  const refused = [
    { commit: 2, row: row(2), entries: [], records: holeyRecords },
    { commit: 2, row: row(2), entries: holeyEntries, records: [] },
    { commit: 2, row: row(2), entries: [entry(2)], records: [undefined] },
    { commit: 2, row: row(2), entries: [null], records: [] },
    { commit: 2, row: row(2), entries: [entry(2)], records: { length: 1, 0: record(0) } },
    { commit: '2', row: row(2), entries: [entry(2)], records: [] },
    { commit: 2, row: row(2), entries: [{ seq: '2', text: '{"seq":2}' }], records: [] },
    null,
  ] as unknown as CommitPlan[];
  for (const plan of refused) {
    await rejects(store.commit(plan), (e: unknown) => e instanceof PlanRefused && e instanceof WriteFailed);
    deepStrictEqual(await store.head(), { commit: 1, seq: 1 });
    deepStrictEqual(await store.commits(1, 1), before);
  }
  store.close();
  const raw = new DatabaseSync(file, { readOnly: true });
  strictEqual((raw.prepare('SELECT count(*) AS n FROM commits').get() as { n: number }).n, 1);
  strictEqual((raw.prepare('SELECT count(*) AS n FROM records').get() as { n: number }).n, 1);
  raw.close();
}));

test('no caller code runs inside the write: the plan is read whole before the transaction opens (M0 round 1, S6)', withDir(async (dir) => {
  const file = join(dir, 'store.sqlite');
  const store = openNodeStore(file, genesis);
  // A second connection probes for the store's write lock each time caller code runs:
  // if the store's transaction were open, BEGIN IMMEDIATE here would be refused.
  const probe = new DatabaseSync(file, { timeout: 0 });
  const inside: string[] = [];
  const calls: string[] = [];
  const watch = (what: string) => {
    calls.push(what);
    try {
      probe.exec('BEGIN IMMEDIATE');
      probe.exec('ROLLBACK');
    } catch {
      inside.push(what);
    }
  };
  const spy = <T extends object>(target: T, name: string): T =>
    new Proxy(target, {
      get(t, key, receiver) {
        watch(`${name}.${String(key)}`);
        return Reflect.get(t, key, receiver);
      },
      has(t, key) {
        watch(`${name} has ${String(key)}`);
        return Reflect.has(t, key);
      },
      getOwnPropertyDescriptor(t, key) {
        watch(`${name} own ${String(key)}`);
        return Reflect.getOwnPropertyDescriptor(t, key);
      },
    });
  // An array whose own methods would throw if the adapter called them.
  class Trap<T> extends Array<T> {
    override map(): never {
      throw new Error('the adapter called the caller\'s map');
    }
    override forEach(): never {
      throw new Error('the adapter called the caller\'s forEach');
    }
  }
  const entries = Trap.from([spy(entry(1), 'entry 1'), spy(entry(2), 'entry 2')]) as Trap<{ seq: number; text: string }>;
  const records = Trap.from([spy(record(0), 'record 0')]) as Trap<{ text: string }>;
  const plan = spy({ commit: 1, row: spy(row(1), 'row'), entries: spy(entries, 'entries'), records: spy(records, 'records') }, 'plan');
  deepStrictEqual(await store.commit(plan), { commit: 1, seq: 2 });
  strictEqual(calls.length > 0, true);
  deepStrictEqual(inside, []);
  deepStrictEqual(await store.commits(1, 1), [{ commit: 1, row: row(1), entries: [entry(1), entry(2)], records: [record(0)] }]);

  // A refused plan, checked against the head inside the write, also ran no caller code there, and left nothing.
  calls.length = 0;
  const stale = spy({ commit: 1, row: spy(row(1), 'row'), entries: spy([spy(entry(3), 'entry 3')], 'entries'), records: [] }, 'stale');
  await rejects(store.commit(stale), PlanRefused);
  strictEqual(calls.length > 0, true);
  deepStrictEqual(inside, []);
  deepStrictEqual(await store.head(), { commit: 1, seq: 2 });
  probe.close();
  store.close();
}));

test('a plan whose getter commits another is refused as stale, and only the inner plan is kept (M0.F1.1 round 1)', withDir(async (dir) => {
  const store = openNodeStore(join(dir, 'store.sqlite'), genesis);
  let inner: Promise<unknown> | undefined;
  const outer = {
    commit: 1,
    get row() {
      inner ??= store.commit({ commit: 1, row: row(1), entries: [entry(1)], records: [] });
      return { text: '{"outer":true}' };
    },
    entries: [entry(1)],
    records: [],
  } as CommitPlan;
  await rejects(store.commit(outer), PlanRefused);
  await inner;
  deepStrictEqual(await store.head(), { commit: 1, seq: 1 });
  deepStrictEqual(await store.commits(1, 1), [{ commit: 1, row: row(1), entries: [entry(1)], records: [] }]);
  store.close();
}));

test('a range read over a missing commit row fails closed as damage, never a raw error or a gapped list (M0 round 1, G1)', withDir(async (dir) => {
  const file = join(dir, 'store.sqlite');
  const store = openNodeStore(file, genesis);
  await store.commit({ commit: 1, row: row(1), entries: [entry(1)], records: [] });
  await store.commit({ commit: 2, row: row(2), entries: [], records: [record(0)] });
  await store.commit({ commit: 3, row: row(3), entries: [entry(2)], records: [record(0)] });
  store.close();
  // Damage from outside: commit 2's row and its records gone.
  const raw = new DatabaseSync(file);
  raw.exec('DELETE FROM records WHERE commit_n = 2; DELETE FROM commits WHERE n = 2');
  raw.close();

  // Commit 3 still has entries and records: this read once threw a raw TypeError.
  const damaged = openNodeStore(file, genesis);
  await rejects(damaged.commits(1, 3), StoreDamaged);
  await rejects(damaged.commits(2, 2), StoreDamaged);
  await rejects(damaged.commits(2, 3), StoreDamaged);
  deepStrictEqual((await damaged.commits(1, 1)).length, 1);
  deepStrictEqual((await damaged.commits(3, 3)).length, 1);
  damaged.close();

  // Commit 3 with no entries or records left: this read once returned [1, 3] without a word.
  const bare = new DatabaseSync(file);
  bare.exec('DELETE FROM records WHERE commit_n = 3; DELETE FROM entries WHERE commit_n = 3');
  bare.close();
  const gapped = openNodeStore(file, genesis);
  await rejects(gapped.commits(1, 3), StoreDamaged);
  gapped.close();
}));

test('a failure inside the write is rolled back whole and rejected WriteFailed (pin 1)', withDir(async (dir) => {
  const file = join(dir, 'store.sqlite');
  const store = openNodeStore(file, genesis);
  await store.commit({ commit: 1, row: row(1), entries: [entry(1)], records: [] });
  // A record whose text the database can't bind is now refused before the write opens
  // (the plan is read whole first), and nothing is written.
  const unbindable = { commit: 2, row: row(2), entries: [entry(2), entry(3)], records: [record(0), { text: Symbol('x') }] } as unknown as CommitPlan;
  await rejects(store.commit(unbindable), (e: unknown) => e instanceof PlanRefused);
  deepStrictEqual(await store.head(), { commit: 1, seq: 1 });
  // A failure inside the write itself: the database refuses the second record's
  // insert, after the commit row and the entries are written.
  const raw = new DatabaseSync(file);
  raw.exec(`CREATE TRIGGER refuse_second BEFORE INSERT ON records WHEN NEW.i = 1 BEGIN SELECT RAISE(ABORT, 'refused'); END`);
  raw.close();
  const plan = { commit: 2, row: row(2), entries: [entry(2), entry(3)], records: [record(0), record(1)] };
  await rejects(store.commit(plan), (e: unknown) => e instanceof WriteFailed && !(e instanceof PlanRefused));
  deepStrictEqual(await store.head(), { commit: 1, seq: 1 });
  await rejects(store.commits(2, 2), RangeError);
  deepStrictEqual(await store.commit({ commit: 2, row: row(2), entries: [entry(2)], records: [] }), { commit: 2, seq: 2 });
  store.close();
}));

test('a plan is taken whole at the call: write, await, write leaves nothing written late (pin 1)', withDir(async (dir) => {
  const store = openNodeStore(join(dir, 'store.sqlite'), genesis);
  const entries = [entry(1)];
  const records = [record(0)];
  const mutableRow = { text: row(1).text };
  const pending = store.commit({ commit: 1, row: mutableRow, entries, records });
  entries.push(entry(2));
  records.push(record(1));
  mutableRow.text = '{"late":true}';
  await pending;
  entries.push(entry(3));
  deepStrictEqual(await store.head(), { commit: 1, seq: 1 });
  deepStrictEqual(await store.commits(1, 1), [{ commit: 1, row: row(1), entries: [entry(1)], records: [record(0)] }]);
  const refused = store.commit({ commit: 1, row: row(1), entries: [entry(2)], records: [] });
  await rejects(refused, PlanRefused);
  deepStrictEqual(await store.head(), { commit: 1, seq: 1 });
  store.close();
}));

test('the local store keeps every text exactly as given, and builds none', withDir(async (dir) => {
  const file = join(dir, 'store.sqlite');
  const store = openNodeStore(file, genesis);
  const odd = { text: '{"z":1,"commit":1,"a":"\\u00e9 é 𝄞"}' };
  await store.commit({ commit: 1, row: odd, entries: [{ seq: 1, text: '{"b":"Straßburg"}' }], records: [{ text: '{"k":"\\n"}' }] });
  store.close();
  const again = openNodeStore(file, genesis);
  deepStrictEqual(await again.commits(1, 1), [{ commit: 1, row: odd, entries: [{ seq: 1, text: '{"b":"Straßburg"}' }], records: [{ text: '{"k":"\\n"}' }] }]);
  again.close();
}));

test('a second writer on the same file is refused, not interleaved', withDir(async (dir) => {
  const file = join(dir, 'store.sqlite');
  const a = openNodeStore(file, genesis);
  const b = openNodeStore(file, genesis);
  await a.commit({ commit: 1, row: row(1), entries: [entry(1)], records: [] });
  await rejects(b.commit({ commit: 1, row: row(1), entries: [entry(1)], records: [] }), PlanRefused);
  deepStrictEqual(await b.head(), { commit: 1, seq: 1 });
  await b.commit({ commit: 2, row: row(2), entries: [entry(2)], records: [] });
  deepStrictEqual(await a.head(), { commit: 2, seq: 2 });
  a.close();
  b.close();
}));

test('a store holding another genesis record is refused at opening', withDir(async (dir) => {
  const file = join(dir, 'store.sqlite');
  openNodeStore(file, genesis).close();
  throws(() => NodeStore.open(file, '{"genesis":"other"}'), /another genesis/);
  throws(() => NodeStore.open(join(dir, 'new.sqlite'), ''), RangeError);
  const db = new DatabaseSync(file);
  strictEqual((db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode, 'wal');
  db.close();
}));

test('an existing store missing its genesis or a table fails closed at opening, and is not repaired', withDir(async (dir) => {
  const dump = (file: string) => {
    const db = new DatabaseSync(file);
    try {
      const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all();
      const genesisRows = tables.some((t) => (t as { name: string }).name === 'genesis')
        ? db.prepare('SELECT count(*) AS n FROM genesis').get()
        : null;
      return JSON.stringify({ tables, genesisRows });
    } finally {
      db.close();
    }
  };

  // Sol's case: a store with one commit, its genesis row deleted, reopened with the original genesis.
  const file = join(dir, 'store.sqlite');
  const store = openNodeStore(file, genesis);
  deepStrictEqual(await store.commit({ commit: 1, row: row(1), entries: [entry(1)], records: [record(1)] }), { commit: 1, seq: 1 });
  store.close();
  const db = new DatabaseSync(file);
  db.exec('DELETE FROM genesis');
  db.close();
  const before = dump(file);
  throws(() => NodeStore.open(file, genesis), StoreDamaged);
  throws(() => NodeStore.open(file, genesis), /no genesis record/, 'refused again: the first refusal wrote nothing');
  strictEqual(dump(file), before, 'no replacement genesis was written');

  // An empty store (no commits) missing its genesis is damage too, not a new store.
  const empty = join(dir, 'empty.sqlite');
  openNodeStore(empty, genesis).close();
  const e = new DatabaseSync(empty);
  e.exec('DELETE FROM genesis');
  e.close();
  throws(() => NodeStore.open(empty, genesis), StoreDamaged);

  // A missing table, and another program's database, are refused without creating anything.
  const dropped = join(dir, 'dropped.sqlite');
  openNodeStore(dropped, genesis).close();
  const d = new DatabaseSync(dropped);
  d.exec('DROP TABLE records');
  d.close();
  throws(() => NodeStore.open(dropped, genesis), /no records table/);
  const foreign = join(dir, 'foreign.sqlite');
  const f = new DatabaseSync(foreign);
  f.exec('CREATE TABLE notes (x TEXT)');
  f.close();
  const foreignBefore = dump(foreign);
  throws(() => NodeStore.open(foreign, genesis), StoreDamaged);
  strictEqual(dump(foreign), foreignBefore, "another program's database is left as it was");

  // A new, empty file is still created whole, and reopens.
  const fresh = join(dir, 'fresh.sqlite');
  openNodeStore(fresh, genesis).close();
  const reopened = openNodeStore(fresh, genesis);
  strictEqual(await reopened.genesis(), genesis);
  deepStrictEqual(await reopened.head(), { commit: 0, seq: 0 });
  reopened.close();
}));

test('a refused file is left byte for byte, in its own journal mode: nothing is set before it is known to be a store', withDir(async (dir) => {
  const mode = (file: string): string => {
    const db = new DatabaseSync(file);
    try {
      return (db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode;
    } finally {
      db.close();
    }
  };

  // Sol's case: another program's database in DELETE mode.
  const foreign = join(dir, 'foreign.sqlite');
  const f = new DatabaseSync(foreign);
  f.exec("PRAGMA journal_mode = DELETE; CREATE TABLE notes (x TEXT); INSERT INTO notes VALUES ('kept')");
  f.close();
  strictEqual(mode(foreign), 'delete');
  const bytes = readFileSync(foreign);
  const files = readdirSync(dir).sort();
  throws(() => NodeStore.open(foreign, genesis), StoreDamaged);
  throws(() => NodeStore.open(foreign, genesis), StoreDamaged);
  deepStrictEqual(readFileSync(foreign), bytes, 'the refused file is unchanged, byte for byte');
  deepStrictEqual(readdirSync(dir).sort(), files, 'and nothing was created beside it');
  strictEqual(mode(foreign), 'delete', 'its journal mode is its own');

  // A damaged copy of this store, put in DELETE mode, is refused the same way.
  const damaged = join(dir, 'damaged.sqlite');
  openNodeStore(damaged, genesis).close();
  const d = new DatabaseSync(damaged);
  d.exec('PRAGMA journal_mode = DELETE; DELETE FROM genesis');
  d.close();
  const damagedBytes = readFileSync(damaged);
  throws(() => NodeStore.open(damaged, genesis), /no genesis record/);
  deepStrictEqual(readFileSync(damaged), damagedBytes);
  strictEqual(mode(damaged), 'delete');

  // Another campaign's store, likewise.
  const theirs = join(dir, 'theirs.sqlite');
  openNodeStore(theirs, '{"genesis":"theirs"}').close();
  const t = new DatabaseSync(theirs);
  t.exec('PRAGMA journal_mode = DELETE');
  t.close();
  const theirBytes = readFileSync(theirs);
  throws(() => NodeStore.open(theirs, genesis), /another genesis/);
  deepStrictEqual(readFileSync(theirs), theirBytes);
  strictEqual(mode(theirs), 'delete');

  // A file that isn't SQLite at all is refused and left as it was.
  const junk = join(dir, 'junk.sqlite');
  writeFileSync(junk, Buffer.alloc(4096, 0x5a));
  throws(() => NodeStore.open(junk, genesis));
  deepStrictEqual(readFileSync(junk), Buffer.alloc(4096, 0x5a));

  // The store itself still opens under WAL and synchronous=FULL, new or reopened.
  const ours = join(dir, 'ours.sqlite');
  const created = openNodeStore(ours, genesis);
  deepStrictEqual(created.settings(), { journalMode: 'wal', synchronous: 2 });
  created.close();
  const reopened = openNodeStore(ours, genesis);
  deepStrictEqual(reopened.settings(), { journalMode: 'wal', synchronous: 2 });
  reopened.close();
}));

test(
  'openExisting never creates a store: an absent or empty file is refused and left as it was; a whole one is read, then written after its first commit (M0.F1.3b)',
  withDir(async (dir) => {
    const absent = join(dir, 'absent.sqlite');
    throws(() => NodeStore.openExisting(absent, genesis), StoreDamaged);
    deepStrictEqual(readdirSync(dir), [], 'nothing was created');

    const empty = join(dir, 'empty.sqlite');
    writeFileSync(empty, new Uint8Array(0));
    throws(() => NodeStore.openExisting(empty, genesis), StoreDamaged);
    deepStrictEqual(readFileSync(empty).length, 0, 'the empty file is still empty');
    deepStrictEqual(readdirSync(dir), ['empty.sqlite'], 'no WAL or other file was created');

    const file = join(dir, 'store.sqlite');
    NodeStore.open(file, genesis).close();
    throws(() => NodeStore.openExisting(file, '{"genesis":"another"}'), /another genesis/);
    const store = NodeStore.openExisting(file, genesis);
    try {
      deepStrictEqual(await store.head(), { commit: 0, seq: 0 });
      deepStrictEqual(await store.commit({ commit: 1, row: row(1), entries: [entry(1)], records: [record(1)] }), { commit: 1, seq: 1 });
      deepStrictEqual(store.settings(), { journalMode: 'wal', synchronous: 2 });
      strictEqual((await store.commits(1, 1)).length, 1);
    } finally {
      store.close();
    }
    const again = NodeStore.open(file, genesis);
    try {
      deepStrictEqual(await again.head(), { commit: 1, seq: 1 });
    } finally {
      again.close();
    }
  }),
);
