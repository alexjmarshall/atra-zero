// P8-L6's preparer occasions and ruling #22's confirmations and acknowledgements, run against a small reference
// written from Part 8, sections 7 to 9, and against broken copies of it, each of which some case must catch.
// M1.15 and M1.16 bind their engine to `check`.
import { rejects, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { cases, check, type Kind, type Outcome, type OccasionsUnderTest, type Run, type Step } from './occasions-vectors.ts';

interface Faults {
  /** An interrupted run counted as failed (X5). */
  readonly interruptedCounts?: boolean;
  /** Completed failures counted in memory, so an opening starts them again (X4). */
  readonly failuresInMemory?: boolean;
  /** A late submission from an interrupted run accepted (X12). */
  readonly lateAccepted?: boolean;
  /** The fifth refusal's receipt committed apart from its run's failure (X17). */
  readonly splitFifth?: boolean;
  /** A resent refused submission counted again. */
  readonly resendCounts?: boolean;
  /** A death delivered with its run's deadline taken before the deadline. */
  readonly deathBeforeDeadline?: boolean;
  /** A death confirmation failing whatever run is running. */
  readonly deathAnyRun?: boolean;
  /** Lost connectivity taken as the preparer's death. */
  readonly disconnectFails?: boolean;
  /** A release granted whenever asked. */
  readonly releaseAlways?: boolean;
  /** An interrupted run of an authorised number needing a new release. */
  readonly rerunNeedsRelease?: boolean;
  /** A release's exact resend judged afresh, as if its token were new. */
  readonly releaseResendJudged?: boolean;
  /** A granted release's exact resend, after its number failed, granting the next number. */
  readonly releaseResendRegrants?: boolean;
  /** A later run's cutoff moved to where play has reached. */
  readonly cutoffMoves?: boolean;
  /** The first run's cutoff taken from where play has reached, not from the batch that made the occasion owed. */
  readonly firstCutoffFromPlay?: boolean;
  /** A lost request taken as a failed attempt. */
  readonly lostFails?: boolean;
  /** An acknowledgement's resend writing a record. */
  readonly ackResendWrites?: boolean;
  /** A second acknowledgement, with its own token, ignored. */
  readonly secondAckIgnored?: boolean;
  /** An empty commit without its notice. */
  readonly emptyWithoutNotice?: boolean;
}

const tokenOf = (s: Step): string | undefined =>
  s.do === 'submit' ? `r${s.run}.l${s.life}.s${s.ordinal}` : s.do === 'release' || s.do === 'ack' ? s.token : undefined;

function reference(f: Faults = {}): OccasionsUnderTest {
  return async (steps: readonly Step[]): Promise<Outcome> => {
    let kind: Kind = 'answer';
    let cutoff = 0;
    let played = 0;
    let failures = 0;
    let life = 1;
    let up = true;
    let dieAt: number | undefined;
    let closed: 'prepared' | 'empty' | undefined;
    let exhausted = false;
    let authorised: { readonly token: string; readonly number: number } | undefined;
    let current: { run: Run; deadline: number } | undefined;
    const runs: Run[] = [];
    const notices: { kind: 'preparer-exhausted' | 'committed-empty'; n?: number }[] = [];
    const replies: Record<string, Outcome['replies'][string]> = {};
    const refused = new Map<string, number>();
    let acknowledgements = 0;

    /** One atomic commit, unless the engine dies at its store call. */
    const commit = (apply: () => void): boolean => {
      if (dieAt === 0) { dieAt = undefined; up = false; return false; }
      if (dieAt !== undefined) dieAt -= 1;
      apply();
      return true;
    };
    const end = (patch: Partial<Run>): void => {
      const i = runs.indexOf(current!.run);
      runs[i] = { ...current!.run, ...patch };
      current = undefined;
    };
    const start = (t: number): void => {
      if (closed !== undefined || exhausted || current !== undefined) return;
      const number = failures + 1;
      if (kind === 'finding' && failures >= 2 && authorised?.number !== number) { exhausted = true; return; }
      const release = authorised?.number === number ? authorised.token : undefined;
      commit(() => {
        if (f.firstCutoffFromPlay && runs.length === 0) cutoff = Math.max(cutoff, played);
        const run: Run = { number, life, as_of: f.cutoffMoves && runs.length > 0 ? Math.max(cutoff, played) : cutoff, ...(release === undefined ? {} : { release }), ended: 'running' };
        runs.push(run);
        current = { run, deadline: t + 300 };
      });
    };
    const fail = (t: number, why: NonNullable<Run['why']>, alsoReply?: string): void => {
      const ok = commit(() => {
        if (alsoReply !== undefined) replies[alsoReply] = 'refused';
        const number = current!.run.number;
        end({ ended: 'failed', why });
        failures += 1;
        if (authorised?.number === number) authorised = undefined;
        if (kind !== 'finding' && failures >= 2) { closed = 'empty'; if (!f.emptyWithoutNotice) notices.push({ kind: 'committed-empty' }); }
        if (kind === 'finding' && failures >= 2 && authorised === undefined) { exhausted = true; notices.push({ kind: 'preparer-exhausted', n: failures }); }
      });
      if (ok) start(t);
    };
    const timers = (t: number, inclusive: boolean): void => {
      while (up && current !== undefined && (inclusive ? current.deadline <= t : current.deadline < t)) fail(current.deadline, 'timed out');
    };

    const act = (s: Step): void => {
      if (s.do === 'open') {
        up = true; life += 1;
        if (f.failuresInMemory) failures = runs.filter((r) => r.life === life - 1 && r.ended === 'failed').length;
        if (current !== undefined) {
          end({ ended: 'interrupted' });
          if (f.interruptedCounts) failures += 1;
          if (f.rerunNeedsRelease) authorised = undefined;
        }
        start(s.at);
        return;
      }
      if (!up) return;
      const token = tokenOf(s);
      switch (s.do) {
        case 'owed': kind = s.kind; cutoff = s.cutoff; if (s.delivered !== undefined) played = s.delivered; start(s.at); return;
        case 'play': played = s.to; return;
        case 'die-at-commit': dieAt = s.after ?? 0; return;
        case 'kill': up = false; return;
        case 'end': case 'reconnect': return;
        case 'lost': if (f.lostFails && current !== undefined) fail(s.at, 'timed out'); return;
        case 'disconnect': if (f.disconnectFails && current !== undefined) fail(s.at, 'preparer died'); return;
        case 'died': {
          const mine = current !== undefined && (f.deathAnyRun || (current.run.number === s.run && current.run.life === s.life));
          if (mine) fail(s.at, 'preparer died');
          return;
        }
        case 'submit': {
          const resend = replies[token!] !== undefined;
          if (resend && !(f.resendCounts && s.verdict === 'refuse')) return;
          const live = current !== undefined && current.run.number === s.run && current.run.life === s.life;
          const late = f.lateAccepted && runs.some((r) => r.number === s.run && r.life === s.life && r.ended === 'interrupted') && closed === undefined && s.verdict === 'accept';
          if (!live && !late) { commit(() => { replies[token!] = 'attempt-closed'; }); return; }
          if (s.verdict === 'accept') {
            commit(() => {
              replies[token!] = 'accepted';
              if (current !== undefined) end({ ended: 'committed' });
              closed = 'prepared';
            });
            return;
          }
          // Resends returned above, so each refusal counted here is a distinct ordinal (save under resendCounts).
          const key = `${s.run}.${s.life}`;
          const count = (refused.get(key) ?? 0) + 1;
          if (count < 5) { if (commit(() => { replies[token!] = 'refused'; })) refused.set(key, count); return; }
          if (f.splitFifth) { if (commit(() => { replies[token!] = 'refused'; })) fail(s.at, 'submissions refused'); return; }
          fail(s.at, 'submissions refused', token);
          return;
        }
        case 'release': {
          // An exact resend gets its stored reply and changes nothing (section 5); only a fresh token is judged.
          if (replies[token!] !== undefined) {
            const regrant = f.releaseResendRegrants && exhausted && replies[token!] === 'release granted';
            if (!f.releaseResendJudged && !regrant) return;
          }
          if (exhausted || (f.releaseAlways && kind === 'finding')) {
            commit(() => { replies[token!] = 'release granted'; authorised = { token: token!, number: failures + 1 }; exhausted = false; });
            start(s.at);
          } else commit(() => { replies[token!] = 'release-pending'; });
          return;
        }
        case 'ack': {
          if (replies[token!] !== undefined) { if (f.ackResendWrites) acknowledgements += 1; return; }
          if (f.secondAckIgnored && acknowledgements > 0) return;
          commit(() => { replies[token!] = 'acknowledged'; acknowledgements += 1; });
          return;
        }
      }
    };

    for (const s of steps) {
      timers(s.at, !(f.deathBeforeDeadline && s.do === 'died'));
      act(s);
    }
    for (const s of steps) { const token = tokenOf(s); if (token !== undefined) replies[token] ??= 'none'; }
    const state: Outcome['state'] = closed !== undefined ? `closed ${closed}` : exhausted ? 'exhausted' : current !== undefined ? 'running' : 'owed';
    return { runs, state, notices, replies, acknowledgements };
  };
}

test('P8-L6: the reference meets every case', async () => {
  strictEqual(cases.length, 21);
  await check(reference());
});

const broken: Readonly<Record<string, Faults>> = {
  'an interrupted run counted as failed (X5)': { interruptedCounts: true },
  'failures counted in memory (X4)': { failuresInMemory: true },
  'a late submission from an interrupted run accepted (X12)': { lateAccepted: true },
  'the fifth refusal committed without its run\'s failure (X17)': { splitFifth: true },
  'a resent refusal counted twice': { resendCounts: true },
  'a death taken before its run\'s deadline at one instant (ruling #22)': { deathBeforeDeadline: true },
  'a late confirmation failing the next run (ruling #22)': { deathAnyRun: true },
  'lost connectivity taken as a death': { disconnectFails: true },
  'a release granted when not exhausted': { releaseAlways: true },
  'an interrupted authorised run needing a new release': { rerunNeedsRelease: true },
  'a release\'s exact resend judged afresh': { releaseResendJudged: true },
  'a granted release\'s resend granting the next number': { releaseResendRegrants: true },
  'a later run\'s cutoff moved by play': { cutoffMoves: true },
  'the first run\'s cutoff taken from play': { firstCutoffFromPlay: true },
  'a lost request taken as a failed attempt': { lostFails: true },
  'an acknowledgement\'s resend writing a record (ruling #22)': { ackResendWrites: true },
  'a second acknowledgement ignored (ruling #22)': { secondAckIgnored: true },
  'an empty commit without its notice': { emptyWithoutNotice: true },
};

for (const [name, faults] of Object.entries(broken)) {
  test(`P8-L6: a broken engine is caught: ${name}`, async () => {
    await rejects(check(reference(faults)));
  });
}
