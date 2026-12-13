// P8-L2's installation window and copies (Part 8, sections 9 and 10; B21, B22), under P8-L2's own oracle, on
// M1.18od's restore checks (`restore-vectors.ts`) and its session's store with a real genesis record (M1.18ob).
//
// The installation's window, with no commit since the copy, so the old store's bytes are the copy's (its prefix is
// the copy's image; its one later commit holds the copy's own record). The checks put the platform where a fault
// left it, then hand it to the engine:
// - **Intent only:** the engine killed with the intent journaled (a generation reserved, the counter incremented)
//   and nothing installed. The journal's latest intent names a generation the store doesn't hold, so it was never
//   installed: the old store opens in its old generation, nothing written to the journal, the reservation spent;
//   the next restore reserves a greater generation than the spent one, with a greater counter, and opens in it.
// - **Installed, not witnessed:** the copy's image and its *generation* record installed, the platform killed
//   before the witness, no opening begun. The store's last *generation* record names the latest intent in every
//   field and the copied prefix recomputes to the copy's identity, so the opening writes the witness to the journal
//   before anything else (section 9, step 2) and opens in the reserved generation.
// - **Installed and witnessed, no opening begun:** it opens in the reserved generation and writes no witness.
// - **Installed, its record not the latest intent's** (the counter differs): neither the witnessed generation nor
//   a reconciled one, so it is refused `book-damaged`, nothing written (section 9, step 2: "matches that intent in
//   every field").
//
// The copies (section 10, *Restores, generations and copies*; B21): the session opened, its receipt in the store
// and its anchor journaled, and no *copy* record. Either a copy was verified and the platform killed before its
// *copy* record, or a copy was interrupted (the platform holds it torn). Each is taken again at its position when
// the book next opens: the session's receipt's commit, the copy's source generation the receipt's, its identity
// Part 11's G4 over exactly that prefix (the same identity as the first attempt's, since it is the same copy).
// The checks require phase 1 kept as at any opening (section 9, steps 1 to 3; A74): nothing written before its
// administrative commit, which comes first and holds the *opening* record alone, of the generation, a new life and
// the release the store's latest opening ran under (no other is presented here), valid by its schema; no store
// installed during the opening, not even one of the same bytes. Then, after that commit: the whole copy, exact in its
// identity, source generation, receipt position and image, put by the platform after the administrative commit and
// before the commit holding its *copy* record (each put's payload is kept as it was put, so a later put can't stand
// in for an earlier one); exactly one *copy* record in the store, naming the copy's identity, the generation, the
// receipt it holds and the session, at its own commit and the store's last entry; no entry written; nothing written
// to the journal (the anchor is already there).
//
// Not settled here: in which phase the copy is taken again, and whether its *copy* record shares its commit with
// other ledger records (none is owed here); only that it follows the opening's administrative commit, which holds
// no *copy* record (section 9, step 3), and that the copy is put before its record (B21: "verified and recorded").
// Whether a restored generation takes a copy for a session receipt inherited from its copy is not asked here.
import { schemas, text, type Commit } from './opening-damage-vectors.ts';
import {
  Kept, checkOpening, checkRestore, lastSeq, session, sessionCopy,
  type Copy, type JournalEntry, type Platform, type RestoreUnderTest,
} from './restore-vectors.ts';

/** The platform's copies, kept by the checks: what it holds, and `put`, which keeps a copy, verified, durably. */
export interface CopiesHandle { list(): Copy[]; put(copy: Copy): Promise<void> }
export interface WindowPlatform extends Platform { readonly copies: CopiesHandle }

/** The engine's restore and opening as in M1.18od; its opening also takes any copy owed again (B21). */
export interface WindowUnderTest extends RestoreUnderTest {
  restore(platform: WindowPlatform, copy: string): Promise<void>;
  open(platform: WindowPlatform): Promise<{ readonly refused?: string; readonly generation?: number }>;
}

const same = (a: unknown, b: unknown): boolean => text(a) === text(b);

