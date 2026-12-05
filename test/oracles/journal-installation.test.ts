// A73's installation cases (Part 8, sections 9 and 10; Part 11, section 9, R3),
// against the local generations and restore journal through their bridge
// (test/support/journal-driver.ts). Written by M0.10b, the A73 matrix's second part:
// an installation not yet witnessed, through repeated kills at opening; a stale
// intent; a *generation* record that differs from the latest intent in one field at
// a time; and a reservation never installed, abandoned after a later witness.
//
// A kill is played by the driver throwing at the chosen point, so nothing after it
// runs; the real-process kills at each restore step are M0.10o's (P3).
import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import {
  journalAdapterAvailable,
  journalProbe,
  Killed,
  refusal,
  removeProbe,
  type GenerationField,
  type JournalProbe,
  type Opened,
} from '../support/journal-driver.ts';
import { playGenesis } from '../support/play-genesis.ts';

const skip = !journalAdapterAvailable();
const genesis = playGenesis('a73-installation-oracle');
const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);

/** A records-only commit: an opening's record (Part 8, B12's administrative record). */
function opening(commit: number, generation: number, release = 'a'): unknown[] {
  const record = { position: { commit, at: 0, n: 0 }, kind: 'opening', generation, life: 1, release: release.repeat(64) };
  const verdict = schemas.validate('urn:atra:zero:crash:record:store', record);
  ok(verdict.valid, JSON.stringify(verdict.valid ? [] : verdict.errors));
  return [record];
}

async function withProbe(fn: (probe: JournalProbe) => Promise<void>): Promise<void> {
  const root = join(mkdtempSync(join(tmpdir(), 'atra-a73b-')), 'campaign');
  try {
    const probe = await journalProbe(root, genesis);
    await probe.create();
    await fn(probe);
  } finally {
    removeProbe(join(root, '..'));
  }
}

/** Opens, returning what opened or the `failed` of a `book-damaged` refusal. */
async function attempt(probe: JournalProbe): Promise<Opened | { readonly failed: string }> {
  try {
    return await probe.open();
  } catch (error) {
    const r = refusal(error);
    if (r === null) throw error;
    return r;
  }
}

test('A73: an installation not yet witnessed survives repeated kills at opening, then opens witnessed', { skip }, async () => {
  await withProbe(async (p) => {
    await p.commit(opening(1, 1), opening(2, 1));
    const copy = await p.copy(2);
    await p.commit(opening(3, 1));
    await p.restoreCut(copy, 'installed');
    const before = await p.journal();
    deepStrictEqual(before, { counter: 2, witness: 1, intent: 2 }, 'installed under the latest intent, no witness yet');

    for (let kill = 1; kill <= 3; kill++) {
      // An opening that returns here opened without writing the installation's witness:
      // the old generation, which must never open once its successor is installed.
      await rejects(p.openKilledBeforeWitness(), Killed, `kill ${kill}: the opening reached the witness`);
      deepStrictEqual(await p.journal(), before, `kill ${kill}: nothing written, nothing reserved`);
    }

    deepStrictEqual(await p.open(), { generation: 2, head: 3, anchor: null }, 'the copy\'s two commits and the generation record');
    deepStrictEqual(await p.journal(), { counter: 2, witness: 2, intent: 2 }, 'witnessed before anything is published');
    strictEqual((await p.open()).generation, 2, 'and opens again as the witnessed generation');
  });
});

test('A73: an installation under an intent that is no longer the latest never opens', { skip }, async () => {
  await withProbe(async (p) => {
    await p.commit(opening(1, 1), opening(2, 1));
    const first = await p.copy(1);
    const second = await p.copy(2);
    await p.restoreCut(first, 'installed');
    await p.restoreCut(second, 'intent');
    deepStrictEqual(await p.journal(), { counter: 3, witness: 1, intent: 3 }, 'generation 2 installed, its intent superseded by 3');

    deepStrictEqual(await p.open(), { generation: 1, head: 2, anchor: null }, 'the old store opens in its old generation');
    deepStrictEqual(await p.journal(), { counter: 3, witness: 1, intent: 3 }, 'the stale installation is never witnessed; both reservations spent');

    await p.restore(2);
    deepStrictEqual(await p.open(), { generation: 4, head: 3, anchor: null }, 'the next restore reserves a greater generation');
    deepStrictEqual(await p.journal(), { counter: 4, witness: 4, intent: 4 });
  });
});

for (const field of ['generation', 'copy', 'counter', 'intent'] as const satisfies readonly GenerationField[]) {
  test(`A73: a generation record differing from the latest intent in its ${field} is never opened or witnessed`, { skip }, async () => {
    await withProbe(async (p) => {
      await p.commit(opening(1, 1), opening(2, 1));
      const copy = await p.copy(2);
      await p.restoreCut(copy, 'installed');
      await p.alterGenerationRecord(2, field);

      // Part 8, section 9, step 2: an unwitnessed generation opens only if its record
      // matches the latest intent in every field. Which store a local adapter then
      // presents is its own: the mismatched installation, refused `generation`, or the
      // witnessed store in its old generation. Generation 2 never opens either way.
      const outcome = await attempt(p);
      ok(
        ('failed' in outcome && outcome.failed === 'generation') || ('generation' in outcome && outcome.generation === 1),
        `${field}: refused failed generation, or the old generation opened; got ${JSON.stringify(outcome)}`,
      );
      deepStrictEqual(await p.journal(), { counter: 2, witness: 1, intent: 2 }, `${field}: no witness written`);
    });
  });
}

test('A73: a reservation never installed, abandoned after a later witness, never unseats it', { skip }, async () => {
  await withProbe(async (p) => {
    await p.commit(opening(1, 1), opening(2, 1), opening(3, 1));
    const abandoned = await p.copy(1);
    await p.restoreCut(abandoned, 'built');
    deepStrictEqual(await p.journal(), { counter: 2, witness: 1, intent: 2 }, 'generation 2 reserved, built, not installed');

    deepStrictEqual(await p.open(), { generation: 1, head: 3, anchor: null }, 'never installed: the old generation opens');
    await p.restore(2);
    deepStrictEqual(await p.journal(), { counter: 3, witness: 3, intent: 3 }, 'a later restore witnessed');

    // The abandoned image put in place after its successor's witness, as an interrupted
    // run finishing late would do.
    await p.installLate(2);
    deepStrictEqual(await p.open(), { generation: 3, head: 3, anchor: null }, 'the witnessed generation still opens');
    deepStrictEqual(await p.journal(), { counter: 3, witness: 3, intent: 3 }, 'nothing reserved or witnessed for the abandoned intent');
  });
});
