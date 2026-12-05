// The fold of the request ledger (Part 8, section 9, step 2; P8-I5). Each commit is one
// transition, judged whole against the state before it, so the order of the records
// inside it decides nothing (section 28). An unlawful commit changes nothing, and every
// rule it breaks is named.
//
// The fold reads only commits, so it leaves to others:
// - whether a receipt names only entries its sender may read, and opening's checks of the
//   book and the restore journal (M1.17);
// - whether a released event is a real candidate, beyond its batch being durable: M2
//   computes the candidates.
import { canonicalJson } from './canonical.ts';
import {
  RECORD_SCHEMA,
  requestDigest,
  submissionToken,
  type Admission,
  type EventId,
  type LedgerRecord,
  type Notice,
  type OccasionClosed,
  type OccasionKind,
  type Position,
  type Reader,
  type Receipt,
  type Run,
  type RunEnded,
  type Stream,
  type WaitOpened,
  type WaitSettled,
} from './ledger.ts';
import type { StoredCommit } from './ports/store.ts';
import type { SchemaSet } from './schema.ts';
import { readJson } from './strict-json.ts';

export type Rule =
  // The commit and its records
  | 'commit numbers not consecutive'
  | 'a commit with nothing in it'
  | 'an entry that is not canonical JSON'
  | 'a gap in the book'
  | 'a commit holding other than one batch'
  | 'a record that is not canonical JSON'
  | "a record breaking its kind's schema"
  | "a record out of its commit's place"
  // Requests
  | 'a second admission for one token'
  | 'an admission of another generation'
  | 'an admission with a wrong digest'
  | "an admission without its request's first commit"
  | "a request whose from isn't its sender's"
  | "a submission whose token isn't its run's and ordinal's"
  | 'a submission admitted for a run not running'
  | 'a submission admitted without its answer in its commit'
  | 'a batch carrying a token never admitted'
  | 'a batch written for an answered request'
  | 'a receipt with no admission'
  | 'a second receipt for one token'
  | 'a receipt of another generation than its admission'
  | 'a receipt settled at another entry than its commit'
  | 'a receipt not naming exactly the batches that carry its token'
  | 'a receipt naming an entry not yet written'
  | 'a receipt not naming exactly the records its request wrote'
  | 'a receipt not answering as its wait was settled'
  | "a glance's answer given to a request that is no glance"
  | "a waiting receipt not referring to its wait's step"
  | "a found receipt not referring to its finding's entries"
  | "a glance's settlement without its receipt in its commit"
  | "a fifth refusal without its run's failure in its commit"
  // Waits
  | 'a wait opened with no admission'
  | 'a wait opened twice for one token'
  | 'a wait opened for an answered request'
  | 'a wait opened on a closed occasion'
  | "a wait settled that wasn't open"
  | "a wait settled found outside its finding's commit"
  | 'a finding leaving a wait on its occasion open'
  // The preparer's runs and occasions
  | 'a run started outside the current generation and life'
  | 'a run started for a closed occasion'
  | "a run numbered other than its occasion's failures plus one"
  | 'a run started while another of its occasion runs'
  | "a run of another kind than its occasion's"
  | 'a run with a packet cutoff not yet written'
  | 'a rerun with another packet cutoff'
  | 'a run started on no release of its occasion'
  | "a number's first run not using its release in its commit"
  | "a run ended that wasn't running"
  | 'a run interrupted outside an opening'
  | "a run failed for refusals it didn't have"
  | "a committed run without its batch, its submission's admission and receipt and its close in one commit"
  | 'a second failure without its empty commit, close and notice in one commit'
  | 'a finding exhausted without its notice in the same commit'
  | 'an occasion closed twice'
  | "a close of another kind than its occasion's"
  | 'a close with no committed run in its commit'
  | 'an empty close with no failures to justify it'
  // The steward's releases and notices
  | 'a release granted for an occasion not exhausted, or with a number authorised'
  | 'a second release granted while one is unused'
  | 'a release used that was never granted'
  | 'a release used twice'
  | "a release used outside its run's start"
  | "a steward's record without its request's receipt in its commit"
  | 'a notice not naming the record that raised it'
  | 'a notice raised without its cause'
  | 'a notice acknowledged that was never raised'
  | 'a notice acknowledged twice'
  // Readers' streams
  | "a release of a stream that isn't its reader's"
  | 'a release of another generation'
  | "a release not starting at the reader's frontier"
  | 'a release not moving the frontier'
  | 'a withheld event outside its interval'
  | "a release of an event whose batch isn't durable"
  // Openings, copies and generations
  | 'an opening commit holding more than the opening'
  | "an opening in another generation than the store's"
  | 'an opening not beginning a new life'
  | "an opening leaving an earlier life's run running"
  | 'a dropped tail recorded twice'
  | 'a dropped tail without its notice'
  | 'a generation not alone in its commit'
  | 'a generation not greater than the one before'
  | 'a generation greater than its counter'
  | 'a copy recorded in another generation'
  | "a copy holding no session's receipt";

