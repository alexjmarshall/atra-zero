// The preparer's occasions: Part 8, section 7 (*A run*, *A submission*), with Part 11's pin 10 and the
// designer's ruling #22 (a death confirmed as its run's deadline falls due is no death: the deadline is
// first; a confirmation after its run has ended writes nothing).
//
// Each occasion is a state machine kept in the ledger. Nothing here is kept but what the durable records
// say, as with the waits: `observe` reads each commit the store reports durable, and an opening builds the
// occasions again from the store (phase 1 has already ended every run of an earlier life *interrupted*,
// opening.ts). What this module decides is returned as drafts for the writer's commit; it writes nothing.
//
// The failure that makes two commits, with the run's end, the occasion's close or exhaustion and its notice
// (`emptyClose`, `notice`). The steward's release (M1.16, section 7, *The steward's release*): granted only to
// an exhausted finding (`release`), it authorises one number, the next; that number's first run uses it in its
// own start's commit (`starting`), every run of the number names the grant, and the authorisation lasts until
// the number completes, committed or failed, so a run of it interrupted runs again on the same grant. His
// acknowledgements of notices are notices.ts's. Left to others: the empty commit's
// own entries (Part 4, section 6), which the writer builds from `Failure.closes`; and which source in the book
// makes an occasion owed (section 9's table), which the caller names to `owe`.
import { canonicalJson } from './canonical.ts';
import { admissionsFirst, type Notice, type OccasionKind, type Position, type RecordDraft, type Run } from './ledger.ts';
import type { Delivery, Timer } from './order.ts';
import { confirmsExit, type SupervisorReport } from './ports/supervisor.ts';
import type { DurableCommit } from './waits.ts';

/** Part 6's five minutes (*judgment*), from the run's start. */
export const RUN_MS = 300_000;
/** The transport sends a running run's request again this often (*judgment*). */
export const RESEND_MS = 30_000;
/** The distinct refused submission that fails a run. */
export const REFUSALS = 5;

interface Running {
  readonly run: Run;
  /** Operational milliseconds. */
  readonly deadline: number;
  readonly position: { readonly commit: number; readonly n: number };
  /** The ordinals of its refused submissions. */
  readonly refused: Set<number>;
}

interface Kept {
  readonly kind: OccasionKind;
  /** The packet's cutoff, fixed by the first run, or by `owe` before it. */
  readonly asOf: number;
  failures: number;
  running?: Running;
  closed?: 'committed' | 'empty';
  /** Every run it has had, in order, with how each ended. */
  readonly runs: { run: Run; ended?: 'committed' | 'failed' | 'interrupted' }[];
  /** The release that authorises the next number, until that number completes; `used` once a run of it started. */
  grant?: { readonly position: Position; used: boolean };
}

/** The steward's release, judged (section 7): granted to an exhausted finding, refused `release-pending` otherwise. */
export type ReleaseVerdict =
  /** The *release granted* record, committed with his request's admission and its *operational* receipt (*granted*). */
  | { readonly as: 'granted'; readonly record: RecordDraft }
  /** Not exhausted (owed, running, closed, unknown) or a number already authorised: admitted and refused. */
  | { readonly as: 'refused'; readonly code: 'release-pending' };

/** What a run's failure commits: its end, and whether it closes the occasion (with the empty commit) or exhausts the finding. */
export interface Failure {
  readonly records: readonly RecordDraft[];
  readonly closes?: 'empty' | 'exhausted';
  readonly run: Run;
}

/**
 * A submission's verdict here, before the writer's checks on its contents. Asked only of a token with no receipt:
 * a token that has one gets its reply first, even after its run has ended (section 5; F3).
 */
export type Admitted =
  /** Its run is not running in this life and generation: `attempt-closed`, a transport status that admits and writes nothing (section 5, P8-I4). */
  | { readonly as: 'attempt-closed' }
  /** Its ordinal was refused already: a resend, which is no second refusal. */
  | { readonly as: 'resend' }
  /** Its run is running: the writer's checks decide. */
  | { readonly as: 'live'; readonly run: Run };

