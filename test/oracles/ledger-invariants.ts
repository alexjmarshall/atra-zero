// P8-I5. Independent whole-commit fold; Part 8 §§4,5,7,9,10,15,46,47.
// The existing independent Python specification vectors exercise this fold;
// no production ledger, receipt renderer, writer or hash function is imported.
import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';
import { InvariantFailure } from './book-invariants.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';

type Fields = Readonly<Record<string, unknown>>;
interface Position { commit: number; at: number; n: number }
interface EventId { at: number; n: number }
interface Run { key: string; n: number; generation: number; life: number }
// A record is structurally checked before dispatch; each arm reads only its kind's fields.
interface RecordView {
  kind: string; position: Position; token: string; generation: number; life: number;
  sender: Fields; operation: string; digest: string; request: Fields & { from?: { run: Run; ordinal: number } };
  answer: string; batches?: number[]; refers?: number[]; as_of: number; records?: Position[]; reply?: { done?: string };
  occasion: string; step: number; settled: string; finding: number;
  run: Run; occasion_kind: string; outcome: string; failure: string; batch: number; grant: Position;
  reader: Fields; stream: string; from: 'start' | EventId; through: EventId; withheld: EventId[];
  notice: { kind: string; campaign: string; generation: number; concerns?: { key?: string; n?: number; entry?: number }; cause: Position; report?: string; bytes?: number };
  raised: Position; tails?: { report: string; bytes: number }[];
  copy: string; intent: string; counter: number; session: number; holds: Position;
}
export interface LedgerEntry { seq: number; batch: number; kind: string; request?: string; payload: Fields }
export interface LedgerCommit { commit: number; entries: readonly LedgerEntry[]; records: readonly unknown[] }
export interface FoldOptions {
  /** P9's independent schema observation, not the engine's transition checker. */
  readonly validRecord: (record: unknown) => boolean;
  /** Where real receipt references are exercised, independently scripted permitted entry IDs, by token. */
  readonly readable?: Readonly<Record<string, readonly number[]>>;
}
const canon = (x: unknown): string => { const s = canonicalize(x); if (s === undefined) throw new Error('not JSON'); return s; };
const sha = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const same = (a: unknown, b: unknown): boolean => canon(a) === canon(b);
const rid = (r: Run): string => canon([r.key, r.n, r.generation, r.life]);
const position = (p: Position): string => canon([p.commit, p.at, p.n]);
const compare = (a: EventId, b: EventId): number => a.at - b.at || a.n - b.n;
const numeric = (a: readonly number[]): number[] => [...a].sort((x,y)=>x-y);
export class LedgerFailure extends InvariantFailure {
  readonly commit: number;
  readonly rule: string;
  constructor(commit: number, rule: string) { super('P8-I5', rule + ' at commit ' + commit); this.commit=commit; this.rule=rule; }
}
export function decodeLedger(commits: readonly StoredCommit[]): LedgerCommit[] {
  return commits.map(c => ({ commit: c.commit, entries: c.entries.map(e => JSON.parse(e.text) as LedgerEntry),
    records: c.records.map(r => JSON.parse(r.text) as unknown) }));
}
export interface LedgerState {
  generation: number; life: number; openTokens: string[]; waits: string[];
  running: Run[]; failures: Record<string, number>; closed: Record<string, string>;
}
/** Fold from genesis, with no clean engine run as authority. Validate each commit
 * against its pre-state and whole-commit companions, not record insertion order.
 * A legal unfinished prefix is a positive result, not a requirement to invent work. */
