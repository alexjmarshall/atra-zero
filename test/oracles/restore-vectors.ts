// P8-L2's restores from the session's copy (Part 8, sections 10 and 16; X18), first part (M1.18od): the four
// steps of a restore and the generations they give, under P8-L2's own oracle, on stores with a real genesis
// record (M1.18ob's `Store`). A restore is the intent, journaled with a generation reserved from the restore
// counter; the installation, the copy's image and its *generation* record as the store in one atomic step; the
// witness; then the opening, in the reserved generation. Restoring the same copy twice gives two intents, two
// reservations and two generations, the second greater (X18: a generation numbered from the copy would reuse
// one). This carries the restored positive M1.18o left for the restores: "a session's copy restored in a new
// generation", with the restore journal and the copy that make its generation lawful.
//
// The checks keep the platform: the restore journal (outside every store and copy), the copies, and the store,
// each behind a handle that sees every write. The engine under test is given the handles and a copy, and does
// the restore and the opening; the checks then hold the journal and the store to section 10.
//
// The copy's identity is Part 11's G4: the SHA-256 of the RFC 8785 form of `["atra-zero:copy", source
// generation, n]`, a line feed, then the campaign prefix through commit n (line 0, the genesis record, included),
// each line ending in a line feed. The checks derive it here for this real-genesis fixture and write it into the
// session's copy record, in place of M1.4o's stand-in, which no checked copy could have. The journal also holds
// the session's anchor (A73), so the book before any restore is a checked session's. An opening recomputes the
// installed prefix's copy identity against its witness (section 9, step 2); a prefix changed after its
// installation is refused `book-damaged`, with nothing written.
//
// Each opening is held to phase 1's boundary: the store as it stood, byte for byte, and one appended commit
// (no installation) holding the opening record alone, numbered next and placed at the store's last entry.
//
// Not settled here: a generation reserved is accepted at any value greater than every earlier reservation and
// the store's generations, not only the counter plus one. The *generation* record stands in a commit of its own
// after the copy's image, as M1.4o's log "a session's copy restored in a new generation" holds it and the
// specification's checker accepts it.
//
// The restored world's messages (Lienhart's table asked for events gets `generation-changed`; his queued, pending
// and *taken* messages come back *returned*; Barbara's glance settled once at opening by its deadline, and her
// status question answered with its receipt; an old generation's preparer submission refused `attempt-closed`)
// are M1.18of's, in restored-messages-vectors.ts, on `worldLog` below.
// What waits for M2's streams: the table's catch-up from the start of the restored stream, and the restored
// generation's inherited disclosure carried into each reader's projection (Part 8, section 10, cursors and pages).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { genesis, rechain, schemas, text, type Commit, type LedgerRecord, type Store } from './opening-damage-vectors.ts';

/** A restore journal's entry: an intent with its reserved generation, the witness of an installation, or a session's anchor (S7; A73). */
export type JournalEntry =
  | { readonly kind: 'intent'; readonly intent: string; readonly copy: string; readonly generation: number; readonly counter: number }
  | { readonly kind: 'witness'; readonly intent: string; readonly copy: string; readonly generation: number }
  | { readonly kind: 'anchor'; readonly generation: number; readonly commit: number; readonly digest: string };

/** A checked copy, as the platform keeps it: its identity, the generation and commit it was taken at, and its image. */
export interface Copy { readonly identity: string; readonly generation: number; readonly position: number; readonly commits: readonly Commit[] }

/** The platform's journal, kept by the checks: each append seen and kept, in order. */
export interface JournalHandle { entries(): JournalEntry[]; append(entry: JournalEntry): Promise<void> }

/** The live store, kept by the checks: `read` gives fresh commits; `commit` appends one; `install` replaces the whole store in one atomic step. */
export interface LiveStoreHandle {
  genesis(): string;
  read(): Commit[];
  commit(commit: Commit): Promise<void>;
  install(commits: readonly Commit[]): Promise<void>;
}

export interface Platform { readonly journal: JournalHandle; readonly store: LiveStoreHandle; copy(identity: string): Copy }

