// Adapter bridge for M0.10c. Expectations live in the independent oracle.
import { ok } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { canonicalJson } from '../../src/core/canonical.ts';
import { openEngine, type Life } from '../../src/core/engine-opening.ts';
import { admitGenesis, playSecrets } from '../../src/core/genesis.ts';
import { messageOperations, type MessageBook } from '../../src/core/messages.ts';
import { buildRelease } from '../../src/core/opening.ts';
import type { Item } from '../../src/core/order.ts';
import type { Head, StoredCommit } from '../../src/core/ports/store.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { copyPort, type OpenedGeneration } from '../../src/adapters/node/generations.ts';
import { playGenesis } from './play-genesis.ts';
import type { Event } from '../oracles/session-anchor-vectors.ts';
import { administrativeOpening, checkOpeningPrefix } from '../oracles/durability-invariants.ts';
import { checkM1PhysicalPrefix, readStatePrefix } from '../oracles/m1-invariant-gate.ts';
import { checkHeld } from '../oracles/m1-run-invariants.ts';
import { heldBy } from './held-state.ts';

export const genesis = playGenesis('a73-session-oracle');
export const token = 'a73-session-00000001';
const sender: Sender = { party: 'steward', campaign: 'a73-session' };
export const request = { sender, generation: 1, token, operation: 'session', payload: canonicalJson({ players: ['lienhart'] }) };
export const question = { sender, generation: 1, token };
const written = '2026-12-08T12:00:00Z';
const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const release = 'ab'.repeat(32);

export function deferred(): { promise: Promise<void>; release: () => void } {
  let release!: () => void;
  const promise = new Promise<void>(r => { release = r; });
  return { promise, release };
}

export async function turns(): Promise<void> {
  for (let i=0;i<20;i++) await new Promise<void>(r => setImmediate(r));
}

/** What phase 2 owes here: the copy of a session written before and not yet copied (Part 8 §§9, 10). Its identity is worked
 * from the stored bytes and Node's own SHA-256, as the oracle's check of the disk is, never by the engine. */
function owedCopy(before: readonly StoredCommit[]): StoredCommit[] {
  const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
  const at = before.findIndex(c => c.entries.some(e => JSON.parse(e.text).payload?.what === 'session'));
  if (at < 0 || before.some(c => c.records.some(r => JSON.parse(r.text).kind === 'copy'))) return [];
  const prefix = before.slice(0, at + 1), end = prefix[at]!.commit;
  const seq = (commits: readonly StoredCommit[]): number => commits.reduce((n, c) => n + c.entries.length, 0);
  const bytes = '{"genesis":' + genesis + '}\n' + prefix.map(c => '{"commit":' + c.commit + ',"entries":[' + c.entries.map(e => e.text).join(',') +
    '],"records":[' + c.records.map(r => r.text).join(',') + ']}\n').join('');
  const copy = sha(JSON.stringify(['atra-zero:copy', 1, end]) + '\n' + bytes);
  const receipt = prefix[at]!.records.map(r => JSON.parse(r.text)).find(r => r.kind === 'receipt' && r.token === token);
  const commit = before.length + 2;
  const text = canonicalJson({ kind: 'copy', generation: 1, copy, session: 1, holds: receipt.position, position: { commit, at: seq(before), n: 0 } });
  return [{ commit, entries: [], records: [{ text }], row: { text: canonicalJson({ commit, entries: [], records: [sha(text)] }) } }];
}

