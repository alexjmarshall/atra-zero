// M1.26o as corrected by M1.F1.5 (G7): Part 8 §13's X2, X4, X5, X12 and X16 as mutated variants of the real engine on
// `Harness`. Each mutant changes one mechanism (the desk, the occasions or the steward's operation) inside an otherwise
// real engine, runs beside the sound engine on the same schedule, and fails its named check, which reads only what the
// harness saw: the durable records and the answers sent. The shared hook may refuse a mutant's run as well, and first;
// what the run had shown by then is still judged here, by the check the control names.
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import { openEngine, type Life } from '../../src/core/engine-opening.ts';
import { playSecrets } from '../../src/core/genesis.ts';
import { Occasions } from '../../src/core/occasions.ts';
import type { Item } from '../../src/core/order.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import type { Run, SupervisorReport } from '../../src/core/ports/supervisor.ts';
import type { Answer, Arrival } from '../../src/core/ports/transport.ts';
import { RequestDesk, type DeskWriter } from '../../src/core/requests.ts';
import { stewardOperations } from '../../src/core/steward.ts';
import type { WriteOrder } from '../../src/core/writer.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { InvariantFailure } from '../oracles/book-invariants.ts';
import { submissionToken } from '../support/harness-parties.ts';
import { Harness, type Fault, type Observed, type Ports, type Schedule } from '../support/harness.ts';
import { GENESIS, PASS, PREPARER, RELEASE, options, seed, shown } from '../support/opening-recovery-fixture.ts';
import { finding, first, fixture, fresh, genesis, schemas, steward, written } from '../support/steward-forcing-fixture.ts';
import { heldBy } from '../support/held-state.ts';

type Mutant = 'X2' | 'X4' | 'X5' | 'X12' | 'X16';
type Fields = Record<string, unknown>;
type Request = Extract<Arrival, { kind: 'request' }>;
interface Seen { readonly events: readonly Observed[]; readonly store: readonly StoredCommit[]; readonly alive: boolean; readonly hook?: InvariantFailure }

const rows = (store: readonly StoredCommit[]): Fields[] => store.flatMap(c => c.records.map(r => JSON.parse(r.text) as Fields));
const replies = (events: readonly Observed[]): { token: string; body: string }[] => events.flatMap(e =>
  e.kind === 'delivery' && e.token !== undefined && typeof e.body === 'object' && e.body.kind === 'reply' ? [{ token: e.token, body: e.body.body }] : []);

/** G2: a token has one answer, whatever happened between its resends. */
function G2(o: Seen): void {
  const answered = new Map<string, string>();
  for (const { token, body } of replies(o.events)) {
    ok((answered.get(token) ?? body) === body, `G2: ${token} answered two ways`);
    answered.set(token, body);
  }
}

/** G3: a run is numbered its occasion's completed failures plus one, and a release the steward was told of is durable. */
function G3(o: Seen): void {
  const failures = new Map<string, number>();
  for (const r of rows(o.store)) {
    const run = r.run as Run | undefined;
    if (r.kind === 'run started') strictEqual(run!.n, (failures.get(run!.key) ?? 0) + 1, 'G3: illegal start/attempt number');
    if (r.kind === 'run ended' && r.outcome === 'failed') failures.set(run!.key, (failures.get(run!.key) ?? 0) + 1);
  }
  for (const { token, body } of replies(o.events)) {
    if ((JSON.parse(body) as Fields).done !== 'granted') continue;
    ok(rows(o.store).some(r => r.kind === 'release granted' && r.token === token), 'G3: granted reply without durable grant');
  }
}

