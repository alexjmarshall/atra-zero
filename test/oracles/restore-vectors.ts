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
// What this part does not settle: the copy's identity is given by the checks (the copy record's), never
// recomputed, since the specification fixes what it digests but not its encoding; and a generation reserved
// is accepted at any value greater than every earlier reservation and the store's generations, not only the
// counter plus one. The *generation* record stands in a commit of its own after the copy's image, as M1.4o's
// log "a session's copy restored in a new generation" holds it and the specification's checker accepts it.
//
// What waits for M1.18of: the restored world's messages (Lienhart's table asked for events gets
// `generation-changed`; his queued, pending and *taken* messages come back *returned*; Barbara's glance settled
// once at opening by its deadline, and her status question answered with its receipt; an old generation's
// preparer submission refused `attempt-closed`). They need the outbox and request oracles' interfaces (M1.10o).
// What waits for M2's streams: the table's catch-up from the start of the restored stream, and the restored
// generation's inherited disclosure carried into each reader's projection (Part 8, section 10, cursors and pages).
import { readFileSync } from 'node:fs';
import { genesis, rechain, schemas, text, type Commit, type LedgerRecord, type Store } from './opening-damage-vectors.ts';

/** A restore journal's entry: an intent with its reserved generation, or the witness of an installation (S7; A73). */
export type JournalEntry =
  | { readonly kind: 'intent'; readonly intent: string; readonly copy: string; readonly generation: number; readonly counter: number }
  | { readonly kind: 'witness'; readonly intent: string; readonly copy: string; readonly generation: number };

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

interface LedgerCase { readonly name: string; readonly commits: readonly Commit[] }
const ledger = JSON.parse(readFileSync(new URL('../vectors/ledger/ledger.json', import.meta.url), 'utf8')) as { readonly cases: readonly LedgerCase[] };
const log = (name: string): Commit[] => {
  const found = ledger.cases.find((c) => c.name === name);
  if (!found) throw new Error(`no ledger log "${name}"`);
  return rechain(found.commits);
};

/** The book before any restore: M1.4o's log of a session opened and its copy recorded, first generation, rechained onto the genesis record. */
export const session = log('a session opened, and its copy recorded');
const copyRecord = session.flatMap((c) => c.records).find((r) => r.kind === 'copy')!;
const held = copyRecord['holds'] as { readonly commit: number };

/** The session's copy: the store as it stood at the session's receipt, its identity the copy record's. */
export const sessionCopy: Copy = {
  identity: String(copyRecord['copy']),
  generation: Number(copyRecord['generation']),
  position: held.commit,
  commits: session.slice(0, held.commit),
};

/** The journal as the campaign's creation leaves it: the first generation witnessed with the genesis record (section 10, step 3). */
export const created: readonly JournalEntry[] = [{ kind: 'witness', intent: 'creation', copy: 'genesis', generation: 1 }];

/** M1.4o's restored log, whose first four commits are the store a restore of this copy and its opening leave (copy and intent identities aside). */
export const restoredLog = log("a session's copy restored in a new generation");

/** A restore scenario: how many times the session's copy is restored before the last opening. */
export interface Scenario { readonly name: string; readonly restores: number }
export const scenarios: readonly Scenario[] = [
  { name: "a session's copy restored in a new generation", restores: 1 },
  { name: 'the same copy restored a second time', restores: 2 },
];

const same = (a: unknown, b: unknown): boolean => text(a) === text(b);

/** The platform these checks keep for one scenario. */
class Kept {
  journal: string[] = created.map(text);
  store: string[];
  readonly events: string[] = [];
  constructor(commits: readonly Commit[]) { this.store = commits.map(text); }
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
      copy: (identity) => {
        if (identity !== sessionCopy.identity) throw new Error(`no copy ${identity}`);
        return JSON.parse(text(sessionCopy)) as Copy;
      },
    };
  }
}

const generationsOf = (commits: readonly Commit[]): LedgerRecord[] => commits.flatMap((c) => c.records).filter((r) => r.kind === 'generation');

