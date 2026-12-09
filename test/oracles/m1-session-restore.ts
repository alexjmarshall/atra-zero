import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AnchorRecord, JournalState } from '../../src/adapters/node/journal.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import type { PhysicalStatePrefix } from './m1-invariant-gate.ts';

export interface SessionRestoreObservation {
  readonly copyBytes: string;
  readonly copyIdentity: string;
  readonly firstAnchor: AnchorRecord | null;
  readonly displacedAnchor: AnchorRecord | null;
  readonly retainedAnchor: AnchorRecord | null;
  readonly restoredAnchor: AnchorRecord | null;
  readonly journal: JournalState;
  readonly displaced: PhysicalStatePrefix;
  readonly afterFence: PhysicalStatePrefix;
  readonly installed: PhysicalStatePrefix;
  readonly opened: PhysicalStatePrefix;
  readonly afterFreshReply: PhysicalStatePrefix;
  readonly freshAnchor: AnchorRecord | null;
}

export interface SessionRestoreContract {
  readonly sourceGeneration: number;
  readonly reservedGeneration: number;
  readonly copiedReceipt: number;
  readonly displacedReceipt: number;
  readonly copiedToken: string;
  readonly displacedToken: string;
  readonly freshReceipt: number;
}

/** Part 11 G4. Entry and record texts are observed canonical bytes. Frame
 * them independently of the adapter's exporter and hash functions. */
function campaignPrefix(genesis: string, commits: readonly StoredCommit[]): string {
  return '{"genesis":' + genesis + '}\n' + commits.map(commit =>
    '{"commit":' + commit.commit + ',"entries":[' + commit.entries.map(entry => entry.text).join(',') +
    '],"records":[' + commit.records.map(record => record.text).join(',') + ']}\n'
  ).join('');
}

function digest(tag: string, generation: number, commit: number, prefix: string): string {
  return createHash('sha256').update(JSON.stringify([tag, generation, commit]) + '\n').update(prefix).digest('hex');
}

function requireReceipt(commits: readonly StoredCommit[], commit: number, generation: number, token: string): void {
  const batch = commits[commit - 1];
  ok(batch && batch.commit === commit, 'the planned session receipt commit is present');
  const entry = JSON.parse(batch.entries[0]?.text ?? 'null');
  strictEqual(entry?.payload?.what, 'session', 'the receipt is for an actual session batch');
  const receipts = batch.records.map(record => JSON.parse(record.text)).filter(record => record.kind === 'receipt');
  deepStrictEqual(receipts.map(record => [record.token, record.generation, record.answer, record.batches]),
    [[token, generation, 'wrote', [entry.seq]]], 'the planned session receipt owns its actual batch');
}

/** A73/B22 on a witnessed restore of an earlier session copy, with a later
 * anchored session displaced by the restore. The scheduled receipt positions
 * and generations are supplied by the fixture, rather than read from a head. */
