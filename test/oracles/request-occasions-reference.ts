// R part 3 (M1.23oc). Independently derived from Part 8 §§5,7–9,12–13, P8-L6/L12/L13
// and rulings #22/#27. Like R parts 1 and 2, this is a synthetic projection, not the
// production ledger or an engine implementation. A source is one book batch; a
// candidate is an opaque scripted adjudication. All keys supplied by the schedule
// are canonical Part 6 keys; packet bytes, actual candidate validation and full
// entry encoding belong to the other oracles. No actual player stream is modelled;
// an exhaustion/empty notice is steward-only, not the correction erratum of §34.
import { createHash } from 'node:crypto';

export type OccasionKind = 'finding' | 'answer' | 'pass' | 'ruling';
export type RunId = { readonly key: string; readonly number: number; readonly life: number; readonly generation: 1 };
export type Failure = 'timed out' | 'submissions refused' | 'preparer died';
export type Source = { readonly at: number; readonly do: 'source' | 'next'; readonly key: string; readonly kind: OccasionKind };
export type Submission = { readonly at: number; readonly do: 'submit'; readonly run: RunId; readonly ordinal: number; readonly candidate: string; readonly verdict: 'accept' | 'refuse'; readonly lose?: boolean; readonly divergence?: { readonly key: string; readonly read: boolean } };
export type OccasionInput = Source | Submission
  | { readonly at: number; readonly do: 'died'; readonly run: RunId }
  | { readonly at: number; readonly do: 'disconnect' | 'connect' | 'steward-connect' }
  | { readonly at: number; readonly do: 'play'; readonly token: string }
  | { readonly at: number; readonly do: 'release'; readonly key: string; readonly token: string }
  | { readonly at: number; readonly do: 'ack'; readonly notice: number; readonly token: string }
  // The operational clock stepped by `by` seconds at `at` (Part 8, section 13, *Downtimes and clock steps*) (M1.23of).
  | { readonly at: number; readonly do: 'clock'; readonly by: number };
// The conformance preparer is keyed by key, number, ordinal, not by life (§7).
// A delivered request starts its script once; a rerun executes the same script
// under a new run identity. Explicit submissions model late real-preparer inputs.
export interface OccasionScript { readonly key: string; readonly number: number; readonly ordinal: number; readonly after: number; readonly candidate: string; readonly verdict: 'accept' | 'refuse' }
export interface OccasionSchedule { readonly inputs: readonly OccasionInput[]; readonly until: number; readonly scripts?: readonly OccasionScript[] }
export type OccasionFault =
  | { readonly at: number; readonly down: number }
  | { readonly call: number; readonly present: boolean; readonly down: number; readonly failed?: boolean }
  // Killed just after the `boundary`th boundary the run observed, before the next (section 13's arrive, store, send and
  // time boundaries) (M1.23of).
  | { readonly boundary: number; readonly down: number };
/** A boundary the harness can see (section 13): an input delivered to the engine, a message handed to the transport, a
 * store call reported durable, or a deadline reached on the operational clock. */
export interface OBoundary { readonly i: number; readonly t: number; readonly what: 'arrival' | 'send' | 'stored' | 'deadline'; readonly id?: string }
/** Where a fault fell: store calls so far, the instant, and the boundaries observed before it. */
export interface OAt { readonly calls: number; readonly t: number; readonly b: number }
/** One fault that fell: the store it left, the store after its phase 1 (if phase 1 finished), its down window, and the
 * commit it caught in the store unreported, if any. */
export interface OFault { readonly atFault: readonly OccasionCommit[]; readonly afterPhase1?: readonly OccasionCommit[]; readonly down: readonly [number, number]; readonly unreportedCommit?: number; readonly at: OAt }
type Entry = { readonly kind: 'source' | 'head' | 'play' | 'prepared' | 'empty' | 'end'; readonly seq: number; readonly key: string; readonly content?: string };
type Started = { readonly kind: 'start'; readonly run: RunId; readonly cutoff: number; readonly deadline: number; readonly grant?: number };
type Ended = { readonly kind: 'run end'; readonly run: RunId; readonly outcome: 'interrupted' | 'committed' | 'failed'; readonly why?: Failure };
type Grant = { readonly kind: 'grant'; readonly key: string; readonly number: number; readonly token: string };
type Notice = { readonly kind: 'notice'; readonly key: string; readonly notice: 'preparer-exhausted' | 'committed-empty'; readonly failures: number };
type Admission = { readonly kind: 'admission'; readonly token: string; readonly sender: 'preparer' | 'steward'; readonly payload: string; readonly run?: RunId; readonly ordinal?: number };
type Receipt = { readonly kind: 'receipt'; readonly token: string; readonly answer: 'accepted' | 'refused' | 'release granted' | 'release-pending' | 'acknowledged'; readonly content: string };
export type OccasionRecord = Started | Ended | Grant | Notice | Admission | Receipt
  | { readonly kind: 'opening'; readonly life: number }
  | { readonly kind: 'source'; readonly key: string; readonly occasion: OccasionKind; readonly cutoff: number; readonly parent?: string }
  | { readonly kind: 'head'; readonly key: string; readonly occasion: OccasionKind }
  | { readonly kind: 'wait'; readonly key: string; readonly deadline: number }
  | { readonly kind: 'settled'; readonly key: string; readonly how: 'found' | 'waiting' }
  | { readonly kind: 'next end'; readonly key: string }
  | { readonly kind: 'use'; readonly grant: number; readonly run: RunId }
  | { readonly kind: 'ack'; readonly notice: number; readonly token: string }
  | { readonly kind: 'close'; readonly key: string; readonly disposition: 'prepared' | 'empty' };
export interface OccasionCommit { readonly at: number; readonly n: number; readonly entries: readonly Entry[]; readonly records: readonly OccasionRecord[] }
export interface OccasionMessage {
  readonly at: number; readonly to: 'preparer' | 'steward'; readonly what: 'run request' | 'notice' | 'reply' | 'status';
  readonly id: string; readonly content: string; readonly delivered: boolean; readonly after: number;
}
export interface OccasionHistory {
  readonly store: readonly OccasionCommit[]; readonly trace: readonly OccasionMessage[];
  readonly atFault?: readonly OccasionCommit[]; readonly afterPhase1?: readonly OccasionCommit[];
  readonly down?: readonly [number, number]; readonly unreportedCommit?: number; readonly supervisor: readonly { at: number; event: 'died' | 'disconnect' | 'connect'; run?: RunId }[];
  /** Every fault that fell, in order (M1.23of: up to two); the single-fault fields above are the first's. */
  readonly faults?: readonly OFault[];
  /** The first fault's recovery, from the fault until what it interrupted has been taken up again. */
  readonly recovery?: { readonly from: OAt; readonly to: OAt };
  readonly boundaries?: readonly OBoundary[];
}
const same = (a: RunId, b: RunId) => a.generation === b.generation && a.key === b.key && a.number === b.number && a.life === b.life;
export const submissionToken = (r: RunId, ordinal: number): string => 'sub-' + createHash('sha256')
  .update('atra-zero:submission\0').update(JSON.stringify([r.generation, r.key, r.number, r.life, ordinal])).digest('hex').slice(0, 60);
const json = (v: unknown): string => JSON.stringify(v);
const runName = (r: RunId) => json([r.generation, r.key, r.number, r.life]);
const render = (r: Receipt) => json({ answer: r.answer, content: r.content });
const position = (c: OccasionCommit) => c.n; // one grant and one notice at most in any synthetic commit
class Stopped extends Error {}

/** Scripted deliveries are retained by the external schedule until taken; a killed
 * delivery is retried on opening. This fixes one transport schedule, not the
 * general party retry policy (part 4). Run starts/ends are never reconstructed
 * from those deliveries: they are folded from the durable record.
 * Store calls in this slice have zero latency (part 2 covers latency races).
 */
/** Executable deliberately broken variants, only for §13's negative controls.
 * The default reference and the separate judge never select one. */
