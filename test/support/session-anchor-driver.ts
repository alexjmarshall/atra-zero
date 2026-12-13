// Adapter bridge for M0.10c. Expectations live in the independent oracle.
import { ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canonicalJson } from '../../src/core/canonical.ts';
import { openEngine, type Life } from '../../src/core/engine-opening.ts';
import { admitGenesis, playSecrets } from '../../src/core/genesis.ts';
import { messageOperations, type MessageBook } from '../../src/core/messages.ts';
import { buildRelease } from '../../src/core/opening.ts';
import type { Item } from '../../src/core/order.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { copyPort, type OpenedGeneration } from '../../src/adapters/node/generations.ts';
import { playGenesis } from './play-genesis.ts';
import type { Event } from '../oracles/session-anchor-vectors.ts';
import { checkM1PhysicalPrefix, readStatePrefix } from '../oracles/m1-invariant-gate.ts';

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
    reconcile: () => o.reconcile(),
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
  checkM1PhysicalPrefix(await readStatePrefix(o.store));
  const answer = async (kind: 'first'|'resend'|'status'): Promise<Answer> => {
    const result = await (kind === 'status' ? desk.status(question) : desk.request(request));
    checkM1PhysicalPrefix(await readStatePrefix(o.store));
    event(kind, receiptCommit ?? 0);
    return result;
  };
  return { life, desk, answer };
}
