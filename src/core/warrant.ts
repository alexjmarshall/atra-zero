// The warrant rule (Part 1, section 9; X4): an entry that lays an act on a person names
// its warrant, and the engine refuses it without one.
//
// Here (M1.9b): the check itself, as one function the routes that lay acts call with the
// act's person, its row of section 9's table and the entries it cites. It tests what
// section 9 says the engine checks, and nothing more: the cited entry exists; it is
// earlier; it is of the right kind; and its author or actor is the person the act is laid
// on (the said entry's player plays him; the choice is his; the due step's actor is he).
// What it cannot check, that the message or the choice *means* the act, is the narrator's
// reading, correctable by the steward (section 10). Its refusal is `no-warrant` (Part 2,
// section 2's refusals) with what would let the act stand: *cite his message*, or *seal
// his choice first*.
//
// The right kind, by row:
//   - on a player character: a `said` entry whose player plays him (any act);
//   - on anyone else, for a wrong or its answer, a bond, an act pressing a player character
//     in money, or a public act before witnesses: his `choose` return (part `drawn`, whose
//     `person` is he, or `enter`'s `drawn`, the same fields, Part 2, section 3); or the due
//     step that brings it (a `due` world entry that code drew, `ran` "drawn by code", whose
//     dated entry's actor, `who`, is he; or his `choose` return's `prevented`, where the
//     branch's `if_prevented` set something going, Part 2, section 7); or the engine return
//     that made the act;
//   - on anyone, by the engine itself: the return or world entry that wrote it.
//
// "The engine return that made the act" and "the return or world entry that wrote it" are
// facts of the route that writes the act, not of the cited entry: a weather report or a roll
// does not say which act it made. So the route names that entry as the act's `madeBy`, a
// typed input every such route must supply, and the check admits that entry and no other
// by these two routes (M1.9b round 0, F1). Without it, only the person's own choice or due
// step can stand for an act on anyone else, and nothing for an act the engine lays itself.
// Even when named, a part that makes no act (a refusal, a need, a registration, a cue, an
// `ask`'s weather, a `choose`'s options) and another person's choice are refused, and a due
// step still waiting for the narrator's ruling has brought nothing (F2).
//
// Not here, and whose: which entries lay an act, and on whom, is read from the typed
// fields of the route that writes them, and none of those routes is built in M1:
//   - `enter`'s six shapes (Part 2, section 9), whose call carries `cites`: M2, the verbs;
//   - a correction's `writes`, taken as `enter` calls (section 10): M1.13 answers them
//     `not built` until M2, which calls this check on them as on any `enter`;
//   - a wrong written at a blow, with its warrant (Part 3, section 4.3), a care plan's
//     consent (Part 3, section 7), custody taken on a seizer's sealed choice: M3, the
//     episodes;
//   - an effect applied at a due step, which may lay an act only on the entry's actor
//     (`effect-not-his`, Part 6, section 7), and the preparer's warrants (`not-in-reach`,
//     Part 6, section 9): M3, with the scheduler and the preparer.
import type { BookEntry } from './audience.ts';
import { plays } from './checks.ts';

/** Section 9's three rows. */
export type WarrantRow =
  /** The act is laid on a player character: any act. */
  | 'player'
  /** On anyone else: a wrong or its answer, a bond, money pressing a player character, a public act. */
  | 'other'
  /** On anyone, by the engine itself: a word broken, a printed slight, a cheat exposed, a wound from a blow. */
  | 'engine';

export interface WarrantAct {
  /** The person the act is laid on, by handle. */
  readonly on: string;
  /** For an act the engine lays itself, `engine`; otherwise the row follows from `on`. */
  readonly byEngine?: boolean;
  /**
   * The entry the writing route knows made the act, by number: the engine return that made
   * it, or (for an act the engine lays itself) the return or world entry that wrote it.
   * Absent, neither of those routes can warrant the act.
   */
  readonly madeBy?: number;
}

/** What the check reads of the book and its registry. */
export interface WarrantBook {
  /** A committed entry (or one earlier in the same batch) by its number. */
  entry(seq: number): BookEntry | undefined;
  /** The character a player plays, by the registry. */
  characterOf(player: string): string | undefined;
  /** The player who plays a character, by the registry; undefined for anyone else. */
  playerOf(character: string): string | undefined;
}

export interface WarrantRefusal {
  readonly why: 'no-warrant';
  readonly rule: string;
  readonly stands_if: string;
  /** Why each cited entry failed, for the narrator and the tests. */
  readonly reasons: readonly string[];
}

const RULE = 'Part 1, section 9';

/** The row an act falls under. */
export function warrantRow(act: WarrantAct, book: WarrantBook): WarrantRow {
  if (act.byEngine === true) return 'engine';
  return book.playerOf(act.on) !== undefined ? 'player' : 'other';
}

/**
 * Refuses an act laid on a person unless one of the entries it cites is its warrant;
 * undefined if it stands. `seq` is the number of the entry that lays the act.
 */
export function warrantRefusal(act: WarrantAct, seq: number, cites: readonly number[], book: WarrantBook): WarrantRefusal | undefined {
  const row = warrantRow(act, book);
  const reasons: string[] = [];
  for (const n of cites) {
    const reason = whyNot(row, act, seq, n, book);
    if (reason === undefined) return undefined;
    reasons.push(reason);
  }
  if (cites.length === 0) reasons.push('nothing is cited');
  return { why: 'no-warrant', rule: RULE, stands_if: standsIf(row, act.on), reasons };
}