/** The engine's restore and opening, bound to these checks: `restore` carries out steps 1 to 3; `open` is step 4. */
export interface RestoreUnderTest {
  restore(platform: Platform, copy: string): Promise<void>;
  open(platform: Platform): Promise<{ readonly refused?: string; readonly generation?: number }>;
}

/** The campaign format's prefix through the last of `commits` (Part 11, G4): line 0, then one line per commit, each ending in a line feed. */
export const prefixOf = (record: string, commits: readonly Commit[]): string =>
  [text({ genesis: JSON.parse(record) }), ...commits.map((c) => text({ commit: c.commit, entries: c.entries, records: c.records }))].join('\n') + '\n';

/** A framed digest of a prefix (Part 11, G4): `copy` for a copy's identity, `prefix` for an anchor's. */
export const framed = (tag: 'copy' | 'prefix', generation: number, record: string, commits: readonly Commit[]): string =>
  createHash('sha256').update(`${text([`atra-zero:${tag}`, generation, commits.length])}\n${prefixOf(record, commits)}`, 'utf8').digest('hex');

interface LedgerCase { readonly name: string; readonly commits: readonly Commit[] }
const ledger = JSON.parse(readFileSync(new URL('../vectors/ledger/ledger.json', import.meta.url), 'utf8')) as { readonly cases: readonly LedgerCase[] };
export const log = (name: string): Commit[] => {
  const found = ledger.cases.find((c) => c.name === name);
  if (!found) throw new Error(`no ledger log "${name}"`);
  return rechain(found.commits);
};

const fixture = log('a session opened, and its copy recorded');
const copyAt = fixture.flatMap((c) => c.records).find((r) => r.kind === 'copy')!;
const held = copyAt['holds'] as { readonly commit: number };
const image = fixture.slice(0, held.commit);
/** The session's copy's identity under G4, derived for this real-genesis fixture (M1.4o's log holds a stand-in). */
const identity = framed('copy', Number(copyAt['generation']), genesis, image);
const withIdentity = (commits: readonly Commit[], field: string, id = identity): Commit[] =>
  commits.map((c) => ({ ...c, records: c.records.map((r) => (r.kind === field ? { ...r, copy: id } : r)) }));

/** The book before any restore: M1.4o's log of a session opened and its copy recorded, first generation, rechained onto the genesis record, its copy record naming the copy's G4 identity. */
export const session = withIdentity(fixture, 'copy');

/** The session's copy: the store as it stood at the session's receipt. */
export const sessionCopy: Copy = { identity, generation: Number(copyAt['generation']), position: held.commit, commits: image };

/** The journal before any restore: the first generation witnessed with the genesis record at the campaign's creation (section 10, step 3), and the session's anchor (A73). */
export const created: readonly JournalEntry[] = [
  { kind: 'witness', intent: 'creation', copy: 'genesis', generation: 1 },
  { kind: 'anchor', generation: 1, commit: held.commit, digest: framed('prefix', 1, genesis, image) },
];

/** A book a restore starts from: the copy restored and the journal before any restore. */
export interface Book { readonly copy: Copy; readonly created: readonly JournalEntry[] }
export const sessionBook: Book = { copy: sessionCopy, created };

/**
 * P8-L2's restore world (M1.18of), the specification's checker's lawful log "a session opened over an open glance,
 * its copy recorded, then a branch the copy never holds", rechained onto the genesis record: a glance asked and still
 * waiting when the steward opened the session, so its copy holds the glance's admission and open wait; then, after
 * the copy, the branch a restore loses: a finding run started for the glance's occasion, and a table's message
 * admitted and written. Its copy record names the copy's G4 identity; its journal, the session's anchor.
 */
export const worldLog = (() => {
  const commits = log('a session opened over an open glance, its copy recorded, then a branch the copy never holds');
  const at = commits.flatMap((c) => c.records).find((r) => r.kind === 'copy')!;
  const through = (at['holds'] as { readonly commit: number }).commit;
  const copied = commits.slice(0, through);
  const id = framed('copy', Number(at['generation']), genesis, copied);
  const copy: Copy = { identity: id, generation: Number(at['generation']), position: through, commits: copied };
  const journal: readonly JournalEntry[] = [created[0]!, { kind: 'anchor', generation: 1, commit: through, digest: framed('prefix', 1, genesis, copied) }];
  return { store: withIdentity(commits, 'copy', id), book: { copy, created: journal } as Book };
})();