export type BrokenOccasion = 'X3' | 'X4' | 'X5' | 'X6' | 'X12' | 'X15' | 'X16';
export function occasionsReference(schedule: OccasionSchedule, fault?: OccasionFault | readonly OccasionFault[], broken?: BrokenOccasion): OccasionHistory {
  const store: OccasionCommit[] = [], trace: OccasionMessage[] = [];
  const supervisor: { at: number; event: 'died' | 'disconnect' | 'connect'; run?: RunId }[] = [];
  let now = 0, life = 0, calls = 0, seq = 0, up = true, reopenAt = 0, connected = true, offset = 0;
  // Up to two faults, each falling once, in order (M1.23of). A fault planned while the engine is down never falls.
  const planned: readonly OccasionFault[] = fault === undefined ? [] : Array.isArray(fault) ? fault : [fault as OccasionFault];
  const done = new Set<OccasionFault>();
  const fell: { atFault: OccasionCommit[]; afterPhase1?: OccasionCommit[]; down: [number, number]; unreportedCommit?: number; at: OAt }[] = [];
  const boundaries: OBoundary[] = [];
  /** The fault that stopped the engine last: a known failed write answers its delivery `engine-fault`. */
  let stoppedBy: OccasionFault | undefined;
  let recovery: { from: OAt; to?: OAt; life: number; keys: string[]; waits: string[]; queued: number[] } | undefined;
  /** The operational clock: the instant plus every step so far. */
  const clock = () => now + offset;
  /** Every step so far, so the clock at any earlier instant can be read (M1.23of-r0-F3). */
  const steps: { at: number; by: number }[] = [];
  const clockAt = (t: number) => t + steps.reduce((sum, x) => x.at <= t ? sum + x.by : sum, 0);
  let queue: { input: OccasionInput; eligible: number; order: number }[] = [];
  /** The delivery being handled: its answer, once handed to the transport, ends the schedule's retention of it. */
  let current: { input: OccasionInput; eligible: number; order: number } | undefined;
  let order = 0;
  const requests = new Map<string, number>();
  // This is the external preparer's memory, which survives an engine-only kill.
  const scripted = new Set<string>();
  const generated: Submission[] = [];
  for(const script of schedule.scripts??[])if(!Number.isInteger(script.after)||script.after<1)throw Error('script delay must be a positive integral second');
  const notices = new Map<number, number>();
  const owedNotices = new Set<number>();
  const eligibility = new Map<string, number>();
  const all = () => store.flatMap(c => c.records);
  const starts = () => all().filter((r): r is Started => r.kind === 'start');
  const ends = () => all().filter((r): r is Ended => r.kind === 'run end');
  const active = () => starts().filter(s => !ends().some(e => same(e.run, s.run)));
  const sources = () => all().filter((r): r is Extract<OccasionRecord, {kind:'source'}> => r.kind === 'source');
  const failures = (key: string) => ends().filter(e => e.run.key === key && e.outcome === 'failed' &&
    (broken !== 'X4' || e.run.life === life)).length; // X4 forgets prior-life failures
  const source = (key: string) => sources().find(s => s.key === key);
  const closed = (key: string) => all().some(r => r.kind === 'close' && r.key === key);
  const volatileGrants = new Map<string, OccasionCommit>();
  const grant = (key: string, number: number) => broken === 'X16' ? volatileGrants.get(json([key, number]))
    : store.find(c => c.records.some(r => r.kind === 'grant' && r.key === key && r.number === number));
  const held = () => all().find((r): r is Extract<OccasionRecord,{kind:'head'}> => r.kind === 'head' && !all().some(e => e.kind === 'next end' && e.key === r.key));
  const allowed = (key: string) => !held() || held()?.key === key || source(key)?.parent===held()?.key;
  const receipt = (token: string) => all().find((r): r is Receipt => r.kind === 'receipt' && r.token === token);
  const admitted = (token: string) => all().find((r): r is Admission => r.kind === 'admission' && r.token === token);
  /** A boundary seen at `now`; a fault planned just after it falls there. */
  function mark(what: OBoundary['what'], id?: string) {
    boundaries.push({ i: boundaries.length + 1, t: now, what, ...(id === undefined ? {} : { id }) });
    const f = planned.find(x => !done.has(x) && 'boundary' in x && x.boundary === boundaries.length);
    if (f) halt(f, f.down);
  }
  // A delivery's reply or refusal handed to the transport ends the schedule's retention of it: a kill after that never
  // delivers it again. An engine-fault status does not: the sender tries again (M1.23oe-r1-F1's rule, here).
  const send = (to: OccasionMessage['to'], what: OccasionMessage['what'], id: string, content: string, delivered = true) => {
    trace.push({ at: now, to, what, id, content, delivered, after: store.length });
    if (current && (what === 'reply' || what === 'status') && content !== 'engine-fault') { const q = current; queue = queue.filter(x => x !== q); current = undefined; }
    mark('send', id);
  };
  function halt(f: OccasionFault, seconds: number, unreported?: number) {
    done.add(f); stoppedBy = f;
    const at = { calls, t: now, b: boundaries.length };
    fell.push({ atFault: store.slice(), down: [now, now + seconds], ...(unreported === undefined ? {} : { unreportedCommit: unreported }), at });
    if (!recovery) {
      const recs = store.flatMap(c => c.records);
      recovery = { from: at, life, keys: active().map(s => s.run.key),
        waits: recs.filter((r): r is Extract<OccasionRecord,{kind:'wait'}> => r.kind === 'wait' && !recs.some(x => x.kind === 'settled' && x.key === r.key)).map(r => r.key),
        queued: queue.map(q => q.order) };
    }
    up = false; reopenAt = now + seconds; current = undefined;
    eligibility.clear(); requests.clear(); notices.clear(); owedNotices.clear(); volatileGrants.clear();
    queue = queue.map(q => ({ ...q, eligible: reopenAt }));
    throw new Stopped();
  }
  function commit(records: readonly OccasionRecord[], entries: readonly Omit<Entry,'seq'>[] = []): OccasionCommit {
    const c = { n: store.length + 1, at: now, records, entries: entries.map((e,i) => ({...e, seq: seq+i+1})) };
    calls++;
    const f = planned.find(x => !done.has(x) && 'call' in x && x.call === calls) as Extract<OccasionFault, { call: number }> | undefined;
    if (f) {
      if (f.present && !f.failed) { store.push(c); seq += entries.length; halt(f, f.down, c.n); }
      halt(f, f.down);
    }
    store.push(c); seq += entries.length;
    mark('stored');
    return c;
  }
  function opening() {
    life=(all().filter((r): r is Extract<OccasionRecord,{kind:'opening'}>=>r.kind==='opening').at(-1)?.life??0)+1;
    up = true; // phase 1's commit is the engine's; a kill at it falls as anywhere else
    commit([{kind:'opening',life}, ...active().map(s => broken === 'X5'
      ? {kind:'run end' as const, run:s.run,outcome:'failed' as const,why:'preparer died' as const}
      : {kind:'run end' as const, run:s.run,outcome:'interrupted' as const})]);
    const last = fell.at(-1);
    if (last && !last.afterPhase1) last.afterPhase1 = store.slice();
    // X3: wrongly recover a completed next in phase 2.
    if(broken==='X3'&&life>1){
      const completed=all().findLast(r=>r.kind==='next end');
      if(completed?.kind==='next end')commit([{kind:'next end',key:completed.key}],[{kind:'end',key:completed.key}]);
    }
    for(const c of store)if(c.records.some(r=>r.kind==='notice')&&!all().some(r=>r.kind==='ack'&&r.notice===c.n))owedNotices.add(c.n);
    // What the schedule held while the engine was down is delivered now, each a boundary of its own.
    for (const q of [...queue]) if (queue.includes(q)) mark('arrival', String(q.order));
  }
  function sendNotice(c: OccasionCommit, n: Notice) {
    notices.set(position(c),clock()+60);
    owedNotices.delete(position(c));
    send('steward','notice',String(position(c)),json(n));
  }
  function sendRun(s: Started) {
    requests.set(runName(s.run),now+30);
    // The preparer has the request once the transport has it: its script runs even if the engine dies just after.
    if(connected&&!scripted.has(runName(s.run))){
      scripted.add(runName(s.run));
      for(const p of schedule.scripts??[])if(p.key===s.run.key&&p.number===s.run.number)
        generated.push({do:'submit',at:now+p.after,run:s.run,ordinal:p.ordinal,candidate:p.candidate,verdict:p.verdict});
    }
    send('preparer','run request',runName(s.run),json({run:s.run,cutoff:s.cutoff,deadline:s.deadline}),connected);
  }
  function closeRecords(s: Started, why: Failure): OccasionRecord[] {
    const n = failures(s.run.key)+1;
    const src = source(s.run.key)!;
    const recs: OccasionRecord[] = [{kind:'run end',run:s.run,outcome:'failed',why}];
    if (n >= 2) {
      if (src.occasion !== 'finding') recs.push({kind:'close',key:s.run.key,disposition:'empty'});
      recs.push({kind:'notice',key:s.run.key,notice:src.occasion==='finding'?'preparer-exhausted':'committed-empty',failures:n});
    }
    return recs;
  }
  function finishFailure(s: Started, why: Failure, prefix: readonly OccasionRecord[] = []) {
    const recs = [...prefix,...closeRecords(s,why)];
    const c=commit(recs,recs.some(r=>r.kind==='close')?[{kind:'empty',key:s.run.key}]:[]);
    const notice=recs.find((r):r is Notice=>r.kind==='notice');
    if(notice)sendNotice(c,notice);
  }
  function start(key: string) {
    const number=failures(key)+1, g=grant(key,number);
    const run:RunId={key,number,life,generation:1};
    const s:Started={kind:'start',run,cutoff:source(key)!.cutoff,deadline:clock()+300,...(g?{grant:position(g)}:{})};
    const use:OccasionRecord[] = g && !all().some(r=>r.kind==='use'&&r.grant===position(g)) ? [{kind:'use',grant:position(g),run}] : [];
    commit([s,...use]);sendRun(s);
  }
  function answer(a: Admission, r: Receipt, extra: readonly OccasionRecord[] = [], entries: readonly Omit<Entry,'seq'>[] = []) {
    commit([a,r,...extra],entries);send(a.sender,'reply',a.token,render(r));
  }
  function existing(a: Admission, lost = false): boolean {
    const old=admitted(a.token);
    if(!old)return false;
    if(old.sender!==a.sender)send(a.sender,'status',a.token,'token-foreign',!lost);
    else if(old.payload!==a.payload)send(a.sender,'status',a.token,'token-mismatch',!lost);
    else send(a.sender,'reply',a.token,render(receipt(a.token)!),!lost);
    return true;
  }
  function requestOf(i: OccasionInput): Admission|undefined {
    if(i.do==='submit')return {kind:'admission',token:submissionToken(i.run,i.ordinal),sender:'preparer',payload:json({run:i.run,ordinal:i.ordinal,candidate:i.candidate,...(i.divergence?{divergence:i.divergence}:{})}),run:i.run,ordinal:i.ordinal};
    if(i.do==='release')return {kind:'admission',token:i.token,sender:'steward',payload:json({operation:'release',key:i.key})};
    if(i.do==='ack')return {kind:'admission',token:i.token,sender:'steward',payload:json({operation:'ack',notice:i.notice})};
  }
  // An already admitted exact resend, a collision or a closed attempt is a read,
  // not a write. A new submission is checked again when taken by the writer.
  function readOnly(i: OccasionInput): boolean {
    const a=requestOf(i);if(!a)return false;
    const lost=i.do==='submit'&&!!i.lose;
    if(existing(a,lost))return true;
    const claimed=queue.map(q=>requestOf(q.input)).find(x=>x?.token===a.token);
    if(claimed&&(claimed.sender!==a.sender||claimed.payload!==a.payload)){
      send(a.sender,'status',a.token,claimed.sender!==a.sender?'token-foreign':'token-mismatch',!lost);return true;
    }
    if(i.do==='submit'&&!active().some(s=>same(s.run,i.run)||(broken==='X12'&&s.run.key===i.run.key))){send('preparer','status',a.token,'attempt-closed',!lost);return true;}
    return false;
  }
  function deliver(i: OccasionInput) {
    if(i.do==='source'||i.do==='next'){
      if(i.do==='next'){
        if(all().some(r=>r.kind==='head'&&r.key===i.key))return;
        commit([{kind:'head',key:i.key,occasion:i.kind}],[{kind:'head',key:i.key}]);
      }else if(!source(i.key))commit([{kind:'source',key:i.key,occasion:i.kind,cutoff:seq+1}],[{kind:'source',key:i.key}]);
      return;
    }
    if(i.do==='play'){
      if(!store.some(c=>c.entries.some(e=>e.kind==='play'&&e.key===i.token)))commit([],[{kind:'play',key:i.token}]);return;
    }
    if(i.do==='died'){
      const s=active().find(s=>same(s.run,i.run));if(s)finishFailure(s,'preparer died');return;
    }
    if(i.do==='disconnect'||i.do==='connect'||i.do==='steward-connect')return; // handled at arrival, outside writer
    if(i.do==='submit'){
      const token=submissionToken(i.run,i.ordinal);
      const a=requestOf(i)!;
      if(existing(a,i.lose))return; // receipt before the live-run check
      const s=active().find(s=>same(s.run,i.run)||(broken==='X12'&&s.run.key===i.run.key));
      if(!s){send('preparer','status',token,'attempt-closed',!i.lose);return;}
      const r:Receipt={kind:'receipt',token,answer:i.verdict==='accept'?'accepted':'refused',content:i.verdict==='accept'?i.candidate:'scripted refusal'};
      if(i.verdict==='accept'){
        const settle:OccasionRecord[]=all().some(w=>w.kind==='wait'&&w.key===s.run.key)&&!all().some(w=>w.kind==='settled'&&w.key===s.run.key)?[{kind:'settled',key:s.run.key,how:'found'}]:[];
        const divergence = i.divergence && source(s.run.key)?.occasion==='pass' ? i.divergence : undefined;
        const added:OccasionRecord[]=divergence?[{kind:'source',key:divergence.key,occasion:'ruling',cutoff:seq+2,...(divergence.read?{parent:s.run.key}:{})}]:[];
        commit([a,r,{kind:'run end',run:s.run,outcome:'committed'},{kind:'close',key:s.run.key,disposition:'prepared'},...settle,...added],[{kind:'prepared',key:s.run.key,content:i.candidate},...(divergence?[{kind:'source' as const,key:divergence.key}]:[])]);
      }else{
        const count=all().filter(x=>x.kind==='admission'&&x.run&&same(x.run,i.run)&&receipt(x.token)?.answer==='refused').length;
        if(count===4)finishFailure(s,'submissions refused',[a,r]);else commit([a,r]);
      }
      send('preparer','reply',token,render(r),!i.lose);return;
    }
    if(i.do==='release'){
      const a=requestOf(i)!;
      if(existing(a))return;
      const n=failures(i.key)+1;
      const ok=source(i.key)?.occasion==='finding'&&n>=3&&!closed(i.key)&&!active().some(s=>s.run.key===i.key)&&!grant(i.key,n);
      const r:Receipt={kind:'receipt',token:i.token,answer:ok?'release granted':'release-pending',content:ok?'granted':'release-pending'};
      if(ok&&broken==='X16') {
        // The steward is answered as if the grant were durable; only the
        // running engine remembers it. A kill at the reply loses it.
        volatileGrants.set(json([i.key,n]),{n:store.length+1,at:now,entries:[],records:[{kind:'grant',key:i.key,number:n,token:i.token}]});
        answer(a,r);return;
      }
      answer(a,r,ok?[{kind:'grant',key:i.key,number:n,token:i.token}]:[]);return;
    }
    if(i.do==='ack'){
      const a=requestOf(i)!;
      if(existing(a))return;
      if(!store.some(c=>c.n===i.notice&&c.records.some(r=>r.kind==='notice')))throw Error('schedule acknowledges nonexistent notice');
      answer(a,{kind:'receipt',token:i.token,answer:'acknowledged',content:'acknowledged'},[{kind:'ack',notice:i.notice,token:i.token}]);return;
    }
  }
  // Candidate selection is recomputed from the prefix. Owed occasions found
  // at opening become eligible at the end of phase 1; a durable wait/run
  // deadline retains its eligibility instant across a process death. Among
  // same-instant items, rank then record/entry position breaks ties (§8).
  type Work={id:string;since:number;rank:number;pos:number;act:()=>void};
  function work(): Work[] {
    const out:Work[]=[];
    // A timer reached is a boundary of its own (section 13, *time*), seen once each time it becomes eligible.
    const add=(id:string,rank:number,pos:number,act:()=>void,eligible=true,since=now)=>{if(!eligibility.has(id)){eligibility.set(id,since);if(rank===1)mark('deadline',id);}if(eligible)out.push({id,since:eligibility.get(id)!,rank,pos,act})};
    // A deadline is operational time (section 8): a timer is eligible from the instant the clock last reached it, read
    // from the clock as it actually ran, steps and down windows included; a step back below it makes it no longer due,
    // and it is eligible again, a boundary again, when the clock next reaches it. Timers crossed together by one step
    // are eligible at that same instant, and record order decides (M1.23of-r0-F3).
    const since=(deadline:number)=>{let t=now;while(t>0&&clockAt(t-1)>=deadline)t-=1;return t;};
    const timer=(id:string,deadline:number,pos:number,act:()=>void,eligible:boolean)=>{
      if(deadline>clock()){eligibility.delete(id);return;}
      const t=since(deadline);
      if(eligibility.get(id)!==t)eligibility.delete(id);
      add(id,1,pos,act,eligible,t);
    };
    const h=held();
    if(h&&!source(h.key))return [{id:'next-source',since:now,rank:0,pos:0,act:()=>commit([{kind:'source',key:h.key,occasion:h.occasion,cutoff:seq+1},...(h.occasion==='finding'?[{kind:'wait' as const,key:h.key,deadline:clock()+90}]:[])],[{kind:'source',key:h.key}])}];
    if(h&&(closed(h.key)||all().some(r=>r.kind==='settled'&&r.key===h.key))&&sources().filter(s=>s.parent===h.key).every(s=>closed(s.key)))return [{id:'next-end',since:now,rank:0,pos:0,act:()=>commit([{kind:'next end',key:h.key}],[{kind:'end',key:h.key}])}];
    for(const s of sources()){
      if(closed(s.key)||active().some(r=>r.run.key===s.key))continue;
      const n=failures(s.key)+1;
      if(n>2&&(s.occasion!=='finding'||!grant(s.key,n)))continue;
      const id='start:'+s.key+':'+n;
      add(id,0,s.cutoff,()=>start(s.key),allowed(s.key));
    }
    for(const c of store)for(const [idx,r] of c.records.entries()){
      if(r.kind==='start'&&active().some(s=>same(s.run,r.run)))
        timer('timeout:'+runName(r.run),r.deadline,c.n*100+idx,()=>finishFailure(r,'timed out'),allowed(r.run.key));
      if(r.kind==='wait'&&!all().some(x=>x.kind==='settled'&&x.key===r.key))
        timer('wait:'+r.key,r.deadline,c.n*100+idx,()=>commit([{kind:'settled',key:r.key,how:'waiting'}]),allowed(r.key));
    }
    for(const c of store)for(const r of c.records)if(r.kind==='notice'&&!all().some(a=>a.kind==='ack'&&a.notice===c.n)){
      const pos=c.n*100+c.records.indexOf(r), act=()=>sendNotice(c,r);
      // Owed at opening: eligible at the end of phase 1. Otherwise its minute's resend, on the clock.
      if(owedNotices.has(c.n))add('notice:'+c.n,1,pos,act,true,now);
      else timer('notice:'+c.n,notices.get(c.n)??clockAt(c.at)+60,pos,act,true);
    }
    for(const q of queue){
      const i=q.input;
      const key=i.do==='submit'||i.do==='died'?i.run.key:i.do==='source'||i.do==='next'||i.do==='release'?i.key:undefined;
      // A new passage, release, or unrelated play cannot enter a held writer.
      // X6 holds even the live dependency's submission across opening.
      if(broken==='X6'&&h&&life>1&&i.do==='submit'&&
        store.find(c=>c.records.some(r=>r.kind==='head'&&r.key===h.key))!.n<
          store.findLast(c=>c.records.some(r=>r.kind==='opening'))!.n)continue;
      // X15 lets a submission belonging to another occasion bypass the hold.
      if(h&&(!(i.do==='submit'||i.do==='died')||key===undefined||!allowed(key))&&!(broken==='X15'&&i.do==='submit'))continue;
      out.push({id:'delivery:'+q.order,since:q.eligible,rank:2,pos:q.order,act:()=>{try{current=q;deliver(i);queue=queue.filter(x=>x!==q);current=undefined}catch(e){if(e instanceof Stopped&&stoppedBy&&'call' in stoppedBy&&stoppedBy.failed){if(i.do==='submit')send('preparer','status',submissionToken(i.run,i.ordinal),'engine-fault');if(i.do==='release'||i.do==='ack')send('steward','status',i.token,'engine-fault');}throw e}}});
    }
    return out.sort((a,b)=>a.since-b.since||a.rank-b.rank||a.pos-b.pos);
  }
  function releaseReads(){
    for(const q of [...queue]){current=q;if(readOnly(q.input))queue=queue.filter(x=>x!==q);current=undefined;}
  }
  function resends(){
    for(const s of active())if((requests.get(runName(s.run))??Infinity)<=now)sendRun(s);

  }
  /** The writer's work at `now`: what may be read without the writer, then each item in order, then the transport's
   * resends. */
  function writerWork(){
    if(!up)return;
    releaseReads();
    for(let w=work()[0];w;w=work()[0]){w.act();eligibility.delete(w.id);releaseReads();}
    resends();
  }
  /** Runs `body`; a fault stops the engine. A known failed write (down 0) reopens at once and the writer goes on, before
   * any further item, even at the same instant; a second fault there falls as anywhere else. */
  function guard(body:()=>void){
    try{body();}catch(e){
      if(!(e instanceof Stopped))throw e;
      if(!up&&now>=reopenAt)guard(()=>{opening();writerWork();});
    }
  }
  for(now=0;now<=schedule.until;now++){
    const kill=up?planned.find(x=>!done.has(x)&&'at' in x&&!('boundary' in x)&&x.at===now):undefined;
    if(kill){try{halt(kill,kill.down);}catch(e){if(!(e instanceof Stopped))throw e;}}
    guard(()=>{if((!up&&now>=reopenAt)||(up&&life===0))opening();});
    for(const i of [...schedule.inputs,...generated].filter(x=>x.at===now)){
      if(i.do==='clock'){offset+=i.by;steps.push({at:now,by:i.by});continue;}
      if(i.do==='connect'||i.do==='disconnect'){
        connected=i.do==='connect';supervisor.push({at:now,event:i.do});continue;
      }
      if(i.do==='died')supervisor.push({at:now,event:'died',run:i.run});
      if(i.do==='steward-connect'){
        if(up)guard(()=>{for(const c of store)for(const r of c.records)if(r.kind==='notice'&&!all().some(a=>a.kind==='ack'&&a.notice===c.n))sendNotice(c,r);});
        continue;
      }
      // The schedule retains a delivery until it is taken (its answer handed over, or its commit reported); one made
      // while the engine listens arrives now, a boundary of its own (M1.23of).
      const q={input:i,eligible:up?now:reopenAt,order:++order};
      queue.push(q);
      if(up)guard(()=>mark('arrival',String(q.order)));
    }
    guard(writerWork);
    // The first fault's recovery ends once what it interrupted has been taken up again: every delivery the schedule
    // held at it taken, every run active at it run again or its occasion closed, every wait open at it settled, and
    // every notice owed at opening sent again.
    if(recovery&&!recovery.to&&up&&life>recovery.life&&!recovery.queued.some(o=>queue.some(q=>q.order===o))
      &&recovery.keys.every(k=>closed(k)||starts().some(s=>s.run.key===k&&s.run.life>recovery!.life))
      &&recovery.waits.every(k=>all().some(r=>r.kind==='settled'&&r.key===k))&&owedNotices.size===0)
      recovery.to={calls,t:now,b:boundaries.length};
  }
  const first=fell[0];
  return {store,trace,supervisor,
    ...(first?{atFault:first.atFault,...(first.afterPhase1?{afterPhase1:first.afterPhase1}:{}),down:first.down,...(first.unreportedCommit===undefined?{}:{unreportedCommit:first.unreportedCommit}),faults:fell}:{}),
    ...(recovery?{recovery:{from:recovery.from,to:recovery.to??{calls,t:schedule.until,b:boundaries.length}}}:{}),
    boundaries};
}

