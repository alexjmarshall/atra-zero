// The engine's opening, from phase 1 to phase 3 (Part 8, section 9), composed from its parts: a fresh
// writer on the store; phase 1 (opening.ts, `openPhase1`); what is owed, read from the store as phase 1
// left it (owed.ts, `owing`, after `checkStore`); the writer's loop given what the store makes due; and
// phases 2 and 3 (recovery.ts, `openBook`), opening again from phase 1 after a known failed write.
//
// What the store makes due here: each open wait's timer (waits.ts), which the loop takes by section 8's
// rule in phase 3, once due, settling the wait *waiting*; a glance's or `ask`'s receipt goes in the same
// commit, referring to exactly the step its wait recorded (ruling #27; writer.ts, `SettleOrder`). A wait
// already settled when its timer is taken writes nothing: it is settled once.
//
// And each occasion owed (occasions.ts): phase 1 ends every running run *interrupted*, so an occasion whose
// run the last life left running is owed again, and the loop starts its next run in phase 3: an owed item,
// eligible from phase 1's end and taken by the entry that made it owed (the release's `source` reader; the
// triggers are M3's), its run keeping the cutoff its first run fixed. The start is handed to the store only
// while a confirmed wake-up covers the run's deadline (Part 11, section 7). The deadline's timer, once due,
// commits the run's failure, *timed out*: a first failure makes the occasion owed again, and its next number
// starts in the same life; a failure that closes or exhausts the occasion commits its close, empty commit and
// notice with it (section 7). The run's request is sent by the caller (`onRunStarted`), once its start is durable.
//
// Every life reads only the store: an opening killed at any boundary (A72) is followed, in the next
// process, by one that finds done whatever the killed life made durable, and writes nothing twice (P8-L5).
//
// The steward's notices (notices.ts; section 9): each is sent once its raising commit is durable, every minute
// while it is unacknowledged, and at once when his client reconnects (`reconnected`), never waiting for an
// opening: those the store holds unacknowledged are sent as phase 2 begins. A sending is an administrative timer
// (section 8), which no `next` holds, and writes nothing. A supervisor's report (`report`) is a delivery in
// section 8's order, taken after a run's deadline due no later than its arrival (ruling #22); a confirmed exit
// of the running run fails it *preparer died*, and anything else writes nothing. The caller's own commits go
// through `write`, so that the waits, occasions and notices see them (M1.18d).
//
// What arrives from outside (`arrive`, or the function `arrivals` is given): a request, a preparer's submission or a
// catch-up, a delivery numbered as it is handed over (section 8), from the first instant of the opening on. Until
// phase 2 has set its hold it is held by the opening; then it is the loop's, under the hold. During phase 2 a
// submission for an occasion the open work depends on is taken, and anything else waits for phase 3 (P8-L12). An
// opening sent back to phase 1 (a known failed write) gives the next life every arrival not yet taken, in the order
// it arrived: one is taken once its serve begins, whatever the serve then does, so none is given twice. A life whose
// loop has stopped is given nothing more: what arrives then waits for the next life, and if none follows in this
// process (a kill, A72, or a failure after phase 3) it stays untaken, for the next process to be delivered again.
// The caller's `serve` takes them, and any other item it gives (M1.18e).
//
// A commit the caller writes that closes an occasion committed, its finding, settles every wait open on that occasion
// *found*, each glance's or `ask`'s receipt in the same commit, referring to the finding's entries (ruling #27). An
// opening after a kill at that commit finds it done or not done whole, and the wait is settled once (M1.18f).
//
// A wait opened while the life runs (a glance's, through `write`) is timed in that life as one found at opening is
// (section 5, *Waits*; ruling #27): its commit is handed to the store only while a confirmed wake-up covers the
// deadline the writer stamps at that hand-in (Part 11, section 7), and once durable its timer is the loop's, taken
// in section 8's order with what is delivered, so the deadline settles it *waiting* unless its finding came first
// (M1.18g-r0-F1).
//
// The requests the store holds are given to the caller's desk (`requests`, requests.ts) as phase 1 left them, and
// every commit this life writes once durable: a glance settled by its finding or its deadline, its receipt in that
// commit, is answered from that receipt, so its token's resend gets the same reply before and after any reopening
// (ruling #27; M1.18g).
//
// One route to the writer (M1 round 1, S1): a request's commit (`Life.request`) is a delivery in section 8's order, taken
// by the loop's selection with what else is due, under the same hold; and what follows a commit (its anchor, its copy,
// its waits' timers, its notices and the run an occasion it makes owed is due) follows it in `write`, whoever wrote it.
//
// Not here (M1.18h): the M1.18o family's binding. What stays M3's: a `next`'s real stages, a fight's step and the
// opening's turn (`NextStages`, `BegunStages`), and the triggers that make an occasion owed before any run of it has started.
import type { EntryDraft } from './book.ts';
import { canonicalJson } from './canonical.ts';
import { copiesOwed, copyFailedRecord, copyRecord, sessionOpened, type CopyTaken, type SessionCopy } from './copies.ts';
import type { Secrets } from './draw.ts';
import { ArmSpent, WriterLoop } from './loop.ts';
import { checkStore, openPhase1, ReleaseMissing, StoreDamaged, type Bundle, type CheckedStore, type Opened, type OpeningCheck } from './opening.ts';
import { deliver, Occasions, RUN_MS, type Failure, type ReportDelivery, type RunTimer } from './occasions.ts';
import { Notices, NOTICE_RESEND_MS, type Raised } from './notices.ts';
import type { SupervisorReport } from './ports/supervisor.ts';
import type { Delivery, Item, Owed, Timer } from './order.ts';
import type { Notice, OccasionKind, Position, Run, RunStarted } from './ledger.ts';
import type { BookEntry } from './audience.ts';
import type { LedgerState } from './ledger-fold.ts';
import { owing, begunAtOpening, type OwedOptions, type Owing } from './owed.ts';
import { NotYetDue, WakeUpLost, type Clock, type WakeUps } from './ports/clock.ts';
import type { Store } from './ports/store.ts';
import { openBook, type BegunStages, type NextStages } from './recovery.ts';
import type { SchemaSet } from './schema.ts';
import { isWaitTimer, Waits, type WaitTimer } from './waits.ts';
import { BookWriter, WAIT_MS, type WriteOrder, type WriterKilled, type WriterRegistry, type Written } from './writer.ts';

