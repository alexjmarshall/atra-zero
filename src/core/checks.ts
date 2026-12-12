// The writer's checks: what JSON Schema can't say about an entry, because it compares
// one field with another or one entry with another (Part 1, section 4's table; section
// 8, order and commitment). The writer runs them on a whole batch before it commits;
// one broken check refuses the whole batch, and nothing of it is written.
//
// Here (M1.9, and its second part M1.9b):
//   - the class's player is the payload's player (said, whispered, aside);
//   - the audience is that player's character alone (said, whispered);
//   - a whisper of gift cites an earlier return carrying a filled gift slot for that
//     player, and a whisper of imagination a memory entry close to him (section 5; Part
//     2, section 3's slot table). The gift slot is the `gift` field of `heart`'s
//     `result`, `ask`'s `devotion` and `confession`, and `next`'s `gift` part (whose
//     `who` is his character), each close to him; it is filled unless it is *nothing*
//     (index section 6.4, rule 4), and an empty string fills nothing either. No return
//     part carries an imagination slot: Part 5's `memory` world entry is that slot;
//   - a correction's class and audience are those of the entries it cites (section 10,
//     ruling #31), by `correctionVisibility` (M1.8), reading `cites`, `concerns` and a
//     narrowing's `narrows.entry` together (delivery reads the same three, M1.8's
//     `citedSequenceNumbers`), and requiring exactly what it computes (so two close
//     entries of different players give `{ "present": [] }`, not `none`);
//   - a person record's history lines are dated strictly before the fiction day of the
//     entry that writes it (ruling #32, section 20), and a player character's sheet
//     names him (section 14), for each route the specification names that is written in
//     M1: a prepared `person` (Part 6), and a return's `registered` part whose fields are
//     a `record:person` (Part 2, section 3);
//   - a world entry's `fields` validate against the schema its `what` names, and a world
//     entry whose `what` has no row is refused (Part 4, section 11, with Part 3's,
//     Part 5's, Part 6's and Part 9's rows); a prepared entry's `what`, `record` and
//     `known_to` validate as Part 6's `preparer:item`;
//   - a close world row's audience is its player's character alone: `memory`, `cue`
//     and `fight-stop`, and `roll` and `fight-raised` when written close (Part 3,
//     section 9; Part 5's dispatch);
//   - the warrant rule's check (section 9) is `warrantRefusal`, in `warrant.ts`, for the
//     routes that lay acts to call; none is built in M1 (its header names them);
//   - a choice sealed ahead is refused once a player message has arrived in its scene
//     since the narrator's last post, and a choice in answer names a player message in
//     its scene written after that post (section 8). A choice is a `choose` return's
//     `drawn`, `options` or `prevented` part (Part 2, section 3); its `refused`, `need`,
//     `registered` and `cue` parts choose nothing and are not held to it. A narrator's
//     post is any of its shown, whispered or aside entries (section 3).
//
// Not here, and whose:
//   - the batch's consecutive numbers, `batch` and `prev`: `buildBatch` (M1.1);
//   - the records `enter` writes (person history and sheet among them), and those a
//     correction's `writes` makes through `enter`: M2, the verbs (M1.13 answers `writes`
//     `not built` until then); a person record a `next`, `ask` or episode return makes
//     other than as `registered`: none is named in M1's parts;
//   - the audiences the dispatch tables leave to the step that writes the entry (the
//     man, the company, those who could see, the person who chose, and which player a
//     close entry is close to): the step's own writer, from M1.14 on for `next` and the
//     scheduler's rows (Part 4), M3 for an episode's (Part 3), and the knowledge
//     service (Part 5) for `memory`'s player and `session`;
//   - a declaration answering a pending stop in an open fight (Part 3, section 4.2): M3;
//   - speech: its heading, span and speaker, its audience by placement, placing quoted
//     words, drafts, `releases` and `accepts` (Part 2, section 2): M2, the calls and
//     posts that place them;
//   - the shown audience as the scene's company less a post's narrowing: M2, the post;
//   - which message a seal ahead governs at a table moment (`ext:table-moment`): later;
//   - Part 4, section 12's writer's checks (a drawing entry's `inputs` and `draw`, a
//     blind entry's salt, nights and envelopes, a second `pass`, the pledger's scene,
//     a blind draw's kind, `breaks_off`, nothing future written, the pass's reading, a
//     stop's company, the ritual's items): M3, with draws and the scheduler (PLAN.md);
//     its request row (a token in the book joins or returns its request): M1.10.
import { canonicalJson, type Json } from './canonical.ts';
import { citedSequenceNumbers, correctionVisibility, type Audience, type BookEntry, type CorrectionVisibilityOptions } from './audience.ts';
import type { EntryClass } from './book.ts';
import { julianDay, parseDate } from './julian.ts';
import { isTapAlone } from './ledger.ts';
import type { SchemaError, SchemaSet } from './schema.ts';

