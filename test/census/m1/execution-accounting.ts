// Census identity contract, not the runtime gate (O12). The independent observer supplies executions.
export type SiteKind = 'actual-conformance-history' | 'actual-control-with-baseline' | 'actual-adapter-history' | 'component-control' | 'focused-control' | 'focused-with-actual-setup';
export type Site = {id:string;path:string;line:number;owner:string;kind:SiteKind};
export type Plan = {id:string;actualHistoryId:string;owner:string;kind:string};
export type Observed = {traceId:string;siteId:string;path:string;line:number;title:string;parameters:string;ordinal:number;kind:'conforming'|'adversarial'|'component'|'focused';actual:boolean};
export type Binding = {traceId:string;siteId:string;obligations:string[]};
function unique<T>(xs:readonly T[], key:(x:T)=>string, what:string):Map<string,T>{
  const map=new Map<string,T>();
  for(const x of xs){const k=key(x);if(!k||map.has(k))throw new Error('duplicate or empty '+what+' '+k);map.set(k,x);}
  return map;
}
const actualKinds=new Set<SiteKind>(['actual-conformance-history','actual-control-with-baseline','actual-adapter-history']);
/** A site is a source registration, never an execution. An independently observed invocation is identified by its full title, fixture/order parameters and ordinal. A distinct actual trace cannot be made to disappear by omitting its binding. Planned slots may still be unexecuted at census freeze. */
export function reconcileExecutions(sites:readonly Site[],plans:readonly Plan[],observations:readonly Observed[],bindings:readonly Binding[]){
  const siteMap=unique(sites,x=>x.id,'site');
  const planMap=unique(plans,x=>x.id,'planned obligation');
  const seen=unique(observations,x=>x.traceId,'observed trace');
  const claimed=unique(bindings,x=>x.traceId,'trace binding');
  unique(observations,x=>JSON.stringify([x.siteId,x.title,x.parameters,x.ordinal]),'runtime invocation');
  const claimedHistory=new Map<string,string>();
  const claimedObligation=new Set<string>();
  for(const o of observations){
    const s=siteMap.get(o.siteId);
    if(!s||s.path!==o.path||s.line!==o.line||!o.title||!o.parameters||!Number.isSafeInteger(o.ordinal)||o.ordinal<1)throw new Error('unclassified observed invocation '+o.traceId);
    const b=claimed.get(o.traceId);
    if(!b||b.siteId!==o.siteId)throw new Error('unclassified observed trace '+o.traceId);
    if(o.actual!== (o.kind==='conforming'||o.kind==='adversarial'))throw new Error('actual execution disguised or invented '+o.traceId);
    if(o.kind==='conforming'&&(!o.actual||!actualKinds.has(s.kind)))throw new Error('reference/focused substitute '+o.traceId);
    if(o.kind==='adversarial'&&!o.actual)throw new Error('nonactual adversarial execution '+o.traceId);
    if(o.kind==='adversarial'&&s.kind!=='actual-control-with-baseline'&&s.kind!=='actual-conformance-history'&&s.kind!=='actual-adapter-history')throw new Error('unexpected adversarial history '+o.traceId);
    if(b.obligations.length&&(o.kind!=='conforming'||!o.actual||!actualKinds.has(s.kind)))throw new Error('non-conforming trace claimed for planned history '+o.traceId);
    const historyIds=new Set<string>();
    for(const id of b.obligations){
      const p=planMap.get(id);
      if(!p||p.owner!==s.owner)throw new Error('unknown obligation or wrong owner '+id);
      if(claimedObligation.has(id))throw new Error('obligation claimed twice '+id);
      claimedObligation.add(id);historyIds.add(p.actualHistoryId);
      const prior=claimedHistory.get(p.actualHistoryId);
      if(prior&&prior!==o.traceId)throw new Error('one compatible history claimed by different traces '+p.actualHistoryId);
      claimedHistory.set(p.actualHistoryId,o.traceId);
    }
    if(historyIds.size>1)throw new Error('one trace claimed for distinct required histories '+o.traceId);
  }
  for(const b of bindings)if(!seen.has(b.traceId))throw new Error('binding has no independent observation '+b.traceId);
  return {observed:observations.length,claimed:claimedObligation.size,unexecuted:plans.filter(p=>!claimedObligation.has(p.id)).map(p=>p.id)};
}
