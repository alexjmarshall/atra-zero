// P8-L2's installation window and copies (M1.18oe), run through restore-window-vectors.ts against a small reference
// engine and broken copies of it that must each fail there. The reference is the platform's restore and an
// opening's phase 1 with its section 9, step 2 reconciliation against the restore journal, and the owed copy taken
// again after phase 1's commit; nothing else, and only through the handles the checks give it. It takes a copy
// owed only for a session receipt of the store's own generation (a reading for the reference alone; the checks
// don't ask it).
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { genesis, type Commit } from './opening-damage-vectors.ts';
import { framed, restoreChecks, session, sessionCopy, type Copy, type JournalEntry } from './restore-vectors.ts';
import { installed, intent, torn, unrecorded, windowCases, windowChecks, witness, type WindowCase, type WindowPlatform, type WindowUnderTest } from './restore-window-vectors.ts';

interface Broken {
  /** Takes an unwitnessed intent for an installation whatever the store holds, so it opens the old store in the reserved generation. */
  readonly intentIsInstalled?: boolean;
  /** Reserves from witnessed generations and counters alone, so the spent reservation is reserved again. */
  readonly ignoresSpent?: boolean;
  /** Opens a reconciled installation without writing its witness. */
  readonly noReconcileWitness?: boolean;
  /** Writes the reconciling witness after the opening commit. */
  readonly witnessLate?: boolean;
  /** Reconciles on the generation alone, not every field of the intent. */
  readonly reconcilesLoosely?: boolean;
  /** Opens a store not yet witnessed in the old generation. */
  readonly unwitnessedOpensOld?: boolean;
  /** Never takes an owed copy again. */
  readonly noRetake?: boolean;
  /** Records a copy the platform already holds, without taking it again. */
  readonly recordsHeld?: boolean;
  /** Takes the copy again at the store's head, not at the session's receipt. */
  readonly copyAtHead?: boolean;
  /** Commits the copy record before putting the copy. */
  readonly recordFirst?: boolean;
  /** Takes the copy and records it before phase 1's opening commit. */
  readonly copyBeforeOpening?: boolean;
  /** Records the copy twice. */
  readonly recordsTwice?: boolean;
  /** Puts an unrelated copy (the store's head), commits the record, and only then puts the right copy. */
  readonly unrelatedPutFirst?: boolean;
  /** Puts the copy torn (its last commit missing, its identity the right one), commits the record, then puts it whole. */
  readonly tornPutFirst?: boolean;
  /** Puts the copy whole, then torn under the same identity, commits the record, then puts it whole again (Sol, M1.18oe round 1). */
  readonly tornOverWhole?: boolean;
  /** Lawful: puts the copy whole, then an unrelated copy under another identity, then commits the record. */
  readonly unrelatedAfterWhole?: boolean;
  /** Writes its opening record with no release, or another release than the store's latest opening's. */
  readonly release?: 'missing' | 'other';
  /** Installs the store it read, the same bytes, before or after phase 1's commit. */
  readonly reinstalls?: 'before' | 'after';
}

const lastSeqOf = (cs: readonly Commit[]): number => Math.max(0, ...cs.flatMap((c) => c.entries.map((e) => e.seq)));