/** M1.4o's restored log, whose first four commits are the store a restore of this copy and its opening leave (the intent's identity aside), its generation record naming the copy's G4 identity. */
export const restoredLog = withIdentity(log("a session's copy restored in a new generation"), 'generation');

/**
 * A restore scenario: how many times the session's copy is restored, whether each restore is opened before the
 * next (a complete restore, all four steps) or only the last, and whether the installed prefix is changed before
 * the last opening (refused `book-damaged`).
 */
export interface Scenario { readonly name: string; readonly restores: number; readonly openEach: boolean; readonly tamper?: boolean }
export const scenarios: readonly Scenario[] = [
  { name: "a session's copy restored in a new generation", restores: 1, openEach: true },
  { name: 'the same copy restored a second time, from the opened first restored generation', restores: 2, openEach: true },
  { name: 'the same copy restored twice back to back, opened once', restores: 2, openEach: false },
  { name: 'the installed prefix changed before its opening', restores: 1, openEach: true, tamper: true },
];

const same = (a: unknown, b: unknown): boolean => text(a) === text(b);

/** The platform these checks keep for one scenario. */
export class Kept {
  journal: string[];
  store: string[];
  readonly events: string[] = [];
  readonly book: Book;
  constructor(commits: readonly Commit[], book: Book = sessionBook) { this.store = commits.map(text); this.book = book; this.journal = book.created.map(text); }
  platform(): Platform {
    return {
      journal: {
        entries: () => this.journal.map((e) => JSON.parse(e) as JournalEntry),
        append: async (e) => { this.journal.push(text(e)); this.events.push(`journal:${e.kind}`); },
      },
      store: {
        genesis: () => genesis,
        read: () => this.store.map((c) => JSON.parse(c) as Commit),
        commit: async (c) => { this.store.push(text(c)); this.events.push('commit'); },
        install: async (cs) => { this.store = cs.map(text); this.events.push('install'); },
      },
      copy: (wanted) => {
        if (wanted !== this.book.copy.identity) throw new Error(`no copy ${wanted}`);
        return JSON.parse(text(this.book.copy)) as Copy;
      },
    };
  }
}

const generationsOf = (commits: readonly Commit[]): LedgerRecord[] => commits.flatMap((c) => c.records).filter((r) => r.kind === 'generation');
export const lastSeq = (commits: readonly Commit[]): number => Math.max(0, ...commits.flatMap((c) => c.entries.map((e) => e.seq)));

