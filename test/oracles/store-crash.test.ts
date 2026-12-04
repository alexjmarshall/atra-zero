// P1 and P1b against the real Node adapter through the Store port. P1 proves
// process-kill atomicity and lost-report recovery; P1b separately observes a
// sync syscall before a durable report. A kill cannot stand in for power loss.
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { nodeStoreAvailable, openNodeStore } from '../support/node-store-driver.ts';
import { probeGenesis, probePlan } from './store-probe-writer.ts';

const childFile = fileURLToPath(new URL('./store-probe-writer.ts', import.meta.url));
const available = nodeStoreAvailable();

// CI uses short runs. To rerun P1's full measured workload on Linux:
// ATRA_P1_KILLS=400 ATRA_P1_TEARS=200 npm test
function count(name: string, fallback: number): number {
  const value = process.env[name];
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new RangeError(`${name} must be a positive integer`);
  return parsed;
}

const kills = count('ATRA_P1_KILLS', 12);
const tears = count('ATRA_P1_TEARS', 2);

function* cutBytes(length: number): Generator<number> {
  let state = 0x70a15eed;
  for (;;) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    yield 1 + ((state >>> 0) % (length - 1));
  }
}

async function history(file: string): Promise<number> {
  const store = await openNodeStore(file, probeGenesis);
  try {
    strictEqual(await store.genesis(), probeGenesis);
    const head = await store.head();
    strictEqual(head.seq, head.commit);
    const commits = head.commit ? await store.commits(1, head.commit) : [];
    for (let n = 1; n <= head.commit; n++) deepStrictEqual(commits[n - 1], probePlan(n));
    return head.commit;
  } finally {
    await store.close();
  }
}

async function killedWriter(file: string, delay: number): Promise<number> {
  return new Promise((resolve, reject) => {
    // The Windows test opt-in announces its durability limit. The adapter tests
    // check that warning. Suppress only its code in this killed child so other
    // stderr output still fails the oracle.
    const args = ['--disable-warning=ATRA_ZERO_DIRECTORY_DURABILITY', childFile, 'loop', file];
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let ack = 0, out = '', err = '', killed = false;
    let timer: NodeJS.Timeout | undefined;
    const watchdog = setTimeout(() => child.kill('SIGKILL'), 5000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
      const lines = out.split('\n');
      out = lines.pop() ?? '';
      for (const line of lines) if (line.startsWith('R ')) {
        ack = Math.max(ack, Number(line.slice(2)));
        if (!timer) timer = setTimeout(() => { killed = child.kill('SIGKILL'); }, delay);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { err += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      clearTimeout(watchdog);
      if (!killed || err || ack === 0) reject(new Error(`writer stopped without a tested kill: code ${code}, ack ${ack}, stderr ${err}`));
      else resolve(ack);
    });
  });
}

test('P1: killed writers leave a whole prefix, including any durable lost reply', { skip: !available }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-p1-'));
  const file = join(dir, 'store.sqlite');
  try {
    let prior = 0;
    for (let trial = 0; trial < kills; trial++) {
      const ack = await killedWriter(file, trial % 4);
      const present = await history(file);
      ok(present >= prior, 'durable prefix went backwards');
      ok(present >= ack, 'a reported commit disappeared');
      ok(present <= ack + 1, 'more than one unreported commit appeared');
      prior = present;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('P1: a partial next WAL frame never becomes a partial commit', { skip: !available }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-p1-tail-'));
  const original = join(dir, 'store.sqlite');
  const scratch = join(dir, 'scratch');
  try {
    const store = await openNodeStore(original, probeGenesis);
    await store.commit(probePlan(1));
    await store.close();
    // Copy the actual database and WAL, then make a genuine next frame on the
    // copy. A synthetic random tail would prove less about SQLite recovery.
    const fs = await import('node:fs');
    fs.mkdirSync(scratch);
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(original + suffix)) fs.copyFileSync(original + suffix, join(scratch, 'store.sqlite' + suffix));
    }
    const copied = join(scratch, 'store.sqlite');
    const before = fs.existsSync(copied + '-wal') ? readFileSync(copied + '-wal') : Buffer.alloc(0);
    const next = await openNodeStore(copied, probeGenesis);
    await next.commit(probePlan(2));
    const after = readFileSync(copied + '-wal');
    await next.close();
    const sameLog = before.length >= 32 && after.subarray(0, 32).equals(before.subarray(0, 32));
    const delta = sameLog ? after.subarray(before.length) : after;
    ok(delta.length > 1, 'next commit produced no WAL bytes');
    const cuts = cutBytes(delta.length);
    for (let trial = 0; trial < tears; trial++) {
      const trialFile = join(dir, `torn-${trial}.sqlite`);
      for (const suffix of ['', '-wal', '-shm']) {
        if (fs.existsSync(original + suffix)) fs.copyFileSync(original + suffix, trialFile + suffix);
      }
      const cut = cuts.next().value!;
      if (sameLog) fs.appendFileSync(trialFile + '-wal', delta.subarray(0, cut));
      else writeFileSync(trialFile + '-wal', delta.subarray(0, cut));
      strictEqual(await history(trialFile), 1, `tear ${trial} at byte ${cut}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('P1b: FULL syncs a warm WAL commit before its report; NORMAL does not', { skip: !available || process.platform !== 'linux' }, async () => {
  strictEqual(spawnSync('strace', ['-V'], { stdio: 'ignore' }).status, 0, 'Linux CI must install strace to run P1b');
  const dir = mkdtempSync(join(tmpdir(), 'atra-p1b-'));
  try {
    const file = join(dir, 'store.sqlite');
    const setup = await openNodeStore(file, probeGenesis);
    await setup.commit(probePlan(1));
    await setup.close();
    function syncs(mode: 'trace' | 'trace-normal', database: string): number {
      const trace = join(dir, `${mode}.strace.txt`);
      const run = spawnSync('strace', ['-f', '-tt', '-s', '120', '-e', 'trace=fsync,fdatasync,write', '-o', trace, process.execPath, childFile, mode, database], { encoding: 'utf8' });
      strictEqual(run.status, 0, run.stderr);
      const lines = readFileSync(trace, 'utf8').split('\n');
      const begin = lines.findIndex((line) => line.includes('P1B BEGIN'));
      const end = lines.findIndex((line, i) => i > begin && line.includes('P1B END'));
      ok(begin >= 0 && end > begin, `${mode}: commit markers absent from trace`);
      return lines.slice(begin + 1, end).filter((line) => /\b(fsync|fdatasync)\(/.test(line) && /\)\s+=\s+0/.test(line)).length;
    }
    ok(syncs('trace', file) >= 1, 'FULL gave no successful sync before the durable report');
    strictEqual(syncs('trace-normal', join(dir, 'normal.sqlite')), 0, 'NORMAL control synced: the trace cannot distinguish it from FULL');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
