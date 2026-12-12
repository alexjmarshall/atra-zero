import { deepStrictEqual, notStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { canonicalJson } from '../../src/core/canonical.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { openNodeStore, StoreDamaged } from '../../src/adapters/node/store.ts';
import { GenerationLocked, lockGeneration, readWal } from '../../src/adapters/node/log-inspector.ts';
import { BookDamaged, JournalLocked, NodeJournal } from '../../src/adapters/node/journal.ts';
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
  type CopyStep,
} from '../../src/adapters/node/generations.ts';
import { readPrefix, writePrefix } from '../../src/core/format.ts';
import { playGenesis } from '../support/play-genesis.ts';

const genesis = playGenesis('gen-unit');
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

/** The session's entry: the first of the book, its commit's only one. */
function sessionEntry(token: string): { seq: number; text: string } {
  return { seq: 1, text: canonicalJson({ seq: 1, kind: 'world', request: token, payload: { what: 'session' } }) };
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
        entries: [sessionEntry('tok_session_000001')],
        records: [{ text: sessionAdmission(1, 1, 'tok_session_000001') }, { text: sessionReceipt(1, 1, 'tok_session_000001') }],
      });
      const prefix = await exportStorePrefix(first.store, 1);
      const text = Buffer.from(prefix).toString('utf8');
      strictEqual(text.endsWith('\n'), true);
      const lines = text.slice(0, -1).split('\n');
      strictEqual(lines.length, 2);
      strictEqual(lines[0], `{"genesis":${genesis}}`);
      notStrictEqual(copyIdentity(1, 1, prefix), anchorDigest(1, 1, prefix));
      await first.anchorSession(1);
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
          entries: [sessionEntry('tok_session_000001')],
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

    // Opening finds the anchor owed for commit 1 and writes nothing. Until it is reconciled the store takes no commit
    // and the generation no anchor, copy or restore (M1.F1.4-r1-F1).
    for (let opening = 0; opening < 2; opening++) {
      const o = await openActive(root, genesis);
      try {
        strictEqual(o.anchor, null);
        const owing = /owes its journal a witness or an anchor/;
        await rejects(o.store.commit({ commit: 3, row: { text: '{"commit":3}' }, entries: [], records: [{ text: '{"n":3}' }] }), owing);
        await rejects(o.anchorSession(2), owing);
        await rejects(o.takeCheckedCopy(1), owing);
        await rejects(o.restore({ identity: '0'.repeat(64), file: join(root, 'none'), at: 1 }), owing);
        strictEqual(o.journal.latestAnchor(1), null);
        strictEqual((await o.store.head()).commit, 2);
      } finally {
        o.close();
      }
    }
    {
      const o = await openActive(root, genesis);
      try {
        o.reconcile();
        strictEqual(o.anchor?.commit, 1);
        strictEqual(o.journal.latestAnchor(1)?.commit, 1);
        o.reconcile(); // nothing is owed now, so nothing is written
        strictEqual(o.journal.latestAnchor(1)?.commit, 1);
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

/** Writes a durable commit into `genDir` and appends a torn next commit of the same WAL instance. */
async function appendTornCommit(genDir: string, scratchDir: string): Promise<{ committed: number; expectedIdentity: string; expectedBytes: number }> {
  mkdirSync(scratchDir, { recursive: true });
  for (const suffix of ['', '-wal']) {
    const src = join(genDir, 'store.sqlite' + suffix);
    if (existsSync(src)) copyFileSync(src, join(scratchDir, 'store.sqlite' + suffix));
  }
  const store = openNodeStore(join(scratchDir, 'store.sqlite'), genesis);
  try {
    const h1 = await store.head();
    const c1 = h1.commit + 1;
    await store.commit({
      commit: c1,
      row: { text: `{"commit":${c1}}` },
      entries: [{ seq: h1.seq + 1, text: `{"seq":${h1.seq + 1}}` }],
      records: [],
    });
    for (const suffix of ['', '-wal']) {
      const src = join(scratchDir, 'store.sqlite' + suffix);
      if (existsSync(src)) copyFileSync(src, join(genDir, 'store.sqlite' + suffix));
    }
    const walBefore = readFileSync(join(scratchDir, 'store.sqlite-wal'));
    const c2 = c1 + 1;
    await store.commit({
      commit: c2,
      row: { text: `{"commit":${c2}}` },
      entries: Array.from({ length: 20 }, (_, i) => ({
        seq: h1.seq + 2 + i,
        text: JSON.stringify({ pad: 'x'.repeat(2000), i }),
      })),
      records: [],
    });
    const walAfter = readFileSync(join(scratchDir, 'store.sqlite-wal'));
    ok(walAfter.length > walBefore.length + 64, 'torn commit produced WAL frames');
    const tornWal = Buffer.concat([walBefore, walAfter.subarray(walBefore.length, walAfter.length - 37)]);
    writeFileSync(join(genDir, 'store.sqlite-wal'), tornWal);
    const tail = readWal(tornWal).tail;
    ok(tail !== null, 'fixture has an observable torn tail');
    return { committed: c1, expectedIdentity: tail.report.identity, expectedBytes: tail.report.bytes };
  } finally {
    store.close();
    rmSync(scratchDir, { recursive: true, force: true });
  }
}

test('pin 4 at generation opening: torn tail is reported, lock is held through life, and forgetting clears it', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const g1Dir = join(root, 'g1');
    const torn = await appendTornCommit(g1Dir, join(root, 'scratch-g1'));

    // takeCheckedCopy opens and inspects, cutting the tail without forgetting the report.
    const copy = await takeCheckedCopy(root, genesis, torn.committed);
    strictEqual(copy.at, torn.committed);

    const opened = await openActive(root, genesis);
    try {
      strictEqual(opened.generation, 1);
      deepStrictEqual(opened.head, { commit: torn.committed, seq: torn.committed });
      deepStrictEqual(opened.pendingTails, [{ identity: torn.expectedIdentity, bytes: torn.expectedBytes }]);
      // The engine sees the same report through the store port alone (M0 round 1, S5 = G5).
      deepStrictEqual(await opened.store.tails(), opened.pendingTails);

      // A second opener is refused while this opening holds the generation lock.
      await rejects(() => openActive(root, genesis), GenerationLocked);
      await rejects(() => openGeneration(root, genesis, 1), GenerationLocked);
      throws(() => lockGeneration(g1Dir), GenerationLocked);

      // Engine records the opening commit and then forgets the recorded report under the held lock.
      await opened.store.commit({
        commit: torn.committed + 1,
        row: { text: `{"commit":${torn.committed + 1}}` },
        entries: [],
        records: [{ text: canonicalJson({ openingTails: opened.pendingTails.map((t) => t.identity) }) }],
      });
      deepStrictEqual(await opened.store.tails(), opened.pendingTails, 'recorded but not yet forgotten: still pending');
      opened.forgetRecordedTails(opened.pendingTails.map((t) => t.identity));
      deepStrictEqual(await opened.store.tails(), [], 'forgotten: the port reports it no more');
      throws(() => lockGeneration(g1Dir), GenerationLocked, 'lock stays held until close');
    } finally {
      opened.close();
    }

    lockGeneration(g1Dir).release();
    const reopened = await openActive(root, genesis);
    try {
      deepStrictEqual(reopened.pendingTails, []);
      deepStrictEqual(await reopened.store.tails(), []);
      strictEqual(reopened.head.commit, torn.committed + 1);
    } finally {
      reopened.close();
    }

    // Restored generation g2 also runs pin 4 at its opening.
    await restoreFromCopy(root, genesis, copy);
    const g2Dir = join(root, 'g2');
    const torn2 = await appendTornCommit(g2Dir, join(root, 'scratch-g2'));
    const opened2 = await openGeneration(root, genesis, 2);
    try {
      strictEqual(opened2.generation, 2);
      strictEqual(opened2.head.commit, torn2.committed);
      deepStrictEqual(opened2.pendingTails, [{ identity: torn2.expectedIdentity, bytes: torn2.expectedBytes }]);
      opened2.forgetRecordedTails([torn2.expectedIdentity]);
    } finally {
      opened2.close();
    }
  });
});

