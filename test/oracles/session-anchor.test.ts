// M0.10c: A73, independently worked trace contract and real Node engine binding.
// A process kill is not a power loss. M2's stream delivery is not built yet:
// observe/seed are the engine's actual publication boundaries in M1.
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createCampaign, openActive, type OpenedGeneration } from '../../src/adapters/node/generations.ts';
import { NodeJournal } from '../../src/adapters/node/journal.ts';
import type { Answer } from '../../src/core/ports/transport.ts';
import { checkAnchorTrace, type Event } from './session-anchor-vectors.ts';
import { deferred, engine, genesis, token, turns } from '../support/session-anchor-driver.ts';

const child = fileURLToPath(new URL('./session-anchor-child.ts',import.meta.url));
async function campaign(fn: (root: string) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(),'atra-a73-session-'));
  try { createCampaign(root,genesis); await fn(root); }
  finally { rmSync(root,{recursive:true,force:true}); }
}
function wrote(a: Answer): string {
  ok(a.kind==='reply',JSON.stringify(a));
  const body = JSON.parse(a.body);
  // Part 8 §5, §41: a steward playing no character sees no patent batch;
  // the internal receipt nevertheless owns the session's batch (checked below).
  deepStrictEqual(body,{token,generation:1,answer:'wrote',batches:[]});
  return a.body;
}
// G4's exact line shapes; use stored canonical entry/record texts and Node's own
// SHA-256, not the engine's format writer, copy identity or anchor helpers.
async function checkDisk(o: OpenedGeneration, end: number, copyCommit: number): Promise<void> {
  const commits = await o.store.commits(1,end);
  const receiptCommit = commits.find(c=>c.commit===end);
  ok(receiptCommit,'session receipt commit exists');
  const entries = receiptCommit.entries.map(e=>JSON.parse(e.text));
  strictEqual(entries.length,1);
  const entry = entries[0];
  strictEqual(entry.kind,'world');
  strictEqual(entry.class,'patent');
  deepStrictEqual(entry.audience,{none:true});
  strictEqual(entry.request,token);
  deepStrictEqual(entry.payload,{what:'session',fields:{session:1,players:['lienhart']}});
  const receipt = receiptCommit.records.map(r=>JSON.parse(r.text)).find(r=>r.kind==='receipt'&&r.token===token);
  ok(receipt,'internal receipt exists');
  strictEqual(receipt.answer,'wrote');
  strictEqual(receipt.generation,1);
  deepStrictEqual(receipt.batches,[1],'internal receipt owns the batch omitted from acknowledgement');
  strictEqual(entry.seq,1);
  const prefix = '{"genesis":' + await o.store.genesis() + '}\n' + commits.map(c =>
    '{"commit":'+c.commit+',"entries":['+c.entries.map(e=>e.text).join(',')+'],"records":['+c.records.map(r=>r.text).join(',')+']}\n'
  ).join('');
  const digest = (tag: string) => createHash('sha256').update(JSON.stringify([tag,1,end])+'\n').update(prefix).digest('hex');
  strictEqual(o.journal.latestAnchor(1)?.digest,digest('atra-zero:prefix'),'anchor covers exact G4 receipt prefix');
  const [c] = await o.store.commits(copyCommit,copyCommit);
  const records = c!.records.map(r=>JSON.parse(r.text));
  const copied = records.find(r=>r.kind==='copy');
  ok(copied,'copy record exists');
  strictEqual(copied.holds.commit,end);
  strictEqual(copied.copy,digest('atra-zero:copy'),'copy identity covers same receipt prefix');
  const catalog = o.journal.lookupCopy(copied.copy);
  ok(catalog,'verified copy catalogued');
  strictEqual(catalog.at,end);
  strictEqual(readFileSync(catalog.file,'utf8'),prefix,'actual copy bytes equal independent prefix');
}

function killAtAnchor(root: string): Promise<Event[]> {
  return new Promise((resolve,reject) => {
    const proc=spawn(process.execPath,[child,root],{stdio:['ignore','pipe','pipe']});
    let output='', stderr='', killed=false;
    const watchdog=setTimeout(() => proc.kill('SIGKILL'),20_000);
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data',(chunk: string) => {
      output+=chunk;
      if (!killed && output.includes('CUT anchor\n')) killed=proc.kill('SIGKILL');
    });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data',(chunk: string) => { stderr+=chunk; });
    proc.on('error',reject);
    proc.on('close',(code,signal) => {
      clearTimeout(watchdog);
      if (!killed || (code===0 && signal===null)) { reject(Error('anchor cut not reached: '+output+' '+stderr)); return; }
      try { resolve(output.trim().split('\n').filter(l => l!=='CUT anchor').map(l => JSON.parse(l) as Event)); }
      catch (e) { reject(e); }
    });
  });
}