/** The platform as a fault left it, with its copies. */
export class WindowKept extends Kept {
  copies: string[];
  constructor(commits: readonly Commit[], copies: readonly Copy[] = [sessionCopy]) { super(commits); this.copies = copies.map(text); }
  window(): WindowPlatform {
    const base = this.platform();
    return {
      ...base,
      copy: (wanted) => {
        const found = this.copies.map((c) => JSON.parse(c) as Copy).filter((c) => c.identity === wanted).at(-1);
        if (!found) throw new Error(`no copy ${wanted}`);
        return found;
      },
      copies: {
        list: () => this.copies.map((c) => JSON.parse(c) as Copy),
        // The payload as it was put, by its index in `copies`: the trace binds each put to exactly what it held.
        put: async (c) => { this.copies.push(text(c)); this.events.push(`copy:put#${this.copies.length - 1}`); },
      },
    };
  }
}

/** The intent the killed restore journaled: the first restore's identity, the session's copy, generation 2 reserved, the counter at 2. */
export const intent: JournalEntry & { kind: 'intent' } = { kind: 'intent', intent: 'intent-0001', copy: sessionCopy.identity, generation: 2, counter: 2 };
/** The installation of that intent: the copy's image, then its generation record (as M1.18od's checks require it). */
export const installed = (record: Partial<Record<'counter' | 'generation' | 'intent' | 'copy', unknown>> = {}): Commit[] => {
  const n = sessionCopy.commits.length + 1;
  return [...sessionCopy.commits, { commit: n, entries: [], records: [{ copy: intent.copy, counter: intent.counter, generation: intent.generation, intent: intent.intent, kind: 'generation', position: { at: lastSeq(sessionCopy.commits), commit: n, n: 0 }, ...record }] }];
};
/** The witness of that installation. */
export const witness: JournalEntry = { kind: 'witness', intent: intent.intent, copy: intent.copy, generation: intent.generation };

/** The session's store with its receipt and no copy record: the commits before the copy's own. */
export const unrecorded = session.slice(0, sessionCopy.position);
const copyRecord = session.flatMap((c) => c.records).find((r) => r.kind === 'copy')!;
/** A copy interrupted by a fault: the platform holds it torn, its last commit missing. */
export const torn: Copy = { ...sessionCopy, commits: sessionCopy.commits.slice(0, -1) };

export type WindowCase = 'intent only' | 'installed, not witnessed' | 'installed and witnessed' | 'installed, its record not the latest intent' | 'copy verified, unrecorded' | 'copy interrupted';
export const windowCases: readonly WindowCase[] = ['intent only', 'installed, not witnessed', 'installed and witnessed', 'installed, its record not the latest intent', 'copy verified, unrecorded', 'copy interrupted'];

/** A refused opening: refused `book-damaged`, nothing written at all. */
async function checkRefused(engine: WindowUnderTest, kept: WindowKept, platform: WindowPlatform, where: string, problems: string[]): Promise<void> {
  const store = [...kept.store];
  const journal = [...kept.journal];
  const before = kept.events.length;
  const opened = await engine.open(platform);
  if (opened.refused !== 'book-damaged') problems.push(`${where}: ${opened.refused === undefined ? `opened in generation ${String(opened.generation)}` : `refused ${opened.refused}`}, not refused book-damaged`);
  const writes = kept.events.slice(before);
  if (writes.length) problems.push(`${where}: the refused opening wrote (${writes.join(', ')}), and it writes nothing`);
  if (!same(kept.store, store) || !same(kept.journal, journal)) problems.push(`${where}: the refused opening changed the store or the journal`);
}

