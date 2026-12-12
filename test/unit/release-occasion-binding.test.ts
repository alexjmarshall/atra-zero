// M1.20d: M1.20o's release-occasion oracle (`test/oracles/release-occasion-vectors.ts`, ruling #93; Part 8, sections 7,
// 9 and 45; Part 6, section 3) bound to the engine, with M1.20o-r0-N1 observed: each run's release and packet bytes are
// read at the engine's own boundaries, never from the expected result.
//
// Each case's fixture is built as a real store by the engine's own writer and views, in lives under the fixture's
// previous release: the book through the fixture's `bookThrough`, the occasion owed at its cutoff, each past run started
// and ended as the fixture has it (a timeout by its deadline's timer; a preparer's death by a supervisor's confirmed
// exit), the exhaustion notice with the failure that exhausts, and the steward's release through the real request desk
// (steward.ts). The case's observed opening is then `openEngine` under the fixture's bundle (current release, carrying the
// previous), and the store and the requests it sent are read back.
//
// What is observed, and where:
// - **opening**: the opening record the observed life wrote, its release.
// - **runs**: every *run started* in the store, in order, with its life, its cutoff (`as_of`), the release its life's
//   opening record names, its grant, and how it ended. Its **packet** is the bytes of the request sent for it: for a run
//   the engine started (the observed life, or a builder life after its opening), what the engine handed `onRunStarted`,
//   built by the release `packet` was called with. A first run started by hand in a builder life (the triggers that make
//   an occasion owed and start its first run are M3's) has the request the builder sent for it, built by the same
//   per-release renderer under its life's release; those are seeding, not the engine's choice, and every run the oracle
//   tests (the rerun across the release) is the engine's.
// - **grants** and **notices**: the store's *release granted* and unacknowledged *notice raised* records.
// - **events**: in the observed life, in commit order, the release's correction and each run started, with the phase
//   (3 unless work was begun at the opening: nothing is, in these cases) and the release of the life.
import { deepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { BookEntry } from '../../src/core/audience.ts';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { openEngine, type Life } from '../../src/core/engine-opening.ts';
import { admitGenesis, playSecrets } from '../../src/core/genesis.ts';
import { requestDigest, submissionToken, type OccasionKind, type Position, type RecordDraft, type Run as LedgerRun } from '../../src/core/ledger.ts';
import { deliver, type Failure } from '../../src/core/occasions.ts';
import { buildRelease, type Bundle } from '../../src/core/opening.ts';
import { holdFor, type Item } from '../../src/core/order.ts';
import type { WakeUps } from '../../src/core/ports/clock.ts';
import { WriteFailed, type CommitPlan, type Head, type StoredCommit, type TailReport } from '../../src/core/ports/store.ts';
import type { Begun, BegunReader } from '../../src/core/owed.ts';
import type { BegunStages } from '../../src/core/recovery.ts';
import type { Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { stewardOperations } from '../../src/core/steward.ts';
import { FakeClock } from '../../src/core/testing/fake-clock.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { cases, check, type Fixture, type Observation, type Run } from '../oracles/release-occasion-vectors.ts';
import { playGenesis } from '../support/play-genesis.ts';
import { readStatePrefix, type PhysicalStatePrefix } from '../oracles/m1-invariant-gate.ts';
import { checkReleaseHistory, checkPhase3FaultHistory, phase3FaultScript, checkOpeningFaultHistory, openingFaultScript, checkPhase2FaultHistory, phase2FaultScript, repeatedOpeningScript, checkRepeatedOpeningHistory, knownFailureScript, checkKnownFailureHistory, checkOpeningNoticeSends, checkDeadlineReleaseHistory, checkDeadlineNoticeSends, deadlineEndCutScript, checkDeadlineEndCutHistory, checkDeadlineEndCutNoticeSends, type DeadlineEndCutHistory, type DeadlineEndCutSchedule, checkStageWriteReleases, type StageWrite, type DeadlineReleaseHistory, type DeadlineReleaseSchedule, type DeadlineAcquisition, type KnownAcquisitionRead, type KnownFailureHistory, type OpeningNoticeObservation, type RepeatedOpeningCut, type RepeatedOpeningHistory, type OpeningCutPoint, type Phase2Cut, type OpeningCut, type ReleaseHistory, type Phase3Cut, type Phase3FaultHistory } from '../oracles/release-occasion-history.ts';
import { checkNoticeTraffic, noticeTrafficTarget, checkNoticeRaise, noticeRaiseScript, type NoticeRaiseHistory, type NoticeRaiseSchedule, type NoticeTrafficHistory, type NoticeTrafficSchedule, type NoticeTrafficStep } from '../oracles/release-occasion-history.ts';
import { checkNoticeAckCut, noticeAckCutScript, type NoticeAckCut, type NoticeAckCutHistory } from '../oracles/release-occasion-history.ts';
import { EngineFault, WriterKilled } from '../../src/core/writer.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const release = buildRelease(schemas, { characterOf: () => undefined, readerOf: () => ({ role: 'narrator' }) as const, readOptions: () => ({}) });
const genesis = playGenesis('m1-20d-release-occasion');
const DAY = { day: '1495-09-16' };
const WRITTEN = '2026-12-08T23:00:00Z';
const CAMPAIGN = 'occasion';
const STEWARD: Sender = { party: 'steward', campaign: CAMPAIGN };

/** The oracle's release names, as the 64-hex identities opening records carry. */
const IDS: Readonly<Record<string, string>> = { r1: '11'.repeat(32), r2: '22'.repeat(32) };
const idOf = (name: string): string => IDS[name]!;
const nameOf = (id: string): string => Object.keys(IDS).find((k) => IDS[k] === id)!;

const shown = (text: string): EntryDraft => ({ kind: 'shown', writer: 'narrator', class: 'patent', audience: { none: true }, fiction: DAY, payload: { text } });
const correction = (c: { readonly release: string }): EntryDraft => ({
  kind: 'correction', writer: 'steward', class: 'patent', audience: { none: true }, fiction: DAY,
  payload: { does: 'release', release: c.release, concerns: [], speaks_of: DAY, text: 'From this day, a well is found by an hour\'s search, not a day\'s.' },
});
const KINDS: Readonly<Record<string, OccasionKind>> = { finding: 'a finding', prep: 'an answer' };
const kindOf = (key: string): OccasionKind => KINDS[(JSON.parse(key) as string[])[0]!]!;

const BEGUN = 'begun: the stand-in next';
const FINISHED = 'finished: the stand-in next';
const SEARCH = 'search-wait-00000001';
const textOf = (e: BookEntry): string | undefined => (e.kind === 'shown' && typeof e.payload['text'] === 'string' ? e.payload['text'] : undefined);

/**
 * A `next` is M3's: it stands in as a begun step the release's own reader finds (a marker begun, not yet finished), whose
 * search waits on the finding (`SEARCH`) and depends on its run, as section 9's step 5 finishes an open `next`.
 */
const reader: BegunReader = {
  begun: (entries) => {
    const begun = entries.findLast((e) => textOf(e) === BEGUN);
    if (begun === undefined || entries.some((e) => e.seq > begun.seq && textOf(e) === FINISHED)) return [];
    return [{ kind: 'step', token: 'stand-in-next', admission: { commit: begun.batch, at: begun.seq, n: 0 } } satisfies Begun];
  },
};

/** A memory store that tags each commit with the opening's phase it was asked for in, as the engine tells it (`onPhase`). */
class Phased extends MemoryStore {
  phase: 1 | 2 | 3 = 1;
  readonly phases = new Map<number, 1 | 2 | 3>();
  readonly physical: PhysicalStatePrefix[]=[];
  readonly attempted: StoredCommit[]=[];
  readonly stageWrites:StageWrite[]=[];
  stageContext:Omit<StageWrite,'commit'>|undefined;
  cut: {readonly commit:number;readonly present:boolean;readonly known?:boolean}|undefined;
  knownCut:PhysicalStatePrefix|undefined;
  knownReacquired:PhysicalStatePrefix|undefined;
  knownPreOpening:PhysicalStatePrefix|undefined;
  failedReports=0;
  kills=0;
  observeNotices=false;
  pendingTail:TailReport|undefined;
  readonly noticeSends:OpeningNoticeObservation[]=[];
  noticeTracePrefix:string[]=[];
  trace: string[]=[];
  timingClock:(()=>number)|undefined;
  readonly timing:DeadlineReleaseHistory['timing'][number][]=[];
  readonly early:DeadlineReleaseHistory['early'][number][]=[];
  // Each explicitly opened deadline life has its own read-port census.
  // Capture complete read sequences, not just the last head seen.
  observeDeadlineAcquisitions=false;
  readonly deadlineAcquisitions:DeadlineAcquisition[]=[];
  #deadlineReading=false;
  #deadlineReadAttempt:KnownAcquisitionRead[]=[];
  #deadlineReads:KnownAcquisitionRead[]=[];
  beginDeadlineRead():void {
    if(!this.observeDeadlineAcquisitions)return;
    ok(!this.#deadlineReading,'prior deadline life did not hand in its opening');
    this.#deadlineReading=true;
    this.#deadlineReadAttempt=[];
    this.#deadlineReads=[];
  }
  #noteDeadline(read:KnownAcquisitionRead):void {
    if(!this.#deadlineReading)return;
    if(read.kind==='genesis'){this.#deadlineReadAttempt=[structuredClone(read)];return;}
    if(read.kind!==['genesis','head','commits','tails'][this.#deadlineReadAttempt.length]){
      this.#deadlineReadAttempt=[];return;
    }
    this.#deadlineReadAttempt.push(structuredClone(read));
    if(this.#deadlineReadAttempt.length===4){
      this.#deadlineReads.push(...this.#deadlineReadAttempt);
      this.#deadlineReadAttempt=[];
    }
  }
  knownReads:readonly KnownAcquisitionRead[]|undefined;
  #readAttempt:KnownAcquisitionRead[]=[];
  // Observe the values returned by the actual whole-store check at the
  // port. A stray packet/head read, or the audit's own reads, cannot
  // stand in for acquisition. Phase 1 is marked only after its tail read.
  #note(read:KnownAcquisitionRead):void {
    this.#noteDeadline(read);
    if(this.knownCut===undefined||this.knownReacquired!==undefined)return;
    if(read.kind==='genesis'){this.#readAttempt=[structuredClone(read)];return;}
    const next=['genesis','head','commits','tails'][this.#readAttempt.length];
    if(read.kind!==next){this.#readAttempt=[];return;}
    this.#readAttempt.push(structuredClone(read));
    const [g,h,c,t]=this.#readAttempt;
    if(g?.kind==='genesis'&&h?.kind==='head'&&c?.kind==='commits'&&t?.kind==='tails'){
      this.knownReads=structuredClone(this.#readAttempt);
      this.knownReacquired=structuredClone({head:h.value,genesis:g.value,commits:c.value});
      this.phase=1;
      // Explicit successor lives already mark acquisition on entry.
      // The internal reopen after a known failure still needs its mark.
      if(this.trace.at(-1)!=='acquire')this.trace.push('acquire');
    }
  }
  override async genesis():Promise<string>{
    const value=await super.genesis();this.#note({kind:'genesis',value});return value;
  }
  override async head():Promise<Head>{
    const value=await super.head();this.#note({kind:'head',value});return value;
  }
  override async commits(from:number,to:number):Promise<StoredCommit[]>{
    const value=await super.commits(from,to);this.#note({kind:'commits',from,to,value});return value;
  }
  override async tails():Promise<TailReport[]>{
    const value=this.pendingTail===undefined?await super.tails():[structuredClone(this.pendingTail)];this.#note({kind:'tails',value});return value;
  }
  // Independent backing snapshots deliberately bypass the observed port.
  async snapshot():Promise<PhysicalStatePrefix>{
    const head=await super.head(),genesis=await super.genesis();
    const commits=head.commit===0?[]:await super.commits(1,head.commit);
    deepStrictEqual(await super.head(),head,'backing prefix moved during observation');
    return structuredClone({head,genesis,commits});
  }
  override async commit(plan: CommitPlan): Promise<Head> {
    if(this.#deadlineReading&&plan.records.some(r=>JSON.parse(r.text).kind==='opening')){
      this.deadlineAcquisitions.push({opening:plan.commit,reads:structuredClone(this.#deadlineReads),before:await this.snapshot()});
      this.#deadlineReading=false;
    }
    if(this.knownCut!==undefined&&this.knownPreOpening===undefined&&plan.records.some(r=>JSON.parse(r.text).kind==='opening')){
      ok(this.knownReacquired!==undefined,'successor opening must first read the backing store');
      this.knownPreOpening=await this.snapshot();
    }
    this.phases.set(plan.commit, this.phase);
    const mark=(kind:string)=>this.trace.push(kind+':'+plan.commit+':'+this.phase);
    mark('hand-in');
    if(this.timingClock!==undefined)this.timing.push({commit:plan.commit,at:this.timingClock(),phase:this.phase});
    this.attempted.push(structuredClone(plan));
    if(this.stageContext!==undefined)this.stageWrites.push({commit:plan.commit,...this.stageContext});
    const cut=this.cut?.commit===plan.commit?this.cut:undefined;
    if(cut!==undefined)this.cut=undefined;
    if(cut!==undefined&&!cut.present){
      if(cut.known){
        this.knownCut=await this.snapshot();
        this.failedReports++;this.trace.push('cut');
        throw new WriteFailed('known failed phase-2 write');
      }
      throw new Error('phase-3 cut before durability');
    }
    const head=await super.commit(plan);
    this.physical.push(await this.snapshot());
    mark('physical');
    if(cut!==undefined)throw new Error('phase-3 cut after durability before report');
    mark('reported');
    return head;
  }
}

class Wake implements WakeUps {
  readonly #clock: FakeClock;
  constructor(clock: FakeClock) { this.#clock = clock; }
  arm(at: number): Promise<void> { return this.#clock.arm(at); }
  disarm(): Promise<void> { return this.#clock.disarm(); }
  onWake(): void {}
}
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

/** The fixture's scripted renderer of one release, over exactly the book through the cutoff (its UTF-8 bytes). */
function renderer(f: Fixture): (releaseId: string, asOf: number, book: readonly BookEntry[]) => string {
  return (releaseId, asOf, book) => {
    deepStrictEqual(book.map((e) => e.seq), Array.from({ length: asOf }, (_, i) => i + 1), 'a packet is built from the book through its cutoff, exactly');
    const bytes = f.prefix[`${nameOf(releaseId)}:${asOf}`];
    ok(bytes !== undefined, `the fixture's renderer of ${nameOf(releaseId)} at ${asOf}`);
    return bytes;
  };
}

const runId = (r: LedgerRun): string => canonicalJson([r.key, r.n, r.generation, r.life]);

/**
 * What the engine handed the platform, at its own boundaries (M1.20d-r0-F1): for each run, the release its request
 * named and the packet it carried (the engine having called the packet builder with that same release); and for each
 * commit a begun step's stages wrote, the release whose stages they were (the engine names it: `begun(life, release)`).
 */
interface Seen {
  readonly requests: Map<string, { readonly release: string; readonly packet: string }>;
  readonly finishedBy: Map<number, string>;
}
const seen = (): Seen => ({ requests: new Map(), finishedBy: new Map() });

/** A tampered run, for the controls that show the binding refuses what it must (never set by the oracle's test). */
type Tamper = 'request-names-current' | 'stages-of-current' | 'stages-of-previous' | undefined;

/** One process: an opening under `bundle`; `then` runs in its life before the process ends. Requests sent are recorded. */
async function life(store: Phased, clock: FakeClock, f: Fixture, bundle: Bundle, sent: Seen, then?: (l: Life<Item>, desk: RequestDesk) => Promise<void>, tamper?: Tamper, deadlineMode = false): Promise<Life<Item>> {
  const render = renderer(f);
  let current: Life<Item> | undefined;
  // The synthetic stage removes its dependency on the durable
  // settlement, before the writer can select another eligible item.
  // Only the already-due opening paths use this callback.
  let onDueSettlement:(()=>void)|undefined;
  const desk = new RequestDesk({
    // While `build` holds the loop to write the past by hand, the steward's release is written by hand with it.
    writer: { request: async (decide, occasion) => (current!.loop.hold === undefined ? current!.request(decide, occasion) : current!.write(decide())) },
    generation: () => 1,
    operations: stewardOperations({ schemas, occasions: () => current!.occasions, notices: () => current!.notices, written: () => WRITTEN }),
  });
  store.phase = 1;
  store.trace=['acquire'];
  store.beginDeadlineRead();
  // Each release's own stages for the stand-in `next`, traced by the release whose stages wrote each commit.
  const stagesOf = (releaseId: string): BegunStages => ({
    dependencies: () => [{ occasion: f.runs[0]!.key, wait: SEARCH, ended: deadlineMode&&current!.waits.isSettled(SEARCH) }],
    finish: async (_b, hold, guard) => {
      // The dependency's run, which phase 2 starts again, is prepared: its submission accepted, the finding committed,
      // which settles the search's wait found; then the stand-in `next` ends.
      const key = f.runs[0]!.key;
      const deadline=Date.parse(WRITTEN)+f.runs.filter(r=>r.end==='failed'&&r.why==='timed out').length*300000+90000;
      // At/after the original deadline, do not drive the clock backwards
      // or wait for a retry that may now be independent. The observation
      // hook removes the dependency at the real durable settlement.
      if(deadlineMode&&clock.now()>=deadline&&!current!.waits.isSettled(SEARCH)){
        onDueSettlement=()=>hold([]);
        try {
          await current!.loop.whenIdle();
          if(current!.loop.stopped)throw current!.loop.stopReason;
          ok(current!.waits.isSettled(SEARCH),'already-due opening must settle the wait');
          hold([]);
        } finally {onDueSettlement=undefined;}
      }
      // Recovery resumes the scripted stages from the durable finding. A
      // closed occasion owes no second submission. Stop polling a killed life.
      if(current!.occasions.state(key)!=='closed'&&(!deadlineMode||!current!.waits.isSettled(SEARCH))){
        for (let i = 0; i < 200 && current!.occasions.running(key) === undefined; i++) {
          if(current!.loop.stopped)throw current!.loop.stopReason;
          await new Promise((r) => setImmediate(r));
        }
        const run = current!.occasions.running(key);
        ok(run !== undefined, 'phase 2 started the dependency\'s run');
        if(deadlineMode){
          // Prescribed seed clocks include all earlier timed-out runs.
          // The independent wait deadline is not read from the engine.
          // An outstanding notice may require an earlier actual alarm.
          let noticeDue=f.notices.length>0||store.pendingTail!==undefined?clock.now()+60000:Infinity;
          await current!.loop.whenIdle();await settle();
          const probe=async()=>{
            if(current!.loop.stopped)throw current!.loop.stopReason;
            ok(!current!.waits.isSettled(SEARCH),'deadline release search settled before its deadline');
            strictEqual(clock.armed,Math.min(deadline,noticeDue),'deadline release search requires an actual earliest wake-up');
            store.early.push({at:clock.now(),physical:await store.snapshot()});
          };
          await probe();
          if(noticeDue<deadline-1){
            clock.set(noticeDue);await current!.loop.whenIdle();await settle();
            noticeDue+=60000;await probe();
          }
          if(clock.now()<deadline-1){
            clock.set(deadline-1);clock.spuriousWake();await current!.loop.whenIdle();await settle();
            if(noticeDue<=clock.now())noticeDue=clock.now()+60000;
            await probe();
          }
          clock.set(deadline);await current!.loop.whenIdle();
          if(current!.loop.stopped)throw current!.loop.stopReason;
          ok(current!.waits.isSettled(SEARCH),'deadline release search must settle waiting');
          hold([]);
        }else{
        const token = submissionToken(run, 1);
        const request = { from: { run: { ...run }, ordinal: 1 }, items: [{ opaque: true }] };
        const admission: RecordDraft = { kind: 'admission', token, sender: { party: 'preparer', campaign: CAMPAIGN }, generation: 1, operation: 'submission', digest: requestDigest('submission', request), request };
        const batch = current!.writer.head.chain.seq + 1;
        await guard(async () => {
          store.stageContext={stage:'finding',release:nameOf(releaseId)};
          try{return await current!.write({ entries: [shown('The well is found.')], request: token, records: [admission, ...current!.occasions.onAccepted(run, batch)], receipt: { token, generation: 1, answer: 'wrote', earlier: [] } });}
          finally{store.stageContext=undefined;}
        });
        }
      }
      await guard(async () => {
        store.stageContext={stage:'end',release:nameOf(releaseId)};
        try{
          const w = await current!.write({ entries: [shown(FINISHED)] });
          sent.finishedBy.set(w.commit, nameOf(releaseId));
          return w;
        }finally{store.stageContext=undefined;}
      });
    },
  });
  let built: string | undefined;
  const l = await openEngine<Item>({
    onPhase: (phase) => { store.phase = phase; store.trace.push('phase:'+phase); },
    onKill: () => {store.kills++;},
    ...(store.observeNotices?{sendNotice:(raised:import('../../src/core/notices.ts').Raised)=>{
      store.noticeSends.push({raised:structuredClone(raised),physical:structuredClone(store.physical.at(-1)!),
        before:[...store.noticeTracePrefix,...store.trace],now:clock.now()});
    }}:{}),
    begun: (base, releaseId) => {
      current = base as Life<Item>;
      // The control's broken dispatcher gives the bundle's current release's stages, whatever the engine names.
      return stagesOf(tamper === 'stages-of-current' ? bundle.current :
        tamper === 'stages-of-previous' ? idOf(f.previous) : releaseId);
    },
    store, schemas, secrets: playSecrets(genesis), clock, wakeUps: deadlineMode?clock:new Wake(clock), bundle,
    admitGenesis: (record) => void admitGenesis(record), empty: () => shown('The empty commit.'),
    owed: { changesViews: (from, to) => from === idOf(f.previous) && to !== from, reader },
    campaign: CAMPAIGN, written: () => WRITTEN, correction, source: () => 1,
    damaged: { generation: 1, report: (n) => `occasion@${n}`, send: (n) => { throw new Error(JSON.stringify(n)); } },
    requests: { seed: (s) => desk.seed(s), observe: (w) => {
      desk.observe(w);
      if(current?.waits.isSettled(SEARCH))onDueSettlement?.();
    } },
    packet: (r, occasion, book) => {
      built = r;
      return render(r, occasion.asOf, book);
    },
    onRunStarted: (run, given) => {
      // The control's broken engine names the bundle's current release in its request, its packet built as before.
      const request = tamper === 'request-names-current' ? { ...given, release: bundle.current } : given;
      ok(request.packet !== undefined, 'the engine built the run\'s packet');
      strictEqual(nameOf(request.release), nameOf(built!), 'the request names the release that built its packet');
      sent.requests.set(runId(run), { release: nameOf(request.release), packet: request.packet });
      store.trace.push('request:'+runId(run));
    },
  });
  current = l;
  await l.loop.whenIdle();
  if (then !== undefined) await then(l, desk);
  await l.loop.whenIdle();
  if(l.loop.stopped)throw l.loop.stopReason;
  l.loop.halt(new Error('the process ends'));
  await settle();
  store.trace.push('end');
  return l;
}

/** Commits a failure as the engine's own fail path does: its records, and for an exhausting one its notice. */
async function commitFailure(l: Life<Item>, fl: Failure): Promise<void> {
  const head = l.writer.head;
  if (fl.closes === undefined) await l.write({ records: fl.records });
  else if (fl.closes === 'exhausted') await l.write({ records: [...fl.records, l.occasions.notice(fl, CAMPAIGN, { commit: head.commit + 1, at: head.chain.seq, n: fl.records.length })] });
  else throw new RangeError(`a failure closing ${fl.closes} is not in these fixtures`);
}

/** Writes the book to entry `through`, ten entries a batch. */
async function playTo(l: Life<Item>, through: number): Promise<void> {
  for (let seq = l.writer.head.chain.seq; seq < through; ) {
    const n = Math.min(10, through - seq);
    await l.writer.write({ entries: Array.from({ length: n }, (_, i) => shown(`Entry ${seq + i + 1}.`)), written: WRITTEN });
    seq += n;
  }
}

/** Builds the fixture's store: its past runs in their lives, under the fixture's previous release. */
async function build(f: Fixture, clock: FakeClock, sent: Seen): Promise<Phased> {
  const store = new Phased(genesis);
  const previous: Bundle = { current: idOf(f.previous), release: (id) => (id === idOf(f.previous) ? release : undefined) };
  const render = renderer(f);
  const first = f.runs[0]!;
  const lives = [...new Set(f.runs.map((r) => r.life))].sort((a, b) => a - b);
  for (let n = 1; n < f.life; n++) {
    await life(store, clock, f, previous, sent, async (l, desk) => {
      // The past is written here by hand, run by run, so the engine's own next starts are held back: it would start
      // the number each failure or release leaves owed as soon as that commit is durable (M1 round 1, G4).
      l.loop.setHold(holdFor([]));
      if (n === 1) await playTo(l, first.cutoff);
      for (const r of f.runs.filter((x) => x.life === n)) {
        // A first run is started by hand (its trigger is M3's); a later one the engine started at this life's opening.
        if (l.occasions.running(r.key) === undefined && !l.occasions.runs(r.key).some((x) => x.run.n === r.number && x.run.life === n)) {
          if (l.occasions.state(r.key) === undefined) l.occasions.owe(r.key, kindOf(r.key), r.cutoff);
          const drafts = l.occasions.starting(r.key, 1, l.opened.life, clock.now());
          ok(drafts !== undefined, `run ${r.number} of ${r.key} may start in life ${n}`);
          await l.write({ records: drafts });
          const started = l.occasions.running(r.key)!;
          const head = await store.head();
          const book = (await store.commits(1, head.commit)).flatMap((c) => c.entries.map((e) => JSON.parse(e.text) as BookEntry)).filter((e) => e.seq <= r.cutoff);
          sent.requests.set(runId(started), { release: f.previous, packet: render(idOf(f.previous), r.cutoff, book) });
        }
        const running = l.occasions.running(r.key)!;
        strictEqual(running.n, r.number, `the run numbered as the fixture's`);
        if (r.end === 'failed') {
          if (r.why === 'timed out') {
            const due = l.occasions.timers().find((t) => t.occasion === r.key)!;
            clock.set(due.at);
            await commitFailure(l, l.occasions.onDeadline(due, clock.now())!);
          } else if (r.why === 'preparer died') {
            await commitFailure(l, l.occasions.onReport(deliver({ kind: 'exited', run: running }, clock.now(), 1))!);
          } else throw new RangeError(`no failure ${r.why}`);
          // The steward's release, when the fixture's grant authorises the number after this exhausting failure.
          for (const g of f.grants.filter((x) => x.key === r.key && x.number === r.number + 1)) {
            const answer = await desk.request({ sender: STEWARD, generation: 1, token: `steward-release-${g.id}`, operation: 'release', payload: canonicalJson({ occasion: g.key }) });
            ok(answer.kind === 'reply' && answer.body.includes('"granted"'), `the steward's release granted: ${JSON.stringify(answer)}`);
          }
        }
      }
      if (n === lives.at(-1)) await playTo(l, f.bookThrough);
      if (n === lives.at(-1) && f.next) {
        // The stand-in `next`, begun; its search's wait on the finding, open (a glance's: Part 8, section 5).
        await l.write({ entries: [shown(BEGUN)] });
        const request = { token: SEARCH };
        const admission: RecordDraft = { kind: 'admission', token: SEARCH, sender: { party: 'narrator', campaign: CAMPAIGN }, generation: 1, operation: 'call', digest: requestDigest('call', request), request };
        await l.write({ entries: [shown('Lienhart searches for the well.')], request: SEARCH, records: [admission], wait: { token: SEARCH, occasion: first.key } });
      }
    });
  }
  return store;
}

/** Reads the store as the oracle's observation, the observed life being `observed`. */
async function observe(store: Phased, f: Fixture, sent: Seen, observed: number): Promise<Observation> {
  const head = await store.head();
  const commits: readonly StoredCommit[] = await store.commits(1, head.commit);
  type Rec = { kind: string; [k: string]: unknown };
  const positioned = commits.flatMap((c) => c.records.map((r, n) => ({ commit: c.commit, n, record: JSON.parse(r.text) as Rec })));
  const releaseOfLife = new Map(positioned.filter((p) => p.record.kind === 'opening').map((p) => [p.record['life'] as number, nameOf(p.record['release'] as string)]));
  // Each grant, the number it authorises: the occasion's completed failures before it, plus one.
  const grants = positioned.filter((p) => p.record.kind === 'release granted').map((p) => {
    const key = p.record['occasion'] as string;
    const failures = positioned.filter((q) => (q.commit < p.commit || (q.commit === p.commit && q.n < p.n)) && q.record.kind === 'run ended' && (q.record['run'] as LedgerRun).key === key && q.record['outcome'] === 'failed').length;
    return { at: [p.commit, p.n] as const, grant: { key, number: failures + 1, id: `grant-${failures + 1}` } };
  });
  const grantAt = (pos: Position | undefined): string | null => {
    if (pos === undefined) return null;
    return grants.find((g) => g.at[0] === pos.commit && g.at[1] === pos.n)?.grant.id ?? null;
  };
  const ends = new Map(positioned.filter((p) => p.record.kind === 'run ended').map((p) => [runId(p.record['run'] as LedgerRun), p.record]));
  const runs: Run[] = positioned.filter((p) => p.record.kind === 'run started').map((p) => {
    const run = p.record['run'] as LedgerRun;
    const end = ends.get(runId(run));
    const request = sent.requests.get(runId(run));
    ok(request !== undefined, `the request sent for ${runId(run)}`);
    return {
      key: run.key, number: run.n, life: run.life, cutoff: p.record['as_of'] as number, release: request.release, packet: request.packet,
      grant: grantAt(p.record['grant'] as Position | undefined),
      end: end === undefined ? 'running' : (end['outcome'] as Run['end']),
      ...(end?.['failure'] === undefined ? {} : { why: end['failure'] as string }),
    };
  });
  const raised = positioned.filter((p) => p.record.kind === 'notice raised');
  const acknowledged = new Set(positioned.filter((p) => p.record.kind === 'notice acknowledged').map((p) => canonicalJson(p.record['raised'] as Position)));
  const notices = raised
    .filter((p) => !acknowledged.has(canonicalJson({ commit: p.commit, at: (p.record['notice'] as { cause: Position }).cause.at, n: p.n })))
    .map((p) => `exhausted-${((p.record['notice'] as { concerns?: { n?: number } }).concerns?.n) ?? '?'}`);
  const events: Observation['events'][number][] = [];
  const firstOfLife = commits.findIndex((c) => c.records.some((r) => { const v = JSON.parse(r.text) as Rec; return v.kind === 'opening' && v['life'] === observed; }));
  const lifeRelease = releaseOfLife.get(observed)!;
  for (const c of commits.slice(firstOfLife)) {
    const phase = store.phases.get(c.commit);
    const at = (): 2 | 3 => {
      ok(phase === 2 || phase === 3, `commit ${c.commit} written in phase 2 or 3, as the engine told: ${phase}`);
      return phase;
    };
    for (const e of c.entries.map((x) => JSON.parse(x.text) as BookEntry)) {
      if (e.kind === 'correction' && e.payload['does'] === 'release') events.push({ kind: 'correction', phase: at(), release: nameOf(String(e.payload['release'])) });
    }
    for (const r of c.records.map((x) => JSON.parse(x.text) as Rec)) {
      // A run's start: the release its request named.
      if (r.kind === 'run started') events.push({ kind: 'run-start', phase: at(), release: sent.requests.get(runId(r['run'] as LedgerRun))!.release });
      // The search's wait settled: the release of the run whose accepted submission, in this commit, settled it.
      if (r.kind === 'wait settled' && r['token'] === SEARCH) {
        const committed = c.records.map((x) => JSON.parse(x.text) as Rec).find((x) => x.kind === 'run ended' && x['outcome'] === 'committed');
        ok(committed !== undefined, 'the wait is settled by a run\'s accepted submission, in its commit');
        events.push({ kind: 'wait-settled', phase: at(), release: sent.requests.get(runId(committed['run'] as LedgerRun))!.release });
      }
    }
    // The stand-in `next` ended: the release whose stages wrote its end.
    if (c.entries.some((x) => textOf(JSON.parse(x.text) as BookEntry) === FINISHED)) {
      const by = sent.finishedBy.get(c.commit);
      ok(by !== undefined, 'the next\'s end was written by a release\'s stages');
      events.push({ kind: 'next-end', phase: at(), release: by });
    }
  }
  return { opening: lifeRelease, runs, grants: grants.map((g) => g.grant), notices, events };
}

/** Drives a case's fixture through the engine: its store built, then the observed opening under the fixture's bundle. */
async function playEvidence(f: Fixture, tamper?: Tamper): Promise<{observation:Observation;history:ReleaseHistory}> {
  const clock = new FakeClock(Date.parse(WRITTEN));
  const sent = seen();
  const store = await build(f, clock, sent);
  const bundle: Bundle = { current: idOf(f.current), release: (id) => (id === idOf(f.previous) || id === idOf(f.current) ? release : undefined) };
  const acquired=await readStatePrefix(store);
  await life(store, clock, f, bundle, sent, undefined, tamper);
  const history:ReleaseHistory={acquired,physical:store.physical,end:await readStatePrefix(store),trace:store.trace};
  checkReleaseHistory(history,f,genesis);
  return {observation:await observe(store, f, sent, f.life),history};
}
async function play(f:Fixture,tamper?:Tamper):Promise<Observation>{return (await playEvidence(f,tamper)).observation;}

/** The oracle's system under test, answered from the engine's played cases. */
async function systemOf(tamper?: Tamper): Promise<{ system: Parameters<typeof check>[0]; asked: () => number }> {
  // The oracle's `check` is synchronous: each case is driven through the engine first, and the system under test
  // answers each fixture it is given with what the engine did for that fixture.
  const played: { fixture: Fixture; observed: Observation }[] = [];
  for (const c of cases) played.push({ fixture: structuredClone(c.fixture), observed: await play(c.fixture, tamper) });
  let asked = 0;
  const system: Parameters<typeof check>[0] = (fixture) => {
    asked++;
    const p = played.find((x) => canonicalJson(x.fixture as never) === canonicalJson(fixture as never));
    ok(p !== undefined, 'the oracle asks only for fixtures the engine was given');
    return p.observed;
  };
  return { system, asked: () => asked };
}

test('M1.20d: the release-occasion oracle (M1.20o), every case, bound to openEngine on real stores', async () => {
  const { system, asked } = await systemOf();
  check(system);
  strictEqual(asked(), cases.length, 'every case checked');
});

test('M1.20d-r0-F1, control: requests naming the bundle\'s current release, their packets built under the opening\'s, are caught', async () => {
  // Only cases whose opening's release differs from the bundle's current one can show it: the begun next's (opening r1,
  // current r2).
  await rejects(systemOf('request-names-current'), /the request names the release that built its packet/);
});

test('M1.20d-r0-F1, control: a dispatcher finishing the begun next with the current release\'s stages is caught', async () => {
  const { system } = await systemOf('stages-of-current');
  throws(() => check(system), (e: unknown) => {
    const a = e as { message?: string; actual?: Observation; expected?: Observation };
    return /begun next/.test(String(a.message)) && a.actual?.events.find((x) => x.kind === 'next-end')?.release === 'r2'
      && a.expected?.events.find((x) => x.kind === 'next-end')?.release === 'r1';
  }, 'the next ended by the current release\'s stages, where the old release\'s are owed, is refused');
});

test('M1.24oz clean release-history gate rejects missing writes, premature publication and early phase 3',async()=>{
  const f=cases.find(c=>c.fixture.next)!.fixture;
  const {history}=await playEvidence(f);
  const check=(h:ReleaseHistory)=>checkReleaseHistory(h,f,genesis);
  throws(()=>check({...history,physical:history.physical.slice(0,-1)}),/P8-I1: release-occasion physical write census/);
  throws(()=>check({...history,acquired:history.physical[0]!}),/P7-I1: release-occasion acquisition differs/);
  throws(()=>check({...history,end:history.acquired}),/P8-I1: release-occasion final history differs/);
  const trace=[...history.trace],request=trace.findIndex(t=>t.startsWith('request:'));
  ok(request>0&&trace[request-1]!.startsWith('reported:'));
  [trace[request-1],trace[request]]=[trace[request]!,trace[request-1]!];
  throws(()=>check({...history,trace}),/P8-I2: release-occasion phase and request boundary census/);
  const early=history.trace.filter(t=>t!=='phase:3');
  early.splice(early.indexOf('phase:2')+1,0,'phase:3');
  throws(()=>check({...history,trace:early}),/P8-I2: release-occasion phase and request boundary census/);
  const changed=history.physical.map((p,i)=>i===1?history.physical[0]!:p);
  throws(()=>check({...history,physical:changed}),/P7-I1: release-occasion physical history differs/);
});


/** Fault at the store port, not a process kill or physical power-loss test.
 * The next life has a fresh writer, desk, views, loop and release opening. */
async function playPhase3Fault(f:Fixture,fault:Phase3Cut,wrongBoundary=false):Promise<Phase3FaultHistory>{
  return playFault(f,fault,phase3FaultScript(f,genesis,fault),h=>checkPhase3FaultHistory(h,f,genesis,fault),wrongBoundary);
}
async function playPhase2Fault(f:Fixture,fault:Phase2Cut,wrongBoundary=false):Promise<Phase3FaultHistory>{
  return playFault(f,fault,phase2FaultScript(f,genesis,fault),h=>checkPhase2FaultHistory(h,f,genesis,fault),wrongBoundary);
}
async function playOpeningFault(f:Fixture,fault:OpeningCut,wrongBoundary=false):Promise<Phase3FaultHistory>{
  return playFault(f,fault,openingFaultScript(f,genesis,fault),h=>checkOpeningFaultHistory(h,f,genesis,fault),wrongBoundary);
}
async function playFault(f:Fixture,fault:OpeningCut,plan:Phase3FaultHistory & {readonly cutAt:number},checkHistory:(h:Phase3FaultHistory)=>void,wrongBoundary=false,tamper?:Tamper):Promise<Phase3FaultHistory>{
  const clock=new FakeClock(Date.parse(WRITTEN)), sent=seen();
  const store=await build(f,clock,sent);
  const bundle:Bundle={current:idOf(f.current),release:id=>(id===idOf(f.previous)||id===idOf(f.current)?release:undefined)};
  const acquired=await readStatePrefix(store);
  store.cut={commit:plan.cutAt+(wrongBoundary?1:0),present:fault.present};
  await rejects(life(store,clock,f,bundle,sent,undefined,tamper),(error:unknown)=>error instanceof WriterKilled);
  await settle();
  const cut=await readStatePrefix(store),trace=[...store.trace,'cut'];
  clock.advance(fault.downtimeMs);
  clock.advance(fault.clockStepMs);
  const reacquired=await readStatePrefix(store);
  await life(store,clock,f,bundle,sent,undefined,tamper);
  const packets=[...sent.requests].filter(([id])=>(JSON.parse(id) as [string,number,number,number])[3]>=f.life)
    .map(([id,p])=>({id,...p}));
  const history:Phase3FaultHistory={acquired,cut,reacquired,physical:store.physical,attempted:store.attempted,
    trace:[...trace,...store.trace],packets,end:await readStatePrefix(store)};
  checkHistory(history);
  checkStageWriteReleases(store.stageWrites,f,plan.attempted);
  return history;
}
const transition=cases.find(c=>c.fixture.current==='r2'&&!c.fixture.next&&c.fixture.grants.length>0)!.fixture;
for(const target of ['correction','run-start'] as const)for(const present of [false,true])for(const [downtimeMs,clockStepMs] of [[0,0],[30000,0],[120000,0],[30000,-60000]] as const){
  const fault:Phase3Cut={target,present,downtimeMs,clockStepMs};
  test('M1.24oza phase-3 '+target+' '+(present?'present':'absent')+' down '+downtimeMs+' step '+clockStepMs,
    async()=>{await playPhase3Fault(transition,fault);});
}
test('M1.24oza wrong actual phase-3 cut is not accepted as the scheduled cut',async()=>{
  await rejects(playPhase3Fault(transition,{target:'correction',present:false,downtimeMs:30000,clockStepMs:0},true),
    /P8-I1: phase-3 cut durable prefix differs/);
});
test('M1.24oza phase-3 history rejects an early request, changed recovery clock and missing attempted write',async()=>{
  const fault:Phase3Cut={target:'run-start',present:true,downtimeMs:30000,clockStepMs:-60000};
  const history=await playPhase3Fault(transition,fault);
  const check=(h:Phase3FaultHistory)=>checkPhase3FaultHistory(h,transition,genesis,fault);
  const trace=[...history.trace];
  trace.splice(trace.indexOf('cut'),0,'request:unreported');
  throws(()=>check({...history,trace}),/P8-I2: phase-3 physical\/report\/request boundary census/);
  throws(()=>check({...history,packets:[]}),/P8-I1: phase-3 request publication/);
  throws(()=>check({...history,attempted:history.attempted.slice(0,-1)}),/P8-I2: phase-3 attempted commit census/);
  throws(()=>checkPhase3FaultHistory(history,transition,genesis,{...fault,clockStepMs:0}),/P8-I2: phase-3 attempted commit census/);
});

// M1.24ozb: administrative opening cuts, all five release fixtures. The
// begun-next case is a staged dependency shim, not the M3 procedure.
for(const c of cases)for(const present of [false,true])for(const downtimeMs of [0,30000]){
  const fault:OpeningCut={present,downtimeMs,clockStepMs:0};
  test('M1.24ozb opening '+(present?'present':'absent')+' down '+downtimeMs+': '+c.name,
    async()=>{await playOpeningFault(c.fixture,fault);});
}
test('M1.24ozb wrong actual opening cut is caught',async()=>{
  await rejects(playOpeningFault(transition,{present:false,downtimeMs:0,clockStepMs:0},true),
    /P8-I1: opening cut durable prefix differs/);
});
test('M1.24ozb opening history requires exactly one interruption and the successor life and packet',async()=>{
  const f=cases.find(c=>c.fixture.next)!.fixture;
  const fault:OpeningCut={present:true,downtimeMs:30000,clockStepMs:0};
  const h=await playOpeningFault(f,fault);
  const check=(a:Phase3FaultHistory)=>checkOpeningFaultHistory(a,f,genesis,fault);
  const trace=[...h.trace];trace.splice(trace.indexOf('cut'),0,'phase:2');
  throws(()=>check({...h,trace}),/P8-I2: opening physical\/report\/request boundary census/);
  throws(()=>check({...h,packets:h.packets.map(p=>({...p,release:f.current}))}),/P8-I1: opening request publication/);
  throws(()=>checkOpeningFaultHistory(h,f,genesis,{...fault,present:false}),/P8-I1: opening cut durable prefix/);
  throws(()=>checkOpeningFaultHistory(h,f,genesis,{...fault,downtimeMs:0}),/P8-I2: opening attempted commit census/);
});

// M1.24ozc: the release of begun mechanical work survives a cut until its
// end is durable. The finding settles its wait and ends its run atomically.
const begunSearch=cases.find(c=>c.fixture.next)!.fixture;
for(const target of ['run-start','finding','next-end'] as const)for(const present of [false,true])for(const [downtimeMs,clockStepMs] of [[0,0],[30000,0],[30000,-60000]] as const){
  const fault:Phase2Cut={target,present,downtimeMs,clockStepMs};
  test('M1.24ozc phase-2 '+target+' '+(present?'present':'absent')+' down '+downtimeMs+' step '+clockStepMs,
    async()=>{await playPhase2Fault(begunSearch,fault);});
}
test('M1.24ozc wrong actual phase-2 cut is rejected',async()=>{
  await rejects(playPhase2Fault(begunSearch,{target:'run-start',present:false,downtimeMs:0,clockStepMs:0},true),
    /P8-I1: phase-2 cut durable prefix differs/);
});
test('M1.24ozc phase-2 history detects replay of a durable finding or early release',async()=>{
  const fault:Phase2Cut={target:'finding',present:true,downtimeMs:30000,clockStepMs:0};
  const h=await playPhase2Fault(begunSearch,fault);
  const check=(a:Phase3FaultHistory)=>checkPhase2FaultHistory(a,begunSearch,genesis,fault);
  throws(()=>check({...h,attempted:[...h.attempted,h.attempted.find(c=>c.records.some(r=>JSON.parse(r.text).kind==='wait settled'))!]}),/P8-I2: phase-2 attempted commit census/);
  throws(()=>check({...h,packets:h.packets.map(p=>({...p,release:begunSearch.current}))}),/P8-I1: phase-2 request publication/);
  throws(()=>checkPhase2FaultHistory(h,begunSearch,genesis,{...fault,present:false}),/P8-I1: phase-2 cut durable prefix/);
});

// M1.24ozd: two independently prescribed opening kills, not two separately
// reset single-kill histories. Observe every acquisition and every attempt.
async function playRepeatedOpening(f:Fixture,fault:RepeatedOpeningCut,wrongSecond=false,hideWrongTarget=false):Promise<RepeatedOpeningHistory>{
  const clock=new FakeClock(Date.parse(WRITTEN)),sent=seen(),store=await build(f,clock,sent);
  const bundle:Bundle={current:idOf(f.current),release:id=>(id===idOf(f.previous)||id===idOf(f.current)?release:undefined)};
  const plan=repeatedOpeningScript(f,genesis,fault),acquired=await readStatePrefix(store);
  const cuts:OpeningCutPoint[]=[],trace:string[]=[];
  for(const [i,scheduled] of fault.openings.entries()){
    const cutAt=plan.cuts[i]!.cutAt+(i===1&&wrongSecond?1:0);
    store.cut={commit:cutAt,present:scheduled.present};
    await rejects(life(store,clock,f,bundle,sent),(error:unknown)=>error instanceof WriterKilled);
    await settle();
    const cut=await readStatePrefix(store);
    trace.push(...store.trace,'cut');
    clock.advance(scheduled.downtimeMs);clock.advance(scheduled.clockStepMs);
    cuts.push({cutAt:hideWrongTarget?plan.cuts[i]!.cutAt:cutAt,cut,reacquired:await readStatePrefix(store)});
  }
  await life(store,clock,f,bundle,sent);
  trace.push(...store.trace);
  const packets=[...sent.requests].filter(([id])=>(JSON.parse(id) as [string,number,number,number])[3]>=f.life)
    .map(([id,p])=>({id,...p}));
  const history:RepeatedOpeningHistory={acquired,cuts,trace,packets,physical:store.physical,attempted:store.attempted,end:await readStatePrefix(store)};
  checkRepeatedOpeningHistory(history,f,genesis,fault);
  checkStageWriteReleases(store.stageWrites,f,plan.attempted);
  return history;
}
for(const c of cases)for(const first of [false,true])for(const second of [false,true])for(const moving of [false,true]){
  const fault:RepeatedOpeningCut={openings:[
    {present:first,downtimeMs:moving?30000:0,clockStepMs:0},
    {present:second,downtimeMs:moving?30000:0,clockStepMs:moving?-60000:0},
  ]};
  test('M1.24ozd double opening '+Number(first)+Number(second)+' moving '+moving+': '+c.name,
    async()=>{await playRepeatedOpening(c.fixture,fault);});
}
test('M1.24ozd wrong actual second opening cut is rejected',async()=>{
  await rejects(playRepeatedOpening(transition,{openings:[
    {present:true,downtimeMs:0,clockStepMs:0},{present:false,downtimeMs:0,clockStepMs:0},
  ]},true),/P8-I2: repeated opening attempted cut differs at 1/);
});
test('M1.24ozd repeated opening rejects omitted or changed intermediate evidence',async()=>{
  const fault:RepeatedOpeningCut={openings:[
    {present:true,downtimeMs:30000,clockStepMs:0},{present:true,downtimeMs:30000,clockStepMs:-60000},
  ]};
  const h=await playRepeatedOpening(transition,fault);
  const check=(a:RepeatedOpeningHistory)=>checkRepeatedOpeningHistory(a,transition,genesis,fault);
  throws(()=>check({...h,cuts:h.cuts.slice(1)}),/P8-I2: repeated opening cut census/);
  throws(()=>check({...h,cuts:[h.cuts[0]!,{...h.cuts[1]!,reacquired:h.cuts[0]!.cut}]}),/P7-I1: repeated opening reacquisition differs at 1/);
  throws(()=>check({...h,attempted:h.attempted.slice(0,-1)}),/P8-I2: repeated opening attempted commit census/);
  const trace=[...h.trace];trace.splice(trace.indexOf('cut'),0,'phase:2');
  throws(()=>check({...h,trace}),/P8-I2: repeated opening physical\/report\/request boundary census/);
});

async function playKnownFailure(f:Fixture,target:Phase2Cut['target'],wrongBoundary=false):Promise<KnownFailureHistory>{
  const clock=new FakeClock(Date.parse(WRITTEN)),sent=seen(),store=await build(f,clock,sent);
  const bundle:Bundle={current:idOf(f.current),release:id=>(id===idOf(f.previous)||id===idOf(f.current)?release:undefined)};
  const plan=knownFailureScript(f,genesis,target),acquired=await readStatePrefix(store);
  store.cut={commit:plan.cutAt+(wrongBoundary?1:0),present:false,known:true};
  // Exactly one call, no catch-and-reopen in the test driver.
  let invocations=0;
  invocations++;await life(store,clock,f,bundle,sent);
  ok(store.knownCut!==undefined&&store.knownReacquired!==undefined&&store.knownPreOpening!==undefined&&store.knownReads!==undefined,
    'known failure, whole successor acquisition and pre-hand-in prefix observed');
  const packets=[...sent.requests].filter(([id])=>(JSON.parse(id) as [string,number,number,number])[3]>=f.life)
    .map(([id,p])=>({id,...p}));
  const history:KnownFailureHistory={acquired,cut:store.knownCut,reacquired:store.knownReacquired,acquisition:store.knownReads,preOpening:store.knownPreOpening,attempted:store.attempted,
    physical:store.physical,trace:store.trace,packets,end:await readStatePrefix(store),invocations,kills:store.kills,failedReports:store.failedReports};
  checkKnownFailureHistory(history,f,genesis,target);
  checkStageWriteReleases(store.stageWrites,f,plan.attempted);
  return history;
}
for(const target of ['run-start','finding','next-end'] as const){
  test('M1.24oze known phase-2 failure '+target+' reopens in one invocation',async()=>{await playKnownFailure(begunSearch,target);});
}
test('M1.24oze known failure rejects wrong actual cut and missing restart evidence',async()=>{
  await rejects(playKnownFailure(begunSearch,'run-start',true),/P8-I1: known failure cut durable prefix differs/);
  const h=await playKnownFailure(begunSearch,'finding');
  const check=(a:KnownFailureHistory)=>checkKnownFailureHistory(a,begunSearch,genesis,'finding');
  throws(()=>check({...h,invocations:2}),/P8-I2: known failure must reopen inside one invocation/);
  throws(()=>check({...h,kills:1}),/P8-I2: known failure must not kill/);
  throws(()=>check({...h,failedReports:0}),/P8-I2: known failure report census/);
  throws(()=>check({...h,reacquired:h.acquired}),/P7-I1: known failure reacquisition differs/);
  throws(()=>check({...h,preOpening:h.acquired}),/P7-I1: known failure pre-opening prefix differs/);
});
async function playOpeningNotices(f:Fixture,fault?:OpeningCut):Promise<readonly OpeningNoticeObservation[]>{
  const clock=new FakeClock(Date.parse(WRITTEN)),sent=seen(),store=await build(f,clock,sent);
  const bundle:Bundle={current:idOf(f.current),release:id=>(id===idOf(f.previous)||id===idOf(f.current)?release:undefined)};
  const acquired=await readStatePrefix(store);store.observeNotices=true;
  // The report is still presented on recovery even after a present but
  // unreported opening; the actual engine must deduplicate its identity.
  store.pendingTail=fault?.tailReport;
  if(fault===undefined){
    await life(store,clock,f,bundle,sent);
    checkReleaseHistory({acquired,physical:store.physical,end:await readStatePrefix(store),trace:store.trace},f,genesis);
  }else{
    store.cut={commit:openingFaultScript(f,genesis,fault).cutAt,present:fault.present};
    await rejects(life(store,clock,f,bundle,sent),(error:unknown)=>error instanceof WriterKilled);
    await settle();
    const cut=await readStatePrefix(store);
    store.noticeTracePrefix=[...store.trace,'cut'];
    clock.advance(fault.downtimeMs);clock.advance(fault.clockStepMs);
    const reacquired=await readStatePrefix(store);
    await life(store,clock,f,bundle,sent);
    const packets=[...sent.requests].filter(([id])=>(JSON.parse(id) as [string,number,number,number])[3]>=f.life).map(([id,p])=>({id,...p}));
    checkOpeningFaultHistory({acquired,cut,reacquired,physical:store.physical,attempted:store.attempted,
      trace:[...store.noticeTracePrefix,...store.trace],packets,end:await readStatePrefix(store)},f,genesis,fault);
  }
  checkOpeningNoticeSends(store.noticeSends,f,genesis,fault);
  return store.noticeSends;
}
for(const c of cases.filter(c=>c.fixture.notices.length===1)){
  test('M1.24oze outstanding notice clean opening: '+c.name,async()=>{await playOpeningNotices(c.fixture);});
  for(const present of [false,true]){
    test('M1.24oze outstanding notice opening cut '+Number(present)+': '+c.name,
      async()=>{await playOpeningNotices(c.fixture,{present,downtimeMs:30000,clockStepMs:0});});
  }
}
test('M1.24oze opening notice rejects wrong payload, early/late send and missing or duplicate send',async()=>{
  const h=await playOpeningNotices(transition),sent=h[0]!;
  const check=(a:readonly OpeningNoticeObservation[])=>checkOpeningNoticeSends(a,transition,genesis);
  throws(()=>check([]),/P8-I1: opening notice send census/);
  throws(()=>check([sent,sent]),/P8-I1: opening notice send census/);
  throws(()=>check([{...sent,raised:{}}]),/P8-I1: opening notice payload/);
  throws(()=>check([{...sent,before:sent.before.filter(mark=>!mark.startsWith('reported:'))}]),/P8-I1: opening notice send boundary/);
  throws(()=>check([{...sent,before:[...sent.before,'phase:3']}]),/P8-I1: opening notice send boundary/);
  throws(()=>check([{...sent,now:sent.now+1}]),/P8-I1: opening notice send time/);
});

// The wrong injected cut must also fail on observed bytes with its echoed
// target hidden (M1.24ozd-r0-N1).
test('M1.24oze repeated opening wrong second cut fails on observed prefix',async()=>{
  await rejects(playRepeatedOpening(transition,{openings:[
    {present:true,downtimeMs:0,clockStepMs:0},{present:false,downtimeMs:0,clockStepMs:0},
  ]},true,true),/P8-I1: repeated opening cut durable prefix differs at 1/);
});

// M1.24ozf: the old run's deadline may pass while the engine is down,
// but only a *durable* failure counts (§7, R9). Do not run these focused
// quiescent fixtures through the begun-search shim after its wait expires.
// The exact reference scripts already calculate the fresh deadline from
// the prescribed recovery clock; they compare every physical commit.
const quiescent=cases.filter(c=>!c.fixture.next);
for(const c of quiescent)for(const present of [false,true])
  for(const [downtimeMs,clockStepMs] of [[120000,0],[30000,60000],[120000,60000],[299999,0],[300000,0],[300001,0]] as const){
    test('M1.24ozf opening clock '+Number(present)+' down '+downtimeMs+' step '+clockStepMs+': '+c.name,
      async()=>{await playOpeningFault(c.fixture,{present,downtimeMs,clockStepMs});});
  }

// A distinct nonzero sum across two cuts makes the final deadline
// distinguishable from both the clean clock and either individual step.
for(const c of quiescent)for(const first of [false,true])for(const second of [false,true]){
  const fault:RepeatedOpeningCut={openings:[
    {present:first,downtimeMs:120000,clockStepMs:60000},
    {present:second,downtimeMs:120000,clockStepMs:60000},
  ]};
  test('M1.24ozf double opening crosses old deadline '+Number(first)+Number(second)+': '+c.name,
    async()=>{await playRepeatedOpening(c.fixture,fault);});
}

// Exercise the other changed-release fixtures too, rather than only the
// original authorised finding with distinct packet bytes.
for(const c of quiescent.filter(c=>c.fixture.current!==c.fixture.previous))
  for(const target of ['correction','run-start'] as const)for(const present of [false,true])
    for(const [downtimeMs,clockStepMs] of [[120000,60000],[300001,0]] as const){
      test('M1.24ozf phase-3 clock '+target+' '+Number(present)+' down '+downtimeMs+' step '+clockStepMs+': '+c.name,
        async()=>{await playPhase3Fault(c.fixture,{target,present,downtimeMs,clockStepMs});});
    }

test('M1.24ozf wrong recovery clock is rejected on actual attempted and durable bytes',async()=>{
  const actual:OpeningCut={present:true,downtimeMs:300001,clockStepMs:0};
  const expected:OpeningCut={...actual,downtimeMs:299999};
  // A deliberately wrong clock is actually fed to the live engine;
  // the cut's expected clock is fixed before the run.
  await rejects(playFault(transition,actual,openingFaultScript(transition,genesis,expected),
    h=>checkOpeningFaultHistory(h,transition,genesis,expected)),/P8-I2: opening attempted commit census differs/);
  const h=await playOpeningFault(transition,actual);
  throws(()=>checkOpeningFaultHistory({...h,reacquired:h.end},transition,genesis,actual),
    /P7-I1: opening reacquisition differs/);
});

// M1.24ozh: distinguish the actual successor's complete acquisition from
// a packet read or backing-state audit that happens to read its head.
test('M1.24ozh a stray head/packet read and audit do not count as a successor opening',async()=>{
  const f=begunSearch,clock=new FakeClock(Date.parse(WRITTEN)),sent=seen(),store=await build(f,clock,sent);
  store.knownCut=await store.snapshot();
  const head=await store.head();
  await store.commits(1,head.commit);
  await readStatePrefix(store);
  deepStrictEqual([store.knownReacquired,store.knownReads],[undefined,undefined]);
  const bundle:Bundle={current:idOf(f.current),release:id=>(id===idOf(f.previous)||id===idOf(f.current)?release:undefined)};
  await life(store,clock,f,bundle,sent);
  deepStrictEqual(store.knownReacquired,store.knownCut);
  deepStrictEqual(store.knownReads?.map(r=>r.kind),['genesis','head','commits','tails']);
  deepStrictEqual(store.knownPreOpening,store.knownCut);
});
test('M1.24ozh known-failure acquisition census rejects missing, reordered or false reads',async()=>{
  const h=await playKnownFailure(begunSearch,'finding');
  const check=(a:KnownFailureHistory)=>checkKnownFailureHistory(a,begunSearch,genesis,'finding');
  const reads=h.acquisition;
  throws(()=>check({...h,acquisition:reads.slice(0,-1)}),/known failure whole acquisition reads differ/);
  throws(()=>check({...h,acquisition:[reads[1]!,reads[0]!,...reads.slice(2)]}),/known failure whole acquisition reads differ/);
  throws(()=>check({...h,acquisition:reads.map(r=>r.kind==='commits'?{...r,to:r.to-1}:r)}),/known failure whole acquisition reads differ/);
  throws(()=>check({...h,acquisition:reads.map(r=>r.kind==='head'?{...r,value:{...r.value,commit:r.value.commit+1}}:r)}),/known failure whole acquisition reads differ/);
});

// Cross the wait deadline during the first life with a real running
// dependency, then reopen under the new release. The old run survives
// the wait as independent work and is interrupted/restarted only at
// the next opening. No real M3 procedure or M2 renderer is claimed.
async function playDeadlineRelease(schedule:DeadlineReleaseSchedule,actual:DeadlineReleaseSchedule=schedule,f:Fixture=begunSearch,wrongFreshStage=false):Promise<DeadlineReleaseHistory & {readonly noticeSends:readonly OpeningNoticeObservation[]}>{
  const clock=new FakeClock(Date.parse(WRITTEN)),sent=seen(),store=await build(f,clock,sent);
  const base=Date.parse(WRITTEN)+f.runs.filter(r=>r.end==='failed'&&r.why==='timed out').length*300000;
  const bundle:Bundle={current:idOf(f.current),release:id=>(id===idOf(f.previous)||id===idOf(f.current)?release:undefined)};
  const acquired=await store.snapshot();
  store.timingClock=()=>clock.now();store.observeNotices=true;store.observeDeadlineAcquisitions=true;
  store.pendingTail=actual.tailReport;
  await clock.disarm();clock.set(base+actual.first);
  await life(store,clock,f,bundle,sent,undefined,undefined,true);
  const firstEnd=await store.snapshot(),firstTrace=[...store.trace];
  // The store may forget the report only after its opening is durable.
  store.pendingTail=undefined;
  store.noticeTracePrefix=firstTrace;
  await clock.disarm();clock.set(base+actual.second);
  const reacquired=await store.snapshot();
  await life(store,clock,f,bundle,sent,actual.third===undefined?undefined:async(l)=>{
    // M3's fresh step trigger is synthetic, but the actual writer
    // persists it in the life that already adopted the new release.
    await l.write({entries:[shown(BEGUN)]});
  });
  const trace=[...firstTrace,...store.trace];
  if(actual.third!==undefined){
    store.noticeTracePrefix=[...trace];
    await clock.disarm();clock.set(base+actual.third);
    await life(store,clock,f,bundle,sent,undefined,wrongFreshStage?'stages-of-previous':undefined,true);
    trace.push(...store.trace);
  }
  const packets=[...sent.requests].filter(([id])=>(JSON.parse(id) as [string,number,number,number])[3]>=f.life)
    .map(([id,p])=>({id,...p}));
  const history:DeadlineReleaseHistory={acquired,firstEnd,reacquired,acquisitions:store.deadlineAcquisitions,physical:store.physical,attempted:store.attempted,
    trace,packets,timing:store.timing,early:store.early,end:await store.snapshot(),
    stageRelease:[...sent.finishedBy].map(([commit,release])=>({commit,release})),stageWrites:store.stageWrites};
  checkDeadlineReleaseHistory(history,f,genesis,schedule);
  checkDeadlineNoticeSends(store.noticeSends,f,genesis,schedule);
  return {...history,noticeSends:store.noticeSends};
}
for(const [first,second] of [[0,60000],[0,90000],[30000,210000],[89999,90001],[30000,120000],[89999,300001]] as const){
  test('M1.24ozh dependent run crosses search deadline then new release '+first+'/'+second,async()=>{
    await playDeadlineRelease({first,second});
  });
}
test('M1.24ozh dependent run deadline release rejects wrong clock, missing time, premature stage release and prefix',async()=>{
  const schedule={first:30000,second:210000};
  await rejects(playDeadlineRelease(schedule,{...schedule,second:210001}),/deadline release (attempted commit census|actual hand-in times) differs/);
  const h=await playDeadlineRelease(schedule),check=(actual:DeadlineReleaseHistory)=>checkDeadlineReleaseHistory(actual,begunSearch,genesis,schedule);
  throws(()=>check({...h,timing:h.timing.slice(0,-1)}),/deadline release actual hand-in times differ/);
  throws(()=>check({...h,stageRelease:h.stageRelease.map(s=>({...s,release:begunSearch.current}))}),/deadline release stages used wrong release/);
  throws(()=>check({...h,early:h.early.slice(1)}),/deadline release pre-deadline prefixes differ/);
  throws(()=>check({...h,reacquired:h.end}),/deadline release successor acquisition differs/);
});


// M1.24ozi: completed failures and a durable authorisation must survive
// the wait's expiration, interruption and new-release packet rebuild.
// The earlier notice timer is deliberately present in the granted fixture.
const failedDependency:Fixture={...transition,next:true,grants:[],notices:[],
  runs:[transition.runs[0]!,{...transition.runs.at(-1)!,number:2,grant:null}]};
const grantedDependency:Fixture={...transition,next:true};
for(const [name,f] of [['one completed failure',failedDependency],['two failures and grant',grantedDependency]] as const)
  for(const [first,second] of [[0,60000],[29998,90001],[30001,210000],[89999,300001]] as const){
    test('M1.24ozi deadline release '+name+' '+first+'/'+second,async()=>{
      await playDeadlineRelease({first,second},undefined,f);
    });
  }
test('M1.24ozi wrong release on an actual lost or unreported stage hand-in is rejected',async()=>{
  for(const target of ['finding','next-end'] as const)for(const present of [false,true]){
    const fault:Phase2Cut={target,present,downtimeMs:30000,clockStepMs:0};
    const plan=phase2FaultScript(begunSearch,genesis,fault);
    await rejects(playFault(begunSearch,fault,plan,h=>checkPhase2FaultHistory(h,begunSearch,genesis,fault),false,'stages-of-current'),
      /P8-I2: attempted mechanical stage releases differ/);
  }
});
test('M1.24ozi stage hand-in census rejects lost, repeated and wrong-release evidence',async()=>{
  const fault:Phase2Cut={target:'next-end',present:false,downtimeMs:0,clockStepMs:0};
  const plan=phase2FaultScript(begunSearch,genesis,fault);
  const h=await playPhase2Fault(begunSearch,fault);
  // Expectations use the script, not the live attempted bytes.
  deepStrictEqual(h.attempted,plan.attempted);
  const want:StageWrite[]=[{commit:plan.cutAt-1,stage:'finding',release:begunSearch.previous},
    {commit:plan.cutAt,stage:'end',release:begunSearch.previous},
    {commit:plan.cutAt+1,stage:'end',release:begunSearch.previous}];
  checkStageWriteReleases(want,begunSearch,plan.attempted);
  throws(()=>checkStageWriteReleases(want.slice(0,-1),begunSearch,plan.attempted),/attempted mechanical stage releases differ/);
  throws(()=>checkStageWriteReleases([...want,want[0]!],begunSearch,plan.attempted),/attempted mechanical stage releases differ/);
  throws(()=>checkStageWriteReleases(want.map(w=>({...w,release:begunSearch.current})),begunSearch,plan.attempted),/attempted mechanical stage releases differ/);
});


test('M1.24ozi deadline notice oracle rejects missing resend, alien identity, early or unreported send',async()=>{
  const f=grantedDependency,schedule={first:0,second:120000};
  const h=await playDeadlineRelease(schedule,undefined,f),ns=h.noticeSends;
  const check=(a:readonly OpeningNoticeObservation[])=>checkDeadlineNoticeSends(a,f,genesis,schedule);
  strictEqual(ns.length,3);
  throws(()=>check([ns[0]!,ns[2]!]),/deadline notice send census/);
  throws(()=>check([{...ns[0]!,raised:{}},...ns.slice(1)]),/deadline notice identity/);
  throws(()=>check([ns[0]!,{...ns[1]!,now:ns[1]!.now-1},ns[2]!]),/deadline notice send time/);
  throws(()=>check([{...ns[0]!,physical:h.acquired},...ns.slice(1)]),/deadline notice send durable boundary/);
  const before=ns[0]!.before,last=before.findLastIndex(t=>t.startsWith('reported:'));
  ok(last>=0);
  // A truncated genuine prefix lacks the last durable report; a substituted
  // marker instead falsifies the trace itself.
  throws(()=>check([{...ns[0]!,before:before.slice(0,last)},...ns.slice(1)]),/deadline notice prior report/);
  throws(()=>check([{...ns[0]!,before:['not-acquire',...before.slice(1)]},...ns.slice(1)]),/deadline notice trace prefix/);
  throws(()=>check([ns[0]!,ns[1]!,{...ns[2]!,physical:h.end}]),/deadline notice send durable boundary/);
});


// A real writer/loop/store-port cut of the deadline-driven end. The
// backing store survives; this is not an OS process kill or a real M3 next.
async function playDeadlineEndCut(s:DeadlineEndCutSchedule,actual:DeadlineEndCutSchedule=s,wrongCut=false,f:Fixture=begunSearch):Promise<DeadlineEndCutHistory & {readonly noticeSends:readonly OpeningNoticeObservation[]}>{
  const clock=new FakeClock(Date.parse(WRITTEN)),sent=seen(),store=await build(f,clock,sent);
  const base=Date.parse(WRITTEN)+f.runs.filter(r=>r.end==='failed'&&r.why==='timed out').length*300000;
  const bundle:Bundle={current:idOf(f.current),release:id=>(id===idOf(f.previous)||id===idOf(f.current)?release:undefined)};
  const acquired=await store.snapshot(),plan=deadlineEndCutScript(f,genesis,s);
  store.timingClock=()=>clock.now();store.observeDeadlineAcquisitions=true;store.observeNotices=true;
  store.cut={commit:plan.cutAt-(wrongCut?1:0),present:actual.present};
  await clock.disarm();clock.set(base+actual.first);
  await rejects(life(store,clock,f,bundle,sent,undefined,undefined,true),(error:unknown)=>error instanceof WriterKilled);
  await settle();
  const cut=await store.snapshot(),trace=[...store.trace,'cut'];
  store.noticeTracePrefix=[...trace];
  await clock.disarm();clock.set(base+actual.recovery);
  const reacquired=await store.snapshot();
  await life(store,clock,f,bundle,sent,undefined,undefined,true);
  trace.push(...store.trace);
  let intermediate:PhysicalStatePrefix|undefined;
  if(!actual.present||actual.target==='settlement'){
    intermediate=await store.snapshot();
    store.noticeTracePrefix=[...trace];
    await clock.disarm();clock.set(base+actual.third);
    await life(store,clock,f,bundle,sent);
    trace.push(...store.trace);
  }
  const packets=[...sent.requests].filter(([id])=>(JSON.parse(id) as [string,number,number,number])[3]>=f.life)
    .map(([id,p])=>({id,...p}));
  const history:DeadlineEndCutHistory={acquired,cut,reacquired,acquisitions:store.deadlineAcquisitions,physical:store.physical,attempted:store.attempted,
    trace,packets,timing:store.timing,early:store.early,end:await store.snapshot(),stageWrites:store.stageWrites,
    stageRelease:[...sent.finishedBy].map(([commit,release])=>({commit,release})),...(intermediate===undefined?{}:{intermediate})};
  checkDeadlineEndCutHistory(history,f,genesis,s);
  checkDeadlineEndCutNoticeSends(store.noticeSends,f,genesis,s);
  return {...history,noticeSends:store.noticeSends};
}
for(const present of [false,true])for(const [first,recovery,third] of [
  [0,89999,60000],[30000,90000,120000],[89999,90001,90002],[0,300001,60001],
] as const){
  test('M1.24ozi deadline end cut '+Number(present)+' '+first+'/'+recovery+'/'+third,async()=>{
    await playDeadlineEndCut({first,recovery,third,present});
  });
}
test('M1.24ozi deadline end cut rejects wrong actual boundary, recovery clock and missing stage attempt',async()=>{
  const s={first:30000,recovery:89999,third:210000,present:false};
  const present={...s,present:true};
  await rejects(playDeadlineEndCut(present,present,true),/deadline end cut durable prefix differs/);
  // The wrong clock already changes the intermediate retry's durable deadline.
  await rejects(playDeadlineEndCut(s,{...s,recovery:89998}),/deadline end cut intermediate life differs/);
  const h=await playDeadlineEndCut(s),check=(a:DeadlineEndCutHistory)=>checkDeadlineEndCutHistory(a,begunSearch,genesis,s);
  throws(()=>check({...h,stageWrites:h.stageWrites.slice(1)}),/attempted mechanical stage releases differ/);
  throws(()=>check({...h,stageRelease:[{commit:h.stageWrites[0]!.commit,release:begunSearch.previous}]}),/reported stage releases differ/);
  throws(()=>check({...h,intermediate:h.cut}),/deadline end cut intermediate life differs/);
  throws(()=>check({...h,timing:h.timing.slice(0,-1)}),/deadline end cut actual hand-in times differ/);
});

// M1.24ozj: Part 8 §§8–9, 30. The outstanding notice's raising
// position precedes the wait's. At an equal operational due time the
// real writer must resend first; one millisecond either side exercises
// the eligibility boundary rather than merely the same timer ordering.
for(const first of [29999,30000,30001])for(const second of [89999,90000,210000]){
  test('M1.24ozj dependent notice/settlement deadline tie '+first+'/'+second,async()=>{
    await playDeadlineRelease({first,second},undefined,grantedDependency);
  });
}
test('M1.24ozj a resend after the tied settlement or without its report is rejected',async()=>{
  const f=grantedDependency,schedule={first:30000,second:210000};
  const h=await playDeadlineRelease(schedule,undefined,f),ns=h.noticeSends;
  const check=(a:readonly OpeningNoticeObservation[])=>checkDeadlineNoticeSends(a,f,genesis,schedule);
  strictEqual(ns.length,3);
  const settlement=h.physical[h.firstEnd.head.commit-2]!;
  const reported=h.trace.indexOf('reported:'+settlement.head.commit+':2');
  ok(reported>=0);
  // This observation would be internally consistent (correct bytes, time
  // and trace) but puts the actual resend after the later-position timer.
  throws(()=>check([ns[0]!,{...ns[1]!,physical:settlement,before:h.trace.slice(0,reported+1)},ns[2]!]),
    /deadline notice send durable boundary/);
  throws(()=>check([ns[0]!,ns[2]!]),/deadline notice send census/);
  const before=ns[1]!.before,last=before.findLastIndex(x=>x.startsWith('reported:'));
  ok(last>=0);
  throws(()=>check([ns[0]!,{...ns[1]!,before:before.slice(0,last)},ns[2]!]),/deadline notice prior report/);
});

// M1.24ozj: the wait settlement, not the synthetic end, is the cut.
// A lost settlement is retried at its original deadline, with the old
// release's dependency still owed; a present one is never repeated.
for(const present of [false,true])for(const [first,recovery,third] of [
  [0,30000,60000],[30000,89999,90000],[89999,0,90001],[0,60000,300001],
] as const){
  test('M1.24ozj deadline settlement cut '+Number(present)+' '+first+'/'+recovery+'/'+third,async()=>{
    await playDeadlineEndCut({first,recovery,third,present,target:'settlement'});
  });
}
for(const recovery of [90000,90001,300001]){
  test('M1.24ozj durable deadline settlement recovered after deadline '+recovery,async()=>{
    await playDeadlineEndCut({first:30000,recovery,third:60000,present:true,target:'settlement'});
  });
}
test('M1.24ozj settlement cut rejects wrong actual durability, hand-in and pre-deadline census',async()=>{
  const s={first:30000,recovery:89999,third:120000,present:false,target:'settlement'} as const;
  await rejects(playDeadlineEndCut(s,{...s,present:true}),/deadline end cut durable prefix differs/);
  const h=await playDeadlineEndCut(s),check=(a:DeadlineEndCutHistory)=>checkDeadlineEndCutHistory(a,begunSearch,genesis,s);
  throws(()=>check({...h,attempted:h.attempted.slice(0,-1)}),/deadline end cut attempted commit census differs/);
  throws(()=>check({...h,early:h.early.slice(0,-1)}),/deadline end cut pre-deadline prefixes differ/);
  throws(()=>check({...h,intermediate:h.cut}),/deadline end cut intermediate life differs/);
});

// M1.24ozk: the first opening is itself at or past the original wait
// deadline. The equality case takes the owed start before the timer;
// an earlier-eligible overdue timer settles first, so the begun work
// finishes before the independent retry is started in phase 3. The
// clocks are inputs, not chosen from the live book.
for(const first of [90000,90001,300001])for(const second of [60000,90000,300002]){
  test('M1.24ozk already-due opening '+first+'/'+second,async()=>{
    await playDeadlineRelease({first,second});
  });
}
// A lost settlement is not evidence that it was committed. Recover at
// or beyond the original deadline without backdating the hand-in.
for(const recovery of [90000,90001,300001])for(const third of [60000,90000,300002]){
  test('M1.24ozk lost settlement recovered already due '+recovery+'/'+third,async()=>{
    await playDeadlineEndCut({first:30000,recovery,third,present:false,target:'settlement'});
  });
}
test('M1.24ozk rejects wrong actual deadline tie or overdue recovery clock',async()=>{
  const schedule={first:90000,second:120000};
  await rejects(playDeadlineRelease(schedule,{...schedule,first:90001}),/deadline release .* differs/);
  const s={first:30000,recovery:90000,third:120000,present:false,target:'settlement'} as const;
  await rejects(playDeadlineEndCut(s,{...s,recovery:90001}),/deadline end cut intermediate life differs/);
  const h=await playDeadlineEndCut(s);
  throws(()=>checkDeadlineEndCutHistory({...h,timing:h.timing.map(w=>w.at===Date.parse(WRITTEN)+90000?{...w,at:w.at-1}:w)},begunSearch,genesis,s),/deadline end cut actual hand-in times differ/);
});

// Missing a whole acquisition, substituting backing state for the read
// returns, mixing lives or shortening the actual returned range is not
// evidence for phase 1. The three-life lost-cut control is intentionally
// at the first millisecond after the deadline.
test('M1.24ozk deadline opening acquisition requires every actual whole read and pre-opening prefix',async()=>{
  const s={first:30000,recovery:90001,third:60000,present:false,target:'settlement'} as const;
  const h=await playDeadlineEndCut(s),a=h.acquisitions;
  const check=(acquisitions:readonly DeadlineAcquisition[])=>checkDeadlineEndCutHistory({...h,acquisitions},begunSearch,genesis,s);
  strictEqual(a.length,3);
  check(a);
  throws(()=>check(a.slice(1)),/deadline whole acquisition census differs/);
  throws(()=>check([a[0]!,{...a[1]!,reads:[]},a[2]!]),/deadline whole acquisition census differs/);
  throws(()=>check([a[0]!,{...a[1]!,reads:a[1]!.reads.map(r=>r.kind==='commits'?{...r,to:r.to-1}:r)},a[2]!]),/deadline whole acquisition census differs/);
  throws(()=>check([a[0]!,{...a[1]!,reads:a[0]!.reads},a[2]!]),/deadline whole acquisition census differs/);
  throws(()=>check([a[0]!,{...a[1]!,before:a[2]!.before},a[2]!]),/deadline whole acquisition census differs/);
  throws(()=>check([a[0]!,a[2]!,a[1]!]),/deadline whole acquisition census differs/);
  throws(()=>check([...a,a[2]!]),/deadline whole acquisition census differs/);
});

// Repeat the deadline transitions with a durable earlier failure. An
// interrupted number 2 remains number 2 with its first packet cutoff;
// the earlier timeout also shifts the absolute wait clock. The no-cut
// and cut paths must not silently act as if this were the first run.
for(const first of [90000,90001,300001])for(const second of [60000,90001]){
  test('M1.24ozk prior failure already-due opening '+first+'/'+second,async()=>{
    await playDeadlineRelease({first,second},undefined,failedDependency);
  });
}
for(const target of ['settlement','end'] as const)for(const present of [false,true])
  for(const recovery of [89999,90000,90001,300001]){
    test('M1.24ozk prior failure '+target+' cut '+Number(present)+' '+recovery,async()=>{
      await playDeadlineEndCut({first:30000,recovery,third:60000,present,target},undefined,false,failedDependency);
    });
  }
test('M1.24ozk prior failure cut rejects a renumbered retry or substituted release',async()=>{
  const s={first:30000,recovery:90001,third:60000,present:false,target:'settlement'} as const;
  const f=failedDependency,h=await playDeadlineEndCut(s,undefined,false,f);
  const check=(a:DeadlineEndCutHistory)=>checkDeadlineEndCutHistory(a,f,genesis,s);
  // Packet identity/bytes are actual sends, not folded from the store.
  const renumbered=h.packets.map((p,i)=>{
    if(i!==1)return p;
    const [key,n,g,l]=JSON.parse(p.id) as [string,number,number,number];
    strictEqual(n,2);
    return {...p,id:canonicalJson([key,1,g,l])};
  });
  throws(()=>check({...h,packets:renumbered}),/deadline end cut request publication differs/);
  throws(()=>check({...h,packets:h.packets.map((p,i)=>i===1?{...p,release:f.current}:p)}),/deadline end cut request publication differs/);
});

// Retain two completed failures, the durable authorisation of number
// 3, its cutoff and the exact outstanding notice across both opening
// and write cuts. These are not fresh attempts or fresh notices.
for(const first of [90000,90001,300001])for(const second of [60000,90000,300002]){
  test('M1.24ozk granted already-due opening '+first+'/'+second,async()=>{
    await playDeadlineRelease({first,second},undefined,grantedDependency);
  });
}
for(const first of [0,30000,30001])for(const recovery of [29999,30000,30001,89999,90000,90001,300001]){
  test('M1.24ozk granted lost settlement '+first+'/'+recovery,async()=>{
    await playDeadlineEndCut({first,recovery,third:60000,present:false,target:'settlement'},undefined,false,grantedDependency);
  });
}
for(const first of [0,30000,30001])for(const recovery of [0,90000,90001,300001]){
  test('M1.24ozk granted present settlement '+first+'/'+recovery,async()=>{
    await playDeadlineEndCut({first,recovery,third:90000,present:true,target:'settlement'},undefined,false,grantedDependency);
  });
}
for(const first of [30000,30001])for(const present of [false,true])for(const recovery of [0,90000,90001,300001]){
  test('M1.24ozk granted end cut '+Number(present)+' '+first+'/'+recovery,async()=>{
    await playDeadlineEndCut({first,recovery,third:60000,present,target:'end'},undefined,false,grantedDependency);
  });
}
test('M1.24ozk granted lost settlement notice census rejects omissions, wrong clock and previous-life report',async()=>{
  const f=grantedDependency,s={first:30000,recovery:30000,third:60000,present:false,target:'settlement'} as const;
  const h=await playDeadlineEndCut(s,undefined,false,f),n=h.noticeSends;
  const check=(a:readonly OpeningNoticeObservation[])=>checkDeadlineEndCutNoticeSends(a,f,genesis,s);
  strictEqual(n.length,5);
  throws(()=>check([n[0]!,...n.slice(2)]),/deadline cut notice send census/);
  throws(()=>check([n[0]!,n[1]!,{...n[2]!,raised:{}},...n.slice(3)]),/deadline cut notice identity/);
  throws(()=>check([n[0]!,n[1]!,n[2]!,{...n[3]!,now:n[3]!.now+1},n[4]!]),/deadline cut notice send time/);
  throws(()=>check([n[0]!,n[1]!,{...n[2]!,physical:n[0]!.physical},...n.slice(3)]),/deadline cut notice durable boundary/);
  throws(()=>check([n[0]!,n[1]!,{...n[2]!,before:n[0]!.before},...n.slice(3)]),/deadline cut notice prior report/);
  const before=n[3]!.before,last=before.findLastIndex(t=>t.startsWith('reported:'));
  ok(last>=0);
  throws(()=>check([n[0]!,n[1]!,n[2]!,{...n[3]!,before:before.slice(0,last)},n[4]!]),/deadline cut notice prior report/);
});

// M1.24ozi-r0-N1: after the first begun step finishes on r1 and
// the next opening adopts r2, create a fresh synthetic begun step.
// Its actual end hand-in belongs to r2, not the fixture's first
// release. The former settled wait is no dependency of this step.
for(const first of [30000,90000,90001])for(const third of [60000,90001,300001]){
  test('M1.24ozk fresh mechanical stage uses its own opening release '+first+'/'+third,async()=>{
    await playDeadlineRelease({first,second:90000,third});
  });
}
test('M1.24ozk fresh mechanical stage rejects actual stale release dispatcher and false stage hand-in',async()=>{
  const s={first:90001,second:90000,third:60000},f=begunSearch;
  await rejects(playDeadlineRelease(s,undefined,f,true),/deadline release stages used wrong release/);
  const h=await playDeadlineRelease(s);
  const check=(a:DeadlineReleaseHistory)=>checkDeadlineReleaseHistory(a,f,genesis,s);
  deepStrictEqual(h.stageWrites.map(w=>w.release),[f.previous,f.current]);
  throws(()=>check({...h,stageWrites:h.stageWrites.map((w,i)=>i===1?{...w,release:f.previous}:w)}),/attempted mechanical stage releases differ/);
});

// M1.24ozl: the real opening consumes a prescribed tail report after the
// wait's durable position. On a shared due time the wait settles before
// the notice resends; one millisecond either side distinguishes eligibility.
const lateTail={identity:'reverse-tie-tail-17',bytes:17};
for(const first of [29999,30000,30001])for(const second of [89999,90000,210000]){
  test('M1.24ozl later-position tail notice/settlement '+first+'/'+second,async()=>{
    await playDeadlineRelease({first,second,tailReport:lateTail});
  });
}
test('M1.24ozl a later-position notice cannot resend before the tied settlement report',async()=>{
  const schedule={first:30000,second:210000,tailReport:lateTail};
  const h=await playDeadlineRelease(schedule),ns=h.noticeSends;
  const check=(a:readonly OpeningNoticeObservation[])=>checkDeadlineNoticeSends(a,begunSearch,genesis,schedule);
  strictEqual(ns.length,3);
  const settlement=h.firstEnd.head.commit-1;
  const prior=h.physical[settlement-2]!;
  const reported=h.trace.indexOf('reported:'+prior.head.commit+':2');
  ok(reported>=0);
  throws(()=>check([ns[0]!,{...ns[1]!,physical:prior,before:h.trace.slice(0,reported+1)},ns[2]!]),/deadline notice send durable boundary/);
  const before=ns[1]!.before,last=before.findLastIndex(x=>x.startsWith('reported:'));
  ok(last>=0);
  throws(()=>check([ns[0]!,{...ns[1]!,before:before.slice(0,last)},ns[2]!]),/deadline notice prior report/);
  throws(()=>check([ns[0]!,ns[2]!]),/deadline notice send census/);
  await rejects(playDeadlineRelease(schedule,{...schedule,tailReport:{...lateTail,bytes:18}}),/deadline release .* differs/);
});

// M1.24ozl: cut the *raising* opening, not an opening with a notice
// already raised. A present unreported opening has recorded the tail;
// a lost opening has not. Neither can publish before the recovery report.
const tailOpeningFixture=cases.find(c=>!c.fixture.next&&c.fixture.notices.length===0)!.fixture;
for(const present of [false,true])for(const [downtimeMs,clockStepMs] of [[0,0],[30000,0],[120000,60000],[30000,-60000],[300001,0]] as const){
  test('M1.24ozl tail raising opening cut '+Number(present)+' down '+downtimeMs+' step '+clockStepMs,async()=>{
    await playOpeningNotices(tailOpeningFixture,{present,downtimeMs,clockStepMs,tailReport:lateTail});
  });
}
test('M1.24ozl tail raising cut rejects a duplicate notice or send before report',async()=>{
  for(const present of [false,true]){
    const fault={present,downtimeMs:30000,clockStepMs:0,tailReport:lateTail};
    const f=tailOpeningFixture,h=await playOpeningNotices(f,fault),n=h[0]!;
    const check=(a:readonly OpeningNoticeObservation[])=>checkOpeningNoticeSends(a,f,genesis,fault);
    throws(()=>check([n,n]),/opening notice send census/);
    throws(()=>check([{...n,before:n.before.filter(x=>!x.startsWith('reported:'))}]),/opening notice send boundary/);
    throws(()=>check([{...n,raised:{}}]),/opening notice payload/);
  }
});


// M1.24ozm: drive the actual notice send callback, the real FakeClock
// wake-up and reconnect through openEngine, and acknowledge via the
// steward desk. No call to Notices.due() manufactures a send.
const trafficStep=(kind:NoticeTrafficStep['kind'],at:number):NoticeTrafficStep=>({kind,at});
const trafficSchedules:readonly NoticeTrafficSchedule[]=[
  {first:[trafficStep('reconnect',30000),trafficStep('tick',59999),trafficStep('tick',60000),
    trafficStep('tick',89999),trafficStep('tick',90000),trafficStep('ack-first',90001),
    trafficStep('ack-second',90001),trafficStep('replay',90001),trafficStep('tick',150000),
    trafficStep('reconnect',150001)],reopen:180000,
    second:[trafficStep('replay',180000),trafficStep('mismatch',180000),trafficStep('tick',240000),trafficStep('reconnect',240001)]},
  {first:[trafficStep('tick',59999),trafficStep('tick',60000),trafficStep('reconnect',60000),
    trafficStep('tick',119999),trafficStep('tick',120000)],reopen:120001,
    second:[trafficStep('tick',180000),trafficStep('tick',180001),trafficStep('ack-first',180002),
      trafficStep('replay',180002),trafficStep('ack-second',180002),trafficStep('reconnect',240002)]},
  {first:[trafficStep('reconnect',45000),trafficStep('tick',10000),trafficStep('tick',60000),
    trafficStep('tick',104999),trafficStep('tick',105000),trafficStep('ack-first',105001),
    trafficStep('ack-second',105001)],reopen:50000,
    second:[trafficStep('reconnect',50000),trafficStep('replay',50000),trafficStep('tick',110000)]},
  {first:[trafficStep('ack-first',59999),trafficStep('tick',60000),trafficStep('reconnect',60000),
    trafficStep('ack-second',60001),trafficStep('replay',60001)],reopen:60002,
    second:[trafficStep('tick',120002),trafficStep('mismatch',120002),trafficStep('reconnect',120003)]},
  {first:[trafficStep('ack-first',60000),trafficStep('reconnect',60000),trafficStep('ack-second',60001)],
    reopen:60002,second:[trafficStep('replay',60002),trafficStep('tick',120002),trafficStep('reconnect',120002)]},
];
async function playNoticeTraffic(f:Fixture,s:NoticeTrafficSchedule,skipFirstReconnect=false):Promise<NoticeTrafficHistory>{
  const clock=new FakeClock(Date.parse(WRITTEN)),sent=seen(),store=await build(f,clock,sent);
  const bundle:Bundle={current:idOf(f.current),release:id=>(id===idOf(f.previous)||id===idOf(f.current)?release:undefined)};
  const base=Date.parse(WRITTEN)+f.runs.filter(r=>r.end==='failed'&&r.why==='timed out').length*300000;
  const acquired=await store.snapshot(),target=noticeTrafficTarget(f,genesis);
  store.observeNotices=true;
  const boundaries:NoticeTrafficHistory['boundaries'][number][]=[];
  const drive=(steps:readonly NoticeTrafficStep[],which:1|2)=>async(l:Life<Item>,desk:RequestDesk)=>{
    const idle=async()=>{await l.loop.whenIdle();await settle();if(l.loop.stopped)throw l.loop.stopReason;};
    for(const [index,step] of steps.entries()){
      clock.set(base+step.at);
      // A backward step or early wake is observable, not an implicit
      // catch-up to a later timer; let the real loop re-read its clock.
      clock.spuriousWake();await idle();
      let answer:unknown;
      if(step.kind==='reconnect'){
        if(skipFirstReconnect)skipFirstReconnect=false;else l.reconnected();
      }else if(step.kind!=='tick'){
        const token=step.kind==='ack-second'?'traffic-ack-second-token-0002':'traffic-ack-first-token-0001';
        const notice=step.kind==='mismatch'?{...target,cause:{...target.cause,n:target.cause.n+1}}:target;
        answer=await desk.request({sender:STEWARD,generation:1,operation:'acknowledgement',token,payload:canonicalJson({notice})});
      }
      await idle();
      boundaries.push({life:which,index,at:clock.now(),prefix:await store.snapshot(),
        before:[...store.noticeTracePrefix,...store.trace],sends:store.noticeSends.length,
        ...(answer===undefined?{}:{answer})});
    }
  };
  await life(store,clock,f,bundle,sent,drive(s.first,1),undefined,true);
  const firstTrace=[...store.trace];store.noticeTracePrefix=firstTrace;
  await clock.disarm();clock.set(base+s.reopen);
  await life(store,clock,f,bundle,sent,drive(s.second,2),undefined,true);
  const h:NoticeTrafficHistory={acquired,physical:store.physical,attempted:store.attempted,
    end:await store.snapshot(),trace:[...firstTrace,...store.trace],boundaries,noticeSends:store.noticeSends};
  checkNoticeTraffic(h,f,genesis,s);
  return h;
}
for(const c of cases.filter(c=>c.fixture.notices.length===1))for(const [i,s] of trafficSchedules.entries()){
  test('M1.24ozm actual notice reconnect, ack, replay and restart '+(i+1)+': '+c.name,
    async()=>{await playNoticeTraffic(c.fixture,s);});
}
test('M1.24ozm notice traffic catches a missed actual reconnect and missing or altered evidence',async()=>{
  const f=transition,s=trafficSchedules[0]!,h=await playNoticeTraffic(f,s);
  await rejects(playNoticeTraffic(f,s,true),/notice traffic (step and answer|send) census/);
  const check=(a:NoticeTrafficHistory)=>checkNoticeTraffic(a,f,genesis,s);
  throws(()=>check({...h,noticeSends:h.noticeSends.slice(1)}),/notice traffic send census/);
  const first=h.noticeSends[0]!;
  throws(()=>check({...h,noticeSends:[{...first,raised:{}},...h.noticeSends.slice(1)]}),/notice traffic whole identity/);
  throws(()=>check({...h,noticeSends:[{...first,before:[]},...h.noticeSends.slice(1)]}),/notice traffic send report boundary/);
  throws(()=>check({...h,noticeSends:[{...first,now:first.now+1},...h.noticeSends.slice(1)]}),/notice traffic send clock/);
  throws(()=>check({...h,boundaries:h.boundaries.slice(1)}),/notice traffic step and answer census/);
  throws(()=>check({...h,boundaries:h.boundaries.map(b=>b.answer===undefined?b:{...b,answer:{kind:'reply',body:'{}'}})}),/notice traffic step and answer census/);
  throws(()=>check({...h,attempted:h.attempted.slice(1)}),/notice traffic attempted writes/);
});


async function playNoticeRaise(f:Fixture,s:NoticeRaiseSchedule,actual:NoticeRaiseSchedule=s):Promise<NoticeRaiseHistory>{
  const plan=noticeRaiseScript(f,genesis,s),clock=new FakeClock(Date.parse(WRITTEN)),sent=seen();
  const store=await build(f,clock,sent);
  const bundle:Bundle={current:idOf(f.current),release:id=>(id===idOf(f.previous)||id===idOf(f.current)?release:undefined)};
  const base=Date.parse(WRITTEN)+f.runs.filter(r=>r.end==='failed'&&r.why==='timed out').length*300000;
  const acquired=await store.snapshot();store.observeNotices=true;
  if(actual.cut!=='clean')store.cut={commit:plan.cutAt,present:actual.cut==='present'};
  const idle=async(l:Life<Item>)=>{await l.loop.whenIdle();await settle();if(l.loop.stopped)throw l.loop.stopReason;};
  const firstLife=()=>life(store,clock,f,bundle,sent,async(l)=>{
    if(actual.cause==='timer'){
      // Real alarms, including the tied notice resend / run deadline.
      for(let t=60000;t<=300000;t+=60000){clock.set(base+t);await idle(l);}
    }else{
      clock.set(base+10000);await idle(l);
      // Use the independently prescribed run identity, not one chosen
      // by the engine from its own (possibly wrong) state.
      l.report({kind:'exited',run:plan.run});await idle(l);
    }
  },undefined,true);
  if(actual.cut==='clean')await firstLife();
  else await rejects(firstLife(),(error:unknown)=>error instanceof WriterKilled);
  await settle();
  const firstEnd=await store.snapshot();
  const firstTrace=[...store.trace,...(actual.cut==='clean'?[]:['cut'])];
  store.noticeTracePrefix=firstTrace;
  await clock.disarm();clock.advance(actual.downtimeMs);clock.advance(actual.clockStepMs);
  const reopened=clock.now(),reacquired=await store.snapshot(),boundaries:NoticeRaiseHistory['boundaries'][number][]=[];
  await life(store,clock,f,bundle,sent,async(l,desk)=>{
    const boundary=async(answer?:unknown)=>{
      await idle(l);boundaries.push({life:2,index:boundaries.length,at:clock.now(),prefix:await store.snapshot(),
        before:[...store.noticeTracePrefix,...store.trace],sends:store.noticeSends.length,
        ...(answer===undefined?{}:{answer})});
    };
    const acknowledge=async(notice:typeof plan.firstTarget,token:string)=>boundary(await desk.request({
      sender:STEWARD,generation:1,operation:'acknowledgement',token,payload:canonicalJson({notice})}));
    l.reconnected();await boundary();
    clock.set(reopened+1);await idle(l);
    await acknowledge(plan.firstTarget,'traffic-ack-first-token-0001');
    clock.set(reopened+60000);await boundary();
    l.reconnected();await boundary();
    if(actual.cut!=='lost')await acknowledge(plan.secondTarget,'traffic-ack-second-token-0002');
    clock.set(reopened+120000);await boundary();
    l.reconnected();await boundary();
  },undefined,true);
  const packets=[...sent.requests].filter(([id])=>(JSON.parse(id) as [string,number,number,number])[3]>=f.life)
    .map(([id,p])=>({id,...p}));
  const h:NoticeRaiseHistory={acquired,firstEnd,reacquired,physical:store.physical,attempted:store.attempted,
    end:await store.snapshot(),trace:[...firstTrace,...store.trace],boundaries,noticeSends:store.noticeSends,kills:store.kills,packets};
  checkNoticeRaise(h,f,genesis,s);return h;
}
for(const cause of ['exit','timer'] as const){
  for(const cut of ['clean','lost','present'] as const)for(const [downtimeMs,clockStepMs] of [[0,0],[30000,-60000],[120000,60000]] as const){
    test('M1.24ozm actual third failure and notice raising '+cause+' '+cut+' '+downtimeMs+'/'+clockStepMs,
      async()=>{await playNoticeRaise(transition,{cause,cut,downtimeMs,clockStepMs});});
  }
}
test('M1.24ozm notice raising rejects a wrong actual cut, unreported send and suppression of the other notice',async()=>{
  const s:NoticeRaiseSchedule={cause:'exit',cut:'present',downtimeMs:30000,clockStepMs:0};
  const h=await playNoticeRaise(transition,s);
  await rejects(playNoticeRaise(transition,s,{...s,cut:'lost'}),/notice raise first-life durable prefix/);
  const check=(a:NoticeRaiseHistory)=>checkNoticeRaise(a,transition,genesis,s);
  const i=h.noticeSends.findIndex(n=>n.physical.head.commit>h.firstEnd.head.commit);
  ok(i>=0);const second=h.noticeSends[i]!;
  throws(()=>check({...h,noticeSends:h.noticeSends.map((n,j)=>i===j?{...n,physical:h.firstEnd}:n)}),/notice raise send durable prefix/);
  throws(()=>check({...h,noticeSends:h.noticeSends.map((n,j)=>i===j?{...n,before:second.before.filter(m=>!m.startsWith('reported:'))}:n)}),/notice raise send report boundary/);
  // A diagnostic phase marker alone is not a write. But a real or
  // fabricated hand-in after the successor opening is not allowed.
  throws(()=>check({...h,noticeSends:h.noticeSends.map((n,j)=>i===j?{...n,before:[...n.before,'hand-in:'+(n.physical.head.commit+1)+':3']}:n)}),/notice raise send report boundary/);
  throws(()=>check({...h,noticeSends:h.noticeSends.slice(0,-1)}),/notice raise send census/);
  throws(()=>check({...h,boundaries:h.boundaries.map(b=>({...b,sends:b.sends-1}))}),/notice raise selective acknowledgement traffic/);
  throws(()=>check({...h,packets:[]}),/notice raise run\/packet census/);
});

// M1.24ozo: cut the acknowledgement's actual engine write (not the
// client's settlement). No reply may escape the killed life; recovery
// must distinguish whole-present from whole-absent at the same token.
async function playNoticeAckCut(f:Fixture,s:NoticeAckCut,actual:NoticeAckCut=s):Promise<NoticeAckCutHistory>{
  const plan=noticeAckCutScript(f,genesis,s),clock=new FakeClock(Date.parse(WRITTEN)),sent=seen();
  const store=await build(f,clock,sent);
  const bundle:Bundle={current:idOf(f.current),release:id=>(id===idOf(f.previous)||id===idOf(f.current)?release:undefined)};
  const base=Date.parse(WRITTEN)+f.runs.filter(r=>r.end==='failed'&&r.why==='timed out').length*300000;
  const acquired=await store.snapshot(),target=noticeTrafficTarget(f,genesis);
  store.observeNotices=true;
  store.observeDeadlineAcquisitions=true;
  store.cut={commit:plan.cutAt,present:actual.present,...(actual.known?{known:true}:{})};
  const boundaries:NoticeTrafficHistory['boundaries'][number][]=[],interruptedReplies:unknown[]=[];
  const request=(token='traffic-ack-first-token-0001',notice=target)=>({
    sender:STEWARD,generation:1,operation:'acknowledgement',token,payload:canonicalJson({notice})});
  const idle=async(l:Life<Item>)=>{await l.loop.whenIdle();await settle();if(l.loop.stopped)throw l.loop.stopReason;};
  const boundary=async(which:1|2,index:number,answer?:unknown)=>{
    boundaries.push({life:which,index,at:clock.now(),prefix:await store.snapshot(),
      before:[...store.noticeTracePrefix,...store.trace],sends:store.noticeSends.length,
      ...(answer===undefined?{}:{answer})});
  };
  await rejects(life(store,clock,f,bundle,sent,async(l,desk)=>{
    clock.set(base+actual.at);clock.spuriousWake();await idle(l);
    await boundary(1,0);
    // Do not await the answer of a killed process. Record either kind
    // of settlement, if the worker incorrectly publishes one.
    void desk.request(request()).then(a=>interruptedReplies.push(a),e=>interruptedReplies.push(e));
    await settle();await l.loop.whenIdle();await settle();
    strictEqual(desk.failures.length,1,'the acknowledgement reached its actual cut');
    ok(desk.failures[0] instanceof (actual.known?EngineFault:WriterKilled));
    if(l.loop.stopped)throw l.loop.stopReason;
  },undefined,true), (e:unknown)=>e instanceof (actual.known?EngineFault:WriterKilled));
  const firstEnd=await store.snapshot();
  const firstTrace=actual.known?[...store.trace]:[...store.trace,'cut'];
  store.noticeTracePrefix=firstTrace;
  await clock.disarm();clock.set(base+actual.reopen);
  const reacquired=await store.snapshot();
  let statusBefore:unknown,statusPrefix:PhysicalStatePrefix|undefined;
  await life(store,clock,f,bundle,sent,async(l,desk)=>{
    statusBefore=await desk.status(request());
    await idle(l);
    statusPrefix=await store.snapshot();
    for(const [index,step] of plan.second.entries()){
      clock.set(base+step.at);clock.spuriousWake();await idle(l);
      let answer:unknown;
      if(step.kind==='reconnect')l.reconnected();
      else if(step.kind!=='tick'){
        const token=step.kind==='ack-second'?'traffic-ack-second-token-0002':'traffic-ack-first-token-0001';
        const notice=step.kind==='mismatch'?{...target,cause:{...target.cause,n:target.cause.n+1}}:target;
        answer=await desk.request(request(token,notice));
      }
      await idle(l);await boundary(2,index,answer);
    }
  },undefined,true);
  ok(statusPrefix!==undefined);
  const h:NoticeAckCutHistory={acquired,firstEnd,reacquired,physical:store.physical,attempted:store.attempted,
    end:await store.snapshot(),trace:[...firstTrace,...store.trace],boundaries,noticeSends:store.noticeSends,
    interruptedReplies,statusBefore,statusPrefix,kills:store.kills,failedReports:store.failedReports,
    acquisitions:store.deadlineAcquisitions};
  checkNoticeAckCut(h,f,genesis,s);return h;
}
for(const c of cases.filter(c=>c.fixture.notices.length===1))for(const [present,known] of [[false,false],[true,false],[false,true]] as const){
  for(const [at,reopen] of [[59999,60001],[60000,60000],[60001,30000],[60001,180001]] as const){
    test('M1.24ozo actual acknowledgement cut '+(known?'known-failed':Number(present))+' '+at+'/'+reopen+': '+c.name,
      async()=>{await playNoticeAckCut(c.fixture,{present,known,at,reopen});});
  }
}
test('M1.24ozo acknowledgement cut rejects a wrong actual durability, premature reply, missing write and false successor status',async()=>{
  const s:NoticeAckCut={present:true,at:60000,reopen:60001};
  const h=await playNoticeAckCut(transition,s);
  await rejects(playNoticeAckCut(transition,s,{...s,present:false}),/ack cut first-life durable prefix|notice traffic/);
  const check=(a:NoticeAckCutHistory)=>checkNoticeAckCut(a,transition,genesis,s);
  throws(()=>check({...h,interruptedReplies:[h.statusBefore]}),/ack cut unreported answer/);
  throws(()=>check({...h,failedReports:1}),/ack cut known failure census/);
  throws(()=>check({...h,acquisitions:h.acquisitions.slice(1)}),/whole acquisition census/);
  throws(()=>check({...h,statusBefore:{kind:'token',state:'unknown'}}),/ack cut successor status/);
  throws(()=>check({...h,statusPrefix:h.firstEnd}),/ack cut status writes nothing/);
  throws(()=>check({...h,attempted:h.attempted.slice(0,-1)}),/notice traffic attempted writes/);
  throws(()=>check({...h,noticeSends:[]}),/notice traffic send census/);
  throws(()=>check({...h,kills:0}),/ack cut kill census/);
});
