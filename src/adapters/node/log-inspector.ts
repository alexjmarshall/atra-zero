// The local log inspector (Part 11, section 8, pin 4; Part 8, S3 and A71).
//
// SQLite drops a torn or uncommitted tail of its write-ahead log when it opens the
// file, and says nothing. This inspector runs **before** any connection to the store
// opens, reads the log itself, and reports each tail SQLite would discard, so the
// opening can record it in its `tails` and send its notice.
//
// In order, under an exclusive lock on the generation's directory:
//
// 1. **The header.** The page size is checked before anything is read as frames, then
//    the header's checksum. A header that is whole but damaged fails closed: nothing
//    is written, and the store must not be opened (SQLite would silently treat the
//    whole log as empty). A log shorter than its header is a tear at offset 0.
// 2. **The frames.** Each frame is valid while its salts match the header's and its
//    checksum continues the chain, as SQLite's own recovery reads it. The log's
//    committed end is the end of the last valid frame that commits.
// 3. **The tail.** Bytes after the committed end are a tear when they belong to this
//    log instance: frames carrying the header's salts, and a last fragment too short
//    to be a frame header. Frames carrying other salts are an earlier log's leftovers,
//    overwritten from the start when the log was reused, and are not a tear, nor part
//    of one: a tear ends where they begin.
// 4. **The pending list.** A tear's report is added to one file of pending reports,
//    written as a temporary file, fsynced and renamed, with the directory fsynced. It
//    is a list, because the opening that would record the first tear can itself be
//    torn. Each report's identity names the log instance (its salts), the tear's
//    offset and length, and a digest of its bytes, so a second tear is never taken
//    for the first, and a tear seen again is never reported twice.
// 5. **The tail cut away.** Only once its report is durable, the log is truncated to
//    its committed end and fsynced. SQLite would discard those bytes anyway; cutting
//    them stops the next commit, appended at the committed end, from leaving
//    fragments of the old tear behind it that would read as a new one.
//
// The opening records every pending report (A71): the store `openGeneration` opens
// reports them through the store port's `tails()`. Once its commit is durable it
// calls `forgetRecorded`, which removes those reports by rename or unlink, with the
// directory fsynced. A kill anywhere leaves either the report pending or the tear
// still in the log to be found again with the same identity.
//
// **The lock** is an exclusive lock held by SQLite on a separate lock file in the
// directory (`BEGIN EXCLUSIVE`), an operating-system lock the kernel releases when
// the process dies, so a killed inspector never leaves a stale lock. It excludes
// other inspectors and every other opener. **`openGeneration` is the opening:** it
// takes the lock, inspects with no connection to the store open (pin 4), opens the
// store under the same lock and holds it until the store closes, so no second opener
// can inspect, or cut the tail of, a log between this inspection and this store, or
// while this store is live. An opener that holds the lock already passes it to
// `inspectHeld` and `forgetHeld`; `inspectGeneration` and `forgetRecorded` take and
// release their own, for a caller holding none.
//
// Every step is synchronous, so a test's hook (`onStep`) runs while the lock is held.
import { closeSync, existsSync, fsyncSync, ftruncateSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { canonicalJson } from '../../core/canonical.ts';
import { sha256, toHex } from '../../core/hash.ts';
import type { TailReport } from '../../core/ports/store.ts';
import { readJson } from '../../core/strict-json.ts';
import { NodeStore } from './store.ts';

/** The store's file inside a generation's directory. */
export const STORE_FILE = 'store.sqlite';
/** The pending reports, a list written by temporary file, fsync and rename. */
export const PENDING_FILE = 'tail-reports.json';
/** The lock file; SQLite holds the lock on it. */
export const LOCK_FILE = 'inspector.lock';

const WAL_HEADER = 32;
const FRAME_HEADER = 24;
const WAL_VERSION = 3007000;

/** The steps the inspector stops at, in order, for crash tests (the oracle's bridge names them). */
export type InspectorStep =
  | 'locked'
  | 'header-checked'
  | 'tail-found'
  | 'pending-temp-written'
  | 'pending-temp-synced'
  | 'pending-renamed'
  | 'pending-dir-synced'
  | 'tail-truncated'
  | 'pending-cleared'
  | 'clear-dir-synced';

export type StepHook = (step: InspectorStep) => void;

/** The log, or the pending list, is damaged in a way no tear explains: the store must not open. */
export class LogDamaged extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LogDamaged';
  }
}

/** Another process (or another holder in this one) has the generation's lock. */
export class GenerationLocked extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GenerationLocked';
  }
}

/** A tail SQLite would discard: where it starts, how long it is, and its report. */
export interface Tail {
  readonly offset: number;
  readonly report: TailReport;
}