test('pin 4 at generation opening: damaged WAL header fails closed and releases its lock', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const g1Dir = join(root, 'g1');
    await appendTornCommit(g1Dir, join(root, 'scratch-damaged'));
    const walPath = join(g1Dir, 'store.sqlite-wal');
    const damaged = readFileSync(walPath);
    damaged.writeUInt32BE(0x12345678, 0);
    writeFileSync(walPath, damaged);

    await rejects(
      () => openActive(root, genesis),
      (err: unknown) => err instanceof BookDamaged && err.failed === 'schema',
    );
    deepStrictEqual(readFileSync(walPath), damaged, 'damaged log is left untouched');
    lockGeneration(g1Dir).release();
  });
});

test('pin 4 live session: write, anchor, and checked copy succeed under the held lock while competing openers are refused', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const g1Dir = join(root, 'g1');
    const opened = await openActive(root, genesis);
    let anchorCommit1;
    let copyCommit1;
    try {
      await opened.store.commit({
        commit: 1,
        row: { text: '{"commit":1}' },
        entries: [{ seq: 1, text: '{"seq":1,"text":"session"}' }],
        records: [{ text: '{"kind":"session","commit":1}' }],
      });

      // Competing standalone openers and helpers still refuse while the live lock is held.
      await rejects(() => openActive(root, genesis), GenerationLocked);
      await rejects(() => openGeneration(root, genesis, 1), GenerationLocked);
      await rejects(() => anchorSession(root, genesis, 1, 1), GenerationLocked);
      await rejects(() => takeCheckedCopy(root, genesis, 1), GenerationLocked);

      // Anchor and checked copy succeed on the already-open generation under the held lock.
      anchorCommit1 = await opened.anchorSession(1);
      strictEqual(anchorCommit1.generation, 1);
      strictEqual(anchorCommit1.commit, 1);
      copyCommit1 = await opened.takeCheckedCopy(1);
      strictEqual(copyCommit1.sourceGeneration, 1);
      strictEqual(copyCommit1.at, 1);

      throws(() => lockGeneration(g1Dir), GenerationLocked, 'lock remains held after anchor and copy');
    } finally {
      opened.close();
    }

    await rejects(() => opened.anchorSession(1), /has been closed/);
    await rejects(() => opened.takeCheckedCopy(1), /has been closed/);

    const reopened = await openActive(root, genesis);
    try {
      deepStrictEqual(reopened.head, { commit: 1, seq: 1 });
      deepStrictEqual(reopened.anchor, anchorCommit1);
      strictEqual(reopened.journal.lookupCopy(copyCommit1.identity)?.at, 1);
    } finally {
      reopened.close();
    }

    await restoreFromCopy(root, genesis, copyCommit1);
    const restored = await openActive(root, genesis);
    try {
      strictEqual(restored.generation, 2);
      strictEqual(restored.head.commit, 2);
    } finally {
      restored.close();
    }
  });
});

