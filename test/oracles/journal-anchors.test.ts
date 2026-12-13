// A73's witness and anchor cases (Part 8, sections 9 and 10; Part 11, section 9, R3),
// against the local generations and restore journal through their bridge
// (test/support/journal-driver.ts). A rollback from outside the journal is played by
// putting an earlier image of a store back by hand. Written by M0.10a, part 1:
// anchors, rollbacks and inherited receipts.
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { journalAdapterAvailable, journalProbe, refusal, removeProbe, type JournalProbe, type ProbeCommit } from '../support/journal-driver.ts';
import { playGenesis } from '../support/play-genesis.ts';

const skip = !journalAdapterAvailable();
const genesis = playGenesis('a73-oracle');
const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const hex = (c: string): string => c.repeat(64);

function lawful(id: string, record: unknown): unknown {
  const verdict = schemas.validate(id, record);
  ok(verdict.valid, `${id}: ${JSON.stringify(verdict.valid ? [] : verdict.errors)}`);
  return record;
}

/** A records-only commit: an opening's record (Part 8, B12's administrative record). */
function opening(commit: number, generation: number, release = 'a', at = 0): unknown[] {
  return [lawful('urn:atra:zero:crash:record:store', {
    position: { commit, at, n: 0 }, kind: 'opening', generation, life: 1, release: hex(release),
  })];
}

/** A successful B12, projected to the fields used by the journal adapter (not a full book-fold fixture). */
function session(commit: number, generation: number, token: string, seq = 1): ProbeCommit {
  const entry = { seq, kind: 'world', request: token, payload: { what: 'session' } };
  return {
    entries: [entry],
    records: [
      lawful('urn:atra:zero:crash:record:admission', {
        position: { commit, at: seq, n: 0 }, kind: 'admission', token,
        sender: { party: 'steward', campaign: 'a73-oracle' }, generation, operation: 'session', digest: hex('d'), request: {},
      }),
      lawful('urn:atra:zero:crash:record:receipt', {
        position: { commit, at: seq, n: 1 }, kind: 'receipt', token, generation, as_of: seq, answer: 'wrote', batches: [seq],
      }),
    ],
  };
}

async function refused(probe: JournalProbe, failed: string, why: string): Promise<void> {
  let error: unknown = null;
  try { await probe.open(); }
  catch (e) { error = e; }
  ok(error !== null, `${why}: opening must refuse`);
  deepStrictEqual(refusal(error), { failed }, `${why}: book-damaged, failed ${failed}: ${String(error)}`);
}

async function withProbe(fn: (probe: JournalProbe) => Promise<void>): Promise<void> {
  const root = join(mkdtempSync(join(tmpdir(), 'atra-a73-')), 'campaign');
  try {
    const probe = await journalProbe(root, genesis);
    await probe.create();
    await fn(probe);
  } finally {
    removeProbe(join(root, '..'));
  }
}

test('A73: an anchored prefix holds however far the store has gone past it', { skip }, async () => {
  await withProbe(async (p) => {
    await p.commit(opening(1, 1), session(2, 1, 'session-token-0001'));
    await p.anchor(2);
    await p.commit(opening(3, 1, 'a', 1), opening(4, 1, 'b', 1));
    deepStrictEqual(await p.open(), { generation: 1, head: 4, anchor: 2 });
  });
});

test('A73: a store put back below its anchor is refused, failed anchor', { skip }, async () => {
  await withProbe(async (p) => {
    await p.commit(opening(1, 1));
    await p.image('one');
    await p.commit(session(2, 1, 'session-token-0001'));
    await p.anchor(2);
    await p.putBack('one', 1);
    await refused(p, 'anchor', 'behind the anchor');
  });
});

test('A73: the same height with a different digest is refused', { skip }, async () => {
  await withProbe(async (p) => {
    await p.commit(opening(1, 1));
    await p.image('one');
    await p.commit(session(2, 1, 'session-token-0001'));
    await p.anchor(2);
    await p.putBack('one', 1);
    await p.commit(session(2, 1, 'session-token-0002'));
    await refused(p, 'anchor', 'a different commit at the anchored height');
  });
});