export function foldLedger(commits: readonly LedgerCommit[], options: FoldOptions): LedgerState {
  const admissions = new Map<string, RecordView>(), receipts = new Map<string, RecordView>();
  const owned = new Map<string, number[]>(), nextHeads = new Map<string, number>();
  const waits = new Map<string, { record: RecordView; state: string; settledAt?: number }>();
  const runs = new Map<string, { record: RecordView; state: string }>();
  const failures = new Map<string, number>(), closed = new Map<string, string>();
  const cutoff = new Map<string, number>(), kinds = new Map<string, string>();
  const grants = new Map<string, RecordView>(), used = new Set<string>(), auth = new Map<string, { n: number; grant: string }>();
  const refused = new Map<string, Set<number>>();
  const frontier = new Map<string, EventId>(), raised = new Map<string, RecordView>(), tailReports = new Set<string>();
  // §47: each occasion's place among those that have had a run, by its first run started.
  const firstRun = new Map<string, number>();
  const entries = new Map<number, LedgerEntry>(), batchHeads = new Set<number>();
  const sessionReceipts = new Map<string, { record: RecordView; entry?: number }>();
  let generation = 1, life = 0, seq = 0;
  for (const [index, c] of commits.entries()) {
    const check = (ok: unknown, rule: string): void => { if (!ok) throw new LedgerFailure(index + 1, rule); };
    check(c.commit === index + 1, 'commit-order');
    for (const e of c.entries) {
      check(e.seq === ++seq, 'book-gap'); entries.set(e.seq, e);
      if (e.seq === e.batch) batchHeads.add(e.seq);
    }
    check(c.records.every(options.validRecord), 'record-schema');
    const rs = c.records as readonly RecordView[];
    rs.forEach((r,n)=>check(same(r.position,{commit:c.commit,at:seq,n}), 'record-position'));
    const here = (kind: string, pred: (r: RecordView)=>boolean = ()=>true): RecordView[] => rs.filter(r=>r.kind===kind && pred(r));
    const first = c.entries[0], token = first?.request;
    const opens = here('opening'), installs = here('generation');
    if(opens.length) check(opens.length===1 && rs[0]===opens[0] && !first && rs.every(r=>r.kind==='opening'||r.kind==='notice raised'||(r.kind==='run ended'&&r.outcome==='interrupted')), 'opening-alone');
    if(installs.length) check(installs.length===1&&!first&&rs.length===1,'generation-order');
    const newAdm = here('admission');
    for(const a of newAdm){
      check(!admissions.has(a.token),'admission-twice');
      check(a.generation===generation,'admission-generation');
      check(a.digest===sha(canon({operation:a.operation,payload:a.request})),'admission-digest');
      if(a.operation==='submission'){
        const from=a.request.from;
        check(from!==undefined,'submission-run');
        const run=from!.run;
        check(run.generation===generation,'submission-generation');
        check(runs.get(rid(run))?.state==='running'&&run.life===life,'submission-run');
        check(a.token==='sub-'+sha('atra-zero:submission\0'+canon([run.generation,run.key,run.n,run.life,from!.ordinal])).slice(0,60),'submission-token');
      }
      admissions.set(a.token,a);
    }
    if(token){
      check(admissions.has(token),'batch-unadmitted'); check(!receipts.has(token),'batch-answered');
      const list=owned.get(token)??[]; list.push(first!.seq); owned.set(token,list);
      // A first owned batch must not appear after an unrelated admission; an already
      // admitted waiting request may own a later staged batch.
    }
    const owner=token?admissions.get(token):undefined;
    const acceptedHeads=c.entries.filter((e,i)=>e.kind==='call'&&e.payload.verb==='next'&&!(c.entries[i+1]?.payload.verb==='next'&&c.entries[i+1]?.payload.part==='refused'));
    const refusedHeads=c.entries.filter(e=>e.kind==='return'&&e.payload.verb==='next'&&e.payload.part==='refused');
    const ends=c.entries.filter(e=>e.kind==='return'&&e.payload.verb==='next'&&e.payload.part==='block');
    const nheads=acceptedHeads.length+refusedHeads.length;
    const isNext=owner?.operation==='next', firstOwned=token!==undefined&&owned.get(token)?.length===1;
    if(nheads||ends.length) check(isNext,'next-owner');
    if(isNext){
      check(!(refusedHeads.length&&!firstOwned),'next-refused-late');
      check(nheads<=1&&(!acceptedHeads.length||firstOwned),'next-second-head');
      if(nheads) check(newAdm.some(a=>a.token===token),'next-headless');
      if(ends.length) check(ends.length===1&&nextHeads.has(token!)&&!nheads,'next-no-head');
      if(acceptedHeads.length) nextHeads.set(token!,c.commit);
    }
    const terminal=isNext&&(ends.length>0||refusedHeads.length>0);
    if(terminal) check(here('receipt',r=>r.token===token).length===1,'next-no-receipt');
    for(const a of newAdm){
      if(a.operation==='next') check(a.token===token&&nheads===1,'next-headless');
      if(a.operation==='message') check(a.token===token||here('receipt',r=>r.token===a.token&&r.answer==='refused').length===1,'message-headless');
    }
    // Waits and their receipts are atomic, regardless of their order in this commit.
    for(const w of here('wait opened')){
      check(admissions.has(w.token),'wait-unadmitted'); check(!waits.has(w.token),'wait-twice');
      check(!receipts.has(w.token),'wait-answered');
      waits.set(w.token,{record:w,state:'open'});
    }
    for(const w of here('wait settled')){
      const old=waits.get(w.token); check(old?.state==='open','wait-settled');
      if(w.settled==='found') check(first&&w.finding===first.seq,'wait-finding');
      if(admissions.get(w.token)?.operation==='call') check(here('receipt',r=>r.token===w.token&&r.answer===w.settled).length===1,'glance-unanswered');
      old!.state=w.settled; old!.settledAt=c.commit;
    }
    for(const a of here('receipt')){
      const req=admissions.get(a.token); check(req,'receipt-unadmitted'); check(!receipts.has(a.token),'receipt-twice');
      check(a.generation===req!.generation,'receipt-generation');
      check(same(numeric(a.batches??[]),numeric(owned.get(a.token)??[])),'receipt-batches');
      check(a.as_of===seq,'receipt-as-of');
      const waited=waits.get(a.token), settlement=here('wait settled',r=>r.token===a.token)[0];
      if(a.answer==='found'||a.answer==='waiting') check(req!.operation==='call','glance-other');
      if(req!.operation==='call'&&(waited||a.answer==='found'||a.answer==='waiting')) check(settlement?.settled===a.answer,'glance-apart');
      if(req!.operation==='next'){
        check(terminal&&token===a.token,'next-answered-apart');
        if(waited) check(waited.settledAt!==undefined&&waited.settledAt<c.commit,'next-wait-open');
      }
      if(a.answer==='waiting') check(same(a.refers??[],[waited?.record.step]),'glance-step');
      if(a.answer==='found') check(settlement&&same(numeric(a.refers??[]),numeric(c.entries.map(e=>e.seq)))&&token!==a.token,'glance-finding');
      if(req!.operation==='message'&&a.answer==='refused') check(!first&&newAdm.some(x=>x.token===a.token),'message-refusal');
      if(req!.operation==='submission'&&a.answer==='refused'){
        check(newAdm.some(x=>x.token===a.token),'submission-refusal-apart');
        const from=req!.request.from!, k=rid(from.run), set=refused.get(k)??new Set<number>(); set.add(from.ordinal); refused.set(k,set);
        if(set.size===5) check(here('run ended',x=>rid(x.run)===k&&x.outcome==='failed'&&x.failure==='submissions refused').length===1,'fifth-refusal');
      }
      if(options.readable){
        const permitted=options.readable[a.token]; check(permitted!==undefined,'receipt-read-obligation');
        check((a.refers??[]).every(n=>permitted!.includes(n)),'receipt-class');
      }
      receipts.set(a.token,a);
      if(req!.operation==='session'&&a.answer==='wrote'){
        const atomic = c.entries.length === 1 && first?.kind === 'world' && first.payload.what === 'session' &&
          first.request === a.token && newAdm.includes(req!);
        sessionReceipts.set(canon(a.position), atomic ? { record: a, entry: first.seq } : { record: a });
      }
    }
    // B1, B12 and B13: a desk write and its answer are one commit.
    // A tap's owed B9 is not a mechanism in M1 (Part 8 §5, §11);
    // the existing staged call/next/submission paths above remain separate.
    const deskHead = (operation:string):boolean => {
      if(!first) return false;
      switch(operation){
        case 'message': return first.kind==='said' && c.entries.length===1;
        case 'aside': return first.kind==='aside' && c.entries.length===1;
        case 'session': return first.kind==='world' && first.payload.what==='session' && c.entries.length===1;
        case 'correction': return first.kind==='correction';
        default: return false;
      }
    };
    const isDesk = (op:string):boolean => ['message','aside','session','correction'].includes(op);
    for(const a of newAdm.filter(a=>isDesk(a.operation))){
      const answers=here('receipt',r=>r.token===a.token);
      if(token===a.token){
        check(deskHead(a.operation),'desk-batch');
        check(answers.length===1&&answers[0]!.answer==='wrote','desk-receipt');
      }else{
        check(!first&&rs.length===2&&answers.length===1&&answers[0]!.answer==='refused','desk-refusal');
      }
    }
    if(owner&&isDesk(owner.operation)){
      check(newAdm.includes(owner)&&deskHead(owner.operation),'desk-batch');
      check(here('receipt',r=>r.token===token&&r.answer==='wrote').length===1,'desk-receipt');
    }
    for(const r of here('receipt')){
      const a=admissions.get(r.token);
      if(a&&isDesk(a.operation)) check(newAdm.includes(a)&&
        (r.answer==='wrote'&&token===r.token&&deskHead(a.operation)||r.answer==='refused'&&!first),'desk-receipt');
    }
    if(terminal&&token&&waits.has(token)) check((waits.get(token)?.settledAt??Infinity)<c.commit,'next-wait-open');
    if(opens.length){
      const o=opens[0]!; check(o.generation===generation,'opening-generation'); check(o.life>life,'opening-life'); life=o.life;
      const tails=o.tails??[], notices=here('notice raised');
      // §47: one notice for each tail its `tails` lists and no other notice; then the opening, those notices in
      // `tails`' order, and the interrupted runs in the order their occasions first had a run started.
      const listed=tails.map(t=>t.report), told=notices.map(n=>n.notice.kind==='tail-dropped'?n.notice.report:undefined);
      // §4, §9 step 1: a report names one tear, so each is recorded once, in this opening and across openings.
      check(new Set(listed).size===listed.length&&listed.every(r=>!tailReports.has(r)),'tail-twice');
      check(told.every(r=>r!==undefined)&&JSON.stringify([...told].sort())===JSON.stringify([...listed].sort()),'opening-notices');
      const places=['opening','notice raised','run ended'], ranks=rs.map(r=>places.indexOf(r.kind));
      const ends=here('run ended').map(e=>firstRun.get(e.run.key)).filter((x):x is number=>x!==undefined);
      const rising=(xs:readonly number[]):boolean=>xs.every((x,i)=>i===0||xs[i-1]!<=x);
      check(rising(ranks)&&told.every((r,i)=>r===listed[i])&&rising(ends),'opening-order');
      check(tails.every(t=>notices.filter(n=>n.notice.report===t.report&&n.notice.bytes===t.bytes).length===1),'opening-tails');
      tails.forEach(t=>tailReports.add(t.report));
    }
    for(const g of here('release granted')){
      const a = newAdm.find(x=>x.token===g.token);
      check(a?.operation==='release','grant-unadmitted');
      check(a!.request.occasion===g.occasion,'grant-target');
      check(kinds.get(g.occasion)==='a finding'&&(failures.get(g.occasion)??0)>=2&&!closed.has(g.occasion)&&!auth.has(g.occasion)&&![...runs.values()].some(x=>x.record.run.key===g.occasion&&x.state==='running'),'grant-early');
      check(![...grants].some(([k,v])=>v.occasion===g.occasion&&!used.has(k)),'grant-second');
      check(!first && here('receipt',r=>r.token===g.token&&r.answer==='operational'&&
        r.reply?.done==='granted'&&same(r.records??[],[g.position])).length===1,'grant-receipt');
      grants.set(position(g.position),g);
    }
    for(const s of here('run started')){
      const run=s.run, key=run.key, id=rid(run);
      if(!firstRun.has(key)) firstRun.set(key,firstRun.size);
      check(run.generation===generation&&run.life===life,'run-life');
      check(!closed.has(key),'run-closed');
      check(run.n===(failures.get(key)??0)+1,'run-number');
      check(![...runs.values()].some(x=>x.record.run.key===key&&x.state==='running'),'run-running');
      check(!runs.has(id)&&![...runs.values()].some(x=>x.record.run.key===key&&x.record.run.n===run.n&&x.state!=='interrupted'),'run-again');
      check(!cutoff.has(key)||cutoff.get(key)===s.as_of,'run-cutoff');
      check(!kinds.has(key)||kinds.get(key)===s.occasion_kind,'run-kind');
      cutoff.set(key,s.as_of); kinds.set(key,s.occasion_kind);
      if(s.occasion_kind==='a finding'&&run.n>=3){
        const g=position(s.grant), grant=grants.get(g), active=auth.get(key);
        check(grant?.occasion===key,'grant-none');
        if(active?.n===run.n){check(active.grant===g,'grant-changed');check(!here('release used',u=>rid(u.run)===id).length,'grant-reused');}
        else {check(!used.has(g)&&here('release used',u=>rid(u.run)===id&&position(u.grant)===g).length===1,'grant-unused');auth.set(key,{n:run.n,grant:g});}
      }else check(run.n<=2,'run-number');
      runs.set(id,{record:s,state:'running'});
    }
    for(const u of here('release used')){
      const g=position(u.grant); check(grants.get(g)?.occasion===u.occasion,'use-none');
      check(!used.has(g),'use-twice'); check(here('run started',s=>rid(s.run)===rid(u.run)).length===1,'use-apart'); used.add(g);
    }
    for(const e of here('run ended')){
      const run=e.run,id=rid(run),key=run.key,old=runs.get(id); check(old?.state==='running','run-ended');
      old!.state=e.outcome;
      if(e.outcome==='interrupted'){check(opens.length&&run.life<life,'run-interrupted');continue;}
      auth.delete(key);
      if(e.outcome==='committed'){
        const closes=here('occasion closed',x=>x.occasion===key&&x.outcome==='committed'&&x.batch===e.batch);
        const sub=newAdm.find(a=>a.operation==='submission'&&rid(a.request.from!.run)===id);
        check(closes.length===1&&sub&&first?.seq===e.batch&&token===sub.token&&here('receipt',a=>a.token===sub.token&&a.answer==='wrote').length===1,'run-committed');
      }else{
        const n=(failures.get(key)??0)+1; failures.set(key,n);
        if(e.failure==='submissions refused') check(refused.get(id)?.size===5&&newAdm.some(a=>a.operation==='submission'&&rid(a.request.from!.run)===id&&here('receipt',rr=>rr.token===a.token&&rr.answer==='refused').length===1),'fifth-refusal');
        if(kinds.get(key)==='a finding'&&n>=2) check(here('notice raised',x=>x.notice.kind==='preparer-exhausted'&&x.notice.concerns?.key===key&&x.notice.concerns?.n===n).length===1,'exhausted-notice');
        if(kinds.get(key)!=='a finding'&&n===2) check(first&&here('occasion closed',x=>x.occasion===key&&x.outcome==='empty'&&x.batch===first.seq).length===1&&here('notice raised',x=>x.notice.kind==='committed-empty'&&x.notice.concerns?.entry===first.seq).length===1,'second-failure');
      }
    }
    for(const cl of here('occasion closed')){
      const key=cl.occasion;check(!closed.has(key),'close-twice');
      if(cl.outcome==='committed') check(here('run ended',r=>r.run.key===key&&r.outcome==='committed'&&r.batch===cl.batch).length===1,'close-uncommitted');
      else check((failures.get(key)??0)===2&&kinds.get(key)!=='a finding','close-unjustified');
      closed.set(key,cl.outcome);
      if(cl.outcome==='committed') for(const w of waits.values()) if(w.record.occasion===key) check(w.state!=='open','wait-left');
    }
    if(opens.length) check(![...runs.values()].some(x=>x.state==='running'&&x.record.run.life<life),'opening-runs');
    for(const rel of here('released')){
      const key=canon([rel.reader,rel.stream]), prev=frontier.get(key);
      check(rel.generation===generation,'release-generation');
      check(same(rel.from,prev??'start'),'release-frontier');
      check(!prev||compare(rel.through,prev)>0,'release-still');
      check(batchHeads.has(rel.through.at)&&rel.withheld.every(w=>batchHeads.has(w.at)),'release-nothing');
      check(rel.withheld.every(w=>(!prev||compare(w,prev)>0)&&compare(w,rel.through)<=0),'release-withheld');
      frontier.set(key,rel.through);
    }
    for(const n of here('notice raised')){
      check(same(n.notice.cause,n.position),'notice-cause');
      check(n.notice.generation===generation,'notice-generation');
      if(n.notice.kind==='preparer-exhausted') check(here('run ended',e=>e.outcome==='failed'&&e.run.key===n.notice.concerns?.key&&kinds.get(e.run.key)==='a finding'&&failures.get(e.run.key)===n.notice.concerns?.n&&e.run.n>=2).length===1,'notice-kind');
      if(n.notice.kind==='committed-empty') check(here('occasion closed',cl=>cl.outcome==='empty'&&cl.batch===n.notice.concerns?.entry).length===1,'notice-kind');
      if(n.notice.kind==='tail-dropped') check(opens.length===1,'notice-kind');
      raised.set(position(n.position),n);
    }
    for(const a of here('notice acknowledged')){
      const n=raised.get(position(a.raised));
      check(n && n.position.commit<c.commit,'notice-unraised');
      const req=newAdm.find(r=>r.token===a.token);
      check(req?.operation==='acknowledgement','notice-unadmitted');
      const target=req!.request.notice as Fields | undefined;
      check(target && target.cause!==undefined && same(target.cause,a.raised) &&
        target.campaign===n!.notice.campaign && target.generation===n!.notice.generation,'notice-target');
      check(!first && here('receipt',r=>r.token===a.token&&r.answer==='operational'&&
        r.reply?.done==='acknowledged'&&same(r.records??[],[a.position])).length===1,'notice-receipt');
    }
    for(const r of here('receipt',x=>x.answer==='operational')){
      const a=newAdm.find(x=>x.token===r.token);
      const kind=a?.operation==='release'?'release granted':a?.operation==='acknowledgement'?'notice acknowledged':undefined;
      check(kind!==undefined&&here(kind,x=>x.token===r.token).length===1,'operational-record');
    }
    // §5, §40 and B20: steward requests cannot leave an open admission.
    // The operational direction above binds the answer to its exact record;
    // a refusal is the admission and receipt alone, never a mixed commit.
    for(const a of newAdm.filter(a=>a.operation==='release'||a.operation==='acknowledgement')){
      const answers=here('receipt',r=>r.token===a.token);
      check(!first&&answers.length===1&&['operational','refused'].includes(answers[0]!.answer),'steward-receipt');
      if(answers[0]!.answer==='refused') check(rs.length===2,'steward-refusal');
    }
    for(const g of installs){check(g.generation>generation&&g.counter===g.generation,'generation-order');generation=g.generation;}
    for (const cp of here('copy')) {
      check(cp.generation === generation, 'copy-generation');
      // B21 follows one durable B12. Its receipt and book sequence identify the same session.
      check(cp.holds.commit < c.commit, 'copy-order');
      const source = sessionReceipts.get(canon(cp.holds));
      check(source?.record.generation === cp.generation, 'copy-source');
      check(source?.entry !== undefined, 'copy-session-batch');
      check(source?.entry === cp.session && same(source?.record.batches, [cp.session]), 'copy-position');
    }
  }
  return {generation,life,openTokens:[...admissions.keys()].filter(k=>!receipts.has(k)).sort(),waits:[...waits].filter(([,v])=>v.state==='open').map(([k])=>k).sort(),running:[...runs.values()].filter(x=>x.state==='running').map(x=>x.record.run),failures:Object.fromEntries(failures),closed:Object.fromEntries(closed)};
}

