// Test-only read-only SQLite observation at quiescent/physical restore boundaries.
// No production adapter reader, journal fold, store writer or repair is called.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { JournalView } from '../oracles/ledger-invariants.ts';
import type { RestoreImage } from '../oracles/session-restore-boundaries.ts';
import type { PhysicalStatePrefix } from '../oracles/m1-invariant-gate.ts';

// The raw read-only observer is test-only. It neither opens an engine nor
// verifies/repairs a generation. Read the rows, including historical anchors
// and both physical branches, rather than the adapter's latest-only summary.
export function rawRestoreImage(root:string):RestoreImage {
  function physical(dir:string):PhysicalStatePrefix|null {
    const path=join(root,dir,'store.sqlite');
    if(!existsSync(path))return null;
    const db=new DatabaseSync(path,{readOnly:true});
    try {
      const genesis=(db.prepare('SELECT text FROM genesis WHERE line=0').get() as {text:string}).text;
      const rows=db.prepare('SELECT n,row FROM commits ORDER BY n').all() as {n:number;row:string}[];
      const entries=db.prepare('SELECT seq,commit_n,text FROM entries ORDER BY seq').all() as {seq:number;commit_n:number;text:string}[];
      const records=db.prepare('SELECT commit_n,i,text FROM records ORDER BY commit_n,i').all() as {commit_n:number;i:number;text:string}[];
      const commits=rows.map(r=>({commit:r.n,row:{text:r.row},entries:entries.filter(e=>e.commit_n===r.n).map(e=>({seq:e.seq,text:e.text})),
        records:records.filter(e=>e.commit_n===r.n).map(e=>({text:e.text}))}));
      strictEqual(commits.flatMap(c=>c.entries).length,entries.length,'no orphan entries');
      strictEqual(commits.flatMap(c=>c.records).length,records.length,'no orphan records');
      for(const c of commits)deepStrictEqual(records.filter(r=>r.commit_n===c.commit).map(r=>r.i),c.records.map((_,i)=>i));
      return {genesis,commits,head:{commit:rows.at(-1)?.n??0,seq:entries.at(-1)?.seq??0}};
    } finally {db.close();}
  }
  const unexpected=readdirSync(root).filter(name=>/^g[0-9]+(?:\.tmp)?$/.test(name)&&!['g1','g2','g2.tmp'].includes(name));
  deepStrictEqual(unexpected,[],'no unplanned generation or staging directory');
  const db=new DatabaseSync(join(root,'journal.sqlite'),{readOnly:true});
  try {
    const plain=<T>(rows:unknown):T=>JSON.parse(JSON.stringify(rows)) as T;
    const journal:JournalView={
      counter:(db.prepare('SELECT v FROM counter WHERE k=0').get() as {v:number}).v,
      intents:plain(db.prepare('SELECT generation,id AS intent,copy,counter,source_generation AS sourceGeneration FROM intents ORDER BY generation').all()),
      witnesses:plain(db.prepare('SELECT generation,intent,copy,counter FROM witnesses ORDER BY generation').all()),
      anchors:plain(db.prepare('SELECT generation,commit_n AS "commit",digest FROM anchors ORDER BY generation,commit_n').all()),
    };
    const copies=(db.prepare('SELECT identity,source_generation AS sourceGeneration,at,file FROM copies ORDER BY identity').all() as {identity:string;sourceGeneration:number;at:number;file:string}[])
      .map(({file,...c})=>({...c,bytes:readFileSync(file,'utf8')}));
    const old=physical('g1');ok(old,'old generation is physically retained');
    return {old,staged:physical('g2.tmp'),installed:physical('g2'),journal,copies};
  } finally {db.close();}
}