const ev = (kind: Event['kind'], anchor: number|null = 2): Event => ({kind,commit:2,anchor});
const cut = [ev('session',null)];
const live = [...cut,ev('anchor'),ev('observe'),ev('first'),ev('resend'),ev('status'),ev('copy')];
const recovery = [ev('anchor'),ev('seed'),ev('copy'),ev('resend'),ev('status')];
test('A73 independent trace controls reject every pre-anchor publication, missing and wrong anchors', () => {
  checkAnchorTrace(cut,2,'cut'); checkAnchorTrace(live,2,'live'); checkAnchorTrace(recovery,2,'recovery');
  for (const kind of ['first','resend','status','observe','copy','seed'] as const) {
    throws(() => checkAnchorTrace([...cut,ev(kind,null)],2,'cut'));
  }
  for (const kind of ['observe','first','resend','status','copy'] as const) {
    const changed=[...live.filter(e=>e.kind==='session'),ev(kind,null),...live.filter(e=>e.kind!=='session'&&e.kind!==kind)];
    throws(() => checkAnchorTrace(changed,2,'live'));
  }
  throws(() => checkAnchorTrace(live.filter(e=>e.kind!=='anchor'),2,'live'));
  throws(() => checkAnchorTrace(live.map(e=>e.kind==='anchor'?ev('anchor',1):e),2,'live'));
  throws(() => checkAnchorTrace([ev('seed',null),...recovery.filter(e=>e.kind!=='seed')],2,'recovery'));
  throws(() => checkAnchorTrace([...recovery,ev('copy')],2,'recovery'));
  throws(() => checkAnchorTrace([ev('anchor'),...live.filter(e=>e.kind!=='anchor')],2,'live'));
  throws(() => checkAnchorTrace(live.map(e=>e.kind==='copy'?{...e,commit:3}:e),2,'live'));
});
test('A73 live: session observation, initial reply, resend, status and copy all wait at the durable anchor boundary', { timeout: 20_000 }, async () => {
  await campaign(async root => {
    const o=await openActive(root,genesis), trace: Event[]=[];
    const reached=deferred(), hold=deferred();
    const e=await engine(o,x=>trace.push(x),async()=>{ reached.release(); await hold.promise; });
    try {
      const first=e.answer('first');
      await reached.promise;
      const resend=e.answer('resend'), status=e.answer('status');
      await turns();
      checkAnchorTrace(trace,2,'cut');
      strictEqual((await o.store.head()).commit,2,'B12 durable while writer held');
      strictEqual(o.journal.latestAnchor(1),null);
      hold.release();
      const answers=await Promise.all([first,resend,status]);
      await e.life.loop.whenIdle();
      checkAnchorTrace(trace,2,'live');
      const bodies=answers.map(wrote);
      deepStrictEqual(bodies,[bodies[0],bodies[0],bodies[0]]);
      const head=await o.store.head();
      strictEqual(head.commit,3,'one session commit and one subsequent copy record');
      await checkDisk(o,2,3);
    } finally { hold.release(); e.life.loop.halt(Error('end')); o.close(); }
  });
});
test('A73 kill after durable B12: no publication; recovery anchors before seed, resend, status and copy', { timeout: 30_000 }, async () => {
  await campaign(async root => {
    const trace=await killAtAnchor(root);
    checkAnchorTrace(trace,2,'cut');
    const j=NodeJournal.open(join(root,'journal.sqlite'));
    try { strictEqual(j.latestAnchor(1),null,'disk journal lacks anchor before recovery'); }
    finally { j.close(); }
    const o=await openActive(root,genesis), events: Event[]=[];
    try {
      strictEqual(o.head.commit,2,'durable B12 survives process kill');
      const [session]=await o.store.commits(2,2);
      ok(session?.records.some(r=>{const v=JSON.parse(r.text);return v.kind==='receipt'&&v.token===token&&v.answer==='wrote';}));
      // A73: observe the actual durable journal at the first recovery publication,
      // not at adapter acquisition (which precedes whole-store validation).
      const seen = (x: Event): void => {
        if (events.length===0) {
          strictEqual(x.kind,'seed','recovery seed is the first publication');
          const anchor=o.journal.latestAnchor(1)?.commit??null;
          strictEqual(anchor,2,'owed anchor is durable at first recovery publication');
          events.push({kind:'anchor',commit:2,anchor});
        }
        events.push(x);
      };
      const e=await engine(o,seen,async()=>{throw Error('replayed session must not be reanchored');},2);
      try {
        const a=await Promise.all([e.answer('resend'),e.answer('status')]);
        await e.life.loop.whenIdle();
        checkAnchorTrace(events,2,'recovery');
        deepStrictEqual(a.map(wrote),[wrote(a[0]!),wrote(a[0]!)]);
        strictEqual((await o.store.head()).commit,4,'one new opening and one owed copy, no duplicate session');
        const commits=await o.store.commits(1,4);
        const records=commits.flatMap(c=>c.records.map(r=>JSON.parse(r.text)));
        strictEqual(records.filter(r=>r.kind==='receipt'&&r.token===token).length,1);
        strictEqual(records.filter(r=>r.kind==='copy'&&r.holds?.commit===2).length,1);
        await checkDisk(o,2,4);
      } finally { e.life.loop.halt(Error('end')); }
    } finally { o.close(); }
  });
});