/**
 * A commit that would open a wait on an occasion this life has seen closed, refused under the writer before the store:
 * nothing is written (M1.18g-r2-F1). A glance waits only for what nothing prepared answers, and once its occasion's
 * finding has committed, that answers it (Part 8, section 5); a wait opened on a closed occasion is damage to the fold
 * (section 9, step 2). Through `Life.request` the loop goes on, and the worker, deciding again from what is now
 * durable, writes its answer instead. Closing is for good, so the second decision cannot be stale.
 */
export class OccasionClosed extends Error {
  readonly occasion: string;
  constructor(occasion: string) {
    super(`${occasion} is closed: no wait is opened on it`);
    this.name = 'OccasionClosed';
    this.occasion = occasion;
  }
}

/** Whether a durable commit holds a session's opening (B12): the *world* entry whose `what` is `session` (section 10). */
export function holdsSessionOpening(written: Pick<Written, 'entries'>): boolean {
  return written.entries.some((e) => opensSession(JSON.parse(e.text) as Parameters<typeof opensSession>[0]));
}

const opensSession = (entry: { readonly kind?: unknown; readonly payload?: unknown }): boolean =>
  entry.kind === 'world' && (entry.payload as { readonly what?: unknown } | null | undefined)?.what === 'session';

/**
 * A request's commit, handed over by its worker (`Life.request`): a delivery in section 8's order, from the instant it
 * was handed over. It serves an occasion only if it admits a preparer's submission for one, which is all a `next` in
 * progress may be waiting for from a request (section 8's table); any other is held until the `next` ends.
 */
export interface RequestDelivery extends Delivery {
  /** What it commits, judged when the writer takes it: every commit before it has been seen (M1.F1.1-r0-F1). */
  readonly decide: () => Omit<WriteOrder, 'written'>;
  readonly wrote: (written: Written) => void;
  readonly failed: (reason: unknown) => void;
}

/**
 * An occasion owed, whose next run the loop starts: taken by the entry that made it owed (section 8), never its
 * packet's cutoff, which the run keeps for its packet. Owed at opening, it is eligible from the end of phase 1.
 */
export interface OwedStart extends Owed {
  readonly occasion: string;
  readonly start: true;
}

/**
 * A notice's next sending (section 9, *The steward's notices*): an administrative timer (section 8), which no
 * `next` holds, at its raising record's position. A notice is sent once its raising commit is durable, every
 * minute while it is unacknowledged, and at once whenever the steward's client reconnects; it writes nothing.
 */
export interface NoticeTimer extends Timer {
  readonly administrative: true;
  readonly raised: Position;
  /**
   * Which scheduling decision for this notice made it. Each decision (raised, found at opening, sent, the steward
   * reconnected) supersedes every earlier one, so a notice has one next sending however they interleave.
   */
  readonly schedule: number;
}

/**
 * A session's checked copy owed (section 10; B21): an administrative item (section 8), which no `next` holds, taken
 * by the session's entry, which made it owed. Owed once the session's anchor is durable, or found owed at opening.
 */
export interface CopyOwed extends Owed {
  readonly administrative: true;
  readonly copy: SessionCopy;
}

/**
 * What the opening's loop takes of its own: waits' timers, owed occasions' starts, their runs' deadlines, notices'
 * sendings, a supervisor's reports, sessions' copies and requests' commits.
 */
export type OpeningItem = WaitTimer | OwedStart | RunTimer | NoticeTimer | ReportDelivery | CopyOwed | RequestDelivery;

const isCopyOwed = (item: Item): item is CopyOwed => item.kind === 'owed' && (item as Partial<CopyOwed>).copy !== undefined;
const isOwedStart = (item: Item): item is OwedStart => item.kind === 'owed' && (item as Partial<OwedStart>).start === true;
const isRunTimer = (item: Item): item is RunTimer => item.kind === 'timer' && (item as Partial<RunTimer>).run !== undefined;
const isNoticeTimer = (item: Item): item is NoticeTimer => item.kind === 'timer' && (item as Partial<NoticeTimer>).raised !== undefined;
const isRequest = (item: Item): item is RequestDelivery => item.kind === 'delivery' && (item as Partial<RequestDelivery>).wrote !== undefined;
const isReport = (item: Item): item is ReportDelivery => item.kind === 'delivery' && (item as Partial<ReportDelivery>).report !== undefined;

