// R, part 7 (M1.23og): part 4's outboxes on part 2's timed transport. Part 8, section 6 (*Outboxes*), section 12
// (*The schedule*: inputs held while the engine is down, delivered when it listens again; G1's second fault in
// recovery), section 13 (*Downtimes and clock steps*: downtimes of 30 and 120 seconds; *Coverage*: each single fault,
// then every boundary of its recovery once) and section 3 (*The faults G9 covers*). Written from the specification,
// never from the engine or its stored outputs.
//
// The engine, the parties and their outboxes are part 4's (`request-parties-reference.ts`): a player's said message,
// or one the relay classified malformed, and the steward's release, granted or refused by the world the schedule sets;
// each sender's outbox durable on its device, one item sent at a time, each send preceded by its reconciliation. What
// this part adds is time. Every input has its instant (whole seconds from 0), and an engine killed stays down for the
// fault's downtime (30 seconds unless the fault says otherwise; a failed write, which the engine survives, none), then
// listens again: phase 1's opening, then every party reconnects. While it is down the parties keep working on their own
// devices: a submission is made durable at its instant, as when the engine listens.
//
// Readings, each fixed with the schedule as section 12 lets a schedule fix it:
// - What a party sends while the engine is down is the schedule's choice (`whileDown`): `hold`, the party sees no
//   connection and sends nothing until the engine listens again (a table offline, section 6); `lose`, it sends, and the
//   transport delivers nothing to an engine that is not listening, so the party hears nothing and waits for the
//   engine to listen again, as part 1's retry policy does for a lost message. Either way the item stays pending or
//   queued on its device and is reconciled first when the engine listens again (section 6: never dropped, never
//   resent under a new token, never matched by words).
// - When the engine listens again, the items held for it reach it in the order they were made durable (part 2: an
//   input scheduled while the engine is down arrives, in scheduled order, when it listens again): the parties take
//   turns, the one whose head item was made durable first sending its next item, one item at a time.
// - The engine reads operational time nowhere here (no waits; part 2's waits are what read it), so a clock step while
//   it is down changes nothing this part can observe; M1.23oe and M1.23of judge clock steps where time is read.
// - A `world` change while the engine is down is a race the fault reopens: a release held across it is judged against
//   the world at the instant the engine admitted it, not against the clean run (G5). The world itself is the schedule's,
//   fixed before the run: every run's world changes are checked against it (value, order and instant), and no fault
//   may alter them (M1.23og-r1-F1).
//
// What waits beyond M1 is part 4's: the narrator's harness and every stream (M2), the restored world (M1.18of), the
// preparer's boundaries (part 3).
import {
  judgeParties, renderP, type Counters, type OutboxItem, type PBoundary, type PBroken, type PCommit, type PFault, type PInput,
  type PItem, type PMessage, type PRecord, type PRun,
} from './request-parties-reference.ts';
import { createHash } from 'node:crypto';

export type TInput = PInput & { readonly at: number };
export interface TSchedule { readonly name: string; readonly inputs: readonly TInput[]; readonly whileDown: 'hold' | 'lose' }

/** Part 4's faults, an engine kill with its downtime, and the engine killed at an instant, before anything at it. */
export type TFault =
  | (Extract<PFault, { kind: 'killed' }> & { readonly down?: number })
  | (Extract<PFault, { kind: 'engine killed' }> & { readonly down?: number })
  | Extract<PFault, { kind: 'write failed' | 'lost' | 'party killed' }>
  | { readonly kind: 'killed at'; readonly at: number; readonly down?: number };

/** A window the engine was down: the instants it stopped and listened again, and the run's event count at each. */
export interface Down { readonly from: number; readonly to: number; readonly evFrom: number; readonly evTo?: number }
export interface TRun extends Omit<PRun, 'fell' | 'commits'> {
  readonly fell: readonly { readonly fault: TFault; readonly at: Counters }[];
  /** Each durable commit, as part 4's, with the instant it became durable. */
  readonly commits: readonly { readonly n: number; readonly ev: number; readonly reported: boolean; readonly at: number }[];
  readonly downs: readonly Down[];
  /** Each item made durable on its device while the engine was down: its sender and sequence number. */
  readonly heldItems: readonly { readonly sender: string; readonly seq: number }[];
  /** Each change of the world the schedule sets, at its place in the run's one order of events. */
  readonly worlds: readonly { readonly ev: number; readonly at: number; readonly releasable: boolean }[];
}