// M0 round 1, G2: an opening that refuses writes nothing to the journal, its witness included.
test('a refused opening writes no witness: every check runs before the journal is written (M0 round 1, G2)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const o = await openActive(root, genesis);
    try {
      await o.store.commit({ commit: 1, row: { text: '{"commit":1}' }, entries: [{ seq: 1, text: '{"seq":1}' }], records: [{ text: '{"n":1}' }] });
    } finally {
      o.close();
    }
    const copy = await takeCheckedCopy(root, genesis, 1);
    // g2 installed, its witness never written.
    await restoreFromCopy(root, genesis, copy, (step) => {
      if (step === 'after-rename') throw new Error('stop-before-witness');
    }).catch(() => undefined);
    // An anchor for g2 that its store can't match.
    const j = NodeJournal.open(join(root, 'journal.sqlite'));
    try {
      strictEqual(j.state().latestWitness?.generation, 1);
      j.recordAnchor(2, 1, 'f'.repeat(64));
    } finally {
      j.close();
    }
    const journalBefore = readFileSync(join(root, 'journal.sqlite'));
    await rejects(() => openActive(root, genesis), (err: unknown) => err instanceof BookDamaged && err.failed === 'anchor');
    const after = NodeJournal.open(join(root, 'journal.sqlite'));
    try {
      strictEqual(after.state().latestWitness?.generation, 1, 'the refused opening wrote no witness for g2');
    } finally {
      after.close();
    }
    deepStrictEqual(readFileSync(join(root, 'journal.sqlite')), journalBefore, 'nor anything else');
  });
});

// M0 round 1, G3: damage in what an opening reads is refused as book-damaged, never skipped or thrown raw.
test('an opening refuses a ledger record that is not strict JSON or not an object, never skipping it (M0 round 1, G3)', async () => {
  for (const text of ['{"kind":"generation","kind":"x"}', '["kind","generation"]']) {
    await withRoot(async (root) => {
      createCampaign(root, genesis);
      const o = await openActive(root, genesis);
      try {
        await o.store.commit({ commit: 1, row: { text: '{"commit":1}' }, entries: [], records: [{ text }] });
      } finally {
        o.close();
      }
      await rejects(() => openActive(root, genesis), (err: unknown) => err instanceof BookDamaged && err.failed === 'schema');
    });
  }
});

test('an opening refuses an anchored prefix it cannot export as book-damaged, not a raw error (M0 round 1, G3)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const o = await openActive(root, genesis);
    try {
      await o.store.commit({ commit: 1, row: { text: '{"commit":1}' }, entries: [{ seq: 1, text: '{"seq":1}' }], records: [{ text: '{"n":1}' }] });
      await o.anchorSession(1);
    } finally {
      o.close();
    }
    const raw = new DatabaseSync(join(root, 'g1', 'store.sqlite'));
    raw.exec(`UPDATE entries SET text = '{"seq":1,"seq":1}' WHERE seq = 1`);
    raw.close();
    await rejects(() => openActive(root, genesis), (err: unknown) => err instanceof BookDamaged && err.failed === 'schema');
  });
});

test('an opening refuses a store file that is not a database as book-damaged, leaving its bytes (M0 round 1, G3)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const file = join(root, 'g1', 'store.sqlite');
    for (const suffix of ['-wal', '-shm']) rmSync(file + suffix, { force: true });
    const garbage = Buffer.alloc(8192, 'not a database ');
    writeFileSync(file, garbage);
    await rejects(() => openActive(root, genesis), (err: unknown) => err instanceof BookDamaged && err.failed === 'schema');
    deepStrictEqual(readFileSync(file), garbage);
    // The refusal released the generation's lock.
    lockGeneration(join(root, 'g1')).release();
  });
});

// M0 round 1, G4: a missing journal is never created; only the latest witnessed generation takes an anchor.
test('restore and a standalone anchor refuse a missing journal without creating one (M0 round 1, G4)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const o = await openActive(root, genesis);
    try {
      await o.store.commit({ commit: 1, row: { text: '{"commit":1}' }, entries: [{ seq: 1, text: '{"seq":1}' }], records: [{ text: '{"n":1}' }] });
    } finally {
      o.close();
    }
    const copy = await takeCheckedCopy(root, genesis, 1);
    const journal = join(root, 'journal.sqlite');
    for (const suffix of ['', '-wal', '-shm']) rmSync(journal + suffix, { force: true });
    await rejects(() => restoreFromCopy(root, genesis, copy), (err: unknown) => err instanceof BookDamaged && err.failed === 'generation');
    ok(!existsSync(journal), 'restore created no journal');
    await rejects(() => anchorSession(root, genesis, 1, 1), (err: unknown) => err instanceof BookDamaged && err.failed === 'generation');
    ok(!existsSync(journal), 'anchoring created no journal');
    ok(!existsSync(join(root, 'g2')) && !existsSync(join(root, 'g2.tmp')), 'and nothing was staged');
  });
});

