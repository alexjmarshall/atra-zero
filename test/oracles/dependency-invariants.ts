// P8-I6, Part 8 §§5,7,8,9,15. Independent from src/core/order.ts.
// The scenario names the dependency edges from the governing scripted act, not
// the writer's reported Hold. The ledger's actual records remove them.
import { InvariantFailure } from './book-invariants.ts';
import type { LedgerCommit } from './ledger-invariants.ts';
interface Run { key:string; n:number; generation:number; life:number }
interface RecordView {kind:string; token?:string; occasion?:string; outcome?:string; settled?:string; deadline?:string; failure?:string;
  run?:Run; request?:{from?:{run:Run}}; notice?:{kind:string; concerns?:{key?:string;entry?:number}};
  operation?:string; finding?:number; batch?:number }
export interface DependencyObligation {
  /** The commit of the stage creating the dependency, from the independent script. */
  readonly created: number;
  readonly occasion: string;
  /** Search dependencies end at this request's wait, NOT its finding's close. */
  readonly wait?: string;
  /** Independently calculated latest durable completion in this schedule (ms).
   * Include store latency, interruptions, clock steps and queued eligible work. */
  readonly by: number;
  /** Independent run deadline/close obligations may be supplied even when a search wait has ended. */
}
export interface NextObligation {
  readonly token: string;
  readonly head: number;
  /** Exact scripted outcome: if absent, the fault prefix legitimately leaves it open. */
  readonly end?: number;
  readonly by: number;
  readonly dependencies: readonly DependencyObligation[];
  /** Every token-owned stage's commit numbers, independently specified. */
  readonly stages: readonly number[];
}
export interface CommitMoment {
  readonly commit:number;
  readonly handed:number;
  readonly durable:number;
}
const demand=(ok:unknown,rule:string):void=>{if(!ok)throw new InvariantFailure('P8-I6',rule);};
const records=(c:LedgerCommit):readonly RecordView[]=>c.records as readonly RecordView[];
function stage(c:LedgerCommit,part:string):boolean{
  return c.entries.some(e=>e.kind==='return'&&e.payload.verb==='next'&&e.payload.part===part);
}
const head=(c:LedgerCommit):boolean=>c.entries.some(e=>e.kind==='call'&&e.payload.verb==='next')&&!stage(c,'refused');
const admin=(r:RecordView):boolean=>['opening','generation','released','copy'].includes(r.kind)||
  (r.kind==='run ended'&&r.outcome==='interrupted')||
  (r.kind==='notice raised'&&r.notice?.kind==='tail-dropped');
const knownRun=(r:RecordView,admissions:Map<string,string>):string|undefined=>r.run?.key??r.request?.from?.run.key??(r.token?admissions.get(r.token):undefined);
/** Check the timer part of P8-I6 on observed hand-ins. A seed/checkpoint
 * provides earlier durable deadlines, not the earlier operational clock. */
export function checkDependencyTimes(commits: readonly LedgerCommit[], moments: readonly CommitMoment[]): void {
  const times = new Map<number, CommitMoment>();
  for (const m of moments) {
    demand(commits.some(c => c.commit === m.commit) && !times.has(m.commit) &&
      Number.isFinite(m.handed) && Number.isFinite(m.durable), 'commit timing identity');
    times.set(m.commit, m);
  }
  const waits = new Map<string, number>(), runs = new Map<string, number>();
  const runId = (r: Run): string => JSON.stringify([r.generation,r.life,r.key,r.n]);
  for (const c of commits) {
    const t = times.get(c.commit);
    for (const r of records(c)) {
      if (r.kind === 'wait opened') {
        demand(r.token && r.deadline && (!t || Date.parse(r.deadline) === t.handed + 90_000), 'wait deadline not hand-in plus ninety seconds');
        waits.set(r.token!, Date.parse(r.deadline!));
      }
      if (r.kind === 'run started') {
        demand(r.run && r.deadline && (!t || Date.parse(r.deadline) === t.handed + 300_000), 'run deadline not hand-in plus five minutes');
        runs.set(runId(r.run!), Date.parse(r.deadline!));
      }
      if (t && r.kind === 'wait settled' && r.settled === 'waiting')
        demand(r.token && waits.has(r.token) && t.handed >= waits.get(r.token)!, 'wait timer committed before deadline');
      if (t && r.kind === 'run ended' && r.outcome === 'failed' && r.failure === 'timed out')
        demand(r.run && runs.has(runId(r.run)) && t.handed >= runs.get(runId(r.run))!, 'run timer committed before deadline');
    }
  }
}