export function checkSessionRestore(actual: SessionRestoreObservation, plan: SessionRestoreContract): void {
  const { sourceGeneration: source, reservedGeneration: generation, copiedReceipt: through,
    displacedReceipt: displacedThrough, copiedToken, displacedToken } = plan;
  const { displaced, afterFence, installed, opened, journal } = actual;
  requireReceipt(displaced.commits, through, source, copiedToken);
  requireReceipt(displaced.commits, displacedThrough, source, displacedToken);
  deepStrictEqual(afterFence, displaced, 'the displaced physical prefix changed after fencing');

  const copied = displaced.commits.slice(0, through);
  const prefix = campaignPrefix(displaced.genesis, copied);
  strictEqual(actual.copyBytes, prefix, 'checked copy bytes differ from the planned receipt prefix');
  const identity = digest('atra-zero:copy', source, through, prefix);
  strictEqual(actual.copyIdentity, identity, 'copy identity does not name the exact G4 prefix');

  deepStrictEqual(actual.firstAnchor,
    { generation: source, commit: through, digest: digest('atra-zero:prefix', source, through, prefix) },
    'the copied session anchor does not name its receipt prefix');
  const displacedAnchor = { generation: source, commit: displacedThrough,
    digest: digest('atra-zero:prefix', source, displacedThrough,
      campaignPrefix(displaced.genesis, displaced.commits.slice(0, displacedThrough))) };
  deepStrictEqual(actual.displacedAnchor, displacedAnchor, 'the later session anchor does not name its displaced receipt prefix');
  deepStrictEqual(actual.retainedAnchor, displacedAnchor, 'the restore changed the predecessor anchor');
  strictEqual(actual.restoredAnchor, null, 'an inherited session became an anchor of the restored generation');

  const intent = journal.latestIntent;
  ok(intent && intent.intent, 'the restore must have a durable intent');
  deepStrictEqual([journal.counter, intent.counter, intent.generation, intent.copy, intent.sourceGeneration],
    [generation, generation, generation, identity, source], 'restore intent does not reserve the planned generation and copy');
  deepStrictEqual(journal.latestWitness, { generation, intent: intent.intent, copy: identity, counter: generation },
    'the witness does not name the installed intent and copy');

  strictEqual(installed.genesis, displaced.genesis, 'the installed genesis changed');
  deepStrictEqual(installed.commits.slice(0, through), copied, 'the installed copy differs from the receipt prefix');
  const seq = copied.reduce((n, commit) => n + commit.entries.length, 0);
  deepStrictEqual(installed.head, { commit: through + 1, seq }, 'installation did not stop at its generation record');
  strictEqual(installed.commits.length, through + 1, 'extra commits in the installed image');
  const generationCommit = installed.commits[through];
  ok(generationCommit && generationCommit.commit === through + 1, 'the generation commit is absent');
  deepStrictEqual(generationCommit.entries, [], 'installation wrote a book entry');
  deepStrictEqual(generationCommit.records.map(record => JSON.parse(record.text)), [{
    kind: 'generation', generation, counter: generation, copy: identity, intent: intent.intent,
    position: { at: seq, commit: through + 1, n: 0 },
  }], 'installation did not add exactly its generation record');

  strictEqual(opened.genesis, installed.genesis, 'opening changed the installed genesis');
  deepStrictEqual(opened.commits.slice(0, through + 1), installed.commits,
    'opening rewrote the installed physical prefix');
  deepStrictEqual(opened.head, { commit: through + 2, seq }, 'quiescent opening owes only its administrative commit');
  strictEqual(opened.commits.length, through + 2, 'extra commits in the administrative opening');
  const opening = opened.commits[through + 1];
  ok(opening && opening.commit === through + 2, 'the opening commit is absent');
  deepStrictEqual(opening.entries, [], 'quiescent opening wrote a book entry');
  deepStrictEqual(opening.records.map(record => {
    const { kind, generation, position } = JSON.parse(record.text);
    return { kind, generation, position };
  }), [{ kind: 'opening', generation, position: { at: seq, commit: through + 2, n: 0 } }],
  'opening did not add exactly its own record');

  const throughFresh = plan.freshReceipt;
  const after = actual.afterFreshReply;
  strictEqual(after.genesis, opened.genesis, 'replying to the fresh session changed genesis');
  deepStrictEqual(after.commits.slice(0, opened.head.commit), opened.commits,
    'replying to the fresh session rewrote its inherited prefix');
  requireReceipt(after.commits, throughFresh, generation, displacedToken);
  const freshPrefix = campaignPrefix(after.genesis, after.commits.slice(0, throughFresh));
  deepStrictEqual(actual.freshAnchor, {
    generation, commit: throughFresh, digest: digest('atra-zero:prefix', generation, throughFresh, freshPrefix),
  }, 'the fresh session reply did not have its own generation anchor');
}