// M0.F1.3 round 1: a published campaign's journal is opened, never created or rewritten.
test('a journal truncated to nothing is refused by opening, restore and a standalone anchor, and left byte for byte (M0.F1.3 round 1)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const o = await openActive(root, genesis);
    try {
      await o.store.commit({ commit: 1, row: { text: '{"commit":1}' }, entries: [{ seq: 1, text: '{"seq":1}' }], records: [{ text: '{"n":1}' }] });
    } finally {
      o.close();
    }
    const copy = await takeCheckedCopy(root, genesis, 1);
    const journal = join(root, 'journal.sqlite');
    for (const suffix of ['-wal', '-shm']) rmSync(journal + suffix, { force: true });
    writeFileSync(journal, Buffer.alloc(0));
    const damaged = (err: unknown) => err instanceof BookDamaged && err.failed === 'generation';
    await rejects(() => openActive(root, genesis), damaged);
    strictEqual(readFileSync(journal).length, 0, 'opening left the journal empty');
    await rejects(() => openGeneration(root, genesis, 1), damaged);
    strictEqual(readFileSync(journal).length, 0, 'opening a named generation left the journal empty');
    await rejects(() => restoreFromCopy(root, genesis, copy), damaged);
    strictEqual(readFileSync(journal).length, 0, 'restore left the journal empty');
    await rejects(() => anchorSession(root, genesis, 1, 1), damaged);
    strictEqual(readFileSync(journal).length, 0, 'anchoring left the journal empty');
    ok(!existsSync(join(root, 'g2')), 'and no generation was installed');
    throws(() => NodeJournal.openExisting(journal), StoreDamaged);
    strictEqual(readFileSync(journal).length, 0);
  });
});

test('SQLite corruption met reading a store whose schema is readable is book-damaged, not a raw error (M0.F1.3 round 1)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const o = await openActive(root, genesis);
    try {
      for (let c = 1; c <= 3; c++) {
        await o.store.commit({ commit: c, row: { text: `{"commit":${c}}` }, entries: [{ seq: c, text: `{"seq":${c}}` }], records: [{ text: `{"n":${c}}` }] });
      }
    } finally {
      o.close();
    }
    const file = join(root, 'g1', 'store.sqlite');
    const db = new DatabaseSync(file);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const { rootpage } = db.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'commits'").get() as { rootpage: number };
    const { page_size: pageSize } = db.prepare('PRAGMA page_size').get() as { page_size: number };
    db.close();
    for (const suffix of ['-wal', '-shm']) rmSync(file + suffix, { force: true });
    const bytes = readFileSync(file);
    ok(rootpage > 1, 'the commits table has a data page of its own');
    bytes.fill(0, (rootpage - 1) * pageSize, rootpage * pageSize);
    writeFileSync(file, bytes);
    await rejects(() => openActive(root, genesis), (err: unknown) => err instanceof BookDamaged && err.failed === 'schema');
    lockGeneration(join(root, 'g1')).release();
  });
});

// M0.F1.3 round 2 (Sol's r1 findings).
test('opening an absent journal as existing refuses it and creates no file (M0.F1.3 round 2, finding 1)', async () => {
  await withRoot(async (root) => {
    const journal = join(root, 'journal.sqlite');
    throws(() => NodeJournal.openExisting(journal), StoreDamaged);
    ok(!existsSync(journal), 'no journal was created');
    for (const suffix of ['-wal', '-shm', '-journal']) ok(!existsSync(journal + suffix), `no ${suffix} file was created`);
  });
});

test('a refused opening leaves a journal in another journal mode byte for byte; a good one settles it to WAL (M0.F1.3 round 2, finding 2)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const journal = join(root, 'journal.sqlite');
    const j = new DatabaseSync(journal);
    strictEqual((j.prepare('PRAGMA journal_mode = DELETE').get() as { journal_mode: string }).journal_mode, 'delete');
    j.close();
    ok(!existsSync(journal + '-wal'), 'the journal left WAL');
    const before = readFileSync(journal);
    const image = join(root, 'g1', 'store.sqlite');
    const aside = join(root, 'store.aside');
    copyFileSync(image, aside);
    rmSync(image);
    await rejects(() => openActive(root, genesis), (err: unknown) => err instanceof BookDamaged && err.failed === 'generation');
    deepStrictEqual(readFileSync(journal), before, 'the refusal rewrote nothing, the journal mode included');
    ok(!existsSync(journal + '-wal'), 'and left the journal out of WAL');
    copyFileSync(aside, image);
    const o = await openActive(root, genesis);
    try {
      await o.store.commit({ commit: 1, row: { text: '{"commit":1}' }, entries: [{ seq: 1, text: '{"seq":1}' }], records: [{ text: '{"n":1}' }] });
      await o.anchorSession(1);
    } finally {
      o.close();
    }
    const check = new DatabaseSync(journal);
    try {
      strictEqual((check.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode, 'wal', 'the first write settled WAL');
      strictEqual((check.prepare('SELECT count(*) AS n FROM anchors').get() as { n: number }).n, 1);
    } finally {
      check.close();
    }
  });
});

// M0.F1.3 round 3 (Sol's r2 finding; the designer's ruling on issue #14): verification
// is read-only, so a refusal after a process kill leaves the journal and its WAL as they were.
async function killAfterIntent(root: string): Promise<void> {
  const journalUrl = new URL('../../src/adapters/node/journal.ts', import.meta.url).href;
  const script = [
    `import { NodeJournal } from ${JSON.stringify(journalUrl)};`,
    `const j = NodeJournal.openExisting(${JSON.stringify(join(root, 'journal.sqlite'))});`,
    `const intent = j.reserveIntent('a'.repeat(64), 1);`,
    `process.stdout.write('reserved ' + intent.generation + '\\n');`,
    `setInterval(() => {}, 1000);`,
  ].join('\n');
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  await new Promise<void>((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      if (out.includes('reserved 2\n')) resolve();
    });
    child.once('exit', () => reject(new Error(`child exited before reserving: ${out}`)));
  });
  child.kill('SIGKILL');
  await exited;
}

