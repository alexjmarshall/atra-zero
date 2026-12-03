import { deepStrictEqual, rejects, strictEqual, throws } from 'node:assert';
import { test } from 'node:test';
import { checkRun, confirmsExit, type Run, type SupervisorReport } from '../../src/core/ports/supervisor.ts';
import { checkSender, sameSender, type Answer, type Arrival, type Sender } from '../../src/core/ports/transport.ts';
import { ArmRefused, FakeClock } from '../../src/core/testing/fake-clock.ts';
import { FakeSupervisor } from '../../src/core/testing/fake-supervisor.ts';
import { FakeTransport } from '../../src/core/testing/fake-transport.ts';

test('the fake clock: a wake-up fires once when the time reaches it, and is spent', async () => {
  const clock = new FakeClock(1_000);
  const woke: number[] = [];
  clock.onWake(() => woke.push(clock.now()));
  await clock.arm(91_000);
  strictEqual(clock.armed, 91_000);
  clock.advance(89_999);
  deepStrictEqual(woke, []);
  clock.advance(1);
  deepStrictEqual(woke, [91_000]);
  strictEqual(clock.armed, null);
  clock.advance(60_000);
  deepStrictEqual(woke, [91_000], 'a fired wake-up is spent');
});

test('the fake clock: arming replaces, disarming clears, a jump past fires once, a step back fires nothing', async () => {
  const clock = new FakeClock(0);
  let woke = 0;
  clock.onWake(() => woke++);
  await clock.arm(500);
  await clock.arm(300);
  clock.set(400);
  strictEqual(woke, 1, 'the later arming replaced the earlier');
  await clock.arm(1_000);
  await clock.disarm();
  clock.set(2_000);
  strictEqual(woke, 1, 'a disarmed wake-up never fires');
  await clock.arm(5_000);
  clock.set(-10);
  strictEqual(woke, 1, 'stepped back, nothing fires');
  strictEqual(clock.armed, 5_000);
  clock.set(9_000);
  strictEqual(woke, 2, 'a jump past the wake-up fires it once');
  await clock.arm(8_000);
  strictEqual(woke, 2, 'arming a time already past fires nothing until the clock next moves');
  clock.advance(0);
  strictEqual(woke, 3);
});

test('the fake clock: a refused arming sets nothing and rejects; a spurious wake leaves the arming', async () => {
  const clock = new FakeClock(0);
  let woke = 0;
  clock.onWake(() => woke++);
  await clock.arm(100);
  clock.refuseArming();
  await rejects(clock.arm(50), ArmRefused);
  strictEqual(clock.armed, 100, 'the refused arming replaced nothing');
  await clock.arm(60);
  strictEqual(clock.armed, 60, 'only the next arming was refused');
  clock.spuriousWake();
  strictEqual(woke, 1);
  strictEqual(clock.armed, 60, 'an early wake-up spends nothing');
  await rejects(clock.arm(1.5), RangeError);
  throws(() => clock.refuseArming(-1), RangeError);
});

const run: Run = { key: '["pass",1]', n: 2, generation: 1, life: 3 };

test('pin 10: only a confirmed exit of the same run and life confirms a death', () => {
  strictEqual(confirmsExit({ kind: 'exited', run }, run), true);
  strictEqual(confirmsExit({ kind: 'exited', run: { ...run } }, run), true);
  const not: SupervisorReport[] = [
    { kind: 'lost', run },
    { kind: 'exited', run: { ...run, life: 2 } },
    { kind: 'exited', run: { ...run, generation: 2 } },
    { kind: 'exited', run: { ...run, n: 1 } },
    { kind: 'exited', run: { ...run, key: '["pass",2]' } },
  ];
  for (const report of not) strictEqual(confirmsExit(report, run), false, JSON.stringify(report));
});

test('a run is one only with its key and whole numbers from 1', () => {
  strictEqual(checkRun(run), run);
  for (const bad of [
    { ...run, key: 'x' },
    { ...run, n: 0 },
    { ...run, generation: 1.5 },
    { ...run, life: -1 },
    { ...run, life: Number.NaN },
  ]) {
    throws(() => checkRun(bad), RangeError, JSON.stringify(bad));
  }
});

