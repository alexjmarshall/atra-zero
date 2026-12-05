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
export type Submission = { readonly at: number; readonly do: 'submit'; readonly run: RunId; readonly ordinal: number; readonly candidate: string; readonly verdict: 'accept' | 'refuse'; readonly lose?: boolean };
export type OccasionInput = Source | Submission
  | { readonly at: number; readonly do: 'died'; readonly run: RunId }
  | { readonly at: number; readonly do: 'disconnect' | 'connect' | 'steward-connect' }
  | { readonly at: number; readonly do: 'play'; readonly token: string }
  | { readonly at: number; readonly do: 'release'; readonly key: string; readonly token: string }
  | { readonly at: number; readonly do: 'ack'; readonly notice: number; readonly token: string };
export interface OccasionSchedule { readonly inputs: readonly OccasionInput[]; readonly until: number }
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
  | { readonly kind: 'source'; readonly key: string; readonly occasion: OccasionKind; readonly cutoff: number }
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
  readonly id: string; readonly content: string; readonly delivered: boolean;
}
export interface OccasionHistory {
  readonly store: readonly OccasionCommit[]; readonly trace: readonly OccasionMessage[];
  readonly atFault?: readonly OccasionCommit[]; readonly afterPhase1?: readonly OccasionCommit[];
  readonly down?: readonly [number, number]; readonly supervisor: readonly { at: number; event: 'died' | 'disconnect' | 'connect'; run?: RunId }[];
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
  let queue: { input: OccasionInput; eligible: number; order: number }[] = [];
  let order = 0;
  const requests = new Map<string, number>();
  const notices = new Map<number, number>();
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
  const allowed = (key: string) => !held() || held()?.key === key;
  const receipt = (token: string) => all().find((r): r is Receipt => r.kind === 'receipt' && r.token === token);
  const admitted = (token: string) => all().find((r): r is Admission => r.kind === 'admission' && r.token === token);
  const send = (to: OccasionMessage['to'], what: OccasionMessage['what'], id: string, content: string, delivered = true) =>
    trace.push({ at: now, to, what, id, content, delivered });
  function halt(seconds: number) {
    fired = true; atFault = store.slice(); down = [now, now + seconds]; up = false; reopenAt = now + seconds;
    eligibility.clear(); requests.clear(); notices.clear();
    queue = queue.map(q => ({ ...q, eligible: reopenAt }));
    throw new Stopped();
  }
  function commit(records: readonly OccasionRecord[], entries: readonly Omit<Entry,'seq'>[] = []): OccasionCommit {
    const c = { n: store.length + 1, at: now, records, entries: entries.map((e,i) => ({...e, seq: seq+i+1})) };
    calls++;
    if (!fired && fault && 'call' in fault && calls === fault.call) {
      if (fault.present && !fault.failed) { store.push(c); seq += entries.length; }
      halt(fault.down);
    }
    store.push(c); seq += entries.length;
    return c;
  }
  function opening() {
    life++;
    commit([{kind:'opening',life}, ...active().map(s => ({kind:'run end' as const, run:s.run,outcome:'interrupted' as const}))]);
    if (atFault) afterPhase1 = store.slice();
    up = true;
  }
  function sendNotice(c: OccasionCommit, n: Notice) {
    send('steward','notice',String(position(c)),json(n));
    notices.set(position(c),now+60);
  }
  function sendRun(s: Started) {
    send('preparer','run request',runName(s.run),json({run:s.run,cutoff:s.cutoff,deadline:s.deadline}),connected);
    requests.set(runName(s.run),now+30);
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
      const a:Admission={kind:'admission',token,sender:'preparer',payload:json({run:i.run,ordinal:i.ordinal,candidate:i.candidate}),run:i.run,ordinal:i.ordinal};
      if(existing(a,i.lose))return; // receipt before the live-run check
      const s=active().find(s=>same(s.run,i.run));
      if(!s){send('preparer','status',token,'attempt-closed',!i.lose);return;}
      const r:Receipt={kind:'receipt',token,answer:i.verdict==='accept'?'accepted':'refused',content:i.verdict==='accept'?i.candidate:'scripted refusal'};
      if(i.verdict==='accept'){
        const settle:OccasionRecord[]=all().some(w=>w.kind==='wait'&&w.key===s.run.key)&&!all().some(w=>w.kind==='settled'&&w.key===s.run.key)?[{kind:'settled',key:s.run.key,how:'found'}]:[];
        commit([a,r,{kind:'run end',run:s.run,outcome:'committed'},{kind:'close',key:s.run.key,disposition:'prepared'},...settle],[{kind:'prepared',key:s.run.key,content:i.candidate}]);
      }else{
        const count=all().filter(x=>x.kind==='admission'&&x.run&&same(x.run,i.run)&&receipt(x.token)?.answer==='refused').length;
        if(count===4)finishFailure(s,'submissions refused',[a,r]);else commit([a,r]);
      }
      send('preparer','reply',token,render(r),!i.lose);return;
    }
    if(i.do==='release'){
      const a:Admission={kind:'admission',token:i.token,sender:'steward',payload:json({operation:'release',key:i.key})};
      if(existing(a))return;
      const n=failures(i.key)+1;
      const ok=source(i.key)?.occasion==='finding'&&n>=3&&!closed(i.key)&&!active().some(s=>s.run.key===i.key)&&!grant(i.key,n);
      const r:Receipt={kind:'receipt',token:i.token,answer:ok?'release granted':'release-pending',content:ok?'granted':'release-pending'};
      answer(a,r,ok?[{kind:'grant',key:i.key,number:n,token:i.token}]:[]);return;
    }
    if(i.do==='ack'){
      const a:Admission={kind:'admission',token:i.token,sender:'steward',payload:json({operation:'ack',notice:i.notice})};
      if(existing(a))return;
      if(!store.some(c=>c.n===i.notice&&c.records.some(r=>r.kind==='notice')))throw Error('schedule acknowledges nonexistent notice');
      answer(a,{kind:'receipt',token:i.token,answer:'acknowledged',content:'acknowledged'},[{kind:'ack',notice:i.notice,token:i.token}]);return;
    }
  }
  // Candidate selection is recomputed from the prefix. Eligibility time survives a hold,
  // not a process death. A due timer is ranked by its record, a source by its book position.
  type Work={id:string;since:number;rank:number;pos:number;act:()=>void};
  function work(): Work[] {
    const out:Work[]=[];
    const add=(id:string,rank:number,pos:number,act:()=>void)=>{if(!eligibility.has(id))eligibility.set(id,now);out.push({id,since:eligibility.get(id)!,rank,pos,act})};
    const h=held();
    if(h&&!source(h.key))return [{id:'next-source',since:now,rank:0,pos:0,act:()=>commit([{kind:'source',key:h.key,occasion:h.occasion,cutoff:seq+1},...(h.occasion==='finding'?[{kind:'wait' as const,key:h.key,deadline:now+90}]:[])],[{kind:'source',key:h.key}])}];
    if(h&&(closed(h.key)||all().some(r=>r.kind==='settled'&&r.key===h.key)))return [{id:'next-end',since:now,rank:0,pos:0,act:()=>commit([{kind:'next end',key:h.key}],[{kind:'end',key:h.key}])}];
    for(const s of sources()){
      if(closed(s.key)||active().some(r=>r.run.key===s.key))continue;
      const n=failures(s.key)+1;
      if(n>2&&(s.occasion!=='finding'||!grant(s.key,n)))continue;
      const id='start:'+s.key+':'+n;
      if(allowed(s.key))add(id,0,s.cutoff,()=>start(s.key));
    }
    for(const c of store)for(const [idx,r] of c.records.entries()){
      if(r.kind==='start'&&active().some(s=>same(s.run,r.run))&&r.deadline<=now&&allowed(r.run.key))
        add('timeout:'+runName(r.run),1,c.n*100+idx,()=>finishFailure(r,'timed out'));
      if(r.kind==='wait'&&r.deadline<=now&&!all().some(x=>x.kind==='settled'&&x.key===r.key)&&allowed(r.key))
        add('wait:'+r.key,1,c.n*100+idx,()=>commit([{kind:'settled',key:r.key,how:'waiting'}]));
    }
    for(const q of queue){
      const i=q.input;
      const key=i.do==='submit'||i.do==='died'?i.run.key:i.do==='source'||i.do==='next'||i.do==='release'?i.key:undefined;
      // A new passage, release, or unrelated play cannot enter a held writer.
      if(h&&(!(i.do==='submit'||i.do==='died')||key!==h.key))continue;
      out.push({id:'delivery:'+q.order,since:q.eligible,rank:2,pos:q.order,act:()=>{deliver(i);queue=queue.filter(x=>x!==q)}});
    }
    return out.sort((a,b)=>a.since-b.since||a.rank-b.rank||a.pos-b.pos);
  }
  function resends(){
    for(const s of active())if((requests.get(runName(s.run))??Infinity)<=now)sendRun(s);
    for(const c of store)for(const r of c.records)if(r.kind==='notice'&&!all().some(a=>a.kind==='ack'&&a.notice===c.n)){
      const due=notices.get(c.n)??c.at+60;
      if(due<=now)sendNotice(c,r);
    }
  }
  for(now=0;now<=schedule.until;now++){
    try{
      if(!fired&&fault&&'at'in fault&&now===fault.at)halt(fault.down);
      if(!up&&now>=reopenAt)opening();
      if(life===0&&up)opening();
    }catch(e){if(!(e instanceof Stopped))throw e;}
    for(const i of schedule.inputs.filter(x=>x.at===now)){
      if(i.do==='connect'||i.do==='disconnect'){
        connected=i.do==='connect';supervisor.push({at:now,event:i.do});continue;
      }
      if(i.do==='died')supervisor.push({at:now,event:'died',run:i.run});
      if(i.do==='steward-connect'){
        if(up)for(const c of store)for(const r of c.records)if(r.kind==='notice'&&!all().some(a=>a.kind==='ack'&&a.notice===c.n))sendNotice(c,r);
        continue;
      }
      queue.push({input:i,eligible:up?now:reopenAt,order:++order});
    }
    try{
      // A failed write/zero downtime reopens at the next tick, the first subsequent
      // writer opportunity in this integral-clock schedule.
      if(up){
        for(let w=work()[0];w;w=work()[0]){w.act();eligibility.delete(w.id);}
        resends();
      }
    }catch(e){if(!(e instanceof Stopped))throw e;}
  }
  return {store,trace,supervisor,...(atFault?{atFault}:{}),...(afterPhase1?{afterPhase1}:{}),...(down?{down}:{})};
}

/** Exact R comparison in this projection. No production engine output is used as an expectation. */
export function compareOccasions(expected: OccasionHistory, actual: OccasionHistory): string[]{
  return [ ...(json(expected.store)===json(actual.store)?[]:['store']), ...(json(expected.trace)===json(actual.trace)?[]:['trace']), ...(json(expected.supervisor)===json(actual.supervisor)?[]:['supervisor']) ];
}