/** X4, X5 and X12 break the occasions every opening builds from the store; nothing else of the engine is touched. */
function brokenOccasions(mutant: Mutant | undefined): () => void {
  const from = Occasions.from;
  if (mutant !== 'X4' && mutant !== 'X5' && mutant !== 'X12') return () => {};
  Occasions.from = commits => {
    if (mutant === 'X12') {
      const o = from.call(Occasions, commits);
      const { admit, onAccepted } = o;
      // Whichever run of the occasion is named, the one running now is taken to be it.
      o.admit = (run, ordinal) => admit.call(o, o.running(run.key) ?? run, ordinal);
      o.onAccepted = (run, batch) => onAccepted.call(o, o.running(run.key) ?? run, batch);
      return o;
    }
    // X4 forgets, at an opening, the failures completed before it; X5 counts an interruption as a failure.
    const [was, read] = mutant === 'X4' ? ['failed', 'interrupted'] : ['interrupted', 'failed'];
    return from.call(Occasions, [...commits].map(c => ({ ...c, records: c.records.map(({ text }) => {
      const r = JSON.parse(text) as Fields;
      return { text: r.kind === 'run ended' && r.outcome === was ? canonicalJson({ ...r, outcome: read } as Json) : text };
    }) })));
  };
  return () => { Occasions.from = from; };
}

/** A desk that answers without a commit, and forgets the token: X2 whatever it refuses, X16 a release it grants, whose
 * grant then stands in memory alone. (A receipt without its grant can't be written: the real writer refuses it.) */
class ForgetfulDesk extends RequestDesk {
  readonly #unkept: Map<string, string>;
  constructor(of: ConstructorParameters<typeof RequestDesk>[0] & { writer: Extract<DeskWriter, { request: unknown }> },
      unwritten: 'refused' | 'operational', volatile: (order: WriteOrder) => void = () => {}) {
    const unkept = new Map<string, string>();
    super({ ...of, writer: { request: (decide, occasion) => of.writer.request(() => {
      const order = decide();
      if (order.receipt?.answer !== unwritten) return order;
      volatile(order);
      const { token, generation, answer, reply } = order.receipt;
      unkept.set(token, canonicalJson({ token, generation, answer, ...(reply as object) } as Json));
      throw new Error('answered with no receipt');
    }, occasion) } });
    this.#unkept = unkept;
  }
  override async request(arrival: Parameters<RequestDesk['request']>[0]): Promise<Answer> {
    const answer = await super.request(arrival);
    const body = this.#unkept.get(arrival.token);
    this.#unkept.delete(arrival.token);
    return body === undefined ? answer : { kind: 'reply', body };
  }
}

interface Scene {
  readonly genesis: string; readonly initial: readonly StoredCommit[]; readonly campaign: string; readonly secrets?: string;
  readonly start: number; readonly until: number; readonly inputs: Schedule['inputs'];
}

