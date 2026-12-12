// Requests, admissions and receipts: Part 8, section 5 (*A request's life*).
//
// The desk takes each request the transport carries and checks it in the order section 5
// gives: the generation, then the token against its claim (`token-foreign` from another
// sender, `token-mismatch` with another operation or digest). Only an exact match is
// joined to its request: an open one waits for its worker, an answered one gets its
// receipt's reply. A fresh token is claimed once, by its whole identity (the sender as
// its credential names it, the generation, the operation and the digest), and one worker
// serves it: a claim never has two workers at once, whether started by a request or by
// `resume`. Every status in that order is decided before the operation is looked up or the
// payload read, so a known token answers its status whatever operation or payload a resend
// carries (M1.10 round 0, F1). A submission's gate applies after those checks to a fresh
// request and to a known one with no receipt yet (F4); a receipt, once written, is the
// answer whatever the run has since become.
//
// Operations plug in by name, so later milestones add theirs (M2's tools, M3's `next`)
// without changing this file. The worker writes through the request's own context, which
// puts the admission on the request's first commit, the token on every batch it writes,
// and the receipt on the commit that settles its answer, once. Statuses are never
// receipts: a status writes nothing and the request keeps whatever answer it has.
//
// A request that waits (a glance, Part 8, section 5's *Waits*) opens its wait with a step, and its worker may then
// end with the request open: its settlement, by its finding or its deadline, is written by the opening with its
// receipt in the same commit (ruling #27), never by the worker. The desk learns that receipt from the commit once
// durable (`observe`), and answers the request from it: its waiters, every resend and every status question get the
// operation's reply rendered from that receipt, the same bytes after a reopening, where `seed` reads it (M1.18g).
//
// Left to others: what an operation writes and how its reply is rendered (each
// operation's own; a glance's reply is Part 2's, M2 and M3); a `next`'s wait and its settlement (M1.15);
// the submission's `attempt-closed`
// (its operation's `gate`); finishing at opening a request left open (M1.17), which
// `resume` serves; and what to answer an operation nobody serves or a payload that is not
// a JSON object, which section 5 does not say: the desk refuses both to its caller,
// claiming, writing and answering nothing.
import { canonicalJson, type Json } from './canonical.ts';
import { requestDigest, type Admission, type Operation, type Payload, type Receipt, type Sender as RecordSender } from './ledger.ts';
import type { LedgerState } from './ledger-fold.ts';
import { checkSender, sameSender, type Answer, type Party, type Sender, type TransportStatus } from './ports/transport.ts';
import { readJson } from './strict-json.ts';
import { WriterKilled, type ReceiptOrder, type WriteOrder, type Written } from './writer.ts';

/** A request as admitted: its identity and its canonical payload. */
export interface Admitted {
  readonly token: string;
  readonly sender: Sender;
  readonly generation: number;
  readonly operation: Operation;
  readonly digest: string;
  readonly payload: Payload;
}

/** How a commit settles the request's answer: its receipt, less what the writer fills in. */
export interface Settlement {
  readonly answer: Receipt['answer'];
  readonly refers?: readonly number[];
  /** The receipt names the commit's own records (an *operational* answer). */
  readonly ownRecords?: boolean;
  readonly reply?: Json;
}

/** One commit of a request: a batch (carrying the token), records, or both, and perhaps its settlement or its wait. */
export interface Step {
  readonly entries?: WriteOrder['entries'];
  readonly records?: WriteOrder['records'];
  readonly settle?: Settlement;
  /**
   * The wait this commit opens for a glance (a `call`; Part 8, section 5): on its occasion, its step by default the
   * last entry of this commit's batch. Never with `settle`, and never for another operation (a `next`'s is its own). Once it is durable the worker may end with the request open,
   * to be answered by the receipt its settlement writes (`RequestDesk.observe`).
   */
  readonly wait?: { readonly occasion: string; readonly step?: number };
  readonly written: string;
}