/** What the checks read of the book already written, and of its registry. */
export interface CheckBook {
  /** A committed entry by its number, decoded; undefined if there is none. */
  entry(seq: number): BookEntry | undefined;
  /** The character a player plays, by the registry; undefined if he plays none. */
  characterOf(player: string): string | undefined;
  /** The player a character is registered to, if any; left out, a player has only the character `characterOf` gives. */
  playerOf?(character: string): string | undefined;
  /** Narrowings in force, for a correction's audience (section 7). */
  readonly narrowings?: CorrectionVisibilityOptions['narrowings'];
}

export interface CheckContext {
  readonly book: CheckBook;
  readonly schemas: SchemaSet;
}

export type CheckName =
  | 'class-player'
  | 'audience-character'
  | 'whisper-voices'
  | 'correction-visibility'
  | 'history-date'
  | 'sheet-person'
  | 'world-dispatch'
  | 'prepared-dispatch'
  | 'sealed-ahead'
  | 'in-answer'
  | 'request-fields';

export interface CheckProblem {
  /** The entry's place in the batch, from 0. */
  readonly index: number;
  readonly check: CheckName;
  readonly reason: string;
  readonly errors?: readonly SchemaError[];
}

/** A batch the writer's checks refuse. Nothing of it is written. */
export class ChecksRefused extends Error {
  readonly problems: readonly CheckProblem[];
  constructor(problems: readonly CheckProblem[]) {
    const first = problems[0]!;
    super(`entry ${first.index} of the batch: ${first.check}: ${first.reason}`);
    this.name = 'ChecksRefused';
    this.problems = problems;
  }
}

/**
 * The world's dispatch: each `what` and the schema its `fields` validate against
 * (Part 4, section 11; Part 3, section 9; Part 5, A24 and A27; Part 6, section 12;
 * Part 9, A60 and A65).
 */
