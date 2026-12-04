import { deepStrictEqual, notStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BookDamaged } from '../../src/adapters/node/journal.ts';
import { anchorSession, createCampaign, createPlayCampaign, openActive, openGeneration, restoreFromCopy, takeCheckedCopy } from '../../src/adapters/node/generations.ts';
import { ConformanceGenesis } from '../../src/conformance/genesis.ts';
import { admitGenesis, GenesisRefused, newPlayGenesis, playSecrets } from '../../src/core/genesis.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { SeededRandomness } from '../../src/core/testing/fake-randomness.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);

// Written out from Part 7, section 5.
const SEED = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';
const KEY = '202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f';
const published = { conformance: true, seed: SEED, confessional_key: KEY };
const a = 'ab'.repeat(32);
const b = 'cd'.repeat(32);
const play = JSON.stringify({ seed: a, confessional_key: b });

/** Each is a play record with one fault, or a conformance record. */
const refused: Readonly<Record<string, unknown>> = {
  'a conformance record': published,
  'the mark alone': { seed: a, confessional_key: b, conformance: true },
  'a malformed mark': { seed: a, confessional_key: b, conformance: 'yes' },
  'a false mark': { seed: a, confessional_key: b, conformance: false },
  'a null mark': { seed: a, confessional_key: b, conformance: null },
  'a forcing table alone': { seed: a, confessional_key: b, forcing: { draws: [] } },
  'an empty forcing table': { seed: a, confessional_key: b, forcing: {} },
  'a forcing table inside another field': { seed: a, confessional_key: b, more: [{ forcing: {} }] },
  'the published seed': { seed: SEED, confessional_key: b },
  'the published confessional key': { seed: a, confessional_key: KEY },
  'the published secrets exchanged': { seed: KEY, confessional_key: SEED },
  'the published seed in capitals': { seed: SEED.toUpperCase(), confessional_key: b },
};