/**
 * What arrives from outside while the engine runs (section 8): a request, a preparer's submission (with its
 * `occasion`) or a catch-up, one of the caller's own deliveries. The opening gives it its instant and its arrival number.
 */
export type Arrival<T extends Item> = T extends Delivery ? Omit<T, 'at' | 'arrival'> : never;

/** One life of the engine, as its opening leaves it. */
export interface Life<T extends Item> {
  readonly writer: BookWriter;
  readonly loop: WriterLoop<T | OpeningItem>;
  readonly waits: Waits;
  readonly occasions: Occasions;
  readonly opened: Opened;
  /** The store as phase 1 left it. */
  readonly checked: CheckedStore;
  readonly owing: Owing;
  /** The store's notices, as this life has seen them durable. */
  readonly notices: Notices;
  /**
   * Writes through the opening's views (waits, occasions, notices), which see each commit once it is durable. A commit
   * holding a session's opening (B12) is anchored first (`anchor`; section 10): no view sees it, and `write` doesn't
   * return, until its anchor is durable, so a serve writing through it holds the writer through the anchor too. A commit
   * that makes an occasion owed (a failed run's, a release's) has its next run's start owed from then (section 7).
   */
  readonly write: (order: Omit<WriteOrder, 'written'>) => Promise<Written>;
  /**
   * Writes a request's commit (the request desk's writer): a delivery, handed over now and taken by section 8's rule
   * among everything else the loop holds (M1 round 1, S1). What became eligible first goes first, a wait's deadline
   * already reached or an earlier arrival; and while a `next` holds the writer, only a submission it waits for is taken.
   * Once taken it has the writer until it is durable and seen, so a finding delivered while a glance's wait is being
   * written is taken after it, and settles it (M1.18g-r1-F1). Only the commit has the writer, never the reply that waits
   * on its settlement. A commit that would open a wait on an occasion already closed is refused with `OccasionClosed`,
   * judged as it is taken, writing nothing, and the loop goes on (M1.18g-r2-F1); a commit that fails otherwise stops
   * the loop, as a serve's does, and every request still waiting is refused with the loop's reason. Never called from a
   * serve or an opening's stage, which already has the writer and writes with `write`. A commit holding a session's
   * opening (B12) has the writer until its anchor is durable too (`write`; section 10), so neither its reply nor
   * anything written after it comes before the anchor (M1.19).
   * What it commits is decided only when it is taken (`decide`, M1.F1.1-r0-F1): on the state every commit before it
   * left, with nothing between the decision and the commit, so `decide` neither writes nor waits. One that throws wrote
   * nothing: it is refused with what was thrown, and the loop goes on. `occasion` is that of the run a submission names.
   */
  readonly request: (decide: () => Omit<WriteOrder, 'written'>, occasion?: string) => Promise<Written>;
  /** A supervisor's report, handed over now: a delivery in section 8's order (ruling #22). */
  readonly report: (report: SupervisorReport) => void;
  /** The steward's client reconnected: every unacknowledged notice is sent again at once. */
  readonly reconnected: () => void;
  /**
   * Hands over what has arrived: taken by section 8's rule, under the opening's hold until phase 3 (P8-L12). It never
   * throws: to a life whose loop has stopped, the arrival is kept for the next life, or untaken if none follows.
   */
  readonly arrive: (arrival: Arrival<T>) => void;
  /** What has arrived and is not yet taken, in the order it arrived: an arrival is taken once its serve begins. */
  readonly untaken: () => readonly T[];
}

/** *book-damaged* as it is sent (section 9): no ledger record raises it; its cause is the store's report. */
export interface BookDamagedNotice extends Notice {
  readonly kind: 'book-damaged';
  readonly cause: { readonly report: string };
  /** Which check failed first. */
  readonly failed: OpeningCheck;
}

/**
 * *release-missing* as it is sent (section 44): no ledger record raises it; its cause is the store's report of its
 * latest *opening* record, and it names the release that record names, which the bundle doesn't carry.
 */
export interface ReleaseMissingNotice extends Notice {
  readonly kind: 'release-missing';
  readonly cause: { readonly report: string };
  readonly release: string;
}

/**
 * Where a refused opening tells the steward (section 9, step 2, and *The steward's notices*): out of band, from
 * outside the store, once at each refused attempt. What only the platform knows it gives here: the generation it
 * opened and the store's report identity of a commit, the log instance and where the commit's line begins.
 */
export interface DamageBoundary {
  /** The generation the platform opened, as it trusts it, not as the refused store claims it. */
  readonly generation: number;
  /** The store's report identity of commit `commit`; of its genesis record for 0. */
  readonly report: (commit: number) => string;
  /** Sends the notice to the steward. */
  readonly send: (notice: BookDamagedNotice | ReleaseMissingNotice) => void;
}