/** A commit belongs to a next's dependency only if each of its records does.
 * The exception is a stage-owned admission/receipt, or a co-committed admin record.
 * In particular a finding after the wait ended and an unrelated submission may
 * not sneak through as "administration". */
export function checkDependencies(commits:readonly LedgerCommit[], moments:readonly CommitMoment[], obligations:readonly NextObligation[], observedThrough:number):void{
  demand(moments.length===commits.length,'missing commit timing observation');
  const times=new Map<number,CommitMoment>();
  for(const [i,m] of moments.entries()){
    demand(m.commit===commits[i]?.commit&&Number.isFinite(m.handed)&&Number.isFinite(m.durable),'commit timing identity');
    // Operational clock may step backwards between hand-in and durability;
    // the script's independently authored bounds account for that.
    times.set(m.commit,m);
  }
  checkDependencyTimes(commits, moments);
  const nexts=new Map(obligations.map(o=>[o.token,o]));
  demand(nexts.size===obligations.length,'duplicate next obligation');
  const foundHeads=commits.filter(head);
  demand(foundHeads.length===obligations.length&&foundHeads.every(c=>nexts.get(c.entries[0]?.request??'')?.head===c.commit),'missing or extraneous next obligation');
  const active=new Map<string,{o:NextObligation;closed:Set<number>;created:Set<number>;seenStages:number[]}>();
  const submissionKeys=new Map<string,string>();
  const waitRecords=new Map<string,{deadline:number;occasion:string;open:boolean}>();
  for(const c of commits){
    const time=times.get(c.commit)!;
    const rs=records(c);
    const token=c.entries[0]?.request;
    const owner=token?active.get(token):undefined;
    // Derive identity from authenticated admission, not a label attached to a
    // commit by the writer. A receipt can refer to an earlier admitted submission.
    for(const r of rs)if(r.kind==='admission'&&r.operation==='submission'&&r.token&&r.request?.from)submissionKeys.set(r.token,r.request.from.run.key);
    if(active.size){
      demand(active.size===1,'two accepted nexts overlap');
      const state=[...active.values()][0]!,o=state.o;
      const deps=o.dependencies.filter((_,i)=>state.created.has(i)&&!state.closed.has(i));
      const keys=new Set(deps.map(d=>d.occasion)), waits=new Set(deps.flatMap(d=>d.wait?[d.wait]:[]));
      const findingKeys=new Set(rs.filter(r=>r.kind==='occasion closed'&&r.outcome==='committed'&&keys.has(r.occasion??'')).map(r=>r.occasion));
      const coSettled=new Set(rs.filter(r=>r.kind==='wait settled'&&r.settled==='found'&&r.token&&
        waitRecords.get(r.token)?.open&&findingKeys.has(waitRecords.get(r.token)?.occasion)).map(r=>r.token));
      const belongs=(r:RecordView):boolean=>{
        if(admin(r))return true;
        if(owner&&r.token===o.token&&['receipt','wait opened','wait settled','admission'].includes(r.kind))return true;
        if(r.kind==='wait opened'||r.kind==='wait settled')return r.token!==undefined&&(waits.has(r.token)||r.kind==='wait settled'&&coSettled.has(r.token));
        if(r.kind==='receipt'&&coSettled.has(r.token))return true;
        if(r.kind==='notice raised')return r.notice?.kind==='preparer-exhausted'&&keys.has(r.notice.concerns?.key??'')||
          r.notice?.kind==='committed-empty'&&rs.some(x=>x.kind==='occasion closed'&&x.outcome==='empty'&&x.batch===r.notice?.concerns?.entry&&keys.has(x.occasion??''));
        if(r.kind==='occasion closed')return keys.has(r.occasion??'');
        if(['run started','run ended','admission','receipt','release used'].includes(r.kind))return keys.has(knownRun(r,submissionKeys)??'');
        return false;
      };
      demand(rs.every(belongs),'unrelated ledger transition in held next at commit '+c.commit);
      if(c.entries.length&&!owner){
        const sub=token===undefined?undefined:submissionKeys.get(token);
        const empty=rs.find(x=>x.kind==='occasion closed'&&x.outcome==='empty'&&x.batch===c.entries[0]?.seq);
        demand(sub!==undefined&&keys.has(sub)||empty!==undefined&&keys.has(empty.occasion??''),'unrelated world batch in held next at commit '+c.commit);
      }
      if(owner){
        state.seenStages.push(c.commit);
        if(stage(c,'block')){
          demand(o.end===c.commit,'next ended at wrong commit');
          demand(deps.length===0,'next ended with live dependency');
          demand(time.durable<=o.by,'next exceeded completion bound');
          active.delete(o.token);
        }
      }
    }
    if(head(c)){
      const o=nexts.get(token??'');demand(o&&o.head===c.commit,'unexpected accepted head');
      demand(active.size===0,'second next inside hold');
      const state={o:o!,closed:new Set<number>(),created:new Set<number>(),seenStages:[c.commit]};active.set(o!.token,state);
    }
    for(const r of rs){
      if(r.kind==='wait opened'){
        demand(r.token&&r.occasion&&r.deadline,'missing wait identity');
        waitRecords.set(r.token!,{deadline:Date.parse(r.deadline!),occasion:r.occasion!,open:true});
      }
      if(r.kind==='wait settled'&&r.token&&waitRecords.has(r.token))waitRecords.get(r.token)!.open=false;
    }
    // The edges are independently scripted; verify the creating and removing
    // transitions on the actual store. A pass may create a ruling dependency
    // when it closes; that ruling remains live even though the pass does not.
    for(const s of active.values()){
      for(const [i,d] of s.o.dependencies.entries()){
        if(d.created===c.commit){
          demand(!s.created.has(i),'dependency created twice');
          demand(c.entries[0]?.request===s.o.token||
            rs.some(r=>r.kind==='occasion closed'&&s.o.dependencies.some((p,j)=>s.created.has(j)&&p.occasion===r.occasion)),'dependency has no triggering stage or predecessor close');
          if(d.wait)demand(rs.some(r=>r.kind==='wait opened'&&r.token===d.wait&&r.occasion===d.occasion),'missing dependency wait opening');
          s.created.add(i);
        }
        if(!s.created.has(i)||s.closed.has(i))continue;
        const ended=d.wait?rs.some(r=>r.kind==='wait settled'&&r.token===d.wait):rs.some(r=>r.kind==='occasion closed'&&r.occasion===d.occasion);
        if(ended){demand(time.durable<=d.by,'dependency exceeded completion bound: '+d.occasion);s.closed.add(i);}
      }
      // No actual next-owned wait may escape the independently authored closure.
      for(const r of rs)if(r.kind==='wait opened'&&r.token===s.o.token)demand(s.o.dependencies.some(d=>d.created===c.commit&&d.wait===r.token&&d.occasion===r.occasion),'unaccounted next wait');
    }
    // Ended stages checked here too, as the state has left active.
    if(owner&&stage(c,'block')){
      demand(owner.seenStages.join(',')===owner.o.stages.join(','),'wrong next stages');
      demand(owner.created.size===owner.o.dependencies.length&&owner.closed.size===owner.created.size,'next ended without all dependencies');
    }
  }
  for(const s of active.values()){
    demand(s.o.end===undefined,'missing expected next end');
    demand(s.seenStages.join(',')===s.o.stages.join(','),'wrong open next stages');
    demand(observedThrough<=s.o.by,'next still open past completion bound');
    for(const [i,d] of s.o.dependencies.entries())if(s.created.has(i)&&!s.closed.has(i))demand(observedThrough<=d.by,'dependency still open past completion bound: '+d.occasion);
  }
}