/** G4 is specified byte framing, not the platform serializer. */
export function prefixDigest(kind: 'copy'|'prefix', generation: number, genesis: string, commits: readonly LedgerCommit[]): string {
  const lines=[canon({genesis:JSON.parse(genesis)}),...commits.map(c=>canon({commit:c.commit,entries:c.entries,records:c.records}))];
  return sha(canon(['atra-zero:'+kind,generation,commits.length])+'\n'+lines.join('\n')+'\n');
}
export interface JournalView {
  counter: number;
  intents: readonly { intent:string; generation:number; counter:number; copy:string; sourceGeneration:number }[];
  witnesses: readonly { generation:number; counter:number; intent:string|null; copy:string|null }[];
  anchors: readonly { generation:number; commit:number; digest:string }[];
}
/** At acquisition, from observed external journal, not engine-supplied verdict.
 * A pending latest installation may acquire before its witness; publication must
 * separately prove the witness/owed anchor durable (P8-I1/I2). */
export function checkJournal(genesis: string, commits: readonly LedgerCommit[], journal: JournalView): void {
  const fail=(ok:unknown,rule:string):void=>{if(!ok)throw new InvariantFailure('P8-I5',rule);};
  let previous=1;
  const intents=new Map<string,JournalView['intents'][number]>();
  for(const i of journal.intents){fail(i.generation>previous&&i.counter===i.generation&&i.generation<=journal.counter&&!intents.has(i.intent),'journal-counter');previous=i.generation;intents.set(i.intent,i);}
  fail(journal.counter>=1&&journal.witnesses[0]?.generation===1&&journal.witnesses[0]?.intent===null,'initial-witness');
  let witnessed=0;
  for(const w of journal.witnesses){fail(w.generation>witnessed&&w.counter===w.generation&&w.generation<=journal.counter,'witness-order');witnessed=w.generation;if(w.generation!==1){const i=intents.get(w.intent??'');fail(i&&i.generation===w.generation&&i.copy===w.copy,'witness-intent');}}
  const installations=commits.flatMap(c=>c.records.filter(r=>(r as Fields).kind==='generation').map(r=>({c,r:r as RecordView})));
  let generation=1;
  for(const {c,r} of installations){
    const i=intents.get(r.intent);
    fail(r.generation>generation&&r.generation<=journal.counter&&i&&i.generation===r.generation&&i.counter===r.counter&&i.copy===r.copy&&i.sourceGeneration===generation,'installation-intent');
    fail(prefixDigest('copy',generation,genesis,commits.slice(0,c.commit-1))===r.copy,'installation-prefix');
    generation=r.generation;
  }
  fail(generation>=witnessed,'behind-witness');
  if(generation>witnessed) fail(journal.intents.at(-1)?.intent===installations.at(-1)?.r.intent,'not-latest-intent');
  else if(generation>1) fail(journal.witnesses.at(-1)?.intent===installations.at(-1)?.r.intent,'installation-witness');
  for(const c of commits) for(const raw of c.records) {
    const cp=raw as RecordView;
    if(cp.kind==='copy') fail(cp.holds.commit<c.commit&&prefixDigest('copy',cp.generation,genesis,commits.slice(0,cp.holds.commit))===cp.copy,'copy-prefix');
  }
  const installedAt=installations.at(-1)?.c.commit??0;
  const anchors=journal.anchors.filter(a=>a.generation===generation);
  for(const a of anchors){
    fail(a.commit>0&&a.commit<=commits.length,'behind-anchor');
    fail(prefixDigest('prefix',generation,genesis,commits.slice(0,a.commit))===a.digest,'anchor-digest');
    const c=commits[a.commit-1]!, records=c.records as RecordView[];
    const e=c.entries[0];
    fail(a.commit>installedAt&&c.entries.length===1&&e?.kind==='world'&&e.payload.what==='session'&&
      e.request!==undefined&&records.filter(r=>r.kind==='receipt'&&r.token===e.request&&r.answer==='wrote'&&
        r.generation===generation&&r.as_of===e.seq&&same(r.batches,[e.seq])).length===1&&
      records.filter(x=>x.kind==='admission'&&x.token===e.request&&x.operation==='session'&&x.generation===generation).length===1,
      'anchor-session');
  }
}

/** Journal state survives restoring older campaign bytes: no reservation or
 * witness can disappear from the external journal. Anchor history is retained. */
export function checkJournalProgress(before:JournalView,after:JournalView):void {
  if(after.counter<before.counter||!before.intents.every(i=>after.intents.some(x=>same(i,x)))||
    !before.witnesses.every(w=>after.witnesses.some(x=>same(w,x)))||
    !before.anchors.every(a=>after.anchors.some(x=>same(a,x))))
    throw new InvariantFailure('P8-I5','journal history rolled back');
}
