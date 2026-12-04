// The local log inspector (Part 11, pin 4): its reading of SQLite's log, the header
// checks, the lock, the pending list and the cut tail. The crash tests are the
// oracle's (test/oracles/inspector-crash.test.ts).
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  forgetRecorded,
  GenerationLocked,
  inspectGeneration,
  inspectHeld,
  lockGeneration,
  LogDamaged,
  openGeneration,
  PENDING_FILE,
  readWal,
  STORE_FILE,
  type InspectorStep,
} from '../../src/adapters/node/log-inspector.ts';
import { DurabilityUnsupported } from '../../src/adapters/node/durability.ts';
import { openNodeStore, type NodeStore } from '../../src/adapters/node/store.ts';
import { asHost } from '../support/host.ts';

const genesis = '{"campaign":"inspector-unit"}';

// What this host's directory barrier is reported as: a barrier only where one runs
// (Part 11, section 19); Windows runs these tests under the opt-in and has none.
const barrier = process.platform === 'win32' ? 'unsupported' : 'synced';
const pendingDir = `pending-dir-${barrier}` as const;
const clearDir = `clear-dir-${barrier}` as const;

function withDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-unit-'));
  try { fn(dir); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

function sub(dir: string, name: string): string {
  const path = join(dir, name);
  mkdirSync(path);
  return path;
}

const db = (dir: string): string => join(dir, STORE_FILE);
const wal = (dir: string): string => db(dir) + '-wal';

/** A commit with `n` entries of `size` characters each. */
function plan(store: NodeStore, n: number, size: number) {
  return store.head().then((head) => ({
    commit: head.commit + 1,
    row: { text: `{"commit":${head.commit + 1}}` },
    entries: Array.from({ length: n }, (_, i) => ({ seq: head.seq + 1 + i, text: JSON.stringify({ pad: 'x'.repeat(size) }) })),
    records: [],
  }));
}

/** Copies a live store's files, as a kill would leave them: the log is not checkpointed. */
function snapshot(from: string, to: string): void {
  for (const suffix of ['', '-wal']) if (existsSync(db(from) + suffix)) copyFileSync(db(from) + suffix, db(to) + suffix);
}

/** Sets the header's checksum to match its first 24 bytes, little-endian words, as SQLite writes on this machine. */
function reseal(header: Buffer): void {
  let s0 = 0, s1 = 0;
  for (let i = 0; i < 24; i += 8) {
    s0 = (s0 + header.readUInt32LE(i) + s1) >>> 0;
    s1 = (s1 + header.readUInt32LE(i + 4) + s0) >>> 0;
  }
  header.writeUInt32BE(s0, 24);
  header.writeUInt32BE(s1, 28);
}

/**
 * A generation whose log holds commit 1 whole and then a torn commit 2 of the same
 * log instance (same salts), the case a kill mid-commit leaves. Returns the log's
 * length up to commit 1.
 */
async function tornInSameLog(dir: string, entries = 20, size = 2000): Promise<number> {
  const live = sub(dir, 'live');
  const store = openNodeStore(db(live), genesis);
  try {
    await store.commit(await plan(store, 1, 10));
    snapshot(live, dir);
    const before = readFileSync(wal(live)).length;
    await store.commit(await plan(store, entries, size));
    const after = readFileSync(wal(live));
    ok(after.length > before + 64, 'commit 2 appended to the same log');
    writeFileSync(wal(dir), Buffer.concat([readFileSync(wal(dir)), after.subarray(before, after.length - 37)]));
    return before;
  } finally {
    store.close();
    rmSync(live, { recursive: true, force: true });
  }
}

test('a whole log reads as SQLite reads it: every commit, no tail', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-unit-'));
  try {
    const store = openNodeStore(db(dir), genesis);
    try {
      for (let i = 0; i < 3; i++) await store.commit(await plan(store, 2, 100));
      const bytes = readFileSync(wal(dir));
      const reading = readWal(bytes);
      strictEqual(reading.committedEnd, bytes.length);
      ok(reading.committedFrames >= 3);
      strictEqual(reading.tail, null);
      strictEqual(reading.pageSize, bytes.readUInt32BE(8));
      strictEqual(reading.salts, bytes.subarray(16, 24).toString('hex'));
    } finally { store.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an empty or missing log has nothing to report', () => {
  withDir((dir) => {
    deepStrictEqual(readWal(new Uint8Array(0)).tail, null);
    deepStrictEqual(inspectGeneration(dir), []);
    ok(!existsSync(join(dir, PENDING_FILE)), 'nothing pending is written');
  });
});

test('a torn commit in the same log is one tear, at the committed end, then cut away', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-unit-'));
  try {
    const end = await tornInSameLog(dir);
    const torn = readFileSync(wal(dir));
    const reading = readWal(torn);
    strictEqual(reading.committedEnd, end);
    strictEqual(reading.tail?.offset, end);
    strictEqual(reading.tail?.report.bytes, torn.length - end);
    ok(reading.tail?.report.identity.includes(reading.salts!), 'the identity names the log instance');
    ok(reading.tail?.report.identity.includes(`:${end}+`), 'and the offset');

    const steps: InspectorStep[] = [];
    const reports = inspectGeneration(dir, (s) => steps.push(s));
    deepStrictEqual(reports, [reading.tail!.report]);
    deepStrictEqual(steps, ['locked', 'header-checked', 'tail-found', 'pending-temp-written', 'pending-temp-synced', 'pending-renamed', pendingDir, 'tail-truncated']);
    strictEqual(readFileSync(wal(dir)).length, end, 'the log is cut to its committed end');
    deepStrictEqual(readFileSync(wal(dir)), torn.subarray(0, end), 'and nothing before it changes');
    deepStrictEqual(inspectGeneration(dir), reports, 'seen again, it is still the one report');

    const store = openNodeStore(db(dir), genesis);
    try { deepStrictEqual(await store.head(), { commit: 1, seq: 1 }); }
    finally { store.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('why the tail is cut: left in place, a smaller next commit leaves fragments that read as a new tear', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-unit-'));
  try {
    await tornInSameLog(dir);
    const first = readWal(readFileSync(wal(dir))).tail!;

    // Without the inspector: SQLite drops the tail logically, then appends the next
    // commit over its start, leaving the rest of the old tear behind it.
    const raw = sub(dir, 'raw'), rawAfter = sub(dir, 'raw-after');
    snapshot(dir, raw);
    const bare = openNodeStore(db(raw), genesis);
    try {
      await bare.commit(await plan(bare, 1, 10));
      snapshot(raw, rawAfter);
    } finally { bare.close(); }
    const fragment = readWal(readFileSync(wal(rawAfter))).tail;
    ok(fragment !== null && fragment.report.identity !== first.report.identity, 'a fragment of the old tear reads as another');

    // With it: the tear is reported once, cut, and the next commit leaves nothing.
    const inspected = sub(dir, 'inspected'), after = sub(dir, 'after');
    snapshot(dir, inspected);
    deepStrictEqual(inspectGeneration(inspected), [first.report]);
    const store = openNodeStore(db(inspected), genesis);
    try {
      await store.commit(await plan(store, 1, 10));
      snapshot(inspected, after);
    } finally { store.close(); }
    strictEqual(readWal(readFileSync(wal(after))).tail, null);
    deepStrictEqual(inspectGeneration(after), [], 'no second notice');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('whole frames of a commit that never finished are a tear: SQLite drops them too', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-unit-'));
  try {
    const end = await tornInSameLog(dir);
    const bytes = readFileSync(wal(dir));
    const frame = 24 + bytes.readUInt32BE(8);
    const whole = end + Math.floor((bytes.length - end) / frame) * frame;
    ok(whole - end >= frame, 'the fixture has at least one whole uncommitted frame');
    const reading = readWal(bytes.subarray(0, whole));
    strictEqual(reading.committedEnd, end);
    strictEqual(reading.tail?.report.bytes, whole - end);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a tear ends where an earlier log instance\'s frames begin: they are neither counted nor hashed (M0 round 1, G6)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-unit-'));
  try {
    const end = await tornInSameLog(dir);
    const bytes = readFileSync(wal(dir));
    const frame = 24 + bytes.readUInt32BE(8);
    ok(bytes.length - end >= 3 * frame, 'the fixture has at least three whole uncommitted frames');
    // One frame of this log instance, then two whole frames carrying other salts, as a
    // reused log's leftovers from before its last reset would.
    const current = bytes.subarray(end, end + frame);
    const leftover = (i: number): Buffer => {
      const f = Buffer.from(bytes.subarray(end + i * frame, end + (i + 1) * frame));
      f.writeUInt32BE((f.readUInt32BE(8) ^ 0x5a5a5a5a) >>> 0, 8);
      f.writeUInt32BE((f.readUInt32BE(12) ^ 0xa5a5a5a5) >>> 0, 12);
      return f;
    };
    const head = bytes.subarray(0, end);
    const reused = Buffer.concat([head, current, leftover(1), leftover(2)]);
    const reading = readWal(reused);
    strictEqual(reading.committedEnd, end);
    strictEqual(reading.tail?.offset, end);
    strictEqual(reading.tail?.report.bytes, frame, 'only the current instance\'s frame is the tear');
    // Its identity is the identity of that frame alone, as if the leftovers were not there.
    deepStrictEqual(reading.tail?.report, readWal(Buffer.concat([head, current])).tail?.report);

    // A last fragment too short to carry any salt byte (<= 8 bytes) belongs to this instance;
    // a longer one with any differing salt byte does not.
    const short = Buffer.concat([head, current, Buffer.alloc(8, 1)]);
    strictEqual(readWal(short).tail?.report.bytes, frame + 8);
    const oldFragment = Buffer.concat([head, current, leftover(1).subarray(0, 100)]);
    strictEqual(readWal(oldFragment).tail?.report.bytes, frame);
    const ownFragment = Buffer.concat([head, current, bytes.subarray(end + frame, end + frame + 100)]);
    strictEqual(readWal(ownFragment).tail?.report.bytes, frame + 100);
    // A fragment shorter than a frame header is compared byte-by-byte across every salt
    // byte it holds (offsets 8..15 against header bytes 16..23; M0.F2.2): 9–11 bytes
    // hold a prefix of salt1, 13–15 bytes hold salt1 and a prefix of salt2, and 12/16+
    // hold whole salt words. Any differing byte excludes it, after a current frame or alone.
    for (const n of [9, 10, 11, 12, 16, 20, 23]) {
      const old = leftover(1).subarray(0, n);
      const after = readWal(Buffer.concat([head, current, old])).tail?.report;
      deepStrictEqual(after, readWal(Buffer.concat([head, current])).tail?.report, `${n}-byte old fragment after a frame`);
      strictEqual(readWal(Buffer.concat([head, old])).tail, null, `${n}-byte old fragment alone`);
      const own = bytes.subarray(end + frame, end + frame + n);
      strictEqual(readWal(Buffer.concat([head, current, own])).tail?.report.bytes, frame + n, `${n}-byte own fragment after a frame`);
      strictEqual(readWal(Buffer.concat([head, own])).tail?.report.bytes, n, `${n}-byte own fragment alone`);
    }
    // Partial second salt (13–15 bytes): salt1 matches, only the visible prefix of salt2 differs.
    const oldSalt2 = Buffer.from(bytes.subarray(end + frame, end + frame + 16));
    oldSalt2.writeUInt32BE((oldSalt2.readUInt32BE(12) ^ 0xa5a5a5a5) >>> 0, 12);
    for (const n of [13, 14, 15]) {
      const old = oldSalt2.subarray(0, n);
      deepStrictEqual(readWal(Buffer.concat([head, current, old])).tail?.report, readWal(Buffer.concat([head, current])).tail?.report, `${n}-byte old salt2 fragment after a frame`);
      strictEqual(readWal(Buffer.concat([head, old])).tail, null, `${n}-byte old salt2 fragment alone`);
      const own = bytes.subarray(end + frame, end + frame + n);
      strictEqual(readWal(Buffer.concat([head, current, own])).tail?.report.bytes, frame + n, `${n}-byte own salt2 fragment after a frame`);
      strictEqual(readWal(Buffer.concat([head, own])).tail?.report.bytes, n, `${n}-byte own salt2 fragment alone`);
    }
    // A single differing byte at any salt offset (8..15) excludes a fragment of length offset + 1.
    for (let pos = 8; pos < 16; pos += 1) {
      const oneByteOff = Buffer.from(bytes.subarray(end + frame, end + frame + pos + 1));
      oneByteOff[pos] = oneByteOff[pos]! ^ 0x01;
      strictEqual(readWal(Buffer.concat([head, oneByteOff])).tail, null, `single differing salt byte at offset ${pos}`);
    }
    // Eight bytes hold no salt bytes at all, so they stay with this instance.
    strictEqual(readWal(Buffer.concat([head, current, leftover(1).subarray(0, 8)])).tail?.report.bytes, frame + 8);
    strictEqual(readWal(Buffer.concat([head, leftover(1).subarray(0, 8)])).tail?.report.bytes, 8);

    // Inspected, the report names only the tear, and the cut still goes back to the committed end.
    writeFileSync(wal(dir), reused);
    deepStrictEqual(inspectGeneration(dir), [reading.tail!.report]);
    strictEqual(readFileSync(wal(dir)).length, end);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a retry after a kill between the pending list\'s rename and its directory\'s fsync syncs the directory before the cut (M0 round 1, S3)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-unit-'));
  try {
    const end = await tornInSameLog(dir);
    const first: InspectorStep[] = [];
    const killed = new Error('killed after the rename');
    throws(
      () => openGeneration(dir, genesis, (step) => {
        first.push(step);
        if (step === 'pending-renamed') throw killed;
      }),
      (e: unknown) => e === killed,
    );
    deepStrictEqual(first, ['locked', 'header-checked', 'tail-found', 'pending-temp-written', 'pending-temp-synced', 'pending-renamed']);
    ok(existsSync(join(dir, PENDING_FILE)), 'the report is visible to the next opening');
    ok(readFileSync(wal(dir)).length > end, 'and the tear is still in the log');

    // The next opening finds the report already pending: it makes the directory durable, then cuts.
    const second: InspectorStep[] = [];
    const opened = openGeneration(dir, genesis, (step) => second.push(step));
    try {
      deepStrictEqual(second, ['locked', 'header-checked', 'tail-found', pendingDir, 'tail-truncated']);
      strictEqual(opened.pending.length, 1);
      strictEqual(readFileSync(wal(dir)).length, end);
    } finally { opened.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the store an opening hands the engine reports the pending tails through the port, live (M0 round 1, S5 = G5)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-unit-'));
  try {
    await tornInSameLog(dir);
    const opened = openGeneration(dir, genesis);
    let identity: string;
    try {
      strictEqual(opened.pending.length, 1);
      identity = opened.pending[0]!.identity;
      deepStrictEqual(await opened.store.tails(), opened.pending, 'at opening');
      // Not forgotten before the opening's commit is durable: the next opening still sees it.
    } finally { opened.close(); }

    const retry = openGeneration(dir, genesis);
    try {
      deepStrictEqual(await retry.store.tails(), [{ identity, bytes: retry.pending[0]!.bytes }], 'on retry, still pending');
      retry.forgetRecorded(['unknown']);
      deepStrictEqual((await retry.store.tails()).map((t) => t.identity), [identity], 'forgetting another identity changes nothing');
      retry.forgetRecorded([identity]);
      deepStrictEqual(await retry.store.tails(), [], 'after recording and forgetting');
      deepStrictEqual(retry.pending.length, 1, 'the opening\'s own list is what it was at opening');
    } finally { retry.close(); }

    const after = openGeneration(dir, genesis);
    try { deepStrictEqual(await after.store.tails(), []); }
    finally { after.close(); }

    // A bare store, opened without the inspector, can observe none.
    const bare = openNodeStore(db(dir), genesis);
    try { deepStrictEqual(await bare.tails(), []); }
    finally { bare.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a log shorter than its header is a tear at offset 0', () => {
  const reading = readWal(new Uint8Array(10).fill(7));
  strictEqual(reading.committedEnd, 0);
  strictEqual(reading.tail?.offset, 0);
  strictEqual(reading.tail?.report.bytes, 10);
  ok(reading.tail?.report.identity.startsWith('wal:none:0+10:'));
});

test('a damaged header fails closed: magic, version, page size before checksum, checksum', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-unit-'));
  try {
    const store = openNodeStore(db(dir), genesis);
    let bytes: Buffer;
    try {
      await store.commit(await plan(store, 1, 10));
      bytes = readFileSync(wal(dir));
    } finally { store.close(); }
    const damaged = (edit: (b: Buffer) => void): Buffer => {
      const b = Buffer.from(bytes);
      edit(b);
      return b;
    };
    throws(() => readWal(damaged((b) => b.writeUInt32BE(0x12345678, 0))), /magic/);
    throws(() => readWal(damaged((b) => { b.writeUInt32BE(3007001, 4); reseal(b); })), /version/);
    // The checksum is made to match, so only the page size is wrong: it is refused for that.
    for (const size of [1000, 256, 131072, 0]) {
      throws(() => readWal(damaged((b) => { b.writeUInt32BE(size, 8); reseal(b); })), /page size/, `page size ${size}`);
    }
    throws(() => readWal(damaged((b) => { b[20] = b[20]! ^ 1; })), /checksum/);
    throws(() => readWal(damaged((b) => { b[20] = b[20]! ^ 1; })), LogDamaged);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the generation lock: held, the inspector and clearing are refused; released, they run', () => {
  withDir((dir) => {
    const lock = lockGeneration(dir);
    try {
      throws(() => inspectGeneration(dir), GenerationLocked);
      throws(() => forgetRecorded(dir, ['x']), GenerationLocked);
      throws(() => lockGeneration(dir), GenerationLocked);
    } finally { lock.release(); }
    lock.release();
    deepStrictEqual(inspectGeneration(dir), []);
  });
});

test('a damaged pending list fails closed and is left as it is', () => {
  withDir((dir) => {
    for (const text of ['{"reports":[', '{"reports":[{"identity":"a","bytes":0}]}', '{"reports":[{"identity":"a","bytes":1,"x":1}]}', '{"reports":{},"x":1}', '{"reports":[],"reports":[]}']) {
      writeFileSync(join(dir, PENDING_FILE), text);
      throws(() => inspectGeneration(dir), LogDamaged, text);
      strictEqual(readFileSync(join(dir, PENDING_FILE), 'utf8'), text);
    }
  });
});

test('forgetting keeps the reports not yet recorded, in order, and ignores the unknown', () => {
  withDir((dir) => {
    const a = { identity: 'wal:00:32+5:aa', bytes: 5 }, b = { identity: 'wal:00:64+7:bb', bytes: 7 };
    writeFileSync(join(dir, PENDING_FILE), JSON.stringify({ reports: [a, b] }));
    const steps: InspectorStep[] = [];
    forgetRecorded(dir, [a.identity, 'not-pending'], (s) => steps.push(s));
    deepStrictEqual(steps, ['pending-cleared', clearDir]);
    deepStrictEqual(inspectGeneration(dir), [b]);
    forgetRecorded(dir, ['not-pending']);
    deepStrictEqual(inspectGeneration(dir), [b], 'nothing recorded, nothing forgotten');
    forgetRecorded(dir, [b.identity]);
    ok(!existsSync(join(dir, PENDING_FILE)), 'the last report forgotten removes the file');
    deepStrictEqual(inspectGeneration(dir), []);
  });
});

/** Another process tries to take the generation's lock; returns the error's name, or 'locked' if it got it. */
function otherProcessLocks(dir: string): string {
  const adapter = new URL('../../src/adapters/node/log-inspector.ts', import.meta.url).href;
  const script = `import { lockGeneration } from ${JSON.stringify(adapter)};
try { lockGeneration(process.argv[1]).release(); console.log('locked'); }
catch (e) { console.log(e.name); }`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, dir], { encoding: 'utf8' });
  strictEqual(child.status, 0, child.stderr);
  return child.stdout.trim();
}

test('the opening holds one lock from inspection through its store: no second opener gets in between', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-unit-'));
  try {
    const end = await tornInSameLog(dir);
    const expected = readWal(readFileSync(wal(dir))).tail!.report;
    const steps: InspectorStep[] = [];
    const opened = openGeneration(dir, genesis, (s) => steps.push(s));
    try {
      deepStrictEqual(opened.pending, [expected]);
      strictEqual(steps[0], 'locked');
      strictEqual(steps.at(-1), 'tail-truncated');
      deepStrictEqual(await opened.store.head(), { commit: 1, seq: 1 }, 'the store opened on the inspected log');
      strictEqual(readFileSync(wal(dir)).length, end);

      // A second opener, in this process or another, is refused before it reads or
      // writes anything, while this store is live and writing.
      await opened.store.commit(await plan(opened.store, 1, 10));
      const live = readFileSync(wal(dir));
      throws(() => openGeneration(dir, genesis), GenerationLocked);
      throws(() => inspectGeneration(dir), GenerationLocked);
      throws(() => forgetRecorded(dir, [expected.identity]), GenerationLocked);
      throws(() => lockGeneration(dir), GenerationLocked);
      strictEqual(otherProcessLocks(dir), 'GenerationLocked');
      deepStrictEqual(readFileSync(wal(dir)), live, 'the refused openers changed nothing in the log');

      // The opening's record is durable: it forgets the report under the lock it holds.
      opened.forgetRecorded([expected.identity]);
      ok(!existsSync(join(dir, PENDING_FILE)), 'the report is forgotten');
      throws(() => lockGeneration(dir), GenerationLocked, 'and the lock is still held');
    } finally { opened.close(); }

    strictEqual(otherProcessLocks(dir), 'locked', 'closed, the lock is released');
    const again = openGeneration(dir, genesis);
    try {
      deepStrictEqual(again.pending, [], 'no second notice');
      deepStrictEqual(await again.store.head(), { commit: 2, seq: 2 });
    } finally { again.close(); }
    again.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an opening refused for a damaged log opens no store and releases its lock', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-unit-'));
  try {
    const live = sub(dir, 'live');
    const store = openNodeStore(db(live), genesis);
    try {
      await store.commit(await plan(store, 1, 10));
      snapshot(live, dir);
    } finally { store.close(); }
    const damaged = readFileSync(wal(dir));
    damaged.writeUInt32BE(0x12345678, 0);
    writeFileSync(wal(dir), damaged);
    const before = readFileSync(db(dir));
    throws(() => openGeneration(dir, genesis), LogDamaged);
    deepStrictEqual(readFileSync(wal(dir)), damaged, 'the log is left as it is');
    deepStrictEqual(readFileSync(db(dir)), before, 'and the store was never opened');
    lockGeneration(dir).release();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('inspecting under a held lock keeps it held; a released lock is refused', () => {
  withDir((dir) => {
    const lock = lockGeneration(dir);
    try {
      deepStrictEqual(inspectHeld(lock), []);
      ok(lock.held);
      throws(() => lockGeneration(dir), GenerationLocked);
    } finally { lock.release(); }
    strictEqual(lock.held, false);
    throws(() => inspectHeld(lock), /released/);
  });
});

// Part 11, section 19: a directory barrier that didn't run is never reported as one
// that did, and a Windows host without the opt-in refuses before writing anything.

test('section 19: a POSIX host reports its directory barriers as performed', { skip: process.platform === 'win32' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-unit-'));
  try {
    await tornInSameLog(dir);
    const steps: InspectorStep[] = [];
    const reports = inspectGeneration(dir, (s) => steps.push(s));
    ok(steps.includes('pending-dir-synced'));
    ok(!steps.some((s) => s.endsWith('-unsupported')));
    const cleared: InspectorStep[] = [];
    forgetRecorded(dir, reports.map((r) => r.identity), (s) => cleared.push(s));
    deepStrictEqual(cleared, ['pending-cleared', 'clear-dir-synced']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('section 19: on Windows under the opt-in, a skipped directory sync is reported as unsupported, never as synced', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-unit-'));
  try {
    const end = await tornInSameLog(dir);
    await asHost('win32', true, () => {
      const steps: InspectorStep[] = [];
      const reports = inspectGeneration(dir, (s) => steps.push(s));
      deepStrictEqual(steps, ['locked', 'header-checked', 'tail-found', 'pending-temp-written', 'pending-temp-synced', 'pending-renamed', 'pending-dir-unsupported', 'tail-truncated']);
      strictEqual(reports.length, 1);
      strictEqual(readFileSync(wal(dir)).length, end, 'integrity is unchanged: the tear is reported, then cut');
      const cleared: InspectorStep[] = [];
      forgetRecorded(dir, reports.map((r) => r.identity), (s) => cleared.push(s));
      deepStrictEqual(cleared, ['pending-cleared', 'clear-dir-unsupported']);
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('section 19: on Windows without the opt-in, the inspector refuses before it touches the generation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atra-inspector-unit-'));
  try {
    await tornInSameLog(dir);
    const before = readFileSync(wal(dir));
    await asHost('win32', false, () => {
      const steps: InspectorStep[] = [];
      throws(() => inspectGeneration(dir, (s) => steps.push(s)), DurabilityUnsupported);
      throws(() => openGeneration(dir, genesis, (s) => steps.push(s)), DurabilityUnsupported);
      throws(() => forgetRecorded(dir, ['any'], (s) => steps.push(s)), DurabilityUnsupported);
      throws(() => lockGeneration(dir), DurabilityUnsupported);
      deepStrictEqual(steps, [], 'not even the lock is taken');
    });
    deepStrictEqual(readFileSync(wal(dir)), before, 'the torn log is untouched');
    ok(!existsSync(join(dir, PENDING_FILE)), 'no report is written');
    ok(!existsSync(join(dir, 'inspector.lock')), 'no lock file is created');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
