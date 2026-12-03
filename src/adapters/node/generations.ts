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
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { canonicalJson, type Json } from '../../core/canonical.ts';
import { concatBytes, sha256, toHex, utf8 } from '../../core/hash.ts';
import { readJson } from '../../core/strict-json.ts';
import type { CommitPlan, Head, StoredCommit } from '../../core/ports/store.ts';
import { NodeStore, StoreDamaged } from './store.ts';
import {
  BookDamaged,
  NodeJournal,
  type AnchorRecord,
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

export interface OpenedGeneration {
  readonly generation: number;
  readonly store: NodeStore;
  readonly journal: NodeJournal;
  readonly head: Head;
  readonly journalState: JournalState;
  readonly anchor: AnchorRecord | null;
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function fsyncFile(file: string): void {
  const fd = openSync(file, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function fsyncDir(dir: string): void {
  if (process.platform === 'win32') return;
  const fd = openSync(dir, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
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

/** Encodes a prefix (line 0 genesis and commits `1..N`) in Part 11's G4 campaign format. */
export function exportPrefixBytes(genesisText: string, commits: readonly StoredCommit[]): Uint8Array {
  const genesis = readJson(genesisText);
  const lines: string[] = [canonicalJson({ genesis })];
  for (let i = 0; i < commits.length; i++) {
    const c = commits[i]!;
    if (c.commit !== i + 1) throw new RangeError(`commit gap exporting prefix at ${c.commit}`);
    lines.push(
      canonicalJson({
        commit: c.commit,
        entries: c.entries.map((e) => readJson(e.text)),
        records: c.records.map((r) => readJson(r.text)),
      }),
    );
  }
  return utf8(lines.join('\n') + '\n');
}

/** Exports lines `0..upTo` from an open `NodeStore` in G4 format. */
export async function exportStorePrefix(store: NodeStore, upTo: number): Promise<Uint8Array> {
  if (!Number.isSafeInteger(upTo) || upTo < 0) throw new RangeError(`invalid prefix commit ${upTo}`);
  const genesis = await store.genesis();
  const commits = upTo === 0 ? [] : await store.commits(1, upTo);
  return exportPrefixBytes(genesis, commits);
}

/** Part 11 G4 copy identity: SHA-256 of `["atra-zero:copy", sourceGeneration, at]` + LF + prefix bytes. */
export function copyIdentity(sourceGeneration: number, at: number, prefixBytes: Uint8Array): string {
  const header = utf8(canonicalJson(['atra-zero:copy', sourceGeneration, at]) + '\n');
  return toHex(sha256(concatBytes(header, prefixBytes)));
}

/** Part 11 G4 / A73 anchor digest: SHA-256 of `["atra-zero:prefix", generation, at]` + LF + prefix bytes. */
export function anchorDigest(generation: number, at: number, prefixBytes: Uint8Array): string {
  const header = utf8(canonicalJson(['atra-zero:prefix', generation, at]) + '\n');
  return toHex(sha256(concatBytes(header, prefixBytes)));
}

export interface ParsedPrefix {
  readonly genesisText: string;
  readonly commits: readonly CommitPlan[];
}

/** Parses and validates G4 campaign format bytes strictly, refusing any non-canonical or malformed line. */
export function parsePrefixBytes(bytes: Uint8Array): ParsedPrefix {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    throw new BookDamaged('genesis', 'campaign copy carries a UTF-8 BOM');
  }
  let text: string;
  try {
    text = utf8Decoder.decode(bytes);
  } catch {
    throw new BookDamaged('genesis', 'campaign copy is not valid UTF-8');
  }
  if (!text.endsWith('\n')) throw new BookDamaged('genesis', 'campaign copy does not end with a line feed');
  const lines = text.slice(0, -1).split('\n');
  if (lines.length === 0 || lines.some((line) => line.length === 0)) {
    throw new BookDamaged('genesis', 'campaign copy contains an empty line');
  }

  let genesisObj: Json;
  try {
    genesisObj = readJson(lines[0]!);
  } catch (error) {
    throw new BookDamaged('genesis', `invalid genesis line: ${String(error)}`);
  }
  if (!isPlainObject(genesisObj) || !('genesis' in genesisObj) || Object.keys(genesisObj).length !== 1) {
    throw new BookDamaged('genesis', 'line 0 must hold only {"genesis": ...}');
  }
  if (canonicalJson(genesisObj) !== lines[0]) {
    throw new BookDamaged('genesis', 'line 0 is not in RFC 8785 canonical form');
  }
  const genesisText = canonicalJson(genesisObj.genesis);

  const commits: CommitPlan[] = [];
  let nextSeq = 1;
  for (let i = 1; i < lines.length; i++) {
    let parsed: Json;
    try {
      parsed = readJson(lines[i]!);
    } catch (error) {
      throw new BookDamaged('schema', `invalid commit line ${i}: ${String(error)}`);
    }
    if (!isPlainObject(parsed)) throw new BookDamaged('schema', `commit line ${i} must be an object`);
    const keys = Object.keys(parsed);
    if (keys.length !== 3 || parsed.commit !== i || !Array.isArray(parsed.entries) || !Array.isArray(parsed.records)) {
      throw new BookDamaged('gap', `commit line ${i} has invalid commit number or fields`);
    }
    if (canonicalJson(parsed) !== lines[i]) {
      throw new BookDamaged('schema', `commit line ${i} is not in RFC 8785 canonical form`);
    }
    const entries = parsed.entries.map((entry) => {
      const explicitSeq = isPlainObject(entry) && typeof entry.seq === 'number' ? entry.seq : null;
      const seq = explicitSeq ?? nextSeq;
      if (seq !== nextSeq) throw new BookDamaged('gap', `entry sequence ${seq} expected ${nextSeq} in commit ${i}`);
      nextSeq++;
      return { seq, text: canonicalJson(entry) };
    });
    const records = parsed.records.map((record) => ({ text: canonicalJson(record) }));
    const rowText = canonicalJson({ commit: i, entries: entries.length, records: records.length });
    commits.push({ commit: i, row: { text: rowText }, entries, records });
  }
  return { genesisText, commits };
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

function parseRecordJson(text: string): { readonly [key: string]: Json } | null {
  try {
    const parsed = readJson(text);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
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
      const obj = parseRecordJson(r.text);
      if (!obj || obj.kind !== 'generation') continue;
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

function inferSourceGeneration(commits: readonly StoredCommit[]): number {
  let latest = 1;
  for (const c of commits) {
    for (const r of c.records) {
      const obj = parseRecordJson(r.text);
      if (!obj) continue;
      if ((obj.kind === 'generation' || obj.kind === 'opening') && typeof obj.generation === 'number') {
        latest = obj.generation;
      }
    }
  }
  return latest;
}

function findOwedSessionCommits(
  commits: readonly StoredCommit[],
  generation: number,
  afterCommit: number,
): number[] {
  const sessionTokens = new Set<string>();
  const owed: number[] = [];
  for (const c of commits) {
    for (const r of c.records) {
      const obj = parseRecordJson(r.text);
      if (!obj) continue;
      if (obj.kind === 'admission' && obj.operation === 'session' && obj.generation === generation && typeof obj.token === 'string') {
        sessionTokens.add(obj.token);
      }
      if (
        c.commit > afterCommit &&
        obj.kind === 'receipt' &&
        obj.generation === generation &&
        typeof obj.token === 'string' &&
        sessionTokens.has(obj.token)
      ) {
        if (!owed.includes(c.commit)) owed.push(c.commit);
      }
    }
  }
  return owed;
}

/** Creates a new campaign root with generation 1 and its initial journal witness (B0, A73). */
export function createCampaign(root: string, genesis: string): void {
  const canonicalGenesis = canonicalJson(readJson(genesis));
  mkdirSync(root, { recursive: true });
  mkdirSync(join(root, 'copies'), { recursive: true });
  const g1 = generationDir(root, 1);
  mkdirSync(g1, { recursive: true });
  const store = NodeStore.open(generationStorePath(root, 1), canonicalGenesis);
  store.close();
  fsyncDir(g1);
  const journal = NodeJournal.open(journalPath(root));
  try {
    journal.witnessInitial();
  } finally {
    journal.close();
  }
  fsyncDir(root);
}

/**
 * Opens and verifies the active generation of a campaign root (Part 8, section 9
 * step 2 and A73). Reconciles an unwitnessed installation matching the journal's
 * latest intent, verifies the copied prefix and latest anchor, and writes any owed
 * session anchor before returning.
 */
export async function openActive(root: string, genesis: string): Promise<OpenedGeneration> {
  const canonicalGenesis = canonicalJson(readJson(genesis));
  if (!existsSync(journalPath(root))) throw new BookDamaged('generation', 'restore journal is missing');
  const journal = NodeJournal.open(journalPath(root));
  try {
    const state = journal.state();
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

/**
 * Opens and verifies a specific generation directory `g<generation>` against the
 * journal (refusing any generation behind the latest witness, mismatched against its
 * witness or latest intent, or behind its anchor).
 */
export async function openGeneration(root: string, genesis: string, generation: number): Promise<OpenedGeneration> {
  const canonicalGenesis = canonicalJson(readJson(genesis));
  if (!existsSync(journalPath(root))) throw new BookDamaged('generation', 'restore journal is missing');
  const journal = NodeJournal.open(journalPath(root));
  try {
    const state = journal.state();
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
  let store: NodeStore;
  try {
    store = NodeStore.open(generationStorePath(root, generation), canonicalGenesis);
  } catch (error) {
    if (error instanceof StoreDamaged) throw new BookDamaged('schema', error.message);
    if (error instanceof Error && error.message.includes('another genesis record')) {
      throw new BookDamaged('genesis', error.message);
    }
    throw error;
  }

  try {
    const head = await store.head();
    const commits = head.commit === 0 ? [] : await store.commits(1, head.commit);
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
      const sourceGen =
        pendingIntent?.sourceGeneration ??
        journal.lookupCopy(expected.copy)?.sourceGeneration ??
        inferSourceGeneration(copiedCommits);
      const copiedBytes = exportPrefixBytes(canonicalGenesis, copiedCommits);
      const recomputed = copyIdentity(sourceGen, ownGenCommit - 1, copiedBytes);
      if (recomputed !== expected.copy) {
        throw new BookDamaged('generation', `installed prefix digest ${recomputed} does not match copy ${expected.copy}`);
      }
    }

    if (pendingIntent !== null) {
      journal.recordWitness(pendingIntent);
    }

    const latestAnchor = journal.latestAnchor(generation);
    if (latestAnchor !== null) {
      if (head.commit < latestAnchor.commit) {
        throw new BookDamaged(
          'anchor',
          `store head ${head.commit} is behind anchor commit ${latestAnchor.commit} for generation ${generation}`,
        );
      }
      const prefixBytes = exportPrefixBytes(canonicalGenesis, commits.slice(0, latestAnchor.commit));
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
    let currentAnchor = latestAnchor;
    for (const commit of owedCommits) {
      const prefixBytes = exportPrefixBytes(canonicalGenesis, commits.slice(0, commit));
      const digest = anchorDigest(generation, commit, prefixBytes);
      currentAnchor = journal.recordAnchor(generation, commit, digest);
    }

    return {
      generation,
      store,
      journal,
      head,
      journalState: journal.state(),
      anchor: currentAnchor,
    };
  } catch (error) {
    store.close();
    throw error;
  }
}

/**
 * Exports a prefix through commit `at` from the active generation, verifies it by
 * importing into a scratch store, writes it durably, and catalogues its identity.
 */
export async function takeCheckedCopy(root: string, genesis: string, at: number): Promise<CheckedCopy> {
  const opened = await openActive(root, genesis);
  let bytes: Uint8Array;
  let sourceGeneration: number;
  try {
    if (at < 0 || at > opened.head.commit) {
      throw new RangeError(`cannot copy commit ${at}; head is ${opened.head.commit}`);
    }
    sourceGeneration = opened.generation;
    bytes = await exportStorePrefix(opened.store, at);
  } finally {
    opened.store.close();
    opened.journal.close();
  }

  const parsed = parsePrefixBytes(bytes);
  const scratchDir = join(root, 'copies', `check-${process.pid}-${Date.now()}`);
  mkdirSync(scratchDir, { recursive: true });
  try {
    const scratch = NodeStore.open(join(scratchDir, 'store.sqlite'), parsed.genesisText);
    try {
      for (const commit of parsed.commits) await scratch.commit(commit);
      const rebuilt = await exportStorePrefix(scratch, parsed.commits.length);
      if (!Buffer.from(rebuilt).equals(bytes)) {
        throw new BookDamaged('schema', 'rebuilt copy did not round-trip to identical G4 bytes');
      }
    } finally {
      scratch.close();
    }
  } finally {
    rmSync(scratchDir, { recursive: true, force: true });
  }

  const identity = copyIdentity(sourceGeneration, at, bytes);
  const copyFile = join(root, 'copies', `copy-${identity.slice(0, 16)}.jsonl`);
  writeFileDurable(copyFile, bytes);

  const journal = NodeJournal.open(journalPath(root));
  try {
    journal.recordCopy({ identity, sourceGeneration, at, file: copyFile });
  } finally {
    journal.close();
  }
  return { identity, file: copyFile, at, sourceGeneration };
}

/**
 * Installs a checked copy into a new generation directory in four durable steps (S7, S8, pin 5):
 * intent -> staged build in `g<N>.tmp/` -> fsync and directory rename -> journal witness.
 */
export async function restoreFromCopy(
  root: string,
  genesis: string,
  copy: { readonly identity: string; readonly file: string; readonly at: number; readonly sourceGeneration?: number },
  onStep?: (step: RestoreStep) => void,
): Promise<IntentRecord> {
  const canonicalGenesis = canonicalJson(readJson(genesis));
  const bytes = readFileSync(copy.file);
  const parsed = parsePrefixBytes(bytes);
  if (parsed.genesisText !== canonicalGenesis) {
    throw new BookDamaged('genesis', 'copy genesis does not match campaign genesis');
  }
  if (parsed.commits.length !== copy.at) {
    throw new BookDamaged('gap', `copy holds ${parsed.commits.length} commits, expected ${copy.at}`);
  }

  let sourceGeneration = copy.sourceGeneration;
  if (sourceGeneration === undefined) {
    const journal = NodeJournal.open(journalPath(root));
    try {
      sourceGeneration = journal.lookupCopy(copy.identity)?.sourceGeneration;
    } finally {
      journal.close();
    }
  }
  if (sourceGeneration === undefined) sourceGeneration = 1;

  const actualIdentity = copyIdentity(sourceGeneration, copy.at, bytes);
  if (actualIdentity !== copy.identity) {
    throw new BookDamaged('generation', `copy digest ${actualIdentity} does not match ${copy.identity}`);
  }

  let intent: IntentRecord;
  {
    const journal = NodeJournal.open(journalPath(root));
    try {
      intent = journal.reserveIntent(copy.identity, sourceGeneration);
    } finally {
      journal.close();
    }
  }
  onStep?.('after-intent');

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
    await staged.commit({
      commit: genCommit,
      row: { text: canonicalJson({ commit: genCommit, entries: 0, records: 1 }) },
      entries: [],
      records: [{ text: canonicalJson(genRecord) }],
    });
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

  {
    const journal = NodeJournal.open(journalPath(root));
    try {
      journal.recordWitness(intent);
    } finally {
      journal.close();
    }
  }
  onStep?.('after-witness');
  return intent;
}

/**
 * Records a session anchor for `commit` of `generation` once that commit is durable (A73).
 * Callers hold the session reply, openings and copy until this resolves.
 */
export async function anchorSession(
  root: string,
  genesis: string,
  generation: number,
  commit: number,
): Promise<AnchorRecord> {
  const canonicalGenesis = canonicalJson(readJson(genesis));
  const store = NodeStore.open(generationStorePath(root, generation), canonicalGenesis);
  let prefixBytes: Uint8Array;
  try {
    const head = await store.head();
    if (commit < 1 || commit > head.commit) {
      throw new RangeError(`cannot anchor commit ${commit}; head is ${head.commit}`);
    }
    prefixBytes = await exportStorePrefix(store, commit);
  } finally {
    store.close();
  }
  const digest = anchorDigest(generation, commit, prefixBytes);
  const journal = NodeJournal.open(journalPath(root));
  try {
    return journal.recordAnchor(generation, commit, digest);
  } finally {
    journal.close();
  }
}

export interface ProbeHandle {
  seed(commits: number): Promise<void>;
  takeCopy(at: number): Promise<{ readonly identity: string; readonly file: string; readonly at: number }>;
  restore(copy: { readonly identity: string; readonly file: string; readonly at: number }, onStep?: (step: RestoreStep) => void): Promise<void>;
  open(): Promise<{
    readonly counter: number;
    readonly generation: number;
    readonly head: number;
    readonly latestIntentGeneration: number | null;
    readonly latestWitnessGeneration: number;
  }>;
}

const PROBE_GENESIS = '{"campaign":"p3"}';

/** Bridge for `test/support/generation-driver.ts` (M0.10o). */
export function generationProbe(root: string): ProbeHandle {
  return {
    async seed(commits: number): Promise<void> {
      createCampaign(root, PROBE_GENESIS);
      const store = NodeStore.open(generationStorePath(root, 1), PROBE_GENESIS);
      try {
        for (let n = 1; n <= commits; n++) {
          await store.commit({
            commit: n,
            row: { text: `{"commit":${n}}` },
            entries: [{ seq: n, text: `{"seq":${n}}` }],
            records: [{ text: `{"n":${n}}` }],
          });
        }
      } finally {
        store.close();
      }
    },
    async takeCopy(at: number) {
      const copy = await takeCheckedCopy(root, PROBE_GENESIS, at);
      return { identity: copy.identity, file: copy.file, at: copy.at };
    },
    async restore(copy, onStep) {
      await restoreFromCopy(root, PROBE_GENESIS, copy, onStep);
    },
    async open() {
      const opened = await openActive(root, PROBE_GENESIS);
      try {
        return {
          counter: opened.journalState.counter,
          generation: opened.generation,
          head: opened.head.commit,
          latestIntentGeneration: opened.journalState.latestIntent?.generation ?? null,
          latestWitnessGeneration: opened.journalState.latestWitness?.generation ?? 0,
        };
      } finally {
        opened.store.close();
        opened.journal.close();
      }
    },
  };
}