export const WORLD_SCHEMAS: Readonly<Record<string, string>> = Object.freeze({
  // Part 4, section 11
  span: 'urn:atra:zero:scheduler:span',
  due: 'urn:atra:zero:scheduler:due',
  prevented: 'urn:atra:zero:scheduler:prevented',
  lapsed: 'urn:atra:zero:scheduler:lapsed',
  unknown: 'urn:atra:zero:scheduler:unknown',
  landing: 'urn:atra:zero:scheduler:landing',
  night: 'urn:atra:zero:scheduler:night',
  envelope: 'urn:atra:zero:scheduler:envelope',
  weather: 'urn:atra:zero:record:weather',
  turn: 'urn:atra:zero:scheduler:turn',
  row: 'urn:atra:zero:scheduler:row',
  roll: 'urn:atra:zero:scheduler:roll',
  body: 'urn:atra:zero:scheduler:body',
  stroke: 'urn:atra:zero:scheduler:stroke',
  trial: 'urn:atra:zero:scheduler:trial',
  pass: 'urn:atra:zero:scheduler:pass',
  account: 'urn:atra:zero:record:account',
  // Part 6, section 12 (its A23)
  set: 'urn:atra:zero:preparer:set',
  answered: 'urn:atra:zero:preparer:answered',
  divergence: 'urn:atra:zero:preparer:divergence',
  // Part 3, section 9
  'fight-step': 'urn:atra:zero:episode:fight:step',
  'fight-joined': 'urn:atra:zero:episode:fight:joined',
  'fight-seal': 'urn:atra:zero:episode:fight:seal',
  'fight-exchange': 'urn:atra:zero:episode:fight:exchange',
  'fight-act': 'urn:atra:zero:episode:fight:act',
  wound: 'urn:atra:zero:episode:wound',
  'wound-course': 'urn:atra:zero:episode:wound-course',
  death: 'urn:atra:zero:record:death',
  'fight-nerve': 'urn:atra:zero:episode:fight:nerve',
  'fight-bid': 'urn:atra:zero:episode:fight:bid',
  'peace-cried': 'urn:atra:zero:episode:fight:peace-cried',
  'fight-raised': 'urn:atra:zero:episode:fight:raised',
  written: 'urn:atra:zero:episode:written',
  cue: 'urn:atra:zero:interface:cue',
  'fight-stop': 'urn:atra:zero:episode:fight:stop',
  'fight-to-heart': 'urn:atra:zero:episode:fight:to-heart',
  'fight-ended': 'urn:atra:zero:episode:fight:ended',
  'care-plan': 'urn:atra:zero:episode:care-plan',
  'care-done': 'urn:atra:zero:episode:care-done',
  'question-session': 'urn:atra:zero:episode:question-session',
  ratification: 'urn:atra:zero:episode:ratification',
  // Part 9, A65, in Part 3's dispatch
  reservation: 'urn:atra:zero:record:reservation',
  // Part 9, A60, in Part 3's dispatch
  'carried-move': 'urn:atra:zero:episode:carried-move',
  'carried-left': 'urn:atra:zero:episode:carried-left',
  'carried-arrived': 'urn:atra:zero:episode:carried-arrived',
  // Part 5, A24 and A27
  session: 'urn:atra:zero:knowledge:session',
  memory: 'urn:atra:zero:knowledge:memory',
});

const PREPARED_ITEM = 'urn:atra:zero:preparer:item';
const PERSON = 'urn:atra:zero:record:person';

