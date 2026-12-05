// R, part 4 (M1.23od): parties, transport and a second fault. Part 8, section 6 (*Outboxes*), section 3 (*The faults
// G9 covers*: lost, party killed; *Written means durable*), section 12 (*The schedule*: independent senders' orders,
// inputs held while the engine is down; G1's second fault in recovery) and section 13 (*The boundaries it can see*:
// the party and send classes; *Coverage*: each single fault, then every boundary of its recovery once). Written from
// the specification, never from the engine or its stored outputs.
//
// The engine is part 1's request model (a player's said message, or one the relay classified malformed, and the
// steward's release, granted or refused by the world the schedule sets), so that what this part adds stands on its
// own: the parties. A player's table and the steward's client each keep an outbox on their own device. Submitting
// puts an item there durably (`queued`, or `pending` once it is the sender's head). One item is sent at a time per
// sender, in sequence order; the next only once the one before is final. On starting, on every reconnection and
// before sending each item, the outbox asks a status question about its pending item: *answered*, and it takes the
// receipt's state (`taken` or `refused`) with the receipt, in one durable write; *unknown*, and it resends the item
// exactly as composed, with its token. It never mints a new token, never matches by words, never drops a pending item.
//
// Readings, each fixed with the schedule as section 12 lets a schedule fix it: a party learns a message was lost only
// by hearing nothing, and then reconnects at once, before the schedule's next input (part 1's retry policy); a party
// killed restarts at once, from what it had made durable; the engine down listens again before the schedule's next
// input, and every party reconnects then, in the order the schedule first named them. A sender `disconnect`ed holds
// its items queued, as a table offline does, until it reconnects. So no input is delivered while the engine is down
// in this untimed slice, and an engine fault reopens no delivery order: two senders' items reach the writer in the
// order the schedule named them, whatever the fault. Which order that is, where either is lawful, is the schedule's:
// `interleavings` gives each order as a schedule of its own. A single fault with inputs held across a downtime,
// downtimes of 30 and 120 seconds and clock steps is part 2's (`waitsReference`, `waitsFaults`), whose waits are what
// reads operational time (section 13, *Downtimes and clock steps*).
//
// Split on: a second fault in the recovery of part 2's waits, with its downtimes and clock steps, is M1.23oe's (R,
// part 5); of part 3's occasions, M1.23of's; these outboxes on part 2's timed transport, so that an item sent while
// the engine is down meets its reconciliation when it listens again, M1.23og's. What waits beyond M1 (named, not judged here): the narrator's
// harness keeps no outbox and makes afresh from its recovery seed (section 6), which with every stream, cursor, page,
// push, release and a reader's applied event is M2's, so G6 has nothing to judge here; the restored world's messages
// and `returned` items are M1.18of's (one generation here); the preparer's own boundaries, attempts and G3 are
// part 3's.
import { createHash } from 'node:crypto';

export type POperation = 'message' | 'release';
/** One submission as composed: its operation fixed when submitted, its payload resent byte for byte. */
export interface PItem {
  readonly sender: string;
  readonly token: string;
  readonly operation: POperation;
  readonly payload: string;
  /** A message the relay classified malformed: refused in the ledger alone (section 33). */
  readonly malformed?: boolean;
}
export type PInput =
  | { readonly do: 'submit'; readonly item: PItem }
  | { readonly do: 'disconnect'; readonly sender: string }
  | { readonly do: 'reconnect'; readonly sender: string }
  | { readonly do: 'world'; readonly releasable: boolean };
export interface PSchedule { readonly name: string; readonly inputs: readonly PInput[] }

export type PartyMoment = 'durable' | 'sent' | 'answered' | 'final';
/** A fault at one boundary (section 13), counted in the run it falls in: the `commit`th store call, the `message`th
 * message the transport carries either way, or the `boundary`th party boundary. */
export type PFault =
  | { readonly kind: 'killed'; readonly commit: number; readonly moment: 'before' | 'in the store' | 'reported'; readonly present?: boolean }
  | { readonly kind: 'write failed'; readonly commit: number }
  | { readonly kind: 'lost'; readonly message: number }
  /** The engine killed at a transport boundary of the `message`th message: on its arrival (`in`), or before the shim
   * has it or once it has it (`out`). A lost message is the transport's, never the engine killed. */
  | { readonly kind: 'engine killed'; readonly message: number; readonly moment: 'arrive' | 'before send' | 'sent' }
  | { readonly kind: 'party killed'; readonly boundary: number };

export interface PEntry { readonly seq: number; readonly kind: 'said'; readonly token: string }
export type PRecord =
  | { readonly kind: 'admission'; readonly token: string; readonly sender: string; readonly operation: POperation; readonly digest: string; readonly payload: string }
  | { readonly kind: 'receipt'; readonly token: string; readonly answer: 'wrote' | 'operational' | 'refused'; readonly batches: readonly number[]; readonly reply: string }
  | { readonly kind: 'opening'; readonly life: number };