test('a refused opening after a process kill leaves the journal and its committed WAL byte for byte, however often it refuses (M0.F1.3 round 3)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const journal = join(root, 'journal.sqlite');
    const wal = journal + '-wal';
    await killAfterIntent(root);
    ok(existsSync(wal) && statSync(wal).size > 0, 'the killed writer left its commit in the WAL');
    const image = join(root, 'g1', 'store.sqlite');
    const aside = join(root, 'store.aside');
    copyFileSync(image, aside);
    rmSync(image);
    const mainBefore = readFileSync(journal);
    const walBefore = readFileSync(wal);
    const refusals: (() => Promise<unknown>)[] = [
      () => openActive(root, genesis),
      () => openActive(root, genesis),
      () => openGeneration(root, genesis, 1),
      () => openActive(root, genesis),
    ];
    for (const refuse of refusals) {
      await rejects(refuse, (err: unknown) => err instanceof BookDamaged && err.failed === 'generation');
      ok(existsSync(journal) && existsSync(wal), 'the journal and its WAL are both still there');
      deepStrictEqual(readFileSync(journal), mainBefore, 'the refusal left the journal database byte for byte');
      deepStrictEqual(readFileSync(wal), walBefore, 'the refusal left the WAL byte for byte, not checkpointed');
    }
    // Other verification paths: a refused restore (its copy unknown, read through the
    // read-only verifier) and a refused standalone anchor leave both files too.
    const bogus = join(root, 'bogus.copy');
    writeFileSync(bogus, 'not a copy');
    await rejects(() => restoreFromCopy(root, genesis, { identity: 'b'.repeat(64), file: bogus, at: 0 }));
    await rejects(() => anchorSession(root, genesis, 2, 1), (err: unknown) => err instanceof BookDamaged);
    deepStrictEqual(readFileSync(journal), mainBefore, 'other refusals left the journal database');
    deepStrictEqual(readFileSync(wal), walBefore, 'other refusals left the WAL');

    // Positive control: with the image back, the opening succeeds, seeing the killed
    // writer's committed intent (counter 2) that lives only in the WAL, and can write.
    copyFileSync(aside, image);
    const o = await openActive(root, genesis);
    try {
      strictEqual(o.generation, 1);
      strictEqual(o.journalState.counter, 2, 'verification read the committed WAL record');
      strictEqual(o.journalState.latestIntent?.generation, 2);
      await o.store.commit({ commit: 1, row: { text: '{"commit":1}' }, entries: [{ seq: 1, text: '{"seq":1}' }], records: [{ text: '{"n":1}' }] });
      await o.anchorSession(1);
    } finally {
      o.close();
    }
    const check = new DatabaseSync(journal, { readOnly: true });
    try {
      strictEqual((check.prepare('SELECT v FROM counter').get() as { v: number }).v, 2);
      strictEqual((check.prepare('SELECT count(*) AS n FROM anchors').get() as { n: number }).n, 1, 'the recovered opening wrote its anchor');
    } finally {
      check.close();
    }
  });
});

test('a live opening holds the journal lock from verification into writing; a competing journal opener is refused (M0.F1.3 round 3)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const journal = join(root, 'journal.sqlite');
    const first = NodeJournal.openExisting(journal);
    try {
      throws(() => NodeJournal.openExisting(journal), (err: unknown) => err instanceof JournalLocked && err instanceof GenerationLocked);
      first.recordAnchor(1, 1, 'c'.repeat(64));
      throws(() => NodeJournal.openExisting(journal), (err: unknown) => err instanceof JournalLocked);
    } finally {
      first.close();
    }
    const second = NodeJournal.openExisting(journal);
    try {
      strictEqual(second.latestAnchor(1)?.digest, 'c'.repeat(64));
    } finally {
      second.close();
    }
  });
});

for (const table of ['witnesses', 'anchors']) {
  test(`corruption met reading the journal's ${table} is book-damaged, not a raw error (M0.F1.3 round 2, finding 3)`, async () => {
    await withRoot(async (root) => {
      createCampaign(root, genesis);
      const o = await openActive(root, genesis);
      try {
        await o.store.commit({ commit: 1, row: { text: '{"commit":1}' }, entries: [{ seq: 1, text: '{"seq":1}' }], records: [{ text: '{"n":1}' }] });
        await o.anchorSession(1);
      } finally {
        o.close();
      }
      const file = join(root, 'journal.sqlite');
      const db = new DatabaseSync(file);
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      const { rootpage } = db.prepare('SELECT rootpage FROM sqlite_schema WHERE name = ?').get(table) as { rootpage: number };
      const { page_size: pageSize } = db.prepare('PRAGMA page_size').get() as { page_size: number };
      db.close();
      for (const suffix of ['-wal', '-shm']) rmSync(file + suffix, { force: true });
      const bytes = readFileSync(file);
      ok(rootpage > 1, `the ${table} table has a data page of its own`);
      bytes.fill(0, (rootpage - 1) * pageSize, rootpage * pageSize);
      writeFileSync(file, bytes);
      const damaged = (err: unknown) => err instanceof BookDamaged && err.failed === 'generation';
      await rejects(() => openActive(root, genesis), damaged);
      await rejects(() => openGeneration(root, genesis, 1), damaged);
      deepStrictEqual(readFileSync(file), bytes, 'the refusals wrote nothing to the journal');
    });
  });
}

