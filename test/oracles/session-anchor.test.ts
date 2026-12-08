// M0.10c: A73, independently worked trace contract and real Node engine binding.
// A process kill is not a power loss. M2's stream delivery is not built yet:
// observe/seed are the engine's actual publication boundaries in M1.
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createCampaign, openActive } from '../../src/adapters/node/generations.ts';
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
  strictEqual(body.token,token);
  strictEqual(body.generation,1);
  strictEqual(body.answer,'wrote');
  deepStrictEqual(body.batches,[1]);
  return a.body;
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
});
test('A73 live: session observation, initial reply, resend, status and copy all wait at the durable anchor boundary', async () => {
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
    } finally { hold.release(); e.life.loop.halt(Error('end')); o.close(); }
  });
});
test('A73 kill after durable B12: no publication; recovery anchors before seed, resend, status and copy', async () => {
  await campaign(async root => {
    const trace=await killAtAnchor(root);
    checkAnchorTrace(trace,2,'cut');
    const j=NodeJournal.open(join(root,'journal.sqlite'));
    try { strictEqual(j.latestAnchor(1),null,'disk journal lacks anchor before recovery'); }
    finally { j.close(); }
    const o=await openActive(root,genesis), events: Event[]=[];
    try {
      strictEqual(o.head.commit,2,'durable B12 survives process kill');
      strictEqual(o.journal.latestAnchor(1)?.commit,2,'opening writes owed anchor before engine opens');
      const [session]=await o.store.commits(2,2);
      ok(session?.records.some(r=>{const v=JSON.parse(r.text);return v.kind==='receipt'&&v.token===token&&v.answer==='wrote';}));
      events.push({kind:'anchor',commit:2,anchor:o.journal.latestAnchor(1)?.commit??null});
      const e=await engine(o,x=>events.push(x),async()=>{throw Error('replayed session must not be reanchored');},2);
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
      } finally { e.life.loop.halt(Error('end')); }
    } finally { o.close(); }
  });
});