/** The faults that fell, in order: how many. */
export const occasionsFired = (h: OccasionHistory): number => h.faults?.length ?? 0;

/** Every fault at the boundaries of `h` numbered `fromB + 1` to `toB`, its store calls `fromCalls + 1` to `toCalls` and
 * the instants from `fromT` to `toT` at which it saw a boundary: each store call absent (before it), present and
 * unreported, and failed (a write failure, which the engine survives); the engine killed just after each boundary
 * (after a store call's report among them); and killed at each such instant before anything at it. Each kill with each
 * downtime (section 13, *Coverage*; *Downtimes and clock steps*) (M1.23of). */
function occasionFaultsOver(h: OccasionHistory, fromCalls: number, toCalls: number, fromB: number, toB: number, fromT: number, toT: number, downs: readonly number[]): OccasionFault[] {
  const out: OccasionFault[] = [];
  for (let call = fromCalls + 1; call <= toCalls; call += 1) {
    out.push({ call, present: false, down: 0, failed: true });
    for (const down of downs) out.push({ call, present: false, down }, { call, present: true, down });
  }
  for (let b = fromB + 1; b <= toB; b += 1) for (const down of downs) out.push({ boundary: b, down });
  const instants = [...new Set((h.boundaries ?? []).filter(x => x.t >= fromT && x.t <= toT).map(x => x.t))];
  for (const at of instants) for (const down of downs) out.push({ at, down });
  return out;
}
/** A kill's downtimes: zero (killed and reopened at once, its memory lost, unlike a write failure, which the engine
 * survives), and 30 and 120 seconds where operational waits are involved (section 13; section 24, judgment 10)
 * (M1.23of-r0-F1). */
