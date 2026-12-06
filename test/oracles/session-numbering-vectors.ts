// M1.AMPo: Part 8 §§5, 9, 10, 36, Part 5 knowledge:session.
// The session number belongs to the world, not to the transport, restore
// counter, wall clock or any discarded tail. Bind this to the actual store
// and chosen checked copy; the general restore protocol is tested separately
// by M1.18od (restore-vectors.ts).
import { framed, type Copy } from './restore-vectors.ts';
import { text, type Commit } from './opening-damage-vectors.ts';

const A = { token: 'numbering-first-session-01', players: ['lienhart', 'barbara'] };
const B = { token: 'numbering-later-session-02', players: ['lienhart'] };
const C = { token: 'numbering-restored-session-03', players: ['barbara'] };
const D = { token: 'numbering-after-restore-restart-04', players: ['barbara', 'lienhart'] };
type Request = { readonly token: string; readonly players: readonly string[] };
type Action = { readonly do: 'session'; readonly request: Request } | { readonly do: 'restart' } | { readonly do: 'restore-first-copy' };
/** From a fresh campaign with registered player characters for both players.
 * Send session requests as the steward; await each successful B12 and checked
 * copy. Restart means destroy the engine instance and open the same store.
 * Restore the first session's actual checked copy, not a fresh current copy.
 * Use fresh tokens and the new generation for requests after restore. */
export const numberingSchedule: readonly Action[] = [
  { do: 'session', request: A }, { do: 'restart' }, { do: 'session', request: B },
  { do: 'restore-first-copy' }, { do: 'session', request: C }, { do: 'restart' },
  { do: 'session', request: D },
];
export interface NumberingOutcome {
  readonly genesis: string;
  /** Actual platform copy chosen by the restore. */
  readonly chosen: Copy;
  /** Each snapshot is the complete durable store after that action, read from
   * the store port (not a reconstructed list of sessions or the engine's reply). */
  readonly snapshots: readonly (readonly Commit[])[];
}
export type NumberingUnderTest = (schedule: readonly Action[]) => Promise<NumberingOutcome>;
const histories = [[A], [A], [A, B], [A], [A, C], [A, C], [A, C, D]];
const same = (a: unknown, b: unknown): boolean => text(a) === text(b);
function generation(commits: readonly Commit[]): number {
  const gs = commits.flatMap(c => c.records.filter(r => r.kind === 'generation'));
  return gs.length ? Number(gs.at(-1)?.generation) : 1;
}
function sessions(commits: readonly Commit[]) {
  return commits.flatMap(c => c.entries.flatMap(e => {
    const payload = e.payload as { what?: string; fields?: { session?: number; players?: readonly string[] } } | undefined;
    return e.kind === 'world' && payload?.what === 'session'
      ? [{ token: e.request, number: payload.fields?.session, players: payload.fields?.players, commit: c, seq: e.seq }]
      : [];
  }));
}
export function auditNumbering(outcome: NumberingOutcome): string[] {
  const bad: string[] = [];
  if (outcome.snapshots.length !== numberingSchedule.length) return ['one actual store snapshot required after each action'];
  const [first, restarted, second, restored, after, restartedAgain, final] = outcome.snapshots;
  for (const [i, store] of outcome.snapshots.entries()) {
    const expected = histories[i]!;
    const actual = sessions(store);
    if (!same(actual.map(({ token, number, players }) => ({ token, number, players })),
      expected.map((q, j) => ({ token: q.token, number: j + 1, players: q.players })))) bad.push('wrong session history after action ' + i);
    for (const q of actual) {
      const ads = q.commit.records.filter(r => r.kind === 'admission' && r.token === q.token && r.operation === 'session');
      const rcs = q.commit.records.filter(r => r.kind === 'receipt' && r.token === q.token && r.answer === 'wrote');
      if (ads.length !== 1 || rcs.length !== 1 || !same(ads[0]?.request, { players: q.players }) ||
          !same(rcs[0]?.batches, [q.seq]) || ads[0]?.generation !== rcs[0]?.generation) bad.push('B12 admission/receipt mismatch for ' + q.token);
    }
  }
  // The first session's checked copy really is its B12 prefix, not the
  // later world, not just the right number in a fabricated projection.
  const firstSession = sessions(first!)[0];
  if (!firstSession) return [...bad, 'no first session to restore'];
  const position = firstSession.commit.commit;
  const prefix = first!.slice(0, position);
  const copy = outcome.chosen;
  if (copy.generation !== generation(first!) || copy.position !== position || !same(copy.commits, prefix) ||
      copy.identity !== framed('copy', copy.generation, outcome.genesis, prefix)) bad.push('chosen copy is not the first B12 prefix');
  const copyRecord = first!.flatMap(c => c.records).find(r => r.kind === 'copy' && r.copy === copy.identity);
  if (!copyRecord || (copyRecord.holds as { commit?: number } | undefined)?.commit !== position) bad.push('chosen copy lacks its durable record at B12');
  if (!same(restored!.slice(0, position), prefix)) bad.push('restore did not install the chosen prefix');
  const g = generation(first!);
  const nextG = generation(restored!);
  if (generation(restarted!) !== g || generation(second!) !== g || !(nextG > g) ||
      generation(after!) !== nextG || generation(restartedAgain!) !== nextG || generation(final!) !== nextG) bad.push('restart or restore generation wrong');
  for (const [before, later, name] of [[first!, restarted!, 'first restart'], [restarted!, second!, 'second session'], [restored!, after!, 'restored session'], [after!, restartedAgain!, 'restored restart'], [restartedAgain!, final!, 'final session']] as const) {
    if (!same(later.slice(0, before.length), before)) bad.push(name + ' rewrote durable history');
  }
  return bad;
}