async function withRoot(fn: (root: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'atra-genesis-'));
  try {
    await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('a new play record holds two fresh secrets, and reads back to them', () => {
  const random = new SeededRandomness(7n);
  const first = newPlayGenesis(random);
  const second = newPlayGenesis(random);
  notStrictEqual(first, second);
  strictEqual(admitGenesis(first), first, 'already in RFC 8785 form');
  const again = new SeededRandomness(7n);
  deepStrictEqual(playSecrets(first), { seed: again.bytes(32), confessionalKey: again.bytes(32) });
});

test('a source that yields the published secrets, or too few bytes, makes no record', () => {
  let next = 0;
  throws(() => newPlayGenesis({ bytes: (n) => Uint8Array.from({ length: n }, () => next++) }), GenesisRefused);
  throws(() => newPlayGenesis({ bytes: () => new Uint8Array(16).fill(9) }), GenesisRefused);
});

test('the whole check refuses a missing, misspelt or extra field, and never quotes a secret', () => {
  const faults: unknown[] = [[], null, 'x', {}, { seed: a }, { seed: a, confessional_key: b, note: 1 }, { seed: a, confessional_key: b.toUpperCase() }, { seed: a, confessional_key: 5 }];
  for (const fault of [...faults, ...Object.values(refused)]) {
    throws(
      () => playSecrets(JSON.stringify(fault)),
      (error) => error instanceof GenesisRefused && ![a, b, SEED, KEY].some((s) => error.message.toLowerCase().includes(s)),
      JSON.stringify(fault),
    );
  }
});

test('P7-I13: every campaign entry point refuses each record, and writes nothing', async () => {
  await withRoot(async (root) => {
    createCampaign(join(root, 'play'), play);
    const copy = await takeCheckedCopy(join(root, 'play'), play, 0);
    const before = readdirSync(join(root, 'play'), { recursive: true }).sort();
    const incomplete = { 'no secrets': {}, 'no confessional key': { seed: a }, 'no seed': { confessional_key: b } };
    for (const [name, record] of Object.entries({ ...refused, ...incomplete })) {
      const text = JSON.stringify(record);
      throws(() => createCampaign(join(root, 'new'), text), GenesisRefused, name);
      strictEqual(existsSync(join(root, 'new')), false, name);
      await rejects(openActive(join(root, 'play'), text), GenesisRefused, name);
      await rejects(openGeneration(join(root, 'play'), text, 1), GenesisRefused, name);
      await rejects(takeCheckedCopy(join(root, 'play'), text, 0), GenesisRefused, name);
      await rejects(restoreFromCopy(join(root, 'play'), text, copy), GenesisRefused, name);
      await rejects(anchorSession(join(root, 'play'), text, 1, 1), GenesisRefused, name);
    }
    deepStrictEqual(readdirSync(join(root, 'play'), { recursive: true }).sort(), before);
  });
});

test('creating a campaign makes its secrets once: creating it again is refused, and keeps them', async () => {
  await withRoot(async (root) => {
    const random = new SeededRandomness(11n);
    const campaign = join(root, 'campaign');
    const genesis = createPlayCampaign(campaign, random);
    throws(() => createPlayCampaign(campaign, random), (e) => e instanceof BookDamaged && e.failed === 'genesis');
    const opened = await openActive(campaign, genesis);
    try {
      strictEqual(await opened.store.genesis(), genesis);
    } finally {
      opened.close();
    }
    notStrictEqual(createPlayCampaign(join(root, 'another'), random), genesis);
  });
});

test("a conformance campaign runs on play's code, and play can't open it or restore its copy", async () => {
  await withRoot(async (root) => {
    const conformance = new ConformanceGenesis(JSON.stringify(published), schemas);
    const test = join(root, 'test');
    createCampaign(test, conformance);
    (await openActive(test, conformance)).close();
    const copy = await takeCheckedCopy(test, conformance, 0);
    await rejects(openActive(test, JSON.stringify(published)), GenesisRefused);
    await rejects(openActive(test, play), (e) => e instanceof BookDamaged && e.failed === 'genesis');
    createCampaign(join(root, 'play'), play);
    await rejects(restoreFromCopy(join(root, 'play'), play, copy), (e) => e instanceof BookDamaged && e.failed === 'genesis');
  });
});

test('a conformance record: its schema, and nothing forced twice', () => {
  const make = (forcing?: unknown) => new ConformanceGenesis(JSON.stringify(forcing === undefined ? published : { ...published, forcing }), schemas);
  deepStrictEqual(make().draws, []);
  strictEqual(make().secrets.seed[31], 31);
  strictEqual(make().secrets.confessionalKey[0], 32);
  throws(() => new ConformanceGenesis(play, schemas), GenesisRefused);

  const draw = { key: ['z1', 'account'], number: 0 };
  strictEqual(make({ draws: [draw, { key: ['z1', 'due', 2060], option: 'wait' }] }).draws.length, 2);
  throws(() => make({ draws: [draw, { ...draw, number: 1 }] }), /forced twice/);

  const lost = { person: 'lienhart', state: 'grace', at: 'lost' };
  const old = { ...lost, account: 'the old Church' };
  const reformed = { ...lost, at: 'kept', account: 'the reformers' };
  strictEqual(make({ states: [old, reformed, { person: 'lienhart', state: 'burden', at: 'great' }] }).states.length, 3);
  throws(() => make({ states: [old, { ...old, at: 'kept' }] }), /forced twice/);
  throws(() => make({ states: [lost, reformed] }), /forced twice/);
});

test('no source outside src/conformance includes it, or admits a record by its own check', () => {
  const src = fileURLToPath(new URL('../../src/', import.meta.url));
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.startsWith('conformance'));
  ok(files.length > 10);
  for (const file of files) {
    const text = readFileSync(join(src, file), 'utf8');
    strictEqual(/['"][^'"\n]*conformance\/[^'"\n]*['"]/.test(text), false, `${file} includes the conformance build`);
    strictEqual(/extends\s+AdmittedGenesis/.test(text), false, `${file} extends AdmittedGenesis`);
  }
});
