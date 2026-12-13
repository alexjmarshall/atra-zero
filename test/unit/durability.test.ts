// The local adapter's directory durability on a host without a directory barrier
// (Part 11, section 19, the designer's ruling on Windows directory durability):
// a barrier performed is told apart from one unsupported; without the development
// and test opt-in, every entry that may modify campaign state refuses before it
// writes; under it, the generations run whole. Windows is stood in for by
// `process.platform` (test/support/host.ts); on a real Windows host the POSIX case
// is skipped.
import { deepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DurabilityUnsupported, requireDurableHost, syncDirectory, WINDOWS_OPT_IN } from '../../src/adapters/node/durability.ts';
import {
  anchorSession,
  createCampaign,
  openActive,
  openGeneration,
  restoreFromCopy,
  takeCheckedCopy,
} from '../../src/adapters/node/generations.ts';
import { NodeJournal } from '../../src/adapters/node/journal.ts';
import { NodeStore } from '../../src/adapters/node/store.ts';
import { asHost } from '../support/host.ts';
import { playGenesis } from '../support/play-genesis.ts';

const genesis = playGenesis('durability-unit');

// The opt-in's warning, from wherever in this file it is first given.
const warnings: Error[] = [];
process.on('warning', (w: Error) => { if ((w as { code?: string }).code === 'ATRA_ZERO_DIRECTORY_DURABILITY') warnings.push(w); });

async function withRoot(fn: (root: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'atra-durability-'));
  try { await fn(join(dir, 'campaign')); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Every file under `dir`, with its bytes, by relative path. */
function tree(dir: string, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) for (const [k, v] of tree(path, prefix + name + '/')) out.set(k, v);
    else out.set(prefix + name, readFileSync(path).toString('base64'));
  }
  return out;
}

test('a POSIX host runs the directory barrier and says so', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-durability-'));
  try {
    strictEqual(syncDirectory(dir), 'synced');
    throws(() => syncDirectory(join(dir, 'absent')), { code: 'ENOENT' }, 'the barrier really opens the directory');
    requireDurableHost();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a host without a directory barrier runs none and answers unsupported, not synced', async () => {
  await asHost('win32', true, () => {
    // A directory that doesn't exist: had a barrier been attempted, opening it would throw.
    strictEqual(syncDirectory(join(tmpdir(), 'atra-durability-no-such-directory')), 'unsupported');
  });
});

test('on Windows without the opt-in the adapter refuses, naming the limitation and the opt-in', async () => {
  await asHost('win32', false, () => {
    throws(() => requireDurableHost(), (e: unknown) =>
      e instanceof DurabilityUnsupported && e.message.includes('not yet conforming') && e.message.includes(`${WINDOWS_OPT_IN}=1`));
  });
  await asHost('win32', true, () => requireDurableHost());
  // Only the exact value opts in.
  process.env[WINDOWS_OPT_IN] = 'yes';
  try {
    await asHost('win32', true, () => {
      process.env[WINDOWS_OPT_IN] = 'true';
      throws(() => requireDurableHost(), DurabilityUnsupported);
    });
  } finally { process.env[WINDOWS_OPT_IN] = '1'; }
});

test('without the opt-in, a new campaign, store or journal is refused before anything is created', async () => {
  await withRoot(async (root) => {
    await asHost('win32', false, () => {
      throws(() => createCampaign(root, genesis), DurabilityUnsupported);
      throws(() => NodeStore.open(join(root + '-store.sqlite'), genesis), DurabilityUnsupported);
      throws(() => NodeJournal.open(join(root + '-journal.sqlite')), DurabilityUnsupported);
    });
    ok(!existsSync(root), 'no campaign directory');
    ok(!existsSync(root + '-store.sqlite'), 'no store');
    ok(!existsSync(root + '-journal.sqlite'), 'no journal');
  });
});

test('without the opt-in, every entry into an existing campaign refuses and leaves its files as they were', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const opened = await openActive(root, genesis);
    try {
      await opened.store.commit({ commit: 1, row: { text: '{"commit":1}' }, entries: [{ seq: 1, text: '{"seq":1}' }], records: [] });
    } finally { opened.close(); }
    const copy = await takeCheckedCopy(root, genesis, 1);
    const before = tree(root);
    await asHost('win32', false, async () => {
      await rejects(openActive(root, genesis), DurabilityUnsupported);
      await rejects(openGeneration(root, genesis, 1), DurabilityUnsupported);
      await rejects(takeCheckedCopy(root, genesis, 1), DurabilityUnsupported);
      await rejects(restoreFromCopy(root, genesis, copy), DurabilityUnsupported);
      await rejects(anchorSession(root, genesis, 1, 1), DurabilityUnsupported);
      throws(() => NodeStore.openExisting(join(root, 'g1', 'store.sqlite'), genesis), DurabilityUnsupported);
      throws(() => NodeJournal.openExisting(join(root, 'journal.sqlite')), DurabilityUnsupported);
    });
    deepStrictEqual(tree(root), before, 'not a byte of the campaign changed');
  });
});

test('under the opt-in, a campaign is created, restored and reopened, and the limitation is said once', async () => {
  await withRoot(async (root) => {
      await asHost('win32', true, async () => {
        createCampaign(root, genesis);
        const first = await openActive(root, genesis);
        try {
          await first.store.commit({ commit: 1, row: { text: '{"commit":1}' }, entries: [{ seq: 1, text: '{"seq":1}' }], records: [] });
        } finally { first.close(); }
        const copy = await takeCheckedCopy(root, genesis, 1);
        await restoreFromCopy(root, genesis, copy);
        const restored = await openActive(root, genesis);
        try {
          strictEqual(restored.generation, 2);
          strictEqual((await restored.store.head()).commit, 2, 'the copied commit and the restore record');
        } finally { restored.close(); }
      });
    });
  await new Promise((resolve) => setImmediate(resolve));
  strictEqual(warnings.length, 1, 'said once per process');
  ok(warnings[0]!.message.includes('may not survive a power loss'));
});