/** What a worker is given: its request, and the one way it may write for it. */
export interface RequestContext {
  readonly request: Admitted;
  /** Whether the admission is already durable (a request resumed at opening). */
  readonly admitted: boolean;
  /** The first entry of each batch the request has written so far. */
  readonly batches: readonly number[];
  /**
   * Commits one step; resolves once it is durable. After a settlement, nothing more. A step that depends on state other
   * commits change (an occasion exhausted, a run running, what the book holds, the scene, a session's number) is given
   * as a function: it is called once the writer has taken this request's turn, with every commit before it seen, and
   * its step is the next commit (Part 8, section 8; M1.F1.1-r0-F1). It must not write or wait. If it throws, nothing is
   * written and the request fails, the writer going on.
   */
  write(step: Step | (() => Step)): Promise<Written>;
}

/** An operation, plugged in by name. */
export interface OperationHandler {
  /**
   * The parties served it, if not every party: anyone else's fresh request is refused to its caller
   * (`RequestUnserved`), claiming, writing and answering nothing, as an operation nobody serves is.
   */
  readonly parties?: readonly Party[];
  /**
   * Checks a request that has no receipt, after its identity checks: a fresh one before
   * its token is claimed, and again at its turn if its admission isn't yet durable, or an exact resend of an open one.
   * A status here claims and writes nothing (a submission whose run isn't running: `attempt-closed`).
   */
  gate?(request: Admitted): TransportStatus | undefined;
  /**
   * Serves the request; must settle it through `context.write` before resolving. It calls its first `write` before it
   * awaits anything: that call is the request's place in section 8's order, and what it must read it reads in the
   * decision it gives.
   */
  serve(context: RequestContext): Promise<void>;
  /** The reply, rendered from the receipt, the admitted request and the book. Canonical text. */
  render(receipt: Receipt, request: Admitted): string;
}

/**
 * What the desk writes through: the engine's one writer. The engine takes each commit as a *decision*, called when its
 * turn comes (`Life.request`), with the occasion a submission is for (A41). A writer with no order of its own to keep
 * takes whole orders, and the desk then decides them one at a time, each after the one before it is durable.
 */
export type DeskWriter =
  | { request(decide: () => WriteOrder, occasion?: string): Promise<Written> }
  | { write(order: WriteOrder): Promise<Written> };

export interface DeskOptions {
  readonly writer: DeskWriter;
  /** The generation the engine runs in now. */
  readonly generation: () => number;
  readonly operations: ReadonlyMap<string, OperationHandler>;
  /**
   * Whether a restore has superseded the generation this desk serves (Part 8, section 10; M1.19c-r0-F3): once true,
   * every request and status question is answered `generation-changed`, a cached reply and an open request's answer
   * alike, and an answer in flight is withheld for it, so no discarded generation's reply is published. Its successor's
   * desk, opened on the restored store, answers what the copy holds. Without it, the desk is never superseded.
   */
  readonly superseded?: () => boolean;
}

/** An arrival the desk can't take: no operation of that name is served, or the payload is not a JSON object. */
export class RequestUnserved extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RequestUnserved';
  }
}

/** A worker that resolved without settling its request, or wrote after settling it. */
export class WorkerBroken extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkerBroken';
  }
}

/** The operation's gate, judged again at the request's turn, closed it: nothing is claimed or written. */
class GateClosed extends Error {
  readonly status: TransportStatus;
  constructor(status: TransportStatus) {
    super(`the request's gate closed before its turn: ${status}`);
    this.name = 'GateClosed';
    this.status = status;
  }
}

type Outcome = { readonly kind: 'answered'; readonly answer: Answer } | { readonly kind: 'fault'; readonly status: TransportStatus };