export interface EngineOpening<T extends Item> {
  readonly store: Store;
  readonly schemas: SchemaSet;
  readonly secrets: Secrets;
  readonly clock: Clock;
  readonly wakeUps: WakeUps;
  readonly registry?: WriterRegistry;
  readonly bundle: Bundle;
  readonly owed: OwedOptions;
  /** The campaign's name, as the platform knows it. */
  readonly campaign: string;
  /**
   * The platform's admission of the store's genesis record (a play campaign's, A71), checked at phase 1 and again
   * where the opening reads the store as phase 1 left it, as `openPhase1` and `checkStore` take it (M1.18h).
   */
  readonly admitGenesis?: (record: string) => void;
  /** Real time, UTC, RFC 3339, read for each commit. */
  readonly written: () => string;
  /** The release's correction entry for a release that changes a view (Part 1, section 10; M1.13, M1.20). */
  readonly correction: (owed: NonNullable<Owing['correction']>) => EntryDraft;
  /** The open `next`'s stages and a begun step's or turn's, as the release has them (M3). */
  readonly next?: (life: Omit<Life<T>, 'owing'>) => NextStages;
  /**
   * A begun step's or turn's stages, as the release has them (M3). Given the release this opening runs under, the one
   * its record names: begun work finishes under the release it began under (A74; Part 11, pin 3), so the platform's
   * dispatcher gives that release's stages, never the bundle's current one's (M1.20c-r0-F1).
   */
  readonly begun?: (life: Omit<Life<T>, 'owing'>, release: string) => BegunStages;
  /** Items of the caller's own, and their serve; a wait's timer is served here. */
  readonly items?: (life: Omit<Life<T>, 'owing'>) => readonly T[];
  readonly serve?: (item: T, life: Omit<Life<T>, 'owing'>) => Promise<void>;
  /** The empty commit's entry, when a run's failure closes its occasion empty (Part 4, section 6's: not M1's). */
  readonly empty?: () => EntryDraft;
  /**
   * The entry that made an occasion owed (Part 8, section 8: an owed item is taken by it, never by its packet's
   * cutoff). The triggers that make occasions owed are M3's, so the release gives this reader of its book.
   */
  readonly source: (occasion: { readonly key: string; readonly kind: OccasionKind; readonly asOf: number }) => number;
  /**
   * Given, once and before phase 1, the function that hands over what arrives (`Life.arrive`): a transport may
   * deliver while the opening runs, and what arrives then is held for its phase (P8-L12).
   */
  readonly arrivals?: (arrive: (arrival: Arrival<T>) => void) => void;
  /**
   * The engine's request desk (requests.ts, `RequestDesk`): seeded with the requests the store holds as phase 1 left
   * them, before anything else is written, and shown every commit this life writes once durable, so a receipt a wait's
   * settlement writes (ruling #27) answers its request. Each life seeds it again; a request it holds keeps its waiters.
   */
  readonly requests?: { seed(state: LedgerState): void; observe(written: Written): void };
  /**
   * The platform's anchor (section 10, A73): once a session's opening (B12) is durable, records in the restore journal
   * the commit holding its receipt and the digest of the store's prefix through it, resolving once that is durable.
   * The session's reply, the openings it triggers and any resend or status question about it wait for it, with the
   * writer held. An anchor that rejects is unconfirmed, whatever the journal then holds: the life is killed (`onKill`,
   * A72), nothing more is written or answered, and the next opening writes the anchor it owes before anything is
   * published (`reconcile`). A session's opening refused in the ledger alone writes no session
   * entry, and is not anchored. Without it, no session may be opened: its commit is refused before the store (A73).
   */
  readonly anchor?: (commit: number) => Promise<unknown>;
  /**
   * Writes what the platform's journal is owed: an installation's witness and any missed session's anchor (section 9,
   * step 2; the node adapter's `OpenedGeneration.reconcile`). Called in phase 1 once the store is checked whole, and
   * before the opening's record, so a refused opening writes nothing there either (R2; M1.F1.4-r1-F1). A throw refuses
   * the opening with nothing written to the store.
   */
  readonly reconcile?: () => void;
  /**
   * The platform's checked copy (section 10; B21): takes and verifies a copy of the store through the session's receipt
   * commit, after its anchor is durable, and reports it verified, with its identity, or failed its check. The engine
   * then commits its *copy* record, or *copy-failed* (a notice raised, concerning the session's entry), in one commit.
   * A throw is a fault: nothing is written, the life stops as a failed write stops it, and the next opening takes the
   * copy again at the same position. Without it, nothing is copied (the node adapter's `copyPort` binds it). Given
   * without `anchor`, the opening is refused before anything is read or written: a copy is only ever of a session
   * anchored (M1.19b-r1-F1).
   */
  readonly copy?: (session: SessionCopy) => Promise<CopyTaken>;
  /**
   * A run's packet, as the release `release` builds it (Part 6, section 3; Part 8, section 7, as ruling #93 amends it):
   * from the book through the occasion's cutoff, `book` holding exactly the entries numbered `asOf` or less. Within one
   * release every run of an occasion gets the same bytes; a run under a later release may get its own. The engine
   * calls it with the release this opening runs under, the one its record names, never the bundle's current one when
   * they differ (A74). Part 6's renderer is not M1's, so the platform's dispatcher gives each release's (M1.20d).
   */
  readonly packet?: (release: string, occasion: RunOccasion, book: readonly BookEntry[]) => string;
  /**
   * Called once a run's start is durable: its request is sent now (section 7), carrying the release this opening runs
   * under and, given `packet`, the packet that release built for it.
   */
  readonly onRunStarted?: (run: Run, request: RunRequest) => void;
  /** Told as each phase begins after phase 1 (section 9): 2, as the hold is set and the opening's items given; then 3. */
  readonly onPhase?: (phase: 2 | 3) => void;
  /** Sends a notice to the steward, out of band (section 9): never before its raising commit is durable. */
  readonly sendNotice?: (raised: Raised) => void;
  /** A store refused book-damaged or release-missing: the steward's one notice of it, at each refused attempt (M1.18h-r0-F1; M1.20b). */
  readonly damaged: DamageBoundary;
  /** Called once, when a write's outcome can't be known: the engine stops (A72). */
  readonly onKill?: (reason: WriterKilled) => void;
  /** At most this many openings in one process after known failed writes. */
  readonly limit?: number;
}

