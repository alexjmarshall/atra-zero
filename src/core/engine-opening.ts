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
// run the last life left running is owed again, and the loop starts its next run in phase 3 (an owed item,
// taken by the entry that made it owed), with the cutoff its first run fixed. The wake-up for the run's
// deadline is confirmed before its *run started* is committed (Part 11, section 7); the deadline's timer,
// once due, commits the run's failure, *timed out*, with its close, empty commit and notice where the
// failure closes or exhausts the occasion (section 7). The run's request is sent by the caller
// (`onRunStarted`), once its start is durable.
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
import { WriterLoop } from './loop.ts';
import { checkStore, openPhase1, type Bundle, type CheckedStore, type Opened } from './opening.ts';
import { Occasions, RUN_MS, type Failure, type RunTimer } from './occasions.ts';
import type { Item, Owed } from './order.ts';
import type { Run } from './ledger.ts';
import { owing, begunAtOpening, type OwedOptions, type Owing } from './owed.ts';
import type { Clock, WakeUps } from './ports/clock.ts';
import type { Store } from './ports/store.ts';
import { openBook, type BegunStages, type NextStages } from './recovery.ts';
import type { SchemaSet } from './schema.ts';
import { isWaitTimer, Waits, type WaitTimer } from './waits.ts';
import { BookWriter, type WriteOrder, type WriterKilled, type WriterRegistry, type Written } from './writer.ts';

/** An occasion owed at opening, whose next run the loop starts: taken by the entry that made it owed (its cutoff). */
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
    // What is owed is read from the store as phase 1 left it: its own opening names the release whose
    // correction may now be owed (recovery.ts, `RecoveryOptions.owing`).
    const checked = await checkStore(options.store, options.bundle);
    const waits = Waits.from(checked.commits);
    const occasions = Occasions.from(checked.commits);
    const generation = checked.fold.state.generation;
    const write = async (order: Omit<WriteOrder, 'written'>): Promise<Written> => {
      const w = await writer.write({ ...order, written: options.written() });
      waits.observe(w);
      occasions.observe(w);
      return w;
    };
    const fail = async (f: Failure): Promise<void> => {
      if (f.closes === undefined) {
        await write({ records: f.records });
        return;
      }
      const head = writer.head;
      if (f.closes === 'exhausted') {
        await write({ records: [...f.records, occasions.notice(f, options.campaign, { commit: head.commit + 1, at: head.chain.seq, n: f.records.length })] });
        return;
      }
      if (options.empty === undefined) throw new RangeError(`${f.run.key} closes empty, and this release gives no empty commit`);
      const batch = head.chain.seq + 1;
      await write({
        entries: [options.empty()],
        records: [...f.records, occasions.emptyClose(f, batch), occasions.notice(f, options.campaign, { commit: head.commit + 1, at: batch, n: f.records.length + 1 }, batch)],
      });
    };
    const loop = new WriterLoop<T | OpeningItem>({
      clock: options.clock,
      wakeUps: options.wakeUps,
      serve: async (item) => {
        if (isWaitTimer(item)) {
          const order = waits.onTimer(item.wait);
          if (order !== undefined) await write({ settles: [order] });
          return;
        }
        if (isOwedStart(item)) {
          const now = options.clock.now();
          const drafts = occasions.starting(item.occasion, generation, opened.life, now);
          if (drafts === undefined) return;
          // The run's deadline is covered by a confirmed wake-up before its start is committed.
          await loop.armBy(now + RUN_MS);
          await write({ records: drafts });
          const timers = occasions.timers().filter((t) => t.occasion === item.occasion);
          loop.add(...timers);
          for (const t of timers) options.onRunStarted?.(t.run);
          return;
        }
        if (isRunTimer(item)) {
          const failure = occasions.onDeadline(item, options.clock.now());
          if (failure !== undefined) await fail(failure);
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
        ...occasions.owed().map(({ key, asOf }): OwedStart => ({ kind: 'owed', at: options.clock.now(), entry: asOf, occasion: key, start: true })),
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
