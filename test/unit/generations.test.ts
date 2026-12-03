import { deepStrictEqual, notStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { canonicalJson } from '../../src/core/canonical.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { StoreDamaged } from '../../src/adapters/node/store.ts';
import { BookDamaged, NodeJournal } from '../../src/adapters/node/journal.ts';
import {
  anchorDigest,
  anchorSession,
  copyIdentity,
  createCampaign,
  exportStorePrefix,
  openActive,
  openGeneration,
  restoreFromCopy,
  takeCheckedCopy,
} from '../../src/adapters/node/generations.ts';

const genesis = '{"campaign":"gen-unit"}';
const bundle = JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle;
const spec = new SchemaSet(bundle);

async function withRoot(fn: (root: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'atra-gen-unit-'));
  try {
    await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function sessionAdmission(commit: number, generation: number, token: string): string {
  return canonicalJson({
    position: { commit, at: commit, n: 0 },
    kind: 'admission',
    token,
    sender: { party: 'steward', campaign: 'gen-unit' },
    generation,
    operation: 'session',
    digest: 'a'.repeat(64),
    request: { open: true },
  });
}

function sessionReceipt(commit: number, generation: number, token: string): string {
  return canonicalJson({
    position: { commit, at: commit, n: 1 },
    kind: 'receipt',
    token,
    generation,
    as_of: commit,
    answer: 'wrote',
    batches: [commit],
  });
}

test('NodeJournal refuses a foreign database without altering its bytes', async () => {
  await withRoot(async (root) => {
    const file = join(root, 'foreign.sqlite');
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = DELETE; CREATE TABLE other (id INTEGER PRIMARY KEY); INSERT INTO other VALUES (1);');
    db.close();
    const before = readFileSync(file);
    throws(() => NodeJournal.open(file), StoreDamaged);
    deepStrictEqual(readFileSync(file), before);
  });
});

test('G4 prefix, copy identity, anchor digest and generation record match the specification', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const first = await openActive(root, genesis);
    try {
      await first.store.commit({
        commit: 1,
        row: { text: '{"commit":1}' },
        entries: [{ seq: 1, text: '{"seq":1}' }],
        records: [{ text: sessionAdmission(1, 1, 'tok_session_000001') }, { text: sessionReceipt(1, 1, 'tok_session_000001') }],
      });
      const prefix = await exportStorePrefix(first.store, 1);
      const text = Buffer.from(prefix).toString('utf8');
      strictEqual(text.endsWith('\n'), true);
      const lines = text.slice(0, -1).split('\n');
      strictEqual(lines.length, 2);
      strictEqual(lines[0], '{"genesis":{"campaign":"gen-unit"}}');
      notStrictEqual(copyIdentity(1, 1, prefix), anchorDigest(1, 1, prefix));
    } finally {
      first.store.close();
      first.journal.close();
    }

    const copy = await takeCheckedCopy(root, genesis, 1);
    await restoreFromCopy(root, genesis, copy);
    const restored = await openActive(root, genesis);
    try {
      strictEqual(restored.generation, 2);
      const genCommit = (await restored.store.commits(2, 2))[0]!;
      const genRecord = JSON.parse(genCommit.records[0]!.text) as unknown;
      const verdict = spec.validate('urn:atra:zero:crash:record:store', genRecord);
      strictEqual(verdict.valid, true, JSON.stringify(verdict));
    } finally {
      restored.store.close();
      restored.journal.close();
    }
  });
});

test('A73: prior-generation rollback, stale intent and mismatched generation record are refused', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    {
      const o = await openActive(root, genesis);
      try {
        await o.store.commit({
          commit: 1,
          row: { text: '{"commit":1}' },
          entries: [{ seq: 1, text: '{"seq":1}' }],
          records: [{ text: '{"n":1}' }],
        });
      } finally {
        o.store.close();
        o.journal.close();
      }
    }
    const copy = await takeCheckedCopy(root, genesis, 1);
    await restoreFromCopy(root, genesis, copy);

    // Prior generation 1 cannot open once generation 2 is witnessed.
    await rejects(
      () => openGeneration(root, genesis, 1),
      (err: unknown) => err instanceof BookDamaged && err.failed === 'generation',
    );

    // Replacing g2's store with g1's store fails closed as generation damage.
    const g2Store = join(root, 'g2', 'store.sqlite');
    const savedG2 = readFileSync(g2Store);
    copyFileSync(join(root, 'g1', 'store.sqlite'), g2Store);
    await rejects(
      () => openActive(root, genesis),
      (err: unknown) => err instanceof BookDamaged && err.failed === 'generation',
    );
    writeFileSync(g2Store, savedG2);

    // A stale unwitnessed intent (g3 installed without witness, then g4 reserved) cannot be witnessed.
    await restoreFromCopy(root, genesis, copy, (step) => {
      if (step === 'after-rename') throw new Error('stop-before-witness');
    }).catch(() => undefined);
    const j = NodeJournal.open(join(root, 'journal.sqlite'));
    try {
      j.reserveIntent(copy.identity, 1);
    } finally {
      j.close();
    }
    await rejects(
      () => openGeneration(root, genesis, 3),
      (err: unknown) => err instanceof BookDamaged && err.failed === 'generation',
    );
    // Active witness (2) still opens cleanly.
    const active = await openActive(root, genesis);
    try {
      strictEqual(active.generation, 2);
    } finally {
      active.store.close();
      active.journal.close();
    }
  });
});

