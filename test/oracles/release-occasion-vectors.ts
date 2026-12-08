// M1.20o, ruling #93: P8-L5/L6 additions, Part 8 §§7,9,45; Part 6 §§2,23;
// Part 11 §§7,8,21. Authority atra-rpg@dbfddaeab2b39e5bad4dfb7a403c760cc3b802b3.
// Synthetic projection of a durable run ledger, actual request packet bytes, and
// relative commit order. It does not implement the engine or the Part 6 renderer.
// A binding must seed the actual ledger, drive opening on the specified bundle,
// and observe actual requests, persisted run ends/grants and ordered commits;
// never reconstruct those from the expected result.
import { deepStrictEqual } from 'node:assert/strict';

type End = 'failed' | 'running' | 'interrupted' | 'committed';
export interface Run {
  readonly key: string; readonly number: number; readonly life: number;
  readonly cutoff: number; readonly release: string; readonly packet: string;
  readonly grant: string | null; readonly end: End; readonly why?: string;
}
export interface Fixture {
  readonly previous: string; readonly current: string;
  readonly life: number; readonly bookThrough: number;
  readonly runs: readonly Run[];
  readonly grants: readonly { key: string; number: number; id: string }[];
  readonly notices: readonly string[];
  readonly next: boolean;
  // An intentionally different scripted renderer per release, over the same
  // visible prefix. Values are UTF-8 byte strings, not parsed JSON equality.
  readonly prefix: Readonly<Record<string, string>>;
}
type Event = { readonly kind: 'correction' | 'wait-settled' | 'run-start' | 'next-end'; readonly phase: 2 | 3; readonly release: string };
export interface Observation {
  readonly opening: string; readonly runs: readonly Run[];
  readonly grants: Fixture['grants']; readonly notices: Fixture['notices'];
  readonly events: readonly Event[];
}
export type UnderTest = (fixture: Fixture) => Observation;
// Canonical opaque fixture key, not a prescription of Part 2's eventual key shape.
const key = '["finding","well"]';
const answerKey = '["prep","answer",19]';
const oldPacket = '{"visible":[17,100]}';
const newPacket = '{"visible":[17,100],"revision":2}';
const past = (number: number, why: string): Run => ({
  key, number, life: 1, cutoff: 100, release: 'r1', packet: oldPacket, grant: null, end: 'failed', why,
});
const f1 = past(1, 'timed out'), f2 = past(2, 'preparer died');
const running: Run = { key, number: 3, life: 2, cutoff: 100, release: 'r1', packet: oldPacket, grant: 'grant-3', end: 'running' };
const interrupted: Run = { ...running, end: 'interrupted' };
const grant = { key, number: 3, id: 'grant-3' };
const prefix = { 'r1:100': oldPacket, 'r2:100': newPacket, 'r1:180': '{"visible":[17,100,180]}', 'r2:180': '{"visible":[17,100,180],"revision":2}' };
const initial: Fixture = { previous: 'r1', current: 'r2', life: 3, bookThrough: 180,
  runs: [f1, f2, running], grants: [grant], notices: ['exhausted-2'], next: false, prefix };
