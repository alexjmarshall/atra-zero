// M1 done line 1(a): the shared hook must fail a real harness execution
// without a caller-supplied invariant observer. No engine source is changed.
import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';
import { deepStrictEqual, rejects, strictEqual, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { openEngine, type Life } from '../../src/core/engine-opening.ts';
import type { Item } from '../../src/core/order.ts';
import type { CommitPlan } from '../../src/core/ports/store.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import { stewardOperations } from '../../src/core/steward.ts';
import { administrativeOpening } from './durability-invariants.ts';
import type { LedgerCommit } from './ledger-invariants.ts';
import { checkIngress, checkMembership, type HeldState } from './m1-run-invariants.ts';
import { Harness, type Ports, type Schedule } from '../support/harness.ts';
import { heldBy } from '../support/held-state.ts';
import { GENESIS, PASS, RELEASE, options } from '../support/opening-recovery-fixture.ts';
import { schemas } from '../support/steward-forcing-fixture.ts';

const genesis = '{"campaign":"hook-smoke"}';
const schedule: Schedule = { start: 1_000, until: 10, seed: '1', latency: [1],
  ties: ['store', 'time', 'input'], inputs: [], faults: [] };

function run(store: MemoryStore) {
  return new Harness({ schedule, store, engine: async ({ store }) => {
    const text = JSON.stringify({
      audience: { none: true }, batch: 1, class: 'patent',
      fiction: { day: '1495-09-16' }, kind: 'shown',
      payload: { text: 'A door.' },
      prev: createHash('sha256').update(genesis).digest('hex'),
      seq: 1, writer: 'narrator', written: '2026-12-11T00:00:00Z',
    });
    await store.commit({ commit: 1, row: { text: '{}' }, entries: [{ seq: 1, text }], records: [] });
  } }).run();
}

test('shared end hook rejects backing-store corruption without a supplied observer', async () => {
  const sound = new MemoryStore(genesis);
  await run(sound);
  strictEqual((await sound.head()).seq, 1);
  class BrokenStore extends MemoryStore {
    override async commit(plan: CommitPlan) {
      return super.commit({ ...plan, entries: plan.entries.map(e => ({
        ...e, text: e.text.replace(/"prev":"[a-f0-9]{64}"/, '"prev":"' + '0'.repeat(64) + '"'),
      })) });
    }
  }
  await rejects(run(new BrokenStore(genesis)), /P7-I1: wrong predecessor at 1/);
});

const release = 'ab'.repeat(32);
const admin = administrativeOpening([], release);
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const shown = (commit: number): CommitPlan => {
  const text = canonicalize({ audience: { none: true }, batch: 1, class: 'patent', fiction: { day: '1495-09-16' },
    kind: 'shown', payload: { text: 'A door.' }, prev: digest(genesis), seq: 1, writer: 'narrator', written: '2026-12-11T00:00:00Z' })!;
  return { commit, entries: [{ seq: 1, text }], records: [], row: { text: canonicalize({ commit, entries: [digest(text)], records: [] })! } };
};
const recordsAt = (commit: number, drafts: readonly object[]): CommitPlan => {
  const records = drafts.map((r, n) => ({ text: canonicalize({ ...r, position: { commit, at: 0, n } })! }));
  return { commit, entries: [], records, row: { text: canonicalize({ commit, entries: [], records: records.map(r => digest(r.text)) })! } };
};
const opened = (engine: (ports: Ports) => Promise<void>, scripted = true, faults: Schedule['faults'] = [], more: object = {}) =>
  new Harness({ schedule: { ...schedule, faults }, store: new MemoryStore(genesis), engine,
    ...(scripted ? { openings: { release: () => release, reference: true, ...more } } : {}) }).run();
const sound = async (p: Ports) => {
  await p.store.commit(admin);
  p.opening('rebuilt'); p.opening('phase 2 ended'); p.opening('open');
};

test('the shared hook judges each opening a run makes, and tells no opening from missing evidence (P8-I2)', async () => {
  await opened(sound);
  const refused: [string, (p: Ports) => Promise<void>, RegExp, boolean?][] = [
    // Sol's round-1 write: accepted at commit 1 before this hook.
    ['fiction in place of the administrative commit', async p => {
      p.opening('acquired'); p.opening('checked');
      await p.store.commit(shown(1));
      p.opening('rebuilt'); p.opening('phase 2 ended'); p.opening('open');
    }, /P8-I2: wrong interrupted phase 1/],
    ['fiction before the rebuild', async p => {
      await p.store.commit(admin); await p.store.commit(shown(2));
      p.opening('rebuilt'); p.opening('phase 2 ended');
    }, /P8-I2: a second write before the rebuild/],
    ['fiction in phase 2, which owes nothing', async p => {
      await p.store.commit(admin); p.opening('rebuilt');
      await p.store.commit(shown(2)); p.opening('phase 2 ended');
    }, /P8-I2/],
    ['no mark at all', async p => { await p.store.commit(admin); }, /P8-I2: the last opening is incomplete, or its marks are missing/],
    ['phase 2 never ended', async p => { await p.store.commit(admin); p.opening('rebuilt'); }, /P8-I2: the last opening is incomplete/],
    ['never marked open', async p => { await p.store.commit(admin); p.opening('rebuilt'); p.opening('phase 2 ended'); },
      /P8-I2: the last opening is incomplete/],
    ['an opening with no script', sound, /P8-I2: missing independent opening obligation/, false],
    ['marks with no script and no opening record', async p => { await p.store.commit(shown(1)); p.opening('rebuilt'); },
      /P8-I2: missing independent opening obligation/, false],
  ];
  for (const [name, engine, why, scripted] of refused) await rejects(opened(engine, scripted), why, name);
});

test('the shared hook judges the opening a restart cuts, at the restart', async () => {
  const cut = { boundary: { class: 'store', moment: 'reported', ordinal: 3 }, verdict: { killed: true, present: false, down: 0 } } as const;
  const second = async (p: Ports) => {
    const before = await p.store.commits(1, (await p.store.head()).commit);
    await p.store.commit(administrativeOpening(before, release));
    p.opening('rebuilt'); p.opening('phase 2 ended'); p.opening('open');
  };
  await opened(second, true, [cut]);
  await rejects(opened(async p => {
    if ((await p.store.head()).commit === 0) { await p.store.commit(shown(1)); return; }
    await second(p);
  }, true, [cut]), /P8-I2: wrong interrupted phase 1/);
});

test('the shared hook carries held state, refusals, ingress and next membership to their checks', async () => {
  const same = { live: () => 0, rebuilt: () => 0, unmoved: () => 0 };
  const engine = { reference: undefined };
  await opened(async p => { p.held(same); await sound(p); }, true, [], engine);
  await rejects(opened(sound, true, [], engine), /P7-I11: missing held state/);
  await rejects(opened(async p => { p.held({ ...same, live: () => 1 }); await sound(p); }, true, [], engine), /P7-I11: held state is not what the store rebuilds/);

  const sender = { party: 'steward', campaign: 'p05' } as const, token = 'hook-refusal-token-00001', request = { occasion: 'none' };
  const refused = [{ code: 'release-pending', path: '/occasion', stands_if: 'Wait until it is exhausted.' }];
  const arrival = { kind: 'request', sender, generation: 1, token, operation: 'release', payload: canonicalize(request)! } as const;
  const serve = (body: object, admitted: object = request, held: HeldState = same) => async (p: Ports) => {
    p.held(held);
    p.transport.serve({ connected() {}, async arrive() {
      await p.store.commit(recordsAt(2, [
        { kind: 'admission', token, sender, generation: 1, operation: 'release', digest: digest(canonicalize({ operation: 'release', payload: admitted })!), request: admitted },
        { kind: 'receipt', token, generation: 1, as_of: 0, answer: 'refused', reply: body }]));
      return { kind: 'reply', body: canonicalize({ token, generation: 1, answer: 'refused', ...body })! };
    } });
    await sound(p);
  };
  const asked = (engineOf: (p: Ports) => Promise<void>, a: typeof arrival = arrival) => new Harness({ store: new MemoryStore(genesis), engine: engineOf,
    openings: { release: () => release }, schedule: { ...schedule, until: 100, latency: [1, 1, 1, 1], inputs: [{ at: 10, kind: 'arrival', arrival: a }] } }).run();
  await asked(serve({ refused }));
  await rejects(asked(serve({ refused }, request, { ...same, live: (commits, history) => history === false ? commits.length : 0 })),
    /P7-I12: refusal changes world or occasion state/);
  // A forced request changes nothing: refused it passes, admitted to anything else it is play taking conformance input.
  const forced = { ...request, forcing: {} };
  await asked(serve({ refused }, forced), { ...arrival, payload: canonicalize(forced)! });
  // The ledger's own rules refuse these two in a run before the checks here could: they are asked directly.
  const seen = [{ kind: 'arrival', at: 0, engine: 1, arrival: { ...arrival, payload: canonicalize(forced)! } }] as const;
  throws(() => checkIngress(seen, [recordsAt(1, [{ kind: 'admission', token }])]), /P7-I13: play admitted conformance input/);
  const next = { commit: 1, records: [], entries: [{ kind: 'call', payload: { verb: 'next' } }] } as unknown as LedgerCommit;
  throws(() => checkMembership([next], [{ commit: 1, handed: 0, durable: 0 }], [], 0), /P8-I6: missing or extraneous next obligation/);
});

/** The same real life and held view across cuts, with either a restarted-view mutation or a refusal mutation.
 * A `cut` kills the second life: at the report of a refusal whose request was kept through the downtime (`buffered`) or
 * came once that life had settled (`delayed`), or at its opening's last boundary (`open`). */
async function realHeldRun(corruptAt?: number | 'refusal' | 'deciding' | 'opening', withRefusal = false, cut?: 'buffered' | 'delayed' | 'open'): Promise<void> {
  const store = new MemoryStore(GENESIS);
  const report = { kind: 'exited', run: { key: PASS, n: 1, generation: 1, life: 1 }, code: 0 } as const;
  const arrival = { kind: 'request', generation: 1, token: 'hook-real-refusal-0001', operation: 'release',
    sender: { party: 'steward', campaign: 'opening-test' }, payload: '{"occasion":"none"}' } as const;
  const inputs: Schedule['inputs'] = cut !== undefined
    ? [{ kind: 'report', at: 10, report }, ...(cut === 'open' ? [] : [{ kind: 'arrival', at: cut === 'buffered' ? 20 : 60, arrival } as const])]
    : withRefusal
    ? [{ kind: 'arrival', at: 10, arrival }, { kind: 'report', at: 40, report }]
    : [{ kind: 'report', at: 20, report }, { kind: 'report', at: 40, report }];
  const lives: number[] = [];
  let refused = false, reports = 0, opened = 0;
  const harness = new Harness({
    store, openings: { release: () => RELEASE },
    schedule: { ...schedule, until: 100, inputs },
    decide: boundary => {
      if (boundary.class === 'supervisor') return { killed: true, present: false, down: cut === undefined ? 0 : 20 };
      const refusalReported = boundary.class === 'store' && boundary.moment === 'reported' && ++reports === 3;
      const reopened = boundary.class === 'opening' && boundary.moment === 'open' && ++opened === 2;
      return (cut === 'open' ? reopened : cut !== undefined && refusalReported) ? { killed: true, present: false, down: 0 } : 'go';
    },
    engine: async ports => {
      let life: Life<Item>;
      const desk = new RequestDesk({
        // 'deciding': the first life changes what it holds while it decides the refusal, which a later life forgets.
        writer: { request: (decide, occasion) => life.request(corruptAt !== 'deciding' || life.opened.life !== 1 ? decide
          : (...decided: Parameters<typeof decide>) => { life.occasions.owe(PASS, 'the pass', 1); return decide(...decided); }, occasion) },
        generation: () => 1,
        operations: stewardOperations({ schemas, occasions: () => life.occasions, notices: () => life.notices,
          written: () => '2026-12-08T07:00:00Z' }),
      });
      life = await openEngine(options(ports.store, ports.clock, ports.clock, {
        requests: desk,
        onPhase: phase => ports.opening(phase === 2 ? 'rebuilt' : 'phase 2 ended'),
      }));
      ports.held(heldBy(() => life));
      ports.supervisor.onReport(() => {});
      ports.transport.serve({ connected() {}, async arrive(request) {
        strictEqual(request.kind, 'request');
        const answer = await desk.request(request);
        strictEqual(answer.kind, 'reply');
        strictEqual(JSON.parse(answer.body).answer, 'refused');
        refused = true;
        if (corruptAt === 'refusal') life.occasions.owe(PASS, 'the pass', 1);
        return answer;
      } });
      if (corruptAt === 'opening' && life.opened.life === 2) life.occasions.owe(PASS, 'the pass', 1);
      ports.opening('open');
      lives.push(life.opened.life);
      if (corruptAt === life.opened.life) life.occasions.owe(PASS, 'the pass', 1);
    },
  });
  await harness.run();
  deepStrictEqual(lives, withRefusal ? [1, 2] : cut === 'open' ? [1, 3] : [1, 2, 3]);
  strictEqual(refused, withRefusal);
  if (cut === undefined) return;
  // Three openings, and before the third the refusal that the second life wrote and never sent.
  const kinds = (await store.commits(1, (await store.head()).commit)).map(c => (JSON.parse(c.records.at(-1)!.text) as { kind: string }).kind);
  deepStrictEqual(kinds, cut === 'open' ? ['opening', 'opening', 'opening'] : ['opening', 'opening', 'receipt', 'opening']);
}

test('the shared hook rejects a corrupt held view in a settled intermediate engine life', async () => {
  await realHeldRun();
  await rejects(realHeldRun(2), /P7-I11: held state is not what the store rebuilds/);
  await rejects(realHeldRun(3), /P7-I11: held state is not what the store rebuilds/);
});

test('the shared hook observes the life that refused even if its successor rebuilds unchanged state', async () => {
  await realHeldRun(undefined, true);
  await rejects(realHeldRun('refusal', true), /P7-I12: refusal changes world or occasion state/);
  await rejects(realHeldRun('deciding', true), /P7-I12: refusal changes world or occasion state/);
});

test('the shared hook judges a reopened life at its opening, whatever work or kill follows at once', async () => {
  for (const cut of ['buffered', 'delayed', 'open'] as const) {
    await realHeldRun(undefined, false, cut);
    await rejects(realHeldRun('opening', false, cut), /P7-I11: held state is not what the store rebuilds/, cut);
  }
});
