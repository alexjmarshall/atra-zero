// The restore journal (Part 8, section 10, S7 and A73; Part 11, section 8, pin 5
// and section 9, R3): its own SQLite file outside every generation directory,
// holding the never-decreasing restore counter, intents, witnesses and session anchors.
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { requireDurableHost } from './durability.ts';
import { GenerationLocked } from './log-inspector.ts';
import { StoreDamaged } from './store.ts';

/** SQLite's result code for a file it cannot open, which `mode=rw` returns for an absent one. */
const SQLITE_CANTOPEN = 14;

const JOURNAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS counter (
  k INTEGER PRIMARY KEY CHECK (k = 0),
  v INTEGER NOT NULL CHECK (v >= 0)
) STRICT;
INSERT OR IGNORE INTO counter (k, v) VALUES (0, 0);
CREATE TABLE IF NOT EXISTS intents (
  generation INTEGER PRIMARY KEY CHECK (generation >= 2),
  id TEXT NOT NULL UNIQUE,
  copy TEXT NOT NULL,
  counter INTEGER NOT NULL CHECK (counter >= 2),
  source_generation INTEGER NOT NULL CHECK (source_generation >= 1)
) STRICT;
CREATE TABLE IF NOT EXISTS witnesses (
  generation INTEGER PRIMARY KEY CHECK (generation >= 1),
  intent TEXT,
  copy TEXT,
  counter INTEGER NOT NULL CHECK (counter >= 1)
) STRICT;
CREATE TABLE IF NOT EXISTS anchors (
  generation INTEGER NOT NULL CHECK (generation >= 1),
  commit_n INTEGER NOT NULL CHECK (commit_n >= 1),
  digest TEXT NOT NULL,
  PRIMARY KEY (generation, commit_n)
) STRICT;
CREATE TABLE IF NOT EXISTS copies (
  identity TEXT PRIMARY KEY,
  source_generation INTEGER NOT NULL CHECK (source_generation >= 1),
  at INTEGER NOT NULL CHECK (at >= 0),
  file TEXT NOT NULL
) STRICT;
`;

const JOURNAL_TABLES = ['counter', 'intents', 'witnesses', 'anchors', 'copies'] as const;

export type DamageKind = 'genesis' | 'schema' | 'chain' | 'gap' | 'batch' | 'ledger' | 'generation' | 'anchor';

/** Opening refused a store or installation (Part 8, section 9 and R2; notice `book-damaged`). */
export class BookDamaged extends Error {
  readonly failed: DamageKind;
  readonly report: string;

  constructor(failed: DamageKind, report: string) {
    super(`${failed}: ${report}`);
    this.name = 'BookDamaged';
    this.failed = failed;
    this.report = report;
  }
}

/**
 * Another opener holds the restore journal's lock. It is a `GenerationLocked`: a
 * competing opener is refused the campaign however far it got before meeting the lock.
 */
export class JournalLocked extends GenerationLocked {
  constructor(message: string) {
    super(message);
    this.name = 'JournalLocked';
  }
}

export interface IntentRecord {
  readonly generation: number;
  readonly intent: string;
  readonly copy: string;
  readonly counter: number;
  readonly sourceGeneration: number;
}

export interface WitnessRecord {
  readonly generation: number;
  readonly intent: string | null;
  readonly copy: string | null;
  readonly counter: number;
}

export interface AnchorRecord {
  readonly generation: number;
  readonly commit: number;
  readonly digest: string;
}

export interface CopyCatalogEntry {
  readonly identity: string;
  readonly sourceGeneration: number;
  readonly at: number;
  readonly file: string;
}

export interface JournalState {
  readonly counter: number;
  readonly latestIntent: IntentRecord | null;
  readonly latestWitness: WitnessRecord | null;
}

/** Persistent restore journal kept outside every generation's directory (S7, A73). */
export class NodeJournal {
  /** The connection reads go through: read-only until a write is authorised, then the writer. */
  #db: DatabaseSync;
  #settled: boolean;
  /** For `openExisting`: the journal's path, its read-only verifier, and its held lock. */
  readonly #file: string | null;
  readonly #reader: DatabaseSync | null;
  readonly #lock: DatabaseSync | null;

  private constructor(db: DatabaseSync, settled: boolean, existing?: { file: string; lock: DatabaseSync }) {
    this.#db = db;
    this.#settled = settled;
    this.#file = existing?.file ?? null;
    this.#reader = existing ? db : null;
    this.#lock = existing?.lock ?? null;
  }

  /**
   * Opens the journal at `file`, creating its schema only when the database is empty.
   * An existing database missing any journal table or its counter row fails closed
   * without altering the file's journal mode.
   */
  static open(file: string): NodeJournal {
    requireDurableHost(); // Part 11, section 19: refuse before touching campaign state
    return NodeJournal.#open(file);
  }

  /**
   * Opens a journal that must already exist, as every opening of a published campaign
   * does (Part 8, section 9 step 2; section 10): an empty database, such as a journal
   * truncated to nothing, fails closed as `StoreDamaged` before anything is written
   * to it, its journal mode included. Only a new campaign creates its journal (`open`).
   * SQLite opens the file without create, so a path that vanishes after any caller's
   * check stays absent (M0.F1.3 round 2).
   *
   * Verification is read-only (the designer's ruling on issue #14, M0.F1.3 round 3):
   * the journal is read through a SQLite read-only connection, which sees every
   * committed record, those still in a WAL a killed process left included, and never
   * checkpoints, truncates, deletes or rewrites the database or its WAL, not even when
   * it closes. Only the first write opens a read-write connection, settling the
   * journal's write settings then. An exclusive lock on `<file>.lock` (an operating
   * system lock SQLite holds, released by the kernel if the process dies, as the log
   * inspector's) is taken before verification and held until `close`, so no other
   * opener can write between what was verified and what is written. Another holder
   * makes this throw `JournalLocked` at once.
   */
  static openExisting(file: string): NodeJournal {
    requireDurableHost(); // Part 11, section 19: refuse before touching campaign state
    const lock = NodeJournal.#takeLock(file);
    try {
      const db = NodeJournal.#openExistingOnly(file, 'ro');
      try {
        db.exec('PRAGMA foreign_keys = ON');
        if (NodeJournal.#inspect(db, file) !== 'journal') {
          throw new StoreDamaged(`${file} is not a restore journal: it is empty`);
        }
        return new NodeJournal(db, false, { file, lock });
      } catch (error) {
        db.close();
        throw error;
      }
    } catch (error) {
      NodeJournal.#release(lock);
      throw error;
    }
  }

  static #takeLock(file: string): DatabaseSync {
    const lock = new DatabaseSync(`${file}.lock`);
    try {
      lock.exec('PRAGMA busy_timeout = 0');
      lock.exec('BEGIN EXCLUSIVE');
      return lock;
    } catch (error) {
      lock.close();
      if (/locked|busy/i.test(String(error))) throw new JournalLocked(`${file} is locked by another opener`);
      throw error;
    }
  }

  static #release(lock: DatabaseSync): void {
    try {
      if (lock.isTransaction) lock.exec('ROLLBACK');
    } finally {
      lock.close();
    }
  }

  static #open(file: string): NodeJournal {
    const db = new DatabaseSync(file);
    try {
      db.exec('PRAGMA foreign_keys = ON');
      const found = NodeJournal.#inspect(db, file);
      if (found === 'journal') {
        NodeJournal.#settle(db);
        return new NodeJournal(db, true);
      }
      NodeJournal.#settle(db);
      db.exec('BEGIN IMMEDIATE');
      try {
        if (NodeJournal.#objects(db) === 0) {
          db.exec(JOURNAL_SCHEMA);
        } else {
          NodeJournal.#check(db, file);
        }
        db.exec('COMMIT');
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
      return new NodeJournal(db, true);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  static #inspect(db: DatabaseSync, file: string): 'empty' | 'journal' {
    db.exec('BEGIN');
    try {
      if (NodeJournal.#objects(db) === 0) return 'empty';
      NodeJournal.#check(db, file);
      return 'journal';
    } finally {
      if (db.isTransaction) db.exec('COMMIT');
    }
  }

  static #objects(db: DatabaseSync): number {
    return (db.prepare('SELECT count(*) AS n FROM sqlite_schema').get() as { n: number }).n;
  }

  static #check(db: DatabaseSync, file: string): void {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as { name: string }[];
    const names = new Set(tables.map((t) => t.name));
    for (const table of JOURNAL_TABLES) {
      if (!names.has(table)) throw new StoreDamaged(`${file} is not a restore journal: missing ${table} table`);
    }
    const row = db.prepare('SELECT v FROM counter WHERE k = 0').get() as { v: number } | undefined;
    if (row === undefined) throw new StoreDamaged(`${file} is damaged: missing counter row`);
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
        throw new StoreDamaged(`${file} is not a restore journal: it is missing`);
      }
      throw error;
    }
  }

  /**
   * Authorises writing: for a journal opened by `openExisting`, opens its read-write
   * connection under the lock still held since verification, and settles the write
   * settings there before the first write. Reads then go through the writer.
   */
  #writable(): void {
    if (this.#settled) return;
    if (this.#file !== null) {
      const writer = NodeJournal.#openExistingOnly(this.#file, 'rw');
      try {
        writer.exec('PRAGMA foreign_keys = ON');
        NodeJournal.#settle(writer);
      } catch (error) {
        writer.close();
        throw error;
      }
      this.#db = writer;
    } else {
      NodeJournal.#settle(this.#db);
    }
    this.#settled = true;
  }

  static #settle(db: DatabaseSync): void {
    const mode = db.prepare('PRAGMA journal_mode = WAL').get() as { journal_mode: string };
    if (mode.journal_mode !== 'wal') throw new Error(`journal would not take WAL: ${mode.journal_mode}`);
    db.exec('PRAGMA synchronous = FULL');
    if (process.platform === 'darwin') db.exec('PRAGMA fullfsync = 1; PRAGMA checkpoint_fullfsync = 1');
    const sync = db.prepare('PRAGMA synchronous').get() as { synchronous: number };
    if (sync.synchronous !== 2) throw new Error(`journal would not take synchronous=FULL: ${sync.synchronous}`);
  }

  /** Reads the counter, latest intent and latest witness inside one read transaction. */
  state(): JournalState {
    const db = this.#db;
    db.exec('BEGIN');
    try {
      const counter = (db.prepare('SELECT v FROM counter WHERE k = 0').get() as { v: number }).v;
      const intentRow = db
        .prepare('SELECT generation, id, copy, counter, source_generation FROM intents ORDER BY generation DESC LIMIT 1')
        .get() as { generation: number; id: string; copy: string; counter: number; source_generation: number } | undefined;
      const witnessRow = db
        .prepare('SELECT generation, intent, copy, counter FROM witnesses ORDER BY generation DESC LIMIT 1')
        .get() as { generation: number; intent: string | null; copy: string | null; counter: number } | undefined;
      return Object.freeze({
        counter,
        latestIntent: intentRow
          ? Object.freeze({
              generation: intentRow.generation,
              intent: intentRow.id,
              copy: intentRow.copy,
              counter: intentRow.counter,
              sourceGeneration: intentRow.source_generation,
            })
          : null,
        latestWitness: witnessRow
          ? Object.freeze({
              generation: witnessRow.generation,
              intent: witnessRow.intent,
              copy: witnessRow.copy,
              counter: witnessRow.counter,
            })
          : null,
      });
    } finally {
      db.exec('COMMIT');
    }
  }

  /** Witnesses generation 1 at campaign creation (Part 8, section 10 and B0). */
  witnessInitial(): WitnessRecord {
    this.#writable();
    const db = this.#db;
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db
        .prepare('SELECT generation, intent, copy, counter FROM witnesses WHERE generation = 1')
        .get() as { generation: number; intent: string | null; copy: string | null; counter: number } | undefined;
      if (existing) {
        if (existing.intent !== null || existing.copy !== null || existing.counter !== 1) {
          throw new BookDamaged('generation', 'generation 1 witness does not match initial campaign');
        }
        db.exec('COMMIT');
        return Object.freeze(existing);
      }
      const counter = (db.prepare('SELECT v FROM counter WHERE k = 0').get() as { v: number }).v;
      if (counter !== 0) throw new BookDamaged('generation', `initial witness expected counter 0, found ${counter}`);
      db.prepare('UPDATE counter SET v = 1 WHERE k = 0').run();
      db.prepare('INSERT INTO witnesses (generation, intent, copy, counter) VALUES (1, NULL, NULL, 1)').run();
      db.exec('COMMIT');
      return Object.freeze({ generation: 1, intent: null, copy: null, counter: 1 });
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Increments the restore counter and records a new restore intent in one durable commit. */
  reserveIntent(copyIdentity: string, sourceGeneration: number): IntentRecord {
    if (!/^[0-9a-f]{64}$/.test(copyIdentity)) throw new RangeError(`invalid copy identity: ${copyIdentity}`);
    this.#writable();
    const db = this.#db;
    db.exec('BEGIN IMMEDIATE');
    try {
      const current = (db.prepare('SELECT v FROM counter WHERE k = 0').get() as { v: number }).v;
      if (current < 1) throw new BookDamaged('generation', 'cannot reserve restore intent before generation 1 exists');
      const next = current + 1;
      const intent = `intent-${next}-${copyIdentity.slice(0, 16)}`;
      db.prepare('UPDATE counter SET v = ? WHERE k = 0').run(next);
      db.prepare('INSERT INTO intents (generation, id, copy, counter, source_generation) VALUES (?, ?, ?, ?, ?)').run(
        next,
        intent,
        copyIdentity,
        next,
        sourceGeneration,
      );
      db.exec('COMMIT');
      return Object.freeze({ generation: next, intent, copy: copyIdentity, counter: next, sourceGeneration });
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Records a witness for an installed generation, idempotently if already witnessed identically. */
  recordWitness(intent: IntentRecord): WitnessRecord {
    this.#writable();
    const db = this.#db;
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db
        .prepare('SELECT generation, intent, copy, counter FROM witnesses WHERE generation = ?')
        .get(intent.generation) as { generation: number; intent: string | null; copy: string | null; counter: number } | undefined;
      if (existing) {
        if (existing.intent !== intent.intent || existing.copy !== intent.copy || existing.counter !== intent.counter) {
          throw new BookDamaged('generation', `witness mismatch for generation ${intent.generation}`);
        }
        db.exec('COMMIT');
        return Object.freeze(existing);
      }
      db.prepare('INSERT INTO witnesses (generation, intent, copy, counter) VALUES (?, ?, ?, ?)').run(
        intent.generation,
        intent.intent,
        intent.copy,
        intent.counter,
      );
      db.exec('COMMIT');
      return Object.freeze({
        generation: intent.generation,
        intent: intent.intent,
        copy: intent.copy,
        counter: intent.counter,
      });
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Looks up the intent row for `generation`, or null if none exists. */
  intentFor(generation: number): IntentRecord | null {
    const row = this.#db
      .prepare('SELECT generation, id, copy, counter, source_generation FROM intents WHERE generation = ?')
      .get(generation) as
      | { generation: number; id: string; copy: string; counter: number; source_generation: number }
      | undefined;
    return row
      ? Object.freeze({
          generation: row.generation,
          intent: row.id,
          copy: row.copy,
          counter: row.counter,
          sourceGeneration: row.source_generation,
        })
      : null;
  }

  /** Looks up the witness row for `generation`, or null if none exists. */
  witnessFor(generation: number): WitnessRecord | null {
    const row = this.#db
      .prepare('SELECT generation, intent, copy, counter FROM witnesses WHERE generation = ?')
      .get(generation) as { generation: number; intent: string | null; copy: string | null; counter: number } | undefined;
    return row ? Object.freeze(row) : null;
  }

  /** Records a session anchor for `generation` at `commit` with its prefix `digest` (A73). */
  recordAnchor(generation: number, commit: number, digest: string): AnchorRecord {
    if (!/^[0-9a-f]{64}$/.test(digest)) throw new RangeError(`invalid anchor digest: ${digest}`);
    this.#writable();
    const db = this.#db;
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db
        .prepare('SELECT generation, commit_n, digest FROM anchors WHERE generation = ? AND commit_n = ?')
        .get(generation, commit) as { generation: number; commit_n: number; digest: string } | undefined;
      if (existing) {
        if (existing.digest !== digest) {
          throw new BookDamaged('anchor', `anchor digest mismatch at generation ${generation}, commit ${commit}`);
        }
        db.exec('COMMIT');
        return Object.freeze({ generation, commit, digest });
      }
      db.prepare('INSERT INTO anchors (generation, commit_n, digest) VALUES (?, ?, ?)').run(generation, commit, digest);
      db.exec('COMMIT');
      return Object.freeze({ generation, commit, digest });
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Returns the latest anchor for `generation`, or null if none exists yet. */
  latestAnchor(generation: number): AnchorRecord | null {
    const row = this.#db
      .prepare('SELECT generation, commit_n, digest FROM anchors WHERE generation = ? ORDER BY commit_n DESC LIMIT 1')
      .get(generation) as { generation: number; commit_n: number; digest: string } | undefined;
    return row ? Object.freeze({ generation: row.generation, commit: row.commit_n, digest: row.digest }) : null;
  }

  /** Records metadata for a checked copy so its source generation is preserved across processes. */
  recordCopy(entry: CopyCatalogEntry): void {
    this.#writable();
    const db = this.#db;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT OR IGNORE INTO copies (identity, source_generation, at, file) VALUES (?, ?, ?, ?)').run(
        entry.identity,
        entry.sourceGeneration,
        entry.at,
        entry.file,
      );
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  lookupCopy(identity: string): CopyCatalogEntry | null {
    const row = this.#db
      .prepare('SELECT identity, source_generation, at, file FROM copies WHERE identity = ?')
      .get(identity) as { identity: string; source_generation: number; at: number; file: string } | undefined;
    return row
      ? Object.freeze({
          identity: row.identity,
          sourceGeneration: row.source_generation,
          at: row.at,
          file: row.file,
        })
      : null;
  }

  /** Closes the writer (if a write opened one), then the read-only verifier, then releases the lock. */
  close(): void {
    try {
      if (this.#db.isOpen) this.#db.close();
      if (this.#reader !== null && this.#reader.isOpen) this.#reader.close();
    } finally {
      if (this.#lock !== null && this.#lock.isOpen) NodeJournal.#release(this.#lock);
    }
  }
}
