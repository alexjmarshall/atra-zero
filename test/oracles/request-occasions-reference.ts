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
  | { readonly at: number; readonly do: 'ack'; readonly notice: number; readonly token: string };
// The conformance preparer is keyed by key, number, ordinal, not by life (§7).
// A delivered request starts its script once; a rerun executes the same script
// under a new run identity. Explicit submissions model late real-preparer inputs.
export interface OccasionScript { readonly key: string; readonly number: number; readonly ordinal: number; readonly after: number; readonly candidate: string; readonly verdict: 'accept' | 'refuse' }
export interface OccasionSchedule { readonly inputs: readonly OccasionInput[]; readonly until: number; readonly scripts?: readonly OccasionScript[] }
export type OccasionFault =
  | { readonly at: number; readonly down: number }
  | { readonly call: number; readonly present: boolean; readonly down: number; readonly failed?: boolean };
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
export function occasionsReference(schedule: OccasionSchedule, fault?: OccasionFault): OccasionHistory {
  const store: OccasionCommit[] = [], trace: OccasionMessage[] = [];
  const supervisor: { at: number; event: 'died' | 'disconnect' | 'connect'; run?: RunId }[] = [];
  let now = 0, life = 0, calls = 0, seq = 0, fired = false, up = true, reopenAt = 0, connected = true;
  let atFault: OccasionCommit[] | undefined, afterPhase1: OccasionCommit[] | undefined, down: [number, number] | undefined;
  let unreportedCommit:number|undefined;
  let queue: { input: OccasionInput; eligible: number; order: number }[] = [];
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
  const failures = (key: string) => ends().filter(e => e.run.key === key && e.outcome === 'failed').length;
  const source = (key: string) => sources().find(s => s.key === key);
  const closed = (key: string) => all().some(r => r.kind === 'close' && r.key === key);
  const grant = (key: string, number: number) => store.find(c => c.records.some(r => r.kind === 'grant' && r.key === key && r.number === number));
  const held = () => all().find((r): r is Extract<OccasionRecord,{kind:'head'}> => r.kind === 'head' && !all().some(e => e.kind === 'next end' && e.key === r.key));
  const allowed = (key: string) => !held() || held()?.key === key || source(key)?.parent===held()?.key;
  const receipt = (token: string) => all().find((r): r is Receipt => r.kind === 'receipt' && r.token === token);
  const admitted = (token: string) => all().find((r): r is Admission => r.kind === 'admission' && r.token === token);
  const send = (to: OccasionMessage['to'], what: OccasionMessage['what'], id: string, content: string, delivered = true) =>
    trace.push({ at: now, to, what, id, content, delivered, after: store.length });
  function halt(seconds: number) {
    fired = true; atFault = store.slice(); down = [now, now + seconds]; up = false; reopenAt = now + seconds;
    eligibility.clear(); requests.clear(); notices.clear(); owedNotices.clear();
    queue = queue.map(q => ({ ...q, eligible: reopenAt }));
    throw new Stopped();
  }
  function commit(records: readonly OccasionRecord[], entries: readonly Omit<Entry,'seq'>[] = []): OccasionCommit {
    const c = { n: store.length + 1, at: now, records, entries: entries.map((e,i) => ({...e, seq: seq+i+1})) };
    calls++;
    if (!fired && fault && 'call' in fault && calls === fault.call) {
      if (fault.present && !fault.failed) { store.push(c); seq += entries.length; unreportedCommit=c.n; }
      halt(fault.down);
    }
    store.push(c); seq += entries.length;
    return c;
  }
  function opening() {
    life=(all().filter((r): r is Extract<OccasionRecord,{kind:'opening'}>=>r.kind==='opening').at(-1)?.life??0)+1;
    commit([{kind:'opening',life}, ...active().map(s => ({kind:'run end' as const, run:s.run,outcome:'interrupted' as const}))]);
    if (atFault) afterPhase1 = store.slice();
    for(const c of store)if(c.records.some(r=>r.kind==='notice')&&!all().some(r=>r.kind==='ack'&&r.notice===c.n))owedNotices.add(c.n);
    up = true;
  }
  function sendNotice(c: OccasionCommit, n: Notice) {
    send('steward','notice',String(position(c)),json(n));
    notices.set(position(c),now+60);
    owedNotices.delete(position(c));
  }
  function sendRun(s: Started) {
    send('preparer','run request',runName(s.run),json({run:s.run,cutoff:s.cutoff,deadline:s.deadline}),connected);
    requests.set(runName(s.run),now+30);
    if(connected&&!scripted.has(runName(s.run))){
      scripted.add(runName(s.run));
      for(const p of schedule.scripts??[])if(p.key===s.run.key&&p.number===s.run.number)
        generated.push({do:'submit',at:now+p.after,run:s.run,ordinal:p.ordinal,candidate:p.candidate,verdict:p.verdict});
    }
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
    const s:Started={kind:'start',run,cutoff:source(key)!.cutoff,deadline:now+300,...(g?{grant:position(g)}:{})};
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
    if(i.do==='submit'&&!active().some(s=>same(s.run,i.run))){send('preparer','status',a.token,'attempt-closed',!lost);return true;}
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
      const s=active().find(s=>same(s.run,i.run));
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
    const add=(id:string,rank:number,pos:number,act:()=>void,eligible=true,since=now)=>{if(!eligibility.has(id))eligibility.set(id,since);if(eligible)out.push({id,since:eligibility.get(id)!,rank,pos,act})};
    const h=held();
    if(h&&!source(h.key))return [{id:'next-source',since:now,rank:0,pos:0,act:()=>commit([{kind:'source',key:h.key,occasion:h.occasion,cutoff:seq+1},...(h.occasion==='finding'?[{kind:'wait' as const,key:h.key,deadline:now+90}]:[])],[{kind:'source',key:h.key}])}];
    if(h&&(closed(h.key)||all().some(r=>r.kind==='settled'&&r.key===h.key))&&sources().filter(s=>s.parent===h.key).every(s=>closed(s.key)))return [{id:'next-end',since:now,rank:0,pos:0,act:()=>commit([{kind:'next end',key:h.key}],[{kind:'end',key:h.key}])}];
    for(const s of sources()){
      if(closed(s.key)||active().some(r=>r.run.key===s.key))continue;
      const n=failures(s.key)+1;
      if(n>2&&(s.occasion!=='finding'||!grant(s.key,n)))continue;
      const id='start:'+s.key+':'+n;
      add(id,0,s.cutoff,()=>start(s.key),allowed(s.key));
    }
    for(const c of store)for(const [idx,r] of c.records.entries()){
      if(r.kind==='start'&&active().some(s=>same(s.run,r.run))&&r.deadline<=now)
        add('timeout:'+runName(r.run),1,c.n*100+idx,()=>finishFailure(r,'timed out'),allowed(r.run.key),r.deadline);
      if(r.kind==='wait'&&r.deadline<=now&&!all().some(x=>x.kind==='settled'&&x.key===r.key))
        add('wait:'+r.key,1,c.n*100+idx,()=>commit([{kind:'settled',key:r.key,how:'waiting'}]),allowed(r.key),r.deadline);
    }
    for(const c of store)for(const r of c.records)if(r.kind==='notice'&&!all().some(a=>a.kind==='ack'&&a.notice===c.n)){
      const due=owedNotices.has(c.n)?now:(notices.get(c.n)??c.at+60);
      if(due<=now)add('notice:'+c.n,1,c.n*100+c.records.indexOf(r),()=>sendNotice(c,r),true,due);
    }
    for(const q of queue){
      const i=q.input;
      const key=i.do==='submit'||i.do==='died'?i.run.key:i.do==='source'||i.do==='next'||i.do==='release'?i.key:undefined;
      // A new passage, release, or unrelated play cannot enter a held writer.
      if(h&&(!(i.do==='submit'||i.do==='died')||key===undefined||!allowed(key)))continue;
      out.push({id:'delivery:'+q.order,since:q.eligible,rank:2,pos:q.order,act:()=>{try{deliver(i);queue=queue.filter(x=>x!==q)}catch(e){if(e instanceof Stopped&&fault&&'call' in fault&&fault.failed){if(i.do==='submit')send('preparer','status',submissionToken(i.run,i.ordinal),'engine-fault');if(i.do==='release'||i.do==='ack')send('steward','status',i.token,'engine-fault');}throw e}}});
    }
    return out.sort((a,b)=>a.since-b.since||a.rank-b.rank||a.pos-b.pos);
  }
  function releaseReads(){
    for(const q of [...queue])if(readOnly(q.input))queue=queue.filter(x=>x!==q);
  }
  function resends(){
    for(const s of active())if((requests.get(runName(s.run))??Infinity)<=now)sendRun(s);

  }
  for(now=0;now<=schedule.until;now++){
    try{
      if(!fired&&fault&&'at'in fault&&now===fault.at)halt(fault.down);
      if(!up&&now>=reopenAt)opening();
      if(life===0&&up)opening();
    }catch(e){if(!(e instanceof Stopped))throw e;if(!up&&now>=reopenAt)opening();}
    for(const i of [...schedule.inputs,...generated].filter(x=>x.at===now)){
      if(i.do==='connect'||i.do==='disconnect'){
        connected=i.do==='connect';supervisor.push({at:now,event:i.do});continue;
      }
      if(i.do==='died')supervisor.push({at:now,event:'died',run:i.run});
      if(i.do==='steward-connect'){
        if(up)for(const c of store)for(const r of c.records)if(r.kind==='notice'&&!all().some(a=>a.kind==='ack'&&a.notice===c.n))sendNotice(c,r);
        continue;
      }
      if(up&&readOnly(i))continue;
      queue.push({input:i,eligible:up?now:reopenAt,order:++order});
    }
    try{
      // A known failed write reopens before any further writer item, even at the same instant.
      if(up){
        releaseReads();
        for(let w=work()[0];w;w=work()[0]){w.act();eligibility.delete(w.id);releaseReads();}
        resends();
      }
    }catch(e){if(!(e instanceof Stopped))throw e;if(!up&&now>=reopenAt){opening();releaseReads();for(let w=work()[0];w;w=work()[0]){w.act();eligibility.delete(w.id);releaseReads();}resends();}}
  }
  return {store,trace,supervisor,...(unreportedCommit===undefined?{}:{unreportedCommit}),...(atFault?{atFault}:{}),...(afterPhase1?{afterPhase1}:{}),...(down?{down}:{})};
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
  if(actual.atFault){
    if(json(actual.store.slice(0,actual.atFault.length))!==json(actual.atFault))fail('G1/G3: durable prefix changed');
    if(actual.afterPhase1){
      const extra=actual.afterPhase1.slice(actual.atFault.length);
      if(json(actual.afterPhase1.slice(0,actual.atFault.length))!==json(actual.atFault)||extra.length!==1||extra[0]?.entries.length!==0
        ||extra[0]?.records.filter(r=>r.kind==='opening').length!==1
        ||extra[0]?.records.some(r=>r.kind!=='opening'&&!(r.kind==='run end'&&r.outcome==='interrupted')))fail('G1: opening changed more than its administrative records');
    }
  }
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
      if(r.kind==='wait')openWaits.set(r.key,r.deadline);
      if(r.kind==='settled'){openWaits.delete(r.key);settledWaits.add(r.key);}
      if(r.kind==='source'){
        if(states.has(r.key)||!c.entries.some(e=>e.kind==='source'&&e.key===r.key&&e.seq===r.cutoff))fail('G3: wrong or duplicate source');
        states.set(r.key,{cutoff:r.cutoff,kind:r.occasion,parent:r.parent,failures:0,closed:false});
      }
      if(r.kind==='start'){
        const s=states.get(r.run.key), id=runName(r.run);
        if(!s){fail('G3: run without a source');continue;}
        if(s.closed||s.running||seen.has(id)||r.run.life!==currentLife||r.run.generation!==1||r.run.number!==s.failures+1)fail('G3: illegal start/attempt number');
        if(r.cutoff!==s.cutoff||r.deadline!==c.at+300)fail('G3: changed cutoff or deadline');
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
        if([...openWaits].some(([key,deadline])=>deadline<openingAt&&(!holding||key===holding||states.get(key)?.parent===holding)))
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
          if(!inputs.some(i=>i.do==='submit'&&same(i.run,r.run!)&&i.ordinal===r.ordinal&&i.at<=c.at&&JSON.stringify({run:i.run,ordinal:i.ordinal,candidate:i.candidate,...(i.divergence?{divergence:i.divergence}:{})})===r.payload))fail('G3: admission not the scheduled candidate');
        }
        if(!c.records.some(x=>x.kind==='receipt'&&x.token===r.token))fail('G2: admission not answered atomically');
      }
      if(r.kind==='receipt'){
        if(receipts.has(r.token)||!admissions.has(r.token))fail('G2/G4: duplicate or unadmitted receipt');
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
            if(c.at<start.deadline)fail('G3: early timeout');
            if(inputs.some(i=>i.do==='died'&&same(i.run,r.run)&&i.at>=actual.store.find(x=>x.records.includes(start))!.at&&i.at<start.deadline))fail('G3: timeout overtook earlier confirmed death');
          }else if(r.why==='submissions refused'){
            if(refused.get(id)?.size!==5)fail('G3: failure not earned by five distinct refusals');
          }else if(r.why==='preparer died'){
            const confirmed=inputs.find(i=>i.do==='died'&&same(i.run,r.run)&&i.at<=c.at);
            if(!confirmed)fail('G3: death not confirmed');
            else if(confirmed.at>=start.deadline)fail('G3: death took precedence over due timeout');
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
  for(const c of actual.store)for(const r of c.records){
    if(c.n===actual.unreportedCommit)continue;
    if(r.kind==='start'&&!actual.trace.some(m=>m.what==='run request'&&m.id===runName(r.run)&&m.at===c.at&&m.after>=c.n))fail('G3: missing initial run request');
    if(r.kind==='notice'&&!actual.trace.some(m=>m.what==='notice'&&m.id===String(c.n)&&m.at===c.at&&m.after>=c.n))fail('G3: missing initial notice');
    if(r.kind==='start'){
      const end=actual.store.find(x=>x.records.some(y=>y.kind==='run end'&&same(y.run,r.run)));
      const stopped=actual.down&&actual.atFault?.some(x=>x.n===c.n)&&(!end||end.n>actual.atFault.length)?actual.down[0]:Infinity;
      const until=Math.min(end?.at??schedule.until+1,stopped,schedule.until+1);
      for(let at=c.at+30;at<until;at+=30)if(!actual.trace.some(m=>m.what==='run request'&&m.id===runName(r.run)&&m.at===at))fail('G3: missing thirty-second run resend');
    }
  }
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
  const [from,to]=actual.down??[Infinity,Infinity];
  const prefix=actual.atFault??[];
  const disposition=(history:OccasionHistory,key:string)=>history.store.flatMap(c=>c.records.filter(r=>r.kind==='run end'&&r.run.key===key&&r.outcome!=='interrupted').map(r=>r.kind==='run end'?[r.run.number,r.outcome,r.why]:[]));
  if(actual.atFault)for(const key of states.keys()){
    const pre=prefix.flatMap(c=>c.records);
    const closedBefore=pre.some(r=>r.kind==='close'&&r.key===key);
    const openBefore=pre.some(r=>r.kind==='source'&&r.key===key)&&!closedBefore;
    const inputDuring=inputs.some(i=>i.at>=from&&i.at<=to&&((i.do==='source'||i.do==='next'||i.do==='release')?i.key===key:(i.do==='submit'||i.do==='died')&&i.run.key===key));
    // Explicit scripted life identities may differ on an opening even if the
    // source was not yet present: that is a delivery race for this slice.
    const futureRunInput=inputs.some(i=>i.at>=from&&(i.do==='submit'||i.do==='died')&&i.run.key===key);
    if((closedBefore||(!openBefore&&!inputDuring&&!futureRunInput))&&json(disposition(clean,key))!==json(disposition(actual,key)))fail('G3: completed outcomes changed without reopened race');
  }
  return errors;
}