function reference(broken: Broken = {}): WindowUnderTest {
  async function takeCopies(p: WindowPlatform, generation: number): Promise<void> {
    const store = p.store.read();
    const records = store.flatMap((c) => c.records);
    for (const receipt of records.filter((r) => r.kind === 'receipt' && r['generation'] === generation)) {
      const admission = records.find((r) => r.kind === 'admission' && r['token'] === receipt['token']);
      if (admission?.['operation'] !== 'session') continue;
      const position = receipt.position.commit;
      if (records.some((r) => r.kind === 'copy' && (r['holds'] as { commit: number }).commit === position)) continue;
      if (broken.noRetake) continue;
      const image = broken.copyAtHead ? store : store.slice(0, position);
      const copy: Copy = { identity: framed('copy', generation, genesis, image), generation, position: image.length, commits: image };
      const held = p.copies.list().find((c) => c.identity === copy.identity);
      const n = p.store.read().length + 1;
      const record = { copy: copy.identity, generation, holds: receipt.position, kind: 'copy', position: { at: lastSeqOf(p.store.read()), commit: n, n: 0 }, session: 1 };
      const write = async (): Promise<void> => {
        await p.store.commit({ commit: n, entries: [], records: [record] });
        if (broken.recordsTwice) await p.store.commit({ commit: n + 1, entries: [], records: [{ ...record, position: { ...record.position, commit: n + 1 } }] });
      };
      if (broken.recordsHeld && held) { await write(); continue; }
      if (broken.recordFirst) { await write(); await p.copies.put(copy); continue; }
      if (broken.unrelatedPutFirst) { await p.copies.put({ identity: framed('copy', generation, genesis, store), generation, position: store.length, commits: store }); await write(); await p.copies.put(copy); continue; }
      if (broken.tornOverWhole) { await p.copies.put(copy); await p.copies.put({ ...copy, commits: copy.commits.slice(0, -1) }); await write(); await p.copies.put(copy); continue; }
      if (broken.unrelatedAfterWhole) { await p.copies.put(copy); await p.copies.put({ identity: framed('copy', generation, genesis, store), generation, position: store.length, commits: store }); await write(); continue; }
      if (broken.tornPutFirst) { await p.copies.put({ ...copy, commits: copy.commits.slice(0, -1) }); await write(); await p.copies.put(copy); continue; }
      await p.copies.put(copy);
      await write();
    }
  }
  return {
    async restore(p: WindowPlatform, identity: string) {
      const copy = p.copy(identity);
      const entries = p.journal.entries();
      const counted = broken.ignoresSpent ? entries.filter((e) => e.kind !== 'intent' || entries.some((w) => w.kind === 'witness' && w.intent === e.intent)) : entries;
      const counter = Math.max(0, ...counted.filter((e) => e.kind === 'intent').map((e) => (e as { counter: number }).counter));
      const known = Math.max(...counted.map((e) => e.generation));
      const next = Math.max(counter, known) + 1;
      const id = `intent-${String(entries.filter((e) => e.kind === 'intent').length + 1).padStart(4, '0')}`;
      const n = copy.commits.length + 1;
      await p.journal.append({ kind: 'intent', intent: id, copy: copy.identity, generation: next, counter: next });
      await p.store.install([...copy.commits, { commit: n, entries: [], records: [{ copy: copy.identity, counter: next, generation: next, intent: id, kind: 'generation', position: { at: lastSeqOf(copy.commits), commit: n, n: 0 } }] }]);
      await p.journal.append({ kind: 'witness', intent: id, copy: copy.identity, generation: next });
    },
    async open(p: WindowPlatform) {
      const store = p.store.read();
      const records = store.flatMap((c) => c.records);
      const journal = p.journal.entries();
      const witnessed = journal.filter((e) => e.kind === 'witness').at(-1)!;
      const latestIntent = journal.filter((e) => e.kind === 'intent').at(-1) as (JournalEntry & { kind: 'intent' }) | undefined;
      const installedRecord = records.filter((r) => r.kind === 'generation').at(-1);
      let generation = Number(installedRecord?.['generation'] ?? 1);
      let owedWitness: JournalEntry | undefined;
      const prefixHolds = (copyId: unknown): boolean => {
        if (!installedRecord) return true;
        const image = store.slice(0, installedRecord.position.commit - 1);
        const source = Number(image.flatMap((c) => c.records).filter((r) => r.kind === 'generation').at(-1)?.['generation'] ?? 1);
        return framed('copy', source, genesis, image) === copyId;
      };
      if (broken.intentIsInstalled && latestIntent && !journal.some((e) => e.kind === 'witness' && e.intent === latestIntent.intent)) {
        generation = latestIntent.generation;
      } else if (generation !== witnessed.generation) {
        const matches = latestIntent && installedRecord && !journal.some((e) => e.kind === 'witness' && e.intent === latestIntent.intent)
          && (broken.reconcilesLoosely ? installedRecord['generation'] === latestIntent.generation
            : ['intent', 'generation', 'copy', 'counter'].every((k) => installedRecord[k] === latestIntent[k as keyof typeof latestIntent]));
        if (!matches || !prefixHolds(latestIntent!.copy)) return { refused: 'book-damaged' };
        owedWitness = { kind: 'witness', intent: latestIntent!.intent, copy: latestIntent!.copy, generation: latestIntent!.generation };
        if (broken.unwitnessedOpensOld) generation = witnessed.generation;
      } else if (installedRecord) {
        const w = journal.filter((e) => e.kind === 'witness' && e.generation === generation).at(-1);
        if (!w || w.kind !== 'witness' || w.intent !== installedRecord['intent'] || !prefixHolds(w.copy)) return { refused: 'book-damaged' };
      }
      if (owedWitness && !broken.noReconcileWitness && !broken.witnessLate) await p.journal.append(owedWitness);
      if (broken.copyBeforeOpening) await takeCopies(p, generation);
      if (broken.reinstalls === 'before') await p.store.install(p.store.read());
      const now = p.store.read();
      const openings = records.filter((r) => r.kind === 'opening');
      const n = now.length + 1;
      const release = broken.release === 'missing' ? {} : { release: broken.release === 'other' ? 'another-release' : String(openings.at(-1)!['release']) };
      await p.store.commit({ commit: n, entries: [], records: [{ generation, kind: 'opening', life: Math.max(...openings.map((r) => Number(r['life']))) + 1, position: { at: lastSeqOf(now), commit: n, n: 0 }, ...release }] });
      if (broken.reinstalls === 'after') await p.store.install(p.store.read());
      if (owedWitness && broken.witnessLate) await p.journal.append(owedWitness);
      if (!broken.copyBeforeOpening) await takeCopies(p, generation);
      return { generation };
    },
  };
}

