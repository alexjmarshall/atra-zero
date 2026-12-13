// P7-I11 / P8-I3. Part 1 §13, Part 7 §7, Part 8 §§4–5, 9–10, 15.
// The probe is supplied by the conformance binding, never by the checker.
// Expectations are authored from the script/specification, not captured from a clean run.
import { deepStrictEqual } from 'node:assert/strict';
import { InvariantFailure } from './book-invariants.ts';
import type { StoredEntry } from '../../src/core/ports/store.ts';

type Fields = Readonly<Record<string, unknown>>;
export interface WorldInput {
  readonly genesis: string;
  readonly release: string;
  readonly entries: readonly StoredEntry[];
}
export interface RebuildInput extends WorldInput {
  readonly ledger: readonly Fields[];
}
export interface RebuildProbe {
  // Must construct a fresh view instance on each call. A ledger argument is deliberately
  // made available on one path to expose accidental dependence.
  world(input: WorldInput | RebuildInput): unknown;
  operational(input: RebuildInput): unknown;
  released(input: WorldInput & { readonly reader: Fields; readonly releases: readonly Fields[] }): unknown;
  reply(input: WorldInput & { readonly receipt: Fields }, token: string): unknown;
}
export interface RebuildObligations {
  readonly world: unknown;
  readonly operational: unknown;
  readonly released: Readonly<Record<string, unknown>>;
  readonly replies: Readonly<Record<string, unknown>>;
  readonly modelDeliveries: readonly unknown[];
  // Values unique to ledger-only fields in the fixture; not names of legitimate book fields.
  readonly ledgerCanaries: readonly string[];
}
export interface HeldRebuild {
  readonly world: unknown;
  readonly operational: unknown;
  readonly released: Readonly<Record<string, unknown>>;
  readonly replies: Readonly<Record<string, unknown>>;
  readonly modelDeliveries: readonly unknown[];
}

function equal(actual: unknown, expected: unknown, id: string, label: string): void {
  try { deepStrictEqual(actual, expected); }
  catch { throw new InvariantFailure(id, label); }
}
function requireThat(condition: unknown, id: string, detail: string): asserts condition {
  if (!condition) throw new InvariantFailure(id, detail);
}
function readerKey(reader: unknown): string {
  requireThat(reader !== null && typeof reader === 'object', 'P8-I3', 'missing release reader');
  const r = reader as Fields;
  requireThat(typeof r.party === 'string' && (r.party !== 'table' || typeof r.player === 'string'), 'P8-I3', 'invalid release reader');
  return JSON.stringify([r.party, r.player ?? null]);
}
function releasePosition(record: Fields): { commit: number; at: number; n: number } {
  const p = record.position as Fields | undefined;
  requireThat(p !== undefined && p !== null && Number.isSafeInteger(p.commit) && Number(p.commit) >= 1 &&
    Number.isSafeInteger(p.at) && Number(p.at) >= 0 && Number.isSafeInteger(p.n) && Number(p.n) >= 0,
    'P8-I3', 'missing or invalid release position');
  return p as unknown as { commit: number; at: number; n: number };
}
/** Stable obligation key: reader identity and exact ledger position, across streams. */
export function releaseKey(record: Fields): string {
  const p = releasePosition(record);
  return JSON.stringify([readerKey(record.reader), p.commit, p.n]);
}
function noLedger(value: unknown, canaries: readonly string[]): void {
  if (typeof value === 'string') {
    requireThat(!canaries.some(x => value.includes(x)), 'P8-I3', 'ledger-only value in model delivery');
  } else if (value !== null && typeof value === 'object') {
    const f = value as Fields;
    requireThat(!((Object.hasOwn(f, 'position') || ['token', 'deadline', 'run', 'reader', 'withheld', 'digest', 'generation', 'receipt', 'notice', 'copy'].some(k => Object.hasOwn(f,k))) && typeof f.kind === 'string' &&
      ['admission', 'receipt', 'wait opened', 'wait settled', 'run started', 'run ended',
        'occasion closed', 'release granted', 'release used', 'released', 'notice raised',
        'notice acknowledged', 'opening', 'copy', 'generation'].includes(f.kind)), 'P8-I3', 'ledger record in model delivery');
    for (const [key, item] of Object.entries(f)) { noLedger(key, canaries); noLedger(item, canaries); }
  }
}