function isObject(v: Json | undefined): v is { readonly [k: string]: Json } {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** The parts of a `choose` return that are the choice (Part 2, section 3). */
const CHOICE_PARTS: ReadonlySet<string> = new Set(['drawn', 'options', 'prevented']);

type Lookup = (seq: number) => BookEntry | undefined;

/** Every problem the writer's checks find in a batch, in entry order; empty if it stands. */
export function batchProblems(entries: readonly BookEntry[], context: CheckContext): readonly CheckProblem[] {
  const inBatch = new Map<number, BookEntry>();
  for (const e of entries) inBatch.set(e.seq, e);
  const lookup: Lookup = (seq) => inBatch.get(seq) ?? context.book.entry(seq);
  const problems: CheckProblem[] = [];
  entries.forEach((entry, index) => {
    const add = (check: CheckName, reason: string, errors?: readonly SchemaError[]) =>
      problems.push(errors === undefined ? { index, check, reason } : { index, check, reason, errors });
    checkEntry(entry, lookup, context, add);
  });
  return problems;
}

/** Runs the writer's checks on a batch, and refuses it whole if any fails. */
export function checkBatch(entries: readonly BookEntry[], context: CheckContext): void {
  const problems = batchProblems(entries, context);
  if (problems.length > 0) throw new ChecksRefused(problems);
}

type Add = (check: CheckName, reason: string, errors?: readonly SchemaError[]) => void;

function checkEntry(entry: BookEntry, lookup: Lookup, context: CheckContext, add: Add): void {
  const payload = entry.payload;
  switch (entry.kind) {
    case 'said':
    case 'whispered':
    case 'aside': {
      const player = payload.player;
      if (typeof player !== 'string' || !isCloseTo(entry.class, player)) {
        add('class-player', `the class must be close to the payload's player`);
      }
      // The character he names is registered to him, and he alone is the audience: however many he may have (M1 round 1, S5).
      if (entry.kind === 'said') {
        const { character } = payload;
        if (typeof player !== 'string' || typeof character !== 'string' || !plays(context.book, player, character)) add('audience-character', `the payload's character isn't registered to its player`);
        else if (!isCharacterAlone(entry.audience, character)) add('audience-character', `the audience must be ${character} alone`);
      }
      if (entry.kind === 'whispered') {
        const character = typeof player === 'string' ? context.book.characterOf(player) : undefined;
        if (character === undefined) add('audience-character', `the payload's player plays no character`);
        else if (!isCharacterAlone(entry.audience, character)) add('audience-character', `the audience must be ${character} alone`);
      }
      if (entry.kind === 'whispered') checkWhisper(entry, lookup, context, add);
      break;
    }
    case 'correction':
      checkCorrection(entry, lookup, context, add);
      break;
    case 'prepared':
      checkPrepared(entry, context, add);
      break;
    case 'world':
      checkWorld(entry, context, add);
      break;
    case 'return':
      if (payload.verb === 'choose' && typeof payload.part === 'string' && CHOICE_PARTS.has(payload.part)) {
        checkOrder(entry, lookup, add);
      }
      if (payload.part === 'registered' && isObject(payload.fields) && context.schemas.validate(PERSON, payload.fields).valid) {
        checkPerson(payload.fields, entry, add);
      }
      break;
    default:
      break;
  }
}

/** Whether `character` is registered to `player`. */
export function plays(registry: Pick<CheckBook, 'characterOf' | 'playerOf'>, player: string, character: string): boolean {
  return registry.playerOf === undefined ? registry.characterOf(player) === character : registry.playerOf(character) === player;
}

/** A request's admission, as far as the entry written from it is checked against it. */
export interface RequestFields {
  readonly operation: string;
  readonly sender: { readonly player?: string };
  readonly request: { readonly [field: string]: Json };
}

/**
 * What in the entry heading a desk request's batch isn't what its admission says (Part 8, section 5: who spoke is the
 * sender's credential, and the rest is the request's); undefined if nothing is, or the operation isn't one of the
 * four the desk writes an entry from. It compares two things already written, and runs no request again: a field the
 * request leaves out (its schema, which refused any such before it was written, requires each) is nothing to compare.
 */
export function requestFieldsProblem(entry: BookEntry, admission: RequestFields): string | undefined {
  const { payload } = entry;
  const { request, sender } = admission;
  const differs = (pairs: readonly (readonly [string, Json | undefined, Json | undefined])[]): string | undefined => {
    const found = pairs.find(([, wrote, asked]) => asked !== undefined && canonicalJson(wrote ?? null) !== canonicalJson(asked));
    return found && `the entry's ${found[0]} isn't its request's`;
  };
  switch (admission.operation) {
    case 'message':
      return differs([
        ['player', payload.player, sender.player], ['character', payload.character, request.character], ['text', payload.text, request.text],
        // Its declaration is the request's when it is a tap and nothing else, and no declaration otherwise.
        ['declares', payload.declares, isTapAlone(request) ? request.declares : null],
      ]);
    case 'aside':
      return differs([['player', payload.player, sender.player], ['text', payload.text, request.text]]);
    case 'session':
      return differs([['players', (payload.fields as { readonly players?: Json } | undefined)?.players, request.players]]);
    case 'correction': {
      const { salt: _salt, ...asked } = payload; // the engine's, when the entry is blind
      return differs([['payload', asked, request], ['fiction', entry.fiction as unknown as Json, request.speaks_of]]); // section 37
    }
    default:
      return undefined;
  }
}

function isCloseTo(cls: EntryClass, player: string): boolean {
  return typeof cls === 'object' && cls.close === player;
}

function isCharacterAlone(audience: Audience, character: string): boolean {
  if (!('present' in audience) || audience.present.length !== 1) return false;
  const party = audience.present[0]!;
  return 'who' in party && party.who === character;
}

function checkWhisper(entry: BookEntry, lookup: Lookup, context: CheckContext, add: Add): void {
  const { voice, voices, player } = entry.payload;
  if (voice !== 'imagination' && voice !== 'gift') return;
  if (typeof voices !== 'number' || !Number.isInteger(voices)) {
    add('whisper-voices', `a whisper of ${String(voice)} cites the return that gave it`);
    return;
  }
  const cited = voices < entry.seq ? lookup(voices) : undefined;
  if (cited === undefined) {
    add('whisper-voices', `the whisper cites ${voices}, which is not an earlier entry`);
    return;
  }
  if (typeof player !== 'string') return; // class-player has already refused it
  if (voice === 'gift') {
    if (!carriesGift(cited, player, context)) {
      add('whisper-voices', `a whisper of gift cites a return carrying a filled gift slot for ${player}`);
    }
    return;
  }
  const memory = cited.kind === 'world' && cited.payload.what === 'memory' && isCloseTo(cited.class, player);
  if (!memory) add('whisper-voices', `a whisper of imagination cites a memory entry close to ${player}`);
}

/** The return parts that carry a gift slot (Part 2, section 3, *The gift slot*). */
const GIFT_PARTS: ReadonlySet<string> = new Set(['heart:result', 'ask:devotion', 'ask:confession', 'next:gift']);

/** Whether `e` is a return carrying a filled gift slot for `player`. */
function carriesGift(e: BookEntry, player: string, context: CheckContext): boolean {
  if (e.kind !== 'return' || !isCloseTo(e.class, player)) return false;
  const { verb, part, fields } = e.payload as { verb?: Json; part?: Json; fields?: { readonly [k: string]: Json } };
  if (typeof verb !== 'string' || typeof part !== 'string' || !GIFT_PARTS.has(`${verb}:${part}`)) return false;
  const gift = fields?.gift;
  if (typeof gift !== 'string' || gift === '' || gift === 'nothing') return false;
  if (verb === 'next') {
    const character = context.book.characterOf(player);
    if (character === undefined || fields?.who !== character) return false;
  }
  return true;
}

function checkCorrection(entry: BookEntry, lookup: Lookup, context: CheckContext, add: Add): void {
  // Nobody learns of an entry through a correction he couldn't read himself (section 10), wherever it names it.
  const cited: BookEntry[] = [];
  for (const n of [...citedSequenceNumbers(entry)].sort((a, b) => a - b)) {
    const found = n < entry.seq ? lookup(n) : undefined;
    if (found === undefined) {
      add('correction-visibility', `the correction cites ${n}, which is not an earlier entry`);
      return;
    }
    cited.push(found);
  }
  if (cited.length === 0) return;
  const options: CorrectionVisibilityOptions = context.book.narrowings === undefined
    ? { asOf: entry.seq - 1 }
    : { narrowings: context.book.narrowings, asOf: entry.seq - 1 };
  const want = correctionVisibility(cited, options);
  if (canonicalJson(want.class as Json) !== canonicalJson(entry.class as Json)) {
    add('correction-visibility', `the correction's class must be ${canonicalJson(want.class as Json)}`);
  }
  if (audienceText(want.audience) !== audienceText(entry.audience)) {
    add('correction-visibility', `the correction's audience must be ${audienceText(want.audience)}`);
  }
}

/** An audience's canonical text, its present parties in a fixed order. */
function audienceText(audience: Audience): string {
  if (!('present' in audience)) return canonicalJson(audience as unknown as Json);
  const parties = audience.present.map((p) => canonicalJson(p as unknown as Json)).sort();
  return `{"present":[${parties.join(',')}]}`;
}

function checkPrepared(entry: BookEntry, context: CheckContext, add: Add): void {
  const { what, record, known_to } = entry.payload;
  const item: { [k: string]: Json } = { what: what ?? null, record: record ?? null };
  if (known_to !== undefined) item.known_to = known_to;
  const verdict = context.schemas.validate(PREPARED_ITEM, item);
  if (!verdict.valid) {
    add('prepared-dispatch', `the record does not validate as a prepared ${String(what)}`, verdict.errors);
    return;
  }
  if (what === 'person') checkPerson(record as { readonly [k: string]: Json }, entry, add);
  // A strange matter's unseen side (a presence) is blind; everything else prepared is sealed,
  // and every prepared entry is read by nobody (Part 6, section 4; Part 1, sections 5 and 11).
  checkVisibility(entry, what === 'presence' ? BN : SN, 'prepared-dispatch', `prepared ${String(what)}`, add);
}

/** A person record's history and sheet (section 14), as written by `entry`. */
function checkPerson(record: { readonly [k: string]: Json }, entry: BookEntry, add: Add): void {
  const today = dayNumber((entry.fiction as { readonly day?: Json }).day);
  const history = record.history;
  if (Array.isArray(history)) {
    history.forEach((line, i) => {
      const day = dayNumber((line as { readonly day?: Json }).day);
      if (today === undefined || day === undefined || day >= today) {
        add('history-date', `history line ${i} must be dated before the entry's fiction day`);
      }
    });
  }
  if (record.player !== undefined) {
    const sheet = record.sheet as { readonly person?: Json } | undefined;
    if (sheet?.person !== record.handle) add('sheet-person', `a player character's sheet names him`);
  }
}

function dayNumber(day: Json | undefined): number | undefined {
  if (typeof day !== 'string') return undefined;
  try {
    return julianDay(parseDate(day));
  } catch {
    return undefined;
  }
}

type ClassKind = 'patent' | 'sealed' | 'blind' | 'close';
/** The class a row allows, and its audience where the table fixes it: `none`, or a landing's destination. */
interface Visibility {
  readonly class: readonly ClassKind[];
  readonly audience?: 'none' | 'landing';
}
const S: Visibility = { class: ['sealed'] };
const SN: Visibility = { class: ['sealed'], audience: 'none' };
const BN: Visibility = { class: ['blind'], audience: 'none' };
const P: Visibility = { class: ['patent'] };
const C: Visibility = { class: ['close'] };
const CS: Visibility = { class: ['close', 'sealed'] };

/**
 * Each world row's class, and its audience where the dispatch tables fix it (Part 4, section 11;
 * Part 3, section 9, with Part 9's A60 and A65; Part 5's dispatch; Part 6, section 12). Who the
 * man, the company or those who could see are, and which player a close entry is close to, need
 * the step that writes the entry: its writer checks them there.
 */
export const WORLD_VISIBILITY: Readonly<Record<string, Visibility>> = Object.freeze({
  span: SN,
  due: S,
  prevented: SN,
  lapsed: SN,
  unknown: { class: ['sealed', 'blind'], audience: 'none' },
  landing: { class: ['sealed'], audience: 'landing' },
  night: BN,
  envelope: BN,
  weather: SN,
  turn: SN,
  row: S,
  roll: CS,
  body: S,
  stroke: SN,
  trial: SN,
  pass: SN,
  account: BN,
  set: SN,
  answered: SN,
  divergence: SN,
  'fight-step': SN,
  'fight-joined': SN,
  'fight-seal': S,
  'fight-exchange': P,
  'fight-act': P,
  wound: S,
  'wound-course': BN,
  death: P,
  'fight-nerve': S,
  'fight-bid': S,
  'peace-cried': P,
  'fight-raised': CS,
  written: SN,
  cue: C,
  'fight-stop': C,
  'fight-to-heart': SN,
  'fight-ended': SN,
  'care-plan': SN,
  'care-done': SN,
  'question-session': S,
  ratification: S,
  reservation: SN,
  'carried-move': SN,
  'carried-left': P,
  'carried-arrived': P,
  session: { class: ['patent'], audience: 'none' },
  memory: C,
});

function classKind(c: EntryClass): ClassKind {
  return typeof c === 'string' ? c : 'close';
}

/** Refuses an entry whose class or fixed audience isn't its row's, however valid its payload. */
function checkVisibility(entry: BookEntry, row: Visibility, rule: 'world-dispatch' | 'prepared-dispatch', what: string, add: Add): void {
  if (!row.class.includes(classKind(entry.class))) add(rule, `a ${what} entry is ${row.class.join(' or ')}`);
  if (row.audience === 'none' && !('none' in entry.audience)) add(rule, `a ${what} entry's audience is none`);
  if (row.audience === 'landing' && !('landing' in entry.audience)) add(rule, `a ${what} entry's audience is its destination`);
}

function checkWorld(entry: BookEntry, context: CheckContext, add: Add): void {
  const what = entry.payload.what;
  const schema = typeof what === 'string' && Object.hasOwn(WORLD_SCHEMAS, what) ? WORLD_SCHEMAS[what] : undefined;
  if (schema === undefined) {
    add('world-dispatch', `no world entry is written as ${JSON.stringify(what)}`);
    return;
  }
  const fields = entry.payload.fields ?? null;
  const verdict = context.schemas.validate(schema, fields);
  if (!verdict.valid) add('world-dispatch', `the fields do not validate as ${schema}`, verdict.errors);
  // Part 1, sections 14 and 22 (M1.ADI): a death's id is the entry that first wrote it, read from the book
  // into the view. The shared record schema allows it for the view; a stored death never carries it, whatever
  // its value (a prepared death is refused it by preparer:item; M1.9d).
  if (what === 'death' && typeof fields === 'object' && fields !== null && !Array.isArray(fields) && Object.hasOwn(fields, 'id')) {
    add('world-dispatch', 'a stored death carries no id: its id is the entry that first wrote it, read from the book');
  }
  const row = WORLD_VISIBILITY[what as string];
  if (row !== undefined) checkVisibility(entry, row, 'world-dispatch', what as string, add);
  // A close row's audience is his character alone, whichever player the step chose.
  if (typeof entry.class === 'object') {
    const character = context.book.characterOf(entry.class.close);
    if (character === undefined) add('world-dispatch', `a close ${String(what)} entry's player plays no character`);
    else if (!isCharacterAlone(entry.audience, character)) add('world-dispatch', `a close ${String(what)} entry's audience is ${character} alone`);
  }
}

function isPlayerMessage(e: BookEntry): boolean {
  return e.kind === 'said';
}

function isPost(e: BookEntry): boolean {
  return e.writer === 'narrator' && (e.kind === 'shown' || e.kind === 'whispered' || e.kind === 'aside');
}

/** The number of the narrator's last post in the entry's scene before it, or 0 for none. */
function lastPost(entry: BookEntry, lookup: Lookup): number {
  const scene = entry.scene ?? null;
  const floor = scene ?? 1;
  for (let s = entry.seq - 1; s >= floor; s--) {
    const e = lookup(s);
    if (e !== undefined && (e.scene ?? null) === scene && isPost(e)) return s;
  }
  return 0;
}

function checkOrder(entry: BookEntry, lookup: Lookup, add: Add): void {
  const scene = entry.scene ?? null;
  const post = lastPost(entry, lookup);
  if (entry.answers === undefined) {
    for (let s = entry.seq - 1; s > post && s >= (scene ?? 1); s--) {
      const e = lookup(s);
      if (e !== undefined && (e.scene ?? null) === scene && isPlayerMessage(e)) {
        add('sealed-ahead', `a player message (${s}) has arrived since the narrator's last post: seal in answer`);
        return;
      }
    }
    return;
  }
  const n = entry.answers;
  const answered = n < entry.seq ? lookup(n) : undefined;
  if (answered === undefined || !isPlayerMessage(answered) || (answered.scene ?? null) !== scene || n <= post) {
    add('in-answer', `a choice in answer names a player message in its scene since the narrator's last post`);
  }
}