export interface PCommit { readonly n: number; readonly entries: readonly PEntry[]; readonly records: readonly PRecord[] }
type Rc = Extract<PRecord, { kind: 'receipt' }>;
type Adm = Extract<PRecord, { kind: 'admission' }>;

/** One message either way: `in`, a request or status question to the engine; `out`, a reply or status answer. */
export interface PMessage {
  readonly n: number;
  /** Its place in the run's one order of events: every message, party boundary and durable commit, numbered together. */
  readonly ev: number;
  readonly way: 'in' | 'out';
  readonly sender: string;
  readonly token: string;
  readonly what: 'request' | 'question' | 'reply' | 'status';
  readonly content: string;
  /** False for a message lost in transit, or sent to a party that was dead. */
  readonly delivered: boolean;
}
export interface OutboxItem extends PItem { readonly seq: number; readonly state: 'queued' | 'pending' | 'taken' | 'refused'; readonly receipt?: Rc }
/** A party boundary, with the item as durable on the device at that moment. */
export interface PBoundary { readonly n: number; readonly ev: number; readonly sender: string; readonly token: string; readonly moment: PartyMoment; readonly item?: OutboxItem }
/** Each boundary counter where the recovery from the first fault began and ended (section 13, *Coverage*), and the
 * run's event count then (`ev`). */
export interface Counters { readonly calls: number; readonly messages: number; readonly party: number; readonly ev: number }
export interface PRun {
  readonly store: readonly PCommit[];
  readonly trace: readonly PMessage[];
  readonly party: readonly PBoundary[];
  /** Every outbox, as durable on its device at the end. */
  readonly outboxes: { readonly [sender: string]: readonly OutboxItem[] };
  /** The store as each engine fault left it, and at the end of the phase 1 that followed it, if it ended. */
  readonly engineFaults: readonly { readonly atFault: readonly PCommit[]; readonly afterPhase1?: readonly PCommit[] }[];
  readonly fired: number;
  /** Each fault that fell, with every boundary counter at the moment it fell. */
  readonly fell: readonly { readonly fault: PFault; readonly at: Counters }[];
  /** Each commit durable in the store, with the event at which it became so: `reported` by the store, or physically
   * present at a kill and never reported in that life (section 3, S4), established only by a later life's opening. */
  readonly commits: readonly { readonly n: number; readonly ev: number; readonly reported: boolean }[];
  readonly recovery?: { readonly from: Counters; readonly to: Counters };
}
/** Broken parties, for the judge's teeth: `new-token` mints a new token for an item resent after a restart;
 * `drop-pending` drops its pending item when killed; `reorder` sends its queued items newest first after a restart. */
export type PBroken = 'new-token' | 'drop-pending' | 'reorder';

function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as { [k: string]: unknown };
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}
const digestOf = (op: POperation, payload: string) => createHash('sha256').update(canon({ operation: op, payload })).digest('hex');
export const renderP = (rc: Rc): string => canon({ answer: rc.answer, batches: rc.batches, reply: rc.reply });

class EngineStopped extends Error {
  readonly failed: boolean;
  constructor(failed: boolean) { super(); this.failed = failed; }
}