/** The occasion a run is of, as its packet is built for it: its key, kind and packet cutoff. */
export interface RunOccasion {
  readonly key: string;
  readonly kind: OccasionKind;
  readonly asOf: number;
}

/** What a run's request carries from the engine: the release it runs under and, if built, its packet. */
export interface RunRequest {
  readonly release: string;
  readonly packet?: string;
}

/** The book's entries numbered `asOf` or less, read from the durable store. */
async function bookThrough(store: Store, asOf: number): Promise<BookEntry[]> {
  const head = await store.head();
  const commits = head.commit === 0 ? [] : await store.commits(1, head.commit);
  return commits.flatMap((c) => c.entries.map((e) => JSON.parse(e.text) as BookEntry)).filter((e) => e.seq <= asOf);
}

/** Opens the book from phase 1 to phase 3, and gives the life that took phase 3. */
export async function openEngine<T extends Item>(options: EngineOpening<T>): Promise<Life<T>> {
  // A copy is taken only of a session anchored (section 10, *The anchor*): a copy port without an anchor port would
  // copy, and expose, a session no anchor holds. Refused before anything is read or written (M1.19b-r1-F1).
  if (options.copy !== undefined && options.anchor === undefined) {
    throw new RangeError('a copy port needs an anchor port: a session is copied only once its anchor is durable (Part 8, section 10)');
  }
  let life: Life<T> | undefined;
  const begun = begunAtOpening(options.owed);
  // What has arrived and is not yet taken, in the order it arrived. Until the current life's phase 2 has set its
  // hold, the loop isn't given them: a loop given an item before its hold may take it at once.
  let pending: T[] = [];
  let accepting: WriterLoop<T | OpeningItem> | undefined;
  // An arrival is pending before any loop is given it: `add` may serve it at once, and the serve takes it out of
  // `pending` (M1.18e-r0-F1). A loop that has stopped is given nothing, and nothing is thrown back to the caller:
  // the arrival stays pending for the next life, or, if none follows in this process, untaken (M1.18e-r0-F2).
  const arrive = (a: Arrival<T>): void => {
    const live = accepting !== undefined && !accepting.stopped ? accepting : undefined;
    const item = { ...a, at: options.clock.now(), arrival: live?.arrival() ?? 0 } as unknown as T;
    pending.push(item);
    live?.add(item);
  };
  options.arrivals?.(arrive);
  // A store that fails its checks is refused book-damaged, writing nothing (R2), and the steward is told once, from
  // outside the store: the notice names the store's report of the first failing record and the check it failed. It
  // is no ledger record, so nothing durable precedes it (P8-I1 exempts it). The refusal itself is thrown on.
  const refusing = async <R>(step: () => Promise<R>): Promise<R> => {
    try {
      return await step();
    } catch (error) {
      if (error instanceof StoreDamaged) {
        const { generation, report, send } = options.damaged;
        send({ campaign: options.campaign, generation, kind: 'book-damaged', cause: { report: report(error.commit) }, failed: error.failed });
      }
      // A whole store whose latest opening names a release the bundle lacks is refused release-missing before any
      // check, writing nothing; the steward is told the same way, at each refused attempt, naming that release and the
      // store's report of the opening record that names it (section 44). It stops when an opening succeeds.
      if (error instanceof ReleaseMissing && error.commit !== undefined) {
        const { generation, report, send } = options.damaged;
        send({ campaign: options.campaign, generation, kind: 'release-missing', cause: { report: report(error.commit) }, release: error.release });
      }
      throw error;
    }
  };
  await openBook(async () => {
    accepting = undefined;
    const writer = await BookWriter.open({
      store: options.store, schemas: options.schemas, secrets: options.secrets, clock: options.clock,
      ...(options.registry === undefined ? {} : { registry: options.registry }),
      ...(options.onKill === undefined ? {} : { onKill: options.onKill }),
    });
    const genesis = options.admitGenesis === undefined ? {} : { admitGenesis: options.admitGenesis };
    const opened = await refusing(() => openPhase1({ store: options.store, writer, bundle: options.bundle, begun, campaign: options.campaign, written: options.written(), ...genesis, ...(options.reconcile === undefined ? {} : { reconcile: options.reconcile }) }));
    // Phase 1 ends here: everything owed found at this opening is eligible from this one instant (section 8).
    const phase1End = options.clock.now();
    // What is owed is read from the store as phase 1 left it: its own opening names the release whose
    // correction may now be owed (recovery.ts, `RecoveryOptions.owing`).
    const checked = await refusing(() => checkStore(options.store, options.bundle, genesis));
    options.requests?.seed(checked.fold.state);
    const waits = Waits.from(checked.commits);
    const occasions = Occasions.from(checked.commits);
    const notices = Notices.from(checked.commits);
    // One authoritative next sending per notice (section 9): the latest scheduling decision for its position. A
    // timer from an earlier decision is stale and dropped when taken, so a reconnect that lands inside a send, or
    // while the opening is gathering its items, never leaves two schedules running side by side (M1.18d-r0-F1).
    const schedules = new Map<string, number>();
    let decisions = 0;
    const noticeKey = (p: Position): string => `${p.commit}/${p.at}/${p.n}`;
    const noticeTimer = (raised: Position, at: number): NoticeTimer => {
      const schedule = ++decisions;
      schedules.set(noticeKey(raised), schedule);
      return { kind: 'timer', at, position: raised, administrative: true, raised, schedule };
    };
    const generation = checked.fold.state.generation;
    // A session's copy is queued once in a life (M1.19b-r0-F1): by `write`, for the commit it has just made durable,
    // or by the opening, for one owed in the commits it read before it wrote anything. No commit is both, and a serve
    // takes the item off the loop, so no guard is kept against a second copy of one session.
    const copyOwed = (copy: SessionCopy, at: number): CopyOwed => ({ kind: 'owed', at, entry: copy.entry, administrative: true, copy });
    const owedStart = (o: { readonly key: string; readonly kind: OccasionKind; readonly asOf: number }, at: number): OwedStart =>
      ({ kind: 'owed', at, entry: options.source(o), occasion: o.key, start: true });
    const write = async (order: Omit<WriteOrder, 'written'>): Promise<Written> => {
      // Judged under the writer, from every commit already durable and seen: never a wait on a closed occasion.
      if (order.wait !== undefined && occasions.state(order.wait.occasion) === 'closed') throw new OccasionClosed(order.wait.occasion);
      // No session is opened that nothing can anchor, whichever route writes it (section 10, A73; M1 round 1, S4).
      if (options.anchor === undefined && order.entries?.some(opensSession) === true) {
        throw new RangeError('a session is opened only with an anchor port: its receipt is published once its anchor is durable (Part 8, section 10)');
      }
      // A finding settles, in its own commit, every wait open on its occasion *found*, a glance's or `ask`'s receipt
      // with it (ruling #27; writer.ts, `SettleOrder`): the commit that closes an occasion committed carries them.
      // A settlement the caller gives for one of those waits must be the one the finding owes, the receipt with it;
      // any other is refused before the store is reached, so no glance is ever settled without its receipt
      // (M1.18f-r1-F1). The same one, given, is written once.
      const found = (order.records ?? [])
        .flatMap((r) => (r.kind === 'occasion closed' && r.outcome === 'committed' ? waits.onFinding(r.occasion) : []));
      const owed = new Map(found.map((s) => [s.token, canonicalJson(s)]));
      for (const s of order.settles ?? []) {
        const due = owed.get(s.token);
        // Only a finding settles a wait *found*: the commit that closes its occasion committed (section 5; the
        // ledger's "a wait settled found outside its finding's commit"). Written, any other is a book its next
        // opening refuses as damaged, so it is refused here, before the store (M1.18j's scope split).
        if (s.settled === 'found' && due === undefined) {
          throw new RangeError(`${s.token} is settled found only by its finding, the commit that closes its occasion committed; this commit doesn't`);
        }
        if (due !== undefined && canonicalJson(s) !== due) {
          throw new RangeError(`${s.token} is settled found by this commit's finding, with its receipt; the settlement given for it is not that one`);
        }
      }
      const given = new Set((order.settles ?? []).map((s) => s.token));
      const settles = [...(order.settles ?? []), ...found.filter((s) => !given.has(s.token))];
      const full = { ...order, ...(settles.length === 0 ? {} : { settles }), written: options.written() };
      const w = order.wait === undefined ? await writer.write(full) : await openingWait(full);
      // B12 durable: its anchor before anything is shown the commit (the waits, occasions, notices and requests), and
      // before the writer is let go, whichever route wrote it, a serve's or a request's (section 10; M1.19-r0-F1). An
      // anchor not confirmed may be durable or not, and the session is: the outcome is unknown, so the life is killed
      // (A72; M1 round 1, S4), never answered `engine-fault`, which says nothing was committed. The loop is stopped
      // here, since a serve's desk takes the rejection itself and the stop can't be left to whoever called.
      if (options.anchor !== undefined && holdsSessionOpening(w)) {
        try {
          await options.anchor(w.commit);
        } catch (error) {
          const killed = writer.kill(`the anchor of the session opened in commit ${w.commit} was not confirmed: ${String(error)}`, error);
          loop.halt(killed);
          throw killed;
        }
      }
      waits.observe(w);
      const before = new Set(occasions.owed().map((o) => o.key));
      occasions.observe(w);
      notices.observe(w);
      // A session opened, anchored: its copy is owed from now, taken under the writer in section 8's order (B21).
      const opened = options.copy === undefined ? undefined : sessionOpened(w);
      if (opened !== undefined) loop.add(copyOwed(opened, options.clock.now()));
      options.requests?.observe(w);
      // An occasion it made owed, by a run's failure or the steward's release, may start its next number now, in this life
      // (section 7), taken by the entry that made it owed, under the loop's hold and order like any owed item (G4).
      for (const o of occasions.owed()) if (!before.has(o.key)) loop.add(owedStart(o, options.clock.now()));
      // A wait it opened is the loop's to time from now on, as one found at opening is.
      if (order.wait !== undefined) loop.add(...waits.timers().filter((t) => t.wait === order.wait!.token));
      // A notice it raised is sent now, its commit durable (section 9).
      for (const { text } of w.records) {
        const r = JSON.parse(text) as { kind: string; position: Position };
        if (r.kind === 'notice raised') loop.add(noticeTimer({ commit: r.position.commit, at: r.position.at, n: r.position.n }, options.clock.now()));
      }
      return w;
    };
    // A commit that opens a wait: its deadline is stamped at the hand-in, so a wake-up is confirmed by the earliest it
    // can be (now, plus the wait) and must still cover the stamped deadline at the hand-in, or nothing is written and
    // it is armed again from the clock as it then reads (a clock stepped back makes the deadline earlier).
    const openingWait = async (order: WriteOrder): Promise<Written> => {
      for (;;) {
        await loop.armBy(options.clock.now() + WAIT_MS);
        try {
          return await writer.write({ ...order, covered: (deadline) => loop.covers(deadline) });
        } catch (error) {
          if (!(error instanceof WakeUpLost)) throw error;
        }
      }
    };
    // `due`: the deadline of the run's timer this failure takes, checked again at the hand-in (section 8).
    const fail = async (f: Failure, due?: number): Promise<void> => {
      const taking = due === undefined ? {} : { due };
      if (f.closes === undefined) {
        // Once durable, the occasion is owed again, and `write` owes its next number's start.
        await write({ records: f.records, ...taking });
        return;
      }
      const head = writer.head;
      if (f.closes === 'exhausted') {
        await write({ records: [...f.records, occasions.notice(f, options.campaign, { commit: head.commit + 1, at: head.chain.seq, n: f.records.length })], ...taking });
        return;
      }
      if (options.empty === undefined) throw new RangeError(`${f.run.key} closes empty, and this release gives no empty commit`);
      const batch = head.chain.seq + 1;
      await write({
        entries: [options.empty()],
        records: [...f.records, occasions.emptyClose(f, batch), occasions.notice(f, options.campaign, { commit: head.commit + 1, at: batch, n: f.records.length + 1 }, batch)],
        ...taking,
      });
    };
    // A timer's commit refused at its hand-in as not yet due (the clock stepped back after the serve read it)
    // wrote nothing: the timer goes back to the loop as it was, and is taken once due (M1.18c-r2-F1). A commit
    // the store was handed is never undone.
    const timer = async (item: WaitTimer | RunTimer, commit: () => Promise<unknown>): Promise<void> => {
      try {
        await commit();
      } catch (error) {
        if (!(error instanceof NotYetDue)) throw error;
        loop.add(item);
      }
    };
    const loop = new WriterLoop<T | OpeningItem>({
      clock: options.clock,
      wakeUps: options.wakeUps,
      // A stopped loop takes none of the requests' commits it holds: each is refused with its reason, a kill's included.
      onStop: (reason) => {
        for (const item of loop.items) if (isRequest(item)) item.failed(reason);
      },
      serve: async (item) => {
        const taken = pending.indexOf(item as T);
        if (taken >= 0) pending.splice(taken, 1);
        // A timer is due when the clock the writer reads reaches it, and a clock stepped back before it is
        // committed makes it not yet due again (section 8): the loop read the clock to select it, and this reads
        // it again. A live timer no longer due goes back to the loop as it was, the same item with its deadline
        // and position, and the loop arms a wake-up for it; a stale one (its wait settled, its run ended) writes
        // nothing and is dropped (M1.18c-r1-F1).
        if (isNoticeTimer(item)) {
          // An acknowledged notice is no longer sent, and its timer is dropped; one not yet due goes back.
          // A timer some later decision has superseded is dropped too.
          const k = notices.get(item.raised);
          if (k === undefined || k.acknowledged || schedules.get(noticeKey(item.raised)) !== item.schedule) return;
          const now = options.clock.now();
          if (item.at > now) {
            loop.add(item);
            return;
          }
          options.sendNotice?.({ notice: k.notice, position: k.position });
          // A reconnect during the send has already made the next decision (send again at once): keep it.
          if (schedules.get(noticeKey(item.raised)) === item.schedule) loop.add(noticeTimer(item.raised, now + NOTICE_RESEND_MS));
          return;
        }
        if (isRequest(item)) {
          // Decided now, on the state every commit taken before it left, and written as the very next commit. A decision
          // that throws wrote nothing: its caller is told, and the writer goes on.
          let order: Omit<WriteOrder, 'written'>;
          try {
            order = item.decide();
          } catch (error) {
            item.failed(error);
            return;
          }
          let written: Written;
          try {
            written = await write(order);
          } catch (error) {
            // A wait refused on a closed occasion wrote nothing and failed no write: the loop goes on, the caller is
            // told. Any other failure stops the loop before the caller is told, so nothing it then does is taken.
            const refused = error instanceof OccasionClosed;
            if (!refused) loop.halt(error);
            item.failed(error);
            if (refused) return;
            throw error;
          }
          item.wrote(written);
          return;
        }
        if (isReport(item)) {
          // Taken in section 8's order: a deadline due no later than the report's arrival was taken first and
          // ended the run, leaving the report nothing to do (ruling #22).
          const failure = occasions.onReport(item);
          if (failure !== undefined) await fail(failure);
          return;
        }
        if (isWaitTimer(item)) {
          if (waits.notYetDue(item.wait, options.clock.now())) {
            loop.add(item);
            return;
          }
          const order = waits.onTimer(item.wait);
          if (order !== undefined) await timer(item, () => write({ settles: [order], due: item.at }));
          return;
        }
        if (isCopyOwed(item)) {
          // A fault in the copy throws here, writing nothing: the serve's failure stops the loop, and the next opening
          // finds the copy owed again (section 10).
          const taken = await options.copy!(item.copy);
          const head = writer.head;
          await write({
            records: ['verified' in taken
              ? copyRecord(item.copy, generation, taken.verified)
              : copyFailedRecord(item.copy, options.campaign, generation, { commit: head.commit + 1, at: head.chain.seq, n: 0 })],
          });
          return;
        }
        if (isOwedStart(item)) {
          // The run's deadline is covered by a confirmed wake-up at the start's hand-in to the store, not merely
          // before it (Part 11, section 7): a wake-up spent meanwhile refuses the write, which wrote nothing, and
          // the start is armed and handed in again. If the deadline itself is reached first, the start is made
          // afresh, with a new deadline; a start not written is never sent.
          let drafts: NonNullable<ReturnType<Occasions['starting']>>;
          for (;;) {
            const now = options.clock.now();
            const starting = occasions.starting(item.occasion, generation, opened.life, now);
            if (starting === undefined) return;
            drafts = starting;
            const deadline = now + RUN_MS;
            try {
              await loop.armFor(deadline, (covered) => write({ records: drafts, deadline, covered }));
              break;
            } catch (error) {
              if (!(error instanceof ArmSpent)) throw error;
            }
          }
          const timers = occasions.timers().filter((t) => t.occasion === item.occasion);
          loop.add(...timers);
          if (options.onRunStarted !== undefined) {
            const started = drafts.find((d): d is RunStarted => d.kind === 'run started')!;
            const occasion: RunOccasion = { key: item.occasion, kind: started.occasion_kind, asOf: started.as_of };
            const packet = options.packet === undefined ? undefined : options.packet(opened.release, occasion, await bookThrough(options.store, started.as_of));
            for (const t of timers) options.onRunStarted(t.run, { release: opened.release, ...(packet === undefined ? {} : { packet }) });
          }
          return;
        }
        if (isRunTimer(item)) {
          const now = options.clock.now();
          if (occasions.notYetDue(item, now)) {
            loop.add(item);
            return;
          }
          const failure = occasions.onDeadline(item, now);
          if (failure !== undefined) await timer(item, () => fail(failure, item.at));
          return;
        }
        if (options.serve === undefined) throw new RangeError(`no serve for a ${item.kind} item`);
        await options.serve(item as T, base);
      },
    });
    const base = {
      writer, loop, waits, occasions, opened, checked, notices, write, arrive,
      request: (decide: () => Omit<WriteOrder, 'written'>, occasion?: string): Promise<Written> => new Promise((wrote, failed) => {
        if (loop.stopped) {
          failed(loop.stopReason);
          return;
        }
        loop.add({ kind: 'delivery', at: options.clock.now(), arrival: loop.arrival(), ...(occasion === undefined ? {} : { occasion }), decide, wrote, failed });
      }),
      untaken: (): readonly T[] => [...pending],
      report: (report: SupervisorReport): void => loop.add(deliver(report, options.clock.now(), loop.arrival())),
      reconnected: (): void => {
        loop.remove(isNoticeTimer);
        const now = options.clock.now();
        loop.add(...notices.reconnected().map((r) => noticeTimer(r.position, now)));
      },
    };
    const owed = owing(checked.fold.state, checked, options.owed);
    life = { ...base, owing: owed };
    return {
      owing: owed,
      loop,
      writer,
      items: [
        ...waits.timers(),
        ...occasions.owed().map((o) => owedStart(o, phase1End)),
        ...occasions.timers(),
        // Notices found unacknowledged are sent at once, never waiting for the opening to end (section 9).
        ...notices.unacknowledged().map((r) => noticeTimer(r.position, phase1End)),
        // Copies a fault interrupted: taken again at the same position (section 10; B21).
        ...(options.copy === undefined ? [] : copiesOwed(checked.commits).map((c) => copyOwed(c, phase1End))),
        ...(options.items?.(base) ?? []),
      ],
      ...(options.next === undefined ? {} : { next: options.next(base) }),
      ...(options.begun === undefined ? {} : { begun: options.begun(base, opened.release) }),
      // The hold is set and the opening's items given: what has arrived and not been taken, in order, is now the
      // loop's, at the instants it arrived, with this loop's arrival numbers; what arrives from now on goes straight in.
      onPhase: (phase) => {
        options.onPhase?.(phase);
        if (phase !== 2) return;
        const given = pending.map((a) => ({ ...a, arrival: loop.arrival() }) as T);
        pending = given;
        accepting = loop;
        // The loop is this life's own and has served nothing yet; a serve's failure stops it only once the serve's
        // promise settles, after this, so all are given. Any it then never takes stay pending for the next life.
        loop.add(...given);
      },
      correct: async (c) => {
        await write({ entries: [options.correction(c)] });
      },
    };
  }, options.limit);
  return life!;
}