export interface Fault {
  readonly rule: Rule;
  /** The token, occasion or other thing it concerns. */
  readonly what: string;
}

export interface Request {
  readonly admission: Admission;
  /** The first entry of every batch it has written. */
  readonly batches: readonly number[];
  readonly wait?: { readonly opened: WaitOpened; readonly settled?: WaitSettled };
  /** Absent while the request is open. */
  readonly receipt?: Receipt;
}

export interface Occasion {
  readonly kind: OccasionKind;
  /** The packet's cutoff, the same for every run. */
  readonly asOf: number;
  /** Completed failures. An interruption is never one. */
  readonly failures: number;
  /** The run started and not ended, with the ordinals of its refused submissions. */
  readonly running?: { readonly run: Run; readonly refused: ReadonlySet<number> };
  /** The release that authorises the next number, until that number completes. */
  readonly grant?: { readonly position: Position; readonly used: boolean };
  readonly closed?: OccasionClosed;
}

/** How far one reader's stream has been released, and what was withheld for good. */
export interface Frontier {
  readonly reader: Reader;
  readonly stream: Stream;
  readonly through: EventId;
  readonly withheld: readonly EventId[];
}

interface Place {
  /** The last commit, and the book's last entry. */
  readonly commit: number;
  readonly seq: number;
  readonly generation: number;
  /** The latest opening's life, and the release it runs under. Life 0: never opened. */
  readonly life: number;
  readonly release: string | undefined;
  /** False from a restore's installation until the opening that follows it. */
  readonly opened: boolean;
}

export interface LedgerState extends Place {
  readonly requests: ReadonlyMap<string, Request>;
  readonly occasions: ReadonlyMap<string, Occasion>;
  /** By `frontierKey`. */
  readonly frontiers: ReadonlyMap<string, Frontier>;
  /** By `positionKey` of the record that raised it. */
  readonly notices: ReadonlyMap<string, { readonly notice: Notice; readonly acknowledged: boolean }>;
  /** The tail reports an opening has recorded. */
  readonly tails: ReadonlySet<string>;
}

export function positionKey(p: Position): string {
  return `${p.commit}/${p.at}/${p.n}`;
}

export function frontierKey(reader: Reader, stream: Stream): string {
  return canonicalJson([reader.party, reader.player ?? null, stream]);
}

const STREAMS: Readonly<Record<Reader['party'], readonly Stream[]>> = {
  table: ['book', 'asides'],
  narrator: ['hand-offs'],
  steward: ['steward'],
};

interface Parsed {
  readonly commit: number;
  readonly seq: number;
  readonly batch?: { readonly first: number; readonly last: number; readonly request?: string };
  readonly records: readonly LedgerRecord[];
}

type Kind = LedgerRecord['kind'];
type OfKind<K extends Kind> = Extract<LedgerRecord, { kind: K }>;

const samePosition = (a: Position, b: Position): boolean => positionKey(a) === positionKey(b);
const sameRun = (a: Run, b: Run): boolean => a.key === b.key && a.n === b.n && a.generation === b.generation && a.life === b.life;
const order = (a: EventId, b: EventId): number => a.at - b.at || a.n - b.n;

/** Whether two lists hold the same things, each once, in any order. */
function same<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && new Set(b).size === b.length && new Set([...a, ...b]).size === a.length;
}

/** The items whose key an earlier item already has. */
function repeats<T>(items: readonly T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => seen.size === seen.add(key(item)).size);
}

export class LedgerFold {
  readonly #schemas: SchemaSet;
  readonly #requests = new Map<string, Request>();
  readonly #occasions = new Map<string, Occasion>();
  readonly #frontiers = new Map<string, Frontier>();
  readonly #notices = new Map<string, { readonly notice: Notice; readonly acknowledged: boolean }>();
  readonly #tails = new Set<string>();
  /** The first entry of every batch. */
  readonly #batches = new Set<number>();
  #place: Place = { commit: 0, seq: 0, generation: 1, life: 0, release: undefined, opened: false };