/** What the log holds, as SQLite's recovery would read it. */
export interface WalReading {
  /** 0 when there is no whole header. */
  readonly pageSize: number;
  /** The header's two salts as 16 hex digits, or null when there is no whole header. */
  readonly salts: string | null;
  /** Valid frames up to the last commit. */
  readonly committedFrames: number;
  /** Where the committed log ends: SQLite keeps everything before and drops everything after. */
  readonly committedEnd: number;
  /** The tear after the committed end, if the bytes there belong to this log instance. */
  readonly tail: Tail | null;
}

/**
 * Reads a write-ahead log's bytes as SQLite's recovery would, writing nothing.
 * Throws `LogDamaged` for a whole header that is damaged: a wrong magic number or
 * version, a page size SQLite can't have (checked before any frame is read), or a
 * checksum that doesn't match.
 */
export function readWal(bytes: Uint8Array): WalReading {
  const length = bytes.length;
  if (length === 0) return { pageSize: 0, salts: null, committedFrames: 0, committedEnd: 0, tail: null };
  if (length < WAL_HEADER) {
    // Torn while its header was written: nothing in it can be read, so SQLite reads
    // the log as empty and the whole of it is the tear.
    return { pageSize: 0, salts: null, committedFrames: 0, committedEnd: 0, tail: tear(bytes, 0, 'none') };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0);
  if (magic !== 0x377f0682 && magic !== 0x377f0683) throw new LogDamaged(`the log's header is damaged: magic ${magic.toString(16)}`);
  const bigEndian = (magic & 1) === 1;
  const version = view.getUint32(4);
  if (version !== WAL_VERSION) throw new LogDamaged(`the log's header is damaged: version ${version}`);
  const pageSize = view.getUint32(8);
  if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0) {
    throw new LogDamaged(`the log's header is damaged: page size ${pageSize}`);
  }
  let [s0, s1] = checksum(view, 0, 24, bigEndian, 0, 0);
  if (s0 !== view.getUint32(24) || s1 !== view.getUint32(28)) throw new LogDamaged("the log's header is damaged: its checksum doesn't match");
  const salt1 = view.getUint32(16), salt2 = view.getUint32(20);
  const salts = hex32(salt1) + hex32(salt2);

  const frameSize = FRAME_HEADER + pageSize;
  let offset = WAL_HEADER, frames = 0, committedFrames = 0, committedEnd = WAL_HEADER;
  while (offset + frameSize <= length) {
    if (view.getUint32(offset + 8) !== salt1 || view.getUint32(offset + 12) !== salt2) break;
    if (view.getUint32(offset) === 0) break;
    [s0, s1] = checksum(view, offset, 8, bigEndian, s0, s1);
    [s0, s1] = checksum(view, offset + FRAME_HEADER, pageSize, bigEndian, s0, s1);
    if (s0 !== view.getUint32(offset + 16) || s1 !== view.getUint32(offset + 20)) break;
    offset += frameSize;
    frames += 1;
    if (view.getUint32(offset - frameSize + 4) !== 0) {
      committedFrames = frames;
      committedEnd = offset;
    }
  }

  // The tear is this log instance's bytes after the committed end, and only those: it
  // runs over whole frames carrying the header's salts, and then over a last
  // fragment whose salts, as far as it holds them, are the header's. It stops at the
  // first frame or fragment with another salt, an earlier log's leftover (pin 4: told
  // apart "by their salts"), so such bytes are neither counted in its bytes nor hashed
  // into its identity. A salt word is compared wherever the fragment holds all four of
  // its bytes (the first from 12 bytes, both from 16), not only in a whole frame header.
  const ours = (at: number): boolean => {
    const left = length - at;
    if (left >= 12 && view.getUint32(at + 8) !== salt1) return false;
    if (left >= 16 && view.getUint32(at + 12) !== salt2) return false;
    return true;
  };
  let tail: Tail | null = null;
  if (committedEnd < length && ours(committedEnd)) {
    let end = committedEnd;
    while (end < length && ours(end)) end = Math.min(end + frameSize, length);
    tail = tear(bytes, committedEnd, salts, end);
  }
  return { pageSize, salts, committedFrames, committedEnd, tail };
}

/** SQLite's log checksum over `n` bytes (a multiple of 8) from `at`, continuing from `s0, s1`. */
function checksum(view: DataView, at: number, n: number, bigEndian: boolean, s0: number, s1: number): [number, number] {
  const little = !bigEndian;
  for (let i = at; i < at + n; i += 8) {
    s0 = (s0 + view.getUint32(i, little) + s1) >>> 0;
    s1 = (s1 + view.getUint32(i + 4, little) + s0) >>> 0;
  }
  return [s0, s1];
}