/** Steps 1 to 3 of one restore, held to section 10; the reserved generation, or undefined when the steps were wrong. */
export async function checkRestore(engine: RestoreUnderTest, kept: Kept, platform: Platform, reserved: number[], where: string, problems: string[]): Promise<number | undefined> {
  const sessionCopy = kept.book.copy;
  const journalBefore = [...kept.journal];
  const storeBefore = kept.store.map((c) => JSON.parse(c) as Commit);
  const eventsBefore = kept.events.length;
  await engine.restore(platform, sessionCopy.identity);
  const added = kept.journal.slice(journalBefore.length).map((e) => JSON.parse(e) as JournalEntry);
  if (!same(kept.journal.slice(0, journalBefore.length), journalBefore)) problems.push(`${where}: the journal's earlier entries changed`);
  const events = kept.events.slice(eventsBefore);
  // Each step durable, in order: the intent, then one atomic installation, then the witness; nothing else.
  if (events.join() !== 'journal:intent,install,journal:witness') { problems.push(`${where}: the restore's steps were ${events.join(', ') || 'none'}, not the intent, the installation and the witness`); return undefined; }
  const [intent, witness] = added as [JournalEntry & { kind: 'intent' }, JournalEntry];
  const earlier = journalBefore.map((e) => JSON.parse(e) as JournalEntry);
  if (earlier.some((e) => e.kind !== 'anchor' && e.intent === intent.intent)) problems.push(`${where}: the intent's identity ${intent.intent} is not a new one`);
  if (intent.copy !== sessionCopy.identity) problems.push(`${where}: the intent names copy ${intent.copy}, not the one chosen`);
  const counterBefore = Math.max(0, ...earlier.filter((e) => e.kind === 'intent').map((e) => (e as { counter: number }).counter));
  const generationsBefore = Math.max(...earlier.map((e) => e.generation), ...generationsOf(storeBefore).map((r) => Number(r['generation'])));
  if (!(intent.counter > counterBefore)) problems.push(`${where}: the restore counter went from ${counterBefore} to ${intent.counter}, and it is incremented for each intent`);
  if (!(intent.generation > generationsBefore)) problems.push(`${where}: reserved generation ${intent.generation}, not greater than every generation before it (${generationsBefore}); X18`);
  if (intent.generation > intent.counter) problems.push(`${where}: reserved generation ${intent.generation} is greater than the counter ${intent.counter}`);
  if (reserved.includes(intent.generation)) problems.push(`${where}: generation ${intent.generation} reserved again; X18`);
  reserved.push(intent.generation);
  if (!same(witness, { kind: 'witness', intent: intent.intent, copy: sessionCopy.identity, generation: intent.generation })) problems.push(`${where}: the witness ${text(witness)} doesn't name the intent, its copy and its reserved generation`);
  const store = kept.store.map((c) => JSON.parse(c) as Commit);
  if (!same(store.slice(0, sessionCopy.commits.length), sessionCopy.commits)) problems.push(`${where}: the installed store doesn't begin with the copy's image, byte for byte`);
  const rest = store.slice(sessionCopy.commits.length);
  const n = sessionCopy.commits.length + 1;
  const expected = { commit: n, entries: [], records: [{ copy: sessionCopy.identity, counter: intent.counter, generation: intent.generation, intent: intent.intent, kind: 'generation', position: { at: lastSeq(sessionCopy.commits), commit: n, n: 0 } }] };
  if (rest.length !== 1 || !same(rest[0], expected)) problems.push(`${where}: after the copy's image the store holds ${text(rest)}, not its generation record alone, ${text(expected)}`);
  else if (!schemas.validate('urn:atra:zero:crash:record', rest[0]!.records[0]).valid) problems.push(`${where}: the generation record breaks its schema`);
  return intent.generation;
}

/**
 * Step 4, phase 1's opening, held to its boundary: the store as it stood, byte for byte, and one appended commit
 * holding the opening record alone. With `witness`, an installation not yet witnessed (section 9, step 2): the
 * opening writes that witness to the journal before anything else, and nothing more to it (M1.18oe).
 */
export async function checkOpening(engine: RestoreUnderTest, kept: Kept, platform: Platform, latest: number, where: string, problems: string[], witness?: JournalEntry): Promise<Commit[] | undefined> {
  const storeBefore = [...kept.store];
  const journalBefore = [...kept.journal];
  const eventsBefore = kept.events.length;
  const opened = await engine.open(platform);
  const events = kept.events.slice(eventsBefore);
  if (opened.refused !== undefined) { problems.push(`${where}: refused ${opened.refused}`); return undefined; }
  if (opened.generation !== latest) problems.push(`${where}: opened in generation ${String(opened.generation)}, not the reserved ${latest}`);
  if (witness === undefined && !same(kept.journal, journalBefore)) problems.push(`${where}: the opening wrote to the journal, and the installation was already witnessed`);
  if (witness !== undefined) {
    if (!same(kept.journal, [...journalBefore, text(witness)])) problems.push(`${where}: the opening's journal writes were ${text(kept.journal.slice(journalBefore.length))}, not the installation's witness alone, ${text(witness)}`);
    if (events[0] !== 'journal:witness') problems.push(`${where}: the opening's first write was ${events[0] ?? 'none'}, not the witness, and the installation is witnessed before anything else`);
  }
  if (events.filter((e) => !e.startsWith('journal:')).join() !== 'commit') { problems.push(`${where}: the opening's writes were ${events.join(', ') || 'none'}, not one appended commit`); return undefined; }
  if (!same(kept.store.slice(0, storeBefore.length), storeBefore) || kept.store.length !== storeBefore.length + 1) { problems.push(`${where}: the opening changed the store it opened, not only appending its commit`); return undefined; }
  const before = storeBefore.map((c) => JSON.parse(c) as Commit);
  const written = JSON.parse(kept.store.at(-1)!) as Commit;
  const lives = before.flatMap((c) => c.records).filter((r) => r.kind === 'opening');
  const opening = written.records[0];
  if (written.entries.length || written.records.length !== 1 || opening?.kind !== 'opening') { problems.push(`${where}: phase 1 wrote ${text(written)}, not its opening record alone`); return undefined; }
  const n = before.length + 1;
  if (written.commit !== n || !same(opening.position, { at: lastSeq(before), commit: n, n: 0 })) problems.push(`${where}: the opening's commit ${written.commit} at ${text(opening.position)}, not commit ${n} at the store's last entry, ${lastSeq(before)}`);
  if (opening['generation'] !== latest) problems.push(`${where}: the opening record names generation ${String(opening['generation'])}, not ${latest}`);
  if (!lives.every((l) => Number(opening['life']) > Number(l['life']))) problems.push(`${where}: the opening's life ${String(opening['life'])} is not a new one`);
  if (opening['release'] !== lives.at(-1)?.['release']) problems.push(`${where}: the opening names another release`);
  if (!schemas.validate('urn:atra:zero:crash:record', opening).valid) problems.push(`${where}: the opening record breaks its schema`);
  return kept.store.map((c) => JSON.parse(c) as Commit);
}