/** The ledger separation part of the rebuild invariant also applies to real
 * model-facing sends when no full held-view probe is available. */
export function checkModelDeliveries(deliveries: readonly unknown[], canaries: readonly string[] = []): void {
  requireThat(canaries.every(x => x.length > 0), 'P8-I3', 'empty ledger canary');
  for (const delivery of deliveries) noLedger(delivery, canaries);
}

/** At each scripted observation, including after a restart. Compare the held views,
 * fresh views with and without ledger, the operational/disclosure folds, and every
 * answered token. An independent obligation is required even if two bad views agree. */
export function checkRebuild(input: RebuildInput, held: HeldRebuild, probe: RebuildProbe, expected: RebuildObligations): void {
  const { genesis, release, entries } = input;
  const bare = { genesis, release, entries };
  requireThat(expected.world !== undefined && expected.operational !== undefined && expected.released !== undefined,
    'P7-I11', 'missing independent view obligation');
  equal(held.world, expected.world, 'P7-I11', 'held world differs from independent expectation');
  equal(probe.world(structuredClone(bare)), expected.world, 'P7-I11', 'world rebuilt from book alone differs');
  equal(probe.world(structuredClone(input)), expected.world, 'P8-I3', 'world rebuilt with ledger differs');
  equal(held.operational, expected.operational, 'P7-I11', 'held operational state differs');
  equal(probe.operational(structuredClone(input)), expected.operational, 'P7-I11', 'rebuilt operational state differs');
  const releases = input.ledger.filter(x => x.kind === 'released');
  const keys = releases.map(releaseKey);
  requireThat(new Set(keys).size === keys.length, 'P8-I3', 'duplicate release position');
  equal(Object.keys(expected.released).sort(), [...keys].sort(), 'P8-I3', 'missing or extraneous release obligation');
  equal(held.released, expected.released, 'P8-I3', 'held released projection differs');
  for (let i = 0; i < releases.length; i++) {
    const record = releases[i]!;
    const position = releasePosition(record);
    const reader = record.reader as Fields;
    const own = releases.slice(0, i + 1).filter(x => readerKey(x.reader) === readerKey(reader));
    const historical = { ...bare, entries: entries.filter(e => e.seq <= position.at), reader, releases: own };
    equal(probe.released(structuredClone(historical)), expected.released[releaseKey(record)],
      'P8-I3', 'rebuilt released projection differs at ' + releaseKey(record));
  }
  const receiptTokens = input.ledger.filter(x => x.kind === 'receipt').map(x => x.token).sort();
  equal(Object.keys(expected.replies).sort(), receiptTokens, 'P8-I3', 'missing or extraneous receipt obligation');
  equal(held.replies, expected.replies, 'P8-I3', 'held replies differ');
  for (const [token, reply] of Object.entries(expected.replies)) {
    const receipt = input.ledger.find(x => x.kind === 'receipt' && x.token === token)!;
    equal(probe.reply(structuredClone({ ...bare, receipt }), token), reply, 'P8-I3', 'reply rebuilt from its receipt differs: ' + token);
  }
  checkModelDeliveries(held.modelDeliveries, expected.ledgerCanaries);
  equal(held.modelDeliveries, expected.modelDeliveries, 'P8-I3', 'model delivery differs from independent expectation');
}

/** M1 operational fold: only identities, not the full legality checker (P8-I5).
 * The ledger's requests/waits/runs are not world facts. Input is an already lawful
 * prefix; the full fold validates its transitions separately. */
export function operationalIdentities(ledger: readonly Fields[]): { requests: string[]; waits: string[]; runs: unknown[] } {
  const requests = new Set<string>(), waits = new Set<string>();
  const runs = new Map<string, unknown>();
  for (const r of ledger) {
    switch (r.kind) {
      case 'admission': requests.add(String(r.token)); break;
      case 'receipt': requests.delete(String(r.token)); break;
      case 'wait opened': waits.add(String(r.token)); break;
      case 'wait settled': waits.delete(String(r.token)); break;
      case 'run started': case 'run ended': {
        const run = r.run as Fields;
        const identity = JSON.stringify([run.generation, run.key, run.n, run.life]);
        if (r.kind === 'run started') runs.set(identity, run);
        else runs.delete(identity);
        break;
      }
    }
  }
  return { requests: [...requests].sort(), waits: [...waits].sort(),
    runs: [...runs.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, value]) => value) };
}