async function observe(scene: Scene, mutant?: Mutant, faults: readonly Fault[] = []): Promise<Seen> {
  const store = new MemoryStore(scene.genesis);
  for (const c of scene.initial) await store.commit(c);
  const engine = async (ports: Ports): Promise<void> => {
    let life!: Life<Item>;
    const occasions = () => life.occasions;
    const operations = new Map(stewardOperations({ schemas, occasions, notices: () => life.notices, written: () => written }));
    const from = (r: { payload: unknown }) => (r.payload as { from: { run: Run; ordinal: number }; text: string });
    operations.set('submission', {
      parties: ['preparer'],
      gate: r => occasions().admit(from(r).from.run, from(r).from.ordinal).as === 'attempt-closed' ? 'attempt-closed' : undefined,
      serve: async ctx => { await ctx.write(() => ({ entries: [shown(from(ctx.request).text)],
        records: occasions().onAccepted(from(ctx.request).from.run, life.writer.head.chain.seq + 1), settle: { answer: 'wrote' }, written })); },
      render: r => canonicalJson({ answer: r.answer, batches: [...(r.batches ?? [])] }),
    });
    const of = { writer: { request: (...a: Parameters<Life<Item>['request']>) => life.request(...a) }, generation: () => 1, operations };
    const desk = mutant === 'X2' ? new ForgetfulDesk(of, 'refused')
      : mutant === 'X16' ? new ForgetfulDesk(of, 'operational', order => occasions().observe({ commit: 0, entries: [],
        records: (order.records ?? []).map((r, n) => ({ text: canonicalJson({ ...r, position: { commit: 0, at: 0, n } } as unknown as Json) })) }))
        : new RequestDesk(of);
    life = await openEngine<Item>(options(ports.store, ports.clock, ports.clock, {
      ...(scene.secrets === undefined ? {} : { secrets: playSecrets(scene.secrets) }),
      campaign: scene.campaign, written: () => written, requests: desk,
      onRunStarted: run => ports.supervisor.start(run), sendNotice: () => {},
      onPhase: phase => ports.opening(phase === 2 ? 'rebuilt' : 'phase 2 ended'),
    }));
    ports.held(heldBy(() => life));
    ports.supervisor.onReport(r => life.report(r));
    ports.transport.serve({ connected() {}, async arrive(a) {
      if (a.kind === 'catch-up') throw Error('outside these controls');
      return a.kind === 'request' ? desk.request(a) : desk.status(a);
    } });
    ports.opening('open');
  };
  const harness = new Harness({ store, engine, openings: { release: () => RELEASE }, schedule: {
    start: scene.start, until: scene.until, seed: '1', latency: Array.from({ length: 100 }, () => 1),
    ties: ['store', 'time', 'input'], inputs: scene.inputs, faults } });
  let hook: InvariantFailure | undefined;
  const restore = brokenOccasions(mutant);
  try { await harness.run(); } catch (error) {
    if (mutant === undefined || !(error instanceof InvariantFailure)) throw error;
    hook = error;
  } finally { restore(); }
  return { events: harness.events, store: await store.commits(1, (await store.head()).commit), alive: harness.alive, ...(hook === undefined ? {} : { hook }) };
}

async function exhausted(inputs: Schedule['inputs'], until: number): Promise<Scene> {
  return { genesis, secrets: genesis, campaign: 'p05', initial: (await (await fixture()).snapshot()).commits, start: Date.parse(written) + 1_000_000, inputs, until };
}
async function passRunning(inputs: Schedule['inputs'], until = 1000): Promise<Scene> {
  const s = await seed('pass');
  return { genesis: GENESIS, campaign: 'opening-test', initial: await s.commits(1, (await s.head()).commit), start: Date.parse('2026-12-08T07:00:00Z'), inputs, until };
}
const release = (token: string): Request => ({ kind: 'request', sender: steward, generation: 1, token, operation: 'release', payload: canonicalJson({ occasion: finding }) });
const at = (time: number, arrival: Request) => ({ at: time, kind: 'arrival' as const, arrival });
const starts = (o: Seen, life: number) => rows(o.store).flatMap(r => r.kind === 'run started' && (r.run as Run).life === life ? [(r.run as Run).n] : []);
/** The kill at the boundary the engine reaches last in the sound run before `time`. */
function killAfter(o: Seen, time: number): Fault {
  const last = o.events.flatMap(e => e.kind === 'boundary' && e.at <= time ? [e.boundary] : []).at(-1)!;
  return { boundary: last, verdict: { killed: true, present: false, down: 10 } };
}

test('M1.26o X2: G2 rejects the real desk keeping no receipt for a refusal', async () => {
  // The second release is refused while the first's number is authorised. That run times out, and the finding is
  // exhausted again: judged afresh, the same token would now be granted.
  const scene = await exhausted([at(100, release(first)), at(200, release(fresh)), at(400_000, release(fresh))], 401_000);
  const sound = await observe(scene);
  G2(sound); G3(sound);
  const answers = (o: Seen) => replies(o.events).filter(r => r.token === fresh).map(r => (JSON.parse(r.body) as Fields).answer);
  deepStrictEqual(answers(sound), ['refused', 'refused']);
  const broken = await observe(scene, 'X2');
  deepStrictEqual(answers(broken), ['refused', 'operational']);
  throws(() => G2(broken), { message: `G2: ${fresh} answered two ways` });
});