/** Plays a schedule with up to two faults (the second normally in the first's recovery). */
export function partiesReference(schedule: PSchedule, faults: readonly PFault[] = [], broken?: PBroken): PRun {
  const store: PCommit[] = [];
  const trace: PMessage[] = [];
  const party: PBoundary[] = [];
  const outboxes = new Map<string, OutboxItem[]>();
  const offline = new Set<string>();
  const senders: string[] = [];
  const engineFaults: { atFault: PCommit[]; afterPhase1?: PCommit[] }[] = [];
  const done = new Set<PFault>();
  let calls = 0, releasable = false, minted = 0, ev = 0;
  const commits: { n: number; ev: number; reported: boolean }[] = [];
  const fell: { fault: PFault; at: Counters }[] = [];
  let inFlight: PItem | undefined;
  let recovery: { from: Counters; to?: Counters } | undefined;
  const counters = (): Counters => ({ calls, messages: trace.length, party: party.length, ev });
  const peek = <K extends PFault['kind']>(kind: K, at: (f: Extract<PFault, { kind: K }>) => boolean) =>
    faults.find((x): x is Extract<PFault, { kind: K }> => x.kind === kind && !done.has(x) && at(x as Extract<PFault, { kind: K }>));
  /** The fault falls now: its recovery starts at this boundary, never at one before it. */
  const fall = (f: PFault) => { done.add(f); fell.push({ fault: f, at: counters() }); recovery ??= { from: counters() }; };
  const due = <K extends PFault['kind']>(kind: K, at: (f: Extract<PFault, { kind: K }>) => boolean) => {
    const f = peek(kind, at);
    if (f) fall(f);
    return f;
  };

  const records = () => store.flatMap((c) => c.records);
  const admission = (t: string) => records().find((r): r is Adm => r.kind === 'admission' && r.token === t);
  const receipt = (t: string) => records().find((r): r is Rc => r.kind === 'receipt' && r.token === t);
  const lastSeq = () => store.flatMap((c) => c.entries).reduce((m, e) => Math.max(m, e.seq), 0);

  // ---- The engine. ----
  function commit(entries: readonly Omit<PEntry, 'seq'>[], recs: readonly PRecord[]): void {
    calls += 1;
    const seq0 = lastSeq();
    const c: PCommit = { n: (store.at(-1)?.n ?? 0) + 1, entries: entries.map((e, i) => ({ ...e, seq: seq0 + i + 1 })), records: recs };
    const f = due('killed', (x) => x.commit === calls) ?? due('write failed', (x) => x.commit === calls);
    if (f) {
      if (f.kind === 'killed' && (f.moment === 'reported' || (f.moment === 'in the store' && f.present))) { store.push(c); commits.push({ n: c.n, ev: ++ev, reported: f.moment === 'reported' }); }
      engineFaults.push({ atFault: store.slice() });
      throw new EngineStopped(f.kind === 'write failed');
    }
    store.push(c);
    commits.push({ n: c.n, ev: ++ev, reported: true });
  }
  function open() {
    // A life is numbered from the store, since a killed engine remembers nothing: one more than the openings durable.
    const life = records().filter((r) => r.kind === 'opening').length + 1;
    commit([], [{ kind: 'opening', life }]);
    const last = engineFaults.at(-1);
    if (last && !last.afterPhase1) last.afterPhase1 = store.slice();
  }
  /** The engine answers a status question at once, writing nothing (section 5). */
  function question(sender: string, token: string): string {
    const ad = admission(token);
    if (!ad || ad.sender !== sender) return 'unknown';
    const rc = receipt(token);
    return rc ? `answered ${renderP(rc)}` : 'open';
  }
  /** The engine serves a request; returns the reply it sends once the receipt's commit is reported. */
  function serve(it: PItem): { what: 'reply' | 'status'; content: string } {
    const ad = admission(it.token);
    if (ad) {
      if (ad.sender !== it.sender) return { what: 'status', content: 'token-foreign' };
      if (ad.operation !== it.operation || ad.digest !== digestOf(it.operation, it.payload)) return { what: 'status', content: 'token-mismatch' };
      return { what: 'reply', content: renderP(receipt(it.token)!) };
    }
    inFlight = it;
    const adm: Adm = { kind: 'admission', token: it.token, sender: it.sender, operation: it.operation, digest: digestOf(it.operation, it.payload), payload: it.payload };
    let rc: Rc;
    if (it.operation === 'message' && it.malformed) {
      rc = { kind: 'receipt', token: it.token, answer: 'refused', batches: [], reply: 'quotation-malformed' };
      commit([], [adm, rc]);
    } else if (it.operation === 'message') {
      rc = { kind: 'receipt', token: it.token, answer: 'wrote', batches: [lastSeq() + 1], reply: 'said' };
      commit([{ kind: 'said', token: it.token }], [adm, rc]);
    } else {
      rc = releasable
        ? { kind: 'receipt', token: it.token, answer: 'operational', batches: [], reply: 'granted' }
        : { kind: 'receipt', token: it.token, answer: 'refused', batches: [], reply: 'release-pending' };
      commit([], [adm, rc]);
    }
    inFlight = undefined;
    return { what: 'reply', content: renderP(rc) };
  }

  // ---- The transport. ----
  /** Carries one message; returns whether it arrived. A party dead when its answer comes never receives it.
   * `handed` runs once the transport has the message and before it arrives (the sender's *sent* boundary). The engine
   * killed before an outgoing message reaches the shim sends nothing; killed once the shim has it, the message goes
   * on; killed on an incoming message's arrival, it acts on nothing of it. A loss or a kill at arrival falls after the
   * send (M1.23od-r1-F3): the message and its sender's *sent* boundary come first, so neither is in that recovery. */
  function carry(m: Omit<PMessage, 'n' | 'ev' | 'delivered'>, dead = false, handed?: () => void): boolean {
    const n = trace.length + 1;
    const kill = peek('engine killed', (x) => x.message === n);
    if (kill?.moment === 'before send') { fall(kill); engineFaults.push({ atFault: store.slice() }); throw new EngineStopped(false); }
    const loss = kill ? undefined : peek('lost', (x) => x.message === n);
    trace.push({ ...m, n, ev: ++ev, delivered: !loss && !dead });
    handed?.();
    if (loss) fall(loss);
    if (kill) { fall(kill); engineFaults.push({ atFault: store.slice() }); throw new EngineStopped(false); }
    return !loss && !dead;
  }

  // ---- The parties. ----
  class PartyKilled extends Error {}
  /** A party boundary; true when the party is killed there (it then restarts at once from its device). */
  function boundary(sender: string, token: string, moment: PartyMoment): boolean {
    const it = outboxes.get(sender)?.find((i) => i.token === token);
    party.push({ n: party.length + 1, ev: ++ev, sender, token, moment, ...(it ? { item: it } : {}) });
    return !!due('party killed', (x) => x.boundary === party.length);
  }
  function restart(sender: string) {
    const box = outboxes.get(sender)!;
    const head = box.findIndex((i) => i.state === 'pending' || i.state === 'queued');
    if (head < 0) return;
    if (broken === 'drop-pending' && box[head]!.state === 'pending') box.splice(head, 1);
    else if (broken === 'new-token' && box[head]!.state === 'pending') box[head] = { ...box[head]!, token: `${box[head]!.token}-${++minted}` };
    else if (broken === 'reorder') {
      const open = box.filter((i) => i.state === 'pending' || i.state === 'queued').reverse();
      const rest = box.filter((i) => !open.includes(i));
      box.splice(0, box.length, ...rest, ...open.map((i) => ({ ...i, state: 'queued' as const })));
    }
  }
  /** The sender's outbox sends what it holds, one item at a time, reconciling each first (section 6). */
  function pump(sender: string) {
    for (;;) {
      if (offline.has(sender)) return;
      const box = outboxes.get(sender)!;
      const k = box.findIndex((i) => i.state === 'pending' || i.state === 'queued');
      if (k < 0) return;
      const item = box[k]!;
      if (item.state === 'queued') box[k] = { ...item, state: 'pending' };
      try {
        if (!carry({ way: 'in', sender, token: item.token, what: 'question', content: 'status' })) continue; // heard nothing: reconnect
        const status = question(sender, item.token);
        if (!carry({ way: 'out', sender, token: item.token, what: 'status', content: status })) continue;
        let answer: string;
        if (status.startsWith('answered ')) answer = status.slice('answered '.length);
        else if (status === 'open') return; // it waits for the answer (nothing stays open between inputs here)
        else {
          let killed = false;
          const sentOk = carry({ way: 'in', sender, token: item.token, what: 'request', content: canon({ operation: item.operation, payload: item.payload }) }, false,
            () => { killed = boundary(sender, item.token, 'sent'); });
          if (!sentOk) { if (killed) throw new PartyKilled(); continue; }
          const reply = serve(item);
          const got = carry({ way: 'out', sender, token: item.token, what: reply.what, content: reply.content }, killed);
          if (killed) throw new PartyKilled();
          if (!got || reply.what !== 'reply') continue; // nothing heard, or a bare status: reconcile again
          answer = reply.content;
        }
        if (boundary(sender, item.token, 'answered')) throw new PartyKilled();
        const rc = receipt(item.token)!; // the answer is rendered from it: the device keeps the receipt it rendered
        box[k] = { ...item, state: rc.answer === 'refused' ? 'refused' : 'taken', receipt: rc };
        if (renderP(rc) !== answer) throw new Error('an answer not rendered from its receipt');
        if (boundary(sender, item.token, 'final')) throw new PartyKilled();
      } catch (e) {
        if (e instanceof PartyKilled) { restart(sender); continue; }
        throw e;
      }
    }
  }
  function submit(it: PItem) {
    if (!outboxes.has(it.sender)) { outboxes.set(it.sender, []); senders.push(it.sender); }
    const box = outboxes.get(it.sender)!;
    box.push({ ...it, seq: box.length + 1, state: 'queued' });
    if (boundary(it.sender, it.token, 'durable')) restart(it.sender);
    pump(it.sender);
  }

  /** Runs `f`; on an engine fault, `engine-fault` to the sender a failed write was serving, phase 1 again, and every
   * party reconnecting, each guarded the same way (a second fault in recovery). */
  function guard(f: () => void) {
    try { f(); } catch (e) {
      if (!(e instanceof EngineStopped)) throw e;
      const to = inFlight;
      inFlight = undefined;
      guard(() => {
        // `engine-fault` is the surviving engine's own send: a kill at its boundaries is a fault in this recovery.
        if (e.failed && to) carry({ way: 'out', sender: to.sender, token: to.token, what: 'status', content: 'engine-fault' });
        open();
        for (const s of senders) pump(s);
      });
    }
  }

  // A fault's recovery ends when what it interrupted has been taken up again: before the schedule's next input.
  const ended = () => { if (recovery && !recovery.to) recovery.to = counters(); };
  guard(open);
  ended();
  for (const input of schedule.inputs) {
    if (input.do === 'world') releasable = input.releasable;
    else if (input.do === 'disconnect') offline.add(input.sender);
    else if (input.do === 'reconnect') { offline.delete(input.sender); guard(() => pump(input.sender)); }
    else guard(() => submit(input.item));
    ended();
  }
  // The drain (G4's precondition): every party reconnects and retries until its outbox is final.
  offline.clear();
  for (const s of senders) guard(() => pump(s));
  ended();
  return {
    store, trace, party, engineFaults, fired: done.size, fell, commits,
    outboxes: Object.fromEntries([...outboxes].map(([s, b]) => [s, b.slice()])),
    ...(recovery ? { recovery: { from: recovery.from, to: recovery.to ?? counters() } } : {}),
  };
}