test('A73: session anchors detect rollback and digest mismatches, owe missed anchors, and ignore inherited receipts', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    {
      const o = await openActive(root, genesis);
      try {
        await o.store.commit({
          commit: 1,
          row: { text: '{"commit":1}' },
          entries: [{ seq: 1, text: '{"seq":1}' }],
          records: [{ text: sessionAdmission(1, 1, 'tok_session_000001') }, { text: sessionReceipt(1, 1, 'tok_session_000001') }],
        });
        await o.store.commit({
          commit: 2,
          row: { text: '{"commit":2}' },
          entries: [],
          records: [{ text: '{"kind":"note","text":"records-only"}' }],
        });
      } finally {
        o.store.close();
        o.journal.close();
      }
    }

    // Opening writes the owed session anchor for commit 1 automatically.
    {
      const o = await openActive(root, genesis);
      try {
        strictEqual(o.anchor?.commit, 1);
      } finally {
        o.store.close();
        o.journal.close();
      }
    }

    // Explicit anchor at commit 2.
    const a2 = await anchorSession(root, genesis, 1, 2);
    strictEqual(a2.commit, 2);

    // An intra-session commit (3) after anchor 2 is undetected if rolled back to 2 (by design).
    const g1Store = join(root, 'g1', 'store.sqlite');
    const snapshotAt2 = readFileSync(g1Store);
    {
      const o = await openActive(root, genesis);
      try {
        await o.store.commit({
          commit: 3,
          row: { text: '{"commit":3}' },
          entries: [{ seq: 2, text: '{"seq":2}' }],
          records: [{ text: '{"n":3}' }],
        });
      } finally {
        o.store.close();
        o.journal.close();
      }
    }
    writeFileSync(g1Store, snapshotAt2);
    {
      const o = await openActive(root, genesis);
      try {
        strictEqual(o.head.commit, 2);
      } finally {
        o.store.close();
        o.journal.close();
      }
    }

    // Same-height records-only mismatch at commit 2 is caught against anchor 2.
    const db = new DatabaseSync(g1Store);
    db.exec('PRAGMA journal_mode = WAL');
    db.prepare('UPDATE records SET text = ? WHERE commit_n = 2 AND i = 0').run('{"kind":"note","text":"tampered"}');
    db.close();
    await rejects(
      () => openActive(root, genesis),
      (err: unknown) => err instanceof BookDamaged && err.failed === 'anchor',
    );

    // Restore snapshot, then copy commit 1 and restore to gen 2: inherited receipt at commit 1 is NOT anchored in gen 2.
    writeFileSync(g1Store, snapshotAt2);
    const copy = await takeCheckedCopy(root, genesis, 1);
    await restoreFromCopy(root, genesis, copy);
    const g2 = await openActive(root, genesis);
    try {
      strictEqual(g2.generation, 2);
      strictEqual(g2.anchor, null);
      ok(g2.journal.latestAnchor(1)?.commit === 2);
    } finally {
      g2.store.close();
      g2.journal.close();
    }
  });
});

test('A73: witnessed generation reads sourceGeneration from its journal intent without guessing', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    {
      const g1 = await openActive(root, genesis);
      try {
        for (let n = 1; n <= 3; n++) {
          await g1.store.commit({
            commit: n,
            row: { text: `{"commit":${n}}` },
            entries: [{ seq: n, text: `{"seq":${n}}` }],
            records: [{ text: `{"n":${n}}` }],
          });
        }
      } finally {
        g1.store.close();
        g1.journal.close();
      }
    }

    const copy1 = await takeCheckedCopy(root, genesis, 3);
    await restoreFromCopy(root, genesis, copy1);

    // Export generation 2 at commit 2 (before its generation record at commit 4), uncatalogued, with explicit sourceGeneration.
    let prefixBytes: Uint8Array;
    {
      const g2 = await openActive(root, genesis);
      try {
        strictEqual(g2.generation, 2);
        prefixBytes = await exportStorePrefix(g2.store, 2);
      } finally {
        g2.store.close();
        g2.journal.close();
      }
    }
    const uncataloguedFile = join(root, 'uncatalogued-g2-at2.jsonl');
    writeFileSync(uncataloguedFile, prefixBytes);
    const id = copyIdentity(2, 2, prefixBytes);
    await restoreFromCopy(root, genesis, { identity: id, file: uncataloguedFile, at: 2, sourceGeneration: 2 });

    // Reopening a witnessed generation must succeed without guessing from copied lines or the copy catalogue.
    for (let attempt = 0; attempt < 2; attempt++) {
      const g3 = await openActive(root, genesis);
      try {
        strictEqual(g3.generation, 3);
        strictEqual(g3.head.commit, 3);
        strictEqual(g3.journal.intentFor(3)?.sourceGeneration, 2);
      } finally {
        g3.store.close();
        g3.journal.close();
      }
    }

    // Missing intent row for a witnessed generation refuses as generation damage.
    const jdb = new DatabaseSync(join(root, 'journal.sqlite'));
    jdb.exec('PRAGMA journal_mode = WAL');
    jdb.prepare('DELETE FROM intents WHERE generation = 3').run();
    jdb.close();
    await rejects(
      () => openActive(root, genesis),
      (err: unknown) => err instanceof BookDamaged && err.failed === 'generation',
    );
  });
});