test('M1.26o X4: G3 rejects the real engine forgetting a completed failure at an opening', async () => {
  const died: SupervisorReport = { kind: 'exited', run: { generation: 1, key: PASS, life: 2, n: 1 } };
  const scene = await passRunning([{ at: 200, kind: 'report', report: died }]);
  const clean = await observe(scene);
  G3(clean);
  deepStrictEqual((await observe(scene, 'X4')).store, clean.store, 'inert until an opening follows the failure');
  const fault = killAfter(clean, scene.start + 500);
  const sound = await observe(scene, undefined, [fault]);
  G3(sound);
  deepStrictEqual([starts(sound, 2), starts(sound, 3)], [[1, 2], [2]]);
  const broken = await observe(scene, 'X4', [fault]);
  deepStrictEqual([starts(broken, 2), starts(broken, 3)], [[1, 2], [1]]);
  throws(() => G3(broken), /G3: illegal start\/attempt number/);
});

test('M1.26o X5: G3 rejects the real engine counting an interrupted run as a failure', async () => {
  // The seed's engine died with the pass's first run running.
  const scene = await passRunning([]);
  const sound = await observe(scene);
  G3(sound);
  deepStrictEqual(starts(sound, 2), [1]);
  const broken = await observe(scene, 'X5');
  deepStrictEqual(starts(broken, 2), [2]);
  throws(() => G3(broken), /G3: illegal start\/attempt number/);
});

test('M1.26o X12: R rejects the real engine accepting the interrupted run\'s late submission', async () => {
  const sub = (life: number, text: string): Request => {
    const run: Run = { generation: 1, key: PASS, life, n: 1 };
    return { kind: 'request', sender: PREPARER, generation: 1, token: submissionToken(run, 1), operation: 'submission', payload: canonicalJson({ from: { run, ordinal: 1 }, text } as unknown as Json) };
  };
  // Section 7, from the script alone: the interrupted run's submission writes nothing, the live run's is taken.
  const R = (o: Seen, texts: readonly string[], answers: readonly string[]): void => deepStrictEqual({
    texts: o.store.slice(scene.initial.length).flatMap(c => c.entries.map(e => (JSON.parse(e.text) as { payload: { text: string } }).payload.text)),
    answers: o.events.flatMap(e => e.kind === 'delivery' && typeof e.body === 'object' ? [e.body.kind === 'status' ? e.body.status : e.body.kind] : []),
  }, { texts, answers }, 'R: submissions taken and answered');
  // Two schedules: the transport holds a sender's next item behind one that got no receipt.
  const scene = await passRunning([at(100, sub(1, 'STALE'))]), live = { ...scene, inputs: [at(100, sub(2, 'FRESH'))] };
  R(await observe(live), ['FRESH'], ['reply']);
  R(await observe(scene), [], ['attempt-closed']);
  const broken = await observe(scene, 'X12');
  deepStrictEqual(rows(broken.store).filter(r => r.kind === 'admission').map(r => (r.request as Fields).text), ['STALE']);
  throws(() => R(broken, [], ['attempt-closed']), /R: submissions taken and answered/);
});

test('M1.26o X16: G3 rejects the real steward\'s release granted in memory alone', async () => {
  const scene = await exhausted([at(100, release(first))], 1000);
  const clean = await observe(scene);
  G3(clean);
  // Killed once the steward has his answer: the release survives, and the next life runs the third number on it.
  const fault = killAfter(clean, scene.start + 500);
  const sound = await observe(scene, undefined, [fault]);
  G3(sound);
  deepStrictEqual(starts(sound, 3), [3]);
  const broken = await observe(scene, 'X16');
  deepStrictEqual(replies(broken.events).map(r => (JSON.parse(r.body) as Fields).done), ['granted']);
  strictEqual(rows(broken.store).filter(r => r.kind === 'release granted').length, 0);
  throws(() => G3(broken), /G3: granted reply without durable grant/);
});