/** A run's deadline, as the writer's order takes it: bound to its own run, so it can time out no other. */
export interface RunTimer extends Timer {
  readonly occasion: string;
  readonly run: Run;
}

/** A supervisor's report as the writer's order takes it: a delivery, eligible from the instant it was handed over. */
export interface ReportDelivery extends Delivery {
  readonly occasion: string;
  readonly report: SupervisorReport;
}

/** The delivery a supervisor's report becomes, handed over at operational time `at`, the `arrival`th handed over. */
export function deliver(report: SupervisorReport, at: number, arrival: number): ReportDelivery {
  return { kind: 'delivery', at, arrival, occasion: report.run.key, report };
}

/** An occasion's key: the canonical JSON of Part 6, section 2's key, the same on the wire and in the ledger. */
export function occasionKey(key: { readonly [field: string]: import('./canonical.ts').Json }): string {
  return canonicalJson(key);
}

export class Occasions {
  readonly #kept = new Map<string, Kept>();
  /** When each running run's request is next due to be sent again, by occasion: the transport's, never durable. */
  readonly #resendAt = new Map<string, number>();
  /** Submissions admitted whose receipt is not yet read. */
  readonly #pending = new Map<string, { run: Run; ordinal: number }>();

  static from(commits: Iterable<DurableCommit>): Occasions {
    const o = new Occasions();
    for (const c of commits) o.observe(c);
    return o;
  }

