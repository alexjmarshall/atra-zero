import { test } from 'node:test';
import { deepStrictEqual, throws } from 'node:assert/strict';
import { Harness, type Schedule } from '../support/harness.ts';
import { WriterLoop } from '../../src/core/loop.ts';
import type { Timer } from '../../src/core/order.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import type { DurablePoint } from '../support/invariant-history.ts';
import { checkAcquiringReads, checkWakeObservations } from './m1-port-observers.ts';

const schedule: Schedule = { start: 100, until: 10, seed: '1', latency: [],
  ties: ['store', 'time', 'input'], inputs: [], faults: [] };
test('acquisition evidence comes from the engine port, not the harness pre-read', async () => {
  const points: DurablePoint[] = [];
  const h = new Harness({ schedule, store: new MemoryStore('{}'), durableAudit: p => { points.push(p); },
    engine: async ({ store, openWriter }) => {
      await store.head();
      const retained = await openWriter(async writerStore => { await writerStore.head(); return writerStore; });
      await retained.head();
    } });
  await h.run();
  deepStrictEqual(h.portObservations.filter(p => p.kind === 'head-read').map(p => p.acquisition), [null, 'acquire', null]);
  checkAcquiringReads(points, h.portObservations);
  throws(() => checkAcquiringReads(points, []), /missing or extra acquiring-life read/);
  throws(() => checkAcquiringReads(points, h.portObservations.map(p => p.kind === 'head-read' ? { ...p, engine: 2 } : p)),
    /acquiring-life read at wrong boundary/);
  throws(() => checkAcquiringReads(points, h.portObservations.map(p => p.kind === 'head-read' ? { ...p, head: { commit: 1, seq: 1 } } : p)),
    /acquiring-life read differs from backing head/);
  const absent = new Harness({ schedule, store: new MemoryStore('{}'), durableAudit: () => {}, engine: async ({ store }) => { await store.head(); } });
  await absent.run();
  deepStrictEqual(absent.portObservations.map(p => p.kind === 'head-read' ? p.acquisition : p.kind), [null]);
  throws(() => checkAcquiringReads(points, absent.portObservations), /missing or extra acquiring-life read/);
});

test('wake arm and fire record the actual requested deadline, not the expected one', async () => {
  const h = new Harness({ schedule, store: new MemoryStore('{}'), engine: async ({ clock }) => {
    await clock.arm(105);
  } });
  await h.run();
  const expected = [
    { kind: 'arm', engine: 1, at: 100, events: 0, deadline: 105 },
    { kind: 'fire', engine: 1, at: 105, events: 0, deadline: 105 },
  ] as const;
  deepStrictEqual(h.portObservations, expected);
  checkWakeObservations(h.portObservations, h.events, expected);
  throws(() => checkWakeObservations(h.portObservations, h.events, [{ ...expected[0], deadline: 106 }, expected[1]]),
    /wake observation differs from independent deadline plan/);
  throws(() => checkWakeObservations(h.portObservations, [], expected), /wake fire differs from actual deadline boundary/);
  throws(() => checkWakeObservations([], h.events, expected), /missing or extra wake observation/);
});

// Component control only: real writer loop, fake clock and scripted serve;
// not a complete engine/durable wait history. Two independently keyed timers.
test('actual writer loop arms and fires the earliest outstanding deadline, then the next', async () => {
  const execute = async (lateFirst: boolean) => {
    const served: string[] = [];
    const h = new Harness({ schedule, store: new MemoryStore('{}'), engine: ({ clock }) => {
      const loop = new WriterLoop<Timer>({ clock, wakeUps: clock, serve: async item => {
        served.push(item.occasion!);
      } });
      // Already owed timers; insert in reverse deadline order.
      loop.add({ kind: 'timer', at: 108, position: { commit: 1, n: 1 }, occasion: 'B' },
        { kind: 'timer', at: lateFirst ? 106 : 105, position: { commit: 1, n: 0 }, occasion: 'A' });
    } });
    await h.run();
    return { h, served };
  };
  const expected = [
    { kind: 'arm', engine: 1, at: 100, events: 0, deadline: 105 },
    { kind: 'fire', engine: 1, at: 105, events: 0, deadline: 105 },
    { kind: 'arm', engine: 1, at: 105, events: 1, deadline: 108 },
    { kind: 'fire', engine: 1, at: 108, events: 1, deadline: 108 },
  ] as const;
  const correct = await execute(false);
  deepStrictEqual(correct.served, ['A', 'B']);
  checkWakeObservations(correct.h.portObservations, correct.h.events, expected);
  const late = await execute(true);
  deepStrictEqual(late.served, ['A', 'B']);
  throws(() => checkWakeObservations(late.h.portObservations, late.h.events, expected), /wake observation differs from independent deadline plan/);
});
