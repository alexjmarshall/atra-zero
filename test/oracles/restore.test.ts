// P8-L2's restores, first part (M1.18od), run through restore-vectors.ts against a small reference restore and
// broken copies of it that must each fail there. The reference is the platform's four steps and an opening's
// phase 1 on an installed store, and nothing else: no writer, no engine. It reads and writes only through the
// handles the checks give it.
import { deepStrictEqual, notStrictEqual, ok } from 'node:assert/strict';
import { test } from 'node:test';
import type { Commit } from './opening-damage-vectors.ts';
import { restoreChecks, restoredLog, scenarios, sessionCopy, type JournalEntry, type Platform, type RestoreUnderTest } from './restore-vectors.ts';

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
      const generation = installed && !broken.opensOld ? Number(installed['generation']) : 1;
      const openings = records.filter((r) => r.kind === 'opening');
      const life = broken.oldLife ? Number(openings.at(-1)!['life']) : Math.max(...openings.map((r) => Number(r['life']))) + 1;
      const at = Math.max(0, ...store.flatMap((c) => c.entries.map((e) => e.seq)));
      const n = store.length + 1;
      if (broken.witnessAtOpening) {
        const last = p.journal.entries().at(-1)!;
        await p.journal.append({ ...last, kind: 'witness' } as JournalEntry);
      }
      await p.store.commit({ commit: n, entries: [], records: [{ generation, kind: 'opening', life, position: { at, commit: n, n: 0 }, release: String(openings.at(-1)!['release']) }] });
      return { generation };
    },
  };
}

test('P8-L2 restores: the scenarios, the copy and the restored log they rest on', () => {
  deepStrictEqual(scenarios.map((s) => s.restores), [1, 2]);
  ok(/^[0-9a-f]{64}$/.test(sessionCopy.identity));
  deepStrictEqual(sessionCopy.commits.length, 2);
  deepStrictEqual(restoredLog.slice(0, 2), sessionCopy.commits, "the restored log begins with the session's copy");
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
];

for (const [name, broken, expect] of brokens) {
  test(`P8-L2 restores: a broken restore fails, ${name}`, async () => {
    const problems = await restoreChecks(reference(broken));
    notStrictEqual(problems.length, 0, 'the broken restore kept the oracle');
    ok(problems.some((p) => expect.test(p)), problems.join('\n'));
  });
}
