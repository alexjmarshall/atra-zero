// The local store: the store port on Node's built-in SQLite (Part 11, sections 6 and
// 8; Part 8, S1 to S4).
//
// The book's entries and the ledger's records live in one database, with each
// commit's own row, and are committed together. **A commit is a plan this adapter
// writes in its own closed, synchronous transaction** (pin 1): the plan is checked
// and copied at the call, then `BEGIN IMMEDIATE`, the inserts and `COMMIT` run with
// no await between them, so no engine code runs inside the transaction and no
// handle to the database leaves this file. **WAL with `synchronous=FULL`** (pin 2),
// and `fullfsync` on macOS: `COMMIT` returning is the durable report, so the promise
// resolves only after it. A store whose settings can't be confirmed refuses to open.
//
// A failure before `COMMIT` is rolled back and rejected `WriteFailed`: nothing was
// committed. A failure of `COMMIT` itself has an outcome this adapter can't know (the
// log may hold the commit, durable or not), so it rejects with that error, never
// `WriteFailed`, and the engine takes it as a kill (A72).
//
// Torn tails: SQLite drops a torn log tail when it opens the file and says nothing.
// Observing one is the log inspector's (pin 4, `log-inspector.ts`). A generation is
// opened through its `openGeneration`, which takes the generation's lock, inspects
// the log before this store opens, opens this store under the same lock and holds it
// until the store closes; the opening records its pending list. `NodeStore.open`
// itself takes no lock, so tests can open a bare file, and must not be used to open
// a generation. A bare store's `tails()` reports none: it can't see a tail SQLite
// has already dropped. A store opened by `openGeneration` is given the inspector's
// live pending list, so its `tails()`, through the port, reports what the opening
// must record (A71), and stops reporting each once it is forgotten.
//
// **A generation's store is opened existing-only and verified read-only**
// (`openExisting`; M0 round 1, S1, and the designer's ruling on issue #14): an
// opening never creates or recreates a store, and a refused opening leaves its
// database and WAL byte for byte. Only a new campaign (`createCampaign`), staging
// and scratch stores create one, through `open`.
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { requireDurableHost } from './durability.ts';
import {
  checkNumbering,
  snapshotPlan,
  WriteFailed,
  type CommitPlan,
  type Head,
  type Store,
  type StoredCommit,
  type TailReport,
} from '../../core/ports/store.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS genesis (
  line INTEGER PRIMARY KEY CHECK (line = 0),
  text TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS commits (
  n INTEGER PRIMARY KEY CHECK (n >= 1),
  row TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS entries (
  seq INTEGER PRIMARY KEY CHECK (seq >= 1),
  commit_n INTEGER NOT NULL REFERENCES commits (n),
  text TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS entries_by_commit ON entries (commit_n, seq);
CREATE TABLE IF NOT EXISTS records (
  commit_n INTEGER NOT NULL REFERENCES commits (n),
  i INTEGER NOT NULL CHECK (i >= 0),
  text TEXT NOT NULL,
  PRIMARY KEY (commit_n, i)
) STRICT;
`;

/** SQLite's primary result code for a file it cannot open (here: absent, as `mode=ro` never creates). */
const SQLITE_CANTOPEN = 14;

/** The tables a store holds; an existing database without each of them is refused. */
const TABLES = ['genesis', 'commits', 'entries', 'records'] as const;

/** An existing database that isn't a whole store: opening fails closed and repairs nothing (Part 8, R2). */
export class StoreDamaged extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoreDamaged';
  }
}

/** The settings the store runs under, as SQLite reports them on this connection. */
export interface StoreSettings {
  readonly journalMode: string;
  readonly synchronous: number;
}

/**
 * A write refused because a restore has fenced this store's generation (Part 8, section 10, M1.19c): once the restore's
 * intent is recorded, the engine writing the old generation writes nothing more. Nothing is written; as any failed
 * write, it stops the engine's life.
 */
export class GenerationFenced extends WriteFailed {
  constructor(message: string) {
    super(message);
    this.name = 'GenerationFenced';
  }
}

export class NodeStore implements Store {
  /** The connection reads go through: for `openExisting`, read-only until the first commit, then the writer. */
  #db: DatabaseSync;
  readonly #genesis: string;
  readonly #tails: (() => readonly TailReport[]) | undefined;
  /** For `openExisting`, the file whose read-write connection the first commit opens; `null` once open, or for `open`. */
  #unsettled: string | null;
  /** Why this store's generation is fenced, once a restore's intent is recorded; `null` while it is not. */
  #fenced: string | null = null;

  private constructor(db: DatabaseSync, genesis: string, tails: (() => readonly TailReport[]) | undefined, unsettled: string | null = null) {
    this.#db = db;
    this.#genesis = genesis;
    this.#tails = tails;
    this.#unsettled = unsettled;
  }

  /**
   * Opens a store that must already exist, as an opening of a witnessed or installed
   * generation does (Part 8, section 9 step 2 and R2; M0.F1.3b): it is never created
   * or repaired. A path that isn't there, a database with no schema objects (a file
   * truncated to nothing, or never a store) and anything `open` would refuse fail
   * closed as `StoreDamaged` (or the other-genesis error), and leave the file as it was.
   *
   * **Verification is read-only** (the designer's ruling on issue #14, carried into
   * M0.F1.3b): the store is read through a SQLite `mode=ro` connection, which sees
   * every committed commit, those still in a WAL a killed writer left included, and
   * never checkpoints, truncates, deletes or rewrites the database or its WAL, not even
   * when it closes. So an opening that refuses after reading the store (a bad anchor,
   * a mismatched generation record) leaves `store.sqlite` and `store.sqlite-wal` byte
   * for byte; only SQLite's shared-memory index may be touched. The first `commit`
   * opens the read-write connection, settles WAL and `synchronous=FULL` there, and
   * closes the verifier; reads then go through the writer. The caller holds the
   * generation's lock throughout (`openGeneration`), so nothing writes between what
   * was verified and the first commit. Until then `settings()` reports the verifier's.
   */
  static openExisting(file: string, genesis: string, tails?: () => readonly TailReport[]): NodeStore {
    requireDurableHost(); // Part 11, section 19: refuse before touching campaign state
    if (typeof genesis !== 'string' || genesis === '') throw new RangeError('a store needs its genesis record');
    const db = NodeStore.#openExistingOnly(file, 'ro');
    try {
      db.exec('PRAGMA foreign_keys = ON');
      if (NodeStore.#inspect(db, file, genesis) !== 'store') {
        throw new StoreDamaged(`${file} is damaged: it holds no store (an opening never creates one)`);
      }
      return new NodeStore(db, genesis, tails, file);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  /** The genesis record the store at `file` holds, read as `openExisting` verifies: SQLite may touch its own sidecars, and nothing else is written. */
  static heldGenesis(file: string): string {
    const db = NodeStore.#openExistingOnly(file, 'ro');
    try {
      const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'genesis'").get();
      const held = table && (db.prepare('SELECT text FROM genesis WHERE line = 0').get() as { text: string } | undefined);
      if (!held) throw new StoreDamaged(`${file} is damaged: it has no genesis record`);
      return held.text;
    } finally {
      db.close();
    }
  }

  /** Opens `file` through a `mode=ro` or `mode=rw` URI, neither of which creates it; absent is damage. */
  static #openExistingOnly(file: string, mode: 'ro' | 'rw'): DatabaseSync {
    const uri = pathToFileURL(file);
    uri.searchParams.set('mode', mode);
    try {
      return new DatabaseSync(uri);
    } catch (error) {
      const errcode = (error as { errcode?: unknown }).errcode;
      if (typeof errcode === 'number' && (errcode & 0xff) === SQLITE_CANTOPEN) {
        throw new StoreDamaged(`${file} is damaged: the store is missing`);
      }
      throw error;
    }
  }

  /**
   * Authorises writing, for a store opened by `openExisting`: opens its read-write
   * connection (still never creating the file), settles the write settings there,
   * checks it is the same store, and closes the read-only verifier.
   */
  #writable(): void {
    const file = this.#unsettled;
    if (file === null) return;
    const writer = NodeStore.#openExistingOnly(file, 'rw');
    try {
      writer.exec('PRAGMA foreign_keys = ON');
      if (NodeStore.#inspect(writer, file, this.#genesis) !== 'store') {
        throw new StoreDamaged(`${file} is damaged: it holds no store`);
      }
      NodeStore.#settle(writer);
    } catch (error) {
      writer.close();
      throw error;
    }
    const reader = this.#db;
    this.#db = writer;
    this.#unsettled = null;
    reader.close();
  }

  /**
   * Opens the store at `file`, creating it with `genesis` as line 0 only if the
   * database holds nothing at all. An existing database is never repaired (Part 8,
   * R2 and section 9): it must hold this store's tables and exactly that genesis
   * record, or opening fails closed and writes nothing. A missing genesis or table
   * is damage, and a different genesis is another campaign's file.
   *
   * **Nothing persistent is set before the file is known to be this store:** the
   * check reads, in a read transaction, and only then are WAL and `synchronous=FULL`
   * applied (WAL is written into the database header, so a refused file is left in
   * its own journal mode, byte for byte).
   *
   * `tails`, when given, is the source of the reports `tails()` gives: the log
   * inspector's pending list, read at each call (`openGeneration` passes it).
   */
  static open(file: string, genesis: string, tails?: () => readonly TailReport[]): NodeStore {
    requireDurableHost(); // Part 11, section 19: refuse before touching campaign state
    if (typeof genesis !== 'string' || genesis === '') throw new RangeError('a store needs its genesis record');
    const db = new DatabaseSync(file);
    try {
      db.exec('PRAGMA foreign_keys = ON');
      if (NodeStore.#inspect(db, file, genesis) === 'store') {
        NodeStore.#settle(db);
        return new NodeStore(db, genesis, tails);
      }
      // A new database: settled, then the schema and line 0 created together in one
      // transaction, checked again inside it in case the file was written meanwhile.
      NodeStore.#settle(db);
      db.exec('BEGIN IMMEDIATE');
      try {
        if (NodeStore.#objects(db) === 0) {
          db.exec(SCHEMA);
          db.prepare('INSERT INTO genesis (line, text) VALUES (0, ?)').run(genesis);
        } else {
          NodeStore.#check(db, file, genesis);
        }
        db.exec('COMMIT');
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
      return new NodeStore(db, genesis, tails);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  /** Reads, writing nothing, whether `file` is empty or this store; throws if it is anything else. */
  static #inspect(db: DatabaseSync, file: string, genesis: string): 'empty' | 'store' {
    db.exec('BEGIN');
    try {
      if (NodeStore.#objects(db) === 0) return 'empty';
      NodeStore.#check(db, file, genesis);
      return 'store';
    } finally {
      if (db.isTransaction) db.exec('COMMIT');
    }
  }

  static #objects(db: DatabaseSync): number {
    return (db.prepare('SELECT count(*) AS n FROM sqlite_schema').get() as { n: number }).n;
  }

  /** Refuses a database that isn't this store, whole: each table, and exactly this genesis record. */
  static #check(db: DatabaseSync, file: string, genesis: string): void {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as { name: string }[];
    const names = new Set(tables.map((t) => t.name));
    for (const table of TABLES) {
      if (!names.has(table)) throw new StoreDamaged(`${file} is not a store, or is damaged: it has no ${table} table`);
    }
    const held = db.prepare('SELECT text FROM genesis WHERE line = 0').get() as { text: string } | undefined;
    if (held === undefined) throw new StoreDamaged(`${file} is damaged: it has no genesis record`);
    if (held.text !== genesis) throw new Error(`${file} holds another genesis record`);
  }

  /** Sets and confirms WAL with `synchronous=FULL` (and `fullfsync` on macOS), refusing a connection that won't take them. */
  static #settle(db: DatabaseSync): void {
    const mode = db.prepare('PRAGMA journal_mode = WAL').get() as { journal_mode: string };
    if (mode.journal_mode !== 'wal') throw new Error(`the store would not take WAL: ${mode.journal_mode}`);
    db.exec('PRAGMA synchronous = FULL');
    if (process.platform === 'darwin') db.exec('PRAGMA fullfsync = 1; PRAGMA checkpoint_fullfsync = 1');
    const sync = db.prepare('PRAGMA synchronous').get() as { synchronous: number };
    if (sync.synchronous !== 2) throw new Error(`the store would not take synchronous=FULL: ${sync.synchronous}`);
  }

  async genesis(): Promise<string> {
    return this.#genesis;
  }

  async head(): Promise<Head> {
    return this.#head();
  }

  commit(plan: CommitPlan): Promise<Head> {
    // Everything here runs at the call, synchronously: the plan is taken whole into
    // values this adapter owns before the transaction opens, so no caller code (a
    // getter, an array's own method) runs inside it, and the transaction is closed
    // before control returns.
    // A fenced generation writes nothing more (M1.19c): refused before the plan is read or the store touched.
    if (this.#fenced !== null) return Promise.reject(new GenerationFenced(this.#fenced));
    let db = this.#db;
    let stored: StoredCommit;
    try {
      stored = snapshotPlan(plan);
    } catch (error) {
      if (error instanceof WriteFailed) return Promise.reject(error);
      return Promise.reject(new WriteFailed(`the plan could not be read and nothing was written: ${String(error)}`));
    }
    // Read again once the plan is taken: reading it runs caller code (a getter), which may have recorded a restore's
    // intent and fenced this store; nothing written after that (M1.19c-r0-F2). Nothing yields between here and the
    // transaction, so no fence can fall between this check and the commit.
    if (this.#fenced !== null) return Promise.reject(new GenerationFenced(this.#fenced));
    let before: Head;
    try {
      this.#writable();
      db = this.#db;
      db.exec('BEGIN IMMEDIATE');
    } catch (error) {
      return Promise.reject(new WriteFailed(`the store could not begin commit ${stored.commit}: ${String(error)}`));
    }
    try {
      before = this.#head();
      checkNumbering(stored, before);
      db.prepare('INSERT INTO commits (n, row) VALUES (?, ?)').run(stored.commit, stored.row.text);
      const entry = db.prepare('INSERT INTO entries (seq, commit_n, text) VALUES (?, ?, ?)');
      for (const e of stored.entries) entry.run(e.seq, stored.commit, e.text);
      const record = db.prepare('INSERT INTO records (commit_n, i, text) VALUES (?, ?, ?)');
      stored.records.forEach((r, i) => record.run(stored.commit, i, r.text));
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      if (error instanceof WriteFailed) return Promise.reject(error);
      return Promise.reject(new WriteFailed(`commit ${stored.commit} failed and wrote nothing: ${String(error)}`));
    }
    try {
      db.exec('COMMIT');
    } catch (error) {
      // The outcome is unknown: not WriteFailed. The engine takes this as a kill.
      return Promise.reject(error);
    }
    return Promise.resolve({ commit: stored.commit, seq: stored.entries.at(-1)?.seq ?? before.seq });
  }

  async commits(from: number, to: number): Promise<StoredCommit[]> {
    const db = this.#db;
    db.exec('BEGIN');
    try {
      const head = this.#head();
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from - 1 || to > head.commit) {
        throw new RangeError(`no commits ${from} to ${to}; the head is ${head.commit}`);
      }
      const rows = db.prepare('SELECT n, row FROM commits WHERE n BETWEEN ? AND ? ORDER BY n').all(from, to) as { n: number; row: string }[];
      // Every commit of the range, whole and in order (S2), or the store is damaged:
      // a missing row is never skipped over or left to fail as an internal error (R2).
      if (rows.length !== to - from + 1) {
        throw new StoreDamaged(`the store is damaged: commits ${from} to ${to} have ${rows.length} rows, not ${to - from + 1}`);
      }
      rows.forEach((r, i) => {
        if (r.n !== from + i) throw new StoreDamaged(`the store is damaged: commit ${from + i} is missing`);
      });
      const entries = db.prepare('SELECT seq, commit_n, text FROM entries WHERE commit_n BETWEEN ? AND ? ORDER BY seq').all(from, to) as {
        seq: number;
        commit_n: number;
        text: string;
      }[];
      const records = db.prepare('SELECT commit_n, text FROM records WHERE commit_n BETWEEN ? AND ? ORDER BY commit_n, i').all(from, to) as {
        commit_n: number;
        text: string;
      }[];
      const out = rows.map((r) => ({
        commit: r.n,
        row: Object.freeze({ text: r.row }),
        entries: [] as { seq: number; text: string }[],
        records: [] as { text: string }[],
      }));
      for (const e of entries) out[e.commit_n - from]!.entries.push(Object.freeze({ seq: e.seq, text: e.text }));
      for (const r of records) out[r.commit_n - from]!.records.push(Object.freeze({ text: r.text }));
      return out.map((c) => Object.freeze({ ...c, entries: Object.freeze(c.entries), records: Object.freeze(c.records) }));
    } finally {
      db.exec('COMMIT');
    }
  }

  async tails(): Promise<TailReport[]> {
    if (this.#tails === undefined) return [];
    return this.#tails().map((r) => Object.freeze({ identity: r.identity, bytes: r.bytes }));
  }

  /** The journal mode and synchronous level this connection runs under, for tests of pin 2. */
  settings(): StoreSettings {
    const mode = this.#db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    const sync = this.#db.prepare('PRAGMA synchronous').get() as { synchronous: number };
    return Object.freeze({ journalMode: mode.journal_mode, synchronous: sync.synchronous });
  }

  /**
   * Fences this store's generation: every later `commit` is refused `GenerationFenced`, writing nothing. Called by a
   * restore at once after its intent is recorded, in the same synchronous step (`OpenedGeneration.restore`), so no
   * commit of the old generation falls after the intent. Never lifted: the generation is superseded.
   */
  fence(reason: string): void {
    if (this.#fenced === null) this.#fenced = reason;
  }

  /** Whether a restore has fenced this store's generation. */
  get fenced(): boolean {
    return this.#fenced !== null;
  }

  close(): void {
    if (this.#db.isOpen) this.#db.close();
  }

  #head(): Head {
    const commit = (this.#db.prepare('SELECT coalesce(max(n), 0) AS n FROM commits').get() as { n: number }).n;
    const seq = (this.#db.prepare('SELECT coalesce(max(seq), 0) AS seq FROM entries').get() as { seq: number }).seq;
    return { commit, seq };
  }
}

/** Opens the local store at `file` (the oracle's bridge, `test/support/node-store-driver.ts`, calls this). */
export function openNodeStore(file: string, genesis: string): NodeStore {
  return NodeStore.open(file, genesis);
}
