import { deepStrictEqual, notStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BookDamaged } from '../../src/adapters/node/journal.ts';
import { anchorSession, campaignGenesis, createCampaign, createPlayCampaign, openActive, openGeneration, restoreFromCopy, takeCheckedCopy } from '../../src/adapters/node/generations.ts';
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
    const campaign = join(root, 'campaign');
    const genesis = createPlayCampaign(campaign);
    throws(() => createPlayCampaign(campaign), (e) => e instanceof BookDamaged && e.failed === 'genesis');
    strictEqual(await campaignGenesis(campaign), genesis, 'a caller that lost the record reads it back');
    const opened = await openActive(campaign, genesis);
    try {
      strictEqual(await opened.store.genesis(), genesis);
    } finally {
      opened.close();
    }
    notStrictEqual(createPlayCampaign(join(root, 'another')), genesis);
    deepStrictEqual(readdirSync(root).sort(), ['another', 'campaign'], 'nothing is left beside them');
  });
});

test('a creation killed before its witness leaves no campaign, and creating it again makes a new one', async () => {
  await withRoot(async (root) => {
    const campaign = join(root, 'campaign');
    const url = (path: string): string => JSON.stringify(new URL(`../../src/adapters/node/${path}`, import.meta.url).href);
    const script = `const { NodeJournal } = await import(${url('journal.ts')});
      const { createPlayCampaign } = await import(${url('generations.ts')});
      NodeJournal.prototype.witnessInitial = () => process.exit(77);
      createPlayCampaign(${JSON.stringify(campaign)});`;
    const killed = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
    strictEqual(killed.status, 77, killed.stderr);
    strictEqual(existsSync(campaign), false);
    strictEqual(readdirSync(root).length, 1, 'only what it had staged');
    const [left] = readdirSync(root);
    // Other campaigns, one of them named as a staged creation of this one would be.
    const neighbours = ['.atra-new-campaign-ABC123', 'campaign-second'].map((name) => ({ name, genesis: createPlayCampaign(join(root, name)) }));
    const genesis = createPlayCampaign(campaign);
    (await openActive(campaign, genesis)).close();
    deepStrictEqual(readdirSync(root).sort(), [...neighbours.map((n) => n.name), left, 'campaign'].sort(), 'nothing beside it is deleted');
    for (const { name, genesis: own } of neighbours) strictEqual(await campaignGenesis(join(root, name)), own);
  });
});

test('a campaign\'s record is never read from a generation its journal has not accepted', async () => {
  await withRoot(async (root) => {
    const [one, two] = [join(root, 'one'), join(root, 'two')];
    const [first, second] = [createPlayCampaign(one), createPlayCampaign(two)];
    const foreign = await takeCheckedCopy(two, second, 0);
    const damaged = (e: unknown): boolean => e instanceof BookDamaged && e.failed === 'generation';
    const plant = (generation: number): void => {
      mkdirSync(join(one, `g${generation}`));
      copyFileSync(join(two, 'g1', 'store.sqlite'), join(one, `g${generation}`, 'store.sqlite'));
    };

    plant(2); // neither an intent nor a witness
    await rejects(campaignGenesis(one), damaged);
    await rejects(restoreFromCopy(one, second, foreign), damaged);
    deepStrictEqual(readdirSync(join(one, 'g2')), ['store.sqlite'], 'the foreign store is not opened');
    rmSync(join(one, 'g2'), { recursive: true });
    strictEqual(await campaignGenesis(one), first);

    // An intent reserved generation 2, but what stands there isn't its installation.
    const own = await takeCheckedCopy(one, first, 0);
    await rejects(restoreFromCopy(one, first, own, (step) => { if (step === 'after-intent') throw new Error('stopped'); }), /stopped/);
    plant(2);
    await rejects(campaignGenesis(one), damaged);
    await rejects(restoreFromCopy(one, second, foreign), damaged);
    rmSync(join(one, 'g2'), { recursive: true });
    strictEqual(await campaignGenesis(one), first);

    // Once restored, its record is read from the generation the journal witnessed.
    await restoreFromCopy(one, first, own);
    strictEqual(await campaignGenesis(one), first);
  });
});

test("a restore is refused where the record and the copy agree but are another campaign's", async () => {
  await withRoot(async (root) => {
    const [one, two] = [join(root, 'one'), join(root, 'two')];
    const [first, second] = [createPlayCampaign(one), createPlayCampaign(two)];
    const foreign = await takeCheckedCopy(two, second, 0);
    const damaged = (e: unknown): boolean => e instanceof BookDamaged && e.failed === 'genesis';
    await rejects(restoreFromCopy(one, second, foreign), damaged);
    const opened = await openActive(one, first);
    strictEqual(opened.generation, 1);
    strictEqual(opened.journalState.latestIntent, null, 'nothing was reserved');
    opened.close();

    // With its store unreadable, a campaign still takes back its own copy, and no other's.
    const own = await takeCheckedCopy(one, first, 0);
    const store = join(one, 'g1', 'store.sqlite');
    for (const suffix of ['-wal', '-shm']) rmSync(store + suffix, { force: true });
    writeFileSync(store, Buffer.alloc(8192, 'not a database '));
    await rejects(restoreFromCopy(one, second, foreign), BookDamaged);
    await restoreFromCopy(one, first, own);
    (await openActive(one, first)).close();
  });
});

test('no source but the conformance build creates a campaign from a record it is given', () => {
  const src = fileURLToPath(new URL('../../src/', import.meta.url));
  for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.ts') || file.startsWith('conformance')) continue;
    // Its definition, and its name quoted in a comment, are all that may appear.
    const uses = readFileSync(join(src, file), 'utf8').match(/(?<!`|export function )\bcreateCampaign\b/g);
    strictEqual(uses, null, `${file} creates a campaign from a record`);
    strictEqual(/\bbuildCampaign\b/.test(readFileSync(join(src, file), 'utf8')), file.endsWith('generations.ts'), file);
  }
  const adapter = readFileSync(join(src, 'adapters', 'node', 'generations.ts'), 'utf8');
  strictEqual(adapter.match(/\bbuildCampaign\(/g)?.length, 3, 'its definition, and the two creations');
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