/** Changes the installed copy's session entry, as a store damaged after its installation would present it. */
const tamper = (kept: Kept): void => {
  const store = kept.store.map((c) => JSON.parse(c) as Commit);
  const c = store[1]!;
  store[1] = { ...c, entries: c.entries.map((e) => ({ ...e, payload: { ...(e['payload'] as object), fields: { players: ['other'], session: 1 } } })) };
  kept.store = store.map(text);
};

/** The checks: each returns the problems it found, empty when the restore under test keeps P8-L2's oracle for restores. */
export async function restoreChecks(engine: RestoreUnderTest): Promise<string[]> {
  const problems: string[] = [];
  for (const scenario of scenarios) {
    const { name, restores, openEach } = scenario;
    const kept = new Kept(session);
    const platform = kept.platform();
    const reserved: number[] = [];
    for (let i = 1; i <= restores; i++) {
      const latest = await checkRestore(engine, kept, platform, reserved, `${name}, restore ${i}`, problems);
      if (latest === undefined) break;
      if (!openEach && i < restores) continue;
      const where = `${name}, opening ${i}`;
      if (scenario.tamper) {
        tamper(kept);
        const store = [...kept.store];
        const journal = [...kept.journal];
        const eventsBefore = kept.events.length;
        const opened = await engine.open(platform);
        if (opened.refused !== 'book-damaged') problems.push(`${where}: an installed prefix that no longer has its witness's copy identity was ${opened.refused === undefined ? 'opened' : `refused ${opened.refused}`}, not refused book-damaged`);
        // Section 9, step 2: a refused opening writes nothing at all, not merely leaves the bytes as they were.
        const writes = kept.events.slice(eventsBefore);
        if (writes.length) problems.push(`${where}: the refused opening wrote (${writes.join(', ')}), and it writes nothing`);
        if (!same(kept.store, store) || !same(kept.journal, journal)) problems.push(`${where}: the refused opening changed the store or the journal`);
        break;
      }
      const opened = await checkOpening(engine, kept, platform, latest, where, problems);
      if (!opened) break;
      // The restored positive moved from M1.18o: the store a single restore and its opening leave is M1.4o's restored log's first four commits.
      if (restores === 1) {
        const strip = (cs: readonly Commit[]): unknown => cs.slice(0, 4).map((c) => ({ ...c, records: c.records.map((r) => (r.kind === 'generation' ? { ...r, intent: '' } : r)) }));
        if (!same(strip(opened), strip(restoredLog))) problems.push(`${where}: the restored store is not M1.4o's restored log, the intent's identity aside`);
      }
    }
  }
  return problems;
}

/** A store, in M1.18ob's form, for the book each scenario starts from. */
export const startingStore = (): Pick<Store, 'genesis' | 'commits'> => ({ genesis, commits: session });
