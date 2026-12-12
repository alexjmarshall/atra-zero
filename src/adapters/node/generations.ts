// Local generations and restore journal wiring (Part 8, sections 9 and 10, A73;
// Part 11, section 8, pin 5, section 9, R3 and section 12, G4).
//
// Each generation lives in its own directory (`g1/`, `g2/`, ...) beside a
// standalone restore journal (`journal.sqlite`). Restores stage a full store in
// `g<N>.tmp/`, fsync its files and directory, and install it by renaming the
// directory into place (pin 5). Opening reconciles any unwitnessed installation
// matching the latest intent, checks the copied prefix and any session anchors,
// and writes any owed anchor before returning.
import {
  closeSync,
  existsSync,
  fsyncSync,
  readSync,
  writeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { canonicalJson, type Json } from '../../core/canonical.ts';
import { readJson, StrictJsonError } from '../../core/strict-json.ts';
import {
  anchorDigest,
  copyIdentity,
  copyIdentityDigest,
  FormatRefused,
  PrefixReader,
  PrefixWriter,
  readPrefix,
  writePrefix,
  type FormatCommit,
} from '../../core/format.ts';
import { admitGenesis, newPlayGenesis, type Genesis } from '../../core/genesis.ts';
import type { CommitPlan, Head, StoredCommit, TailReport } from '../../core/ports/store.ts';
import { commitRow } from '../../core/row.ts';
import { sessionOpened, type CopyTaken, type SessionCopy } from '../../core/copies.ts';
import { osRandomness } from './randomness.ts';
import { GenerationFenced, NodeStore, StoreDamaged } from './store.ts';
import {
  LogDamaged,
  openGeneration as inspectAndOpenGeneration,
  type OpenedGeneration as InspectedGeneration,
} from './log-inspector.ts';
import { requireDurableHost, syncDirectory } from './durability.ts';
import {
  BookDamaged,
  NodeJournal,
  type AnchorRecord,
  type CopyCatalogEntry,
  type IntentRecord,
  type JournalState,
  type WitnessRecord,
} from './journal.ts';

export type RestoreStep = 'after-intent' | 'mid-build' | 'before-rename' | 'after-rename' | 'after-witness';

export interface CheckedCopy {
  readonly identity: string;
  readonly file: string;
  readonly at: number;
  readonly sourceGeneration: number;
}

/** The steps of taking a checked copy a test may act at (M0.F1.4): `published` falls after the rename, before the read-back. */
export type CopyStep = 'published';

/** How a checked copy is taken: the bounds of its portions, and a test's hook. */
export interface CopyOptions {
  /** The most commits read from the store, or committed to the scratch store, at once (pin 6). */
  readonly chunkCommits?: number;
  /** The most bytes read from the published copy at once. */
  readonly chunkBytes?: number;
  readonly onStep?: (step: CopyStep) => void;
}

/** The default bounds of a checked copy's portions. */
export const COPY_CHUNK_COMMITS = 256;
export const COPY_CHUNK_BYTES = 1 << 20;

export interface OpenedGeneration {
  readonly generation: number;
  readonly store: NodeStore;
  readonly journal: NodeJournal;
  readonly head: Head;
  /** The journal's state as it was opened, or as `reconcile` left it. */
  readonly journalState: JournalState;
  /** The generation's latest anchor: the one the opening found, or the last that `reconcile` wrote. */
  readonly anchor: AnchorRecord | null;
  /**
   * Writes what the journal is owed: the witness of an installation left unwitnessed, then each missed session anchor
   * (Part 8, section 9, step 2). An opening only finds them: an owed write comes after every check, and the release's
   * (the book's and the ledger's) are the engine's to run, so it calls this once the store is checked whole, before
   * its own record (`EngineOpening.reconcile`; M1.F1.4-r1-F1). Until then the store takes no commit, and this
   * generation no anchor, copy or restore; closed first, it has written nothing, and the next opening owes the same.
   * With nothing owed it does nothing, and nothing waits for it.
   */
  reconcile(): void;
  /** Pending torn-tail reports from the log inspector, oldest first, for the opening to record (A71). */
  readonly pendingTails: readonly TailReport[];
  /** Forgets pending tail reports once the opening's commit is durable, under the held lock. */
  forgetRecordedTails(identities: readonly string[]): void;
  /** Anchors a durable session commit in the restore journal under the held lock (A73). */
  anchorSession(commit: number): Promise<AnchorRecord>;
  /** Takes and verifies a checked copy through `at` under the held lock (S6, G4). */
  takeCheckedCopy(at: number, options?: CopyOptions): Promise<CheckedCopy>;
  /**
   * Whether a restore has superseded this generation: its intent recorded, the store fenced (M1.19c). The desk this
   * generation's engine serves through takes it as `superseded` (requests.ts), so once it is true the old desk answers
   * nothing more, not a cached reply nor a status question, and an answer in flight is withheld (M1.19c-r0-F3).
   */
  superseded(): boolean;
  /**
   * Restores a checked copy while this generation is open, its engine perhaps still writing (Part 8, section 10; S7;
   * M1.19c): the intent is recorded in the held journal and, in the same synchronous step, this generation's store is
   * fenced, so its engine writes nothing more (its next write is refused `GenerationFenced`, and so are its anchors and
   * copies); then the copy is installed and witnessed. The caller closes this generation and opens the new one.
   */
  restore(copy: RestoreCopy, onStep?: (step: RestoreStep) => void): Promise<IntentRecord>;
  /** Closes the store, releases the generation lock, and closes the journal. */
  close(): void;
}


function fsyncFile(file: string): void {
  const fd = openSync(file, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * Pin 5's barrier after a rename. Where the host has none (Windows, admitted only
 * under the development and test opt-in, Part 11, section 19), nothing runs and
 * nothing claims it ran: the generations report no directory-sync step.
 */
function fsyncDir(dir: string): void {
  syncDirectory(dir);
}

function writeFileDurable(file: string, bytes: Uint8Array): void {
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true });
  const temp = join(dir, `.tmp-${process.pid}-${Date.now()}`);
  try {
    const fd = openSync(temp, 'w');
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, file);
    fsyncDir(dir);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

function isPlainObject(value: Json): value is { readonly [key: string]: Json } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Encodes a prefix (line 0 genesis and commits `1..N`) in Part 11's G4 campaign format (`core/format.ts`). */
export function exportPrefixBytes(genesisText: string, commits: readonly StoredCommit[]): Uint8Array {
  return writePrefix(genesisText, commits);
}

/** Exports lines `0..upTo` from an open `NodeStore` in G4 format. */
export async function exportStorePrefix(store: NodeStore, upTo: number): Promise<Uint8Array> {
  if (!Number.isSafeInteger(upTo) || upTo < 0) throw new RangeError(`invalid prefix commit ${upTo}`);
  const genesis = await store.genesis();
  const commits = upTo === 0 ? [] : await store.commits(1, upTo);
  return exportPrefixBytes(genesis, commits);
}

export { anchorDigest, copyIdentity };

/**
 * The engine's copy port (`EngineOpening.copy`) bound to an opened generation (Part 8, section 10; B21): a session's
 * checked copy, taken and verified through the commit holding its receipt under the held lock, and catalogued in the
 * restore journal once verified. A copy that fails its check (`BookDamaged`) is reported failed, for the engine to
 * raise *copy-failed*; any other error is a fault, thrown on, which writes nothing (the next opening takes it again).
 * `BookDamaged` raised while exporting from the live store, not only in reading the copy back, is reported failed too,
 * by intent (M1.19b-r0-N2): no verified copy was taken, which is what *copy-failed* says, and the next opening's checks
 * of the store itself refuse a damaged book.
 */
export function copyPort(o: OpenedGeneration, options?: CopyOptions): (session: SessionCopy) => Promise<CopyTaken> {
  return async (session) => {
    try {
      return { verified: (await o.takeCheckedCopy(session.commit, options)).identity };
    } catch (error) {
      if (error instanceof BookDamaged) return { failed: error.message };
      throw error;
    }
  };
}

export interface ParsedPrefix {
  readonly genesisText: string;
  readonly commits: readonly CommitPlan[];
}

/**
 * Reads G4 campaign format bytes strictly (`core/format.ts`), as commit plans for a
 * scratch store. G4 carries no commit row, so each plan's row is rebuilt here from
 * its entries and records, as the writer built it (`core/row.ts`).
 */
export function parsePrefixBytes(bytes: Uint8Array): ParsedPrefix {
  let prefix;
  try {
    prefix = readPrefix(bytes);
  } catch (error) {
    if (error instanceof FormatRefused) throw new BookDamaged(error.failed, error.message);
    throw error;
  }
  const commits = prefix.commits.map((c) => ({
    commit: c.commit,
    row: commitRow(c.commit, c.entries, c.records),
    entries: c.entries,
    records: c.records,
  }));
  return { genesisText: prefix.genesis, commits };
}

function generationDir(root: string, generation: number): string {
  return join(root, `g${generation}`);
}

function generationStorePath(root: string, generation: number): string {
  return join(generationDir(root, generation), 'store.sqlite');
}

function journalPath(root: string): string {
  return join(root, 'journal.sqlite');
}

function listInstalledGenerations(root: string): number[] {
  if (!existsSync(root)) return [];
  const out: number[] = [];
  for (const name of readdirSync(root)) {
    const match = /^g([1-9]\d*)$/.exec(name);
    if (match) out.push(Number(match[1]));
  }
  return out.sort((a, b) => a - b);
}

/**
 * Reads a ledger record an opening checks. A record that isn't strict JSON, or isn't
 * an object, is damage, never skipped (Part 8, section 9 step 2; Part 11, pin 11):
 * skipping a tampered *generation* record would let the opening succeed without it.
 */
function parseRecordJson(text: string, commit: number): { readonly [key: string]: Json } {
  let parsed: Json;
  try {
    parsed = readJson(text);
  } catch (error) {
    throw new BookDamaged('schema', `a ledger record of commit ${commit} is not strict JSON: ${String(error)}`);
  }
  if (!isPlainObject(parsed)) throw new BookDamaged('schema', `a ledger record of commit ${commit} is not an object`);
  return parsed;
}

/**
 * Runs a check of the stored book, mapping what a damaged store throws (a missing
 * row, text that isn't strict JSON, a gap in the numbering, a refused format) to
 * `BookDamaged`, so an opening refuses with `book-damaged` and never with a raw error
 * (Part 8, section 9 step 2 and section 19).
 */
function asDamage<T>(check: () => T): T {
  try {
    return check();
  } catch (error) {
    throw damage(error);
  }
}

async function asDamageAsync<T>(check: () => Promise<T>): Promise<T> {
  try {
    return await check();
  } catch (error) {
    throw damage(error);
  }
}

function damage(error: unknown): unknown {
  if (error instanceof BookDamaged) return error;
  if (error instanceof FormatRefused) return new BookDamaged(error.failed, error.message);
  if (error instanceof StoreDamaged || error instanceof StrictJsonError) return new BookDamaged('schema', error.message);
  if (error instanceof RangeError) return new BookDamaged('gap', error.message);
  // SQLite's own corruption errors, met while reading a store whose schema was
  // readable (a damaged data page), are damage too (M0.F1.3 round 1).
  if (isSqliteDamage(error)) return new BookDamaged('schema', `the store is malformed: ${error.message}`);
  return error;
}

/**
 * Opens a published campaign's restore journal, which must already exist: a missing,
 * empty, foreign or malformed journal is refused as `BookDamaged` and never created
 * or rewritten (Part 8, section 9 step 2 and section 10, A73; M0.F1.3 round 1).
 */
function openJournal(root: string): NodeJournal {
  const file = journalPath(root);
  if (!existsSync(file)) throw new BookDamaged('generation', 'restore journal is missing');
  try {
    return NodeJournal.openExisting(file);
  } catch (error) {
    if (error instanceof StoreDamaged) throw new BookDamaged('generation', error.message);
    if (isSqliteDamage(error)) throw new BookDamaged('generation', `restore journal is malformed: ${error.message}`);
    throw error;
  }
}

/**
 * Runs a read or write of an opened journal, mapping corruption met there (a damaged
 * table page behind a readable schema) to `BookDamaged`, as opening it does: no raw
 * SQLite error escapes a public opening (Part 8, section 9 step 2 and section 19;
 * M0.F1.3 round 2).
 */
function fromJournal<T>(action: () => T): T {
  try {
    return action();
  } catch (error) {
    if (error instanceof StoreDamaged) throw new BookDamaged('generation', error.message);
    if (isSqliteDamage(error)) throw new BookDamaged('generation', `restore journal is malformed: ${error.message}`);
    throw error;
  }
}

/** SQLite's result codes for a file that is not a database, or a malformed one (SQLITE_CORRUPT, SQLITE_NOTADB). */
const SQLITE_DAMAGE_CODES = new Set([11, 26]);

function isSqliteDamage(error: unknown): error is Error {
  if (!(error instanceof Error) || (error as { code?: unknown }).code !== 'ERR_SQLITE_ERROR') return false;
  const errcode = (error as { errcode?: unknown }).errcode;
  return typeof errcode === 'number' && SQLITE_DAMAGE_CODES.has(errcode & 0xff);
}

interface ExtractedGenRecord {
  readonly commit: number;
  readonly generation: number;
  readonly copy: string;
  readonly counter: number;
  readonly intent: string;
}

function findGenerationRecords(commits: readonly StoredCommit[]): ExtractedGenRecord[] {
  const found: ExtractedGenRecord[] = [];
  for (const c of commits) {
    for (const r of c.records) {
      const obj = parseRecordJson(r.text, c.commit);
      if (obj.kind !== 'generation') continue;
      if (
        typeof obj.generation !== 'number' ||
        typeof obj.copy !== 'string' ||
        typeof obj.counter !== 'number' ||
        typeof obj.intent !== 'string'
      ) {
        throw new BookDamaged('generation', `malformed generation record in commit ${c.commit}`);
      }
      found.push({
        commit: c.commit,
        generation: obj.generation,
        copy: obj.copy,
        counter: obj.counter,
        intent: obj.intent,
      });
    }
  }
  return found;
}

/** The commits after `afterCommit` that open a session of this generation (B12), each owed its anchor. A refused session is none. */
function findOwedSessionCommits(commits: readonly StoredCommit[], generation: number, afterCommit: number): number[] {
  return commits.filter((c) => c.commit > afterCommit && asDamage(() => sessionOpened(c, generation)) !== undefined).map((c) => c.commit);
}

/**
 * Opens a generation's store under its lock, existing-store-only (M0.F1.3b, S1): a
 * witnessed or installed generation's store is verified read-only and never created
 * or recreated in place. Only a new campaign passes `create`.
 */
function openInspected(dir: string, canonicalGenesis: string, create = false): InspectedGeneration {
  try {
    return inspectAndOpenGeneration(dir, canonicalGenesis, undefined, { create });
  } catch (error) {
    if (error instanceof StoreDamaged || error instanceof LogDamaged) {
      throw new BookDamaged('schema', error.message);
    }
    if (isSqliteDamage(error)) {
      throw new BookDamaged('schema', `the store is not a database, or is malformed: ${error.message}`);
    }
    if (error instanceof Error && error.message.includes('another genesis record')) {
      throw new BookDamaged('genesis', error.message);
    }
    throw error;
  }
}

/**
 * Creates a new campaign root with generation 1 and its initial journal witness (B0, A73),
 * from a genesis record made elsewhere. Only tests and the conformance build call it:
 * play creates a campaign with `createPlayCampaign` (`test/unit/genesis.test.ts` checks it).
 */
export function createCampaign(root: string, genesis: Genesis): void {
  buildCampaign(root, genesis);
}

/**
 * Creates a play campaign, making its two secrets from the operating system's source
 * (Part 4, section 7; Part 8, B0), and gives its genesis record. A root that already
 * holds a campaign keeps that campaign's secrets and is refused.
 */
export function createPlayCampaign(root: string): string {
  const genesis = newPlayGenesis(osRandomness);
  buildCampaign(root, genesis);
  return genesis;
}

/**
 * Builds a campaign whole beside its root and renames it into place, so an interrupted
 * creation leaves no campaign, and creating it again is a new one. What a killed creation
 * had staged stays where it is: nothing about a directory's name shows it isn't a
 * campaign, so none but this call's own is ever deleted.
 */
function buildCampaign(root: string, genesis: Genesis): void {
  requireDurableHost(); // Part 11, section 19: refuse before touching campaign state
  const canonicalGenesis = admitGenesis(genesis);
  if (existsSync(root) && readdirSync(root).length > 0) {
    throw new BookDamaged('genesis', 'the root is not empty: a campaign is created once');
  }
  const parent = dirname(resolve(root));
  // The ancestors this call makes, nearest first: each one's entry, in the directory
  // above it, must be durable before the campaign is reported created (B0; pin 5).
  const made: string[] = [];
  for (let dir = parent; !existsSync(dir) && dirname(dir) !== dir; dir = dirname(dir)) made.push(dir);
  mkdirSync(parent, { recursive: true });
  const staged = mkdtempSync(join(parent, `.atra-new-${basename(resolve(root))}-`));
  try {
    mkdirSync(join(staged, 'copies'));
    const g1 = generationDir(staged, 1);
    mkdirSync(g1);
    openInspected(g1, canonicalGenesis, true).close();
    fsyncDir(g1);
    const journal = NodeJournal.open(journalPath(staged)); // the only open that may create a journal
    try {
      journal.witnessInitial();
    } finally {
      journal.close();
    }
    fsyncDir(staged);
    if (existsSync(root)) rmdirSync(root); // empty, or this throws
    renameSync(staged, root);
  } catch (error) {
    rmSync(staged, { recursive: true, force: true });
    throw error;
  }
  // The campaign's own entry, then each made ancestor's, up through the parent of the
  // highest made (ruling #43). A failing barrier fails creation, but the published
  // campaign stays: `campaignGenesis` reads its record back, and creating it again is
  // refused.
  fsyncDir(parent);
  for (const dir of made) fsyncDir(dirname(dir));
}

/**
 * The genesis record of a created campaign, for a caller that lost what `createPlayCampaign`
 * gave it. The journal says which generation is the campaign's before any store is read,
 * and the record is given only if the campaign opens with it (A73).
 */
export async function campaignGenesis(root: string): Promise<string> {
  requireDurableHost(); // Part 11, section 19: refuse before touching campaign state
  const journal = openJournal(root);
  let held: string;
  try {
    const { generation } = activeGeneration(root, journal);
    held = asDamage(() => NodeStore.heldGenesis(generationStorePath(root, generation)));
  } finally {
    journal.close();
  }
  (await openActive(root, held)).close();
  return held;
}

interface ActiveGeneration {
  readonly state: JournalState;
  readonly generation: number;
  readonly pendingIntent: IntentRecord | null;
  readonly expectedWitness: WitnessRecord | null;
}

/** Which installed generation the journal says is the campaign's (A73), reading no store. */
function activeGeneration(root: string, journal: NodeJournal): ActiveGeneration {
  const state = fromJournal(() => journal.state());
  const witness = state.latestWitness;
  if (!witness) throw new BookDamaged('generation', 'journal holds no witnessed generation');
  const intent = state.latestIntent;
  const installed = listInstalledGenerations(root);
  const highestInstalled = installed.at(-1) ?? 0;

  let generation: number;
  let pendingIntent: IntentRecord | null = null;
  let expectedWitness: WitnessRecord | null = null;

  if (intent !== null && intent.generation > witness.generation && installed.includes(intent.generation)) {
    generation = intent.generation;
    pendingIntent = intent;
  } else {
    generation = witness.generation;
    expectedWitness = witness;
  }

  if (highestInstalled > state.counter) {
    throw new BookDamaged('generation', `installed generation ${highestInstalled} exceeds counter ${state.counter}`);
  }
  if (generation > state.counter) {
    throw new BookDamaged('generation', `generation ${generation} exceeds counter ${state.counter}`);
  }
  if (!existsSync(generationStorePath(root, generation))) {
    throw new BookDamaged('generation', `generation ${generation} directory is missing`);
  }
  return { state, generation, pendingIntent, expectedWitness };
}

/**
 * Opens and verifies the active generation of a campaign root (Part 8, section 9
 * step 2 and A73): an unwitnessed installation must match the journal's latest intent,
 * and the copied prefix and latest anchor must hold. Writes nothing: the witness and the
 * session anchors it finds owed are `OpenedGeneration.reconcile`'s to write.
 */
export async function openActive(root: string, genesis: Genesis): Promise<OpenedGeneration> {
  requireDurableHost(); // Part 11, section 19: refuse before touching campaign state
  const canonicalGenesis = admitGenesis(genesis);
  if (!existsSync(journalPath(root))) throw new BookDamaged('generation', 'restore journal is missing');
  const journal = openJournal(root);
  try {
    const { state, generation, pendingIntent, expectedWitness } = activeGeneration(root, journal);
    return await openVerifiedGeneration(root, canonicalGenesis, journal, state, generation, pendingIntent, expectedWitness);
  } catch (error) {
    journal.close();
    throw error;
  }
}

/**
 * Opens and verifies a specific generation directory `g<generation>` against the
 * journal (refusing any generation behind the latest witness, mismatched against its
 * witness or latest intent, or behind its anchor).
 */
export async function openGeneration(root: string, genesis: Genesis, generation: number): Promise<OpenedGeneration> {
  requireDurableHost(); // Part 11, section 19: refuse before touching campaign state
  const canonicalGenesis = admitGenesis(genesis);
  if (!existsSync(journalPath(root))) throw new BookDamaged('generation', 'restore journal is missing');
  const journal = openJournal(root);
  try {
    const state = fromJournal(() => journal.state());
    const witness = state.latestWitness;
    if (!witness) throw new BookDamaged('generation', 'journal holds no witnessed generation');
    if (generation < witness.generation) {
      throw new BookDamaged('generation', `generation ${generation} is behind latest witness ${witness.generation}`);
    }
    if (generation > state.counter) {
      throw new BookDamaged('generation', `generation ${generation} exceeds counter ${state.counter}`);
    }

    let pendingIntent: IntentRecord | null = null;
    let expectedWitness: WitnessRecord | null = null;
    if (generation === witness.generation) {
      expectedWitness = witness;
    } else if (state.latestIntent !== null && state.latestIntent.generation === generation) {
      pendingIntent = state.latestIntent;
    } else {
      throw new BookDamaged('generation', `generation ${generation} matches neither witness ${witness.generation} nor latest intent`);
    }

    const storeFile = generationStorePath(root, generation);
    if (!existsSync(storeFile)) {
      throw new BookDamaged('generation', `generation ${generation} directory is missing`);
    }
    return await openVerifiedGeneration(root, canonicalGenesis, journal, state, generation, pendingIntent, expectedWitness);
  } catch (error) {
    journal.close();
    throw error;
  }
}

async function openVerifiedGeneration(
  root: string,
  canonicalGenesis: string,
  journal: NodeJournal,
  state: JournalState,
  generation: number,
  pendingIntent: IntentRecord | null,
  expectedWitness: WitnessRecord | null,
): Promise<OpenedGeneration> {
  const inspected = openInspected(generationDir(root, generation), canonicalGenesis);
  const store = inspected.store;
  const rawStoreClose = store.close.bind(store);
  let storeClosed = false;
  Object.defineProperty(store, 'close', {
    configurable: true,
    value(): void {
      if (storeClosed) return;
      storeClosed = true;
      try {
        rawStoreClose();
      } finally {
        inspected.close();
      }
    },
  });
  // What the journal is owed, once the opening's checks have found it and until `reconcile` writes it.
  let owes = false;
  const ensureReconciled = (): void => {
    if (owes) throw new Error(`generation ${generation} owes its journal a witness or an anchor: reconcile it first, once the store is checked whole`);
  };
  const rawCommit = store.commit.bind(store);
  Object.defineProperty(store, 'commit', {
    configurable: true,
    async value(plan: CommitPlan): Promise<Head> {
      ensureReconciled();
      return rawCommit(plan);
    },
  });

  try {
    const head = await asDamageAsync(() => store.head());
    const commits = head.commit === 0 ? [] : await asDamageAsync(() => store.commits(1, head.commit));
    const genRecords = findGenerationRecords(commits);
    for (let i = 1; i < genRecords.length; i++) {
      if (genRecords[i]!.generation <= genRecords[i - 1]!.generation) {
        throw new BookDamaged('generation', 'generation records in store do not strictly increase');
      }
    }

    let ownGenCommit = 0;
    if (generation === 1) {
      if (genRecords.length > 0) {
        throw new BookDamaged('generation', 'generation 1 store must not contain a generation record');
      }
    } else {
      const lastGen = genRecords.at(-1);
      const expected = pendingIntent ?? expectedWitness;
      if (!lastGen || !expected || expected.intent === null || expected.copy === null) {
        throw new BookDamaged('generation', `generation ${generation} store is missing its generation record`);
      }
      if (
        lastGen.generation !== generation ||
        lastGen.intent !== expected.intent ||
        lastGen.copy !== expected.copy ||
        lastGen.counter !== expected.counter
      ) {
        throw new BookDamaged('generation', `generation ${generation} record does not match journal`);
      }
      ownGenCommit = lastGen.commit;
      const copiedCommits = commits.slice(0, ownGenCommit - 1);
      const intentRow = pendingIntent ?? fromJournal(() => journal.intentFor(generation));
      if (
        !intentRow ||
        intentRow.intent !== expected.intent ||
        intentRow.copy !== expected.copy ||
        intentRow.counter !== expected.counter
      ) {
        throw new BookDamaged('generation', `generation ${generation} intent is missing or mismatched in journal`);
      }
      const copiedBytes = asDamage(() => exportPrefixBytes(canonicalGenesis, copiedCommits));
      const recomputed = copyIdentity(intentRow.sourceGeneration, ownGenCommit - 1, copiedBytes);
      if (recomputed !== expected.copy) {
        throw new BookDamaged('generation', `installed prefix digest ${recomputed} does not match copy ${expected.copy}`);
      }
    }

    // Nothing is written here: a refused opening writes nothing at all (Part 8, section 9 step 2, R2), its witness
    // included, and the release's checks are still to come. What is owed is found now and written by `reconcile`.
    const latestAnchor = fromJournal(() => journal.latestAnchor(generation));
    if (latestAnchor !== null) {
      if (head.commit < latestAnchor.commit) {
        throw new BookDamaged(
          'anchor',
          `store head ${head.commit} is behind anchor commit ${latestAnchor.commit} for generation ${generation}`,
        );
      }
      const prefixBytes = asDamage(() => exportPrefixBytes(canonicalGenesis, commits.slice(0, latestAnchor.commit)));
      const actualDigest = anchorDigest(generation, latestAnchor.commit, prefixBytes);
      if (actualDigest !== latestAnchor.digest) {
        throw new BookDamaged(
          'anchor',
          `anchor digest mismatch at generation ${generation}, commit ${latestAnchor.commit}`,
        );
      }
    }

    const anchorFloor = Math.max(latestAnchor?.commit ?? 0, ownGenCommit);
    const owedCommits = findOwedSessionCommits(commits, generation, anchorFloor);
    const owed = owedCommits.map((commit) => ({
      commit,
      digest: anchorDigest(generation, commit, asDamage(() => exportPrefixBytes(canonicalGenesis, commits.slice(0, commit)))),
    }));

    owes = pendingIntent !== null || owed.length > 0;
    let currentAnchor = latestAnchor;
    let journalState = fromJournal(() => journal.state());

    let closed = false;
    const ensureOpen = (): void => {
      if (closed || storeClosed) {
        throw new Error(`generation ${generation} has been closed`);
      }
    };
    // A fenced generation takes no anchor, copy or second restore: a restore superseded it (M1.19c).
    const ensureUnfenced = (): void => {
      if (store.fenced) throw new GenerationFenced(`generation ${generation} is fenced by a restore`);
    };

    return {
      generation,
      store,
      journal,
      head,
      get journalState() { return journalState; },
      get anchor() { return currentAnchor; },
      reconcile(): void {
        ensureOpen();
        if (!owes) return;
        // The witness first, then each anchor. A journal write that fails leaves the rest owed: each is the same when
        // written again.
        if (pendingIntent !== null) fromJournal(() => journal.recordWitness(pendingIntent));
        for (const { commit, digest } of owed) currentAnchor = fromJournal(() => journal.recordAnchor(generation, commit, digest));
        journalState = fromJournal(() => journal.state());
        owes = false;
      },
      pendingTails: inspected.pending,
      forgetRecordedTails(identities: readonly string[]): void {
        ensureOpen();
        inspected.forgetRecorded(identities);
      },
      async anchorSession(commit: number): Promise<AnchorRecord> {
        ensureOpen();
        ensureReconciled();
        ensureUnfenced();
        const digest = await computeAnchorDigest(store, generation, commit);
        // Checked again at the journal hand-in: a restore recorded while the digest was read has superseded this
        // generation, and its anchor is not written (M1.19c-r0-F1). The check and the write are one synchronous step.
        ensureUnfenced();
        return journal.recordAnchor(generation, commit, digest);
      },
      async takeCheckedCopy(at: number, options?: CopyOptions): Promise<CheckedCopy> {
        ensureOpen();
        ensureReconciled();
        ensureUnfenced();
        return verifyAndWriteCheckedCopy(root, store, journal, generation, at, options, ensureUnfenced);
      },
      superseded(): boolean {
        return store.fenced;
      },
      async restore(copy: RestoreCopy, onStep?: (step: RestoreStep) => void): Promise<IntentRecord> {
        ensureOpen();
        ensureReconciled();
        ensureUnfenced();
        // The copy is read and checked before anything is recorded. This generation is open, so the campaign's own
        // genesis is the one it opened with: a copy is taken only if its genesis line is that one.
        const { parsed, sourceGeneration } = readRestoreCopy(canonicalGenesis, copy, (identity) => fromJournal(() => journal.lookupCopy(identity)));
        // The intent, then the fence, in one synchronous step: no commit of this generation can fall between them, so
        // once the intent is recorded the old generation's engine writes nothing more (Part 8, section 10; M1.19c).
        const intent = fromJournal(() => journal.reserveIntent(copy.identity, sourceGeneration));
        store.fence(`generation ${generation} is fenced: a restore's intent reserved generation ${intent.generation}`);
        onStep?.('after-intent');
        await installRestore(root, canonicalGenesis, copy, parsed, intent, onStep);
        fromJournal(() => journal.recordWitness(intent));
        onStep?.('after-witness');
        return intent;
      },
      close(): void {
        if (closed) return;
        closed = true;
        try {
          store.close();
        } finally {
          journal.close();
        }
      },
    };
  } catch (error) {
    store.close();
    throw error;
  }
}

async function computeAnchorDigest(store: NodeStore, generation: number, commit: number): Promise<string> {
  const head = await store.head();
  if (commit < 1 || commit > head.commit) {
    throw new RangeError(`cannot anchor commit ${commit}; head is ${head.commit}`);
  }
  const prefixBytes = await exportStorePrefix(store, commit);
  return anchorDigest(generation, commit, prefixBytes);
}

/** A G4 commit as a plan for a scratch store: G4 carries no row, so it is rebuilt here, as `parsePrefixBytes` does. */
function planFromFormat(c: FormatCommit): CommitPlan {
  return {
    commit: c.commit,
    row: commitRow(c.commit, c.entries, c.records),
    entries: c.entries,
    records: c.records,
  };
}

function chunkBound(value: number | undefined, fallback: number, what: string): number {
  const bound = value ?? fallback;
  if (!Number.isSafeInteger(bound) || bound < 1) throw new RangeError(`${what} must be a positive integer, not ${bound}`);
  return bound;
}

/** Writes all of `bytes` at the descriptor's position. */
function writeAll(fd: number, bytes: Uint8Array): void {
  let written = 0;
  while (written < bytes.length) written += writeSync(fd, bytes, written, bytes.length - written);
}

/**
 * Exports lines `0..at` of the store in G4 format to the open file `fd`, reading at
 * most `chunkCommits` commits from the store at once (pin 6), and returns the copy's
 * identity taken over the bytes as they are written.
 */
async function exportToFile(store: NodeStore, fd: number, sourceGeneration: number, at: number, chunkCommits: number): Promise<string> {
  const writer = new PrefixWriter(await store.genesis());
  const identity = copyIdentityDigest(sourceGeneration, at);
  const put = (line: string): void => {
    const bytes = Buffer.from(line + '\n', 'utf8');
    identity.update(bytes);
    writeAll(fd, bytes);
  };
  put(writer.genesisLine);
  for (let from = 1; from <= at; from += chunkCommits) {
    const to = Math.min(at, from + chunkCommits - 1);
    for (const c of await store.commits(from, to)) put(writer.line(c));
  }
  return identity.hex();
}

/**
 * Reads the published copy back where it is kept (pin 6: "read back and verified
 * where it is kept"), in portions of at most `chunkBytes` bytes: each line strictly
 * (`PrefixReader`), its commits rebuilt in a scratch store `chunkCommits` at a time,
 * and the copy's identity taken over the bytes read. Returns that identity, the
 * scratch store's own export's identity (the round trip), and the commit count.
 */
async function readBackCopy(
  file: string,
  scratchFile: string,
  sourceGeneration: number,
  at: number,
  chunkCommits: number,
  buffer: Buffer,
): Promise<{ readonly identity: string; readonly rebuilt: string; readonly commits: number }> {
  const reader = new PrefixReader();
  const identity = copyIdentityDigest(sourceGeneration, at);
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let scratch: NodeStore | null = null;
  let batch: CommitPlan[] = [];
  const flush = async (): Promise<void> => {
    for (const plan of batch) await scratch!.commit(plan);
    batch = [];
  };
  const line = async (bytes: Uint8Array): Promise<void> => {
    let text: string;
    try {
      text = decoder.decode(bytes);
    } catch {
      throw new FormatRefused('genesis', 'the file is not valid UTF-8');
    }
    const read = reader.line(text);
    if (read === null) {
      scratch = NodeStore.open(scratchFile, reader.genesis!);
      return;
    }
    batch.push(planFromFormat(read));
    if (batch.length >= chunkCommits) await flush();
  };

  const fd = openSync(file, 'r');
  try {
    let carry: Buffer = Buffer.alloc(0);
    let first = true;
    for (;;) {
      const got = readSync(fd, buffer, 0, buffer.length, null);
      if (got === 0) break;
      const chunk = buffer.subarray(0, got);
      identity.update(chunk);
      let data: Buffer = carry.length === 0 ? chunk : Buffer.concat([carry, chunk]);
      if (first && data.length >= 3) {
        if (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) throw new FormatRefused('genesis', 'the file begins with a byte-order mark');
        first = false;
      }
      let start = 0;
      for (let lf = data.indexOf(0x0a, start); lf !== -1; lf = data.indexOf(0x0a, start)) {
        await line(data.subarray(start, lf));
        start = lf + 1;
      }
      // Only the unfinished line is carried, copied out of the reused buffer.
      carry = Buffer.from(data.subarray(start));
      data = carry;
    }
    if (carry.length > 0 || reader.genesis === null) {
      throw new FormatRefused('genesis', 'the last line does not end with a line feed');
    }
    await flush();
    const commits = reader.commits;
    const rebuilt = copyIdentityDigest(sourceGeneration, at);
    const store = scratch as NodeStore | null;
    if (store === null) throw new FormatRefused('genesis', 'the copy holds no genesis line');
    const writer = new PrefixWriter(await store.genesis());
    rebuilt.update(Buffer.from(writer.genesisLine + '\n', 'utf8'));
    for (let from = 1; from <= commits; from += chunkCommits) {
      const to = Math.min(commits, from + chunkCommits - 1);
      for (const c of await store.commits(from, to)) rebuilt.update(Buffer.from(writer.line(c) + '\n', 'utf8'));
    }
    return { identity: identity.hex(), rebuilt: rebuilt.hex(), commits };
  } finally {
    closeSync(fd);
    (scratch as NodeStore | null)?.close();
  }
}

/**
 * Takes a checked copy of lines `0..at` (Part 11, section 8, pin 6; S6; G4), every
 * stage in bounded portions (M0.F1.4, S8): the store is exported `chunkCommits`
 * commits at a time into a temporary file in `copies/`, its identity taken as it is
 * written; the file is fsynced and renamed into place, its directory fsynced; then
 * the copy is **read back where it is kept** (S2), in portions of `chunkBytes`,
 * strictly, rebuilt in a scratch store and exported again, and only when the bytes
 * read back, and the rebuilt store's export, both carry the identity is the copy
 * catalogued in the journal. A failed check catalogues nothing and removes the file
 * it published. A copy already kept under the same name that still reads back with
 * its identity is a prior verified copy: it is kept, never replaced, and reused.
 */
async function verifyAndWriteCheckedCopy(
  root: string,
  store: NodeStore,
  journal: NodeJournal,
  sourceGeneration: number,
  at: number,
  options: CopyOptions = {},
  // Throws once a restore has superseded the generation copied: checked before the copy is published and again at
  // its catalogue, so a copy in flight when a restore is recorded is neither kept nor catalogued (M1.19c-r0-F1).
  ensureUnfenced: () => void = () => {},
): Promise<CheckedCopy> {
  const chunkCommits = chunkBound(options.chunkCommits, COPY_CHUNK_COMMITS, 'chunkCommits');
  const chunkBytes = chunkBound(options.chunkBytes, COPY_CHUNK_BYTES, 'chunkBytes');
  const readBuffer = Buffer.alloc(chunkBytes);
  const head = await store.head();
  if (!Number.isSafeInteger(at) || at < 0 || at > head.commit) {
    throw new RangeError(`cannot copy commit ${at}; head is ${head.commit}`);
  }
  const copiesDir = join(root, 'copies');
  mkdirSync(copiesDir, { recursive: true });
  const workDir = mkdtempSync(join(copiesDir, 'check-'));
  try {
    // 1. Export, in bounded portions, to a temporary file, fsynced.
    const temp = join(workDir, 'copy.jsonl');
    const fd = openSync(temp, 'w');
    let identity: string;
    try {
      identity = await exportToFile(store, fd, sourceGeneration, at, chunkCommits);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    const copyFile = join(copiesDir, `copy-${identity.slice(0, 16)}.jsonl`);
    const check = async (file: string, scratchName: string) =>
      asDamageAsync(() => readBackCopy(file, join(workDir, scratchName), sourceGeneration, at, chunkCommits, readBuffer));
    const verified = (r: { identity: string; rebuilt: string; commits: number }): boolean =>
      r.identity === identity && r.rebuilt === identity && r.commits === at;

    // 2. A prior copy under this name that still verifies is kept, never replaced.
    //    Operational failures during the prior check are not swallowed as corruption.
    const hadPriorFile = existsSync(copyFile);
    let prior = false;
    if (hadPriorFile) {
      try {
        prior = verified(await check(copyFile, 'prior.sqlite'));
      } catch (error) {
        if (!(error instanceof BookDamaged)) throw error;
        prior = false;
      }
    }
    ensureUnfenced();
    if (!prior) {
      // 3. Published where copies are kept: directly as `copyFile` when none exists,
      //    or as a distinct sibling in `copies/` when a prior file already stands at
      //    `copyFile`, so a failed retry never overwrites or deletes the retained copy.
      const published = hadPriorFile
        ? join(copiesDir, `copy-${identity.slice(0, 16)}.attempt-${process.pid}-${Date.now()}.jsonl`)
        : copyFile;
      renameSync(temp, published);
      fsyncDir(copiesDir);
      options.onStep?.('published');
      // 4. Read back where it is kept, before it is catalogued or replaces any prior file.
      let result: { identity: string; rebuilt: string; commits: number };
      try {
        result = await check(published, 'readback.sqlite');
      } catch (error) {
        rmSync(published, { force: true });
        throw error;
      }
      if (!verified(result)) {
        rmSync(published, { force: true });
        throw new BookDamaged(
          'schema',
          `the copy read back from ${published} does not carry its identity: read ${result.identity}, rebuilt ${result.rebuilt}, ${result.commits} commits, expected ${identity} through ${at}`,
        );
      }
      if (published !== copyFile) {
        try {
          renameSync(published, copyFile);
          fsyncDir(copiesDir);
        } catch (error) {
          rmSync(published, { force: true });
          throw error;
        }
      }
    }
    // 5. Catalogued only once verified where it is kept, and only while the generation copied is not superseded: the
    //    check and the catalogue are one synchronous step. A copy this attempt published is removed; a prior one stays.
    try {
      ensureUnfenced();
    } catch (error) {
      if (!prior) rmSync(copyFile, { force: true });
      throw error;
    }
    journal.recordCopy({ identity, sourceGeneration, at, file: copyFile });
    return { identity, file: copyFile, at, sourceGeneration };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

/**
 * Exports a prefix through commit `at` from the active generation, checks it where it
 * is kept, and catalogues its identity (`OpenedGeneration.takeCheckedCopy`).
 */
export async function takeCheckedCopy(root: string, genesis: Genesis, at: number, options?: CopyOptions): Promise<CheckedCopy> {
  requireDurableHost(); // Part 11, section 19: refuse before touching campaign state
  const opened = await openActive(root, genesis);
  try {
    return await opened.takeCheckedCopy(at, options);
  } finally {
    opened.close();
  }
}

/**
 * Installs a checked copy into a new generation directory in four durable steps (S7, S8, pin 5):
 * intent -> staged build in `g<N>.tmp/` -> fsync and directory rename -> journal witness.
 */
export async function restoreFromCopy(
  root: string,
  genesis: Genesis,
  copy: RestoreCopy,
  onStep?: (step: RestoreStep) => void,
): Promise<IntentRecord> {
  requireDurableHost(); // Part 11, section 19: refuse before touching campaign state
  const canonicalGenesis = admitGenesis(genesis);
  // A missing journal is damage, and is never created here (Part 8, section 10, A73).
  if (!existsSync(journalPath(root))) throw new BookDamaged('generation', 'restore journal is missing');
  const lookup = (identity: string): CopyCatalogEntry | null => {
    const journal = openJournal(root);
    try {
      return fromJournal(() => journal.lookupCopy(identity));
    } finally {
      journal.close();
    }
  };
  const { parsed, sourceGeneration, catalogued } = readRestoreCopy(canonicalGenesis, copy, lookup);
  // The campaign's own genesis record governs, not the caller's and the copy's agreement
  // (Part 4, section 7). A copy this campaign's journal catalogued is its own, since the
  // copy's identity covers its genesis line. Any other is taken only by a campaign that
  // opens with that record.
  if (!catalogued) (await openActive(root, canonicalGenesis)).close();

  let intent: IntentRecord;
  {
    const journal = openJournal(root);
    try {
      intent = fromJournal(() => journal.reserveIntent(copy.identity, sourceGeneration));
    } finally {
      journal.close();
    }
  }
  onStep?.('after-intent');
  await installRestore(root, canonicalGenesis, copy, parsed, intent, onStep);
  {
    const journal = openJournal(root);
    try {
      journal.recordWitness(intent);
    } finally {
      journal.close();
    }
  }
  onStep?.('after-witness');
  return intent;
}

/** A checked copy to restore: its identity, its file, its position and, if known, its source generation. */
export interface RestoreCopy {
  readonly identity: string;
  readonly file: string;
  readonly at: number;
  readonly sourceGeneration?: number;
}

/** Reads and checks a copy for a restore: its genesis, its commits through its position, and its identity. */
function readRestoreCopy(
  canonicalGenesis: string,
  copy: RestoreCopy,
  lookup: (identity: string) => CopyCatalogEntry | null,
): { parsed: ParsedPrefix; sourceGeneration: number; catalogued: boolean } {
  const bytes = readFileSync(copy.file);
  const parsed = parsePrefixBytes(bytes);
  if (parsed.genesisText !== canonicalGenesis) {
    throw new BookDamaged('genesis', 'copy genesis does not match campaign genesis');
  }
  if (parsed.commits.length !== copy.at) {
    throw new BookDamaged('gap', `copy holds ${parsed.commits.length} commits, expected ${copy.at}`);
  }

  const entry = lookup(copy.identity);
  const sourceGeneration = copy.sourceGeneration ?? entry?.sourceGeneration ?? 1;

  const actualIdentity = copyIdentity(sourceGeneration, copy.at, bytes);
  if (actualIdentity !== copy.identity) {
    throw new BookDamaged('generation', `copy digest ${actualIdentity} does not match ${copy.identity}`);
  }
  return { parsed, sourceGeneration, catalogued: entry !== null };
}

/** Installs a restore whose intent is recorded: the staged store, its *generation* record, and the rename (B22). */
async function installRestore(
  root: string,
  canonicalGenesis: string,
  copy: RestoreCopy,
  parsed: ParsedPrefix,
  intent: IntentRecord,
  onStep?: (step: RestoreStep) => void,
): Promise<void> {
  const tmpDir = join(root, `g${intent.generation}.tmp`);
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });

  const staged = NodeStore.open(join(tmpDir, 'store.sqlite'), canonicalGenesis);
  let lastSeq = 0;
  try {
    for (const commit of parsed.commits) {
      const h = await staged.commit(commit);
      lastSeq = h.seq;
    }
    onStep?.('mid-build');
    const genCommit = copy.at + 1;
    const genRecord = {
      position: { commit: genCommit, at: lastSeq, n: 0 },
      kind: 'generation',
      generation: intent.generation,
      copy: copy.identity,
      counter: intent.counter,
      intent: intent.intent,
    };
    const genRecords = [{ text: canonicalJson(genRecord) }];
    await staged.commit({ commit: genCommit, row: commitRow(genCommit, [], genRecords), entries: [], records: genRecords });
  } finally {
    staged.close();
  }

  for (const name of readdirSync(tmpDir)) {
    fsyncFile(join(tmpDir, name));
  }
  fsyncDir(tmpDir);
  onStep?.('before-rename');

  renameSync(tmpDir, generationDir(root, intent.generation));
  fsyncDir(root);
  onStep?.('after-rename');
}

/**
 * Records a session anchor for `commit` of `generation` once that commit is durable (A73).
 * Callers hold the session reply, openings and copy until this resolves.
 */
export async function anchorSession(
  root: string,
  genesis: Genesis,
  generation: number,
  commit: number,
): Promise<AnchorRecord> {
  requireDurableHost(); // Part 11, section 19: refuse before touching campaign state
  const canonicalGenesis = admitGenesis(genesis);
  // A missing journal is damage, never created here; and only the latest witnessed
  // generation, the active one, takes an anchor: a superseded or unwitnessed one
  // never does (Part 8, section 10, S7, A73).
  if (!existsSync(journalPath(root))) throw new BookDamaged('generation', 'restore journal is missing');
  const journal = openJournal(root);
  try {
    const witnessed = journal.state().latestWitness;
    if (witnessed === null || witnessed.generation !== generation) {
      throw new BookDamaged(
        'generation',
        `generation ${generation} is not the latest witnessed generation (${witnessed === null ? 'none' : witnessed.generation})`,
      );
    }
    const inspected = openInspected(generationDir(root, generation), canonicalGenesis);
    let digest: string;
    try {
      digest = await computeAnchorDigest(inspected.store, generation, commit);
    } finally {
      inspected.close();
    }
    return journal.recordAnchor(generation, commit, digest);
  } finally {
    journal.close();
  }
}
