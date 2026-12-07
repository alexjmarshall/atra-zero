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
// Not here (M1.18d): notices to resend (notices.ts), held requests and submissions, catch-ups, a supervisor's
// reports, and arrivals during phase 2 (P8-L12); the caller's `serve` takes any other item it gives. What
// stays M3's: a `next`'s real stages, a fight's step and the opening's turn (`NextStages`, `BegunStages`),
// and the triggers that make an occasion owed before any run of it has started.
import type { EntryDraft } from './book.ts';
import type { Secrets } from './draw.ts';
import { ArmSpent, WriterLoop } from './loop.ts';
import { checkStore, openPhase1, type Bundle, type CheckedStore, type Opened } from './opening.ts';
import { Occasions, RUN_MS, type Failure, type RunTimer } from './occasions.ts';
import type { Item, Owed } from './order.ts';
import type { OccasionKind, Run } from './ledger.ts';
import { owing, begunAtOpening, type OwedOptions, type Owing } from './owed.ts';
import { NotYetDue, type Clock, type WakeUps } from './ports/clock.ts';
import type { Store } from './ports/store.ts';
import { openBook, type BegunStages, type NextStages } from './recovery.ts';
import type { SchemaSet } from './schema.ts';
import { isWaitTimer, Waits, type WaitTimer } from './waits.ts';
import { BookWriter, type WriteOrder, type WriterKilled, type WriterRegistry, type Written } from './writer.ts';

/**
 * An occasion owed, whose next run the loop starts: taken by the entry that made it owed (section 8), never its
 * packet's cutoff, which the run keeps for its packet. Owed at opening, it is eligible from the end of phase 1.
 */
export interface OwedStart extends Owed {
  readonly occasion: string;
  readonly start: true;
}

/** What the opening's loop takes of its own: waits' timers, owed occasions' starts and their runs' deadlines. */
export type OpeningItem = WaitTimer | OwedStart | RunTimer;

const isOwedStart = (item: Item): item is OwedStart => item.kind === 'owed' && (item as Partial<OwedStart>).start === true;
const isRunTimer = (item: Item): item is RunTimer => item.kind === 'timer' && (item as Partial<RunTimer>).run !== undefined;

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
  /** Real time, UTC, RFC 3339, read for each commit. */
  readonly written: () => string;
  /** The release's correction entry for a release that changes a view (Part 1, section 10; M1.13, M1.20). */
  readonly correction: (owed: NonNullable<Owing['correction']>) => EntryDraft;
  /** The open `next`'s stages and a begun step's or turn's, as the release has them (M3). */
  readonly next?: (life: Omit<Life<T>, 'owing'>) => NextStages;
  readonly begun?: (life: Omit<Life<T>, 'owing'>) => BegunStages;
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
  /** Called once a run's start is durable: its request is sent now (section 7). */
  readonly onRunStarted?: (run: Run) => void;
  /** Called once, when a write's outcome can't be known: the engine stops (A72). */
  readonly onKill?: (reason: WriterKilled) => void;
  /** At most this many openings in one process after known failed writes. */
  readonly limit?: number;
}

/** Opens the book from phase 1 to phase 3, and gives the life that took phase 3. */
export async function openEngine<T extends Item>(options: EngineOpening<T>): Promise<Life<T>> {
  let life: Life<T> | undefined;
  const begun = begunAtOpening(options.owed);
  await openBook(async () => {
    const writer = await BookWriter.open({
      store: options.store, schemas: options.schemas, secrets: options.secrets, clock: options.clock,
      ...(options.registry === undefined ? {} : { registry: options.registry }),
      ...(options.onKill === undefined ? {} : { onKill: options.onKill }),
    });
    const opened = await openPhase1({ store: options.store, writer, bundle: options.bundle, begun, campaign: options.campaign, written: options.written() });
    // Phase 1 ends here: everything owed found at this opening is eligible from this one instant (section 8).
    const phase1End = options.clock.now();
    // What is owed is read from the store as phase 1 left it: its own opening names the release whose
    // correction may now be owed (recovery.ts, `RecoveryOptions.owing`).
    const checked = await checkStore(options.store, options.bundle);
    const waits = Waits.from(checked.commits);
    const occasions = Occasions.from(checked.commits);
    const generation = checked.fold.state.generation;
    const owedStart = (o: { readonly key: string; readonly kind: OccasionKind; readonly asOf: number }, at: number): OwedStart =>
      ({ kind: 'owed', at, entry: options.source(o), occasion: o.key, start: true });
    const write = async (order: Omit<WriteOrder, 'written'>): Promise<Written> => {
      const w = await writer.write({ ...order, written: options.written() });
      waits.observe(w);
      occasions.observe(w);
      return w;
    };
    // `due`: the deadline of the run's timer this failure takes, checked again at the hand-in (section 8).
    const fail = async (f: Failure, due?: number): Promise<void> => {
      const taking = due === undefined ? {} : { due };
      if (f.closes === undefined) {
        await write({ records: f.records, ...taking });
        // The failure is durable: the occasion is owed again, and its next number may start now, in this life
        // (section 7), taken by the same entry, under the loop's hold and order like any owed item.
        const again = occasions.owed().find((o) => o.key === f.run.key);
        if (again !== undefined) loop.add(owedStart(again, options.clock.now()));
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
      serve: async (item) => {
        // A timer is due when the clock the writer reads reaches it, and a clock stepped back before it is
        // committed makes it not yet due again (section 8): the loop read the clock to select it, and this reads
        // it again. A live timer no longer due goes back to the loop as it was, the same item with its deadline
        // and position, and the loop arms a wake-up for it; a stale one (its wait settled, its run ended) writes
        // nothing and is dropped (M1.18c-r1-F1).
        if (isWaitTimer(item)) {
          if (waits.notYetDue(item.wait, options.clock.now())) {
            loop.add(item);
            return;
          }
          const order = waits.onTimer(item.wait);
          if (order !== undefined) await timer(item, () => write({ settles: [order], due: item.at }));
          return;
        }
        if (isOwedStart(item)) {
          // The run's deadline is covered by a confirmed wake-up at the start's hand-in to the store, not merely
          // before it (Part 11, section 7): a wake-up spent meanwhile refuses the write, which wrote nothing, and
          // the start is armed and handed in again. If the deadline itself is reached first, the start is made
          // afresh, with a new deadline; a start not written is never sent.
          for (;;) {
            const now = options.clock.now();
            const drafts = occasions.starting(item.occasion, generation, opened.life, now);
            if (drafts === undefined) return;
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
          for (const t of timers) options.onRunStarted?.(t.run);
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
    const base = { writer, loop, waits, occasions, opened, checked };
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
        ...(options.items?.(base) ?? []),
      ],
      ...(options.next === undefined ? {} : { next: options.next(base) }),
      ...(options.begun === undefined ? {} : { begun: options.begun(base) }),
      correct: async (c) => {
        await write({ entries: [options.correction(c)] });
      },
    };
  }, options.limit);
  return life!;
}