test('a standalone anchor refuses a superseded or unwitnessed generation (M0 round 1, G4)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const o = await openActive(root, genesis);
    try {
      await o.store.commit({ commit: 1, row: { text: '{"commit":1}' }, entries: [{ seq: 1, text: '{"seq":1}' }], records: [{ text: '{"n":1}' }] });
    } finally {
      o.close();
    }
    const copy = await takeCheckedCopy(root, genesis, 1);
    await restoreFromCopy(root, genesis, copy);
    // g3 installed but never witnessed.
    await restoreFromCopy(root, genesis, copy, (step) => {
      if (step === 'after-rename') throw new Error('stop-before-witness');
    }).catch(() => undefined);
    const journalBefore = readFileSync(join(root, 'journal.sqlite'));
    await rejects(() => anchorSession(root, genesis, 1, 1), (err: unknown) => err instanceof BookDamaged && err.failed === 'generation');
    await rejects(() => anchorSession(root, genesis, 3, 2), (err: unknown) => err instanceof BookDamaged && err.failed === 'generation');
    deepStrictEqual(readFileSync(join(root, 'journal.sqlite')), journalBefore, 'no anchor was written');
    const j = NodeJournal.open(join(root, 'journal.sqlite'));
    try {
      strictEqual(j.latestAnchor(1), null);
      strictEqual(j.latestAnchor(3), null);
    } finally {
      j.close();
    }
    // The latest witnessed generation still takes one.
    const anchor = await anchorSession(root, genesis, 2, 2);
    strictEqual(anchor.generation, 2);
  });
});

// M0.F1.3b (M0 round 1, S1, and the designer's ruling on issue #14): an opening never
// creates or recreates a generation's store, and a refused opening leaves the store's
// database and its WAL byte for byte.

function storeFiles(root: string, generation = 1): { db: string; wal: string; shm: string } {
  const db = join(root, `g${generation}`, 'store.sqlite');
  return { db, wal: db + '-wal', shm: db + '-shm' };
}

const isSchemaDamage = (err: unknown): boolean => err instanceof BookDamaged && err.failed === 'schema';

test('an opening refuses an empty unanchored store image, never creating a store in its place (M0.F1.3b, S1)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const { db, wal, shm } = storeFiles(root);
    for (const f of [wal, shm]) rmSync(f, { force: true });
    writeFileSync(db, new Uint8Array(0));
    const refusals: (() => Promise<unknown>)[] = [
      () => openActive(root, genesis),
      () => openGeneration(root, genesis, 1),
      () => anchorSession(root, genesis, 1, 1),
      () => openActive(root, genesis),
    ];
    for (const refuse of refusals) {
      await rejects(refuse, isSchemaDamage);
      strictEqual(statSync(db).size, 0, 'the refusal left the empty image empty: no schema, no genesis written');
      ok(!existsSync(wal), 'the refusal created no WAL');
      lockGeneration(join(root, 'g1')).release();
    }
    // A store file that never existed is refused too, and not created.
    rmSync(db);
    await rejects(() => openActive(root, genesis), (err: unknown) => err instanceof BookDamaged);
    ok(!existsSync(db), 'the refusal did not create the store');
    // The journal was left alone: still one witness, no anchor.
    const j = new DatabaseSync(join(root, 'journal.sqlite'), { readOnly: true });
    try {
      strictEqual((j.prepare('SELECT count(*) AS n FROM anchors').get() as { n: number }).n, 0);
    } finally {
      j.close();
    }
  });
});

test('an opening refuses an empty or rolled-back store image behind an anchor, leaving its bytes (M0.F1.3b, S1)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const { db, wal, shm } = storeFiles(root);
    const before = join(root, 'head0.image');
    {
      const o = await openActive(root, genesis);
      o.close();
    }
    copyFileSync(db, before); // a whole store at head 0, closed cleanly (no WAL)
    {
      const o = await openActive(root, genesis);
      try {
        await o.store.commit({
          commit: 1,
          row: { text: '{"commit":1}' },
          entries: [sessionEntry('tok_session_000001')],
          records: [{ text: sessionAdmission(1, 1, 'tok_session_000001') }, { text: sessionReceipt(1, 1, 'tok_session_000001') }],
        });
        await o.anchorSession(1);
      } finally {
        o.close();
      }
    }
    // The empty image behind the anchor.
    for (const f of [wal, shm]) rmSync(f, { force: true });
    writeFileSync(db, new Uint8Array(0));
    await rejects(() => openActive(root, genesis), isSchemaDamage);
    await rejects(() => openGeneration(root, genesis, 1), isSchemaDamage);
    strictEqual(statSync(db).size, 0, 'the empty image is still empty');
    ok(!existsSync(wal));
    // The rolled-back image (head 0) behind the anchor at commit 1.
    copyFileSync(before, db);
    const image = readFileSync(db);
    for (let i = 0; i < 3; i++) {
      await rejects(() => openActive(root, genesis), (err: unknown) => err instanceof BookDamaged && err.failed === 'anchor');
      deepStrictEqual(readFileSync(db), image, 'the refusal left the rolled-back image byte for byte');
      ok(!existsSync(wal) || statSync(wal).size === 0, 'the refusal wrote nothing to a WAL');
    }
    lockGeneration(join(root, 'g1')).release();
  });
});

async function killAfterStoreCommit(root: string): Promise<void> {
  const generationsUrl = new URL('../../src/adapters/node/generations.ts', import.meta.url).href;
  const records = [sessionAdmission(1, 1, 'tok_session_000001'), sessionReceipt(1, 1, 'tok_session_000001')];
  const script = [
    `import { openActive } from ${JSON.stringify(generationsUrl)};`,
    `const o = await openActive(${JSON.stringify(root)}, ${JSON.stringify(genesis)});`,
    `await o.store.commit({ commit: 1, row: { text: '{"commit":1}' }, entries: ${JSON.stringify([sessionEntry('tok_session_000001')])}, records: ${JSON.stringify(records)}.map((text) => ({ text })) });`,
    `await o.anchorSession(1);`,
    `process.stdout.write('anchored\\n');`,
    `setInterval(() => {}, 1000);`,
  ].join('\n');
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  await new Promise<void>((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      if (out.includes('anchored\n')) resolve();
    });
    child.once('exit', () => reject(new Error(`child exited before anchoring: ${out}`)));
  });
  child.kill('SIGKILL');
  await exited;
}

