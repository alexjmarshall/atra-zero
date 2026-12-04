// M1.28o: a play campaign's two secrets (Part 4, sections 7 and 21; Part 6, section 21;
// Part 8, B0). They are made once, at creation, and kept through a refused write and its
// retry, reopening, copying and restoring.
import { deepStrictEqual, match, notStrictEqual, rejects, strictEqual, throws } from 'node:assert';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import canonicalize from 'canonicalize';
import { createCampaign, openActive, restoreFromCopy, takeCheckedCopy } from '../../src/adapters/node/generations.ts';
import { BookDamaged } from '../../src/adapters/node/journal.ts';
import { GenesisRefused, newPlayGenesis } from '../../src/core/genesis.ts';
import { playGenesis, secretsFor } from '../support/play-genesis.ts';

async function withRoot(fn: (root: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'atra-play-genesis-'));
  try {
    await fn(join(dir, 'campaign'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The genesis record the active generation's store holds. */
async function held(root: string, genesis: string): Promise<{ readonly generation: number; readonly record: unknown }> {
  const opened = await openActive(root, genesis);
  try {
    return { generation: opened.generation, record: JSON.parse(await opened.store.genesis()) };
  } finally {
    opened.close();
  }
}

const plan = (n: number) => ({ commit: n, row: { text: `{"commit":${n}}` }, entries: [{ seq: n, text: `{"seq":${n}}` }], records: [] });

test('a new record takes its two secrets from 64 bytes of the source, none used twice', () => {
  const given: number[] = [];
  const source = { bytes: (n: number) => Uint8Array.from({ length: n }, () => { given.push(255 - given.length); return given.at(-1)!; }) };
  const record = JSON.parse(newPlayGenesis(source)) as Record<string, string>;
  deepStrictEqual(Object.keys(record).sort(), ['confessional_key', 'seed']);
  for (const name of ['seed', 'confessional_key']) match(record[name]!, /^[0-9a-f]{64}$/, `${name} is 32 bytes`);
  strictEqual(given.length, 64);
  notStrictEqual(record['seed'], record['confessional_key']);
  const used = Buffer.from(record['seed']! + record['confessional_key']!, 'hex');
  deepStrictEqual([...used].sort((a, b) => b - a), given);
});

test('both secrets are kept through a refused write, its retry, reopening, copying and two restores', async () => {
  await withRoot(async (root) => {
    const genesis = playGenesis('kept');
    const secrets = secretsFor('kept');
    createCampaign(root, genesis);
    deepStrictEqual(await held(root, genesis), { generation: 1, record: secrets });

    const opened = await openActive(root, genesis);
    try {
      await rejects(opened.store.commit(plan(2)), 'a commit out of its place');
      deepStrictEqual(JSON.parse(await opened.store.genesis()), secrets);
      await opened.store.commit(plan(1));
    } finally {
      opened.close();
    }
    deepStrictEqual(await held(root, genesis), { generation: 1, record: secrets });

    const copy = await takeCheckedCopy(root, genesis, 1);
    strictEqual(readFileSync(copy.file, 'utf8').split('\n')[0], canonicalize({ genesis: secrets }));
    for (const generation of [2, 3]) {
      await restoreFromCopy(root, genesis, copy);
      deepStrictEqual(await held(root, genesis), { generation, record: secrets });
    }
  });
});

test('a campaign is never opened, or restored from a copy, with either secret changed or the two exchanged', async () => {
  await withRoot(async (root) => {
    const genesis = playGenesis('one');
    const { seed, confessional_key } = secretsFor('one');
    const other = secretsFor('two');
    createCampaign(root, genesis);
    const copy = await takeCheckedCopy(root, genesis, 0);
    const wrong = [{ seed: other.seed, confessional_key }, { seed, confessional_key: other.confessional_key }, { seed: confessional_key, confessional_key: seed }];
    const damaged = (e: unknown): boolean => e instanceof BookDamaged && e.failed === 'genesis';
    for (const [i, record] of wrong.entries()) {
      const text = JSON.stringify(record);
      await rejects(openActive(root, text), damaged);
      const elsewhere = `${root}-${i}`;
      createCampaign(elsewhere, text);
      await rejects(restoreFromCopy(elsewhere, text, copy), damaged);
      deepStrictEqual(await held(elsewhere, text), { generation: 1, record });
    }
    deepStrictEqual(await held(root, genesis), { generation: 1, record: secretsFor('one') });
  });
});

test('creation refuses a record without both secrets, each 32 bytes in hex, and writes nothing', { todo: 'M1.28 makes creation ask for them' }, async () => {
  await withRoot(async (root) => {
    const secrets = secretsFor('missing');
    const { seed, confessional_key } = secrets;
    const refused = (record: object, what: string): void => {
      throws(() => createCampaign(root, JSON.stringify(record)), GenesisRefused, what);
      strictEqual(existsSync(root), false, what);
    };
    for (const record of [{}, { seed }, { confessional_key }, { campaign: 'p05' }]) refused(record, `only ${Object.keys(record).join()}`);
    for (const name of ['seed', 'confessional_key'] as const) {
      const good = secrets[name];
      const malformed = { 'one byte': '00', 'a byte short': good.slice(2), 'a byte over': `${good}00`, 'not hex': `${good.slice(1)}g`, empty: '', 'a number': 7, null: null };
      for (const [what, value] of Object.entries(malformed)) refused({ ...secrets, [name]: value }, `${name}: ${what}`);
    }
  });
});