test('P8-L2 window: the fault states the checks set up', () => {
  deepStrictEqual(windowCases.length, 6);
  deepStrictEqual(session.slice(0, sessionCopy.commits.length), sessionCopy.commits, "no commit since the copy: the old store's bytes are the copy's");
  strictEqual(session.length, sessionCopy.commits.length + 1, "the old store's one later commit is the copy's own record");
  deepStrictEqual(session.at(-1)!.records.map((r) => r.kind), ['copy']);
  deepStrictEqual(installed().slice(0, -1), sessionCopy.commits);
  deepStrictEqual(installed().at(-1)!.records[0], { copy: sessionCopy.identity, counter: 2, generation: 2, intent: 'intent-0001', kind: 'generation', position: { at: 1, commit: 3, n: 0 } });
  deepStrictEqual(witness, { kind: 'witness', intent: intent.intent, copy: intent.copy, generation: 2 });
  deepStrictEqual(unrecorded, sessionCopy.commits, 'the unrecorded copy: the store stops at the session receipt');
  strictEqual(torn.commits.length, sessionCopy.commits.length - 1);
});

test('P8-L2 window: the reference engine keeps the oracle, and M1.18od\'s restores too', async () => {
  deepStrictEqual(await windowChecks(reference()), []);
  deepStrictEqual(await restoreChecks(reference()), []);
});