function setAnchorDigest(root: string, digest: string): string {
  const j = new DatabaseSync(join(root, 'journal.sqlite'));
  try {
    const held = (j.prepare('SELECT digest FROM anchors WHERE generation = 1 AND commit_n = 1').get() as { digest: string }).digest;
    j.prepare('UPDATE anchors SET digest = ? WHERE generation = 1 AND commit_n = 1').run(digest);
    return held;
  } finally {
    j.close();
  }
}

test("a refused opening after a process kill leaves the generation's store and its committed WAL byte for byte (M0.F1.3b, ruling #14)", async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const { db, wal } = storeFiles(root);
    await killAfterStoreCommit(root);
    ok(existsSync(wal) && statSync(wal).size > 0, "the killed writer left its commit in the store's WAL");
    const good = setAnchorDigest(root, '0'.repeat(64));
    const dbBefore = readFileSync(db);
    const walBefore = readFileSync(wal);
    const refusals: (() => Promise<unknown>)[] = [
      () => openActive(root, genesis),
      () => openActive(root, genesis),
      () => openGeneration(root, genesis, 1),
      () => openActive(root, genesis),
    ];
    for (const refuse of refusals) {
      await rejects(refuse, (err: unknown) => err instanceof BookDamaged && err.failed === 'anchor');
      ok(existsSync(db) && existsSync(wal), 'the store and its WAL are both still there');
      deepStrictEqual(readFileSync(db), dbBefore, 'the refusal left the store database byte for byte');
      deepStrictEqual(readFileSync(wal), walBefore, 'the refusal left the store WAL byte for byte, not checkpointed');
    }

    // Positive control: with the anchor put right, the opening succeeds, reading the
    // killed writer's commit from the WAL alone, and can commit again.
    setAnchorDigest(root, good);
    const o = await openActive(root, genesis);
    try {
      strictEqual(o.head.commit, 1, 'verification read the committed store WAL');
      strictEqual(o.anchor?.commit, 1);
      const h = await o.store.commit({ commit: 2, row: { text: '{"commit":2}' }, entries: [], records: [{ text: '{"n":2}' }] });
      strictEqual(h.commit, 2);
      deepStrictEqual(o.store.settings(), { journalMode: 'wal', synchronous: 2 }, 'the first commit settled the writer');
    } finally {
      o.close();
    }
    const check = new DatabaseSync(db, { readOnly: true });
    try {
      strictEqual((check.prepare('SELECT max(n) AS n FROM commits').get() as { n: number }).n, 2);
    } finally {
      check.close();
    }
  });
});

// M0.F1.4 (M0 round 1, S2 and S8): a checked copy is read back and verified where it
// is kept before it is catalogued, and every stage runs in bounded portions.

async function seedCommits(root: string, count: number): Promise<void> {
  const o = await openActive(root, genesis);
  try {
    for (let n = 1; n <= count; n++) {
      await o.store.commit({
        commit: n,
        row: { text: `{"commit":${n}}` },
        entries: [{ seq: n, text: `{"line":"entry ${n} \u00e9t\u00e9","seq":${n}}` }],
        records: [{ text: `{"kind":"note","n":${n},"text":"${'x'.repeat(n * 7)}"}` }],
      });
    }
  } finally {
    o.close();
  }
}

function catalogued(root: string, identity: string): unknown {
  const j = new DatabaseSync(join(root, 'journal.sqlite'), { readOnly: true });
  try {
    return j.prepare('SELECT file FROM copies WHERE identity = ?').get(identity) ?? null;
  } finally {
    j.close();
  }
}

test('a checked copy is exported, read back and rebuilt in bounded portions, its G4 bytes and identity unchanged (M0.F1.4, S8)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    await seedCommits(root, 7);
    const o = await openActive(root, genesis);
    let copy;
    const reads: [number, number][] = [];
    let whole: Uint8Array;
    try {
      const all = await o.store.commits(1, 7);
      whole = writePrefix(canonicalJson(JSON.parse(genesis)), all);
      const raw = o.store.commits.bind(o.store);
      o.store.commits = async (from: number, to: number) => {
        reads.push([from, to]);
        return raw(from, to);
      };
      copy = await o.takeCheckedCopy(7, { chunkCommits: 2, chunkBytes: 37 });
    } finally {
      o.close();
    }
    ok(reads.length >= 4, `the store was read in several portions: ${JSON.stringify(reads)}`);
    for (const [from, to] of reads) ok(to - from + 1 <= 2, `a store read of ${from} to ${to} exceeds the bound of 2 commits`);
    const kept = readFileSync(copy.file);
    ok(kept.length > 37 * 3, 'the copy spans several read-back portions');
    deepStrictEqual(new Uint8Array(kept), whole, 'the copy is exactly the G4 prefix');
    strictEqual(copy.identity, copyIdentity(1, 7, whole), 'the identity is the framed identity of those bytes');
    strictEqual(readPrefix(kept).commits.length, 7);
    ok(catalogued(root, copy.identity) !== null);

    // The same copy taken with the default portions has the same bytes and identity;
    // the verified copy already kept is reused, not replaced.
    const again = await takeCheckedCopy(root, genesis, 7);
    strictEqual(again.identity, copy.identity);
    strictEqual(again.file, copy.file);
    deepStrictEqual(readFileSync(again.file), kept);
  });
});

