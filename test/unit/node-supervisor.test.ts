// The local supervisor (M0.13): pin 10's reports over child processes, and the
// preparer's watch on the supervisor's pipe (P5, C6). Probe P5 itself is M0.13o's.
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { confirmsExit, type Run, type SupervisorReport } from '../../src/core/ports/supervisor.ts';
import { NodeSupervisor } from '../../src/adapters/node/supervisor.ts';

const stub = fileURLToPath(new URL('../support/preparer-stub.ts', import.meta.url));
const engine = fileURLToPath(new URL('../support/supervisor-engine.ts', import.meta.url));
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const run = (n = 1, life = 1): Run => ({ key: '{"occasion":"test"}', n, generation: 1, life });

/** Whether `pid` is a live process; a zombie, ended but unreaped, is not. */
function alive(pid: number): boolean {
  if (process.platform === 'linux') {
    try {
      return !/^\S+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));
    } catch {
      return false;
    }
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(check: () => boolean, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await sleep(25);
  }
  return check();
}

function supervised(watch: 'watch' | 'ignore'): { supervisor: NodeSupervisor; reports: SupervisorReport[] } {
  const supervisor = new NodeSupervisor(() => ({ command: process.execPath, args: [stub, watch], output: 'ignore' }));
  const reports: SupervisorReport[] = [];
  supervisor.onReport((report) => reports.push(report));
  return { supervisor, reports };
}

test('a killed preparer is a confirmed exit naming its run', async () => {
  const { supervisor, reports } = supervised('ignore');
  const r = run();
  supervisor.start(r);
  const pid = supervisor.pid(r);
  ok(pid !== undefined);
  await sleep(200);
  process.kill(pid, 'SIGKILL');
  ok(await until(() => reports.length > 0));
  deepStrictEqual(reports, [{ kind: 'exited', run: r }]);
  ok(confirmsExit(reports[0]!, r));
  ok(!confirmsExit(reports[0]!, run(1, 2)), 'an exit of another life confirms nothing');
  strictEqual(supervisor.pid(r), undefined, 'an exited run is forgotten');
});

test('stop closes the pipe, and a watching preparer exits', async () => {
  const { supervisor, reports } = supervised('watch');
  const r = run();
  supervisor.start(r);
  await sleep(300);
  deepStrictEqual(reports, [], 'nothing reported while it runs');
  supervisor.stop(r);
  ok(await until(() => reports.length > 0));
  deepStrictEqual(reports, [{ kind: 'exited', run: r }]);
});

test('a preparer that does not watch outlives its closed pipe (the negative control)', async () => {
  const { supervisor, reports } = supervised('ignore');
  const r = run();
  supervisor.start(r);
  const pid = supervisor.pid(r)!;
  await sleep(300);
  supervisor.stop(r);
  await sleep(500);
  deepStrictEqual(reports, []);
  ok(alive(pid));
  process.kill(pid, 'SIGKILL');
  ok(await until(() => reports.length > 0));
});

test('a launch that fails is lost, never exited', async () => {
  const supervisor = new NodeSupervisor(() => ({ command: '/nonexistent/atra-preparer', output: 'ignore' }));
  const reports: SupervisorReport[] = [];
  supervisor.onReport((report) => reports.push(report));
  const r = run();
  supervisor.start(r);
  ok(await until(() => reports.length > 0));
  await sleep(200);
  deepStrictEqual(reports, [{ kind: 'lost', run: r }]);
  ok(!confirmsExit(reports[0]!, r));
});

test('runs are refused when malformed or already started; stopping an unknown run is ignored', async () => {
  const { supervisor, reports } = supervised('watch');
  throws(() => supervisor.start({ key: 'x', n: 1, generation: 1, life: 1 }), RangeError);
  throws(() => supervisor.start({ ...run(), n: 0 }), RangeError);
  const r = run();
  supervisor.start(r);
  throws(() => supervisor.start(r), /already started/);
  supervisor.stop(run(2));
  supervisor.start(run(2));
  await sleep(300);
  supervisor.stopAll();
  ok(await until(() => reports.length === 2));
  deepStrictEqual(reports.map((report) => report.run.n).sort(), [1, 2]);
  ok(reports.every((report) => report.kind === 'exited'));
});

test('reports before a listener is named are held and delivered in order', async () => {
  const supervisor = new NodeSupervisor(() => ({ command: '/nonexistent/atra-preparer', output: 'ignore' }));
  supervisor.start(run(1));
  supervisor.start(run(2));
  await sleep(300);
  const reports: SupervisorReport[] = [];
  supervisor.onReport((report) => reports.push(report));
  deepStrictEqual(reports.map((report) => [report.kind, report.run.n]), [['lost', 1], ['lost', 2]]);
});

for (const watch of ['watch', 'ignore'] as const) {
  test(`an engine killed: a preparer ${watch === 'watch' ? 'watching its pipe exits' : 'not watching lives on'}`, { skip: process.platform === 'win32' }, async () => {
    const child = spawn(process.execPath, [engine, watch], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += String(d)));
    ok(await until(() => out.includes('\n')), 'the engine started its preparer');
    const pid = Number(out.trim());
    ok(Number.isSafeInteger(pid) && pid > 0);
    await sleep(200);
    child.kill('SIGKILL');
    try {
      if (watch === 'watch') ok(await until(() => !alive(pid)), 'the preparer died with its engine');
      else {
        await sleep(800);
        ok(alive(pid), 'without the watch the preparer is orphaned');
      }
    } finally {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
  });
}