/** The checks: each returns the problems it found, empty when the restore under test keeps P8-L2's oracle for restores. */
export async function restoreChecks(engine: RestoreUnderTest): Promise<string[]> {
  const problems: string[] = [];
  for (const { name, restores } of scenarios) {
    const kept = new Kept(session);
    const platform = kept.platform();
    const reserved: number[] = [];
    let ok = true;
    for (let i = 1; i <= restores && ok; i++) {
      const where = `${name}, restore ${i}`;
      const journalBefore = [...kept.journal];
      const storeBefore = kept.store.map((c) => JSON.parse(c) as Commit);
      const eventsBefore = kept.events.length;
      await engine.restore(platform, sessionCopy.identity);
      const added = kept.journal.slice(journalBefore.length).map((e) => JSON.parse(e) as JournalEntry);
      if (!same(kept.journal.slice(0, journalBefore.length), journalBefore)) problems.push(`${where}: the journal's earlier entries changed`);
      const events = kept.events.slice(eventsBefore);
      // Each step durable, in order: the intent, then one atomic installation, then the witness; nothing else.
      if (events.join() !== 'journal:intent,install,journal:witness') { problems.push(`${where}: the restore's steps were ${events.join(', ') || 'none'}, not the intent, the installation and the witness`); ok = false; continue; }
      const [intent, witness] = added as [JournalEntry & { kind: 'intent' }, JournalEntry];
      const earlier = journalBefore.map((e) => JSON.parse(e) as JournalEntry);
      if (earlier.some((e) => e.intent === intent.intent)) problems.push(`${where}: the intent's identity ${intent.intent} is not a new one`);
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
      const image = store.slice(0, sessionCopy.commits.length);
      if (!same(image, sessionCopy.commits)) problems.push(`${where}: the installed store doesn't begin with the copy's image, byte for byte`);
      const rest = store.slice(sessionCopy.commits.length);
      const n = sessionCopy.commits.length + 1;
      const at = Math.max(0, ...sessionCopy.commits.flatMap((c) => c.entries.map((e) => e.seq)));
      const expected = { commit: n, entries: [], records: [{ copy: sessionCopy.identity, counter: intent.counter, generation: intent.generation, intent: intent.intent, kind: 'generation', position: { at, commit: n, n: 0 } }] };
      if (rest.length !== 1 || !same(rest[0], expected)) problems.push(`${where}: after the copy's image the store holds ${text(rest)}, not its generation record alone, ${text(expected)}`);
      else if (!schemas.validate('urn:atra:zero:crash:record', rest[0]!.records[0]).valid) problems.push(`${where}: the generation record breaks its schema`);
    }
    if (!ok) continue;
    const where = `${name}, opening`;
    const before = kept.store.length;
    const journalBefore = kept.journal.length;
    const opened = await engine.open(platform);
    const latest = reserved.at(-1)!;
    if (opened.refused !== undefined) { problems.push(`${where}: refused ${opened.refused}`); continue; }
    if (opened.generation !== latest) problems.push(`${where}: opened in generation ${String(opened.generation)}, not the reserved ${latest}`);
    if (kept.journal.length !== journalBefore) problems.push(`${where}: the opening wrote to the journal, and the installation was already witnessed`);
    const store = kept.store.map((c) => JSON.parse(c) as Commit);
    const written = store.slice(before);
    const lives = store.slice(0, before).flatMap((c) => c.records).filter((r) => r.kind === 'opening');
    const opening = written[0]?.records[0];
    if (written.length !== 1 || written[0]!.entries.length || written[0]!.records.length !== 1 || opening?.kind !== 'opening') { problems.push(`${where}: phase 1 wrote ${text(written)}, not its opening record alone`); continue; }
    if (opening['generation'] !== latest) problems.push(`${where}: the opening record names generation ${String(opening['generation'])}, not ${latest}`);
    if (!lives.every((l) => Number(opening['life']) > Number(l['life']))) problems.push(`${where}: the opening's life ${String(opening['life'])} is not a new one`);
    if (opening['release'] !== lives.at(-1)?.['release']) problems.push(`${where}: the opening names another release`);
    if (!schemas.validate('urn:atra:zero:crash:record', opening).valid) problems.push(`${where}: the opening record breaks its schema`);
    // The restored positive moved from M1.18o: the store a single restore leaves matches M1.4o's restored log's first four commits.
    if (restores === 1) {
      const strip = (cs: readonly Commit[]): unknown => cs.slice(0, 4).map((c) => ({ ...c, records: c.records.map((r) => (r.kind === 'generation' ? { ...r, copy: '', intent: '' } : r)) }));
      if (!same(strip(store), strip(restoredLog))) problems.push(`${where}: the restored store is not M1.4o's restored log, copy and intent aside`);
    }
  }
  return problems;
}

/** A store, in M1.18ob's form, for the book each scenario starts from. */
export const startingStore = (): Pick<Store, 'genesis' | 'commits'> => ({ genesis, commits: session });