export const KILL_DOWNS: readonly number[] = [0, 30, 120];
/** The first faults of a schedule: every boundary of its clean run, and every instant at which it saw one. */
export function occasionsFirstFaults(schedule: OccasionSchedule, downs: readonly number[] = KILL_DOWNS): OccasionFault[] {
  const clean = occasionsReference(schedule);
  const calls = clean.store.length;
  return occasionFaultsOver(clean, 0, calls, 0, clean.boundaries!.length, 1, schedule.until, downs);
}
/** The second faults after `first`: every boundary of its recovery, from the first fault to the recovery's end, once. An
 * instant kill falls only while the engine listens, so instants start just after the first reopening (a kill at the
 * reopening's instant, before anything, is the opening commit's own fault, absent). */
export function recoveryOccasionsFaults(schedule: OccasionSchedule, first: OccasionFault, downs: readonly number[] = KILL_DOWNS): OccasionFault[] {
  const once = occasionsReference(schedule, first);
  const r = once.recovery;
  if (!r) return [];
  const reopened = once.faults![0]!.down[1];
  return occasionFaultsOver(once, r.from.calls, r.to.calls, r.from.b, r.to.b, Math.max(reopened + 1, r.from.t + 1), r.to.t, downs);
}
/** `schedule` with the clock stepped by `by` seconds just after the `which`th fault of `h` fell (inside its window). */
export function occasionsSteppedWhileDown(schedule: OccasionSchedule, h: OccasionHistory, by: number, which = 0): OccasionSchedule | undefined {
  const [a, b] = h.faults?.[which]?.down ?? [0, 0];
  if (b - a < 2) return undefined;
  return { ...schedule, inputs: [...schedule.inputs, { at: a + 1, do: 'clock' as const, by }].sort((x, y) => x.at - y.at) };
}

