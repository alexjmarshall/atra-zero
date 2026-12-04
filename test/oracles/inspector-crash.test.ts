// Part 11 pin 4: a torn WAL tail is reported once, and the pending report
// survives a kill at each write, sync and rename before the opening records it.
// These are process kills, not a power-loss test.
import { deepStrictEqual, notStrictEqual, ok, rejects, strictEqual } from 'node:assert';
import { spawn } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { directoryBarrierCut, nodeInspectorAvailable, inspectGeneration, forgetRecorded, type InspectorStep } from '../support/inspector-driver.ts';
import { openNodeStore } from '../support/node-store-driver.ts';

const genesis = '{"campaign":"inspector-oracle"}';
const child = fileURLToPath(new URL('./inspector-crash-child.ts', import.meta.url));
const available = nodeInspectorAvailable();
const file = (dir: string): string => join(dir, 'store.sqlite');
const plan = (n: number) => ({
  commit: n,
  row: { text: `{"commit":${n}}` },
  entries: [{ seq: n, text: `{"seq":${n}}` }],
  records: [{ text: `{"commit":${n}}` }],
});

async function withDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-'));
  try { await fn(dir); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

async function seed(dir: string): Promise<void> {
  const store = await openNodeStore(file(dir), genesis);
  try { await store.commit(plan(1)); }
  finally { await store.close(); }
}

// Append a cut from the next commit's genuine WAL bytes. A random string would
// not test the inspector's page size, salts or frame boundary handling.
async function tearNext(dir: string): Promise<void> {
  const scratch = join(dir, 'next');
  mkdirSync(scratch);
  const original = file(dir), copied = file(scratch);
  try {
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(original + suffix)) copyFileSync(original + suffix, copied + suffix);
    const before = existsSync(copied + '-wal') ? readFileSync(copied + '-wal') : Buffer.alloc(0);
    const next = await openNodeStore(copied, genesis);
    const n = (await next.head()).commit + 1;
    await next.commit(plan(n));
    const after = readFileSync(copied + '-wal');
    await next.close();
    const sameLog = before.length >= 32 && after.subarray(0, 32).equals(before.subarray(0, 32));
    const delta = sameLog ? after.subarray(before.length) : after;
    ok(delta.length > 64, 'the next commit made a testable WAL frame');
    const cut = Math.max(sameLog ? 1 : 33, delta.length - 37);
    ok(cut < delta.length, 'the WAL tail is incomplete');
    if (sameLog) appendFileSync(original + '-wal', delta.subarray(0, cut));
    else writeFileSync(original + '-wal', delta.subarray(0, cut));
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

async function killAt(dir: string, mode: 'inspect' | 'clear' | 'opening', step: InspectorStep | 'before-opening-commit' | 'after-opening-commit', ids: readonly string[] = []): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const proc = spawn(process.execPath, [child, mode, dir, step, JSON.stringify(ids)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', error = '', killed = false;
    const watchdog = setTimeout(() => proc.kill('SIGKILL'), 10_000);
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      output += chunk;
      if (output.includes(`CUT ${step}\n`) && !killed) killed = proc.kill('SIGKILL');
    });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk: string) => { error += chunk; });
    proc.on('error', reject);
    proc.on('close', (code) => {
      clearTimeout(watchdog);
      if (!killed || error) reject(new Error(`${mode} did not reach ${step}: exit ${code}, stdout ${output}, stderr ${error}`));
      else resolve();
    });
  });
}

const inspectCuts: InspectorStep[] = [
  'locked', 'header-checked', 'tail-found', 'pending-temp-written',
  'pending-temp-synced', 'pending-renamed', `pending-dir-${directoryBarrierCut}`,
];

test('the inspector fixture cuts a real next WAL commit and leaves the prior prefix', async () => {
  await withDir(async (dir) => {
    await seed(dir);
    await tearNext(dir);
    const store = await openNodeStore(file(dir), genesis);
    try { deepStrictEqual(await store.head(), { commit: 1, seq: 1 }); }
    finally { await store.close(); }
  });
});

test('pin 4: every kill before the opening leaves one recoverable torn-tail report', { skip: !available }, async () => {
  for (const step of inspectCuts) await withDir(async (dir) => {
    await seed(dir);
    await tearNext(dir);
    await killAt(dir, 'inspect', step);
    const reports = await inspectGeneration(dir);
    strictEqual(reports.length, 1, `${step}: one report after the kill`);
    ok(reports[0]!.identity.length > 0);
    ok(reports[0]!.bytes > 0);
    deepStrictEqual(await inspectGeneration(dir), reports, `${step}: repeated inspection does not duplicate the report`);
  });
});

