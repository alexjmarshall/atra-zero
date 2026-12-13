import { describe, it } from 'node:test';
import { throws } from 'node:assert/strict';
import { check, reference, type UnderTest, type Run } from './release-occasion-vectors.ts';

const changeLast = (f: (r: Run) => Run): UnderTest => fixture => {
  const r = reference(fixture);
  return { ...r, runs: [...r.runs.slice(0, -1), f(r.runs.at(-1)!)] };
};
const mutate = (f: (r: ReturnType<UnderTest>) => ReturnType<UnderTest>): UnderTest => fixture => f(reference(fixture));
const broken: readonly [string, UnderTest, string][] = [
  ['changes the key', changeLast(r => ({ ...r, key: 'wrong' })), 'interrupted authorised'],
  ['counts interruption as failure', changeLast(r => ({ ...r, number: r.number + 1 })), 'interrupted authorised'],
  ['forgets completed failure history', mutate(r => ({ ...r, runs: r.runs.slice(1) })), 'interrupted authorised'],
  ['changes a completed failure reason', mutate(r => ({ ...r, runs: r.runs.map((x, i) => i === 0 ? { ...x, why: 'wrong' } : x) })), 'interrupted authorised'],
  ['moves cutoff to current book head', changeLast(r => ({ ...r, cutoff: 180 })), 'interrupted authorised'],
  ['includes play after cutoff', changeLast(r => ({ ...r, packet: r.packet + '180' })), 'interrupted authorised'],
  ['forgets steward grant', changeLast(r => ({ ...r, grant: null })), 'interrupted authorised'],
  ['consumes a fresh grant on retry', mutate(r => ({ ...r, grants: [...r.grants, { key: 'wrong', number: 3, id: 'fresh' }] })), 'interrupted authorised'],
  ['acknowledges notice on opening', mutate(r => ({ ...r, notices: [] })), 'interrupted authorised'],
  ['forces stale packet on changed renderer', fixture => {
    const r = reference(fixture);
    return { ...r, runs: [...r.runs.slice(0, -1), { ...r.runs.at(-1)!, packet: fixture.runs.at(-1)!.packet }] };
  }, 'interrupted authorised'],
  ['changes bytes on same release only', fixture => {
    const r = reference(fixture);
    return fixture.current !== fixture.previous ? r : { ...r, runs: [...r.runs.slice(0, -1), { ...r.runs.at(-1)!, packet: r.runs.at(-1)!.packet + ' ' }] };
  }, 'same release retains'],
  ['forces different bytes even if renderer unchanged', fixture => {
    const r = reference(fixture);
    return fixture.current !== fixture.previous && r.runs.at(-1)!.packet === fixture.runs.at(-1)!.packet
      ? { ...r, runs: [...r.runs.slice(0, -1), { ...r.runs.at(-1)!, packet: 'different' }] } : r;
  }, 'may render the same'],
  ['starts occasion before correction', mutate(r => ({ ...r, events: [...r.events].reverse() })), 'interrupted authorised'],
  ['uses the new release for a begun next dependency', fixture => {
    const r = reference(fixture);
    return fixture.next ? { ...r, events: r.events.map(e => e.kind === 'run-start' ? { ...e, release: fixture.current } : e) } : r;
  }, 'begun next'],
  ['settles dependent wait under new release', fixture => {
    const r = reference(fixture);
    return fixture.next ? { ...r, events: r.events.map(e => e.kind === 'wait-settled' ? { ...e, release: fixture.current } : e) } : r;
  }, 'begun next'],
  ['does not advance after completed failure', fixture => {
    const r = reference(fixture);
    return fixture.runs.at(-1)!.end === 'failed' ? { ...r, runs: [...r.runs.slice(0, -1), { ...r.runs.at(-1)!, number: 1 }] } : r;
  }, 'completed failure advances'],
];
describe('M1.20o release transition, packets and dependencies', () => {
  it('reference matches all worked cases', () => check(reference));
  for (const [name, system, where] of broken) it('rejects ' + name, () =>
    throws(() => check(system), (e: Error) => e.message.includes(where)));
});