function standsIf(row: WarrantRow, on: string): string {
  switch (row) {
    case 'player': return `cite his message: a said entry, earlier in the book, by the player who plays ${on}`;
    case 'other': return `seal his choice first: cite ${on}'s choose return, the due step whose actor he is, or the engine return that made the act`;
    case 'engine': return `cite the return or world entry that wrote it`;
  }
}

/** Why entry `n` is not the act's warrant; undefined if it is. */
function whyNot(row: WarrantRow, act: WarrantAct, seq: number, n: number, book: WarrantBook): string | undefined {
  const on = act.on;
  if (n >= seq) return `${n} is not earlier than ${seq}`;
  const cited = book.entry(n);
  if (cited === undefined) return `${n} is not in the book`;
  switch (row) {
    case 'player': {
      if (cited.kind !== 'said') return `${n} is not a said entry`;
      // As him, by the player he is registered to: the writer's own relation (checks.ts, `plays`).
      const { player, character } = cited.payload;
      if (typeof player !== 'string' || character !== on || !plays(book, player, on)) return `${n} is not by the player who plays ${on}`;
      return undefined;
    }
    case 'other': {
      if (cited.kind === 'return' && cited.writer === 'engine') {
        const { verb, part, fields } = cited.payload as { verb?: unknown; part?: unknown; fields?: { readonly [k: string]: unknown } };
        if (part === 'refused') return `${n} is a refusal`;
        // His choice: `choose`'s drawn, or `enter`'s drawn (the same fields).
        if ((verb === 'choose' || verb === 'enter') && part === 'drawn') {
          return fields?.person === on ? undefined : `${n} is another's choice`;
        }
        // The due step his ruling prevented: it brings an act only where its if_prevented
        // set something going.
        if (verb === 'choose' && part === 'prevented') {
          if (fields?.person !== on) return `${n} is another's due step`;
          const follows = fields.follows;
          return Array.isArray(follows) && follows.length > 0 ? undefined : `${n} is a due step prevented with nothing set going`;
        }
        const notAct = makesNoAct(verb, part);
        if (notAct !== undefined) return `${n} is ${notAct}, which makes no act`;
        return act.madeBy === n ? undefined : `${n} is not the engine return the route names as having made the act`;
      }
      if (cited.kind === 'world' && cited.writer === 'engine' && cited.payload.what === 'due') {
        const ran = (cited.payload.fields as { readonly ran?: unknown } | undefined)?.ran;
        if (ran !== 'drawn by code') return `${n} is a due step still waiting for the narrator's ruling`;
        const actor = dueActor(cited, book);
        return actor === on ? undefined : `${n} is a due step whose actor is ${actor ?? 'not known'}`;
      }
      return `${n} is not his choice, a due step of his, or the engine return that made the act`;
    }
    case 'engine': {
      if ((cited.kind === 'return' || cited.kind === 'world') && cited.writer === 'engine') {
        if (cited.kind === 'return') {
          const { verb, part, fields } = cited.payload as { verb?: unknown; part?: unknown; fields?: { readonly follows?: unknown } };
          if (part === 'refused') return `${n} is a refusal`;
          const notAct = makesNoAct(verb, part);
          if (notAct !== undefined) return `${n} is ${notAct}, which makes no act`;
          // A prevented due step draws nothing (Part 2, section 7); it writes an act only
          // where its if_prevented set something going, on whomever that falls.
          if (verb === 'choose' && part === 'prevented' && !(Array.isArray(fields?.follows) && fields.follows.length > 0)) {
            return `${n} is a due step prevented with nothing set going, which makes no act`;
          }
        } else if (cited.payload.what === 'due' && (cited.payload.fields as { readonly ran?: unknown } | undefined)?.ran !== 'drawn by code') {
          return `${n} is a due step still waiting for the narrator's ruling, which has written nothing`;
        }
        return act.madeBy === n ? undefined : `${n} is not the entry the route names as having written the act`;
      }
      return `${n} is not the return or world entry that wrote it`;
    }
  }
}

/** Return parts that make no act on anyone (Part 2, section 3's table), named for the refusal. */
function makesNoAct(verb: unknown, part: unknown): string | undefined {
  switch (part) {
    case 'need': return 'a need';
    case 'registered': return 'a registration';
    case 'cue': return 'a cue';
  }
  if (verb === 'ask' && part === 'weather') return "an ask's weather";
  if (verb === 'choose' && part === 'options') return "a choose return's options, not a choice drawn";
  return undefined;
}

/** The actor of the dated entry a `due` world entry brings: its prepared record's `who`. */
function dueActor(step: BookEntry, book: WarrantBook): string | undefined {
  const n = (step.payload.fields as { readonly entry?: unknown } | undefined)?.entry;
  if (typeof n !== 'number') return undefined;
  const dated = book.entry(n);
  if (dated === undefined || dated.kind !== 'prepared' || dated.payload.what !== 'dated-entry') return undefined;
  const who = (dated.payload.record as { readonly who?: unknown } | undefined)?.who;
  return typeof who === 'string' ? who : undefined;
}