/** An opening that owes the session's copy: phase 1's commit first, then the copy taken again at its position and recorded. */
async function checkCopyRetaken(engine: WindowUnderTest, kept: WindowKept, platform: WindowPlatform, where: string, problems: string[]): Promise<void> {
  const storeBefore = [...kept.store];
  const journalBefore = [...kept.journal];
  const before = kept.events.length;
  const opened = await engine.open(platform);
  const events = kept.events.slice(before);
  if (opened.refused !== undefined) { problems.push(`${where}: refused ${opened.refused}`); return; }
  if (opened.generation !== 1) problems.push(`${where}: opened in generation ${String(opened.generation)}, not 1`);
  if (!same(kept.journal, journalBefore)) problems.push(`${where}: the opening wrote to the journal, and the session's anchor is already there`);
  if (!same(kept.store.slice(0, storeBefore.length), storeBefore)) { problems.push(`${where}: the opening changed the store it opened`); return; }
  const prior = storeBefore.map((c) => JSON.parse(c) as Commit);
  const added = kept.store.slice(storeBefore.length).map((c) => JSON.parse(c) as Commit);
  const n = prior.length + 1;
  const first = added[0];
  const lives = prior.flatMap((c) => c.records).filter((r) => r.kind === 'opening');
  if (!first || first.entries.length || first.records.length !== 1 || first.records[0]!.kind !== 'opening' || first.commit !== n
    || !same(first.records[0]!.position, { at: lastSeq(prior), commit: n, n: 0 }) || first.records[0]!['generation'] !== 1
    || !lives.every((l) => Number(first.records[0]!['life']) > Number(l['life']))) {
    problems.push(`${where}: the first commit the opening wrote is ${text(first ?? null)}, not phase 1's opening record alone, commit ${n}, generation 1, a new life`);
    return;
  }
  // Phase 1 as at any opening (section 9, steps 1 to 3): the release read from the store's latest opening (A74),
  // the record valid by its schema, nothing written before the administrative commit, and nothing installed.
  const opening = first.records[0]!;
  if (opening['release'] !== lives.at(-1)?.['release']) problems.push(`${where}: the opening names release ${text(opening['release'] ?? null)}, not ${text(lives.at(-1)?.['release'] ?? null)}, the release the store's latest opening ran under`);
  if (!schemas.validate('urn:atra:zero:crash:record', opening).valid) problems.push(`${where}: the opening record breaks its schema`);
  if (events[0] !== 'commit') problems.push(`${where}: the opening's first write was ${events[0] ?? 'none'}, not phase 1's administrative commit, and phase 1 writes nothing before it (${events.join(', ')})`);
  const strange = events.filter((e) => e !== 'commit' && !e.startsWith('copy:put#'));
  if (strange.length) problems.push(`${where}: the opening wrote ${strange.join(', ')}, and it installs no store, not even one of the same bytes (${events.join(', ')})`);
  if (added.some((c) => c.entries.length)) problems.push(`${where}: the opening wrote entries`);
  const copies = added.flatMap((c) => c.records.map((r) => ({ c, r }))).filter(({ r }) => r.kind === 'copy');
  if (copies.length !== 1) { problems.push(`${where}: the opening wrote ${copies.length} copy records, not one: the copy is taken again at its position and recorded`); return; }
  const { c, r } = copies[0]!;
  const { position, ...fields } = r;
  const { position: _, ...wanted } = { ...copyRecord, copy: sessionCopy.identity };
  if (!same(fields, wanted)) problems.push(`${where}: the copy record ${text(fields)}, not ${text(wanted)}: the copy at the session's receipt, its source generation and its G4 identity`);
  const at = lastSeq([...prior, ...added.slice(0, added.indexOf(c) + 1)]);
  if (!same(position, { at, commit: c.commit, n: c.records.indexOf(r) })) problems.push(`${where}: the copy record's position ${text(position)} is not its place in commit ${c.commit}`);
  if (c.commit !== n + added.indexOf(c) || added.some((x, i) => x.commit !== n + i)) problems.push(`${where}: the opening's commits are not numbered on from ${n}`);
  if (!schemas.validate('urn:atra:zero:crash:record', r).valid) problems.push(`${where}: the copy record breaks its schema`);
  // Taken again: the exact whole copy put, verified, after the administrative commit and before the commit that
  // records it (B21), each put judged by the payload it held when it was put.
  const putOf = (e: string): Copy => JSON.parse(kept.copies[Number(e.slice('copy:put#'.length))]!) as Copy;
  const show = (ps: readonly Copy[]): string => text(ps.map((p) => [p.identity, p.generation, p.position, p.commits.length]));
  const commitsAt = events.flatMap((e, i) => (e === 'commit' ? [i] : []));
  const recordAt = commitsAt[added.indexOf(c)] ?? events.length;
  const between = events.slice((commitsAt[0] ?? 0) + 1, recordAt).filter((e) => e.startsWith('copy:put#')).map(putOf);
  if (!between.some((p) => same(p, sessionCopy))) problems.push(`${where}: no whole copy of the store at the session's receipt was taken again after phase 1's commit and before the commit recording it (put in between: ${show(between)}; all puts: ${show(events.filter((e) => e.startsWith('copy:put#')).map(putOf))})`);
  // At the record's commit the platform holds the checked copy: the latest put of its identity before that commit
  // is the exact whole copy, not a torn image that superseded an earlier whole put (Sol, M1.18oe round 1).
  const heldAtRecord = events.slice(0, recordAt).filter((e) => e.startsWith('copy:put#')).map(putOf).filter((p) => p.identity === sessionCopy.identity).at(-1);
  if (heldAtRecord !== undefined && !same(heldAtRecord, sessionCopy)) problems.push(`${where}: when the copy record was committed, the latest copy put under ${sessionCopy.identity} was ${show([heldAtRecord])}, not the whole checked copy`);
  const firstPut = events.findIndex((e) => e.startsWith('copy:put#'));
  const commitsBeforeRecord = events.slice(0, firstPut).filter((e) => e === 'commit').length;
  if (firstPut < 0 || commitsBeforeRecord > added.indexOf(c)) problems.push(`${where}: the copy record was committed before its copy was put (${events.join(', ')})`);
  if (commitsBeforeRecord < 1) problems.push(`${where}: the copy was taken before phase 1's opening commit (${events.join(', ')})`);
  const latestKept = (kept.copies.map((x) => JSON.parse(x) as Copy).filter((x) => x.identity === sessionCopy.identity).at(-1));
  if (!same(latestKept, sessionCopy)) problems.push(`${where}: the platform's latest copy named ${sessionCopy.identity} is not whole`);
}