test('a checked copy changed where it is kept, before cataloguing, is refused and never catalogued; a prior verified copy is kept (M0.F1.4, S2)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    await seedCommits(root, 4);
    const prior = await takeCheckedCopy(root, genesis, 2);
    const priorBytes = readFileSync(prior.file);

    const faults: [string, (file: string) => void][] = [
      ['a changed byte', (file) => {
        const bytes = readFileSync(file);
        const at = bytes.lastIndexOf(0x78); // an 'x' in the last record
        bytes[at] = 0x79;
        writeFileSync(file, bytes);
      }],
      ['a truncated tail', (file) => writeFileSync(file, readFileSync(file).subarray(0, -5))],
      ['a lost last line', (file) => {
        const bytes = readFileSync(file);
        writeFileSync(file, bytes.subarray(0, bytes.lastIndexOf(0x0a, bytes.length - 2) + 1));
      }],
    ];
    for (const [what, fault] of faults) {
      let published: string | null = null;
      const onStep = (step: CopyStep): void => {
        strictEqual(step, 'published');
        published = readdirSync(join(root, 'copies')).filter((f) => f.startsWith('copy-') && join(root, 'copies', f) !== prior.file)[0]!;
        fault(join(root, 'copies', published));
      };
      await rejects(() => takeCheckedCopy(root, genesis, 4, { chunkCommits: 1, chunkBytes: 16, onStep }), BookDamaged, what);
      ok(published !== null, `${what}: the fault was injected after publishing`);
      ok(!existsSync(join(root, 'copies', published!)), `${what}: the unverified copy was removed`);
      const j = new DatabaseSync(join(root, 'journal.sqlite'), { readOnly: true });
      try {
        strictEqual((j.prepare('SELECT count(*) AS n FROM copies').get() as { n: number }).n, 1, `${what}: nothing more was catalogued`);
      } finally {
        j.close();
      }
      deepStrictEqual(readFileSync(prior.file), priorBytes, `${what}: the prior verified copy is kept`);
    }

    // A prior verified copy of the same prefix is never replaced: the publish step
    // doesn't run, and its bytes stay.
    await takeCheckedCopy(root, genesis, 2, { onStep: () => { throw new Error('a verified copy was replaced'); } });
    deepStrictEqual(readFileSync(prior.file), priorBytes);

    // A damaged copy kept under the same name is not a verified one: it is replaced,
    // read back, and the catalogue holds the good copy again.
    writeFileSync(prior.file, priorBytes.subarray(0, 10));
    const replaced = await takeCheckedCopy(root, genesis, 2);
    strictEqual(replaced.identity, prior.identity);
    deepStrictEqual(readFileSync(replaced.file), priorBytes);

    // With no fault, the copy is checked where it is kept and catalogued.
    const good = await takeCheckedCopy(root, genesis, 4, { chunkCommits: 1, chunkBytes: 16 });
    ok(catalogued(root, good.identity) !== null);
    await restoreFromCopy(root, genesis, good);
  });
});

test('a failed same-identity checked-copy retry preserves the prior verified copy and catalogue (M0.F2.1)', async () => {
  await withRoot(async (root) => {
    createCampaign(root, genesis);
    const first = await takeCheckedCopy(root, genesis, 0);
    const firstBytes = readFileSync(first.file);
    ok(existsSync(first.file));
    ok(catalogued(root, first.identity) !== null);

    // 1. Operational read-back failure (unallocatable chunkBytes) on the same identity:
    //    must reject without touching or deleting the retained verified copy.
    await rejects(() => takeCheckedCopy(root, genesis, 0, { chunkBytes: Number.MAX_SAFE_INTEGER }), RangeError);
    ok(existsSync(first.file), 'retained verified copy still exists on disk');
    deepStrictEqual(readFileSync(first.file), firstBytes, 'retained verified copy is byte-identical');
    ok(catalogued(root, first.identity) !== null, 'catalogue entry still matches the retained copy');

    // 2. Retry when the file at the retained path fails verification and the new attempt
    //    faults after publishing: the attempt is written to a distinct path and cleaned up,
    //    without deleting the existing file at copyFile.
    const damagedBytes = firstBytes.subarray(0, 10);
    writeFileSync(first.file, damagedBytes);
    let attemptPath: string | null = null;
    await rejects(
      () =>
        takeCheckedCopy(root, genesis, 0, {
          onStep: (step) => {
            strictEqual(step, 'published');
            const attempts = readdirSync(join(root, 'copies')).filter((f) => f.includes('.attempt-'));
            strictEqual(attempts.length, 1, 'retry publishes to a distinct sibling before replacing');
            attemptPath = join(root, 'copies', attempts[0]!);
            writeFileSync(attemptPath, Buffer.from('corrupt-attempt'));
          },
        }),
      BookDamaged,
    );
    ok(attemptPath !== null && !existsSync(attemptPath), 'failed attempt file was cleaned up');
    ok(existsSync(first.file), 'existing file at the catalogued path was not deleted by the failed retry');
    deepStrictEqual(readFileSync(first.file), damagedBytes, 'existing file was not overwritten before verification');

    // 3. A clean retry verifies the sibling, atomically replaces the damaged file, leaves no
    //    attempt file behind, and the copy restores cleanly.
    const repaired = await takeCheckedCopy(root, genesis, 0);
    strictEqual(repaired.identity, first.identity);
    strictEqual(repaired.file, first.file);
    deepStrictEqual(readFileSync(repaired.file), firstBytes);
    strictEqual(readdirSync(join(root, 'copies')).filter((f) => f.includes('.attempt-')).length, 0);
    await restoreFromCopy(root, genesis, repaired);
  });
});