const rerun: Run = { key, number: 3, life: 3, cutoff: 100, release: 'r2', packet: newPacket, grant: 'grant-3', end: 'running' };
const oldRetry: Run = { ...rerun, release: 'r1', packet: oldPacket };
const failedAnswer: Run = { key: answerKey, number: 1, life: 2, cutoff: 100, release: 'r1', packet: oldPacket, grant: null, end: 'failed', why: 'timed out' };
const answerRetry: Run = { key: answerKey, number: 2, life: 3, cutoff: 100, release: 'r2', packet: newPacket, grant: null, end: 'running' };
const dependencyRun: Run = { ...running, number: 1, grant: null };
const dependencyRetry: Run = { ...dependencyRun, life: 3, end: 'committed' };
export interface Case { readonly name: string; readonly fixture: Fixture; readonly expect: Observation }
export const cases: readonly Case[] = [
  { name: 'interrupted authorised finding with outstanding notice crosses release', fixture: initial,
    expect: { opening: 'r2', runs: [f1, f2, interrupted, rerun], grants: [grant], notices: ['exhausted-2'],
      events: [{ kind: 'correction', phase: 3, release: 'r2' }, { kind: 'run-start', phase: 3, release: 'r2' }] } },
  { name: 'same release retains exact bytes despite later play', fixture: { ...initial, current: 'r1' },
    expect: { opening: 'r1', runs: [f1, f2, interrupted, oldRetry], grants: [grant], notices: ['exhausted-2'],
      events: [{ kind: 'run-start', phase: 3, release: 'r1' }] } },
  { name: 'a changed release may render the same bytes', fixture: { ...initial, prefix: { ...prefix, 'r2:100': oldPacket } },
    expect: { opening: 'r2', runs: [f1, f2, interrupted, { ...rerun, packet: oldPacket }], grants: [grant], notices: ['exhausted-2'],
      events: [{ kind: 'correction', phase: 3, release: 'r2' }, { kind: 'run-start', phase: 3, release: 'r2' }] } },
  { name: 'completed failure advances the number across release without changing cutoff',
    fixture: { ...initial, runs: [failedAnswer], grants: [], notices: [] },
    expect: { opening: 'r2', runs: [failedAnswer, answerRetry], grants: [], notices: [],
      events: [{ kind: 'correction', phase: 3, release: 'r2' }, { kind: 'run-start', phase: 3, release: 'r2' }] } },
  { name: 'begun next and its wait and dependent run use old release',
    // A still-open search wait, not an exhausted finding (which cannot hold a next).
    // The restarted first run succeeds before that wait's deadline, settling it found.
    fixture: { ...initial, next: true, bookThrough: 100, runs: [dependencyRun], grants: [], notices: [] },
    expect: { opening: 'r1', runs: [{ ...dependencyRun, end: 'interrupted' }, dependencyRetry], grants: [], notices: [],
      events: [{ kind: 'run-start', phase: 2, release: 'r1' }, { kind: 'wait-settled', phase: 2, release: 'r1' }, { kind: 'next-end', phase: 2, release: 'r1' }] } },
];
// Reference derived from the durable fold, not from the worked expectations.
export const reference: UnderTest = fixture => {
  const first = fixture.runs[0]!, last = fixture.runs.at(-1)!;
  const opening = fixture.next ? fixture.previous : fixture.current;
  const history: Run[] = fixture.runs.map(r => r.end === 'running' ? { ...r, end: 'interrupted' } : r);
  const number = history.filter(r => r.end === 'failed').length + 1;
  const grant = fixture.grants.find(g => g.key === first.key && g.number === number)?.id ?? null;
  const packet = fixture.prefix[opening + ':' + first.cutoff]!;
  const phase = fixture.next ? 2 : 3;
  const events: Event[] = [];
  if (!fixture.next && opening !== fixture.previous) events.push({ kind: 'correction', phase: 3, release: opening });
  history.push({ key: first.key, number, life: fixture.life, cutoff: first.cutoff, release: opening,
    packet: opening === last.release ? last.packet : packet, grant, end: fixture.next ? 'committed' : 'running' });
  events.push({ kind: 'run-start', phase, release: opening });
  if (fixture.next) events.push({ kind: 'wait-settled', phase: 2, release: opening }, { kind: 'next-end', phase: 2, release: opening });
  return { opening, runs: history, grants: fixture.grants, notices: fixture.notices, events };
};
export function check(system: UnderTest): void {
  for (const c of cases) {
    const given = structuredClone(c.fixture);
    const actual = system(given);
    deepStrictEqual(given, c.fixture, c.name + ': mutated fixture');
    deepStrictEqual(actual, c.expect, c.name);
  }
}