function hex32(n: number): string {
  return n.toString(16).padStart(8, '0');
}

function tear(bytes: Uint8Array, offset: number, salts: string, end = bytes.length): Tail {
  const torn = bytes.subarray(offset, end);
  const digest = toHex(sha256(torn)).slice(0, 16);
  return {
    offset,
    report: Object.freeze({ identity: `wal:${salts}:${offset}+${torn.length}:${digest}`, bytes: torn.length }),
  };
}

/** A lock on a generation's directory; held until released, and released once. */
export interface GenerationLock {
  /** The generation's directory the lock is on. */
  readonly directory: string;
  /** True until `release`. */
  readonly held: boolean;
  release(): void;
}

/**
 * Takes the exclusive lock on a generation's directory, or throws `GenerationLocked`
 * at once if anyone holds it. The kernel releases it if the process dies.
 */
export function lockGeneration(directory: string): GenerationLock {
  const db = new DatabaseSync(join(directory, LOCK_FILE));
  try {
    db.exec('PRAGMA busy_timeout = 0');
    db.exec('BEGIN EXCLUSIVE');
  } catch (error) {
    db.close();
    if (/locked|busy/i.test(String(error))) throw new GenerationLocked(`${directory} is locked by another opener or inspector`);
    throw error;
  }
  let held = true;
  return {
    directory,
    get held(): boolean {
      return held;
    },
    release(): void {
      if (!held) return;
      held = false;
      try {
        if (db.isTransaction) db.exec('ROLLBACK');
      } finally {
        db.close();
      }
    },
  };
}

/**
 * Inspects the generation in `directory` before its store opens: reports a torn tail
 * of its log, keeps the report pending, durably, and returns every pending report,
 * oldest first. Throws `LogDamaged`, writing nothing, if the log's header or the
 * pending list is damaged.
 */
export function inspectGeneration(directory: string, onStep?: StepHook): readonly TailReport[] {
  const lock = lockGeneration(directory);
  try {
    return inspectHeld(lock, onStep);
  } finally {
    lock.release();
  }
}

/**
 * `inspectGeneration` under a lock the caller already holds, and keeps holding: the
 * opening's inspection, so nothing can change the log between it and the store's
 * opening. Throws if the lock has been released.
 */