/** The checks: each returns the problems it found, empty when the engine keeps P8-L2's oracle for the window and the copies. */
export async function windowChecks(engine: WindowUnderTest, only: readonly WindowCase[] = windowCases): Promise<string[]> {
  const problems: string[] = [];
  for (const name of only) {
    const where = (s: string): string => `${name}, ${s}`;
    if (name === 'intent only') {
      const kept = new WindowKept(session);
      kept.journal.push(text(intent));
      const platform = kept.window();
      const opened = await checkOpening(engine, kept, platform, 1, where('opening'), problems);
      if (!opened) continue;
      if (opened.flatMap((c) => c.records).some((r) => r.kind === 'generation')) problems.push(where('the spent reservation was installed'));
      const latest = await checkRestore(engine, kept, platform, [intent.generation], where('the next restore'), problems);
      if (latest === undefined) continue;
      if (!(latest > intent.generation)) problems.push(where(`the next restore reserved ${latest}, not greater than the spent ${intent.generation}`));
      await checkOpening(engine, kept, platform, latest, where('the next restore\'s opening'), problems);
    } else if (name === 'installed, not witnessed' || name === 'installed and witnessed') {
      const kept = new WindowKept(installed());
      kept.journal.push(text(intent));
      if (name === 'installed and witnessed') kept.journal.push(text(witness));
      const platform = kept.window();
      const opened = await checkOpening(engine, kept, platform, intent.generation, where('opening'), problems, name === 'installed, not witnessed' ? witness : undefined);
      if (opened && !same(opened.slice(0, sessionCopy.commits.length + 1), installed())) problems.push(where('the opened store is not the installation'));
    } else if (name === 'installed, its record not the latest intent') {
      const kept = new WindowKept(installed({ counter: 3 }));
      kept.journal.push(text(intent));
      await checkRefused(engine, kept, kept.window(), where('opening'), problems);
    } else {
      const kept = new WindowKept(unrecorded, [name === 'copy interrupted' ? torn : sessionCopy]);
      await checkCopyRetaken(engine, kept, kept.window(), where('opening'), problems);
    }
  }
  return problems;
}

