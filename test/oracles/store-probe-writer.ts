// Child process for P1 and P1b. Acknowledgements go to stdout only after the
// Store promise resolves; the parent may kill this process between any two.
import { writeSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { openNodeStore } from '../support/node-store-driver.ts';
import type { CommitPlan } from '../../src/core/ports/store.ts';

export const probeGenesis = '{"campaign":"p1"}';

export function probePlan(n: number): CommitPlan {
  const seq = n;
  return {
    commit: n,
    row: { text: `{"commit":${n},"oracle":"p1"}` },
    entries: [{ seq, text: `{"seq":${seq}}` }],
    records: [{ text: `{"at":${seq},"commit":${n},"n":0}` }],
  };
}

const [mode, file] = process.argv.slice(2);
if (mode === 'loop' && file) {
  const store = await openNodeStore(file, probeGenesis);
  let n = (await store.head()).commit;
  for (;;) {
    n++;
    await store.commit(probePlan(n));
    writeSync(1, `R ${n}\n`);
    if (n % 8 === 0) await new Promise((resolve) => setTimeout(resolve, 1));
  }
} else if (mode === 'trace' && file) {
  const store = await openNodeStore(file, probeGenesis);
  const n = (await store.head()).commit + 1;
  // Closing the setup store may have checkpointed and removed its WAL. The first
  // commit here warms this connection's WAL; only the next commit is measured.
  await store.commit(probePlan(n));
  writeSync(2, 'P1B BEGIN\n');
  await store.commit(probePlan(n + 1));
  writeSync(2, 'P1B END\n');
  await store.close();
} else if (mode === 'trace-normal' && file) {
  // Control for P1b: the same warm-WAL shape with NORMAL, which must have no sync
  // between its second commit's markers. Without this, a fresh WAL can fool P1b.
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE probe (n INTEGER)');
    db.exec('BEGIN IMMEDIATE; INSERT INTO probe VALUES (1); COMMIT');
    writeSync(2, 'P1B BEGIN\n');
    db.exec('BEGIN IMMEDIATE; INSERT INTO probe VALUES (2); COMMIT');
    writeSync(2, 'P1B END\n');
  } finally {
    db.close();
  }
} else if (process.argv[1]?.endsWith('store-probe-writer.ts')) {
  throw new Error('usage: store-probe-writer.ts loop|trace|trace-normal <database path>');
}