export function inspectHeld(lock: GenerationLock, onStep?: StepHook): readonly TailReport[] {
  mustHold(lock);
  const step = onStep ?? (() => {});
  const directory = lock.directory;
  step('locked');
  const log = join(directory, STORE_FILE + '-wal');
  const bytes = existsSync(log) ? readFileSync(log) : new Uint8Array(0);
  const reading = readWal(bytes);
  const pending = readPending(directory);
  step('header-checked');
  if (reading.tail === null) return pending;
  step('tail-found');
  const { report } = reading.tail;
  let reports = pending;
  if (!pending.some((r) => r.identity === report.identity)) {
    reports = Object.freeze([...pending, report]);
    writePending(directory, reports, step);
  } else {
    // A retry after a kill between the list's rename and its directory's fsync finds
    // the report already visible but its name maybe not yet durable: make it durable
    // before the tail, the other evidence of the tear, is cut away.
    syncDirectory(directory);
    step('pending-dir-synced');
  }
  // The report is durable: cut the tail SQLite would drop, so no fragment of it
  // outlives the next commit to be read as another tear.
  const fd = openSync(log, 'r+');
  try {
    ftruncateSync(fd, reading.committedEnd);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  step('tail-truncated');
  return reports;
}

/**
 * Forgets the pending reports whose identities an opening has recorded, once that
 * opening's commit is durable. Identities not pending are ignored, so a retry after a
 * kill is harmless.
 */
export function forgetRecorded(directory: string, identities: readonly string[], onStep?: StepHook): void {
  const lock = lockGeneration(directory);
  try {
    forgetHeld(lock, identities, onStep);
  } finally {
    lock.release();
  }
}

/** `forgetRecorded` under a lock the caller already holds, and keeps holding. */
export function forgetHeld(lock: GenerationLock, identities: readonly string[], onStep?: StepHook): void {
  mustHold(lock);
  const step = onStep ?? (() => {});
  const directory = lock.directory;
  const pending = readPending(directory);
  const keep = pending.filter((r) => !identities.includes(r.identity));
  if (keep.length === pending.length) return;
  if (keep.length === 0) unlinkSync(join(directory, PENDING_FILE));
  else replaceFile(directory, PENDING_FILE, pendingText(keep), () => {});
  step('pending-cleared');
  syncDirectory(directory);
  step('clear-dir-synced');
}

function mustHold(lock: GenerationLock): void {
  if (!lock.held) throw new Error(`the lock on ${lock.directory} has been released`);
}

/** A generation opened under its lock: the store, the reports pending at its opening, and the lock. */
export interface OpenedGeneration {
  /** The store, whose `tails()` gives the reports still pending: `pending`, less those forgotten since. */
  readonly store: NodeStore;
  /** Every pending report, oldest first, for the opening to record in its `tails` (A71). */
  readonly pending: readonly TailReport[];
  /** Forgets reports the opening has recorded, once its commit is durable, under the held lock. */
  forgetRecorded(identities: readonly string[], onStep?: StepHook): void;
  /** Closes the store, then releases the lock. */
  close(): void;
}

/**
 * Opens the generation in `directory`: takes its lock (or throws `GenerationLocked`),
 * inspects its log with no connection to the store open, then opens the store, and
 * holds the one lock until `close`. Throws `LogDamaged` without opening the store, and
 * releases the lock on any failure.
 *
 * The store must already exist (`NodeStore.openExisting`: verified read-only, never
 * created; M0.F1.3b), unless `options.create` is set, which only a new campaign's
 * first generation passes, creating its store as `NodeStore.open` does.
 */
export function openGeneration(
  directory: string,
  genesis: string,
  onStep?: StepHook,
  options: { readonly create?: boolean } = {},
): OpenedGeneration {
  const lock = lockGeneration(directory);
  let store: NodeStore;
  let pending: readonly TailReport[];
  // The live pending list the store's `tails()` reads through the port: the opening's
  // reports, less each one forgotten under this lock.
  let live: readonly TailReport[] = Object.freeze([]);
  try {
    pending = inspectHeld(lock, onStep);
    live = pending;
    const file = join(directory, STORE_FILE);
    store = options.create === true ? NodeStore.open(file, genesis, () => live) : NodeStore.openExisting(file, genesis, () => live);
  } catch (error) {
    lock.release();
    throw error;
  }
  return {
    store,
    pending,
    forgetRecorded(identities: readonly string[], step?: StepHook): void {
      forgetHeld(lock, identities, step);
      live = Object.freeze(live.filter((r) => !identities.includes(r.identity)));
    },
    close(): void {
      try {
        store.close();
      } finally {
        lock.release();
      }
    },
  };
}

function readPending(directory: string): readonly TailReport[] {
  const file = join(directory, PENDING_FILE);
  if (!existsSync(file)) return Object.freeze([]);
  let parsed: unknown;
  try {
    parsed = readJson(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new LogDamaged(`the pending tail reports are damaged: ${String(error)}`);
  }
  const list = (parsed as { reports?: unknown } | null)?.reports;
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length !== 1 || !Array.isArray(list)) {
    throw new LogDamaged('the pending tail reports are damaged: not a list of reports');
  }
  return Object.freeze(
    list.map((item: unknown) => {
      const r = item as { identity?: unknown; bytes?: unknown } | null;
      if (r === null || typeof r !== 'object' || Object.keys(r).length !== 2 || typeof r.identity !== 'string' || r.identity === '' || !Number.isSafeInteger(r.bytes) || (r.bytes as number) < 1) {
        throw new LogDamaged('the pending tail reports are damaged: a report is malformed');
      }
      return Object.freeze({ identity: r.identity, bytes: r.bytes as number });
    }),
  );
}

function pendingText(reports: readonly TailReport[]): string {
  return canonicalJson({ reports: reports.map((r) => ({ identity: r.identity, bytes: r.bytes })) }) + '\n';
}

function writePending(directory: string, reports: readonly TailReport[], step: StepHook): void {
  replaceFile(directory, PENDING_FILE, pendingText(reports), step);
  step('pending-renamed');
  syncDirectory(directory);
  step('pending-dir-synced');
}

/** Writes `name` whole by a temporary file, fsynced, then renamed over it. */
function replaceFile(directory: string, name: string, text: string, step: StepHook): void {
  const temp = join(directory, name + '.tmp');
  const fd = openSync(temp, 'w');
  try {
    const data = Buffer.from(text, 'utf8');
    let written = 0;
    while (written < data.length) written += writeSync(fd, data, written, data.length - written);
    step('pending-temp-written');
    fsyncSync(fd);
    step('pending-temp-synced');
  } finally {
    closeSync(fd);
  }
  renameSync(temp, join(directory, name));
}

/**
 * Fsyncs a directory, so a rename or unlink in it is durable. Windows can't open a
 * directory for fsync from Node; there the step is skipped, as M0.10's generations
 * skip it (NTFS journals the rename's metadata itself).
 */
function syncDirectory(directory: string): void {
  if (process.platform === 'win32') return;
  const fd = openSync(directory, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
