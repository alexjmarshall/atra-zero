// P3b's negative control: file replacement under a live SQLite WAL is unsafe.
// The generation installer must instead rename a whole directory (Part 11 pin 5).
import { notStrictEqual, ok, strictEqual } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openNodeStore } from '../support/node-store-driver.ts';

const child = fileURLToPath(new URL('./stale-wal-child.ts', import.meta.url));

test('P3b: replacing a database file under its old WAL does not open the replacement', { skip: process.platform !== 'linux' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-p3b-'));
  try {
    const live = join(dir, 'live.sqlite');
    const killed = spawnSync(process.execPath, [child, live], { encoding: 'utf8' });
    strictEqual(killed.signal, 'SIGKILL', killed.stderr);
    ok(existsSync(live + '-wal') && statSync(live + '-wal').size > 32, 'the killed writer left an old WAL');

    const replacement = join(dir, 'replacement.sqlite');
    const store = await openNodeStore(replacement, '{"campaign":"p3b"}');
    try {
      for (let n = 1; n <= 5; n++) await store.commit({
        commit: n,
        row: { text: `{"commit":${n}}` },
        entries: [{ seq: n, text: `{"seq":${n},"replacement":true}` }],
        records: [{ text: `{"n":${n},"replacement":true}` }],
      });
    } finally { await store.close(); }
    renameSync(replacement, live);
    let head: number | null = null;
    try {
      const opened = await openNodeStore(live, '{"campaign":"p3b"}');
      try { head = (await opened.head()).commit; }
      finally { await opened.close(); }
    } catch { /* An error also proves the replacement cannot be opened as intended. */ }
    notStrictEqual(head, 5, 'the old WAL makes file replacement unsafe');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
