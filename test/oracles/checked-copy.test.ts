// M0.11o: a checked copy (Part 11, section 6 S6, section 8 pin 6 local part,
// section 12 G4): byte-for-byte round trips across export, scratch rebuild and
// restore; copy identity stability across later commits and generations; and refusal
// of every damaged copy or store without touching the active generation.
import { deepStrictEqual, notStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import canonicalize from 'canonicalize';
import {
  anchorDigest,
  copyIdentity,
  FormatRefused,
  readPrefix,
  writePrefix,
} from '../../src/core/format.ts';
import {
  createCampaign,
  exportStorePrefix,
  openActive,
  restoreFromCopy,
  takeCheckedCopy,
} from '../../src/adapters/node/generations.ts';
import { BookDamaged } from '../../src/adapters/node/journal.ts';
import { secretsFor } from '../support/play-genesis.ts';

// Spaced and ordered as RFC 8785 is not, so that the copy must canonicalise it.
const secrets = secretsFor('checked-copy-oracle');
const genesis = `{ "seed": "${secrets.seed}", "confessional_key": "${secrets.confessional_key}" }`;

async function withRoot(fn: (root: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'atra-copy-oracle-'));
  try {
    await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Independent G4 encoder built directly from `canonicalize` rather than `src/core/format.ts`. */
function referenceG4(genesisJson: string, commits: ReadonlyArray<{ commit: number; entries: unknown[]; records: unknown[] }>): Buffer {
  const lines = [canonicalize({ genesis: JSON.parse(genesisJson) })!];
  for (const c of commits) {
    lines.push(canonicalize({ commit: c.commit, entries: c.entries, records: c.records })!);
  }
  return Buffer.from(lines.join('\n') + '\n', 'utf8');
}

/** Independent SHA-256 framed digest using `node:crypto` and `canonicalize`. */
function referenceFramedDigest(tag: 'atra-zero:copy' | 'atra-zero:prefix', generation: number, n: number, prefix: Uint8Array): string {
  const header = Buffer.from(canonicalize([tag, generation, n])! + '\n', 'utf8');
  return createHash('sha256').update(Buffer.concat([header, Buffer.from(prefix)])).digest('hex');
}

const seedCommits = [
  {
    commit: 1,
    entries: [
      { z: 1, a: 'first', seq: 1 },
      { seq: 2, text: 'line\u2028sep', n: -0 },
    ],
    records: [{ position: { commit: 1, at: 2, n: 0 }, kind: 'run' }],
  },
  {
    commit: 2,
    entries: [],
    records: [{ kind: 'notice', position: { n: 0, at: 2, commit: 2 } }],
  },
  {
    commit: 3,
    entries: [{ seq: 3, kind: 'shown', payload: { text: 'Brot' } }],
    records: [],
  },
];

async function seedCampaign(root: string): Promise<void> {
  createCampaign(root, genesis);
  const opened = await openActive(root, genesis);
  try {
    for (const c of seedCommits) {
      await opened.store.commit({
        commit: c.commit,
        row: { text: `{"commit":${c.commit}}` },
        // Deliberately non-canonical key order in the store to verify export canonicalises to G4.
        entries: c.entries.map((e) => ({ seq: (e as { seq: number }).seq, text: JSON.stringify(e) })),
        records: c.records.map((r) => ({ text: JSON.stringify(r) })),
      });
    }
  } finally {
    opened.store.close();
    opened.journal.close();
  }
}

test('pin 6 (local): checked copy matches G4 independently and round-trips byte for byte across restore', async () => {
  await withRoot(async (root) => {
    await seedCampaign(root);

    // Prefix through commit 0 (line 0 only) round-trips byte for byte and matches reference identity.
    const expected0 = referenceG4(genesis, []);
    const copy0 = await takeCheckedCopy(root, genesis, 0);
    const bytes0 = readFileSync(copy0.file);
    deepStrictEqual(bytes0, expected0, 'commit 0 copy matches independent G4 bytes');
    strictEqual(copy0.identity, referenceFramedDigest('atra-zero:copy', 1, 0, expected0));
    strictEqual(anchorDigest(1, 0, bytes0), referenceFramedDigest('atra-zero:prefix', 1, 0, expected0));

    // Prefix through commit 2 round-trips through readPrefix/writePrefix, takeCheckedCopy, and restoreFromCopy.
    const expected2 = referenceG4(genesis, seedCommits.slice(0, 2));
    const copy2 = await takeCheckedCopy(root, genesis, 2);
    const bytes2 = readFileSync(copy2.file);
    deepStrictEqual(bytes2, expected2, 'commit 2 copy matches independent G4 bytes');
    strictEqual(copy2.identity, referenceFramedDigest('atra-zero:copy', 1, 2, expected2));
    strictEqual(copy2.sourceGeneration, 1);

    const parsed = readPrefix(bytes2);
    deepStrictEqual(Buffer.from(writePrefix(parsed.genesis, parsed.commits)), bytes2, 'core read/write round-trip is byte-identical');

    // Restore into generation 2 (without passing sourceGeneration so the journal catalogue is used).
    await restoreFromCopy(root, genesis, { identity: copy2.identity, file: copy2.file, at: copy2.at });
    const g2 = await openActive(root, genesis);
    try {
      strictEqual(g2.generation, 2);
      strictEqual(g2.head.commit, 3, 'commits 1..2 plus commit 3 generation record');
      const reExported = Buffer.from(await exportStorePrefix(g2.store, 2));
      deepStrictEqual(reExported, bytes2, 'restored generation re-exports byte-identical G4 prefix');
      strictEqual(copyIdentity(1, 2, reExported), copy2.identity, 'copy identity with sourceGeneration=1 is preserved');
      notStrictEqual(copyIdentity(2, 2, reExported), copy2.identity, 'changing sourceGeneration changes the copy identity');
    } finally {
      g2.store.close();
      g2.journal.close();
    }

    // Restoring commit 0 copy into generation 3 also round-trips byte for byte.
    await restoreFromCopy(root, genesis, { identity: copy0.identity, file: copy0.file, at: 0 });
    const g3 = await openActive(root, genesis);
    try {
      strictEqual(g3.generation, 3);
      strictEqual(g3.head.commit, 1, 'commit 1 is the generation record');
      deepStrictEqual(Buffer.from(await exportStorePrefix(g3.store, 0)), bytes0);
    } finally {
      g3.store.close();
      g3.journal.close();
    }
  });
});

test('pin 6 (local): a copy identity stays stable while play appends new commits to the source generation', async () => {
  await withRoot(async (root) => {
    await seedCampaign(root);
    const first = await takeCheckedCopy(root, genesis, 2);
    const firstBytes = readFileSync(first.file);

    // Append more commits to generation 1; the copied prefix 0..2 is append-only and unchanged.
    const g1 = await openActive(root, genesis);
    try {
      await g1.store.commit({
        commit: 4,
        row: { text: '{"commit":4}' },
        entries: [{ seq: 4, text: '{"seq":4}' }],
        records: [{ text: '{"kind":"note","text":"later"}' }],
      });
    } finally {
      g1.store.close();
      g1.journal.close();
    }

    const second = await takeCheckedCopy(root, genesis, 2);
    const secondBytes = readFileSync(second.file);
    deepStrictEqual(secondBytes, firstBytes);
    strictEqual(second.identity, first.identity);
    strictEqual(second.sourceGeneration, first.sourceGeneration);
  });
});

test('pin 6 (local): every damaged copy is refused without changing the active generation or decreasing the counter', async () => {
  await withRoot(async (root) => {
    await seedCampaign(root);
    const copy = await takeCheckedCopy(root, genesis, 3);
    const cleanBytes = readFileSync(copy.file);
    const cleanText = cleanBytes.toString('utf8');

    const snapshotJournal = async () => {
      const o = await openActive(root, genesis);
      try {
        return { generation: o.generation, counter: o.journalState.counter, witness: o.journalState.latestWitness?.generation };
      } finally {
        o.store.close();
        o.journal.close();
      }
    };
    const before = await snapshotJournal();
    let minCounter = before.counter;
    const assertActiveUnchanged = async (label: string) => {
      const after = await snapshotJournal();
      deepStrictEqual(
        { generation: after.generation, witness: after.witness },
        { generation: before.generation, witness: before.witness },
        `${label}: active generation and witness unchanged`,
      );
      ok(after.counter >= minCounter, `${label}: restore counter never decreases`);
      minCounter = after.counter;
    };

    // Cases that violate G4 framing or strict JSON and must be refused by both readPrefix and restoreFromCopy.
    const malformedCases: Array<[string, Uint8Array]> = [
      ['UTF-8 BOM', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), cleanBytes])],
      ['invalid UTF-8', Buffer.concat([Buffer.from('{"genesis":"'), Buffer.from([0xc3, 0x28]), Buffer.from('"}\n')])],
      ['missing final LF', cleanBytes.subarray(0, cleanBytes.length - 1)],
      ['CRLF line ending', Buffer.from(cleanText.replace('\n', '\r\n'), 'utf8')],
      ['trailing blank line', Buffer.from(cleanText + '\n', 'utf8')],
      ['non-canonical whitespace in line 0', Buffer.from(cleanText.replace('{"genesis":', '{"genesis": '), 'utf8')],
      ['non-canonical float form', Buffer.from(cleanText.replace('"z":1', '"z":1.0'), 'utf8')],
      ['out-of-order commit keys', Buffer.from(cleanText.replace('{"commit":2,"entries":[],', '{"entries":[],"commit":2,'), 'utf8')],
      ['commit line with extra key', Buffer.from(cleanText.replace('{"commit":2,', '{"commit":2,"row":1,'), 'utf8')],
      ['commit numbered out of order', Buffer.from(cleanText.replace('{"commit":2,', '{"commit":4,'), 'utf8')],
      ['entry missing seq', Buffer.from(cleanText.replace(',"seq":1', ''), 'utf8')],
      ['gap in entry seq', Buffer.from(cleanText.replace('"seq":3', '"seq":4'), 'utf8')],
      ['duplicate key', Buffer.from(cleanText.replace('"z":1', '"z":1,"z":2'), 'utf8')],
      ['unsafe integer 2^53', Buffer.from(cleanText.replace('"z":1', '"z":9007199254740992'), 'utf8')],
      ['escaped lone surrogate', Buffer.from(cleanText.replace('"Brot"', '"\\uD800"'), 'utf8')],
    ];

    const damagedPath = join(root, 'copies', 'damaged.jsonl');
    for (const [label, payload] of malformedCases) {
      throws(() => readPrefix(payload), (err: unknown) => err instanceof FormatRefused, `readPrefix refuses ${label}`);
      writeFileSync(damagedPath, payload);
      await rejects(
        () => restoreFromCopy(root, genesis, { identity: copy.identity, file: damagedPath, at: copy.at, sourceGeneration: 1 }),
        (err: unknown) => err instanceof BookDamaged,
        `restoreFromCopy refuses ${label}`,
      );
      await assertActiveUnchanged(label);
    }

    // Valid G4 bytes whose byte flip or metadata disagrees with genesis or copy identity/at/sourceGeneration.
    const flippedGenesis = Buffer.from(cleanBytes);
    flippedGenesis[flippedGenesis.indexOf(secrets.seed)] ^= 1;
    writeFileSync(damagedPath, flippedGenesis);
    await rejects(
      () => restoreFromCopy(root, genesis, { identity: copy.identity, file: damagedPath, at: copy.at, sourceGeneration: 1 }),
      (err: unknown) => err instanceof BookDamaged && err.failed === 'genesis',
      'byte flip in genesis refuses genesis mismatch',
    );
    const flippedEntry = Buffer.from(cleanBytes);
    flippedEntry[flippedEntry.indexOf('Brot')] ^= 1;
    ok(!flippedEntry.equals(cleanBytes));
    writeFileSync(damagedPath, flippedEntry);
    await rejects(
      () => restoreFromCopy(root, genesis, { identity: copy.identity, file: damagedPath, at: copy.at, sourceGeneration: 1 }),
      (err: unknown) => err instanceof BookDamaged && err.failed === 'generation',
      'valid-JSON byte flip in entry disagrees with copy identity',
    );
    await rejects(
      () => restoreFromCopy(root, genesis, { identity: copy.identity, file: copy.file, at: 2, sourceGeneration: 1 }),
      (err: unknown) => err instanceof BookDamaged,
      'wrong commit count at is refused',
    );
    await rejects(
      () => restoreFromCopy(root, genesis, { identity: copy.identity, file: copy.file, at: copy.at, sourceGeneration: 2 }),
      (err: unknown) => err instanceof BookDamaged && err.failed === 'generation',
      'wrong sourceGeneration disagrees with copy identity',
    );
    await assertActiveUnchanged('metadata mismatches');
  });
});

test('S6 (local): a store holding corrupt JSON fails takeCheckedCopy without cataloguing a copy', async () => {
  await withRoot(async (root) => {
    await seedCampaign(root);
    const db = new DatabaseSync(join(root, 'g1', 'store.sqlite'));
    db.exec('PRAGMA journal_mode = WAL');
    db.prepare('UPDATE entries SET text = ? WHERE seq = 1').run('{"seq":1,"dup":1,"dup":2}');
    db.close();

    await rejects(() => takeCheckedCopy(root, genesis, 3));
    const opened = await openActive(root, genesis);
    try {
      const id = copyIdentity(1, 3, referenceG4(genesis, seedCommits));
      strictEqual(opened.journal.lookupCopy(id), null, 'failed copy is not catalogued');
    } finally {
      opened.store.close();
      opened.journal.close();
    }
  });
});