interface Claim {
  readonly request: Admitted;
  admitted: boolean;
  batches: number[];
  receipt?: Receipt;
  /** Its wait is durable: it is answered by its settlement's receipt, which its worker never writes. */
  waiting?: boolean;
  /** Settles when the worker is done: the reply, or the status its waiters get. */
  done: Promise<Outcome>;
  finish: (outcome: Outcome) => void;
  /** The one worker serving it now, if any. */
  working?: Promise<void>;
  /**
   * The status an earlier worker's known failure left on an admitted, still open claim
   * with no worker now: what an exact resend gets until a recovery worker settles it.
   */
  fault?: TransportStatus;
}

function deferred(): { promise: Promise<Outcome>; resolve: (o: Outcome) => void } {
  let resolve!: (o: Outcome) => void;
  const promise = new Promise<Outcome>((r) => (resolve = r));
  return { promise, resolve };
}

const status = (s: TransportStatus): Answer => ({ kind: 'status', status: s });

function recordSender(sender: Sender): RecordSender {
  return sender.player === undefined
    ? { party: sender.party, campaign: sender.campaign }
    : { party: sender.party, player: sender.player, campaign: sender.campaign };
}

function readPayload(text: string): Payload {
  let value: Json;
  try {
    value = readJson(text);
  } catch (e) {
    throw new RequestUnserved(`the payload is not strict JSON: ${(e as Error).message}`);
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new RequestUnserved('the payload is not a JSON object');
  return value as Payload;
}

export class RequestDesk {
  readonly #writer: DeskWriter;
  readonly #generation: () => number;
  readonly #operations: ReadonlyMap<string, OperationHandler>;
  readonly #superseded: () => boolean;
  /** Every claim this desk knows of, by token: open, answered, or in flight. */
  readonly #claims = new Map<string, Claim>();
  readonly #failures: unknown[] = [];
  /** With a writer that takes whole orders: the decisions made so far, each with its commit, one at a time. */
  #turn: Promise<unknown> = Promise.resolve();
  /**
   * Set once a worker's write ended in a kill (A72), until the next opening seeds this desk: the store may hold what
   * this desk doesn't know of, so nothing is answered, a resend or a status question included, before it is read again.
   */
  #killed: { readonly seeded: Promise<void>; readonly seed: () => void } | undefined;

  constructor(options: DeskOptions) {
    this.#writer = options.writer;
    this.#generation = options.generation;
    this.#operations = options.operations;
    this.#superseded = options.superseded ?? (() => false);
  }

  /** An answer, withheld once the desk is superseded: what was in flight then is the discarded generation's. */
  async #published(answer: Promise<Answer>): Promise<Answer> {
    if (this.#superseded()) return status('generation-changed');
    const a = await answer;
    return this.#superseded() ? status('generation-changed') : a;
  }

  /** What workers failed with, oldest first, for the engine's owner to read. */
  get failures(): readonly unknown[] {
    return [...this.#failures];
  }

  /**
   * Takes the requests the store holds, as the fold reads them: an answered one is
   * answered again from its receipt; an open one waits for `resume`.
   */
  seed(state: LedgerState): void {
    this.#killed?.seed();
    this.#killed = undefined;
    for (const [token, r] of state.requests) {
      const a = r.admission;
      // A claim this desk already holds is the same request (the store's admission is its own): it keeps its
      // waiters, so an opening sent back to phase 1 and seeding again leaves nobody bound to a deferred never settled.
      const claim = this.#claims.get(token) ?? this.#claim({ token, sender: a.sender, generation: a.generation, operation: a.operation, digest: a.digest, payload: a.request });
      claim.admitted = true;
      claim.batches = [...r.batches];
      // A glance whose wait is open is answered by its settlement, never served again (a `next`'s later stages are its own).
      if (r.receipt === undefined && r.wait !== undefined && r.wait.settled === undefined && a.operation === 'call') claim.waiting = true;
      if (r.receipt !== undefined && claim.receipt === undefined) this.#answered(claim, r.receipt);
    }
  }

  /**
   * A commit the store has reported durable, whoever wrote it: a receipt in it for a request this desk knows and
   * has not answered (a glance settled by its finding or its deadline, its receipt in that commit; ruling #27)
   * answers it now, as `seed` would after a reopening. A receipt the desk's own worker wrote is already its answer.
   */
  observe(written: { readonly records: readonly { readonly text: string }[] }): void {
    for (const { text } of written.records) {
      const r = readJson(text) as unknown as Receipt;
      if (r.kind !== 'receipt') continue;
      const claim = this.#claims.get(r.token);
      if (claim !== undefined && claim.receipt === undefined && claim.admitted) this.#answered(claim, r);
    }
  }

  /** Finishes a request the store holds open (opening, section 9), by its operation's worker. */
  resume(token: string): Promise<Answer> {
    const claim = this.#claims.get(token);
    if (claim === undefined || !claim.admitted) return Promise.reject(new RangeError(`no open request ${token}`));
    if (this.#superseded()) return Promise.resolve(status('generation-changed'));
    this.#start(claim);
    return this.#published(this.#answerOf(claim));
  }

  /** A request, checked in section 5's order; once the desk is superseded, refused `generation-changed`. */
  request(arrival: { readonly sender: Sender; readonly generation: number; readonly token: string; readonly operation: string; readonly payload: string }): Promise<Answer> {
    if (this.#superseded()) return Promise.resolve(status('generation-changed'));
    return this.#published(this.#request(arrival));
  }

  async #request(arrival: { readonly sender: Sender; readonly generation: number; readonly token: string; readonly operation: string; readonly payload: string }): Promise<Answer> {
    const sender = checkSender(arrival.sender);
    if (this.#killed !== undefined) await this.#killed.seeded;
    if (arrival.generation !== this.#generation()) return status('generation-changed');
    const known = this.#claims.get(arrival.token);
    if (known !== undefined) {
      const k = known.request;
      if (!sameSender(k.sender, sender)) return status('token-foreign');
      if (k.operation !== arrival.operation || k.generation !== arrival.generation) return status('token-mismatch');
      // The same operation: the digest decides. A payload that isn't a JSON object can't be
      // the admitted request's, whose payload was one.
      let digest: string;
      try {
        digest = requestDigest(k.operation, readPayload(arrival.payload));
      } catch (e) {
        if (e instanceof RequestUnserved) return status('token-mismatch');
        throw e;
      }
      if (digest !== k.digest) return status('token-mismatch');
      if (known.receipt === undefined) {
        const refused = this.#operations.get(k.operation)?.gate?.(k);
        if (refused !== undefined) return status(refused);
      }
      return this.#answerOf(known);
    }

    const handler = this.#operations.get(arrival.operation);
    if (handler === undefined) throw new RequestUnserved(`no operation ${arrival.operation} is served`);
    if (handler.parties !== undefined && !handler.parties.includes(sender.party)) throw new RequestUnserved(`no operation ${arrival.operation} is served to the ${sender.party}`);
    const payload = readPayload(arrival.payload);
    const operation = arrival.operation as Operation;
    const digest = requestDigest(operation, payload);
    const request: Admitted = { token: arrival.token, sender, generation: arrival.generation, operation, digest, payload };
    const refused = handler.gate?.(request);
    if (refused !== undefined) return status(refused);
    const claim = this.#claim(request);
    this.#start(claim);
    return this.#answerOf(claim);
  }

  /**
   * A status question about one of the sender's own tokens: its reply if answered;
   * if open, it waits for the answer; `unknown` if the store holds no admission for
   * that token from that sender. It writes nothing, and can't name another sender.
   */
  status(question: { readonly sender: Sender; readonly generation: number; readonly token: string }): Promise<Answer> {
    // A superseded desk answers no status question, its restored owner's included: that is its successor's to answer.
    if (this.#superseded()) return Promise.resolve(status('generation-changed'));
    return this.#published(this.#status(question));
  }

  async #status(question: { readonly sender: Sender; readonly generation: number; readonly token: string }): Promise<Answer> {
    const sender = checkSender(question.sender);
    if (this.#killed !== undefined) await this.#killed.seeded;
    const claim = this.#claims.get(question.token);
    const own = claim !== undefined && sameSender(claim.request.sender, sender);
    // An earlier generation's question is refused, except by the owner of a restored admission (section 10).
    if (question.generation !== this.#generation() && !(own && claim.admitted && claim.request.generation === question.generation)) {
      return status('generation-changed');
    }
    if (!own) return { kind: 'token', state: 'unknown' };
    if (claim.receipt === undefined && claim.working === undefined && claim.fault !== undefined) return { kind: 'token', state: 'open' };
    const outcome = await claim.done;
    if (outcome.kind === 'answered') return outcome.answer;
    // A worker that failed before its admission was durable left nothing in the store.
    return claim.admitted ? { kind: 'token', state: 'open' } : { kind: 'token', state: 'unknown' };
  }

  #claim(request: Admitted): Claim {
    const d = deferred();
    const claim: Claim = { request, admitted: false, batches: [], done: d.promise, finish: d.resolve };
    this.#claims.set(request.token, claim);
    return claim;
  }

  async #answerOf(claim: Claim): Promise<Answer> {
    if (claim.receipt === undefined && claim.working === undefined && claim.fault !== undefined) return status(claim.fault);
    const outcome = await claim.done;
    return outcome.kind === 'answered' ? outcome.answer : status(outcome.status);
  }

  #answered(claim: Claim, receipt: Receipt): void {
    claim.receipt = receipt;
    const handler = this.#operations.get(claim.request.operation);
    if (handler === undefined) return; // answered again once its operation is served
    claim.finish({ kind: 'answered', answer: { kind: 'reply', body: handler.render(receipt, claim.request) } });
  }

  /** Starts the claim's one worker, unless it is answered or already being served (F2). */
  #start(claim: Claim): void {
    // A request whose wait is open has nothing left for a worker: `resume` waits for its settlement's receipt.
    if (claim.receipt !== undefined || claim.working !== undefined || claim.waiting === true) return;
    if (this.#operations.get(claim.request.operation) === undefined) return;
    delete claim.fault;
    // The reservation is made before any operation code runs (M1.10-r1-F1): a handler that throws at once, or resumes
    // its own token before its first await, finds the claim already served, and every waiter bound to the deferred the
    // worker's outcome settles. The worker then runs in this same turn, so its first write reaches the writer as the
    // request is handed over, in its place among whatever arrives after it (section 8; M1.F1.1-r1-F1). A worker that
    // ends in a known fault releases its own reservation when it publishes the fault (M1.10-r2-F1); this releases it
    // otherwise.
    let release!: () => void;
    const working = new Promise<void>((resolve) => (release = resolve));
    claim.working = working;
    void this.#work(claim).finally(() => {
      if (claim.working === working) delete claim.working;
      release();
    });
  }

  async #work(claim: Claim): Promise<void> {
    const handler = this.#operations.get(claim.request.operation);
    if (handler === undefined) return;
    const context: RequestContext = {
      request: claim.request,
      admitted: claim.admitted,
      get batches() {
        return [...claim.batches];
      },
      write: (step) => this.#step(claim, step),
    };
    try {
      await handler.serve(context);
      // A request whose wait is durable is answered by its settlement's receipt, not by its worker.
      if (claim.receipt === undefined && claim.waiting !== true) throw new WorkerBroken(`the worker for ${claim.request.token} ended without settling it`);
    } catch (error) {
      if (claim.receipt !== undefined) return;
      if (!claim.admitted) this.#claims.delete(claim.request.token);
      // Its gate closed while it waited for its turn (a submission whose run ended): its status, as on arrival, no failure.
      if (error instanceof GateClosed) {
        delete claim.working;
        claim.finish({ kind: 'fault', status: error.status });
        return;
      }
      // A kill (A72) has an outcome nobody knows: no reply is owed, the engine's owner
      // stops it, and its waiters are left with nothing. Anything else (a known failed
      // write, a commit refused before the store, a broken worker) settled nothing:
      // waiters get `engine-fault`, which is no answer.
      // A superseded desk's waiters still get `generation-changed` (`#published`), a kill's among them: its restored
      // successor answers for the store, and no opening of this generation will.
      if (error instanceof WriterKilled && !this.#superseded()) {
        if (this.#killed === undefined) {
          let seed!: () => void;
          const seeded = new Promise<void>((resolve) => (seed = resolve));
          this.#killed = { seeded, seed };
        }
      } else {
        // An admitted claim stays open in the store: its waiters get the fault, and a later
        // recovery worker (`resume`) may still settle it, whose receipt then answers every
        // later resend and status question (F3). Until then a resend gets the fault.
        // The fault, the replacement deferred and the worker's release are published together,
        // before any waiter can run (M1.10-r2-F1): a waiter that resumes as soon as it has the
        // fault finds no worker reserved, so it starts the recovery worker rather than binding
        // to a deferred nobody would settle.
        const finish = claim.finish;
        if (claim.admitted) {
          claim.fault = 'engine-fault';
          const d = deferred();
          claim.done = d.promise;
          claim.finish = d.resolve;
        }
        delete claim.working;
        finish({ kind: 'fault', status: 'engine-fault' });
      }
      this.#failures.push(error);
    }
  }

  async #step(claim: Claim, given: Step | (() => Step)): Promise<Written> {
    if (claim.receipt !== undefined) throw new WorkerBroken(`${claim.request.token} is already answered`);
    if (claim.waiting === true) throw new WorkerBroken(`${claim.request.token} waits: its settlement writes its receipt, not its worker`);
    // Judged on the state the commits before it left, at its turn, and written as the very next commit.
    let step!: Step;
    const decide = (): WriteOrder => {
      const closed = claim.admitted ? undefined : this.#operations.get(claim.request.operation)?.gate?.(claim.request);
      if (closed !== undefined) throw new GateClosed(closed);
      step = typeof given === 'function' ? given() : given;
      return this.#order(claim, step);
    };
    const writer = this.#writer;
    let written: Written;
    if ('request' in writer) written = await writer.request(decide, submittedFor(claim.request));
    else if (typeof given === 'function') {
      const turn = this.#turn.then(() => writer.write(decide()));
      this.#turn = turn.catch(() => undefined);
      written = await turn;
    } else written = await writer.write(decide());
    claim.admitted = true;
    if (step.wait !== undefined) claim.waiting = true;
    const first = written.entries[0];
    if (first !== undefined) claim.batches.push(first.seq);
    if (step.settle !== undefined) {
      const stored = written.records.at(-1);
      if (stored === undefined) throw new WorkerBroken('the settling commit holds no receipt');
      // A writer that reports its commits to `observe` before resolving has answered it already, from the same record.
      if (claim.receipt === undefined) this.#answered(claim, readJson(stored.text) as unknown as Receipt);
    }
    return written;
  }

  /** The commit a step makes for its request: the step's own, with the admission if it isn't durable, and the receipt. */
  #order(claim: Claim, step: Step): WriteOrder {
    if (step.wait !== undefined && step.settle !== undefined) throw new WorkerBroken(`${claim.request.token}: a commit that opens a wait does not settle it`);
    // Only a glance (a `call`) waits here, answered by its settlement's receipt. A `next`'s wait is settled without
    // one, and its last batch and receipt follow (Part 2, section 6; ruling #27): its stages are its own (M3), so
    // the desk refuses it before anything is written (M1.18g-r0-F2).
    if (step.wait !== undefined && claim.request.operation !== 'call') {
      throw new WorkerBroken(`${claim.request.token}: only a glance waits through the desk, and this is a ${claim.request.operation}`);
    }
    const { request } = claim;
    const admission: Omit<Admission, 'position'> | undefined = claim.admitted
      ? undefined
      : { kind: 'admission', token: request.token, sender: recordSender(request.sender), generation: request.generation, operation: request.operation, digest: request.digest, request: request.payload };
    const hasBatch = (step.entries?.length ?? 0) > 0;
    const receipt: ReceiptOrder | undefined = step.settle === undefined
      ? undefined
      : {
          token: request.token,
          generation: request.generation,
          answer: step.settle.answer,
          earlier: claim.batches,
          ...(step.settle.refers !== undefined ? { refers: step.settle.refers } : {}),
          ...(step.settle.ownRecords === true ? { ownRecords: true } : {}),
          ...(step.settle.reply !== undefined ? { reply: step.settle.reply } : {}),
        };
    return {
      ...(hasBatch ? { entries: step.entries, request: request.token } : {}),
      records: [...(admission === undefined ? [] : [admission]), ...(step.records ?? [])],
      ...(receipt === undefined ? {} : { receipt }),
      ...(step.wait === undefined ? {} : { wait: { token: request.token, occasion: step.wait.occasion, ...(step.wait.step === undefined ? {} : { step: step.wait.step }) } }),
      written: step.written,
    };
  }
}

