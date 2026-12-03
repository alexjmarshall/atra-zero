// P3: a journal intent reserves a generation, installation renames a complete
// directory, and a witness follows it. Kills at every boundary may spend a
// reservation, but may never open a partial image or move the counter back.
import { deepStrictEqual, notStrictEqual, ok, strictEqual } from 'node:assert';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { generationProbe, nodeGenerationsAvailable, type CopyRef, type RestoreStep } from '../support/generation-driver.ts';

const available = nodeGenerationsAvailable();
const child = fileURLToPath(new URL('./generation-restore-child.ts', import.meta.url));

async function withDir(fn: (root: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'atra-generation-'));
  try { await fn(root); }
  finally { rmSync(root, { recursive: true, force: true }); }
}

async function killRestore(root: string, copy: CopyRef, step: RestoreStep): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const proc = spawn(process.execPath, [child, root, JSON.stringify(copy), step], { stdio: ['ignore', 'pipe', 'pipe'] });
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
      if (!killed || error) reject(new Error(`restore did not reach ${step}: exit ${code}, stdout ${output}, stderr ${error}`));
      else resolve();
    });
  });
}

const cuts: RestoreStep[] = ['after-intent', 'mid-build', 'before-rename', 'after-rename', 'after-witness'];

test('P3: kills at each restore boundary open only the old or whole new generation', { skip: !available }, async () => {
  for (const step of cuts) await withDir(async (root) => {
    const probe = await generationProbe(root);
    await probe.seed(60);
    const first = await probe.open();
    deepStrictEqual([first.counter, first.generation, first.head, first.latestWitnessGeneration], [1, 1, 60, 1]);
    const copy = await probe.takeCopy(40);
    ok(copy.identity.length > 0);
    strictEqual(copy.at, 40);
    strictEqual((await probe.takeCopy(40)).identity, copy.identity, 'the same prefix has one copy identity');
    await killRestore(root, copy, step);
    const after = await probe.open();
    strictEqual(after.counter, 2, `${step}: intent spends one reservation`);
    strictEqual(after.latestIntentGeneration, 2);
    const installed = step === 'after-rename' || step === 'after-witness';
    strictEqual(after.generation, installed ? 2 : 1, `${step}: only a whole image opens`);
    strictEqual(after.head, installed ? 41 : 60, `${step}: new image has copy through 40 and its generation record`);
    strictEqual(after.latestWitnessGeneration, installed ? 2 : 1, `${step}: installed image is witnessed before opening`);
    deepStrictEqual(await probe.open(), after, `${step}: repeated opening changes no decision`);
  });
});

test('P3: restoring the same copy twice spends two generations and keeps the counter rising', { skip: !available }, async () => {
  await withDir(async (root) => {
    const probe = await generationProbe(root);
    await probe.seed(60);
    const copy = await probe.takeCopy(40);
    await probe.restore(copy);
    const first = await probe.open();
    deepStrictEqual([first.counter, first.generation, first.head], [2, 2, 41]);
    await probe.restore(copy);
    const second = await probe.open();
    deepStrictEqual([second.counter, second.generation, second.head], [3, 3, 41]);
    notStrictEqual(second.generation, first.generation);
  });
});

test('P3: a damaged checked copy is refused without installing it', { skip: !available }, async () => {
  await withDir(async (root) => {
    const probe = await generationProbe(root);
    await probe.seed(60);
    const copy = await probe.takeCopy(40);
    const before = await probe.open();
    const bytes = readFileSync(copy.file);
    const damaged = Buffer.from(bytes);
    damaged[Math.floor(damaged.length / 2)] ^= 1;
    writeFileSync(copy.file, damaged);
    let refused = false;
    try { await probe.restore(copy); }
    catch { refused = true; }
    ok(refused, 'a damaged copy must not install');
    const after = await probe.open();
    deepStrictEqual([after.generation, after.head], [before.generation, before.head], 'a failed copy was not installed');
    ok(after.counter >= before.counter, 'the restore counter never decreases');
  });
});
