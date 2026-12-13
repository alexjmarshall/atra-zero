// M1.AMVo: P8-L2, a release the bundle lacks (Part 8 §§9, 13, 16, 44;
// Part 11 §§7–8, pin 3). Authority: atra-rpg@6469e18de03183f45d0d61e1d8ca97b1d8b93919.
// Independent, complete-case fixture; not a base scenario or a replacement for the damage forks.
import { deepStrictEqual, equal, ok } from 'node:assert/strict';

export const earlier = '11'.repeat(32);
export const missing = '22'.repeat(32);
export const current = '33'.repeat(32);
const campaign = 'p8-l2-release-missing';
const generation = 1;
const genesis = { confessional_key: '44'.repeat(32), seed: '55'.repeat(32) };
export interface RecordRow { kind: string; position: { commit: number; at: number; n: number }; [key: string]: unknown }
export interface Commit { commit: number; entries: readonly unknown[]; records: readonly RecordRow[] }
export const opening = (commit: number, life: number, release: string): Commit => ({
  commit, entries: [], records: [{ kind: 'opening', position: { commit, at: 0, n: 0 }, generation, life, release }],
});
// Two lawful administrative openings, no work begun or changed views. The earlier release and
// bundle's current release are both available; neither may substitute for the missing latest one.
export const initial: readonly Commit[] = [opening(1, 1, earlier), opening(2, 2, missing)];
// G4, for this ASCII/integer-only fixture. The report names the log instance and offset of its line.
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v !== null && typeof v === 'object') return `{${Object.entries(v).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`;
  return JSON.stringify(v);
}
const prefix = (commits: readonly Commit[]): string => [canonical({ genesis }), ...commits.map(canonical)].join('\n') + '\n';
const report = (commits: readonly Commit[], n: number): string => `p8-l2-log-1@${n === 0 ? 0 : Buffer.byteLength(prefix(commits.slice(0, n - 1)), 'utf8')}`;
export function missingReleaseNotice() {
  return { campaign, generation, kind: 'release-missing', cause: { report: report(initial, 2) }, release: missing };
}
export interface Bundle { current: string; carries: readonly string[] }
export interface Handle {
  readonly campaign: string;
  readonly generation: number;
  genesis(): string;
  read(): Commit[];
  report(commit: number): string;
  commit(commit: Commit): Promise<void>;
  // The binding observes these at the actual release-check, delivery and admission boundaries;
  // it must not reconstruct them from an error or the expected result.
  check(release: string): void;
  projection(): void;
  admission(): void;
  send(recipient: string, channel: 'outside-store' | 'ledger', body: unknown): void;
}
export type OpeningUnderTest = (store: Handle, bundle: Bundle) => Promise<{ refused?: string }>;
type Event = { kind: 'check'; release: string } | { kind: 'write'; commit: Commit } | { kind: 'projection' | 'admission' } | { kind: 'send'; recipient: string; channel: 'outside-store' | 'ledger'; body: unknown };

export async function checkReleaseMissing(open: OpeningUnderTest): Promise<void> {
  const commits = structuredClone(initial) as Commit[];
  const before = prefix(commits);
  const expected = missingReleaseNotice();
  let events: Event[] = [];
  const store: Handle = {
    campaign, generation, genesis: () => canonical(genesis), read: () => structuredClone(commits),
    report: (n) => report(commits, n),
    commit: async (c) => { events.push({ kind: 'write', commit: structuredClone(c) }); commits.push(structuredClone(c)); },
    check: (release) => { events.push({ kind: 'check', release }); },
    projection: () => { events.push({ kind: 'projection' }); },
    admission: () => { events.push({ kind: 'admission' }); },
    send: (recipient, channel, body) => { events.push({ kind: 'send', recipient, channel, body: structuredClone(body) }); },
  };
  const absent = { current, carries: [earlier, current] };
  for (let attempt = 1; attempt <= 2; attempt++) {
    events = [];
    const result = await open(store, absent);
    equal(result.refused, 'release-missing', `attempt ${attempt}: refusal`);
    equal(prefix(commits), before, `attempt ${attempt}: unchanged store bytes`);
    deepStrictEqual(events, [{ kind: 'send', recipient: 'steward', channel: 'outside-store', body: expected }], `attempt ${attempt}: only the steward's out-of-band notice; no check, write, projection or admission`);
  }
  events = [];
  const result = await open(store, { current, carries: [earlier, missing, current] });
  equal(result.refused, undefined, 'recovery: opening succeeds');
  equal(events[0]?.kind, 'check', 'recovery: checks precede publication and writes');
  const checks = events.filter((e) => e.kind === 'check');
  ok(checks.length > 0 && checks.every((e) => e.release === missing), 'recovery: checks under the latest opening release');
  equal(prefix(commits.slice(0, initial.length)), before, 'recovery: preserves the old prefix');
  const written = commits.slice(initial.length).flatMap((c) => c.records);
  ok(written.some((r) => r.kind === 'opening'), 'recovery: an opening is committed');
  ok(!written.some((r) => r.kind === 'notice raised' || r.kind === 'notice acknowledged'), 'recovery: no record of the out-of-band notice');
  ok(!events.some((e) => e.kind === 'send'), 'recovery: no more notice on this otherwise quiet fixture');
  // Deliberately no assertion about the new opening's release: M1.20 owns that decision.
}