  /** Makes an occasion owed, its cutoff the last entry of the batch that made it so. A later call changes nothing. */
  owe(key: string, kind: OccasionKind, asOf: number): void {
    if (!this.#kept.has(key)) this.#kept.set(key, { kind, asOf, failures: 0, runs: [] });
  }

  observe(c: DurableCommit): void {
    const records = c.records.map(({ text }) => JSON.parse(text) as RecordDraft & { position: { commit: number; at: number; n: number } });
    for (const r of admissionsFirst(records)) {
      switch (r.kind) {
        case 'run started': {
          const k = this.#kept.get(r.run.key);
          if (k === undefined) this.#kept.set(r.run.key, { kind: r.occasion_kind, asOf: r.as_of, failures: 0, runs: [] });
          const kept = this.#kept.get(r.run.key)!;
          if (kept.running !== undefined) throw new RangeError(`${r.run.key}: a run started while another runs`);
          kept.running = { run: r.run, deadline: Date.parse(r.deadline), position: { commit: r.position.commit, n: r.position.n }, refused: new Set() };
          if (r.grant !== undefined && kept.grant !== undefined && samePosition(kept.grant.position, r.grant)) kept.grant.used = true;
          kept.runs.push({ run: r.run });
          this.#resendAt.delete(r.run.key);
          break;
        }
        case 'run ended': {
          const kept = this.#kept.get(r.run.key);
          if (kept?.running === undefined || !sameRun(kept.running.run, r.run)) throw new RangeError(`${r.run.key}: a run ended that wasn't running`);
          kept.running = undefined;
          kept.runs[kept.runs.length - 1]!.ended = r.outcome;
          if (r.outcome === 'failed') kept.failures += 1;
          // The authorised number completes, committed or failed; interrupted, it keeps its grant.
          if (r.outcome !== 'interrupted' && kept.grant?.used === true) kept.grant = undefined;
          this.#resendAt.delete(r.run.key);
          break;
        }
        case 'release granted': {
          const kept = this.#kept.get(r.occasion);
          if (kept !== undefined) kept.grant = { position: { commit: r.position.commit, at: r.position.at, n: r.position.n }, used: false };
          break;
        }
        case 'occasion closed': {
          const kept = this.#kept.get(r.occasion);
          if (kept !== undefined) kept.closed = r.outcome;
          break;
        }
        case 'admission': {
          if (r.operation !== 'submission') break;
          // A submission names its run and ordinal in `preparer:registration`'s `from` (A41).
          const from = (r.request as { from?: { run?: Run; ordinal?: number } }).from;
          if (from?.run !== undefined && from.ordinal !== undefined) this.#pending.set(r.token, { run: from.run, ordinal: from.ordinal });
          break;
        }
        case 'receipt': {
          const s = this.#pending.get(r.token);
          if (s === undefined) break;
          this.#pending.delete(r.token);
          const running = this.#kept.get(s.run.key)?.running;
          if (r.answer === 'refused' && running !== undefined && sameRun(running.run, s.run)) running.refused.add(s.ordinal);
          break;
        }
        default:
      }
    }
  }

  /**
   * The occasions owed now (section 7's table), each with the cutoff its first run fixed, in the order they
   * were first kept: at an opening, those whose run phase 1 ended *interrupted* among them (M1.18c).
   */
  owed(): readonly { readonly key: string; readonly kind: OccasionKind; readonly asOf: number }[] {
    return [...this.#kept.entries()].filter(([key]) => this.state(key) === 'owed').map(([key, k]) => ({ key, kind: k.kind, asOf: k.asOf }));
  }

  /** The occasion's state (section 7's table). */
  state(key: string): 'owed' | 'running' | 'exhausted' | 'closed' | undefined {
    const k = this.#kept.get(key);
    if (k === undefined) return undefined;
    if (k.closed !== undefined) return 'closed';
    if (k.running !== undefined) return 'running';
    return this.#exhausted(k) ? 'exhausted' : 'owed';
  }

  /** The runs an occasion has had, and how each ended. */
  runs(key: string): readonly { readonly run: Run; readonly ended?: 'committed' | 'failed' | 'interrupted' }[] {
    return this.#kept.get(key)?.runs ?? [];
  }

  /** The run running now, if any. */
  running(key: string): Run | undefined {
    return this.#kept.get(key)?.running?.run;
  }

  /**
   * The *run started* record of the occasion's next run, if it may run: numbered its completed failures plus one,
   * with the first run's cutoff and a deadline five minutes from `now`. Private (M1.16-r0-F2): alone it is not a
   * whole start for a number's first run on a release, which `starting` commits with its *release used*.
   */
  #start(key: string, generation: number, life: number, now: number): RecordDraft | undefined {
    const k = this.#kept.get(key);
    if (k === undefined || k.closed !== undefined || k.running !== undefined || this.#exhausted(k)) return undefined;
    const run: Run = { key, n: k.failures + 1, generation, life };
    return { kind: 'run started', run, occasion_kind: k.kind, as_of: k.asOf, deadline: new Date(now + RUN_MS).toISOString(), ...(k.grant === undefined ? {} : { grant: k.grant.position }) };
  }

  /**
   * Everything the next run's start commits, the one way to start a run, committed before its request is sent:
   * its *run started*, and, for the first run of a number a release authorised, the *release used* naming the
   * grant and the run, in the same commit (B20). A rerun of that
   * number after an interruption names the same grant and uses no release again.
   */
  starting(key: string, generation: number, life: number, now: number): readonly RecordDraft[] | undefined {
    const started = this.#start(key, generation, life, now);
    if (started === undefined || started.kind !== 'run started') return undefined;
    const grant = this.#kept.get(key)!.grant;
    return grant === undefined || grant.used ? [started] : [started, { kind: 'release used', occasion: key, grant: grant.position, run: started.run }];
  }

  /**
   * The steward's release of an occasion, asked with his token (section 7): granted if it is exhausted, a finding
   * with two failures or more and no number authorised; refused `release-pending` otherwise. A resend of his
   * token is answered from its receipt before this is asked, and judges nothing afresh (section 5).
   */
  release(key: string, token: string): ReleaseVerdict {
    const k = this.#kept.get(key);
    if (k === undefined || k.closed !== undefined || k.running !== undefined || !this.#exhausted(k)) return { as: 'refused', code: 'release-pending' };
    return { as: 'granted', record: { kind: 'release granted', occasion: key, token } };
  }

  /** The release authorising the occasion's next number, if one is outstanding. */
  grant(key: string): Position | undefined {
    return this.#kept.get(key)?.grant?.position;
  }

  /** The running runs' deadlines, for the writer's order. */
  timers(): RunTimer[] {
    return [...this.#kept.entries()].flatMap(([occasion, k]) =>
      k.running === undefined ? [] : [{ kind: 'timer' as const, at: k.running.deadline, position: k.running.position, occasion, run: k.running.run }]);
  }

  /**
   * What a run's deadline timer commits when the writer's order takes it, due at `now`: its run's failure, *timed
   * out*. A run fails *timed out* only here. Nothing if that run has ended, even if another run of the occasion
   * now runs, and nothing if the timer is not due (the clock stepped back since it was: section 8).
   */
  /**
   * Whether a run's deadline timer, selected as due, is not yet due again at `now` and still live: its run still
   * running, the clock stepped back since the timer was selected (section 8). Such a timer is the writer's order's
   * still, as it was; a stale one (its run ended) is not.
   */
  notYetDue(timer: RunTimer, now: number): boolean {
    const r = this.#kept.get(timer.occasion)?.running;
    return r !== undefined && sameRun(r.run, timer.run) && r.deadline > now;
  }

  onDeadline(timer: RunTimer, now: number): Failure | undefined {
    const r = this.#kept.get(timer.occasion)?.running;
    return r === undefined || !sameRun(r.run, timer.run) || r.deadline > now ? undefined : this.#fail(timer.occasion, 'timed out');
  }

  /**
   * What a supervisor's report commits (pin 10): a confirmed exit of the running run, of this generation
   * and life, fails it *preparer died*. A lost connection, or an exit of another run or an earlier life,
   * confirms nothing, and so does one for a run already ended (ruling #22: it writes nothing).
   *
   * It is decided as the writer's order took it (`delivery`, made by `deliver`), and never judges the run's
   * deadline itself: a timeout is only the deadline's timer, taken when the order selects it (`onDeadline`). The
   * order decides which comes first, by when each became eligible: a deadline due no later than the report's
   * arrival is taken first (at one instant, timers first: ruling #22), ends the run, and leaves the report
   * nothing to do; a report selected while the timer is not due (not yet, or no longer, the clock having
   * stepped back) is the death.
   */
  onReport(delivery: ReportDelivery): Failure | undefined {
    const { report } = delivery;
    const r = this.#kept.get(report.run.key)?.running;
    if (r === undefined || !confirmsExit(report, r.run)) return undefined;
    return this.#fail(report.run.key, 'preparer died');
  }

  /** How a submission for `run` with `ordinal` is to be taken (section 7, *A submission*). */
  admit(run: Run, ordinal: number): Admitted {
    const r = this.#kept.get(run.key)?.running;
    if (r === undefined || !sameRun(r.run, run)) return { as: 'attempt-closed' };
    if (r.refused.has(ordinal)) return { as: 'resend' };
    return { as: 'live', run: r.run };
  }

  /**
   * What a refusal of a live submission commits with its admission and receipt: nothing more for the first
   * four distinct ordinals; at the fifth, the run's failure, *submissions refused*, in the same commit.
   */
  onRefused(run: Run, ordinal: number): Failure | undefined {
    const r = this.#kept.get(run.key)?.running;
    if (r === undefined || !sameRun(r.run, run)) return undefined;
    const distinct = new Set([...r.refused, ordinal]).size;
    return distinct >= REFUSALS ? this.#fail(run.key, 'submissions refused') : undefined;
  }

  /** What an accepted submission commits with its admission, receipt and batch: the run's end and the occasion's close. */
  onAccepted(run: Run, batch: number): readonly RecordDraft[] {
    const k = this.#kept.get(run.key);
    if (k?.running === undefined || !sameRun(k.running.run, run)) throw new RangeError(`${run.key}: accepted for a run not running`);
    return [
      { kind: 'run ended', run, outcome: 'committed', batch },
      { kind: 'occasion closed', occasion: run.key, occasion_kind: k.kind, outcome: 'committed', batch },
    ];
  }

  /** The close an answer's, the pass's or a ruling's second failure commits with its empty commit, whose batch is `batch`. */
  emptyClose(failure: Failure, batch: number): RecordDraft {
    const k = this.#kept.get(failure.run.key);
    if (failure.closes !== 'empty' || k === undefined) throw new RangeError(`${failure.run.key}: no empty close is owed`);
    return { kind: 'occasion closed', occasion: failure.run.key, occasion_kind: k.kind, outcome: 'empty', batch };
  }

  /**
   * The notice the failure that makes two raises in its own commit: *committed-empty* for an answer, the pass or
   * a ruling; *preparer-exhausted*, naming the run's key and number, for a finding. Its identity is the record
   * that raised it (section 7, *Notices*), so `cause` is that record's own position in the commit. A
   * *committed-empty* notice is about the empty commit's entry, `batch` (`crash:notice`'s `concerns.entry`).
   */
  notice(failure: Failure, campaign: string, cause: Position, batch?: number): RecordDraft {
    if (failure.closes === undefined) throw new RangeError(`${failure.run.key}: run ${failure.run.n}'s failure raises no notice`);
    if (failure.closes === 'empty' && batch === undefined) throw new RangeError(`${failure.run.key}: an empty commit's notice names its entry`);
    const notice: Notice = failure.closes === 'empty'
      ? { campaign, generation: failure.run.generation, kind: 'committed-empty', cause, concerns: { entry: batch!, key: failure.run.key } }
      : { campaign, generation: failure.run.generation, kind: 'preparer-exhausted', cause, concerns: { key: failure.run.key, n: failure.run.n } };
    return { kind: 'notice raised', notice };
  }

  /**
   * The running runs whose request is due to be sent, first or again, at `now`; marks them sent. A run's
   * request is sent every thirty seconds until its end is durable (an accepted submission ends it too): a
   * deadline due but not yet committed ends nothing, so the sending goes on (section 7; Part 6, section 2).
   * Only a run whose start is durable is here, so nothing is sent before its record. Each resend is a deadline,
   * thirty seconds after the last actual sending: a call before it, an early wake or a clock stepped back,
   * finds nothing due and changes nothing (Part 11, section 7).
   */
  sendsDue(now: number): Run[] {
    const due: Run[] = [];
    for (const [key, k] of this.#kept) {
      if (k.running === undefined) continue;
      const next = this.#resendAt.get(key);
      if (next === undefined || now >= next) { due.push(k.running.run); this.#resendAt.set(key, now + RESEND_MS); }
    }
    return due;
  }

  #exhausted(k: Kept): boolean {
    return k.kind === 'a finding' && k.failures >= 2 && k.grant === undefined;
  }

  #fail(key: string, failure: NonNullable<Extract<RecordDraft, { kind: 'run ended' }>['failure']>): Failure {
    const k = this.#kept.get(key)!;
    const run = k.running!.run;
    const failures = k.failures + 1;
    const closes = failures < 2 ? undefined : k.kind === 'a finding' ? 'exhausted' as const : 'empty' as const;
    return { run, records: [{ kind: 'run ended', run, outcome: 'failed', failure }], ...(closes === undefined ? {} : { closes }) };
  }
}

function samePosition(a: Position, b: Position): boolean {
  return a.commit === b.commit && a.at === b.at && a.n === b.n;
}

function sameRun(a: Run, b: Run): boolean {
  return a.key === b.key && a.n === b.n && a.generation === b.generation && a.life === b.life;
}
