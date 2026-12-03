// Probe P5 (Part 8, section 7, R9; Part 11, section 8, pin 10, and C6):
// atra-rpg's `design/zero-runtime-probes/probes/p5-supervisor.mjs` rewritten
// against the supervisor port and NodeSupervisor.
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { NodeSupervisor } from '../../src/adapters/node/supervisor.ts';
import { confirmsExit, type Run, type SupervisorReport } from '../../src/core/ports/supervisor.ts';

const preparerScript = fileURLToPath(new URL('./supervisor-p5-preparer.ts', import.meta.url));
const engineScript = fileURLToPath(new URL('./supervisor-p5-engine.ts', import.meta.url));
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
let nextEndpoint = 0;

const makeRun = (n = 1, life = 1, generation = 1, key = '{"occasion":"p5"}'): Run => ({
  key,
  n,
  generation,
  life,
});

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

interface Harness {
  readonly endpoint: string;
  readonly connections: net.Socket[];
  readonly hellos: { hello: string; pid: number }[];
  readonly submissions: string[];
  readonly closedCount: () => number;
  close(): Promise<void>;
}

async function startHarness(): Promise<Harness> {
  const connections: net.Socket[] = [];
  const hellos: { hello: string; pid: number }[] = [];
  const submissions: string[] = [];
  let closed = 0;

  const dir = process.platform === 'win32' ? null : mkdtempSync(join(tmpdir(), 'atra-p5-'));
  const endpoint =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\atra-p5-${process.pid}-${++nextEndpoint}`
      : join(dir!, 'p5.sock');

  const server = net.createServer((socket) => {
    connections.push(socket);
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      let nl = buffer.indexOf('\n');
      while (nl !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line.length > 0) {
          const msg = JSON.parse(line) as { hello?: string; pid?: number; submission?: string };
          if (msg.hello !== undefined && msg.pid !== undefined) hellos.push({ hello: msg.hello, pid: msg.pid });
          if (msg.submission !== undefined) submissions.push(msg.submission);
        }
        nl = buffer.indexOf('\n');
      }
    });
    socket.on('close', () => {
      closed++;
    });
  });

  await new Promise<void>((resolve) => server.listen(endpoint, resolve));

  return {
    endpoint,
    connections,
    hellos,
    submissions,
    closedCount: () => closed,
    close: async () => {
      for (const socket of connections) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (dir !== null) rmSync(dir, { recursive: true, force: true });
    },
  };
}

function createSupervisor(endpoint: string, env: Record<string, string> = {}): { supervisor: NodeSupervisor; reports: SupervisorReport[] } {
  const supervisor = new NodeSupervisor((target) => ({
    command: process.execPath,
    args: [preparerScript, endpoint, JSON.stringify(target)],
    env: { ...process.env, ...env },
    output: 'ignore',
  }));
  const reports: SupervisorReport[] = [];
  supervisor.onReport((report) => reports.push(report));
  return { supervisor, reports };
}

test('P5 A & C: a preparer killed or terminated is a confirmed exit naming its run', async () => {
  for (const signal of ['SIGKILL', 'SIGTERM'] as const) {
    const harness = await startHarness();
    const { supervisor, reports } = createSupervisor(harness.endpoint);
    const r = makeRun(1, 2);
    let pid: number | undefined;
    try {
      supervisor.start(r);
      pid = supervisor.pid(r);
      ok(await until(() => harness.hellos.length === 1), `${signal}: preparer connected`);
      strictEqual(harness.hellos[0]!.pid, pid);
      strictEqual(harness.hellos[0]!.hello, JSON.stringify(r));

      process.kill(pid!, signal);
      ok(await until(() => reports.length > 0), `${signal}: supervisor reported`);
      deepStrictEqual(reports, [{ kind: 'exited', run: r }]);
      ok(confirmsExit(reports[0]!, r));
      ok(!alive(pid!));
    } finally {
      supervisor.stopAll();
      if (pid !== undefined && alive(pid)) {
        try { process.kill(pid, 'SIGKILL'); } catch {}
      }
      await harness.close();
    }
  }
});

test('P5 B: a lost connection with the process alive is never an exit', async () => {
  const harness = await startHarness();
  const { supervisor, reports } = createSupervisor(harness.endpoint);
  const r = makeRun();
  let pid: number | undefined;
  try {
    supervisor.start(r);
    pid = supervisor.pid(r);
    ok(await until(() => harness.hellos.length === 1), 'preparer connected');
    harness.connections[0]!.destroy();
    ok(await until(() => harness.closedCount() === 1), 'transport connection closed');
    await sleep(500);
    deepStrictEqual(reports, [], 'lost connection emits no supervisor exit');
    ok(alive(pid!), 'preparer process remains alive');
  } finally {
    supervisor.stopAll();
    if (pid !== undefined && alive(pid)) {
      try { process.kill(pid, 'SIGKILL'); } catch {}
    }
    await harness.close();
  }
});

test('P5 pin 10: an exit of an earlier life, another generation or another run confirms nothing', async () => {
  const harness = await startHarness();
  const { supervisor, reports } = createSupervisor(harness.endpoint);
  const earlierLife = makeRun(2, 1, 1);
  const currentRun = makeRun(2, 2, 1);
  let pid: number | undefined;
  try {
    supervisor.start(earlierLife);
    pid = supervisor.pid(earlierLife);
    ok(await until(() => harness.hellos.length === 1), 'preparer connected');
    process.kill(pid!, 'SIGKILL');
    ok(await until(() => reports.length === 1), 'earlier-life exit reported');

    const exitReport = reports[0]!;
    ok(confirmsExit(exitReport, earlierLife));
    ok(!confirmsExit(exitReport, currentRun), 'earlier life confirms nothing for current life');
    ok(!confirmsExit(exitReport, makeRun(1, 1, 1)), 'another run number confirms nothing');
    ok(!confirmsExit(exitReport, makeRun(2, 1, 2)), 'another generation confirms nothing');
    ok(!confirmsExit(exitReport, makeRun(2, 1, 1, '{"occasion":"other"}')), 'another occasion key confirms nothing');
    ok(!confirmsExit({ kind: 'lost', run: currentRun }, currentRun), 'lost never confirms exit');
  } finally {
    supervisor.stopAll();
    if (pid !== undefined && alive(pid)) {
      try { process.kill(pid, 'SIGKILL'); } catch {}
    }
    await harness.close();
  }
});

test('P5 stop: a preparer watching its pipe exits and stops submitting; one not watching lives on and keeps submitting', async () => {
  for (const watch of ['1', '0'] as const) {
    const harness = await startHarness();
    const { supervisor, reports } = createSupervisor(harness.endpoint, { WATCH_PARENT: watch, LATE: '1' });
    const r = makeRun(1, watch === '1' ? 1 : 2);
    let pid: number | undefined;
    try {
      supervisor.start(r);
      pid = supervisor.pid(r);
      ok(await until(() => harness.hellos.length === 1), 'preparer connected');
      ok(await until(() => harness.submissions.length >= 1), 'preparer started submitting');

      supervisor.stop(r);
      if (watch === '1') {
        ok(await until(() => reports.length === 1 && !alive(pid!)), 'watching preparer exited on pipe close');
        deepStrictEqual(reports, [{ kind: 'exited', run: r }]);
        const afterExit = harness.submissions.length;
        await sleep(400);
        strictEqual(harness.submissions.length, afterExit, 'watching preparer submits nothing after exit');
      } else {
        await sleep(400);
        ok(alive(pid!), 'unwatched preparer outlives closed pipe');
        deepStrictEqual(reports, []);
        const before = harness.submissions.length;
        await sleep(400);
        ok(harness.submissions.length > before, 'unwatched preparer keeps submitting late (negative control)');
      }
    } finally {
      supervisor.stopAll();
      if (pid !== undefined && alive(pid)) {
        try { process.kill(pid, 'SIGKILL'); } catch {}
      }
      await harness.close();
    }
  }
});

for (const watch of ['1', '0'] as const) {
  test(
    `P5 D (engine killed): a preparer ${watch === '1' ? 'watching its pipe exits and submits nothing late' : 'not watching lives on and keeps submitting (negative control)'}`,
    { skip: process.platform === 'win32' },
    async () => {
      const harness = await startHarness();
      const r = makeRun(1, watch === '1' ? 1 : 2);
      const engine = spawn(process.execPath, [engineScript, harness.endpoint, watch, JSON.stringify(r)], {
        stdio: ['ignore', 'ignore', 'inherit'],
      });
      let pid: number | undefined;
      try {
        ok(await until(() => harness.hellos.length === 1), 'engine started preparer and preparer connected');
        pid = harness.hellos[0]!.pid;
        await sleep(250);
        engine.kill('SIGKILL');
        await sleep(800);

        const orphanAlive = alive(pid);
        const before = harness.submissions.length;
        await sleep(500);
        const lateSubmissionsAfterEngineDeath = harness.submissions.length - before;

        if (watch === '1') {
          strictEqual(orphanAlive, false, 'watching preparer exited when engine died');
          strictEqual(lateSubmissionsAfterEngineDeath, 0, 'watching preparer submitted nothing late after engine death');
        } else {
          strictEqual(orphanAlive, true, 'unwatched preparer stayed alive after engine death');
          ok(lateSubmissionsAfterEngineDeath > 0, 'unwatched preparer kept submitting late after engine death');
        }
      } finally {
        try { engine.kill('SIGKILL'); } catch {}
        if (pid !== undefined && alive(pid)) {
          try { process.kill(pid, 'SIGKILL'); } catch {}
        }
        await harness.close();
      }
    },
  );
}