  constructor(schemas: SchemaSet) {
    this.#schemas = schemas;
  }

  /** The state after the last lawful commit. Its maps go on changing with the fold. */
  get state(): LedgerState {
    return {
      ...this.#place,
      requests: this.#requests,
      occasions: this.#occasions,
      frontiers: this.#frontiers,
      notices: this.#notices,
      tails: this.#tails,
    };
  }

  /** The rules this commit would break if it came next; none if it is lawful. Changes nothing. */
  check(stored: StoredCommit): readonly Fault[] {
    return this.#judge(stored).faults;
  }

  /** Takes the next commit. If it breaks any rule, names them all and changes nothing. */
  take(stored: StoredCommit): readonly Fault[] {
    const { parsed, faults } = this.#judge(stored);
    if (faults.length === 0) this.#apply(parsed);
    return faults;
  }

  #judge(stored: StoredCommit): { readonly parsed: Parsed; readonly faults: readonly Fault[] } {
    const faults: Fault[] = [];
    const bad = (rule: Rule, what: string | number): void => void faults.push({ rule, what: String(what) });
    const parsed = this.#parse(stored, bad);
    // The other rules read typed records, so a commit that isn't well formed stops here.
    if (faults.length === 0) this.#check(parsed, bad);
    return { parsed, faults };
  }

  #parse(stored: StoredCommit, bad: (rule: Rule, what: string | number) => void): Parsed {
    const { commit } = stored;
    if (commit !== this.#place.commit + 1) bad('commit numbers not consecutive', commit);
    if (stored.entries.length + stored.records.length === 0) bad('a commit with nothing in it', commit);

    const first = this.#place.seq + 1;
    const last = this.#place.seq + stored.entries.length;
    let request: string | undefined;
    for (const [i, { seq, text }] of stored.entries.entries()) {
      const entry = readObject(text);
      if (entry === undefined) {
        bad('an entry that is not canonical JSON', seq);
        continue;
      }
      if (seq !== first + i || entry.seq !== seq) bad('a gap in the book', seq);
      if (entry.batch !== first) bad('a commit holding other than one batch', seq);
      if (i === 0) request = entry.request as string | undefined;
    }

    const records: LedgerRecord[] = [];
    for (const [n, { text }] of stored.records.entries()) {
      const value = readObject(text);
      if (value === undefined) {
        bad('a record that is not canonical JSON', n);
        continue;
      }
      if (!this.#schemas.validate(RECORD_SCHEMA, value).valid) {
        bad("a record breaking its kind's schema", String(value.kind));
        continue;
      }
      const record = value as unknown as LedgerRecord;
      if (!samePosition(record.position, { commit, at: last, n })) bad("a record out of its commit's place", record.kind);
      records.push(record);
    }
    return { commit, seq: last, batch: stored.entries.length > 0 ? { first, last, request } : undefined, records };
  }

  #check({ commit, seq, batch, records }: Parsed, bad: (rule: Rule, what: string | number) => void): void {
    const { generation, life, opened } = this.#place;
    const of = <K extends Kind>(kind: K): OfKind<K>[] => records.filter((r): r is OfKind<K> => r.kind === kind);
    const admissions = of('admission');
    const receipts = of('receipt');
    const opens = of('wait opened');
    const settles = of('wait settled');
    const starts = of('run started');
    const ends = of('run ended');
    const closes = of('occasion closed');
    const grants = of('release granted');
    const uses = of('release used');
    const raised = of('notice raised');
    const acks = of('notice acknowledged');
    const openings = of('opening');

    const admissionOf = (token: string): Admission | undefined => this.#requests.get(token)?.admission ?? admissions.find((a) => a.token === token);
    const receiptHere = (token: string): Receipt | undefined => receipts.find((r) => r.token === token);
    const closeHere = (key: string, outcome: OccasionClosed['outcome']): OccasionClosed | undefined => closes.find((c) => c.occasion === key && c.outcome === outcome);
    const endHere = (key: string, outcome: RunEnded['outcome']): RunEnded | undefined => ends.find((e) => e.run.key === key && e.outcome === outcome);
    const submissions = admissions.flatMap((a) => {
      const from = a.operation === 'submission' ? this.#from(a) : undefined;
      return from === undefined ? [] : [{ ...from, token: a.token }];
    });
    const refusedHere = (run: Run): number[] => submissions.filter((s) => sameRun(s.run, run) && receiptHere(s.token)?.answer === 'refused').map((s) => s.ordinal);
    /** Whether this commit holds the run's fifth refusal. */
    const fifth = (run: Run): boolean => refusedHere(run).length > 0 && new Set([...(this.#occasions.get(run.key)?.running?.refused ?? []), ...refusedHere(run)]).size >= 5;

    // Requests.
    for (const a of repeats(admissions, (x) => x.token)) bad('a second admission for one token', a.token);
    for (const a of admissions) {
      if (this.#requests.has(a.token)) bad('a second admission for one token', a.token);
      if (a.generation !== generation) bad('an admission of another generation', a.token);
      if (a.digest !== requestDigest(a.operation, a.request)) bad('an admission with a wrong digest', a.token);
      if (batch?.request !== a.token && receiptHere(a.token) === undefined && !opens.some((w) => w.token === a.token)) {
        bad("an admission without its request's first commit", a.token);
      }
      if (a.operation === 'registration' && (a.request.from as { readonly run?: unknown } | null | undefined)?.run !== undefined) bad("a request whose from isn't its sender's", a.token);
      if (a.operation !== 'submission') continue;

      const s = submissions.find((x) => x.token === a.token);
      if (s === undefined) {
        bad("a request whose from isn't its sender's", a.token);
        continue;
      }
      // A fresh submission must come from a run of this generation and life, opened: a
      // restored copy may still hold the old run running until the opening interrupts it,
      // and that run is fenced (sections 5 and 10).
      const running = this.#occasions.get(s.run.key)?.running;
      const current = opened && s.run.generation === generation && s.run.life === life;
      if (running === undefined || !sameRun(running.run, s.run) || !current) bad('a submission admitted for a run not running', a.token);
      if (a.token !== submissionToken(s.run, s.ordinal)) bad("a submission whose token isn't its run's and ordinal's", a.token);
      const answer = receiptHere(a.token)?.answer;
      const accepted = answer === 'wrote' && ends.some((e) => e.outcome === 'committed' && sameRun(e.run, s.run));
      if (!accepted && answer !== 'refused') bad('a submission admitted without its answer in its commit', a.token);
      if (answer === 'refused' && fifth(s.run) && !ends.some((e) => e.failure === 'submissions refused' && sameRun(e.run, s.run))) {
        bad("a fifth refusal without its run's failure in its commit", a.token);
      }
    }
    if (batch?.request !== undefined) {
      if (admissionOf(batch.request) === undefined) bad('a batch carrying a token never admitted', batch.request);
      if (this.#requests.get(batch.request)?.receipt !== undefined) bad('a batch written for an answered request', batch.request);
    }
    for (const r of repeats(receipts, (x) => x.token)) bad('a second receipt for one token', r.token);
    for (const r of receipts) {
      const admission = admissionOf(r.token);
      if (admission === undefined) {
        bad('a receipt with no admission', r.token);
        continue;
      }
      const request = this.#requests.get(r.token);
      if (request?.receipt !== undefined) bad('a second receipt for one token', r.token);
      if (r.generation !== admission.generation) bad('a receipt of another generation than its admission', r.token);
      if (r.as_of !== seq) bad('a receipt settled at another entry than its commit', r.token);
      const batches = [...(request?.batches ?? []), ...(batch?.request === r.token ? [batch.first] : [])];
      if (!same(r.batches ?? [], batches)) bad('a receipt not naming exactly the batches that carry its token', r.token);
      if (r.refers?.some((e) => e > seq)) bad('a receipt naming an entry not yet written', r.token);
      const wrote = [...grants, ...acks].filter((x) => x.token === r.token).map((x) => positionKey(x.position));
      const done = admission.operation === 'release' ? 'granted' : 'acknowledged';
      if (r.answer === 'operational' && !(same((r.records ?? []).map(positionKey), wrote) && (r.reply as { done?: string }).done === done)) {
        bad('a receipt not naming exactly the records its request wrote', r.token);
      }
      // A glance is answered as its wait ended, in the commit that settles it; a `next`
      // that waited is answered once it has, and never with a glance's answer (section 5).
      const waitOpened = request?.wait?.opened ?? opens.find((w) => w.token === r.token);
      const settlement = settles.find((w) => w.token === r.token);
      const settled = (request?.wait?.settled ?? settlement)?.settled;
      const glance = waitOpened !== undefined && admission.operation !== 'next';
      const answersGlance = r.answer === 'found' || r.answer === 'waiting';
      if (answersGlance && !glance) bad("a glance's answer given to a request that is no glance", r.token);
      if (glance ? settlement === undefined || settled !== r.answer : waitOpened !== undefined && settled === undefined) {
        bad('a receipt not answering as its wait was settled', r.token);
      }
      if (r.answer === 'waiting' && !(waitOpened !== undefined && same(r.refers ?? [], [waitOpened.step]))) bad("a waiting receipt not referring to its wait's step", r.token);
      if (r.answer === 'found') {
        const finding = batch === undefined ? [] : Array.from({ length: batch.last - batch.first + 1 }, (_, i) => batch.first + i);
        if (settlement?.finding === undefined || !same(r.refers ?? [], finding)) bad("a found receipt not referring to its finding's entries", r.token);
      }
    }

    // Waits.
    for (const w of repeats(opens, (x) => x.token)) bad('a wait opened twice for one token', w.token);
    for (const w of opens) {
      const request = this.#requests.get(w.token);
      if (admissionOf(w.token) === undefined) bad('a wait opened with no admission', w.token);
      if (request?.wait !== undefined) bad('a wait opened twice for one token', w.token);
      if (request?.receipt !== undefined) bad('a wait opened for an answered request', w.token);
      if (this.#occasions.get(w.occasion)?.closed !== undefined || closes.some((c) => c.occasion === w.occasion)) bad('a wait opened on a closed occasion', w.token);
    }
    for (const w of repeats(settles, (x) => x.token)) bad("a wait settled that wasn't open", w.token);
    for (const w of settles) {
      const wait = this.#requests.get(w.token)?.wait;
      if (wait !== undefined && this.#requests.get(w.token)?.admission.operation !== 'next' && receiptHere(w.token) === undefined) {
        bad("a glance's settlement without its receipt in its commit", w.token);
      }
      if (wait === undefined || wait.settled !== undefined) bad("a wait settled that wasn't open", w.token);
      else if (w.finding !== undefined) {
        const found = closeHere(wait.opened.occasion, 'committed') !== undefined && batch !== undefined && w.finding >= batch.first && w.finding <= batch.last;
        if (!found) bad("a wait settled found outside its finding's commit", w.token);
      }
    }

    // The preparer's runs and occasions.
    for (const s of repeats(starts, (x) => x.run.key)) bad('a run started while another of its occasion runs', s.run.key);
    for (const { run, occasion_kind, as_of, grant } of starts) {
      const occasion = this.#occasions.get(run.key);
      if (!opened || run.generation !== generation || run.life !== life) bad('a run started outside the current generation and life', run.key);
      if (as_of > this.#place.seq) bad('a run with a packet cutoff not yet written', run.key);
      if (run.n !== (occasion?.failures ?? 0) + 1) bad("a run numbered other than its occasion's failures plus one", run.key);
      if (occasion !== undefined) {
        if (occasion.closed !== undefined) bad('a run started for a closed occasion', run.key);
        if (occasion.running !== undefined) bad('a run started while another of its occasion runs', run.key);
        if (occasion.kind !== occasion_kind) bad("a run of another kind than its occasion's", run.key);
        if (occasion.asOf !== as_of) bad('a rerun with another packet cutoff', run.key);
      }
      if (grant === undefined) continue;
      if (occasion?.grant === undefined || !samePosition(occasion.grant.position, grant)) bad('a run started on no release of its occasion', run.key);
      else if (!occasion.grant.used && !uses.some((u) => sameRun(u.run, run))) bad("a number's first run not using its release in its commit", run.key);
    }
    for (const e of repeats(ends, (x) => x.run.key)) bad("a run ended that wasn't running", e.run.key);
    for (const { run, outcome, failure, batch: wrote } of ends) {
      const occasion = this.#occasions.get(run.key);
      if (occasion?.running === undefined || !sameRun(occasion.running.run, run)) {
        bad("a run ended that wasn't running", run.key);
        continue;
      }
      if (outcome === 'interrupted') {
        if (openings.length === 0) bad('a run interrupted outside an opening', run.key);
        continue;
      }
      if (outcome === 'committed') {
        const s = submissions.find((x) => sameRun(x.run, run) && x.token === batch?.request);
        if (s === undefined || receiptHere(s.token)?.answer !== 'wrote' || batch?.first !== wrote || closeHere(run.key, 'committed')?.batch !== wrote) {
          bad("a committed run without its batch, its submission's admission and receipt and its close in one commit", run.key);
        }
        continue;
      }
      const failures = occasion.failures + 1;
      if (failure === 'submissions refused' && !fifth(run)) bad("a run failed for refusals it didn't have", run.key);
      if (occasion.kind === 'a finding') {
        const told = raised.some(({ notice: x }) => x.kind === 'preparer-exhausted' && x.concerns?.key === run.key && x.concerns.n === failures);
        if (failures >= 2 && !told) bad('a finding exhausted without its notice in the same commit', run.key);
      } else if (failures === 2) {
        const empty = closeHere(run.key, 'empty');
        const whole = empty !== undefined && batch?.first === empty.batch && raised.some((x) => x.notice.kind === 'committed-empty');
        if (!whole) bad('a second failure without its empty commit, close and notice in one commit', run.key);
      }
    }
    for (const c of repeats(closes, (x) => x.occasion)) bad('an occasion closed twice', c.occasion);
    for (const { occasion: key, occasion_kind, outcome } of closes) {
      const occasion = this.#occasions.get(key);
      if (occasion?.closed !== undefined) bad('an occasion closed twice', key);
      if (occasion !== undefined && occasion.kind !== occasion_kind) bad("a close of another kind than its occasion's", key);
      if (outcome === 'empty') {
        if (occasion?.failures !== 1 || endHere(key, 'failed') === undefined) bad('an empty close with no failures to justify it', key);
        continue;
      }
      if (endHere(key, 'committed') === undefined) bad('a close with no committed run in its commit', key);
      for (const [token, { wait }] of this.#requests) {
        if (wait === undefined || wait.settled !== undefined || wait.opened.occasion !== key) continue;
        if (!settles.some((w) => w.token === token && w.settled === 'found')) bad('a finding leaving a wait on its occasion open', token);
      }
    }

    // The steward's releases and notices.
    for (const g of repeats(grants, (x) => x.occasion)) bad('a second release granted while one is unused', g.occasion);
    for (const { occasion: key } of grants) {
      const o = this.#occasions.get(key);
      const exhausted = o !== undefined && o.kind === 'a finding' && o.failures >= 2 && o.running === undefined && o.closed === undefined;
      if (o?.grant?.used === false) bad('a second release granted while one is unused', key);
      else if (!exhausted || o.grant !== undefined) bad('a release granted for an occasion not exhausted, or with a number authorised', key);
    }
    for (const u of repeats(uses, (x) => positionKey(x.grant))) bad('a release used twice', u.occasion);
    for (const u of uses) {
      const grant = this.#occasions.get(u.occasion)?.grant;
      if (grant === undefined || !samePosition(grant.position, u.grant)) bad('a release used that was never granted', u.occasion);
      else if (grant.used) bad('a release used twice', u.occasion);
      const started = u.run.key === u.occasion && starts.some((s) => sameRun(s.run, u.run) && s.grant !== undefined && samePosition(s.grant, u.grant));
      if (!started) bad("a release used outside its run's start", u.occasion);
    }
    for (const r of [...grants, ...acks]) {
      const operation = r.kind === 'release granted' ? 'release' : 'acknowledgement';
      if (admissionOf(r.token)?.operation !== operation || receiptHere(r.token)?.answer !== 'operational') {
        bad("a steward's record without its request's receipt in its commit", r.token);
      }
    }
    const tails = openings.flatMap((o) => o.tails ?? []);
    const caused = ({ kind, report, bytes, concerns }: Notice): boolean => {
      switch (kind) {
        case 'tail-dropped':
          return tails.some((t) => t.report === report && t.bytes === bytes);
        case 'preparer-exhausted': {
          // Only a finding is exhausted, by its second failure or a later one; the pass's
          // second failure closes it empty instead (sections 7 and 9).
          const occasion = this.#occasions.get(concerns?.key ?? '');
          return (
            occasion?.kind === 'a finding' &&
            occasion.failures + 1 >= 2 &&
            ends.some((e) => e.outcome === 'failed' && e.run.key === concerns?.key && e.run.n === concerns.n && e.run.n === occasion.failures + 1)
          );
        }
        case 'committed-empty':
          return closes.some((c) => c.outcome === 'empty');
        case 'copy-failed':
          return true; // The failed attempt leaves no record of its own.
        case 'book-damaged':
          return false; // Sent from outside a store that won't open: never a record.
      }
    };
    for (const { position, notice } of raised) {
      if (notice.generation !== generation || !('commit' in notice.cause) || !samePosition(notice.cause, position)) {
        bad('a notice not naming the record that raised it', notice.kind);
      }
      if (!caused(notice)) bad('a notice raised without its cause', notice.kind);
    }
    for (const a of repeats(acks, (x) => positionKey(x.raised))) bad('a notice acknowledged twice', positionKey(a.raised));
    for (const a of acks) {
      const notice = this.#notices.get(positionKey(a.raised));
      if (notice === undefined) bad('a notice acknowledged that was never raised', positionKey(a.raised));
      else if (notice.acknowledged) bad('a notice acknowledged twice', positionKey(a.raised));
    }

    // Readers' streams. Several releases of one stream follow each other by their frontiers.
    const frontiers = new Map<string, EventId>();
    for (const r of of('released').sort((a, b) => order(a.through, b.through))) {
      const key = frontierKey(r.reader, r.stream);
      const was = frontiers.get(key) ?? this.#frontiers.get(key)?.through;
      const follows = r.from === 'start' ? was === undefined : was !== undefined && order(r.from, was) === 0;
      if (!STREAMS[r.reader.party].includes(r.stream)) bad("a release of a stream that isn't its reader's", key);
      if (r.generation !== generation) bad('a release of another generation', key);
      if (!follows) bad("a release not starting at the reader's frontier", key);
      if (was !== undefined && order(r.through, was) <= 0) bad('a release not moving the frontier', key);
      if (r.withheld.some((e) => (was !== undefined && order(e, was) <= 0) || order(e, r.through) > 0)) bad('a withheld event outside its interval', key);
      if ([r.through, ...r.withheld].some((e) => !this.#batches.has(e.at))) bad("a release of an event whose batch isn't durable", key);
      frontiers.set(key, r.through);
    }

    // Openings, copies and generations.
    for (const o of openings) {
      const administrative = (r: LedgerRecord): boolean =>
        r === o || (r.kind === 'notice raised' && r.notice.kind === 'tail-dropped') || (r.kind === 'run ended' && r.outcome === 'interrupted');
      if (batch !== undefined || !records.every(administrative)) bad('an opening commit holding more than the opening', commit);
      if (o.generation !== generation) bad("an opening in another generation than the store's", o.generation);
      if (o.life <= life) bad('an opening not beginning a new life', o.life);
      for (const [key, { running }] of this.#occasions) {
        if (running !== undefined && endHere(key, 'interrupted') === undefined) bad("an opening leaving an earlier life's run running", key);
      }
    }
    for (const t of repeats(tails, (x) => x.report)) bad('a dropped tail recorded twice', t.report);
    for (const t of tails) {
      if (this.#tails.has(t.report)) bad('a dropped tail recorded twice', t.report);
      if (raised.filter((x) => x.notice.report === t.report).length !== 1) bad('a dropped tail without its notice', t.report);
    }
    for (const g of of('generation')) {
      if (batch !== undefined || records.length > 1) bad('a generation not alone in its commit', commit);
      if (g.generation <= generation) bad('a generation not greater than the one before', g.generation);
      if (g.generation > g.counter) bad('a generation greater than its counter', g.generation);
    }
    for (const c of of('copy')) {
      if (c.generation !== generation) bad('a copy recorded in another generation', c.generation);
      const holds = [...this.#requests.values()].some(
        (r) => r.admission.operation === 'session' && r.receipt !== undefined && samePosition(r.receipt.position, c.holds),
      );
      if (!holds) bad("a copy holding no session's receipt", positionKey(c.holds));
    }
  }

  /** The run and ordinal a submission says it is from; undefined where it names none. */
  #from(a: Admission): { readonly run: Run; readonly ordinal: number } | undefined {
    const from = a.request.from as { readonly run?: unknown; readonly ordinal?: unknown } | null | undefined;
    const ordinal = from?.ordinal;
    if (!Number.isInteger(ordinal) || (ordinal as number) < 1 || (ordinal as number) > 5) return undefined;
    const run = from?.run ?? null;
    if (!this.#schemas.validate('urn:atra:zero:crash:run', run).valid) return undefined;
    return { run: run as Run, ordinal: ordinal as number };
  }

  /** Writes a lawful commit into the state. */
  #apply({ commit, seq, batch, records }: Parsed): void {
    const request = (token: string, change: Partial<Request>): void => void this.#requests.set(token, { ...this.#requests.get(token)!, ...change });
    const occasion = (key: string, change: Partial<Occasion>): void => void this.#occasions.set(key, { ...this.#occasions.get(key)!, ...change });

    this.#place = { ...this.#place, commit, seq };
    // Admissions first: what stands beside one belongs to it, whatever their order.
    for (const r of records) if (r.kind === 'admission') this.#requests.set(r.token, { admission: r, batches: [] });
    if (batch !== undefined) {
      this.#batches.add(batch.first);
      if (batch.request !== undefined) request(batch.request, { batches: [...this.#requests.get(batch.request)!.batches, batch.first] });
    }
    // Releases of one stream follow each other by their frontiers, as #check judged them,
    // whatever their order in the commit (section 28).
    const releasedInOrder = records.filter((r): r is OfKind<'released'> => r.kind === 'released').sort((a, b) => order(a.through, b.through));
    const inOrder = [...records.filter((r) => r.kind !== 'released'), ...releasedInOrder];
    for (const r of inOrder) {
      switch (r.kind) {
        case 'admission':
          break;
        case 'receipt': {
          request(r.token, { receipt: r });
          const { admission } = this.#requests.get(r.token)!;
          const s = admission.operation === 'submission' && r.answer === 'refused' ? this.#from(admission) : undefined;
          const running = s && this.#occasions.get(s.run.key)?.running;
          // A fifth refusal's run ends in this commit, and may have ended already.
          if (s && running) occasion(s.run.key, { running: { run: running.run, refused: new Set([...running.refused, s.ordinal]) } });
          break;
        }
        case 'wait opened':
          request(r.token, { wait: { opened: r } });
          break;
        case 'wait settled':
          request(r.token, { wait: { opened: this.#requests.get(r.token)!.wait!.opened, settled: r } });
          break;
        case 'run started': {
          const was = this.#occasions.get(r.run.key) ?? { kind: r.occasion_kind, asOf: r.as_of, failures: 0 };
          this.#occasions.set(r.run.key, {
            ...was,
            running: { run: r.run, refused: new Set() },
            grant: r.grant && { position: r.grant, used: true },
          });
          break;
        }
        case 'run ended':
          if (r.outcome === 'interrupted') occasion(r.run.key, { running: undefined });
          else {
            const failures = this.#occasions.get(r.run.key)!.failures + (r.outcome === 'failed' ? 1 : 0);
            occasion(r.run.key, { running: undefined, grant: undefined, failures });
          }
          break;
        case 'occasion closed':
          occasion(r.occasion, { closed: r });
          break;
        case 'release granted':
          occasion(r.occasion, { grant: { position: r.position, used: false } });
          break;
        case 'release used':
          break; // Its run's start, in this commit, marks the grant used.
        case 'released': {
          const key = frontierKey(r.reader, r.stream);
          const was = this.#frontiers.get(key);
          const through = was !== undefined && order(was.through, r.through) > 0 ? was.through : r.through;
          this.#frontiers.set(key, { reader: r.reader, stream: r.stream, through, withheld: [...(was?.withheld ?? []), ...r.withheld] });
          break;
        }
        case 'notice raised':
          this.#notices.set(positionKey(r.position), { notice: r.notice, acknowledged: false });
          break;
        case 'notice acknowledged': {
          const key = positionKey(r.raised);
          this.#notices.set(key, { notice: this.#notices.get(key)!.notice, acknowledged: true });
          break;
        }
        case 'opening':
          this.#place = { ...this.#place, life: r.life, release: r.release, opened: true };
          for (const t of r.tails ?? []) this.#tails.add(t.report);
          break;
        case 'generation':
          this.#place = { ...this.#place, generation: r.generation, opened: false };
          break;
        case 'copy':
          break;
        default:
          r satisfies never;
      }
    }
  }
}

/** The object a text holds, if it is strict JSON in canonical form. */
function readObject(text: string): Readonly<Record<string, unknown>> | undefined {
  try {
    const value = readJson(text);
    if (typeof value !== 'object' || value === null || canonicalJson(value) !== text) return undefined;
    return value as Readonly<Record<string, unknown>>;
  } catch {
    return undefined;
  }
}
