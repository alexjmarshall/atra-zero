// The directory barriers of creating a campaign (Part 8, section 3 and B0; Part 11,
// section 8, pin 5, and section 19), as [ruling #43] asks: every directory entry the
// creation makes is durable before it reports success, from the campaign's immediate
// parent back through the parent of the highest directory it made.
//
// These tests verify the protocol: which barriers run, in what order, and what a
// failing one leaves. The barriers are traced in place of the platform's
// (`traceDirectoryBarriers`), on any host; nothing here cuts power, so nothing here
// demonstrates that a campaign survives one (section 19).
//
// [ruling #43]: https://github.com/alexjmarshall/atra-zero/issues/43#issuecomment-7420003594
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { DurabilityUnsupported, traceDirectoryBarriers } from '../../src/adapters/node/durability.ts';
import { campaignGenesis, createPlayCampaign, openActive } from '../../src/adapters/node/generations.ts';
import { BookDamaged } from '../../src/adapters/node/journal.ts';
import { asHost } from '../support/host.ts';

async function withBase(fn: (base: string) => Promise<void>): Promise<void> {
  const base = resolve(mkdtempSync(join(tmpdir(), 'atra-barriers-')));
  try { await fn(base); }
  finally { rmSync(base, { recursive: true, force: true }); }
}

class InjectedBarrierFailure extends Error {}

/** Creates a campaign with its barriers traced, failing the one at `failAt`, if any. */
function createTraced(campaign: string, failAt?: (dir: string) => boolean): { trace: string[]; genesis?: string; error?: unknown } {
  const trace: string[] = [];
  try {
    const genesis = traceDirectoryBarriers((dir) => {
      trace.push(resolve(dir));
      if (failAt?.(resolve(dir))) throw new InjectedBarrierFailure(dir);
      return 'synced';
    }, () => createPlayCampaign(campaign));
    return { trace, genesis };
  } catch (error) {
    return { trace, error };
  }
}

/** The barriers outside the staged campaign, in order: the entries its publication relies on. */
function outsideStaging(trace: readonly string[], parent: string): string[] {
  return trace.filter((dir) => !dir.startsWith(join(parent, '.atra-new-')));
}

const cases = [
  { name: 'a parent that already exists', made: [] as string[] },
  { name: 'one missing ancestor', made: ['outer'] },
  { name: 'several missing ancestors', made: ['outer', 'middle', 'inner'] },
];

for (const { name, made } of cases) {
  test(`creation under ${name} syncs every entry it made, parent first, before it succeeds`, async () => {
    await withBase(async (base) => {
      const parent = join(base, ...made);
      const campaign = join(parent, 'campaign');
      const { trace, genesis, error } = createTraced(campaign);
      strictEqual(error, undefined);
      ok(genesis);
      // The staged campaign's own barriers come first, then the published entries, upwards.
      const expected = [parent];
      for (let dir = parent; dir !== base; ) { dir = dirname(dir); expected.push(dir); }
      deepStrictEqual(outsideStaging(trace, parent), expected);
      deepStrictEqual(trace.slice(-expected.length), expected, 'the published entries are synced last, in order');
      ok(trace.length > expected.length, 'the staged generation and root are synced before publication');
      ok(!trace.includes(dirname(base)), 'nothing above the parent of the highest directory made');
      strictEqual(await campaignGenesis(campaign), genesis);
    });
  });
}

test('a failing barrier after publication fails creation, and keeps the published campaign', async () => {
  await withBase(async (base) => {
    // Each barrier outside staging: the parent, each made ancestor's parent, and the
    // existing directory above them all, each failing in a fresh tree.
    for (let i = 0; i < 4; i++) {
      const root = join(base, `tree-${i}`);
      mkdirSync(root);
      const parent = join(root, 'outer', 'middle', 'inner');
      const failing = [parent, join(root, 'outer', 'middle'), join(root, 'outer'), root][i]!;
      const campaign = join(parent, 'campaign');
      const { trace, genesis, error } = createTraced(campaign, (dir) => dir === failing);
      ok(error instanceof InjectedBarrierFailure, `${failing}: creation reports no success`);
      strictEqual(genesis, undefined);
      strictEqual(trace.at(-1), failing, 'nothing runs after the failing barrier');
      ok(existsSync(campaign), 'the published campaign is not deleted to clean up');
      // Its genesis is read back, it opens, and creating it again is refused.
      const held = await campaignGenesis(campaign);
      (await openActive(campaign, held)).close();
      throws(() => createPlayCampaign(campaign), (e) => e instanceof BookDamaged && e.failed === 'genesis');
    }
  });
});

test('a failing barrier before publication leaves no campaign and nothing staged', async () => {
  await withBase(async (base) => {
    const parent = join(base, 'outer', 'inner');
    const campaign = join(parent, 'campaign');
    const { error } = createTraced(campaign, (dir) => dir.startsWith(join(parent, '.atra-new-')));
    ok(error instanceof InjectedBarrierFailure);
    strictEqual(existsSync(campaign), false);
    deepStrictEqual(readdirSync(parent), [], 'its own staging is removed');
    const genesis = createPlayCampaign(campaign);
    strictEqual(await campaignGenesis(campaign), genesis, 'creating it again makes it');
  });
});

test('native Windows without the opt-in still refuses a nested creation before making any ancestor', async () => {
  await withBase(async (base) => {
    await asHost('win32', false, () => {
      throws(() => createPlayCampaign(join(base, 'outer', 'inner', 'campaign')), DurabilityUnsupported);
    });
    deepStrictEqual(readdirSync(base), [], 'nothing is made');
  });
});