/** The faults at one message of a run's trace: lost in transit, and the engine killed at its transport boundaries. */
function messageFaults(m: PMessage): PFault[] {
  const out: PFault[] = [];
  if (m.delivered) out.push({ kind: 'lost', message: m.n });
  if (m.way === 'in') out.push({ kind: 'engine killed', message: m.n, moment: 'arrive' });
  else out.push({ kind: 'engine killed', message: m.n, moment: 'before send' }, { kind: 'engine killed', message: m.n, moment: 'sent' });
  return out;
}

/** Every single fault at every boundary of the clean run (section 13's table, as far as these boundaries): each store
 * call's four kill moments and its write failure; each message lost, and the engine killed at its arrival or on each
 * side of its send; each party boundary. The *opening* class adds no boundary here: phase 1's one commit is the
 * opening, and phase 2 finishes nothing, since every request here is answered in the commit that admits it; so the end
 * of each phase is the moment the opening's commit is reported, the store class's *reported* boundary of that call,
 * with the same durable state and the same messages. */
export function partiesFaults(schedule: PSchedule): PFault[] {
  const clean = partiesReference(schedule);
  const out: PFault[] = [];
  for (let k = 1; k <= clean.store.length; k += 1) {
    out.push({ kind: 'killed', commit: k, moment: 'before' });
    out.push({ kind: 'killed', commit: k, moment: 'in the store', present: true });
    out.push({ kind: 'killed', commit: k, moment: 'in the store', present: false });
    out.push({ kind: 'killed', commit: k, moment: 'reported' });
    out.push({ kind: 'write failed', commit: k });
  }
  for (const m of clean.trace) out.push(...messageFaults(m));
  for (const b of clean.party) out.push({ kind: 'party killed', boundary: b.n });
  return out;
}