test('pin 4: an opening killed before or after its commit keeps the report accountable', { skip: !available }, async () => {
  for (const step of ['before-opening-commit', 'after-opening-commit'] as const) await withDir(async (dir) => {
    await seed(dir);
    await tearNext(dir);
    const reports = await inspectGeneration(dir);
    strictEqual(reports.length, 1);
    const ids = reports.map((r) => r.identity);
    await killAt(dir, 'opening', step, ids);
    deepStrictEqual(await inspectGeneration(dir), reports, `${step}: the pending report survives`);
    const store = await openNodeStore(file(dir), genesis);
    try {
      const head = await store.head();
      strictEqual(head.commit, step === 'before-opening-commit' ? 1 : 2);
      if (head.commit === 1) await store.commit({
        commit: 2, row: { text: '{"commit":2}' }, entries: [],
        records: [{ text: JSON.stringify({ openingTails: ids }) }],
      });
      const opening = (await store.commits(2, 2))[0];
      deepStrictEqual(JSON.parse(opening!.records[0]!.text), { openingTails: ids });
    } finally { await store.close(); }
    await forgetRecorded(dir, ids);
    deepStrictEqual(await inspectGeneration(dir), []);
  });
});

test('pin 4: a recorded report is not raised twice when clearing is killed', { skip: !available }, async () => {
  const clearCuts: InspectorStep[] = ['pending-cleared', `clear-dir-${directoryBarrierCut}`];
  for (const step of clearCuts) await withDir(async (dir) => {
    await seed(dir);
    await tearNext(dir);
    const reports = await inspectGeneration(dir);
    strictEqual(reports.length, 1);
    // This commit stands for the engine's administrative opening, whose record
    // contains the report identity. Clearing is allowed only after it resolves.
    const store = await openNodeStore(file(dir), genesis);
    try {
      await store.commit({
        commit: 2,
        row: { text: '{"commit":2}' },
        entries: [],
        records: [{ text: JSON.stringify({ openingTail: reports[0]!.identity }) }],
      });
    } finally { await store.close(); }
    const ids = reports.map((r) => r.identity);
    await killAt(dir, 'clear', step, ids);
    const after = await inspectGeneration(dir);
    strictEqual(after.filter((r) => !ids.includes(r.identity)).length, 0, `${step}: no new notice is owed`);
    await forgetRecorded(dir, ids);
    deepStrictEqual(await inspectGeneration(dir), [], `${step}: clearing can be retried`);
  });
});

test('pin 4: a second tear keeps the first pending report and has a new identity', { skip: !available }, async () => {
  await withDir(async (dir) => {
    await seed(dir);
    await tearNext(dir);
    const first = await inspectGeneration(dir);
    strictEqual(first.length, 1);
    const store = await openNodeStore(file(dir), genesis);
    try { await store.commit(plan(2)); }
    finally { await store.close(); }
    await tearNext(dir);
    const both = await inspectGeneration(dir);
    strictEqual(both.length, 2, 'the pending file is a list, never overwritten by a later tear');
    deepStrictEqual(both[0], first[0]);
    notStrictEqual(both[1]!.identity, both[0]!.identity);
    ok(both[1]!.bytes > 0);
  });
});

test('pin 4: a damaged WAL header is refused without changing the file', { skip: !available }, async () => {
  await withDir(async (dir) => {
    await seed(dir);
    await tearNext(dir);
    const log = file(dir) + '-wal';
    const damaged = readFileSync(log);
    damaged[0] = 0;
    writeFileSync(log, damaged);
    const dbBefore = readFileSync(file(dir));
    await rejects(inspectGeneration(dir), 'a header damage with no explained tear must fail closed');
    deepStrictEqual(readFileSync(log), damaged);
    deepStrictEqual(readFileSync(file(dir)), dbBefore);
  });
});

test('pin 4: frames from an earlier WAL salt are not reported as a new tear', { skip: !available }, async () => {
  await withDir(async (dir) => {
    await seed(dir);
    const makeWal = async (name: string): Promise<Buffer> => {
      const scratch = join(dir, name);
      mkdirSync(scratch);
      try {
        copyFileSync(file(dir), file(scratch));
        const store = await openNodeStore(file(scratch), genesis);
        try {
          await store.commit(plan(2));
          return readFileSync(file(scratch) + '-wal');
        } finally { await store.close(); }
      } finally { rmSync(scratch, { recursive: true, force: true }); }
    };
    const oldLog = await makeWal('old-log');
    const currentLog = await makeWal('current-log');
    notStrictEqual(oldLog.subarray(16, 24).toString('hex'), currentLog.subarray(16, 24).toString('hex'), 'fixture needs different salts');
    const pageSize = oldLog.readUInt32BE(8);
    ok(pageSize > 0 && oldLog.length >= 32 + 24 + pageSize);
    const oldFrame = oldLog.subarray(32, 32 + 24 + pageSize);
    writeFileSync(file(dir) + '-wal', Buffer.concat([currentLog, oldFrame]));
    deepStrictEqual(await inspectGeneration(dir), [], 'an older log frame is not a torn current frame');
  });
});