/** The occasion a submission serves: that of the run it names (A41). No other request's commit serves one. */
function submittedFor(request: Admitted): string | undefined {
  if (request.operation !== 'submission') return undefined;
  return (request.payload as { readonly from?: { readonly run?: { readonly key?: string } } }).from?.run?.key;
}

/**
 * A player's or the steward's answer, as its sender is sent it and keeps it: its
 * acknowledgement (Part 8, section 5; sections 41 and 42), derived from the receipt alone
 * and never the receipt. Its token, its admission's generation, its answer and:
 * - *wrote* (`crash:reply:wrote`): its permitted batches, those of the receipt's batches
 *   whose first entry `permitted` says its sender may read, judged at the receipt's commit
 *   (the caller's, since it needs the book as it stood then), in the receipt's order;
 * - *refused* (`crash:reply:refused`): its refusals, exactly as the writer gave them;
 * - *operational* (`crash:reply:operational`): `done`, its reply's *granted* or *acknowledged*.
 * Never the receipt's position, `as_of`, kind, records or whole reply. Canonical text, so the
 * same bytes on the first answer, every resend, a status question and after a restore.
 */
export function acknowledgement(receipt: Receipt, permitted?: (batch: number) => boolean): string {
  const head = { token: receipt.token, generation: receipt.generation, answer: receipt.answer };
  switch (receipt.answer) {
    case 'wrote': {
      if (permitted === undefined) throw new RangeError(`a written acknowledgement for ${receipt.token} needs its permitted batches`);
      return canonicalJson({ ...head, batches: (receipt.batches ?? []).filter((b) => permitted(b)) });
    }
    case 'refused': {
      const refused = (receipt.reply as { readonly refused?: Json } | undefined)?.refused;
      if (!Array.isArray(refused) || refused.length === 0) throw new RangeError(`the refused receipt for ${receipt.token} holds no refusals`);
      return canonicalJson({ ...head, refused });
    }
    case 'operational': {
      const done = (receipt.reply as { readonly done?: Json } | undefined)?.done;
      if (done !== 'granted' && done !== 'acknowledged') throw new RangeError(`the operational receipt for ${receipt.token} holds no result`);
      return canonicalJson({ ...head, done });
    }
    default:
      throw new RangeError(`a ${receipt.answer} answer has no acknowledgement here (its step's return, M3)`);
  }
}

/**
 * The canonical text of a reply held whole in a receipt (where it can't be rendered from
 * immutable entries): the preparer's refusals list (Part 6, section 13), which carries no
 * field of the ledger. A player's or the steward's answer is its `acknowledgement` instead.
 */
export function heldReply(receipt: Receipt): string {
  if (receipt.reply === undefined) throw new RangeError(`the receipt for ${receipt.token} holds no reply`);
  return canonicalJson(receipt.reply);
}