/** After a single fault, every boundary of the recovery that follows it, faulted once (section 13, *Coverage*). */
export function recoveryFaults(schedule: PSchedule, first: PFault): PFault[] {
  const run = partiesReference(schedule, [first]);
  if (!run.recovery) return [];
  const { from, to } = run.recovery;
  const out: PFault[] = [];
  for (let k = from.calls + 1; k <= to.calls; k += 1) {
    out.push({ kind: 'killed', commit: k, moment: 'before' });
    out.push({ kind: 'killed', commit: k, moment: 'in the store', present: true });
    out.push({ kind: 'killed', commit: k, moment: 'in the store', present: false });
    out.push({ kind: 'killed', commit: k, moment: 'reported' });
    out.push({ kind: 'write failed', commit: k });
  }
  // A fault falls after every boundary before it, its own message and that message's send included (`carry`), so the
  // recovery is what follows the counters as they stood when it fell. One before a send leaves that message unsent.
  for (let n = from.messages + 1; n <= to.messages; n += 1) out.push(...messageFaults(run.trace[n - 1]!));
  for (let n = from.party + 1; n <= to.party; n += 1) out.push({ kind: 'party killed', boundary: n });
  return out;
}

/** Every order of two independent senders' inputs, each keeping its own sender's order: one schedule each. */
export function interleavings(name: string, a: readonly PInput[], b: readonly PInput[]): PSchedule[] {
  const out: PInput[][] = [];
  const go = (i: number, j: number, acc: PInput[]) => {
    if (i === a.length && j === b.length) { out.push(acc); return; }
    if (i < a.length) go(i + 1, j, [...acc, a[i]!]);
    if (j < b.length) go(i, j + 1, [...acc, b[j]!]);
  };
  go(0, 0, []);
  return out.map((inputs, k) => ({ name: `${name} #${k + 1}`, inputs }));
}

/** G1, G2, G4, G5 and G7 (as far as these commits reach) over a faulted run, against the clean run of the same
 * schedule, with section 6's outbox rules. Returns each breach. */