test('A73: a later head whose earlier records-only commit differs is refused', { skip }, async () => {
  await withProbe(async (p) => {
    await p.image('empty');
    await p.commit(opening(1, 1, 'a'), session(2, 1, 'session-token-0001'));
    await p.anchor(2);
    await p.commit(opening(3, 1, 'a', 1));
    await p.putBack('empty', 1);
    await p.commit(opening(1, 1, 'b'), session(2, 1, 'session-token-0001'), opening(3, 1, 'a', 1));
    await refused(p, 'anchor', 'commit 1 differs below the anchor');
  });
});

test('A73: an anchor owed after a fault is written by the next opening, and then holds', { skip }, async () => {
  await withProbe(async (p) => {
    await p.commit(opening(1, 1));
    await p.image('one');
    await p.commit(session(2, 1, 'session-token-0001'));
    // Killed after the session's commit was durable and before its anchor.
    deepStrictEqual(await p.open(), { generation: 1, head: 2, anchor: 2 }, 'the owed anchor is written at opening');
    await p.putBack('one', 1);
    await refused(p, 'anchor', 'below the anchor opening wrote');
  });
});

test('A73: a rollback within a session\'s span is not detected, by design', { skip }, async () => {
  await withProbe(async (p) => {
    await p.commit(opening(1, 1), session(2, 1, 'session-token-0001'));
    await p.anchor(2);
    await p.commit(opening(3, 1, 'a', 1));
    await p.image('three');
    await p.commit(opening(4, 1, 'a', 1), opening(5, 1, 'a', 1));
    await p.putBack('three', 1);
    deepStrictEqual(await p.open(), { generation: 1, head: 3, anchor: 2 }, 'outside G9: no anchor can see it');
  });
});

test('A73: a new generation inherits no anchors from receipts in its copy, and is held to its own', { skip }, async () => {
  await withProbe(async (p) => {
    await p.commit(opening(1, 1), session(2, 1, 'session-token-0001'));
    await p.anchor(2);
    await p.commit(opening(3, 1, 'a', 1));
    await p.restore(3);
    const restored = await p.open();
    strictEqual(restored.generation, 2);
    strictEqual(restored.head, 4, 'the copy\'s three commits and the generation record');
    strictEqual(restored.anchor, null, 'the session receipt it inherited is not one of its anchors');
    await p.image('g2-start');
    await p.commit(session(5, 2, 'session-token-0002', 2));
    deepStrictEqual(await p.open(), { generation: 2, head: 5, anchor: 5 }, 'its own session is owed and anchored');
    await p.putBack('g2-start', 2);
    await refused(p, 'anchor', 'the new generation below its own anchor');
  });
});

test('A73: a new generation is checked against its own anchors, never its predecessor\'s head', { skip }, async () => {
  await withProbe(async (p) => {
    await p.commit(opening(1, 1), opening(2, 1), opening(3, 1), session(4, 1, 'session-token-0001'));
    await p.anchor(4);
    await p.restore(2);
    deepStrictEqual(await p.open(), { generation: 2, head: 3, anchor: null }, 'below generation 1\'s anchor, and lawful');
  });
});

test('A73: once a successor is witnessed, its predecessor never opens', { skip }, async () => {
  await withProbe(async (p) => {
    await p.commit(opening(1, 1), opening(2, 1));
    await p.image('g1');
    await p.restore(2);
    strictEqual((await p.open()).generation, 2);
    await p.removeGeneration(2);
    await refused(p, 'generation', 'the witnessed generation is gone and only its predecessor is left');
  });
});

test('A73: an earlier generation\'s image put back in its successor\'s place is refused', { skip }, async () => {
  await withProbe(async (p) => {
    await p.commit(opening(1, 1), opening(2, 1));
    await p.image('g1');
    await p.restore(2);
    await p.putBack('g1', 2);
    await refused(p, 'generation', 'a store of an earlier generation than the witness');
  });
});
