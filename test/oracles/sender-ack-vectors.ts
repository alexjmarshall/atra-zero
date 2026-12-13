// M1.AMXo — Part 8 §§5,6,10,11 B20,42; rulings #85 and #86.
// Independently derived from the adopted specification at a0745d9, not from the
// engine. Use actual durable ledger receipts, raw wire bytes and persisted items;
// never reconstruct observed fields from these expectations.
import { readFileSync } from 'node:fs';
import type { SchemaBundle } from '../../src/core/schema.ts';
import { canonical, shared } from './written-ack-vectors.ts';

export const PIN = 'a0745d9268cc834509c6ae450bc3d3e5978f245c';
export const pinned = JSON.parse(readFileSync(new URL('./sender-ack-schemas.json', import.meta.url), 'utf8')) as {
  source: { repository: string; commit: string; base: string; previous: string };
  schemas: Record<string, unknown>;
};
export const senderAckBundle: SchemaBundle = {
  source: { repository: pinned.source.repository, commit: PIN },
  schemas: { ...shared.schemas, ...pinned.schemas },
};
export interface Position { readonly commit: number; readonly at: number; readonly n: number }
export interface Fault { readonly code: string; readonly path: string; readonly stands_if: string }
interface CommonReceipt {
  readonly kind: 'receipt'; readonly token: string; readonly generation: number;
  readonly position: Position; readonly as_of: number;
}
export type LedgerReceipt = CommonReceipt & (
  | { readonly answer: 'refused'; readonly reply: { readonly refused: readonly Fault[] } }
  | { readonly answer: 'operational'; readonly reply: { readonly done: 'granted' | 'acknowledged' }; readonly records: readonly Position[] }
);
export type SenderAck = { readonly token: string; readonly generation: number } & (
  | { readonly answer: 'refused'; readonly refused: readonly Fault[] }
  | { readonly answer: 'operational'; readonly done: 'granted' | 'acknowledged' }
);
export type Sender = { readonly party: 'relay' | 'steward'; readonly campaign: string; readonly player?: string };
export type Operation = 'message' | 'aside' | 'correction' | 'session' | 'close' | 'release' | 'acknowledgement';
export interface ItemIdentity {
  readonly sender: Sender; readonly token: string; readonly generation: number;
  readonly seq: number; readonly operation: Operation; readonly payload: Readonly<Record<string, unknown>>;
}
export interface Observation {
  readonly receipt: LedgerReceipt;
  // The bytes actually sent on the wire, including a response lost in transit.
  readonly first: Delivery;
  readonly resends: readonly Delivery[];
  readonly status: readonly Delivery[];
  readonly restoredStatus: readonly Delivery[];
  // Negative controls: fresh old-generation resend, foreign current-generation
  // resend, foreign status, mismatched operation/digest, denied credential.
  readonly rejected: readonly Rejected[];
  // Real stored value; item identity and acknowledgement must be committed together.
  readonly device: { readonly item: unknown; readonly writes: readonly unknown[]; readonly shown: 'refused' | 'taken' | 'pending' };
}
export interface Delivery {
  readonly to: Sender; readonly bytes: string; readonly afterCommit: number;
  readonly generation: number; readonly writes: number;
}
export type Rejection = 'generation-changed' | 'token-foreign' | 'token-mismatch' | 'unknown' | 'denied';
export interface Rejected {
  readonly kind: Rejection; readonly bytes?: string; readonly writes: number;
  readonly itemChanged: boolean;
}

/** The sender's answer, from the durable receipt alone. Fault objects are retained
 * whole and in order; the receipt's schema independently excludes extra fields. */
export function deriveSenderAck(r: LedgerReceipt): SenderAck {
  const common = { token: r.token, generation: r.generation };
  if (r.answer === 'refused') return { ...common, answer: 'refused', refused: r.reply.refused };
  if (r.answer === 'operational') return { ...common, answer: 'operational', done: r.reply.done };
  throw new Error('not a refused or operational receipt');
}
export const bytes = (r: LedgerReceipt): string => canonical(deriveSenderAck(r));
const same = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);

/** Binding predicate, not just a schema check: token/generation equality and
 * operation-specific result are semantic requirements (Part 8 §6). */
export function auditKept(item: ItemIdentity, kept: unknown, expected: SenderAck): string[] {
  const bad: string[] = [];
  if (expected.token !== item.token || expected.generation !== item.generation) bad.push('wrong item token or admission generation');
  if (expected.answer === 'operational' && (item.sender.party !== 'steward' ||
      (item.operation === 'release' ? expected.done !== 'granted' :
       item.operation === 'acknowledgement' ? expected.done !== 'acknowledged' : true))) bad.push('wrong operation or sender for operational settlement');
  const state = expected.answer === 'refused' ? 'refused' : 'taken';
  if (!same(kept, { ...item, state, receipt: expected })) bad.push('device did not keep precisely its own item and acknowledgement');
  return bad;
}

/** A real adapter supplies observations of its actual receipt, wire and storage;
 * the controls must include advanced-store replay and an inherited receipt after
 * restore, not just repeat the first response. B20 ledger composition and target
 * checks remain in the request/steward oracles; this is the sender boundary. */
export function auditSettlement(item: ItemIdentity, expected: SenderAck, o: Observation): string[] {
  const bad: string[] = [];
  const want = canonical(expected);
  if (!same(deriveSenderAck(o.receipt), expected)) bad.push('ledger receipt disagrees with independently expected answer');
  if (o.receipt.token !== item.token || o.receipt.generation !== item.generation) bad.push('receipt not bound to item');
  const check = (label: string, d: Delivery, restored: boolean, first: boolean) => {
    if (!same(d.to, item.sender)) bad.push(label + ': reply to wrong credential');
    if (d.bytes !== want) bad.push(label + ': not exact canonical acknowledgement');
    if (d.afterCommit < o.receipt.position.commit) bad.push(label + ': reply before durable receipt');
    if (!first && d.writes !== 0) bad.push(label + ': replay/status wrote again');
    if (restored ? d.generation <= item.generation : d.generation !== item.generation) bad.push(label + ': wrong store generation');
  };
  check('first', o.first, false, true);
  if (o.first.writes !== 1) bad.push('B20 first answer not one durable commit');
  for (const [label, ds, restored] of [['resend', o.resends, false], ['status', o.status, false], ['restored status', o.restoredStatus, true]] as const) {
    if (!ds.length) bad.push(label + ': no control observed');
    ds.forEach(d => check(label, d, restored, false));
  }
  if (!o.resends.some(d => d.afterCommit > o.receipt.position.commit) || !o.status.some(d => d.afterCommit > o.receipt.position.commit)) bad.push('no intervening store advance');
  for (const kind of ['generation-changed','token-foreign','token-mismatch','unknown','denied'] as const) {
    const found = o.rejected.filter(r => r.kind === kind);
    if (!found.length) bad.push('missing rejection control ' + kind);
    for (const r of found) if (r.bytes !== undefined || r.writes !== 0 || r.itemChanged) bad.push('disclosing or settling transport rejection ' + kind);
  }
  bad.push(...auditKept(item, o.device.item, expected));
  if (o.device.shown !== (expected.answer === 'refused' ? 'refused' : 'taken')) bad.push('settlement must be final immediately, without projection events');
  if (o.device.writes.length !== 1 || !same(o.device.writes[0], o.device.item)) bad.push('final acknowledgement and item not one durable device write');
  return bad;
}
