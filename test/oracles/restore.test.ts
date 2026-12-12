// P8-L2's restores, first part (M1.18od), run through restore-vectors.ts against a small reference restore and
// broken copies of it that must each fail there. The reference is the platform's four steps and an opening's
// phase 1 on an installed store, and nothing else: no writer, no engine. It reads and writes only through the
// handles the checks give it. Its opening recomputes the installed prefix's copy identity (Part 11, G4) against
// the latest witness, as section 9's step 2 asks, and refuses `book-damaged` when they differ.
import { deepStrictEqual, notStrictEqual, ok, rejects, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { checkJournal, type LedgerCommit, type JournalView } from './ledger-invariants.ts';
import type { Commit } from './opening-damage-vectors.ts';
import { genesis } from './opening-damage-vectors.ts';
import { created, framed, restoreChecks, restoredLog, scenarios, session, sessionCopy, type JournalEntry, type Platform, type RestoreUnderTest } from './restore-vectors.ts';

interface Broken {
  /** X18: numbers the restored generation from the copy's own generation. */
  readonly fromCopy?: boolean;
  /** Reserves without incrementing the counter. */
  readonly sameCounter?: boolean;
  /** Installs before journaling its intent. */
  readonly installFirst?: boolean;
  /** Skips the witness. */
  readonly noWitness?: boolean;
  /** Installs the copy's image, then commits the generation record separately: two steps, not one. */
  readonly twoSteps?: boolean;
  /** Installs the store as it stands, not the copy's image. */
  readonly wholeStore?: boolean;
  /** Opens in the copy's generation, not the reserved one. */
  readonly opensOld?: boolean;
  /** Reuses the intent's identity. */
  readonly oldIntent?: boolean;
  /** Writes the witness again at opening. */
  readonly witnessAtOpening?: boolean;
  /** Reuses the copy's opening life. */
  readonly oldLife?: boolean;
  /** Opens by installing the store with its opening commit, not appending it (Sol, M1.18od round 0). */
  readonly reinstallAtOpening?: boolean;
  /** In the second restored generation, opens on a changed installed prefix, reinstalled (Sol, M1.18od round 0). */
  readonly changePrefixAtOpening?: boolean;
  /** In the second restored generation, numbers its opening commit 99 at entry 0 (Sol, M1.18od round 0). */
  readonly wrongPosition?: boolean;
  /** Opens without recomputing the installed prefix's copy identity. */
  readonly noPrefixCheck?: boolean;
  /** Opens the first restored generation in the old one, when it is not the last restore. */
  readonly opensOldOnce?: boolean;
  /** On refusing, reinstalls the same image (Sol, M1.18od round 1). */
  readonly refusalReinstalls?: boolean;
  /** On refusing, appends a commit and reinstalls the old image to undo it (Sol, M1.18od round 1). */
  readonly refusalUndoes?: boolean;
}

function reference(broken: Broken = {}): RestoreUnderTest {
  return {
    async restore(p: Platform, identity: string) {
      const copy = p.copy(identity);
      const entries = p.journal.entries();
      const counter = Math.max(0, ...entries.filter((e) => e.kind === 'intent').map((e) => (e as { counter: number }).counter));
      const known = Math.max(...entries.map((e) => e.generation));
      const intents = entries.filter((e) => e.kind === 'intent').length;
      const next = broken.sameCounter ? Math.max(counter, known) : Math.max(counter, known) + 1;
      const generation = broken.fromCopy ? copy.generation + 1 : next;
      const intent: JournalEntry = { kind: 'intent', intent: `intent-${String(broken.oldIntent ? 1 : intents + 1).padStart(4, '0')}`, copy: copy.identity, generation, counter: next };
      const image = broken.wholeStore ? p.store.read() : copy.commits;
      const at = Math.max(0, ...image.flatMap((c) => c.entries.map((e) => e.seq)));
      const n = image.length + 1;
      const record: Commit = { commit: n, entries: [], records: [{ copy: copy.identity, counter: next, generation, intent: intent.intent, kind: 'generation', position: { at, commit: n, n: 0 } }] };
      if (broken.installFirst) await p.store.install([...image, record]);
      await p.journal.append(intent);
      if (broken.twoSteps) { await p.store.install(image); await p.store.commit(record); }
      else if (!broken.installFirst) await p.store.install([...image, record]);
      if (!broken.noWitness) await p.journal.append({ kind: 'witness', intent: intent.intent, copy: copy.identity, generation });
    },
    async open(p: Platform) {
      const store = p.store.read();
      const records = store.flatMap((c) => c.records);
      const installed = records.filter((r) => r.kind === 'generation').at(-1);
      if (installed && !broken.noPrefixCheck) {
        const image = store.slice(0, (installed['position'] as { commit: number }).commit - 1);
        const source = Number(image.flatMap((c) => c.records).filter((r) => r.kind === 'generation').at(-1)?.['generation'] ?? 1);
        const witness = p.journal.entries().filter((e) => e.kind === 'witness' && e.generation === installed['generation']).at(-1);
        if (!witness || witness.kind !== 'witness' || framed('copy', source, genesis, image) !== witness.copy) {
          if (broken.refusalReinstalls) await p.store.install(store);
          if (broken.refusalUndoes) { await p.store.commit({ commit: store.length + 1, entries: [], records: [] }); await p.store.install(store); }
          return { refused: 'book-damaged' };
        }
      }
      let generation = installed && !broken.opensOld ? Number(installed['generation']) : 1;
      const openings = records.filter((r) => r.kind === 'opening');
      if (broken.opensOldOnce && generation === 2 && p.journal.entries().length === created.length + 2 && openings.length === 1) generation = 1;
      const life = broken.oldLife ? Number(openings.at(-1)!['life']) : Math.max(...openings.map((r) => Number(r['life']))) + 1;
      const second = generation === 3;
      let at = Math.max(0, ...store.flatMap((c) => c.entries.map((e) => e.seq)));
      let n = store.length + 1;
      if (broken.wrongPosition && second) { n = 99; at = 0; }
      if (broken.witnessAtOpening) {
        const last = p.journal.entries().at(-1)!;
        await p.journal.append({ ...last, kind: 'witness' } as JournalEntry);
      }
      const commit: Commit = { commit: n, entries: [], records: [{ generation, kind: 'opening', life, position: { at, commit: n, n: 0 }, release: String(openings.at(-1)!['release']) }] };
      if (broken.reinstallAtOpening) await p.store.install([...store, commit]);
      else if (broken.changePrefixAtOpening && second) {
        const changed = store.map((c, i) => (i === 1 ? { ...c, entries: c.entries.map((e) => ({ ...e, payload: { ...(e['payload'] as object), fields: { players: ['other'], session: 1 } } })) } : c));
        await p.store.install([...changed, commit]);
      } else await p.store.commit(commit);
      return { generation };
    },
  };
}

test('P8-L2 restores: the scenarios, the copy and the restored log they rest on', () => {
  deepStrictEqual(scenarios.map((s) => [s.restores, s.openEach, s.tamper ?? false]), [[1, true, false], [2, true, false], [2, false, false], [1, true, true]]);
  deepStrictEqual(sessionCopy.commits.length, 2);
  deepStrictEqual(restoredLog.slice(0, 2), sessionCopy.commits, "the restored log begins with the session's copy");
  deepStrictEqual(session.slice(0, 2), sessionCopy.commits, "the session's store begins with its copy");
});

test("P8-L2 restores: the session's copy has its G4 identity, and the journal its anchor", () => {
  // Sol's independent computation in M1.18od's round 0 review, over this fixture rechained onto the play genesis record.
  strictEqual(sessionCopy.identity, 'ae3653d8ee8ff71ad3a7159366db3cf84b95f350c9cb5f0be5d11a3bcab7c8f2');
  const record = session.flatMap((c) => c.records).find((r) => r.kind === 'copy')!;
  strictEqual(record['copy'], sessionCopy.identity, 'the copy record names the G4 identity, not the stand-in');
  strictEqual(restoredLog.flatMap((c) => c.records).find((r) => r.kind === 'generation')!['copy'], sessionCopy.identity);
  deepStrictEqual(created.map((e) => e.kind), ['witness', 'anchor']);
  deepStrictEqual(created[1], { kind: 'anchor', generation: 1, commit: 2, digest: framed('prefix', 1, genesis, sessionCopy.commits) });
  notStrictEqual(framed('prefix', 1, genesis, sessionCopy.commits), sessionCopy.identity, 'an anchor and a copy differ by their tag');
});

test('P8-L2 restores: every restore not the last of a back-to-back schedule is opened before the next', async () => {
  const engine = reference();
  const calls: string[] = [];
  await restoreChecks({
    restore: async (p, c) => { calls.push('restore'); await engine.restore(p, c); },
    open: async (p) => { calls.push('open'); return engine.open(p); },
  });
  deepStrictEqual(calls.join(), 'restore,open,restore,open,restore,open,restore,restore,open,restore,open');
});

test('P8-L2 restores: the reference restore keeps the oracle', async () => {
  deepStrictEqual(await restoreChecks(reference()), []);
});

const brokens: readonly [string, Broken, RegExp][] = [
  ['X18: a generation numbered from the copy', { fromCopy: true }, /reserved again|not greater/],
  ['the counter not incremented', { sameCounter: true }, /counter went/],
  ['installed before its intent', { installFirst: true }, /steps were install, journal:intent/],
  ['no witness', { noWitness: true }, /steps were journal:intent,? ?install/],
  ['the generation record committed after the image, not in one step', { twoSteps: true }, /steps were journal:intent, install, commit/],
  ['the store as it stands installed, not the copy', { wholeStore: true }, /generation record alone/],
  ['opened in the old generation', { opensOld: true }, /opened in generation 1/],
  ['an intent identity reused', { oldIntent: true }, /not a new one/],
  ['witnessed again at opening', { witnessAtOpening: true }, /wrote to the journal/],
  ['an old life reused', { oldLife: true }, /life .* is not a new one/],
  ['opened by installing the store with its commit', { reinstallAtOpening: true }, /opening's writes were install/],
  ['the second restored generation opened on a changed prefix', { changePrefixAtOpening: true }, /from the opened first restored generation, opening 2: the opening's writes were install/],
  ['the second restored generation opened at commit 99, entry 0', { wrongPosition: true }, /opening 2: the opening's commit 99/],
  ['opened without the installed prefix checked against its witness', { noPrefixCheck: true }, /installed prefix changed before its opening, opening 1: an installed prefix .* was opened/],
  ['the first restored generation opened in the old one, before the same copy is restored again', { opensOldOnce: true }, /from the opened first restored generation, opening 1: opened in generation 1/],
  ['a refused opening reinstalling the same image', { refusalReinstalls: true }, /refused opening wrote \(install\)/],
  ['a refused opening appending a commit, then reinstalling to undo it', { refusalUndoes: true }, /refused opening wrote \(commit, install\)/],
];

for (const [name, broken, expect] of brokens) {
  test(`P8-L2 restores: a broken restore fails, ${name}`, async () => {
    const problems = await restoreChecks(reference(broken));
    notStrictEqual(problems.length, 0, 'the broken restore kept the oracle');
    ok(problems.some((p) => expect.test(p)), problems.join('\n'));
  });
}


// Bind the existing executable X18 restore to the named P8-I5 journal
// invariant, reading the journal and installed image from its own oracle
// boundary. Adapt the synthetic creation witness and copy metadata to the
// journal view used by the actual local adapter; never repair a generation.
test('M1.26o X18: P8-I5 rejects the second reservation numbered from the same copy', async () => {
  function checkedRestore(broken: Broken): RestoreUnderTest {
    const engine = reference(broken);
    return {
      open: engine.open,
      async restore(p, copy) {
        await engine.restore(p, copy);
        const rows = p.journal.entries();
        const intents = rows.filter(r => r.kind === 'intent').map(r => ({
          intent: r.intent, generation: r.generation, counter: r.counter,
          copy: r.copy, sourceGeneration: p.copy(r.copy).generation,
        }));
        const view: JournalView = {
          counter: Math.max(1, ...intents.map(i => i.counter)),
          intents,
          witnesses: rows.filter(r => r.kind === 'witness').map(r => ({
            generation: r.generation, counter: r.generation,
            intent: r.generation === 1 ? null : r.intent,
            copy: r.generation === 1 ? null : r.copy,
          })),
          anchors: rows.filter(r => r.kind === 'anchor'),
        };
        // The kept store uses the same whole-commit JSON fixture, with
        // additional entry fields retained for the prefix digest.
        checkJournal(p.store.genesis(), p.store.read() as unknown as readonly LedgerCommit[], view);
      },
    };
  }
  deepStrictEqual(await restoreChecks(checkedRestore({})), []);
  await rejects(restoreChecks(checkedRestore({fromCopy:true})), /P8-I5: journal-counter/);
});