test('the fake supervisor records starts and stops, and reports exits and losses distinctly', () => {
  const supervisor = new FakeSupervisor();
  throws(() => supervisor.exit(run), /no listener/);
  const reports: SupervisorReport[] = [];
  supervisor.onReport((report) => reports.push(report));
  supervisor.start(run);
  supervisor.lose(run);
  supervisor.exit({ ...run, life: 2 });
  supervisor.exit(run);
  supervisor.stop(run);
  deepStrictEqual(supervisor.started, [run]);
  deepStrictEqual(supervisor.stopped, [run]);
  deepStrictEqual(reports.map((r) => [r.kind, r.run.life]), [['lost', 3], ['exited', 2], ['exited', 3]]);
  deepStrictEqual(reports.map((r) => confirmsExit(r, run)), [false, false, true]);
  throws(() => supervisor.start({ ...run, n: 0 }), RangeError);
});

const relay: Sender = { party: 'relay', campaign: 'strasbourg-1350', player: 'dorle' };
const steward: Sender = { party: 'steward', campaign: 'strasbourg-1350' };

test('a sender is the credential: the relay names its player, no one else does', () => {
  strictEqual(checkSender(relay), relay);
  strictEqual(checkSender(steward), steward);
  for (const bad of [
    { party: 'relay', campaign: 'strasbourg-1350' },
    { party: 'narrator', campaign: 'strasbourg-1350', player: 'dorle' },
    { party: 'steward', campaign: 'Strasbourg' },
    { party: 'steward', campaign: '' },
    { party: 'god', campaign: 'strasbourg-1350' },
  ] as Sender[]) {
    throws(() => checkSender(bad), RangeError, JSON.stringify(bad));
  }
  strictEqual(sameSender(relay, { ...relay }), true);
  strictEqual(sameSender(relay, { ...relay, player: 'gerbott' }), false);
  strictEqual(sameSender(steward, { ...steward, campaign: 'other' }), false);
  strictEqual(sameSender(steward, { party: 'author', campaign: steward.campaign }), false);
});

test('the fake transport carries arrivals unchanged and in order, and records what the engine pushes and sends', async () => {
  const transport = new FakeTransport();
  const request: Arrival = {
    kind: 'request',
    sender: relay,
    generation: 1,
    token: 'tok-0123456789abcdef',
    operation: 'say',
    payload: '{"words":"I pay"}',
  };
  await rejects(async () => transport.arrive(request), /no engine/);
  const seen: Arrival[] = [];
  const connected: Sender[] = [];
  transport.serve({
    async arrive(arrival): Promise<Answer> {
      seen.push(arrival);
      if (arrival.kind === 'status') return { kind: 'token', state: 'unknown' };
      if (arrival.kind === 'request' && arrival.generation !== 1) return { kind: 'status', status: 'generation-changed' };
      return { kind: 'reply', body: '{"answer":"wrote"}' };
    },
    connected(sender) {
      connected.push(sender);
      transport.push(sender, 'book');
      transport.send(sender, '{"notice":1}');
    },
  });
  deepStrictEqual(await transport.arrive(request), { kind: 'reply', body: '{"answer":"wrote"}' });
  deepStrictEqual(await transport.arrive({ ...request, generation: 2 }), { kind: 'status', status: 'generation-changed' });
  deepStrictEqual(await transport.arrive({ kind: 'status', sender: relay, generation: 1, token: request.token }), {
    kind: 'token',
    state: 'unknown',
  });
  strictEqual(seen[0], request, 'the arrival reaches the engine as given');
  deepStrictEqual(seen.map((a) => a.kind), ['request', 'request', 'status']);
  transport.connect(steward);
  deepStrictEqual(connected, [steward]);
  deepStrictEqual(transport.pushes, [{ reader: steward, stream: 'book' }]);
  deepStrictEqual(transport.drain(), [{ to: steward, body: '{"notice":1}' }]);
  deepStrictEqual(transport.sent, []);
  await rejects(async () => transport.arrive({ ...request, sender: { party: 'relay', campaign: 'x' } }), RangeError);
});