/** Exact R comparison in this projection. No production engine output is used as an expectation. */
export function compareOccasions(expected: OccasionHistory, actual: OccasionHistory): string[]{
  return [ ...(json(expected.store)===json(actual.store)?[]:['store']), ...(json(expected.trace)===json(actual.trace)?[]:['trace']), ...(json(expected.supervisor)===json(actual.supervisor)?[]:['supervisor']) ];
}


/** G3 and the applicable G1/G2/G4 checks, separately derived by inspecting the
 * durable histories. In particular, interruption is never a completed failure,
 * a run number's grant is consumed by that number rather than by its life,
 * and an acknowledged notice is not a release. The judge never calls R.
 * The comparison to the clean history is restricted to occasions whose races
 * are not reopened by the fault. It does not compare shifted positions as if
 * they were stable identities across independent histories.
 */
export function judgeOccasions(clean: OccasionHistory, actual: OccasionHistory, schedule: OccasionSchedule): string[] {
  const inputs: OccasionInput[] = [...schedule.inputs];
  for(const c of actual.store)for(const r of c.records)if(r.kind==='start'){
    const first=actual.trace.find(m=>m.what==='run request'&&m.delivered&&m.id===runName(r.run));
    if(first)for(const p of schedule.scripts??[])if(p.key===r.run.key&&p.number===r.run.number)
      inputs.push({do:'submit',at:first.at+p.after,run:r.run,ordinal:p.ordinal,candidate:p.candidate,verdict:p.verdict});
  }
  const errors: string[] = [];
  const fail = (m: string) => errors.push(m);
  const states = new Map<string, { cutoff: number; kind: OccasionKind; parent?: string; failures: number; closed: boolean; running?: Started; grant?: { n:number; commit:number; used:boolean } }>();
  const ended = new Set<string>(), seen = new Set<string>();
  const admissions = new Map<string,Admission>(), receipts = new Map<string,Receipt>();
  const raised = new Map<number,Notice>(), acked = new Set<number>();
  const refused = new Map<string,Set<number>>();
  let holding: string|undefined;
  let currentLife=0, openingAt=0;
  const openWaits=new Map<string,number>(), settledWaits=new Set<string>();
  // Every fault that fell, with its store and window (M1.23of: up to two; a history from before carries one).
  const fs:readonly OFault[]=actual.faults??(actual.atFault?[{atFault:actual.atFault,...(actual.afterPhase1?{afterPhase1:actual.afterPhase1}:{}),down:actual.down??[0,-1],...(actual.unreportedCommit===undefined?{}:{unreportedCommit:actual.unreportedCommit}),at:{calls:0,t:actual.down?.[0]??0,b:0}}]:[]);
  const windows=fs.map(f=>f.down);
  // The operational clock at instant t: every step at or before it (a step at an instant applies before the writer's
  // items at it).
  const off=(t:number)=>inputs.reduce((sum,i)=>i.do==='clock'&&i.at<=t?sum+i.by:sum,0);
  // G1 at each fault: the store at it keeps everything durable before it; the store after its phase 1 is that store
  // plus one administrative commit: one opening and the interruption of each run then live, nothing else. A phase 1
  // cut short by the next fault leaves at most that commit at it. A fault whose window outlasts the schedule never
  // reopens within it.
  const administrative=(c:OccasionCommit|undefined)=>!!c&&c.entries.length===0&&c.records.filter(r=>r.kind==='opening').length===1
    &&c.records.every(r=>r.kind==='opening'||(r.kind==='run end'&&r.outcome==='interrupted'));
  let kept:readonly OccasionCommit[]=[];
  fs.forEach((f,i)=>{
    if(json(f.atFault.slice(0,kept.length))!==json(kept)||json(actual.store.slice(0,f.atFault.length))!==json(f.atFault))fail(i===0?'G1/G3: durable prefix changed':`G1/G3: durable prefix changed at fault ${i+1}`);
    if(f.afterPhase1){
      const extra=f.afterPhase1.slice(f.atFault.length);
      if(json(f.afterPhase1.slice(0,f.atFault.length))!==json(f.atFault)||extra.length!==1||!administrative(extra[0]))fail(i===0?'G1: opening changed more than its administrative records':`G1: opening after fault ${i+1} changed more than its administrative records`);
      kept=f.afterPhase1;return;
    }
    const next=fs[i+1];
    if(!next){if(f.down[1]<=schedule.until)fail(`G1: no opening after fault ${i+1}`);kept=f.atFault;return;}
    const extra=next.atFault.slice(f.atFault.length);
    if(extra.length>1||(extra.length===1&&!administrative(extra[0])))fail(`G1: fault ${i+2} cut phase 1 after fault ${i+1}, which wrote more than its administrative commit`);
    kept=f.atFault;
  });
  if(json(actual.store.slice(0,kept.length))!==json(kept))fail('G1: the final store lost or changed durable history');
  // Nothing is written or sent while the engine is down (strictly inside a window: a kill's own instant and the
  // reopening's are the engine's).
  const isDown=(t:number)=>windows.some(([a,b])=>t>a&&t<b);
  for(const c of actual.store)if(isDown(c.at))fail(`G1: commit ${c.n} written at ${c.at}, while the engine was down`);
  for(const m of actual.trace)if(isDown(m.at))fail(`G2: ${m.what} ${m.id} sent at ${m.at}, while the engine was down`);
  for(const c of actual.store){
    const priorHolding=holding;
    const opening=c.records.find(r=>r.kind==='opening');
    if(opening){
      if(opening.life!==currentLife+1)fail('G1: opening life not successive');
      currentLife=opening.life;openingAt=c.at;
      for(const state of states.values())if(state.running&&!c.records.some(r=>r.kind==='run end'&&r.outcome==='interrupted'&&same(r.run,state.running!.run)))
        fail('G3: opening failed to interrupt running attempt');
    }
    for(const r of c.records){
      if(r.kind==='head'){if(holding)fail('G4: overlapping nexts');holding=r.key;}
      if(r.kind==='next end'){if(holding!==r.key)fail('G4: next end not owed');if(openWaits.has(r.key))fail('G3: next ended before its wait settled');holding=undefined;}
      if(r.kind==='wait'){
        openWaits.set(r.key,r.deadline);
        // A wait's deadline is the operational clock when its commit is handed to the store, plus ninety (section 5).
        if(r.deadline!==c.at+off(c.at)+90)fail(`G3: ${r.key}'s wait deadline not the clock at its commit plus 90`);
      }
      if(r.kind==='settled'){
        // A timer settles a wait only once the clock has reached its deadline (section 5; section 8's timers).
        if(r.how==='waiting'&&openWaits.has(r.key)&&c.at+off(c.at)<openWaits.get(r.key)!)fail(`G3: ${r.key}'s wait settled waiting at ${c.at}, before its deadline`);
        openWaits.delete(r.key);settledWaits.add(r.key);
      }
      if(r.kind==='source'){
        if(states.has(r.key)||!c.entries.some(e=>e.kind==='source'&&e.key===r.key&&e.seq===r.cutoff))fail('G3: wrong or duplicate source');
        states.set(r.key,{cutoff:r.cutoff,kind:r.occasion,parent:r.parent,failures:0,closed:false});
      }
      if(r.kind==='start'){
        const s=states.get(r.run.key), id=runName(r.run);
        if(!s){fail('G3: run without a source');continue;}
        if(s.closed||s.running||seen.has(id)||r.run.life!==currentLife||r.run.generation!==1||r.run.number!==s.failures+1)fail('G3: illegal start/attempt number');
        if(r.cutoff!==s.cutoff||r.deadline!==c.at+off(c.at)+300)fail('G3: changed cutoff or deadline');
        if(r.run.number>=3){
          if(s.kind!=='finding'||!s.grant||s.grant.n!==r.run.number||s.grant.commit!==r.grant)fail('G3: unauthorised run number');
          else{
            const uses=c.records.filter(u=>u.kind==='use'&&u.grant===s.grant!.commit&&same(u.run,r.run));
            if(uses.length!==(s.grant.used?0:1))fail('G3: release used incorrectly');
            s.grant.used=true;
          }
        }else if(r.grant!==undefined)fail('G3: gratuitous release grant');
        if(priorHolding&&priorHolding!==r.run.key&&states.get(r.run.key)?.parent!==priorHolding)fail('G3: unrelated run under next hold');
        // Derive the ordering independently from the durable wait and opening
        // timestamps, not R's work list. An unrelated wait is held until the
        // next ends; a dependency wait is not. Same-instant ties are not older.
        if([...openWaits].some(([key,deadline])=>deadline<openingAt+off(openingAt)&&(!holding||key===holding||states.get(key)?.parent===holding)))
          fail('G3: run started before an eligible overdue wait');
        if(holding===r.run.key&&settledWaits.has(r.run.key))fail('G3: finding run started before its settled next ended');
        seen.add(id);s.running=r;
      }
      if(r.kind==='admission'){
        if(admissions.has(r.token))fail('G4: repeated admission');
        admissions.set(r.token,r);
        if(r.run){
          const s=states.get(r.run.key);
          if(!s?.running||!same(s.running.run,r.run))fail('G3: late or foreign-run submission admitted');
          const expected='sub-'+createHash('sha256').update('atra-zero:submission').update('\0').update(JSON.stringify([r.run.generation,r.run.key,r.run.number,r.run.life,r.ordinal])).digest('hex').slice(0,60);
          if(r.token!==expected)fail('G3: invalid submission token');
          if(priorHolding&&priorHolding!==r.run.key&&states.get(r.run.key)?.parent!==priorHolding)fail('G3: unrelated submission under next hold');
          // P8-L12: a live recovered next dependency may submit during
          // phase 2. In this zero-latency slice, a delivery strictly before
          // its wait deadline must not be deferred until after next ends.
          const run=r.run;
          const submitted=inputs.find(i=>i.do==='submit'&&same(i.run,run)&&i.ordinal===r.ordinal);
          const prefix=actual.store.slice(0,c.n-1);
          const head=prefix.find(p=>p.records.some(x=>x.kind==='head'&&x.key===run.key));
          const opened=prefix.find(p=>p.records.some(x=>x.kind==='opening'&&x.life===run.life));
          const started=prefix.find(p=>p.records.some(x=>x.kind==='start'&&same(x.run,run)));
          const end=prefix.find(p=>p.records.some(x=>x.kind==='next end'&&x.key===run.key));
          const wait=prefix.flatMap(p=>p.records).find(x=>x.kind==='wait'&&x.key===run.key);
          const settled=prefix.find(p=>p.records.some(x=>x.kind==='settled'&&x.key===run.key));
          if(submitted&&head&&opened&&started&&end&&wait?.kind==='wait'&&settled&&
            head.n<opened.n&&opened.n<started.n&&started.n<end.n&&
            submitted.at>started.at&&submitted.at<settled.at&&submitted.at+off(submitted.at)<wait.deadline&&
            !fs.some(f=>f.down[0]>=started.at&&f.down[0]<=c.at))
            fail('G3: eligible dependency submission held until next ended');
          if(!inputs.some(i=>i.do==='submit'&&same(i.run,r.run!)&&i.ordinal===r.ordinal&&i.at<=c.at&&JSON.stringify({run:i.run,ordinal:i.ordinal,candidate:i.candidate,...(i.divergence?{divergence:i.divergence}:{})})===r.payload))fail('G3: admission not the scheduled candidate');
        }
        if(!c.records.some(x=>x.kind==='receipt'&&x.token===r.token))fail('G2: admission not answered atomically');
      }
      if(r.kind==='receipt'){
        if(receipts.has(r.token)||!admissions.has(r.token))fail('G2/G4: duplicate or unadmitted receipt');
        // G3 expressly requires that every release told granted is durable.
        if(r.answer==='release granted'&&!c.records.some(x=>x.kind==='grant'&&x.token===r.token))fail('G3: granted reply without durable grant');
        receipts.set(r.token,r);
        const a=admissions.get(r.token);
        if(a?.run){
          const submitted=inputs.find(i=>i.do==='submit'&&same(i.run,a.run!)&&i.ordinal===a.ordinal&&i.at<=c.at);
          if(submitted?.do==='submit'&&(r.answer!==(submitted.verdict==='accept'?'accepted':'refused')||(submitted.verdict==='accept'&&r.content!==submitted.candidate)))fail('G3: reply differs from scripted decision');
          if(r.answer==='refused'){
            const id=runName(a.run), ordinals=refused.get(id)??new Set<number>();ordinals.add(a.ordinal!);refused.set(id,ordinals);
            if(ordinals.size===5&&!c.records.some(x=>x.kind==='run end'&&same(x.run,a.run!)&&x.outcome==='failed'&&x.why==='submissions refused'))fail('G3: fifth refusal not atomic with failure');
          }
          if(r.answer==='accepted'&&!c.records.some(x=>x.kind==='run end'&&same(x.run,a.run!)&&x.outcome==='committed'))fail('G3: accepted submission without committed end');
        }
      }
      if(r.kind==='grant'){
        const s=states.get(r.key);
        if(!s||s.kind!=='finding'||s.closed||s.running||s.failures<2||r.number!==s.failures+1||s.grant)fail('G3: release when not exhausted');
        else s.grant={n:r.number,commit:c.n,used:false};
        if(!c.records.some(x=>x.kind==='receipt'&&x.token===r.token&&x.answer==='release granted'))fail('G3: grant without receipt');
      }
      if(r.kind==='use'){
        if(!c.records.some(x=>x.kind==='start'&&same(x.run,r.run)&&x.grant===r.grant))fail('G3: release use not atomic with start');
      }
      if(r.kind==='run end'){
        const s=states.get(r.run.key), id=runName(r.run);
        if(!s?.running||!same(s.running.run,r.run)||ended.has(id)){fail('G3: end without matching live attempt');continue;}
        const start=s.running;
        s.running=undefined;ended.add(id);
        if(priorHolding&&priorHolding!==r.run.key&&states.get(r.run.key)?.parent!==priorHolding&&r.outcome!=='interrupted')fail('G3: unrelated attempt ended under hold');
        if(r.outcome==='interrupted'){
          if(!opening||r.why!==undefined)fail('G3: interruption not administrative');
          if(c.records.some(x=>x.kind==='close'&&x.key===r.run.key))fail('G3: interruption closed occasion');
          continue;
        }
        s.grant=undefined;
        if(r.outcome==='failed'){
          s.failures++;
          if(r.why==='timed out'){
            if(c.at+off(c.at)<start.deadline)fail('G3: early timeout');
            if(inputs.some(i=>i.do==='died'&&same(i.run,r.run)&&i.at>=actual.store.find(x=>x.records.includes(start))!.at&&i.at+off(i.at)<start.deadline))fail('G3: timeout overtook earlier confirmed death');
          }else if(r.why==='submissions refused'){
            if(refused.get(id)?.size!==5)fail('G3: failure not earned by five distinct refusals');
          }else if(r.why==='preparer died'){
            const confirmed=inputs.find(i=>i.do==='died'&&same(i.run,r.run)&&i.at<=c.at);
            if(!confirmed)fail('G3: death not confirmed');
            else if(confirmed.at+off(confirmed.at)>=start.deadline)fail('G3: death took precedence over due timeout');
          }else fail('G3: unexplained failure');
          if(s.failures>=2){
            const isFinding=s.kind==='finding';
            if(!c.records.some(x=>x.kind==='notice'&&x.key===r.run.key&&x.failures===s.failures&&x.notice===(isFinding?'preparer-exhausted':'committed-empty')))fail('G3: missing atomic notice');
            if(!isFinding&&(!c.records.some(x=>x.kind==='close'&&x.key===r.run.key&&x.disposition==='empty')||!c.entries.some(x=>x.kind==='empty'&&x.key===r.run.key)))fail('G3: second failure not atomic with empty close');
            if(isFinding&&c.records.some(x=>x.kind==='close'&&x.key===r.run.key))fail('G3: exhausted finding closed');
          }
        }else{
          const accepted=c.records.find((x): x is Admission=>x.kind==='admission'&&!!x.run&&same(x.run,r.run)&&c.records.some(y=>y.kind==='receipt'&&y.token===x.token&&y.answer==='accepted'));
          const acceptedReceipt=accepted&&c.records.find(x=>x.kind==='receipt'&&x.token===accepted.token);
          if(!acceptedReceipt||acceptedReceipt.kind!=='receipt'||!c.entries.some(x=>x.kind==='prepared'&&x.key===r.run.key&&x.content===acceptedReceipt.content)
            ||!c.records.some(x=>x.kind==='close'&&x.key===r.run.key&&x.disposition==='prepared'))fail('G3: committed attempt without atomic accepted candidate and close');
        }
      }
      if(r.kind==='close'){
        const s=states.get(r.key);
        if(!s||s.closed||s.running||!c.records.some(x=>x.kind==='run end'&&x.run.key===r.key&&(r.disposition==='prepared'?x.outcome==='committed':x.outcome==='failed'&&s.failures===2)))fail('G3: unjustified close');
        else s.closed=true;
      }
      if(r.kind==='notice'){
        if(!c.records.some(x=>x.kind==='run end'&&x.run.key===r.key&&x.outcome==='failed')||r.failures!==states.get(r.key)?.failures||r.failures<2)fail('G3: notice without matching failure');
        raised.set(c.n,r);
      }
      if(r.kind==='ack'){
        if(!raised.has(r.notice)||!c.records.some(x=>x.kind==='receipt'&&x.token===r.token&&x.answer==='acknowledged'))fail('G3: acknowledgement without notice/receipt');
        if(c.records.some(x=>x.kind==='grant'||x.kind==='start'||x.kind==='close'))fail('G3: acknowledgement changes occasion');
        acked.add(r.notice);
      }
    }
    if(priorHolding&&c.entries.some(e=>e.kind==='play'||(e.key!==priorHolding&&states.get(e.key)?.parent!==priorHolding&&!(e.kind==='source'&&c.entries.some(p=>p.kind==='prepared'&&p.key===priorHolding)))))fail('G3: unrelated world write under next hold');
  }
  // Immediate sends are owed by each reported start or raised notice, not merely
  // checked if a trace happens to contain one. A physically durable, unreported
  // faulting commit cannot send until recovery; interrupted starts never send.
  const unreported=new Set(fs.flatMap(f=>f.unreportedCommit===undefined?[]:[f.unreportedCommit]));
  // A kill at the commit's own instant, with the commit durable at it, may fall between its report and its send
  // (section 13's store and send boundaries are apart): the send is then not owed (M1.23of).
  const cutAfter=(c:OccasionCommit)=>fs.some(f=>f.down[0]===c.at&&f.atFault.some(x=>x.n===c.n));
  for(const c of actual.store)for(const r of c.records){
    if(unreported.has(c.n))continue;
    if(r.kind==='start'&&!cutAfter(c)&&!actual.trace.some(m=>m.what==='run request'&&m.id===runName(r.run)&&m.at===c.at&&m.after>=c.n))fail('G3: missing initial run request');
    if(r.kind==='notice'&&!cutAfter(c)&&!actual.trace.some(m=>m.what==='notice'&&m.id===String(c.n)&&m.at===c.at&&m.after>=c.n))fail('G3: missing initial notice');
    if(r.kind==='start'){
      const end=actual.store.find(x=>x.records.some(y=>y.kind==='run end'&&same(y.run,r.run)));
      // The transport resends it every thirty seconds until it ends, or the engine stops with it live (each fault's
      // window starts a stop; its opening interrupts the run).
      const stopped=Math.min(Infinity,...fs.filter(f=>f.atFault.some(x=>x.n===c.n)&&(!end||end.n>f.atFault.length)).map(f=>f.down[0]));
      const until=Math.min(end?.at??schedule.until+1,stopped,schedule.until+1);
      for(let at=c.at+30;at<until;at+=30)if(!actual.trace.some(m=>m.what==='run request'&&m.id===runName(r.run)&&m.at===at))fail('G3: missing thirty-second run resend');
    }
  }
  // Nothing leaves the engine for a commit it was never told is durable (section 3), and nothing leaves it between a
  // fault and the report of its next opening's commit, phase 1 (sections 8, 12 and 13) (M1.23of-r0-F2, r1-F1). A stored
  // record is no evidence of a report: a commit a fault caught present but unreported was never reported, an opening
  // among them. Where the history carries its boundaries, a message is placed by its own send boundary (the trace's
  // k-th message is the k-th send) and a commit's report by its stored boundary (the reported commits, in order), so
  // the order at one instant, zero downtime included, is the boundaries', not the timestamps'. Without them, by instant.
  const sendsB=(actual.boundaries??[]).filter(b=>b.what==='send');
  const storedB=(actual.boundaries??[]).filter(b=>b.what==='stored');
  const reported=actual.store.filter(c=>!unreported.has(c.n));
  // Boundary evidence that doesn't account for every send and every reported commit is refused, never read as
  // instants instead (M1.23of-r2-F1).
  const byBoundary=actual.boundaries!==undefined;
  if(byBoundary&&(sendsB.length!==actual.trace.length||storedB.length!==reported.length))
    fail(`G2: boundaries inconsistent with the history: ${sendsB.length} sends for ${actual.trace.length} messages, ${storedB.length} stored for ${reported.length} reported commits`);
  const reportB=new Map<number,number>(byBoundary?reported.map((c,j)=>[c.n,storedB[j]?.i??Infinity]):[]);
  /** Was commit `c` reported before the `k`th message was sent? */
  const reportedBefore=(c:OccasionCommit,k:number,msg:OccasionMessage)=>!unreported.has(c.n)&&(byBoundary?(reportB.get(c.n)??Infinity)<(sendsB[k]?.i??-Infinity):c.at<=msg.at);
  /** Was commit `c` known durable when the `k`th message was sent: reported before it, or, caught unreported by a fault,
   * read back by a later opening reported before it, within the store the message claims (section 3; sections 8, 12, 13)? */
  const knownBefore=(c:OccasionCommit,k:number,msg:OccasionMessage)=>reportedBefore(c,k,msg)
    ||(unreported.has(c.n)&&openings.some(o=>o.n>c.n&&o.n<=msg.after&&reportedBefore(o,k,msg)));
  const openings=actual.store.filter(c=>c.records.some(r=>r.kind==='opening'));
  const source=(msg:OccasionMessage)=>msg.what==='notice'?Number(msg.id)
    :msg.what==='reply'?actual.store.find(x=>x.records.some(y=>y.kind==='receipt'&&y.token===msg.id))?.n
    :msg.what==='run request'?actual.store.find(x=>x.records.some(y=>y.kind==='start'&&runName(y.run)===msg.id))?.n:undefined;
  actual.trace.forEach((msg,k)=>{
    // The store a message claims to follow was durable when it was sent.
    if(msg.after>actual.store.length||actual.store.some(c=>c.n<=msg.after&&c.at>msg.at))fail(`G2: ${msg.what} ${msg.id} at ${msg.at} claims commits not yet durable`);
    // Between a fault and its next reported opening, only a survived write's engine-fault answer goes.
    if(msg.content!=='engine-fault')fs.forEach((f,i)=>{
      const open=openings.find(o=>o.n>f.atFault.length&&!unreported.has(o.n));
      const after=byBoundary?(sendsB[k]?.i??Infinity)>f.at.b:msg.at>f.down[0];
      if(after&&!(open&&reportedBefore(open,k,msg)))fail(`G2: ${msg.what} ${msg.id} sent after fault ${i+1}, before its opening was reported`);
    });
    // Its source, reported or caught unreported, was known durable before it was sent, by the boundaries where the
    // history has them; and so was every commit of the store it claims to follow (M1.23of-r2-F1).
    const from=source(msg), fromC=from===undefined?undefined:actual.store.find(c=>c.n===from);
    if(fromC&&!knownBefore(fromC,k,msg))fail(`G2: ${msg.what} ${msg.id} sent from commit ${from} before it was reported`);
    const unknown=actual.store.filter(c=>c.n<=msg.after&&!knownBefore(c,k,msg)).map(c=>c.n);
    if(unknown.length>0)fail(`G2: ${msg.what} ${msg.id} claims commits ${unknown.join(",")} not reported before it was sent`);
  });
  for(const msg of actual.trace){
    if(msg.what==='notice'){
      const id=Number(msg.id), n=raised.get(id), c=actual.store.find(x=>x.n===id);
      if(!n||msg.to!=='steward'||msg.content!==json(n)||!c||msg.at<c.at||msg.after<c.n)fail('G3: notice sent to wrong party, prematurely or with changed identity/content');
      if(actual.store.some(x=>x.n<=msg.after&&x.records.some(r=>r.kind==='ack'&&r.notice===id)))fail('G3: acknowledged notice resent');
    }else if(msg.what==='reply'){
      const a=admissions.get(msg.id), r=receipts.get(msg.id);
      const c=actual.store.find(x=>x.records.some(y=>y.kind==='receipt'&&y.token===msg.id));
      if(!a||!r||!c||c.at>msg.at||msg.after<c.n||msg.to!==a.sender||msg.content!==render(r))fail('G2: reply not rendered from durable receipt');
    }else if(msg.what==='status'){
      if(!['attempt-closed','token-foreign','token-mismatch','engine-fault'].includes(msg.content))fail('G2: non-transport status');
      if(msg.content==='attempt-closed'){
        const before=actual.store.slice(0,msg.after).flatMap(c=>c.records);
        const input=inputs.find(i=>i.do==='submit'&&submissionToken(i.run,i.ordinal)===msg.id&&i.at<=msg.at);
        if(!input||input.do!=='submit'||msg.to!=='preparer'||before.some(r=>r.kind==='receipt'&&r.token===msg.id)
          ||(before.some(r=>r.kind==='start'&&same(r.run,input.run))&&!before.some(r=>r.kind==='run end'&&same(r.run,input.run))))fail('G3: attempt-closed for live or already answered submission');
      }
    }else if(msg.what==='run request'){
      const c=actual.store.find(x=>x.records.some(r=>r.kind==='start'&&runName(r.run)===msg.id));
      const r=c?.records.find((x):x is Started=>x.kind==='start'&&runName(x.run)===msg.id);
      if(!r||!c||c.at>msg.at||msg.after<c.n||msg.to!=='preparer'||msg.content!==json({run:r.run,cutoff:r.cutoff,deadline:r.deadline}))fail('G3: run request not from durable start');
      if(actual.store.some(x=>x.n<=msg.after&&x.records.some(y=>y.kind==='run end'&&runName(y.run)===msg.id)))fail('G3: ended run resent');
    }
  }
  // If an occasion was already closed before the fault, or has neither a run
  // nor a delivery across it, there is no reopened attempt race for it.
  // Compare only the logical outcomes (not the shifted positions or lives).
  const disposition=(history:OccasionHistory,key:string)=>history.store.flatMap(c=>c.records.filter(r=>r.kind==='run end'&&r.run.key===key&&r.outcome!=='interrupted').map(r=>r.kind==='run end'?[r.run.number,r.outcome,r.why]:[]));
  // Judged fault by fault (M1.23of): an occasion is compared only where no fault reopened a race for it.
  const noRace=(key:string,f:OFault)=>{
    const [from,to]=f.down;
    const pre=f.atFault.flatMap(c=>c.records);
    const closedBefore=pre.some(r=>r.kind==='close'&&r.key===key);
    const openBefore=pre.some(r=>r.kind==='source'&&r.key===key)&&!closedBefore;
    const inputDuring=inputs.some(i=>i.at>=from&&i.at<=to&&((i.do==='source'||i.do==='next'||i.do==='release')?i.key===key:(i.do==='submit'||i.do==='died')&&i.run.key===key));
    // Explicit scripted life identities may differ on an opening even if the
    // source was not yet present: that is a delivery race for this slice.
    const futureRunInput=inputs.some(i=>i.at>=from&&(i.do==='submit'||i.do==='died')&&i.run.key===key);
    return closedBefore||(!openBefore&&!inputDuring&&!futureRunInput);
  };
  if(fs.length>0)for(const key of states.keys()){
    if(fs.every(f=>noRace(key,f))&&json(disposition(clean,key))!==json(disposition(actual,key)))fail('G3: completed outcomes changed without reopened race');
  }
  return errors;
}