const brokens: readonly [string, Broken, WindowCase, RegExp][] = [
  ['intent only: the old store opened in the reserved generation', { intentIsInstalled: true }, 'intent only', /opened in generation 2, not the reserved 1/],
  ['intent only: the spent reservation reserved again', { ignoresSpent: true }, 'intent only', /reserved again|not greater than every generation|counter went/],
  ['installed: opened without its witness', { noReconcileWitness: true }, 'installed, not witnessed', /not the installation's witness alone/],
  ['installed: witnessed after the opening commit', { witnessLate: true }, 'installed, not witnessed', /first write was commit, not the witness/],
  ['installed: opened in the old generation', { unwitnessedOpensOld: true }, 'installed, not witnessed', /opened in generation 1, not the reserved 2/],
  ['installed: reconciled on the generation alone', { reconcilesLoosely: true }, 'installed, its record not the latest intent', /not refused book-damaged/],
  ['copy verified: never taken again', { noRetake: true }, 'copy verified, unrecorded', /0 copy records/],
  ['copy interrupted: never taken again', { noRetake: true }, 'copy interrupted', /0 copy records/],
  ['copy interrupted: the torn copy recorded, not taken again', { recordsHeld: true }, 'copy interrupted', /latest copy .* is not whole/],
  ['copy verified: the held copy recorded, not taken again', { recordsHeld: true }, 'copy verified, unrecorded', /no whole copy .* taken again/],
  ['copy: taken again at the store\'s head', { copyAtHead: true }, 'copy verified, unrecorded', /G4 identity/],
  ['copy: recorded before it is put', { recordFirst: true }, 'copy interrupted', /committed before its copy was put/],
  ['copy: taken before phase 1\'s commit', { copyBeforeOpening: true }, 'copy verified, unrecorded', /not phase 1's opening record alone/],
  ['copy: recorded twice', { recordsTwice: true }, 'copy interrupted', /2 copy records/],
  // Sol's round 0 findings (reviews/M1.18oe-r0-sol.md). F1: the put before the record must be the right copy.
  ['copy verified: an unrelated copy put, recorded, then the right one put', { unrelatedPutFirst: true }, 'copy verified, unrecorded', /no whole copy .* taken again after phase 1's commit and before the commit recording it/],
  ['copy interrupted: an unrelated copy put, recorded, then the right one put', { unrelatedPutFirst: true }, 'copy interrupted', /no whole copy .* taken again after phase 1's commit and before the commit recording it/],
  ['copy verified: a torn copy put, recorded, then put whole', { tornPutFirst: true }, 'copy verified, unrecorded', /no whole copy .* taken again after phase 1's commit and before the commit recording it/],
  ['copy interrupted: a torn copy put, recorded, then put whole', { tornPutFirst: true }, 'copy interrupted', /no whole copy .* taken again after phase 1's commit and before the commit recording it/],
  // F2: the copy-owed opening keeps phase 1's checks.
  ['copy verified: the opening names no release', { release: 'missing' }, 'copy verified, unrecorded', /names release null, not/],
  ['copy interrupted: the opening names another release', { release: 'other' }, 'copy interrupted', /names release "another-release", not/],
  ['copy verified: put whole, then torn under its identity, recorded, then put whole', { tornOverWhole: true }, 'copy verified, unrecorded', /when the copy record was committed, the latest copy put under .* not the whole checked copy/],
  ['copy interrupted: put whole, then torn under its identity, recorded, then put whole', { tornOverWhole: true }, 'copy interrupted', /when the copy record was committed, the latest copy put under .* not the whole checked copy/],
  ["copy verified: the same bytes installed before phase 1's commit", { reinstalls: 'before' }, 'copy verified, unrecorded', /first write was install.*|wrote install, and it installs no store/],
  ["copy interrupted: the same bytes installed after phase 1's commit", { reinstalls: 'after' }, 'copy interrupted', /wrote install, and it installs no store/],
];

for (const [name, broken, only, expected] of brokens) {
  test(`P8-L2 window: a broken engine fails, ${name}`, async () => {
    const problems = await windowChecks(reference(broken), [only]);
    ok(problems.some((p) => expected.test(p)), `expected ${String(expected)}, got:\n${problems.join('\n')}`);
  });
}

test("P8-L2 window: F1's lawful order still passes in both copy states, put after the administrative commit and before the record", async () => {
  for (const only of ['copy verified, unrecorded', 'copy interrupted'] as const) deepStrictEqual(await windowChecks(reference(), [only]), []);
});

test('P8-L2 window: a whole put, then an unrelated copy under another identity, then the record, passes in both copy states', async () => {
  for (const only of ['copy verified, unrecorded', 'copy interrupted'] as const) deepStrictEqual(await windowChecks(reference({ unrelatedAfterWhole: true }), [only]), []);
});

test('P8-L2 window: each broken engine fails the whole run of the checks too', async () => {
  for (const [name, broken] of brokens) ok((await windowChecks(reference(broken))).length > 0, name);
});