export function judgeParties(clean: PRun, faulted: PRun): string[] {
  const out: string[] = [];
  const recs = faulted.store.flatMap((c) => c.records);
  const rc = (t: string) => recs.find((r): r is Rc => r.kind === 'receipt' && r.token === t);
  const adm = (t: string) => recs.find((r): r is Adm => r.kind === 'admission' && r.token === t);
  const at = (pred: (r: PRecord) => boolean) => faulted.store.findIndex((c) => c.records.some(pred));
  // G1, after each engine fault: the store at the end of its phase 1 is the store at that fault plus one commit holding
  // exactly one opening record. Every later fault's store, and the final store, keep all that was durable before it:
  // the end of the last phase 1, or, where a fault cut a phase 1 short, the store at the fault before it, to which the
  // cut phase 1 can have added only its own opening, present or absent as S4 allows.
  const opening = (c: PCommit | undefined) => !!c && c.entries.length === 0 && c.records.length === 1 && c.records[0]!.kind === 'opening';
  let kept: readonly PCommit[] = [];
  faulted.engineFaults.forEach((f, i) => {
    if (canon(f.atFault.slice(0, kept.length)) !== canon(kept)) out.push(`G1: fault ${i + 1} found durable history lost or changed`);
    if (f.afterPhase1) {
      if (canon(f.afterPhase1.slice(0, f.atFault.length)) !== canon(f.atFault)) out.push(`G1: the durable history was changed after fault ${i + 1}`);
      const extra = f.afterPhase1.slice(f.atFault.length);
      if (extra.length !== 1 || !opening(extra[0])) out.push(`G1: phase 1 after fault ${i + 1} wrote other than one opening commit`);
      kept = f.afterPhase1;
      return;
    }
    const next = faulted.engineFaults[i + 1];
    if (!next) { out.push(`G1: no opening after fault ${i + 1}`); return; }
    const extra = next.atFault.slice(f.atFault.length);
    if (extra.length > 1 || (extra.length === 1 && !opening(extra[0]))) out.push(`G1: fault ${i + 2} cut phase 1 after fault ${i + 1}, which wrote more than its opening`);
    kept = f.atFault;
  });
  if (canon(faulted.store.slice(0, kept.length)) !== canon(kept)) out.push('G1: the final store lost or changed durable history');
  // G2: every receipt durable at any fault unchanged; every reply and *answered* status rendered from its receipt,
  // sent only to its sender, one way; every outbox's final item holds exactly its token's receipt.
  for (const f of faulted.engineFaults) for (const r of f.atFault.flatMap((c) => c.records))
    if (r.kind === 'receipt' && canon(rc(r.token)) !== canon(r)) out.push(`G2: ${r.token}'s receipt changed`);
  const answers = new Map<string, string>();
  for (const m of faulted.trace.filter((x) => x.way === 'out' && (x.what === 'reply' || x.content.startsWith('answered ')))) {
    const content = m.what === 'reply' ? m.content : m.content.slice('answered '.length);
    const r = rc(m.token);
    if (!r || renderP(r) !== content) out.push(`G2: an answer to ${m.token} not rendered from its receipt`);
    if (adm(m.token)?.sender !== m.sender) out.push(`G2: ${m.token}'s answer sent to ${m.sender}, not its sender`);
    if (answers.has(m.token) && answers.get(m.token) !== content) out.push(`G2: ${m.token} answered two ways`);
    answers.set(m.token, content);
  }
  for (const [sender, box] of Object.entries(faulted.outboxes)) for (const i of box) {
    if ((i.state === 'taken' || i.state === 'refused') && canon(i.receipt) !== canon(rc(i.token))) out.push(`G2: ${sender}'s item ${i.seq} holds another receipt than its token's`);
    if (i.state === 'refused' && i.receipt?.answer !== 'refused') out.push(`G2: ${sender}'s item ${i.seq} refused without a refusal`);
    if (i.state === 'taken' && i.receipt?.answer === 'refused') out.push(`G2: ${sender}'s item ${i.seq} taken on a refusal`);
  }
  // G4: one admission and one receipt per token; each receipt names exactly its batches; after the drain every
  // durable outbox item final and its token admitted once; every request the clean run answered answered.
  const tokens = new Set(recs.flatMap((r) => ('token' in r ? [r.token] : [])));
  const count = (kind: string, t: string) => recs.filter((r) => r.kind === kind && 'token' in r && r.token === t).length;
  const firsts = faulted.store.flatMap((c) => c.entries.slice(0, 1));
  for (const t of tokens) {
    if (count('admission', t) !== 1) out.push(`G4: ${t} admitted ${count('admission', t)} times`);
    if (count('receipt', t) !== 1) out.push(`G4: ${t} has ${count('receipt', t)} receipts`);
    const r = rc(t);
    if (r && canon(r.batches) !== canon(firsts.filter((e) => e.token === t).map((e) => e.seq))) out.push(`G4: ${t}'s receipt doesn't name exactly its batches`);
  }
  const cleanItems = Object.values(clean.outboxes).flat();
  const faultedItems = Object.values(faulted.outboxes).flat();
  for (const i of cleanItems) {
    const mine = faultedItems.filter((x) => x.sender === i.sender && x.seq === i.seq);
    if (mine.length !== 1) { out.push(`G4: ${i.sender}'s item ${i.seq} lost from its outbox`); continue; }
    const m = mine[0]!;
    if (m.state !== 'taken' && m.state !== 'refused') out.push(`G4: ${i.sender}'s item ${i.seq} not final after the drain`);
    // At most one admission per item: it keeps its one token, admitted once (a token minted afresh is a second admission).
    if (m.token !== i.token) out.push(`G4: ${i.sender}'s item ${i.seq} resent under a new token`);
    if (count('admission', i.token) !== 1) out.push(`G4: ${i.sender}'s item ${i.seq} admitted ${count('admission', i.token)} times under its token`);
  }
  for (const t of tokens) if (adm(t) && !rc(t)) out.push(`G4: ${t} admitted and never answered`);
  // Section 6 (R8): each sender's items admitted in its own sequence order, each only once the one before is final.
  for (const [sender, box] of Object.entries(clean.outboxes)) {
    const order = box.map((i) => i.token);
    const seen = recs.filter((r): r is Adm => r.kind === 'admission' && r.sender === sender).map((r) => r.token);
    if (canon(seen) !== canon(order.filter((t) => seen.includes(t)))) out.push(`R8: ${sender}'s items admitted out of sequence order`);
    for (let k = 1; k < seen.length; k += 1)
      if (at((r) => r.kind === 'admission' && r.token === seen[k]) <= at((r) => r.kind === 'receipt' && r.token === seen[k - 1]!)) out.push(`R8: ${sender}'s ${seen[k]} admitted before ${seen[k - 1]} was answered`);
  }
  // Section 6 at the device, judged on the run's one order of events, never on R's own steps. (a) A sender's next item
  // is sent only once the one before it is final on the device, its state and receipt durable (its *final* boundary).
  // (b) Every send of an item is preceded by its reconciliation: a status question about that token answered *unknown*,
  // with no other request of the sender between. (c) The device takes an answer only once one was delivered to it.
  // (d) Every request carries its item as composed, and is admitted as composed.
  // One order of events (M1.23od-r1-F1): every message, party boundary and commit has its own whole number, and each
  // stream keeps its own order in it.
  const evs = [...faulted.trace, ...faulted.party, ...faulted.commits].map((x) => x.ev);
  if (evs.some((e) => !Number.isInteger(e) || e < 1) || new Set(evs).size !== evs.length) out.push('order: the events are not one order of distinct whole numbers');
  for (const [name, xs] of [['trace', faulted.trace], ['party', faulted.party], ['commits', faulted.commits]] as const)
    if (xs.some((x, i) => i > 0 && x.ev <= xs[i - 1]!.ev)) out.push(`order: the ${name} out of its own order`);
  // Causal order: every message out answers a message in from the same sender about the same token, delivered before it.
  for (const m of faulted.trace.filter((x) => x.way === 'out'))
    if (!faulted.trace.some((x) => x.way === 'in' && x.delivered && x.sender === m.sender && x.token === m.token && x.ev < m.ev))
      out.push(`order: ${m.sender}'s ${m.token} answered before anything about it arrived`);
  // Each item's lifecycle on its device, the first and the last included (section 6). (e) Nothing about an item is sent
  // before the item, as composed, is durable on its device (its *durable* boundary). (f) Its final state is durable only
  // after its answer was delivered and taken (*answered*), and holds exactly the receipt that answer rendered; every item
  // final on its device reached a *final* boundary.
  const composed = (i: PItem | undefined, x: PItem | undefined) => !!i && !!x && i.sender === x.sender && i.token === x.token && i.operation === x.operation && i.payload === x.payload;
  for (const m of faulted.trace.filter((x) => x.way === 'in')) {
    const item = faultedItems.find((i) => i.sender === m.sender && i.token === m.token);
    if (!faulted.party.some((b) => b.moment === 'durable' && b.sender === m.sender && b.token === m.token && b.ev < m.ev && composed(b.item, item)))
      out.push(`section 6: ${m.sender}'s ${m.token} ${m.what} sent before its item was durable as composed`);
  }
  for (const b of faulted.party.filter((x) => x.moment === 'final')) {
    const r = b.item?.receipt;
    const took = faulted.party.some((a) => a.moment === 'answered' && a.sender === b.sender && a.token === b.token && a.ev < b.ev);
    const heard = !!r && faulted.trace.some((m) => m.way === 'out' && m.delivered && m.sender === b.sender && m.token === b.token && m.ev < b.ev
      && (m.what === 'reply' ? m.content : m.content.startsWith('answered ') ? m.content.slice('answered '.length) : undefined) === renderP(r));
    if (!took || !heard || r?.token !== b.token) out.push(`section 6: ${b.sender}'s ${b.token} final on its device before its answer was delivered and taken`);
  }
  for (const i of faultedItems.filter((x) => x.state === 'taken' || x.state === 'refused'))
    if (!faulted.party.some((b) => b.moment === 'final' && b.sender === i.sender && b.token === i.token && canon(b.item?.receipt) === canon(i.receipt)))
      out.push(`section 6: ${i.sender}'s ${i.token} final with no final boundary`);
  // When a commit counts as durable for P8-I1 (M1.23od-r1-F2): once the store reported it; one physically present at a
  // kill but never reported counts only once a later life's opening is reported, which establishes the recovered store.
  const evOf = (n: number) => {
    const c = faulted.commits.find((x) => x.n === n);
    if (!c) return Infinity;
    if (c.reported) return c.ev;
    return faulted.commits.find((x) => x.n > n && x.reported && opening(faulted.store.find((y) => y.n === x.n)))?.ev ?? Infinity;
  };
  for (const [sender, box] of Object.entries(clean.outboxes)) for (let k = 1; k < box.length; k += 1) {
    const prev = box[k - 1]!.token, next = box[k]!.token;
    const sends = faulted.trace.filter((m) => m.way === 'in' && m.what === 'request' && m.token === next).map((m) => m.ev);
    if (sends.length === 0) continue;
    const final = faulted.party.find((b) => b.token === prev && b.moment === 'final' && (b.item?.state === 'taken' || b.item?.state === 'refused') && canon(b.item.receipt) === canon(rc(prev)));
    if (!final || final.ev > Math.min(...sends)) out.push(`section 6: ${sender}'s ${next} sent before ${prev} was final on its device`);
  }
  for (const m of faulted.trace.filter((x) => x.way === 'in' && x.what === 'request')) {
    const before = faulted.trace.filter((x) => x.sender === m.sender && x.ev < m.ev);
    const q = before.findLast((x) => x.way === 'in');
    const unknown = before.find((x) => x.way === 'out' && x.what === 'status' && x.token === m.token && x.content === 'unknown' && x.delivered && q !== undefined && x.ev > q.ev);
    if (!q || q.what !== 'question' || q.token !== m.token || !unknown) out.push(`section 6: ${m.sender}'s ${m.token} sent without its reconciliation first`);
    const item = Object.values(faulted.outboxes).flat().find((i) => i.sender === m.sender && i.token === m.token);
    if (!item || m.content !== canon({ operation: item.operation, payload: item.payload })) out.push(`section 6: ${m.sender}'s ${m.token} sent otherwise than composed`);
  }
  for (const b of faulted.party.filter((x) => x.moment === 'answered'))
    if (!faulted.trace.some((m) => m.way === 'out' && m.sender === b.sender && m.token === b.token && m.delivered && m.ev < b.ev && (m.what === 'reply' || m.content.startsWith('answered '))))
      out.push(`section 6: ${b.sender} took ${b.token}'s answer without one delivered`);
  for (const i of faultedItems) {
    const a = adm(i.token);
    if (a && (a.operation !== i.operation || a.payload !== i.payload || a.sender !== i.sender)) out.push(`G4: ${i.sender}'s item ${i.seq} admitted otherwise than composed`);
  }
  // P8-I1: an answer leaves the engine only once the store has reported its receipt's commit durable (`evOf`).
  for (const m of faulted.trace.filter((x) => x.way === 'out' && (x.what === 'reply' || x.content.startsWith('answered ')))) {
    const c = faulted.store.find((x) => x.records.some((y) => y.kind === 'receipt' && y.token === m.token));
    if (!c || evOf(c.n) > m.ev) out.push(`P8-I1: ${m.token}'s answer sent before its receipt was durable`);
  }
  // G5: no race reopened (inputs are never delivered while the engine is down here, and every party retries before the
  // next input), so the book and the request records are the clean run's, openings aside.
  const strip = (s: readonly PCommit[]) => s.filter((c) => c.entries.length > 0 || c.records.some((r) => r.kind !== 'opening'))
    .map((c) => ({ entries: c.entries, records: c.records.filter((r) => r.kind !== 'opening') }));
  if (canon(strip(faulted.store)) !== canon(strip(clean.store))) out.push('G5: the book or the request records differ from the clean run');
  // G7: what only the fault made is named: an opening commit per life, lives counted from 1, holding only the opening,
  // and no more lives than the engine faults that fell; nothing else differs (G5 above).
  const openings = faulted.store.filter((c) => c.records.some((r) => r.kind === 'opening'));
  const lives = openings.map((c) => (c.records.find((r) => r.kind === 'opening') as { life: number }).life);
  if (openings.some((c) => c.records.length !== 1 || c.entries.length !== 0)) out.push('G7: an opening commit holds more than its opening');
  if (lives.some((l, i) => l !== i + 1)) out.push('G7: lives not numbered 1, 2, … in order');
  if (openings.length > 1 + faulted.engineFaults.length) out.push(`G7: ${openings.length} openings for ${faulted.engineFaults.length} engine faults`);
  return out;
}

/** R's comparison: the store, the transport trace as messages with their content, and every outbox. */
export function compareParties(expected: PRun, actual: PRun): string[] {
  const out: string[] = [];
  if (canon(actual.store) !== canon(expected.store)) out.push('store');
  // Each message with its place in the run's one order, so its order against the party boundaries and commits is kept.
  const msgs = (r: PRun) => canon(r.trace.map(({ ev, way, sender, token, what, content, delivered }) => ({ ev, way, sender, token, what, content, delivered })));
  if (msgs(actual) !== msgs(expected)) out.push('trace');
  if (canon(actual.outboxes) !== canon(expected.outboxes)) out.push('outboxes');
  // The device's own history: each boundary, in the run's one order, with the item as durable then.
  const dev = (r: PRun) => canon(r.party.map(({ ev, sender, token, moment, item }) => ({ ev, sender, token, moment, item })));
  if (dev(actual) !== dev(expected)) out.push('party');
  if (canon(actual.engineFaults) !== canon(expected.engineFaults) || canon(actual.commits) !== canon(expected.commits)) out.push('faults');
  return out;
}