type Rc = Extract<PRecord, { kind: 'receipt' }>;
type Adm = Extract<PRecord, { kind: 'admission' }>;

function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as { [k: string]: unknown };
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}
const digestOf = (op: string, payload: string) => createHash('sha256').update(canon({ operation: op, payload })).digest('hex');

class EngineStopped extends Error {
  readonly failed: boolean;
  readonly down: number;
  constructor(failed: boolean, down: number) { super(); this.failed = failed; this.down = down; }
}
class PartyKilled extends Error {}

/** Plays a timed schedule with up to two faults (the second normally in the first's recovery). */
export function timedPartiesReference(schedule: TSchedule, faults: readonly TFault[] = [], broken?: PBroken): TRun {
  const store: PCommit[] = [];
  const trace: PMessage[] = [];
  const party: PBoundary[] = [];
  const outboxes = new Map<string, OutboxItem[]>();
  const offline = new Set<string>();
  const senders: string[] = [];
  const engineFaults: { atFault: PCommit[]; afterPhase1?: PCommit[] }[] = [];
  const done = new Set<TFault>();
  const commits: { n: number; ev: number; reported: boolean; at: number }[] = [];
  const fell: { fault: TFault; at: Counters }[] = [];
  const downs: { from: number; to: number; evFrom: number; evTo?: number }[] = [];
  const heldItems: { sender: string; seq: number }[] = [];
  const worlds: { ev: number; at: number; releasable: boolean }[] = [];
  const durableAt = new Map<string, number>(); // `${sender}#${seq}` -> the event its item was first made durable
  let calls = 0, releasable = false, minted = 0, ev = 0, now = 0;
  let upAt: number | undefined;
  let reopened = true;
  let inFlight: PItem | undefined;
  let recovery: { from: Counters; to?: Counters } | undefined;
  const isDown = () => upAt !== undefined;
  const counters = (): Counters => ({ calls, messages: trace.length, party: party.length, ev });
  const peek = <K extends TFault['kind']>(kind: K, at: (f: Extract<TFault, { kind: K }>) => boolean) =>
    faults.find((x): x is Extract<TFault, { kind: K }> => x.kind === kind && !done.has(x) && at(x as Extract<TFault, { kind: K }>));
  const fall = (f: TFault) => { done.add(f); fell.push({ fault: f, at: counters() }); recovery ??= { from: counters() }; };
  const due = <K extends TFault['kind']>(kind: K, at: (f: Extract<TFault, { kind: K }>) => boolean) => {
    const f = peek(kind, at);
    if (f) fall(f);
    return f;
  };
  const downOf = (f: { readonly down?: number }) => f.down ?? 30;

  const records = () => store.flatMap((c) => c.records);
  const admission = (t: string) => records().find((r): r is Adm => r.kind === 'admission' && r.token === t);
  const receipt = (t: string) => records().find((r): r is Rc => r.kind === 'receipt' && r.token === t);
  const lastSeq = () => store.flatMap((c) => c.entries).reduce((m, e) => Math.max(m, e.seq), 0);

  // ---- The engine: part 4's. ----
  function commit(entries: readonly { kind: 'said'; token: string }[], recs: readonly PRecord[]): void {
    calls += 1;
    const seq0 = lastSeq();
    const c: PCommit = { n: (store.at(-1)?.n ?? 0) + 1, entries: entries.map((e, i) => ({ ...e, seq: seq0 + i + 1 })), records: recs };
    const f = due('killed', (x) => x.commit === calls) ?? due('write failed', (x) => x.commit === calls);
    if (f) {
      if (f.kind === 'killed' && (f.moment === 'reported' || (f.moment === 'in the store' && f.present))) { store.push(c); commits.push({ n: c.n, ev: ++ev, reported: f.moment === 'reported', at: now }); }
      engineFaults.push({ atFault: store.slice() });
      throw new EngineStopped(f.kind === 'write failed', f.kind === 'killed' ? downOf(f) : 0);
    }
    store.push(c);
    commits.push({ n: c.n, ev: ++ev, reported: true, at: now });
  }
  function open() {
    const life = records().filter((r) => r.kind === 'opening').length + 1;
    commit([], [{ kind: 'opening', life }]);
    const last = engineFaults.at(-1);
    if (last && !last.afterPhase1) last.afterPhase1 = store.slice();
    reopened = true;
  }
  function question(sender: string, token: string): string {
    const ad = admission(token);
    if (!ad || ad.sender !== sender) return 'unknown';
    const rc = receipt(token);
    return rc ? `answered ${renderP(rc)}` : 'open';
  }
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

  // ---- The transport: part 4's, and nothing delivered to an engine that is down. ----
  function carry(m: Omit<PMessage, 'n' | 'ev' | 'delivered'>, dead = false, handed?: () => void): boolean {
    const n = trace.length + 1;
    if (isDown()) {
      // Sent while the engine is down (`lose`): delivered to nobody, and no engine boundary to fault.
      trace.push({ ...m, n, ev: ++ev, delivered: false });
      handed?.();
      return false;
    }
    const kill = peek('engine killed', (x) => x.message === n);
    if (kill?.moment === 'before send') { fall(kill); engineFaults.push({ atFault: store.slice() }); throw new EngineStopped(false, downOf(kill)); }
    const loss = kill ? undefined : peek('lost', (x) => x.message === n);
    trace.push({ ...m, n, ev: ++ev, delivered: !loss && !dead });
    handed?.();
    if (loss) fall(loss);
    if (kill) { fall(kill); engineFaults.push({ atFault: store.slice() }); throw new EngineStopped(false, downOf(kill)); }
    return !loss && !dead;
  }

  // ---- The parties: part 4's, one item at a time. ----
  function boundary(sender: string, token: string, moment: PBoundary['moment']): boolean {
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
  const headOf = (sender: string) => outboxes.get(sender)!.find((i) => i.state === 'pending' || i.state === 'queued');
  /** The sender's outbox takes its head item as far as it can: `final`, `blocked` (it waits: offline, the engine down
   * or the answer open) or `empty`. */
  function pumpOne(sender: string): 'final' | 'blocked' | 'empty' {
    for (;;) {
      if (offline.has(sender)) return 'blocked';
      const box = outboxes.get(sender)!;
      const k = box.findIndex((i) => i.state === 'pending' || i.state === 'queued');
      if (k < 0) return 'empty';
      if (isDown() && schedule.whileDown === 'hold') return 'blocked';
      const item = box[k]!;
      if (item.state === 'queued') box[k] = { ...item, state: 'pending' };
      // Heard nothing: a lost message is retried at once; with the engine down, the party waits for it to listen.
      const unheard = () => (isDown() ? 'blocked' : undefined);
      try {
        if (!carry({ way: 'in', sender, token: item.token, what: 'question', content: 'status' })) { const b = unheard(); if (b) return b; continue; }
        const status = question(sender, item.token);
        if (!carry({ way: 'out', sender, token: item.token, what: 'status', content: status })) continue;
        let answer: string;
        if (status.startsWith('answered ')) answer = status.slice('answered '.length);
        else if (status === 'open') return 'blocked';
        else {
          let killed = false;
          const sentOk = carry({ way: 'in', sender, token: item.token, what: 'request', content: canon({ operation: item.operation, payload: item.payload }) }, false,
            () => { killed = boundary(sender, item.token, 'sent'); });
          if (!sentOk) { if (killed) throw new PartyKilled(); const b = unheard(); if (b) return b; continue; }
          const reply = serve(item);
          const got = carry({ way: 'out', sender, token: item.token, what: reply.what, content: reply.content }, killed);
          if (killed) throw new PartyKilled();
          if (!got || reply.what !== 'reply') continue;
          answer = reply.content;
        }
        if (boundary(sender, item.token, 'answered')) throw new PartyKilled();
        const rc = receipt(item.token)!;
        box[k] = { ...item, state: rc.answer === 'refused' ? 'refused' : 'taken', receipt: rc };
        if (renderP(rc) !== answer) throw new Error('an answer not rendered from its receipt');
        if (boundary(sender, item.token, 'final')) throw new PartyKilled();
        return 'final';
      } catch (e) {
        // Killed at its final boundary, the item is already final: the turn ends there, as it would have, and the
        // next party's head goes next (M1.23og-r0-F2, the recovery after a downtime of 120 seconds).
        if (e instanceof PartyKilled) { const done = box[k]!.state === 'taken' || box[k]!.state === 'refused'; restart(sender); if (done) return 'final'; continue; }
        throw e;
      }
    }
  }
  function pump(sender: string) { while (pumpOne(sender) === 'final'); }
  /** Every party connected takes its turn, the head made durable first going first, one item at a time. */
  function reconcileAll() {
    const stuck = new Set<string>();
    for (;;) {
      if (isDown()) return;
      const ready = senders.filter((s) => !offline.has(s) && !stuck.has(s) && headOf(s));
      if (ready.length === 0) return;
      const at = (s: string) => durableAt.get(`${s}#${headOf(s)!.seq}`) ?? Infinity;
      const s = ready.reduce((a, b) => (at(b) < at(a) ? b : a));
      if (pumpOne(s) !== 'final') stuck.add(s);
    }
  }
  function submit(it: PItem) {
    if (!outboxes.has(it.sender)) { outboxes.set(it.sender, []); senders.push(it.sender); }
    const box = outboxes.get(it.sender)!;
    const seq = box.length + 1;
    box.push({ ...it, seq, state: 'queued' });
    durableAt.set(`${it.sender}#${seq}`, ev + 1);
    if (isDown()) heldItems.push({ sender: it.sender, seq });
    if (boundary(it.sender, it.token, 'durable')) restart(it.sender);
    // Items made durable before it, held for an engine that was down, go first.
    if (senders.some((s) => s !== it.sender && headOf(s) && !offline.has(s))) reconcileAll();
    else pump(it.sender);
  }

  function goDown(d: number) {
    upAt = now + d;
    reopened = false;
    downs.push({ from: now, to: now + d, evFrom: ev });
  }
  function listen() {
    upAt = undefined;
    const w = downs.at(-1);
    if (w) w.evTo = ev;
    open();
    reconcileAll();
  }
  /** Runs `f`; on a failed write, `engine-fault` to the sender it was serving and phase 1 again at once; on a kill, the
   * engine is down for the fault's downtime. Each recovery is guarded the same way (a second fault in recovery). */
  function guard(f: () => void) {
    try { f(); } catch (e) {
      if (!(e instanceof EngineStopped)) throw e;
      const to = inFlight;
      inFlight = undefined;
      if (!e.failed) { goDown(e.down); return; }
      guard(() => {
        if (to) carry({ way: 'out', sender: to.sender, token: to.token, what: 'status', content: 'engine-fault' });
        open();
        reconcileAll();
      });
    }
  }
  // A fault's recovery ends when what it interrupted has been taken up again: the engine listens, has opened, and every
  // party connected has taken up what it held.
  const ended = () => { if (recovery && !recovery.to && !isDown() && reopened) recovery.to = counters(); };

  guard(open);
  ended();
  const inputs = [...schedule.inputs].sort((a, b) => a.at - b.at);
  const last = Math.max(0, ...inputs.map((i) => i.at));
  for (let t = 0; t <= last + 1000; t += 1) {
    now = t;
    if (!isDown()) {
      const k = due('killed at', (x) => x.at === t);
      if (k) { engineFaults.push({ atFault: store.slice() }); goDown(downOf(k)); }
    }
    if (upAt !== undefined && t >= upAt) guard(listen);
    for (const input of inputs.filter((x) => x.at === t)) {
      if (input.do === 'world') { releasable = input.releasable; worlds.push({ ev: ++ev, at: t, releasable }); }
      else if (input.do === 'disconnect') offline.add(input.sender);
      else if (input.do === 'reconnect') { offline.delete(input.sender); guard(() => pump(input.sender)); }
      else guard(() => submit(input.item));
    }
    // The drain (G4's precondition): from the last input on, every party reconnects and retries until its outbox is final.
    if (t >= last && !isDown()) { offline.clear(); guard(reconcileAll); }
    ended();
    if (t >= last && !isDown() && senders.every((s) => !headOf(s))) break;
  }
  return {
    store, trace, party, engineFaults, fired: done.size, fell, commits, downs, heldItems, worlds,
    outboxes: Object.fromEntries([...outboxes].map(([s, b]) => [s, b.slice()])),
    ...(recovery ? { recovery: { from: recovery.from, to: recovery.to ?? counters() } } : {}),
  };
}

function messageFaults(m: PMessage, downs: readonly number[]): TFault[] {
  const out: TFault[] = [];
  if (m.delivered) out.push({ kind: 'lost', message: m.n });
  for (const down of downs) {
    if (m.way === 'in') out.push({ kind: 'engine killed', message: m.n, moment: 'arrive', down });
    else out.push({ kind: 'engine killed', message: m.n, moment: 'before send', down }, { kind: 'engine killed', message: m.n, moment: 'sent', down });
  }
  return out;
}
function storeFaults(k: number, downs: readonly number[]): TFault[] {
  const out: TFault[] = [];
  for (const down of downs) {
    out.push({ kind: 'killed', commit: k, moment: 'before', down });
    out.push({ kind: 'killed', commit: k, moment: 'in the store', present: true, down });
    out.push({ kind: 'killed', commit: k, moment: 'in the store', present: false, down });
    out.push({ kind: 'killed', commit: k, moment: 'reported', down });
  }
  out.push({ kind: 'write failed', commit: k });
  return out;
}

/** Every single fault at every boundary of the clean run (part 4's table), each engine kill with each downtime, and
 * the engine killed before anything at each instant an input falls. */
export function timedFaults(schedule: TSchedule, downs: readonly number[] = [30, 120]): TFault[] {
  const clean = timedPartiesReference(schedule);
  const out: TFault[] = [];
  for (let k = 1; k <= clean.store.length; k += 1) out.push(...storeFaults(k, downs));
  for (const m of clean.trace) out.push(...messageFaults(m, downs));
  for (const b of clean.party) out.push({ kind: 'party killed', boundary: b.n });
  for (const at of [...new Set(schedule.inputs.map((i) => i.at))].filter((t) => t > 0)) for (const down of downs) out.push({ kind: 'killed at', at, down });
  return out;
}

/** After a single fault, every boundary of the recovery that follows it, faulted once, each engine kill with each
 * downtime (section 13, *Coverage*). The recovery is taken up at the one instant the engine listens again, so a kill
 * before anything at an instant adds nothing to it (one at that instant falls while the engine is still down). */
export function recoveryTimedFaults(schedule: TSchedule, first: TFault, downs: readonly number[] = [30, 120]): TFault[] {
  const run = timedPartiesReference(schedule, [first]);
  if (!run.recovery) return [];
  const { from, to } = run.recovery;
  const out: TFault[] = [];
  for (let k = from.calls + 1; k <= to.calls; k += 1) out.push(...storeFaults(k, downs));
  for (let n = from.messages + 1; n <= to.messages; n += 1) {
    const m = run.trace[n - 1]!;
    // A message sent while the engine was down meets no engine boundary.
    if (!m.delivered && run.downs.some((d) => m.ev > d.evFrom && (d.evTo === undefined || m.ev <= d.evTo))) continue;
    out.push(...messageFaults(m, downs));
  }
  for (let n = from.party + 1; n <= to.party; n += 1) out.push({ kind: 'party killed', boundary: n });
  return out;
}

/** Breaches of the fixed schedule's world in one run: each change the schedule sets, and nothing else, with its value, in
 * the schedule's order, at its instant, each at a distinct place in the run's one order of events and after every commit
 * of an earlier instant and before every commit of a later one. */
function worldBreaches(r: TRun, schedule: TSchedule, label: string): string[] {
  const out: string[] = [];
  // The schedule's inputs in the order the run takes them: by instant, and at one instant in the order given.
  const set = schedule.inputs.map((x, i) => ({ x, i })).sort((a, b) => a.x.at - b.x.at || a.i - b.i)
    .flatMap(({ x }) => (x.do === 'world' ? [{ at: x.at, releasable: x.releasable }] : []));
  const run = r.worlds.map((w) => ({ at: w.at, releasable: w.releasable }));
  if (canon(run) !== canon(set)) out.push(`G5: the world in the ${label} run is not the schedule's: ${canon(run)} for ${canon(set)}`);
  r.worlds.forEach((w, i) => {
    if (i > 0 && w.ev <= r.worlds[i - 1]!.ev) out.push(`G5: the world in the ${label} run changes out of order at ${w.at}`);
    for (const c of r.commits) {
      if ((c.at < w.at && c.ev > w.ev) || (c.at > w.at && c.ev < w.ev) || c.ev === w.ev) out.push(`G5: the world in the ${label} run changes at ${w.at} out of place with commit ${c.n}`);
    }
  });
  return out;
}

/** Part 4's judge (G1, G2, G4, G5, G7 and section 6 at the device) over a timed run, with what time adds: nothing reaches
 * an engine that is down, nothing leaves it and nothing is committed then; with `hold`, nothing is sent then; an item
 * made durable while it was down is taken up once it listens (G4, after the drain); a release held across a change of
 * the world is judged by the world at its admission. Returns each breach. */
export function judgeTimed(clean: TRun, faulted: TRun, schedule: TSchedule): string[] {
  const asP = (r: TRun): PRun => ({ ...r, fell: [], commits: r.commits.map(({ n, ev, reported }) => ({ n, ev, reported })) });
  // G5's race: a world change while the engine was down can change what a held release is granted. Judge those receipts
  // by the world at the instant their commit was durable instead, and the rest of the book as part 4 does.
  const inDown = (e: number) => faulted.downs.some((d) => e > d.evFrom && (d.evTo === undefined || e <= d.evTo));
  // The world is an input the schedule fixes before the run (section 12): no fault changes it, so a run is judged only
  // against the world changes it was given, each at its instant (M1.23og-r1-F1).
  const worlds = [...worldBreaches(clean, schedule, 'clean'), ...worldBreaches(faulted, schedule, 'faulted')];
  // A race exists only where a scheduled change of the world fell while the engine was down.
  const raced = faulted.worlds.some((w) => inDown(w.ev));
  let out = judgeParties(asP(clean), asP(faulted));
  if (raced) {
    // Part 4's G5 compares the whole book and every request record with the clean run's, openings aside. A raced
    // release may differ from it in one way only: its receipt's outcome, granted or refused, by the world as it stood
    // when its commit was made (M1.23og-r0-F1). Everything else is still compared, commit by commit: every book entry,
    // every admission (identity and digest included), every other receipt, and each release receipt's token and
    // batches. Only part 4's G5 line is replaced, by this stricter comparison.
    out = out.filter((x) => !x.startsWith('G5:'));
    // The world as it stood when the receipt's commit was made, by the run's one order of events.
    const world = (e: number) => faulted.worlds.filter((w) => w.ev < e).at(-1)?.releasable ?? false;
    const composed = (r: TRun) => new Set(Object.values(r.outboxes).flat().filter((i) => i.operation === 'release').map((i) => i.token));
    const releases = new Set([...composed(clean), ...composed(faulted)]);
    const lawful = (r: Rc) => (r.answer === 'operational' && r.reply === 'granted') || (r.answer === 'refused' && r.reply === 'release-pending');
    for (const c of faulted.store) for (const r of c.records) {
      if (r.kind !== 'receipt' || !releases.has(r.token)) continue;
      const at = faulted.commits.find((x) => x.n === c.n)?.ev ?? Infinity;
      if (!lawful(r)) out.push(`G5: ${r.token}'s release answered neither granted nor release-pending`);
      else if ((r.answer === 'operational') !== world(at)) out.push(`G5: ${r.token}'s release judged against another world than at its admission`);
    }
    // Each commit as part 4 compares it, a release receipt's outcome left out (judged just above).
    const outcomeless = (x: PRecord) => (x.kind === 'receipt' && releases.has(x.token) ? { kind: x.kind, token: x.token, batches: x.batches } : x);
    const strip = (r: TRun) => r.store.filter((c) => c.entries.length > 0 || c.records.some((x) => x.kind !== 'opening'))
      .map((c) => ({ entries: c.entries, records: c.records.filter((x) => x.kind !== 'opening').map(outcomeless) }));
    if (canon(strip(faulted)) !== canon(strip(clean))) out.push('G5: the book or the request records differ from the clean run beyond the raced releases\' outcomes');
  }
  for (const m of faulted.trace) {
    if (m.delivered && inDown(m.ev)) out.push(`down: ${m.sender}'s ${m.token} ${m.what} delivered while the engine was down`);
    if (m.way === 'out' && inDown(m.ev)) out.push(`down: the engine sent ${m.token}'s ${m.what} while it was down`);
    if (schedule.whileDown === 'hold' && inDown(m.ev)) out.push(`down: ${m.sender} sent ${m.token}'s ${m.what} while the engine was down, holding`);
  }
  out.push(...worlds);
  for (const c of faulted.commits) if (inDown(c.ev)) out.push(`down: commit ${c.n} made while the engine was down`);
  for (const d of faulted.downs) {
    if (d.evTo === undefined) out.push(`down: the engine never listened again after ${d.from}`);
    if (d.to - d.from < 0) out.push('down: a window ends before it starts');
  }
  return out;
}