export async function engine(o: OpenedGeneration, emit: (e: Event) => void, beforeAnchor: () => Promise<void>, recoveredCommit?: number) {
  const clock = new FakeClock(Date.parse(written));
  let sessions = recoveredCommit === undefined ? 0 : 1;
  let receiptCommit = recoveredCommit;
  const event = (kind: Event['kind'], commit: number): void => emit({ kind, commit, anchor: o.journal.latestAnchor(o.generation)?.commit ?? null });
  const book: MessageBook = {
    playerOf: () => undefined, hasCharacter: p => p === 'lienhart', pendingStop: () => undefined,
    now: () => ({ fiction: { day: '1495-09-16', minute: 600 }, scene: null }),
    sessions: () => sessions, entry: () => undefined,
    asAt: () => ({ reader: { role: 'steward' }, options: {} }),
  };
  let life: Life<Item> | undefined;
  const desk = new RequestDesk({
    writer: { request: async (decide, occasion) => {
      const result = await life!.request(decide, occasion);
      if (result.entries.some(e => {
        const entry = JSON.parse(e.text);
        return entry.kind === 'world' && entry.payload?.what === 'session';
      })) sessions++;
      return result;
    } },
    generation: () => o.generation, superseded: () => o.superseded(),
    operations: messageOperations({ schemas, book, written: () => written }),
  });
  const built = buildRelease(schemas, { characterOf: () => undefined, readerOf: () => ({ role: 'steward' }), readOptions: () => ({}) });
  // This driver is outside `Harness`, so it takes its openings and held state to the hook's checks itself (M1 done line,
  // 1(a)): the store's head as the engine passes each phase, read when the engine reports it.
  const before = (await readStatePrefix(o.store)).commits;
  const heads: { checked?: Promise<Head>; rebuilt?: Promise<Head>; ended?: Promise<Head> } = {};
  life = await openEngine<Item>({
    store: o.store, schemas, secrets: playSecrets(genesis), clock,
    wakeUps: { arm: at => clock.arm(at), disarm: () => clock.disarm(), onWake: () => {} },
    bundle: { current: release, release: id => id === release ? built : undefined },
    owed: { changesViews: () => false }, campaign: sender.campaign, written: () => written,
    admitGenesis: record => void admitGenesis(record), correction: () => { throw Error('unexpected correction'); },
    source: () => 1,
    damaged: { generation: o.generation, report: n => 'a73@'+n, send: n => { throw Error(JSON.stringify(n)); } },
    requests: {
      seed(state) {
        if (recoveredCommit !== undefined) event('seed', recoveredCommit);
        desk.seed(state);
      },
      observe(w) {
        if (w.records.some(r => { const v=JSON.parse(r.text); return v.kind==='receipt' && v.token===token; })) {
          event('observe', w.commit);
        }
        desk.observe(w);
      },
    },
    reconcile: () => { heads.checked = o.store.head(); return o.reconcile(); },
    onPhase: phase => { heads[phase === 2 ? 'rebuilt' : 'ended'] = o.store.head(); },
    anchor: async commit => {
      const [stored] = await o.store.commits(commit, commit);
      ok(stored?.records.some(r => { const v=JSON.parse(r.text); return v.kind==='receipt' && v.token===token; }), 'anchor called for durable session receipt');
      // The session is durable even if this process dies before its anchor.
      checkM1PhysicalPrefix(await readStatePrefix(o.store));
      receiptCommit = commit;
      event('session',commit);
      await beforeAnchor();
      await o.anchorSession(commit);
      event('anchor',commit);
    },
    copy: async session => {
      event('copy',session.commit);
      return copyPort(o)(session);
    },
  });
  const held = heldBy(() => life!);
  const checkBook = async (): Promise<readonly StoredCommit[]> => {
    const point = await readStatePrefix(o.store);
    checkM1PhysicalPrefix(point);
    checkHeld(held, point.commits);
    return point.commits;
  };
  const opened = await checkBook();
  const at = async (head: Promise<Head> | undefined): Promise<readonly StoredCommit[]> => {
    ok(head, 'P8-I2: an opening phase the engine never reported');
    return opened.slice(0, (await head).commit);
  };
  const owed = owedCopy(before);
  checkOpeningPrefix({ before, beforeCheck: await at(heads.checked), attemptedBeforeCheck: [], phase1: await at(heads.rebuilt), phase2: await at(heads.ended) },
    { whole: true, administrative: administrativeOpening(before, release), owed, administrativePresent: true, owedWritten: owed.length, phase2Complete: true });
  const answer = async (kind: 'first'|'resend'|'status'): Promise<Answer> => {
    const result = await (kind === 'status' ? desk.status(question) : desk.request(request));
    await checkBook();
    event(kind, receiptCommit ?? 0);
    return result;
  };
  return { life, desk, answer };
}
